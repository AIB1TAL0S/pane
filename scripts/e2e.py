"""End-to-end isolation check against the hosted Supabase project and a running API.

    set -a; . ./.env; . ./web/.env.local; set +a
    export SUPABASE_ANON_KEY="$NEXT_PUBLIC_SUPABASE_ANON_KEY"
    uv run python scripts/stub_llm.py &                 # or a real provider in the root .env
    uv run --directory api uvicorn app.main:app         # API with OPENAI_BASE_URL at the stub
    uv run --with psycopg python scripts/e2e.py

Three users ingest real one-page PDFs; every cross-user path is then probed over HTTP:
listing, retrieval, citations, history, sharing, signed URLs, deletes, bad tokens.
Exit status is non-zero on any failure.

Documents are removed by the next run's clean slate; conversations have no delete route,
so they are removed directly at the end of each run.
"""

import json
import os
import sys
import urllib.error
import urllib.request
import uuid

import psycopg

# Not API_URL: `supabase status -o env` exports that name for the Supabase gateway.
SB, API = os.environ["SUPABASE_URL"], os.environ.get("PANE_API_URL", "http://127.0.0.1:8000")
ANON, SVC = os.environ["SUPABASE_ANON_KEY"], os.environ["SUPABASE_SERVICE_ROLE_KEY"]
PASSWORD = "pane-demo-pass-123"
ok = True


def check(label, got, want) -> None:
    global ok
    good = got == want
    ok = ok and good
    if good:
        print("PASS", label)
    else:
        print(f"FAIL {label}\n      got  {got!r}\n      want {want!r}")


