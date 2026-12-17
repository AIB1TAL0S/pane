"""Document endpoints. Every row operation runs as the caller under RLS."""

from __future__ import annotations

from logging import getLogger
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException

from .auth import AuthUser, get_current_user
from .db import user_conn
from .ingest import DocumentError, chunk_pages, embed, parse_upload
from .schemas import DocumentCreate, DocumentOut, ShareRequest
from .security import (
    emails_by_id,
    storage_delete,
    storage_download,
    storage_signed_url,
    user_id_by_email,
)

router = APIRouter(prefix="/api/documents", tags=["documents"])

log = getLogger(__name__)


_COLS = """d.id, d.title, d.filename, d.status, d.error, d.page_count, d.chunk_count,
           d.created_at, a.role::text, d.owner_id"""


def _row(r) -> DocumentOut:
    return DocumentOut(
        id=r[0],
        title=r[1],
        filename=r[2],
        status=r[3],
        error=r[4],
        page_count=r[5],
        chunk_count=r[6],
        created_at=r[7].isoformat(),
        role=r[8],
        owner_id=r[9],
    )


@router.get("")
def list_documents(user: AuthUser = Depends(get_current_user)) -> list[DocumentOut]:
    with user_conn(user) as conn, conn.cursor() as cur:
        cur.execute(
            f"""select {_COLS} from public.documents d
                        join public.document_access a on a.document_id = d.id and a.user_id = %s
                        order by d.created_at desc""",
            (user.id,),
        )
        return [_row(r) for r in cur.fetchall()]


@router.post("", status_code=201)
def create_document(body: DocumentCreate, user: AuthUser = Depends(get_current_user)) -> DocumentOut:
    # The storage path must live under the caller's own prefix — RLS on storage.objects
    # enforced that at upload time; re-check so one user cannot ingest another's file.
    prefix = f"documents/{user.id}/"
    if not body.storage_path.startswith(prefix):
        raise HTTPException(403, "storage_path must be under your own prefix")
    doc_id = uuid4()
    with user_conn(user) as conn, conn.cursor() as cur:
        # No RETURNING here: with RLS, RETURNING makes Postgres read the new row back
        # under the SELECT policy (has_access), which the owner cannot pass until the
        # access row below exists. Read the row only after that row is in.
        cur.execute(
            """insert into public.documents (id, owner_id, title, filename, storage_path, status)
               values (%s, %s, %s, %s, %s, 'processing')""",
            (doc_id, user.id, body.title, body.filename, body.storage_path),
        )
        # Owner's access row first: every later policy needs has_access/owns_document.
        cur.execute("insert into public.document_access values (%s, %s, 'owner')", (doc_id, user.id))
        cur.execute("select created_at from public.documents where id = %s", (doc_id,))
        created_at = cur.fetchone()[0]
        conn.commit()
    failed = False
    try:
        data = storage_download(body.storage_path)
        pages = parse_upload(body.filename, data)
        chunks = chunk_pages(pages)
        if not chunks:
            raise DocumentError("no text could be extracted from this file")
        vectors = embed([c.content for c in chunks])
        with user_conn(user) as conn, conn.cursor() as cur:
            for i, (c, v) in enumerate(zip(chunks, vectors, strict=True)):
                cur.execute(
                    "insert into public.chunks (document_id, ordinal, page, content, embedding) "
                    "values (%s,%s,%s,%s,%s::vector)",
                    (doc_id, i, c.page, c.content, "[" + ",".join(map(repr, v)) + "]"),
                )
            cur.execute(
                "update public.documents set status='ready', page_count=%s, chunk_count=%s, error=null where id=%s",
                (len(pages), len(chunks), doc_id),
            )
            conn.commit()
    except Exception as e:
        # Only our own messages are safe to show: a provider or storage exception can
        # carry endpoint details and a masked key prefix, and is not the viewer's to see.
        detail = str(e) if isinstance(e, DocumentError) else "ingest failed; see the API logs"
        log.exception("ingest failed for document %s", doc_id)
        with user_conn(user) as conn, conn.cursor() as cur:
            cur.execute(
                "update public.documents set status='failed', error=%s where id=%s",
                (detail, doc_id),
            )
            conn.commit()
        failed = True
        raise HTTPException(422, f"ingest failed: {detail}") from e
    finally:
        # A failed document can never be queried, so its file is dead weight. The row
        # stays so the user can see why it failed and delete it.
        if failed:
            try:
                storage_delete(body.storage_path)
            except Exception:
                log.exception("could not remove file of failed document %s", doc_id)
    return DocumentOut(
        id=doc_id,
        title=body.title,
        filename=body.filename,
        status="ready",
        error=None,
        page_count=len(pages),
        chunk_count=len(chunks),
        created_at=created_at.isoformat(),
        role="owner",
        owner_id=user.id,
    )


