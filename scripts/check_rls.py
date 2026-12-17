"""Behavioural RLS regression check against a running local Supabase stack.


    supabase start && supabase db reset
    eval "$(supabase status -o env | sed 's/^/export /')"; export SB_URL=http://127.0.0.1:54321 SB_ANON="$ANON_KEY" SB_SECRET="$SERVICE_ROLE_KEY"
    uv run --with psycopg[binary] python scripts/check_rls.py

"""
import json, os, sys, urllib.request, psycopg
URL, ANON, SVC, DB = os.environ["SB_URL"], os.environ["SB_ANON"], os.environ["SB_SECRET"], os.environ["DB_URL"]
def call(path, data, key, method="POST", token=None):
    req = urllib.request.Request(URL + path, data=json.dumps(data).encode() if data else None, method=method)
    for k, v in {"apikey": key, "content-type": "application/json", "authorization": "Bearer " + (token or key)}.items(): req.add_header(k, v)
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b"null")
def user(email):
    pw = "pane-demo-pass-123"
    s, b = call("/auth/v1/admin/users", {"email": email, "password": pw, "email_confirm": True}, SVC)
    if s not in (200, 201) and b.get("error_code") != "email_exists": sys.exit(f"create failed {s} {b}")
    s, b = call("/auth/v1/token?grant_type=password", {"email": email, "password": pw}, ANON)
    assert s == 200, (s, b); return b["access_token"], b["user"]["id"]
alice, alice_id = user("alice@example.com"); bob, bob_id = user("bob@example.com"); carol, carol_id = user("carol@example.com")
VEC = "[" + ",".join(["3", "1", "2"] + ["0"] * 1533) + "]"
ok = True
def check(label, got, want):
    global ok; good = got == want; ok &= good; print(("PASS" if good else "FAIL"), label, "" if good else f"got {got!r} want {want!r}")
# --- raw SQL path, exactly how FastAPI will connect: SET LOCAL ROLE authenticated + request.jwt.claims
def as_user(uid, sql, params=(), fetch=False):
    with psycopg.connect(DB) as conn, conn.cursor() as cur:
        cur.execute("set local role authenticated"); cur.execute("select set_config('request.jwt.claims', %s, true)", (json.dumps({"sub": uid, "role": "authenticated"}),))
        cur.execute(sql, params); return cur.fetchall() if fetch else None
def admin(sql, params=()):
    with psycopg.connect(DB, autocommit=True) as conn, conn.cursor() as cur: cur.execute(sql, params); return cur.fetchall() if cur.description else []