def http(method, url, token=None, key=None, body=None, raw=None, ctype="application/json"):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(url, data=data, method=method)
    if key:
        req.add_header("apikey", key)
    req.add_header("content-type", ctype)
    if token:
        req.add_header("authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            txt = r.read().decode()
            if not txt:  # 204 and the like
                return r.status, None
            return r.status, json.loads(txt) if txt[0] in "[{" else txt
    except urllib.error.HTTPError as e:
        txt = e.read().decode()
        return e.code, json.loads(txt) if txt[:1] in "[{" else txt[:200]


def user(email) -> tuple[str, str]:
    """Creates the user if missing and returns (access token, user id)."""
    status, body = http(
        "POST",
        SB + "/auth/v1/admin/users",
        key=SVC,
        token=SVC,
        body={"email": email, "password": PASSWORD, "email_confirm": True},
    )
    if status not in (200, 201) and not (isinstance(body, dict) and body.get("error_code") == "email_exists"):
        sys.exit(f"create failed {status} {body}")
    tok = login(email)
    status, body = http("GET", SB + "/auth/v1/user", tok, key=ANON)
    assert status == 200, (status, body)
    return tok, body["id"]


def login(email) -> str:
    _, body = http(
        "POST",
        f"{SB}/auth/v1/token?grant_type=password",
        key=ANON,
        body={"email": email, "password": PASSWORD},
    )
    return body["access_token"]


def chat(tok, q, cid=None):
    """Returns (status, answer text, citations, done event)."""
    status, txt = http("POST", API + "/api/chat", tok, body={"question": q, "conversation_id": cid})
    events: dict[str, list] = {}
    cur = None
    for line in txt.splitlines():
        if line.startswith("event: "):
            cur = line[7:]
        elif line.startswith("data: ") and cur:
            events.setdefault(cur, []).append(json.loads(line[6:]))
    answer = "".join(events.get("token", []))
    return status, answer, events.get("citations", [[]])[0], events.get("done", [{}])[0]


def mini_pdf(text: str) -> bytes:
    """A minimal valid one-page PDF. The page number in the citation is the proof."""
    stream = f"BT /F1 12 Tf 50 700 Td ({text}) Tj ET".encode()
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out, offs = b"%PDF-1.4\n", []
    for i, obj in enumerate(objs, 1):
        offs.append(len(out))
        out += f"{i} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += "".join(f"{o:010d} 00000 n \n" for o in offs).encode()
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    return out


def upload(token, uid, name, data) -> str:
    """Uploads as the user, through the storage policies, and returns the object path."""
    path = f"documents/{uid}/{uuid.uuid4()}/{name}"
    status, _ = http("POST", f"{SB}/storage/v1/object/{path}", token, key=ANON, raw=data, ctype="application/pdf")
    assert status in (200, 201), status
    return path


# Own namespace: this script deletes its users' documents, so they must never be the
# accounts a person signs in with.
ALICE, BOB, CAROL = ("e2e-" + n + "@example.com" for n in ("alice", "bob", "carol"))


def main() -> int:
    alice, alice_id = user(ALICE)
    bob, bob_id = user(BOB)

    # Clean slate for alice and bob (carol owns nothing until the attack surface tests).
    for tok in (alice, bob):
        _, docs = http("GET", API + "/api/documents", tok)
        for doc in docs if isinstance(docs, list) else []:
            http("DELETE", API + f"/api/documents/{doc['id']}", tok)

    secret = upload(
        alice,
        alice_id,
        "secret.pdf",
        mini_pdf("The launch code for project Falcon is zebra-77 and it is stored in the Geneva vault."),
    )
    shared = upload(
        alice,
        alice_id,
        "shared.pdf",
        mini_pdf("The company holiday party is on December 20 at the harbor office."),
    )
    bob_doc = upload(
        bob,
        bob_id,
        "bob.pdf",
        mini_pdf("Bob keeps his sourdough starter in a blue jar named Clifford."),
    )
    for tok, path, title in [
        (alice, secret, "Secret plan"),
        (alice, shared, "Holiday party"),
        (bob, bob_doc, "Bob notes"),
    ]:
        status, doc = http(
            "POST",
            API + "/api/documents",
            tok,
            body={"storage_path": path, "title": title, "filename": "x.pdf"},
        )
        if status != 201:
            # Keep going only on a clean ingest: every later check needs these documents.
            print(f"FAIL ingest {title} -> {status}: {doc}")
            return 1
        got = (status, doc.get("status"), doc.get("page_count"), doc.get("chunk_count"))
        check(f"ingest {title} -> 201 ready", got, (201, "ready", 1, 1))

    # Visibility
    _, docs = http("GET", API + "/api/documents", alice)
    check("alice lists 2 docs", sorted(d["title"] for d in docs), ["Holiday party", "Secret plan"])
    _, docs = http("GET", API + "/api/documents", bob)
    check("bob lists 1 doc", [d["title"] for d in docs], ["Bob notes"])

    # Retrieval isolation: bob asks about alice's private document.
    _, answer, cites, _ = chat(bob, "What is the launch code for project Falcon?")
    check("bob: private doc absent from citations", [c["document_title"] for c in cites], ["Bob notes"])
    check("bob: answer has no secret", "zebra-77" in answer, False)

    # Owner asks the same question.
    _, answer, cites, done = chat(alice, "What is the launch code for project Falcon?")
    check("alice: cites Secret plan", [c["document_title"] for c in cites], ["Secret plan"])
    check("alice: answer has the secret", "zebra-77" in answer, True)
    check("alice: citation page/snippet", (cites[0]["page"], "zebra-77" in cites[0]["snippet"]), (1, True))
    check("alice: SSE done has conversation_id", "conversation_id" in done, True)
    cid = done["conversation_id"]

    # Multi-turn in the same conversation.
    _, _, _, done = chat(alice, "And where is it stored?", cid)
    check("follow-up stays in conversation", done["conversation_id"], cid)
    _, msgs = http("GET", API + f"/api/conversations/{cid}/messages", alice)
    check(
        "history persisted (user, assistant, user, assistant)",
        [m["role"] for m in msgs],
        ["user", "assistant", "user", "assistant"],
    )
    check(
        "assistant msgs carry citations",
        [len(m["citations"] or []) for m in msgs if m["role"] == "assistant"],
        [1, 1],
    )
    check("history: assistant text matches streamed answer", msgs[1]["content"], answer)

    # Conversations are private.
    status, _ = http("GET", API + f"/api/conversations/{cid}/messages", bob)
    check("bob cannot read alice's conversation", status, 404)

    # Sharing: alice shares the holiday document with bob.
    _, docs = http("GET", API + "/api/documents", alice)
    holiday = next(d for d in docs if d["title"] == "Holiday party")
    status, _ = http("POST", API + f"/api/documents/{holiday['id']}/share", bob, body={"email": ALICE})
    check("non-owner cannot share", status, 403)
    status, _ = http("POST", API + f"/api/documents/{holiday['id']}/share", alice, body={"email": "nobody@example.com"})
    check("share to unknown email -> 404", status, 404)
    status, _ = http("POST", API + f"/api/documents/{holiday['id']}/share", alice, body={"email": BOB})
    check("owner shares with bob -> 204", status, 204)
    _, docs = http("GET", API + "/api/documents", bob)
    check(
        "bob now lists 2 docs (viewer on Holiday)",
        sorted((d["title"], d["role"]) for d in docs),
        [("Bob notes", "owner"), ("Holiday party", "viewer")],
    )
    _, answer, cites, _ = chat(bob, "When is the company holiday party?")
    check("bob cites shared doc", [c["document_title"] for c in cites], ["Holiday party"])
    check("bob answer has the date", "December 20" in answer, True)

    # Source viewer: chunks follow the same access as the document itself.
    status, chunks = http("GET", API + f"/api/documents/{holiday['id']}/chunks", bob)
    prefix = "The company holiday party"
    first = chunks[0]["content"][: len(prefix)] if chunks else ""
    check("viewer reads chunks", (status, len(chunks) > 0, first), (200, True, prefix))

    # Signed URL: a viewer may fetch it, a stranger may not.
    status, doc = http("GET", API + f"/api/documents/{holiday['id']}/url", bob)
    url = doc.get("url", "")
    check("viewer gets signed url", (status, "signedURL" in url or "sign" in url), (200, True))

    carol, _ = user(CAROL)
    _, docs = http("GET", API + "/api/documents", carol)
    check("carol lists 0 docs", docs, [])
    status, _ = http("GET", API + f"/api/documents/{holiday['id']}/url", carol)
    check("stranger denied signed url", status, 404)
    status, chunks = http("GET", API + f"/api/documents/{holiday['id']}/chunks", carol)
    check("stranger gets no chunks", (status, chunks), (200, []))
    _, _, cites, _ = chat(carol, "When is the company holiday party?")
    check("stranger: no citations", cites, [])

    # Cross-user attack surface: carol tries to ingest alice's object; a viewer tries to delete.
    status, _ = http(
        "POST", API + "/api/documents", carol, body={"storage_path": secret, "title": "steal", "filename": "x.pdf"}
    )
    check("cannot ingest another user's storage path", status, 403)
    status, _ = http("DELETE", API + f"/api/documents/{holiday['id']}", bob)
    check("viewer cannot delete shared doc", status, 404)
    status, _ = http("DELETE", API + f"/api/documents/{holiday['id']}/share/{bob_id}", alice)
    check("owner unshares -> 204", status, 204)
    _, docs = http("GET", API + "/api/documents", bob)
    check("bob back to 1 doc after unshare", [d["title"] for d in docs], ["Bob notes"])
    status, chunks = http("GET", API + f"/api/documents/{holiday['id']}/chunks", bob)
    check("unshared viewer gets no chunks", (status, chunks), (200, []))

    # Unauthenticated and malformed credentials.
    status, _ = http("GET", API + "/api/documents")
    check("no token -> 401", status, 401)
    status, _ = http("GET", API + "/api/documents", "not.a.jwt")
    check("garbage token -> 401", status, 401)
    status, _ = http("GET", API + "/api/documents", ANON)
    check("anon key as bearer -> 401", status, 401)

    # Delete removes the document and its chunks; the file goes first.
    _, docs = http("GET", API + "/api/documents", alice)
    secret_doc = next(d for d in docs if d["title"] == "Secret plan")
    status, _ = http("DELETE", API + f"/api/documents/{secret_doc['id']}", alice)
    check("owner deletes -> 204", status, 204)
    _, docs = http("GET", API + "/api/documents", alice)
    check("alice has 1 doc after delete", [d["title"] for d in docs], ["Holiday party"])

    print("\nRESULT:", "ALL PASS" if ok else "FAILURES")
    # Conversations have no delete route; clear the ones this run created.
    with psycopg.connect(os.environ["SUPABASE_DB_URL"], autocommit=True) as conn, conn.cursor() as cur:
        cur.execute(
            """delete from public.conversations where user_id in
               (select id from auth.users where email = any(%s))""",
            ([ALICE, BOB, CAROL],),
        )
        print(f"cleaned {cur.rowcount} conversations")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
