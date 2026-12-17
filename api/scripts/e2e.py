import json, os, sys, urllib.request, urllib.error, uuid
SB, API = os.environ["SB_URL"], "http://127.0.0.1:8000"
ANON, SVC = os.environ["SB_ANON"], os.environ["SB_SECRET"]
ok = True
def check(label, got, want):
    global ok; good = got == want; ok &= good; print(("PASS" if good else "FAIL"), label, "" if good else f"\n      got  {got!r}\n      want {want!r}")
def http(method, url, token=None, key=None, body=None, raw=None, ctype="application/json"):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(url, data=data, method=method)
    if key: req.add_header("apikey", key)
    req.add_header("content-type", ctype)
    if token: req.add_header("authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            txt = r.read().decode(); return r.status, (json.loads(txt) if txt and txt[0] in "[{" else txt)
    except urllib.error.HTTPError as e: return e.code, e.read().decode()[:200]
def login(email):
    s, b = http("POST", f"{SB}/auth/v1/token?grant_type=password", key=ANON, body={"email": email, "password": "pane-demo-pass-123"}); return b["access_token"]
alice, bob = login("alice@example.com"), login("bob@example.com")
# --- clean slate for alice/bob
for t in (alice, bob):
    s, docs = http("GET", API + "/api/documents", t)
    for d in (docs if isinstance(docs, list) else []): http("DELETE", API + f"/api/documents/{d['id']}", t)
# --- make real PDFs (minimal, valid, one page each; page number is the proof)
def mini_pdf(text):
    stream = f"BT /F1 12 Tf 50 700 Td ({text}) Tj ET".encode()
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>", b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream", b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offs = b"%PDF-1.4\n", []
    for i, o in enumerate(objs, 1): offs.append(len(out)); out += f"{i} 0 obj\n".encode() + o + b"\nendobj\n"
    x = len(out); out += f"xref\n0 {len(objs)+1}\n0000000000 65535 f \n".encode() + "".join(f"{o:010d} 00000 n \n" for o in offs).encode() + f"trailer\n<< /Size {len(objs)+1} /Root 1 0 R >>\nstartxref\n{x}\n%%EOF".encode()
    return out
def upload(token, uid, name, data):
    path = f"documents/{uid}/{uuid.uuid4()}/{name}"
    s, _ = http("POST", f"{SB}/storage/v1/object/{path}", token, key=ANON, raw=data, ctype="application/pdf"); assert s in (200, 201), s
    return path
alice_id = http("GET", SB + "/auth/v1/user", alice, key=ANON)[1]["id"]; bob_id = http("GET", SB + "/auth/v1/user", bob, key=ANON)[1]["id"]
pa = upload(alice, alice_id, "secret.pdf", mini_pdf("The launch code for project Falcon is zebra-77 and it is stored in the Geneva vault."))
ps = upload(alice, alice_id, "shared.pdf", mini_pdf("The company holiday party is on December 20 at the harbor office."))
pb = upload(bob, bob_id, "bob.pdf", mini_pdf("Bob keeps his sourdough starter in a blue jar named Clifford."))
for tok, path, title in [(alice, pa, "Secret plan"), (alice, ps, "Holiday party"), (bob, pb, "Bob notes")]:
    s, d = http("POST", API + "/api/documents", tok, body={"storage_path": path, "title": title, "filename": "x.pdf"}); check(f"ingest {title} → 201 ready", (s, d.get("status"), d.get("page_count"), d.get("chunk_count")), (201, "ready", 1, 1))
# --- visibility
s, d = http("GET", API + "/api/documents", alice); check("alice lists 2 docs", sorted(x["title"] for x in d), ["Holiday party", "Secret plan"])
s, d = http("GET", API + "/api/documents", bob);   check("bob lists 1 doc", [x["title"] for x in d], ["Bob notes"])
# --- chat: bob asks about alice's private doc → must not answer from it
def chat(tok, q):
    s, txt = http("POST", API + "/api/chat", tok, body={"question": q}); events, cur = {}, None
    for line in txt.splitlines():
        if line.startswith("event: "): cur = line[7:]
        elif line.startswith("data: ") and cur: events.setdefault(cur, []).append(json.loads(line[6:]))
    return s, "".join(events.get("token", [])), events.get("citations", [[]])[0], events.get("done", [{}])[0]
s, ans, cites, done = chat(bob, "What is the launch code for project Falcon?"); check("bob: private doc absent from citations", [c["document_title"] for c in cites], ["Bob notes"] or []); check("bob: answer has no secret", "zebra-77" in ans, False)
def chat(tok, q, cid=None):
    s, txt = http("POST", API + "/api/chat", tok, body={"question": q, "conversation_id": cid}); events, cur = {}, None
    for line in txt.splitlines():
        if line.startswith("event: "): cur = line[7:]
        elif line.startswith("data: ") and cur: events.setdefault(cur, []).append(json.loads(line[6:]))
    return s, "".join(events.get("token", [])), events.get("citations", [[]])[0], events.get("done", [{}])[0]
s, ans, cites, done = chat(alice, "What is the launch code for project Falcon?")
check("alice: cites Secret plan", [c["document_title"] for c in cites], ["Secret plan"]); check("alice: answer has the secret", "zebra-77" in ans, True); check("alice: citation page/snippet", (cites[0]["page"], "zebra-77" in cites[0]["snippet"]), (1, True)); check("alice: SSE done has conversation_id", "conversation_id" in done, True)
cid = done["conversation_id"]
# --- multi-turn: follow-up in the same conversation
s, ans2, cites2, _ = chat(alice, "And where is it stored?", cid); check("follow-up stays in conversation", _["conversation_id"], cid)
s, msgs = http("GET", API + f"/api/conversations/{cid}/messages", alice); check("history persisted (user, assistant, user, assistant)", [m["role"] for m in msgs], ["user", "assistant", "user", "assistant"]); check("assistant msgs carry citations", [len(m["citations"] or []) for m in msgs if m["role"] == "assistant"], [1, 1])
check("history: assistant text matches streamed answer", msgs[1]["content"], ans)
# --- isolation of conversations
s, msgs = http("GET", API + f"/api/conversations/{cid}/messages", bob); check("bob cannot read alice's conversation", s, 404)
# --- share: alice shares holiday doc with bob
s, d = http("GET", API + "/api/documents", alice); hol = next(x for x in d if x["title"] == "Holiday party")
s, _ = http("POST", API + f"/api/documents/{hol['id']}/share", bob, body={"email": "alice@example.com"}); check("non-owner cannot share", s, 403)
s, _ = http("POST", API + f"/api/documents/{hol['id']}/share", alice, body={"email": "nobody@example.com"}); check("share to unknown email → 404", s, 404)
s, _ = http("POST", API + f"/api/documents/{hol['id']}/share", alice, body={"email": "bob@example.com"}); check("owner shares with bob → 204", s, 204)
s, d = http("GET", API + "/api/documents", bob); check("bob now lists 2 docs (viewer on Holiday)", sorted((x["title"], x["role"]) for x in d), [("Bob notes", "owner"), ("Holiday party", "viewer")])
s, ans, cites, _ = chat(bob, "When is the company holiday party?"); check("bob cites shared doc", [c["document_title"] for c in cites], ["Holiday party"]); check("bob answer has the date", "December 20" in ans, True)
# --- signed URL: viewer allowed, stranger not
s, d = http("GET", API + f"/api/documents/{hol['id']}/url", bob); check("viewer gets signed url", (s, "signedURL" in d.get("url", "") or "sign" in d.get("url", "")), (200, True))
s, _ = http("GET", f"{SB}/auth/v1/admin/users", key=SVC, body={"email": "carol@example.com", "password": "pane-demo-pass-123", "email_confirm": True})
carol = login("carol@example.com")
s, d = http("GET", API + "/api/documents", carol); check("carol lists 0 docs", d, [])
s, _ = http("GET", API + f"/api/documents/{hol['id']}/url", carol); check("stranger denied signed url", s, 404)
s, ans, cites, _ = chat(carol, "When is the company holiday party?"); check("stranger: no citations", cites, [])
# --- cross-user attack surface: carol tries to ingest alice's storage path / delete alice's doc
s, _ = http("POST", API + "/api/documents", carol, body={"storage_path": pa, "title": "steal", "filename": "x.pdf"}); check("cannot ingest another user's storage path", s, 403)
s, _ = http("DELETE", API + f"/api/documents/{hol['id']}", bob); check("viewer cannot delete shared doc", s, 404)
s, _ = http("DELETE", API + f"/api/documents/{hol['id']}/share/{bob_id}", alice); check("owner unshares → 204", s, 204)
s, d = http("GET", API + "/api/documents", bob); check("bob back to 1 doc after unshare", [x["title"] for x in d], ["Bob notes"])
# --- unauthenticated
s, _ = http("GET", API + "/api/documents"); check("no token → 401", s, 401)
s, _ = http("GET", API + "/api/documents", "not.a.jwt"); check("garbage token → 401", s, 401)
s, _ = http("GET", API + "/api/documents", ANON); check("anon key as bearer → 401", s, 401)
# --- delete
s, d = http("GET", API + "/api/documents", alice); sec = next(x for x in d if x["title"] == "Secret plan")
s, _ = http("DELETE", API + f"/api/documents/{sec['id']}", alice); check("owner deletes → 204", s, 204)
s, d = http("GET", API + "/api/documents", alice); check("alice has 1 doc after delete", [x["title"] for x in d], ["Holiday party"])
print("\nRESULT:", "ALL PASS" if ok else "FAILURES"); sys.exit(0 if ok else 1)
