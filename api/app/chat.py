"""Conversations and streamed answers with citations."""

from __future__ import annotations

import json
import re
from logging import getLogger
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from openai import OpenAI, OpenAIError
from psycopg.types.json import Json

from .auth import AuthUser, get_current_user
from .config import get_settings
from .db import user_conn
from .ingest import embed
from .schemas import ChatRequest, ConversationOut, MessageOut
from .search import hybrid_search

router = APIRouter(prefix="/api", tags=["chat"])

log = getLogger(__name__)

SYSTEM = """You answer questions using ONLY the numbered passages below, which come from documents the user can access.
Cite the passage(s) you rely on inline as [1], [2], etc.
If the passages do not contain the answer, say so plainly and do not guess."""

_CITE = re.compile(r"\[(?:[1-9]\d?)\]")  # 1-based; [0] is not a citation


def parse_citations(text: str) -> list[int]:
    """Distinct citation numbers in order of first appearance."""
    seen: list[int] = []
    for m in _CITE.finditer(text):
        n = int(m.group(0)[1:-1])
        if n not in seen:
            seen.append(n)
    return seen


def build_messages(history: list[tuple[str, str]], question: str, hits) -> list[dict]:
    ctx = "\n\n".join(f"[{i}] ({h.document_title}, page {h.page})\n{h.content}" for i, h in enumerate(hits, start=1))
    msgs = (
        [{"role": "system", "content": SYSTEM + "\n\nPassages:\n" + ctx}]
        if hits
        else [{"role": "system", "content": SYSTEM + "\n\nPassages: (none)"}]
    )
    msgs += [{"role": r, "content": c} for r, c in history]
    msgs.append({"role": "user", "content": question})
    return msgs


@router.post("/conversations", status_code=201)
def create_conversation(user: AuthUser = Depends(get_current_user)) -> ConversationOut:
    cid = uuid4()
    with user_conn(user) as conn, conn.cursor() as cur:
        cur.execute(
            "insert into public.conversations (id, user_id) values (%s,%s) returning title, created_at, updated_at",
            (cid, user.id),
        )
        t, c, u = cur.fetchone()
    return ConversationOut(id=cid, title=t, created_at=c.isoformat(), updated_at=u.isoformat())


@router.get("/conversations")
def list_conversations(user: AuthUser = Depends(get_current_user)) -> list[ConversationOut]:
    with user_conn(user) as conn, conn.cursor() as cur:
        cur.execute("select id, title, created_at, updated_at from public.conversations order by updated_at desc")
        return [
            ConversationOut(id=r[0], title=r[1], created_at=r[2].isoformat(), updated_at=r[3].isoformat())
            for r in cur.fetchall()
        ]


@router.get("/conversations/{cid}/messages", response_model=list[MessageOut])
def list_messages(cid: UUID, user: AuthUser = Depends(get_current_user)) -> list[MessageOut]:
    with user_conn(user) as conn, conn.cursor() as cur:
        cur.execute(
            "select id, role, content, citations, created_at from public.messages "
            "where conversation_id=%s order by created_at",
            (cid,),
        )
        rows = cur.fetchall()
    if not rows:
        with user_conn(user) as conn, conn.cursor() as cur:
            cur.execute("select 1 from public.conversations where id=%s", (cid,))
            if cur.fetchone() is None:
                raise HTTPException(404, "conversation not found")
    return [MessageOut(id=r[0], role=r[1], content=r[2], citations=r[3], created_at=r[4].isoformat()) for r in rows]


@router.delete("/conversations/{cid}", status_code=204)
def delete_conversation(cid: UUID, user: AuthUser = Depends(get_current_user)) -> None:
    with user_conn(user) as conn, conn.cursor() as cur:
        cur.execute("delete from public.conversations where id=%s", (cid,))
        conn.commit()


def _sse(event: str, data) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@router.post("/chat")
def chat(body: ChatRequest, user: AuthUser = Depends(get_current_user)):
    s = get_settings()
    with user_conn(user) as conn, conn.cursor() as cur:
        if body.conversation_id is None:
            cid = uuid4()
            cur.execute(
                "insert into public.conversations (id, user_id, title) values (%s,%s,%s)",
                (cid, user.id, body.question[:60]),
            )
        else:
            cid = body.conversation_id
            cur.execute("select 1 from public.conversations where id=%s", (cid,))
            if cur.fetchone() is None:
                raise HTTPException(404, "conversation not found")
            cur.execute("update public.conversations set updated_at=now() where id=%s", (cid,))
        cur.execute(
            "select role, content from public.messages where conversation_id=%s order by created_at desc limit 10",
            (cid,),
        )
        history = [(r[0], r[1]) for r in reversed(cur.fetchall())]
        cur.execute(
            "insert into public.messages (conversation_id, role, content) values (%s,'user',%s)",
            (cid, body.question),
        )
        hits = hybrid_search(cur, body.question, embed([body.question])[0])
        conn.commit()

    def stream():
        client = OpenAI(api_key=s.openai_api_key, base_url=s.openai_base_url)
        answer = ""
        try:
            stream = client.chat.completions.create(
                model=s.chat_model,
                messages=build_messages(history, body.question, hits),
                stream=True,
                temperature=0.2,
            )
            for chunk in stream:
                delta = chunk.choices[0].delta.content if chunk.choices else None
                if delta:
                    answer += delta
                    yield _sse("token", delta)
        except OpenAIError as e:
            # The user message is already saved; nothing is persisted for the failed answer.
            log.exception("chat model call failed for user %s", user.id)
            yield _sse("error", {"detail": f"the model could not answer: {e.__class__.__name__}"})
            return
        cited = parse_citations(answer)
        citations = [
            {
                "n": n,
                "chunk_id": h.chunk_id,
                "document_id": h.document_id,
                "document_title": h.document_title,
                "page": h.page,
                "snippet": h.content[:280],
            }
            for n in cited
            if 1 <= n <= len(hits)
            for h in [hits[n - 1]]
        ]
        with user_conn(user) as conn, conn.cursor() as cur:
            cur.execute(
                "insert into public.messages (conversation_id, role, content, citations) values (%s,'assistant',%s,%s)",
                (cid, answer, Json(citations)),
            )
            cur.execute("update public.conversations set updated_at=now() where id=%s", (cid,))
            conn.commit()
        yield _sse("citations", citations)
        yield _sse("done", {"conversation_id": str(cid)})

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
