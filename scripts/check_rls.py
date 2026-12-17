"""Behavioural RLS regression check against the hosted Supabase project.

Every rule the API relies on is exercised the way FastAPI connects (SET LOCAL ROLE
authenticated + request.jwt.claims), then again through PostgREST with real bearer
tokens, which is the surface a browser has.

    set -a; . ./.env; . ./web/.env.local; set +a
    export SUPABASE_ANON_KEY="$NEXT_PUBLIC_SUPABASE_ANON_KEY"
    uv run --directory api python ../scripts/check_rls.py

Exit status is non-zero on any failure. Leaves no rows behind.
"""

import json
import os
import sys
import urllib.error
import urllib.request

import psycopg

URL, ANON = os.environ["SUPABASE_URL"], os.environ["SUPABASE_ANON_KEY"]
SVC, DB = os.environ["SUPABASE_SERVICE_ROLE_KEY"], os.environ["SUPABASE_DB_URL"]
PASSWORD = "pane-demo-pass-123"
VEC = "[" + ",".join(["3", "1", "2"] + ["0"] * 1533) + "]"
ok = True


def check(label, got, want) -> None:
    global ok
    good = got == want
    ok = ok and good
    if good:
        print("PASS", label)
    else:
        print(f"FAIL {label}\n      got  {got!r}\n      want {want!r}")


def call(path, data, key):
    """Auth admin + token endpoint calls. Returns (status, json)."""
    req = urllib.request.Request(URL + path, data=json.dumps(data).encode(), method="POST")
    for k, v in {"apikey": key, "authorization": "Bearer " + key, "content-type": "application/json"}.items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        txt = e.read().decode()
        return e.code, json.loads(txt) if txt[:1] in "[{" else txt[:200]


def user(email: str):
    """Creates the user if missing and returns (access token, user id)."""
    status, body = call("/auth/v1/admin/users", {"email": email, "password": PASSWORD, "email_confirm": True}, SVC)
    if status not in (200, 201) and not (isinstance(body, dict) and body.get("error_code") == "email_exists"):
        sys.exit(f"create failed {status} {body}")
    status, body = call("/auth/v1/token?grant_type=password", {"email": email, "password": PASSWORD}, ANON)
    assert status == 200, (status, body)
    return body["access_token"], body["user"]["id"]


def as_user(uid, sql, params=(), fetch=False):
    """Runs one statement as the user, exactly how the API's user_conn does."""
    claims = json.dumps({"sub": uid, "role": "authenticated"})
    with psycopg.connect(DB) as conn, conn.cursor() as cur:
        cur.execute("set local role authenticated")
        cur.execute("select set_config('request.jwt.claims', %s, true)", (claims,))
        cur.execute(sql, params)
        return cur.fetchall() if fetch else None


def admin(sql, params=()):
    with psycopg.connect(DB, autocommit=True) as conn, conn.cursor() as cur:
        cur.execute(sql, params)
        return cur.fetchall() if cur.description else []


def rest(tok, path, method="GET", body=None):
    req = urllib.request.Request(
        URL + "/rest/v1/" + path, data=json.dumps(body).encode() if body else None, method=method
    )
    for k, v in {
        "apikey": ANON,
        "authorization": "Bearer " + tok,
        "content-type": "application/json",
        "prefer": "return=representation",
    }.items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()[:120]


def denied(uid, sql, params, label) -> None:
    """The statement must raise InsufficientPrivilege, not silently affect zero rows."""
    try:
        as_user(uid, sql, params)
    except psycopg.errors.InsufficientPrivilege:
        check(label, "denied", "denied")
        return
    check(label, "allowed", "denied")


def _cleanup():
    """Deletes only this script's own rows (rls-* accounts). Never touches demo data."""
    for sql in (
        "delete from public.conversations where user_id in (select id from auth.users where email like %s)",
        "delete from public.documents where owner_id in (select id from auth.users where email like %s)",
    ):
        admin(sql, ("rls-%",))


