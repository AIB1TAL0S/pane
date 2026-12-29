<div align="center">

# Pane

**Ask your documents. Answers you can check — and only ever see the documents you have access to.**

A small RAG app: upload PDFs, text or Markdown, ask questions, get a streamed answer with clickable citations. Access is enforced by **Postgres row-level security**, not by application code — the API runs every query *as the caller*.

Next.js 16 · FastAPI · Supabase (Auth, Postgres + pgvector + FTS, Storage, RLS) · any OpenAI-compatible model · optional Jina reranker

[Features](#-features) · [How it works](#-how-it-works) · [Why RLS](#-why-rls-instead-of-app-code-checks) · [Screens](#-screens) · [Install](#-install) · [Configure](#-configure) · [Verified behaviour](#-verified-behaviour) · [Limitations](#️-limitations--honest-notes)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/landing-dark.png">
  <img src="docs/landing-light.png" alt="Pane landing page: headline, a mock answer with two citation chips, the three-step explanation and a 'Who sees what' section quoting the chunks RLS policy" width="100%">
</picture>

*The live landing page at <https://pane-web-gold.vercel.app>. Dark/light follows the viewer's system theme — both variants are real screenshots.*

</div>

---

## ✨ Features

| | |
|---|---|
| **Permissions in the database** | Every `documents`/`chunks`/`messages` query runs under `SET LOCAL ROLE authenticated` with the caller's JWT claims. The search SQL has **no `owner_id` filter** — Postgres drops unreachable rows before ranking. |
| **Answers with receipts** | Citations are `[n]` markers resolved to a chunk: document title, page number, snippet. Hover previews the passage; click opens the source viewer scrolled to that chunk. |
| **Hybrid retrieval** | Vector (pgvector HNSW, cosine) + full-text (`websearch_to_tsquery`, `ts_rank_cd`), 50 each, fused by Reciprocal Rank Fusion (k = 60). Optional Jina rerank of the top 20 → keep 5. |
| **Streaming** | Server-sent events: `token` events as the model writes, then one `citations` event, then `done`. The assistant row is written only after the stream completes. |
| **Share by email** | Owner adds a `viewer` row; the recipient needs a Pane account with that email. Viewers get a 600-second signed URL — they never touch Storage directly. |
| **Honest ingest** | PDF, TXT, Markdown. Anything else becomes a `failed` row with a user-visible reason and the uploaded file is removed. A failure never leaves a half-processed document. |
| **Provider-agnostic** | Any OpenAI-compatible endpoint for embeddings and chat (`OPENAI_BASE_URL`). Reranking is the only optional extra. |
| **Deployed as two Vercel projects** | API (Python) and web (Node) have different runtimes. Both connect to one hosted Supabase project. |

---

## 🧠 How it works

```mermaid
flowchart LR
    B([Browser · Supabase Auth]) -->|"POST /api/chat<br/>Bearer JWT"| N[Next.js client]
    N -->|forward token| F[FastAPI get_current_user<br/>verify signature vs JWKS · iss · aud · exp]
    F --> C[user_conn<br/>SET LOCAL ROLE authenticated<br/>set request.jwt.claims]
    C --> V[(vector arm<br/>embedding &lt;=&gt; cosine · HNSW)]
    C --> K[(keyword arm<br/>tsv @@ websearch_to_tsquery)]
    V --> R[RRF k=60]
    K --> R
    R -->|JINA_API_KEY set| J[Jina rerank top 20 → 5]
    R -->|no key| T[fused top 5]
    J --> L[LLM: system + 10 turns + 5 passages + question]
    T --> L
    L -->|token* → citations → done| B
    L -. after stream .-> M[(messages: user + assistant rows)]
```

<img src="docs/request-flow.png" alt="Request-flow diagram across four lanes — Browser, FastAPI, Postgres under RLS, Providers — showing JWT verification, the caller-scoped connection, hybrid retrieval, rerank, the chat model and the SSE response" width="100%">

*One question end to end. The bearer JWT is the only identity input; the service-role key is used for Storage and the share-recipient lookup, never for a documents or chunks query.*

### Ingest

1. The browser uploads bytes to Storage under `documents/<ownerId>/<docId>/<filename>` (a private bucket; the storage policy allows only the caller's own prefix).
2. The browser calls `POST /api/documents` with the storage path, title and filename.
3. The API inserts the `documents` row (`processing`) and the owner's `document_access` row, downloads the bytes with the service role, parses (`pypdf` for PDF — page numbers kept; TXT/MD are one page), chunks to ~500 tokens (`TARGET_CHARS = 2000`, hard cap 4000, never across a page), embeds in batches of 96 and inserts `chunks`, then flips the row to `ready` with `page_count` and `chunk_count`.
4. Any failure → row `failed` with a user-safe message (`DocumentError` text; anything else becomes *"ingest failed; see the API logs"*), the file is deleted, and the request answers `422`.

### Retrieve + answer

1. `POST /api/chat` embeds the question, runs both arms under the caller's RLS and `status = 'ready'`, fuses with RRF.
2. With `JINA_API_KEY`: the fused top 20 are reranked, the best 5 are kept. Without it: the fused top 5, and no rerank call is made at all.
3. The system prompt says: answer **only** from the numbered passages, cite `[n]`, and say plainly when they don't contain the answer. The last 10 turns of the conversation are included as history; `temperature 0.2`.
4. The user message is saved before the model is called. If the model call fails, an `error` SSE event is emitted carrying only the exception class, the detail is logged, and **no assistant row is written**.

### Data model

<img src="docs/schema.png" alt="Entity-relationship diagram: documents, chunks (embedding vector(1536), generated tsv), document_access (owner/viewer), conversations, messages, plus auth.users and the storage.objects bucket" width="100%">

*`supabase/migrations/0001_schema.sql`. `access_role` is an enum; `chunks.tsv` is a generated column; all foreign keys cascade on delete. Storage policies (in `0002_storage.sql`) are prefix-based, not row-based.*

---

## 🔒 Why RLS instead of app-code checks

The usual way to build this is a `WHERE owner_id = current_user` clause in every query, plus a helper like `assert_can_read(doc_id)` called before each handler. That works until someone adds a query and forgets the clause — and nothing tells you.

Pane moves the rule into the database, where every query has to pass it:

```sql
create policy chunks_select on public.chunks for select
  to authenticated using (public.has_access(document_id));
```

**How the API cooperates** (`api/app/db.py`, `api/app/auth.py`):

```python
cur.execute("set local role authenticated")
cur.execute("select set_config('request.jwt.claims', %s, true)", (db_claims(user),))
```

- **The token is the only trusted input.** `get_current_user` verifies the JWT signature against the project's JWKS (key chosen by `kid`, cached 10 minutes), and requires `iss == <supabase_url>/auth/v1`, `aud == "authenticated"`, and a valid `exp`. Anything else is a `401` — including the anon key used as a bearer (asserted in `e2e.py`).
- **Every query is impersonated.** `user_conn` opens a transaction, switches to `role authenticated` and installs the caller's claims as `request.jwt.claims`, so `auth.uid()` inside every policy is the caller. `SET LOCAL` is scoped to the transaction: the connection can never be left impersonating someone.
- **No app-level ownership filter exists to forget.** Look at `search.py`: the vector and keyword arms join `chunks` to `documents` and filter on `status = 'ready'` only. The comment at the top of the file is the design: *"Postgres RLS removes any chunk the caller cannot read BEFORE ranking."* The model is therefore never shown a document the caller can't read, and so cannot cite one.
- **Denials are not "zero rows" where they must not be.** A viewer trying to insert a `chunks` row, or a stranger granting themselves access, hits `InsufficientPrivilege` — the `with check` clauses reject the write outright. `check_rls.py` asserts that this raises, not that it silently does nothing.
- **The service-role key is deliberately narrow.** `security.py` uses it for exactly four things: `storage_download`, `storage_delete`, `storage_signed_url`, and `emails_by_id` / `user_id_by_email` (Auth admin lookups). Its module docstring: *"Only for Storage and user lookup — never for rows."* Every function in `documents.py`, `chat.py` and `search.py` that touches a table goes through `user_conn`.

**Who sees what** — every policy, both ways:

<img src="docs/rls-matrix.png" alt="RLS matrix: rows are documents, chunks, document_access, conversations, messages and storage.objects; columns are owner, viewer and stranger; each cell states the permitted or denied operation" width="100%">

*Every cell is backed by a named assertion in `scripts/check_rls.py`. Note the deliberate asymmetry: a viewer's `UPDATE`/`DELETE` on `documents` matches zero rows (RLS `using` clause), while a viewer's `INSERT` into `chunks` raises (RLS `with check`). Both leave the owner's data untouched.*

Two things RLS does **not** cover, and the API handles explicitly: the storage-path prefix check on ingest (`403` if the path isn't under `documents/<caller id>/`) and the owner check on share/unshare (`403`). Both are asserted in `e2e.py`.

---

## 🖼 Screens

The three public pages are real screenshots of the live deployment. The signed-in screens could not be captured — see the note under the wireframe.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/signin-dark.png">
  <img src="docs/signin-light.png" alt="Pane sign-in page: a centred card with email and password fields and a Sign in button" width="100%">
</picture>

*Sign-in — email + password, Supabase Auth.*

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/signup-dark.png">
  <img src="docs/signup-light.png" alt="Pane sign-up page: a centred card with email, password and confirm-password fields" width="100%">
</picture>

*Sign-up — public; users can also be created in the Supabase dashboard.*

<img src="docs/chat-wireframe.png" alt="Wireframe of the signed-in chat screen: conversation sidebar, the user's question, a streamed answer with inline citation chips, the citation list, a hover preview of the cited passage, the source viewer and the question box" width="100%">

*The chat screen, **drawn as a wireframe from the components in `web/src`** — not a screenshot. Everything in it is taken verbatim from `app/(app)/chat/page.tsx`, `components/pane/answer.tsx` and `app/(app)/c/[id]/page.tsx`: the "Ask your documents…" box, the conversation list, inline `[n]` chips, the HoverCard passage preview, the source viewer at `/c/<doc>?chunk=<id>` and the "Sign out" control.*

> **Why a wireframe:** the hosted Supabase project that `.env` and `web/.env.local` point at no longer resolves (`NXDOMAIN` on the project host, confirmed through two public resolvers). Nothing can sign in against it — including the live deployment — so no authenticated screen could be captured honestly. The landing, sign-in and sign-up pages are static shells and still serve; the backend behind them is gone. Re-point at a live project with the two migrations applied and the signed-in screens will render as drawn.

**Signed-in layout, in words** (from the components):

- **Chat `/chat`** — left sidebar lists conversations (new, titled by the first question, deletable); main column streams the answer; each `[n]` becomes a chip; the bottom box is "Ask your documents…".
- **Documents `/documents`** — upload (`accept=".pdf,.txt,.md"`, one file at a time), then a list with a status badge (`pending` / `processing` / `ready` / `failed`), page count, and owner-only **Share** and **Delete** actions. A `failed` row shows the stored reason inline.
- **Share dialog** — "Share this document. Only people listed here can read it. They need a Pane account with that email." Add by email; each listed viewer has a remove button. Unknown email → the API answers `404` and the dialog shows the error.
- **Source viewer `/c/[id]?chunk=<id>`** — every chunk of the document in order, grouped under "Page N" headings, with the cited chunk scrolled to the centre.
- **Theme** — `next-themes` with `attribute="class"`, `defaultTheme="system"`; a toggle in the top bar.

---

## 🚀 Install

There is no Docker and no local Supabase stack. Everything runs against a hosted Supabase project.

**Prerequisites:** Python `>=3.11,<3.14`, Node >= 20, [uv](https://docs.astral.sh/uv/), the [Supabase CLI](https://supabase.com/docs/guides/cli) (used only for `supabase db push`), and a hosted Supabase project.

```bash
git clone https://github.com/AIB1TAL0S/pane.git
cd pane
uv sync --directory api                      # API + dev tools (pytest, ruff)
cd web && npm install && cd ..
```

Two env files, both from the examples:

```bash
cp .env.example .env                         # API: SUPABASE_URL, SUPABASE_DB_URL, SUPABASE_SERVICE_ROLE_KEY,
                                             #      OPENAI_API_KEY, OPENAI_BASE_URL, EMBEDDING_MODEL, EMBEDDING_DIMENSIONS,
                                             #      CHAT_MODEL, JINA_API_KEY, JINA_RERANK_MODEL, CORS_ORIGINS, CORS_ORIGIN_REGEX
cp web/.env.example web/.env.local           # Web: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY
```

`SUPABASE_DB_URL` is the project's Postgres connection string (**pooler, port 5432 — not 6543**: `SET LOCAL` needs a real session). `JINA_API_KEY` is optional: without it retrieval is hybrid-only and skips reranking.

Apply the schema to the hosted project once:

```bash
supabase db push
```

Sign-up is public (`/signup`), or create users in the Supabase dashboard.

### Run

```bash
uv run --directory api uvicorn app.main:app --host 0.0.0.0 --port 8000   # API
cd web && npm run dev                                                    # Web on :3000
```

The web app reads the API address from `NEXT_PUBLIC_API_URL` with **no default** (`web/src/lib/api/client.ts`), so local runs need it set — add `NEXT_PUBLIC_API_URL=http://localhost:8000` to `web/.env.local` alongside the two Supabase keys.

---

## ⚙️ Configure

### Environment variables

**API (`.env`)** — every field of `Settings` in `api/app/config.py`:

| Variable | Default | Purpose |
|---|---|---|
| `SUPABASE_URL` | — | Project URL. Also the JWT issuer base (`<url>/auth/v1`) and the JWKS location. |
| `SUPABASE_DB_URL` | — | Postgres session connection string (pooler port 5432). |
| `SUPABASE_SERVICE_ROLE_KEY` | — | Storage download/delete/signed-URL and Auth admin user lookup. Never used for table rows. |
| `OPENAI_API_KEY` | — | Provider key. Any OpenAI-compatible endpoint. |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Point at any compatible gateway, or at `scripts/stub_llm.py` for a provider-free run. |
| `EMBEDDING_MODEL` | `text-embedding-3-small` | Must produce `EMBEDDING_DIMENSIONS` dims or ingest fails with `DocumentError`. |
| `EMBEDDING_DIMENSIONS` | `1536` | Must match `vector(1536)` in the migration. |
| `CHAT_MODEL` | `gpt-4o-mini` | Answers from the 5 passages only. |
| `JINA_API_KEY` | *(empty)* | Absent → fused top 5, no rerank call. |
| `JINA_RERANK_MODEL` | `jina-reranker-v2-base-multilingual` | |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated fixed origins. |
| `CORS_ORIGIN_REGEX` | *(empty)* | For origins a fixed list can't name. |

**Web (`web/.env.local`)** — `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (from `web/.env.example`), and `NEXT_PUBLIC_API_URL` when deployed.

### Retrieval constants (`api/app/search.py`)

`RRF_K = 60` · `CANDIDATES = 50` per arm · `RERANK_IN = 20` · `KEEP = 5`. History window: the last 10 messages (`chat.py`).

### Deploy (Vercel)

One GitHub repository, two Vercel projects — the API and web app have different runtimes, so they cannot share one deployment.

| Project | Root directory | Framework | Runtime |
| --- | --- | --- | --- |
| `pane-web` | `web/` | Next.js | Node |
| `pane-api` | `api/` | FastAPI (entrypoint `app/main.py`) | Python 3.12 |

Both projects connect to the same repository and deploy on push to `main`. Create them from the Vercel dashboard (Add New → Project → select the repo, set Root Directory), or with the CLI. `api/vercel.json` sets the function's maximum duration (60 s) and keeps tests out of the bundle.

#### Environment variables on Vercel

`pane-api` — every key in `.env.example`. Leave `CORS_ORIGINS` empty and set `CORS_ORIGIN_REGEX` to `https://.*\.vercel\.app`: every preview deployment gets a new host, which a fixed list cannot name.

`pane-web` — the two `NEXT_PUBLIC_SUPABASE_*` keys from `web/.env.example`, plus:

```
NEXT_PUBLIC_API_URL=https://pane-api-three.vercel.app
```

`NEXT_PUBLIC_*` values are inlined at build time, so the web app is rebuilt whenever this changes. A preview deployment of the web app has no matching API preview to call, so it uses the API's production URL too.

#### Deployment protection

New projects enable Vercel Authentication, which makes every production URL answer with a login page instead of the app. On **both** projects set Settings → Deployment Protection → Vercel Authentication → Protection → `Preview` only. With the default `All except custom domains`, the browser gets a `200` whose body is Vercel's "Protected by Vercel Authentication" text, so a status check alone will not catch it.

Only the project's domain alias is the public address:

| Project | Public URL |
| --- | --- |
| `pane-web` | https://pane-web-gold.vercel.app |
| `pane-api` | https://pane-api-three.vercel.app |

#### After the first deploy

In Supabase → Authentication → URL Configuration, add the web app's public URL as Site URL and to Redirect URLs.

---

## 📄 Documents

PDF, TXT and Markdown. Anything else is rejected at ingest and shown as a `failed` row with a user-visible reason; the uploaded file is removed. A failure never leaves a half-processed document.

| Status | Meaning |
|---|---|
| `pending` | Schema default; the API never leaves a row here (it inserts `processing`). |
| `processing` | Inserted; parse → chunk → embed → insert chunks is running **inside the request**. |
| `ready` | Searchable. `page_count` and `chunk_count` are set. |
| `failed` | Not searchable. `error` holds a user-safe message; the file is already gone. The row can be deleted from the Documents page. |

---

## 🧪 Verified behaviour

Three layers, all runnable from the repo. Counts below are **re-counted from the scripts**: `check_rls.py` has 19 `check(` + 4 `denied(` call sites = **23 assertions** at runtime (the earlier README said 21); `e2e.py` has 36 `check(` sites, one inside a 3-document ingest loop = **38 assertions**; `pytest` collects **24 unit tests**.

```bash
set -a; . ./.env; . ./web/.env.local; set +a
export SUPABASE_ANON_KEY="$NEXT_PUBLIC_SUPABASE_ANON_KEY"

uv run --directory api pytest                                   # 24 unit tests — no network
uv run --directory api python ../scripts/check_rls.py           # 23 RLS checks, every policy both ways
uv run --directory api python ../scripts/check_llm.py           # provider: 1 embedding + 1 chat call, names a rejected key
PANE_API_URL=http://127.0.0.1:8000 uv run --directory api python ../scripts/e2e.py   # 38 end-to-end checks
```

Both scripts run against the hosted project and use their own accounts (`e2e-*`, `rls-*`), so they never touch documents or conversations created in the browser.

`/api/health` only proves the process is up. A rejected key surfaces as a bare 500 on the first chat or upload, so run `check_llm.py` after changing any provider setting. It reads the same settings as the API (`OPENAI_API_KEY` etc.) and never prints the key.

To run `e2e.py` without an LLM provider, start the stub and point the API at it:

```bash
uv run python scripts/stub_llm.py                                       # OpenAI-compatible stub on :9099
OPENAI_BASE_URL=http://127.0.0.1:9099/v1 OPENAI_API_KEY=stub \
  uv run --directory api uvicorn app.main:app --port 8001
PANE_API_URL=http://127.0.0.1:8001 uv run --directory api python ../scripts/e2e.py
```

### Unit — `api/tests` (24, `uv run --directory api pytest`)

| File | Tests | Covers |
|---|---|---|
| `test_chat.py` | 4 | `parse_citations` (order, distinct, `[0]`/`[abc]` ignored, out-of-range kept for later filtering); `build_messages` puts history before the question and names passage `[1] (Doc A, page 4)`. |
| `test_ingest.py` | 8 | Paragraph packing to `TARGET_CHARS`; never crosses pages, keeps page numbers; empty pages skipped; long paragraph split on sentences under `HARD_CAP_CHARS`; no-punctuation hard-cut loses nothing; Markdown is one page; `parse_upload` rejects 5 unsupported names (case-insensitive `.pdfx`, extensionless, double extension) and accepts `.TXT`/`.MD`/`.PDF`. |
| `test_search.py` | 5 | RRF prefers items in both lists; `k=60` matches `2/61`; empty input; rerank without a key is passthrough; rerank honours provider order and sends `Bearer` + `top_n`. |
| `test_security.py` | 7 | `storage_delete` deletes the object; a missing object (HTTP 404, **or 400 with a `NoSuchKey`/`404` body** — what Supabase Storage actually returns) is not an error; 400/403/500 still raise. |

### RLS — `scripts/check_rls.py` (23)

Three users (`rls-alice`, `rls-bob`, `rls-carol`). Raw SQL runs exactly as `user_conn` does; the HTTP rows go through PostgREST with real bearer tokens.

| # | Check | Result |
|---|---|---|
| 1 | alice sees own doc | 1 row |
| 2 | bob blocked before share | 0 rows |
| 3 | carol cannot self-grant viewer | `InsufficientPrivilege` |
| 4 | carol cannot self-grant owner | `InsufficientPrivilege` |
| 5 | bob sees shared doc | 1 row |
| 6 | bob sees shared chunks | 1 row |
| 7 | carol blocked on chunks | 0 rows |
| 8 | carol blocked on docs | 0 rows |
| 9 | bob cannot delete alice's doc | row still present |
| 10 | bob cannot flip status | still `ready` |
| 11 | bob cannot remove alice's owner row | owner row still present |
| 12 | bob cannot insert chunk into alice's doc | `InsufficientPrivilege` |
| 13 | bob cannot insert doc owned by alice | `InsufficientPrivilege` |
| 14 | owner can unshare | bob back to 0 rows |
| 15 | owner can delete own doc | 0 rows |
| 16 | HTTP alice lists docs | `200`, 1 |
| 17 | HTTP bob lists docs | `200`, `[]` |
| 18 | HTTP bob cannot read chunks | `200`, `[]` |
| 19 | HTTP carol lists docs | `200`, `[]` |
| 20 | HTTP bob delete is a no-op | `200`, doc still present |
| 21 | HTTP bob cannot self-grant | `403` |

### End-to-end — `scripts/e2e.py` (38)

Three users ingest real one-page PDFs (generated by `mini_pdf`) and every cross-user path is probed over HTTP.

| Scenario | Result |
|---|---|
| Ingest × 3 (Secret plan, Holiday party, Bob notes) | `201`, `ready`, 1 page, 1 chunk each |
| alice lists docs / bob lists docs | 2 and 1, titles as uploaded |
| bob asks about alice's private document | citations = `["Bob notes"]` only; answer does not contain the secret |
| alice asks the same question | cites *Secret plan*; answer contains it; citation `page = 1` and the snippet contains it; `done` carries `conversation_id` |
| Follow-up in the same conversation | same `conversation_id`; history is `user, assistant, user, assistant`; both assistant messages carry 1 citation; stored text equals the streamed answer |
| bob reads alice's conversation | `404` |
| non-owner shares / unknown email / owner shares | `403` / `404` / `204` |
| bob after being shared with | lists 2 docs (`owner` + `viewer`); cites the shared doc; answer has the date |
| viewer reads chunks / gets signed URL | `200` with the passage / signed URL issued |
| stranger (carol) lists / signed URL / chunks / asks | `[]` / `404` / `[]` / no citations |
| carol ingests alice's storage path | `403` |
| viewer deletes shared doc / owner unshares / viewer after unshare | `404` / `204` / back to 1 doc, no chunks |
| no token / garbage token / anon key as bearer | `401` × 3 |
| owner deletes / after delete | `204` / 1 doc left |

---

## ⚠️ Limitations & honest notes

- **No job queue.** Ingest runs inside the `POST /api/documents` request. On Vercel the function is capped at `maxDuration: 60` (`api/vercel.json`); a large PDF that takes longer than that to parse and embed will be cut off.
- **A `processing` row can get stuck.** If the API dies mid-ingest (deploy restart, timeout, crash), the `except` branch never runs and the row stays `processing` forever — nothing sweeps it. Re-uploading is the remedy; the stuck row has to be deleted by hand from the Documents page.
- **Hosted LLM only.** `design.md` records the decision: embeddings and chat come from a hosted provider configured by env. Local Ollama is not built. The only provider-free path is `scripts/stub_llm.py`, which is deterministic and for pipeline tests only — it answers from the first passage and always cites `[1]`.
- **Changing the embedding model requires re-embedding every chunk.** `chunks.embedding` is `vector(1536)`; `EMBEDDING_DIMENSIONS` must match, and vectors from a different model are not comparable with the ones already stored. There is no re-embed script.
- **One Supabase project.** There is no local stack, no second environment, and the verification scripts create real `e2e-*` / `rls-*` accounts in whatever project `.env` points at. **At the time of writing the project this repo's env files point at does not resolve** (see *Screens*) — the deployment addresses below still serve the static pages, but sign-in cannot work until the env is pointed at a live project with both migrations applied.
- **Reranking is untested against the live Jina API.** `test_search.py` exercises `rerank()` with a fake `httpx.post`; `e2e.py` runs with the stub, which does not rerank. The HTTP call, header and `top_n` are asserted; a real response was not.
- **`check_llm.py` and `check_rls.py` were not re-run for this README** — they need the hosted project. The counts above come from reading the scripts; the 24 unit tests were run and pass.
- **Search sees `ready` documents only**, including the caller's own. A document of yours that is still `processing` or `failed` cannot be cited.
- **History window is the last 10 messages**, so a long conversation loses its earliest turns as context.
- **`e2e.py` leaves its `e2e-*` accounts behind.** It deletes its documents through the API and its conversations with a direct SQL delete, but the three auth users stay in the project (the script's own docstring still says conversations have no delete route; `DELETE /api/conversations/{cid}` and the sidebar's delete button do exist).
- **Signed URLs last 600 seconds** (`storage_signed_url`, default). A viewer who keeps the tab open longer than that must reopen the document.
- **Share recipient lookup pages `auth/v1/admin/users` at 1000 per page** (`emails_by_id`, `user_id_by_email`). Fine for a demo; it is a linear scan, not a query.
- **`web/README.md` and `docs/plan.md` are historical.** `plan.md` describes `document_access` insert as "only `user_id = auth.uid()`" — the shipped policy is stricter: only the document's **owner** may insert or delete access rows (see the migration comment).
- **Deployment protection is a manual step.** If it is left at the default, the public URLs answer `200` with Vercel's login text; `/api/health` is not exempt.

---

## 🛠 Repo layout

```tree
api/
├── app/
│   ├── main.py            # FastAPI app, CORS from settings, /api/health
│   ├── config.py          # Settings (pydantic-settings) — reads the repo-root .env
│   ├── auth.py            # get_current_user: JWKS verify → AuthUser; db_claims
│   ├── db.py              # user_conn: SET LOCAL ROLE authenticated + request.jwt.claims
│   ├── security.py        # service-role helpers: Storage download/delete/sign, user lookup
│   ├── ingest.py          # parse_upload, chunk_pages (~500 tokens), embed, DocumentError, mini_pdf
│   ├── search.py          # vector + keyword arms, rrf(), rerank(); constants RRF_K/CANDIDATES/KEEP
│   ├── chat.py            # build_messages, parse_citations, /api/chat SSE, conversations CRUD (list/create/messages/delete)
│   ├── documents.py       # list/create/delete, share/unshare, chunks, signed URL
│   └── schemas.py         # Pydantic request/response models
├── tests/                 # 24 unit tests (no network)
├── vercel.json            # maxDuration 60, excludes tests from the bundle
└── pyproject.toml         # deps + dev group (pytest, ruff)
web/
├── src/app/
│   ├── page.tsx           # landing
│   ├── signin/ signup/    # public auth pages
│   └── (app)/             # chat/, documents/, c/[id] (source viewer) behind the session
├── src/components/pane/   # nav, conversation-list, answer (citation chips), share-dialog, theme-toggle
└── src/lib/               # api/client.ts (typed Api client), supabase/ (browser + server), hooks
scripts/
├── e2e.py                 # 38 checks: 3 users, real PDFs, every cross-user path over HTTP
├── check_rls.py           # 23 checks: raw SQL as the API connects + PostgREST with real tokens
├── check_llm.py           # 1 embedding + 1 chat call; names a rejected key / missing model
└── stub_llm.py            # OpenAI-compatible stub on :9099 (bag-of-words embeddings, cites [1])
supabase/
├── migrations/0001_schema.sql   # tables, enum, indexes, RLS policies, has_access/owns_document
├── migrations/0002_storage.sql  # private bucket + owner-prefix policies
└── config.toml                  # used only for `supabase db push`
docs/
├── design.md  plan.md     # original design + implementation plan (historical)
├── request-flow.svg/.png  # how it works — rsvg-convert -w 1600
├── schema.svg/.png        # ER from 0001_schema.sql
├── rls-matrix.svg/.png    # who sees what, cell per check_rls.py assertion
├── chat-wireframe.svg/.png
└── landing-*.png  signin-*.png  signup-*.png   # real screenshots, light + dark
```

### Images

| File | How it was made |
|---|---|
| `landing-{light,dark}.png` · `signin-*` · `signup-*` | `agent-browser` screenshots of the live `pane-web-gold.vercel.app` at 1440 px with `set media light` / `dark` (the app follows the system theme via `next-themes`) |
| `request-flow.png` · `schema.png` · `rls-matrix.png` · `chat-wireframe.png` | Hand-written SVG from the code and migrations, rasterised with `rsvg-convert -w 1600 docs/<name>.svg -o docs/<name>.png` |

---

## License

No license file is present in this repository. Supabase, Vercel, OpenAI and Jina are trademarks of their owners; this project is not affiliated.