@router.delete("/{doc_id}", status_code=204)
def delete_document(doc_id: UUID, user: AuthUser = Depends(get_current_user)) -> None:
    with user_conn(user) as conn, conn.cursor() as cur:
        # RLS leaves nothing visible to a non-owner → 404, and owner_id guards the role.
        cur.execute(
            "select storage_path from public.documents where id = %s and owner_id = %s",
            (doc_id, user.id),
        )
        row = cur.fetchone()
        if row is None:
            raise HTTPException(404, "document not found or not yours")
    # Remove the file first: if storage fails, the DB is untouched (no orphan-less row).
    storage_delete(row[0])
    with user_conn(user) as conn, conn.cursor() as cur:
        cur.execute("delete from public.documents where id = %s and owner_id = %s", (doc_id, user.id))
        conn.commit()


@router.post("/{doc_id}/share", status_code=204)
def share(doc_id: UUID, body: ShareRequest, user: AuthUser = Depends(get_current_user)) -> None:
    target = user_id_by_email(body.email)
    if target is None:
        raise HTTPException(404, "no user with that email")
    with user_conn(user) as conn, conn.cursor() as cur:
        # Policy only lets the owner insert; a non-owner gets an RLS violation → 403.
        try:
            cur.execute(
                "insert into public.document_access values (%s,%s,'viewer') "
                "on conflict (document_id, user_id) do nothing",
                (doc_id, target),
            )
            conn.commit()
        except Exception as e:
            conn.rollback()
            raise HTTPException(403, "only the owner can share") from e


@router.delete("/{doc_id}/share/{target_id}", status_code=204)
def unshare(doc_id: UUID, target_id: UUID, user: AuthUser = Depends(get_current_user)) -> None:
    with user_conn(user) as conn, conn.cursor() as cur:
        cur.execute(
            "delete from public.document_access where document_id=%s and user_id=%s and role='viewer'",
            (doc_id, target_id),
        )
        conn.commit()


@router.get("/{doc_id}/chunks")
def list_chunks(doc_id: UUID, user: AuthUser = Depends(get_current_user)) -> list[dict]:
    """Every chunk of one document, in reading order. RLS: empty for a document the caller cannot read."""
    with user_conn(user) as conn, conn.cursor() as cur:
        cur.execute(
            """select c.id::text, c.ordinal, c.page, c.content, d.title, d.status
               from public.chunks c join public.documents d on d.id = c.document_id
               where c.document_id = %s order by c.ordinal""",
            (doc_id,),
        )
        return [
            {"id": r[0], "ordinal": r[1], "page": r[2], "content": r[3], "document_title": r[4], "status": r[5]}
            for r in cur.fetchall()
        ]


@router.get("/{doc_id}/url")
def signed_url(doc_id: UUID, user: AuthUser = Depends(get_current_user)) -> dict:
    with user_conn(user) as conn, conn.cursor() as cur:
        cur.execute("select storage_path from public.documents where id=%s", (doc_id,))  # RLS: 404 if no access
        row = cur.fetchone()
    if row is None:
        raise HTTPException(404, "document not found")
    return {"url": storage_signed_url(row[0])}


@router.get("/{doc_id}/shares")
def list_shares(doc_id: UUID, user: AuthUser = Depends(get_current_user)) -> list[dict]:
    with user_conn(user) as conn, conn.cursor() as cur:
        cur.execute(
            """select a.user_id, a.role from public.document_access a
               join public.documents d on d.id = a.document_id
               where a.document_id=%s and d.owner_id=%s and a.role='viewer'""",
            (doc_id, user.id),
        )
        viewers = [(r[0], r[1]) for r in cur.fetchall()]
    # Emails are display labels. RLS already restricted `viewers` to the caller's own shares;
    # auth.users is not readable as `authenticated`, so the labels are looked up as service role.
    emails = emails_by_id([v[0] for v in viewers])
    return [{"user_id": uid, "role": role, "email": emails.get(uid)} for uid, role in viewers]