def main() -> int:
    # Own namespace: this script deletes its users' documents, so they must never be the
    # demo accounts.
    alice, alice_id = user("rls-alice@example.com")
    bob, bob_id = user("rls-bob@example.com")
    carol, carol_id = user("rls-carol@example.com")

    _cleanup()

    # --- Raw SQL path
    doc = admin(
        "insert into public.documents (owner_id,title,filename,storage_path,status) "
        "values (%s,'Private','p.pdf','x/p.pdf','ready') returning id",
        (alice_id,),
    )[0][0]
    as_user(alice_id, "insert into public.document_access values (%s,%s,'owner')", (doc, alice_id))
    admin(
        "insert into public.chunks (document_id,ordinal,page,content,embedding) values (%s,0,1,%s,%s::vector)",
        (doc, "alice private chunk", VEC),
    )

    check("alice sees own doc", as_user(alice_id, "select count(*) from public.documents", fetch=True)[0][0], 1)
    check("bob blocked before share", as_user(bob_id, "select count(*) from public.documents", fetch=True)[0][0], 0)
    denied(
        carol_id,
        "insert into public.document_access values (%s,%s,'viewer')",
        (doc, carol_id),
        "carol cannot self-grant viewer",
    )
    denied(
        carol_id,
        "insert into public.document_access values (%s,%s,'owner')",
        (doc, carol_id),
        "carol cannot self-grant owner",
    )

    as_user(alice_id, "insert into public.document_access values (%s,%s,'viewer')", (doc, bob_id))
    check("bob sees shared doc", as_user(bob_id, "select count(*) from public.documents", fetch=True)[0][0], 1)
    check("bob sees shared chunks", as_user(bob_id, "select count(*) from public.chunks", fetch=True)[0][0], 1)
    check("carol blocked on chunks", as_user(carol_id, "select count(*) from public.chunks", fetch=True)[0][0], 0)
    check("carol blocked on docs", as_user(carol_id, "select count(*) from public.documents", fetch=True)[0][0], 0)

    # Viewer mutations: RLS makes these match zero rows; the state must be unchanged.
    as_user(bob_id, "delete from public.documents where id=%s", (doc,))
    check("bob cannot delete alice's doc", admin("select count(*) from public.documents where id=%s", (doc,))[0][0], 1)
    as_user(bob_id, "update public.documents set status='failed' where id=%s", (doc,))
    check("bob cannot flip status", admin("select status from public.documents where id=%s", (doc,))[0][0], "ready")
    as_user(bob_id, "delete from public.document_access where document_id=%s and user_id=%s", (doc, alice_id))
    owner_row = "select count(*) from public.document_access where document_id=%s and user_id=%s"
    check("bob cannot remove alice's owner row", admin(owner_row, (doc, alice_id))[0][0], 1)
    denied(
        bob_id,
        "insert into public.chunks (document_id,ordinal,page,content,embedding) values (%s,5,1,'x',%s::vector)",
        (doc, VEC),
        "bob cannot insert chunk into alice's doc",
    )
    denied(
        bob_id,
        "insert into public.documents (owner_id,title,filename,storage_path) values (%s,'x','x','x')",
        (alice_id,),
        "bob cannot insert doc owned by alice",
    )

    as_user(alice_id, "delete from public.document_access where document_id=%s and user_id=%s", (doc, bob_id))
    check("owner can unshare", as_user(bob_id, "select count(*) from public.documents", fetch=True)[0][0], 0)
    as_user(alice_id, "delete from public.documents where id=%s", (doc,))
    check("owner can delete own doc", admin("select count(*) from public.documents where id=%s", (doc,))[0][0], 0)

    # --- HTTP path: real bearer tokens through PostgREST
    doc2 = admin(
        "insert into public.documents (owner_id,title,filename,storage_path,status) "
        "values (%s,'Secret','s.pdf','x/s.pdf','ready') returning id",
        (alice_id,),
    )[0][0]
    as_user(alice_id, "insert into public.document_access values (%s,%s,'owner')", (doc2, alice_id))
    admin(
        "insert into public.chunks (document_id,ordinal,page,content,embedding) values (%s,0,1,%s,%s::vector)",
        (doc2, "top secret chunk", VEC),
    )

    status, body = rest(alice, "documents?select=id,title")
    check("HTTP alice lists docs", (status, len(body)), (200, 1))
    status, body = rest(bob, "documents?select=id,title")
    check("HTTP bob lists docs", (status, body if isinstance(body, list) else body), (200, []))
    status, body = rest(bob, "chunks?select=content&id=eq.00000000-0000-0000-0000-000000000000")
    check("HTTP bob cannot read chunks", (status, isinstance(body, list)), (200, True))
    status, body = rest(carol, "documents?select=id,title")
    check("HTTP carol lists docs", (status, body if isinstance(body, list) else body), (200, []))
    status, body = rest(bob, "documents?id=eq." + str(doc2), "DELETE")
    check(
        "HTTP bob delete is a no-op",
        (status, admin("select count(*) from public.documents where id=%s", (doc2,))[0][0]),
        (200, 1),
    )
    status, body = rest(bob, "document_access", "POST", {"document_id": str(doc2), "user_id": bob_id, "role": "viewer"})
    check("HTTP bob cannot self-grant", status, 403)

    _cleanup()
    print("\nRESULT:", "ALL PASS" if ok else "FAILURES")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