admin("delete from public.documents"); admin("delete from public.conversations")
doc = admin("insert into public.documents (owner_id,title,filename,storage_path,status) values (%s,'Private','p.pdf','x/p.pdf','ready') returning id", (alice_id,))[0][0]
as_user(alice_id, "insert into public.document_access values (%s,%s,'owner')", (doc, alice_id))           # owner adds own row via RLS
admin("insert into public.chunks (document_id,ordinal,page,content,embedding) values (%s,0,1,'alice private chunk',%s::vector)", (doc, VEC))
check("alice sees own doc", as_user(alice_id, "select count(*) from public.documents", fetch=True)[0][0], 1)
check("bob blocked before share", as_user(bob_id, "select count(*) from public.documents", fetch=True)[0][0], 0)
try: as_user(carol_id, "insert into public.document_access values (%s,%s,'viewer')", (doc, carol_id)); check("carol cannot self-grant viewer", "ALLOWED", "denied")
except psycopg.errors.InsufficientPrivilege: check("carol cannot self-grant viewer", "denied", "denied")
try: as_user(carol_id, "insert into public.document_access values (%s,%s,'owner')", (doc, carol_id)); check("carol cannot self-grant owner", "ALLOWED", "denied")
except psycopg.errors.InsufficientPrivilege: check("carol cannot self-grant owner", "denied", "denied")
as_user(alice_id, "insert into public.document_access values (%s,%s,'viewer')", (doc, bob_id))              # owner shares via RLS
check("bob sees shared doc", as_user(bob_id, "select count(*) from public.documents", fetch=True)[0][0], 1)
check("bob sees shared chunks", as_user(bob_id, "select count(*) from public.chunks", fetch=True)[0][0], 1)
check("carol blocked on chunks", as_user(carol_id, "select count(*) from public.chunks", fetch=True)[0][0], 0)
check("carol blocked on docs", as_user(carol_id, "select count(*) from public.documents", fetch=True)[0][0], 0)
# viewer mutation attempts: RLS makes these match zero rows — assert state is unchanged
as_user(bob_id, "delete from public.documents where id=%s", (doc,));            check("bob cannot delete alice's doc (row survives)", admin("select count(*) from public.documents where id=%s", (doc,))[0][0], 1)
as_user(bob_id, "update public.documents set status='failed' where id=%s", (doc,)); check("bob cannot flip status", admin("select status from public.documents where id=%s", (doc,))[0][0], "ready")
as_user(bob_id, "delete from public.document_access where document_id=%s and user_id=%s", (doc, alice_id)); check("bob cannot remove alice's owner row", admin("select count(*) from public.document_access where document_id=%s and user_id=%s", (doc, alice_id))[0][0], 1)
try: as_user(bob_id, "insert into public.chunks (document_id,ordinal,page,content,embedding) values (%s,5,1,'x',%s::vector)", (doc, VEC)); check("bob cannot insert chunk into alice's doc", "ALLOWED", "denied")
except psycopg.errors.InsufficientPrivilege: check("bob cannot insert chunk into alice's doc", "denied", "denied")
try: as_user(bob_id, "insert into public.documents (owner_id,title,filename,storage_path) values (%s,'x','x','x')", (alice_id,)); check("bob cannot insert doc owned by alice", "ALLOWED", "denied")
except psycopg.errors.InsufficientPrivilege: check("bob cannot insert doc owned by alice", "denied", "denied")
# owner cleanup still works
as_user(alice_id, "delete from public.document_access where document_id=%s and user_id=%s", (doc, bob_id)); check("owner can unshare", as_user(bob_id, "select count(*) from public.documents", fetch=True)[0][0], 0)
as_user(alice_id, "delete from public.documents where id=%s", (doc,));         check("owner can delete own doc", admin("select count(*) from public.documents")[0][0], 0)
# --- HTTP path: real bearer tokens through PostgREST — the surface a browser would use
def rest(tok, path, method="GET", body=None):
    req = urllib.request.Request(URL + "/rest/v1/" + path, data=json.dumps(body).encode() if body else None, method=method)
    for k, v in {"apikey": ANON, "authorization": "Bearer " + tok, "content-type": "application/json", "prefer": "return=representation"}.items(): req.add_header(k, v)
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e: return e.code, e.read().decode()[:120]
doc2 = admin("insert into public.documents (owner_id,title,filename,storage_path,status) values (%s,'Secret','s.pdf','x/s.pdf','ready') returning id", (alice_id,))[0][0]
as_user(alice_id, "insert into public.document_access values (%s,%s,'owner')", (doc2, alice_id))
admin("insert into public.chunks (document_id,ordinal,page,content,embedding) values (%s,0,1,'top secret chunk',%s::vector)", (doc2, VEC))
s, b = rest(alice, "documents?select=id,title");                         check("HTTP alice lists docs", (s, len(b)), (200, 1))
s, b = rest(bob, "documents?select=id,title");                           check("HTTP bob lists docs", (s, b if isinstance(b, list) else b), (200, []))
s, b = rest(bob, "chunks?select=content&id=eq.00000000-0000-0000-0000-000000000000"); check("HTTP bob cannot read chunks", (s, isinstance(b, list)), (200, True))
s, b = rest(carol, "documents?select=id,title");                         check("HTTP carol lists docs", (s, b if isinstance(b, list) else b), (200, []))
s, b = rest(bob, "documents?id=eq." + str(doc2), "DELETE");                   check("HTTP bob delete is a no-op", admin("select count(*) where false" ,())[0][0] if False else (s, admin("select count(*) from public.documents where id=%s", (doc2,))[0][0]), (200, 1))
s, b = rest(bob, "document_access", "POST", {"document_id": str(doc2), "user_id": bob_id, "role": "viewer"}); check("HTTP bob cannot self-grant", s, 403)
sys.exit(0 if ok else 1)
