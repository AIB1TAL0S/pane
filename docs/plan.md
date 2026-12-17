# Pane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Users upload documents, ask questions, get streamed answers with clickable citations, and only ever see documents they can access — enforced by Postgres RLS.

**Architecture:** Next.js client talks to Supabase (Auth, Storage, Postgres+pgvector) and to FastAPI. FastAPI verifies the caller's JWT, opens a per-request connection as `authenticated` carrying the caller's claims, so the same RLS applies to its queries. Service-role is used only for Storage reads during ingest and for looking up share recipients.

**Tech Stack:** Next.js 16 (App Router), React 19, Tailwind 4, shadcn/ui, `@supabase/ssr`, FastAPI, psycopg 3, pgvector, openai SDK (any OpenAI-compatible provider), Jina Reranker, Supabase (hosted).

## Global Constraints

- API: Python `>=3.11,<3.14`. Web: Node >= 20.
- Permissions enforced by Postgres RLS. FastAPI never queries `documents`/`chunks` under a role that bypasses RLS.
- Chunks ~500 tokens; page number kept.
- Reciprocal Rank Fusion, k = 60. Rerank top 20 → keep 5; no `JINA_API_KEY` → fused top 5.
- Citations as `[n]`; each resolves to a chunk the caller can access.
- Embedding dimension fixed at 1536 in the migration. Model change = re-embed all.
- Storage prefix `<ownerId>/<docId>/<filename>`; files opened via signed URLs.
- Ingest runs inside the request. On failure the row stays `failed` with an error string the user may read (`DocumentError`); anything else is logged and shown as a generic message. The uploaded file is deleted.
- Answers stream over SSE: token events, a `citations` event, then `done`. A failing model call emits an `error` event; the user message stays, no assistant message is saved.
- Public repo `AIB1TAL0S/pane`, default branch `main`.

## File Structure

```
pane/
  .gitignore  .env.example  pyproject.toml
  docs/  design.md  plan.md
  api/
    pyproject.toml  uv.lock  requirements.txt
    app/  main.py config.py auth.py db.py security.py schemas.py ingest.py search.py chat.py documents.py
    tests/  test_chat.py test_ingest.py test_search.py test_security.py
  scripts/  e2e.py  check_rls.py  stub_llm.py
  supabase/
    config.toml
    migrations/  0001_schema.sql  0002_storage.sql
  web/
    .env.example  package.json  next.config.ts  components.json  eslint.config.mjs
    src/
      app/  layout.tsx  globals.css  middleware.ts
        (app)/  layout.tsx  page.tsx  documents/page.tsx  c/[id]/page.tsx
        signin/page.tsx  signup/page.tsx
      components/  pane/ (nav, conversation-list, answer, share-dialog, theme-toggle)  ui/ (shadcn)
      lib/  api/  auth.ts  hooks.ts  supabase/
```

## Task 1: Supabase schema, RLS, storage — done

**Produces:** tables `documents`, `chunks`, `document_access`, `conversations`, `messages`; RLS policies; private bucket `documents` with prefix policies.

- [x] `0001_schema.sql`: enable `vector`, create the five tables, `document_access.role` as enum `owner | viewer`, `chunks.tsv` generated column (`to_tsvector('english', content)`), indexes (`chunks_embedding_idx` hnsw cosine, gist on tsv, btree on `chunks(document_id)`).
- [x] Enable RLS on all five tables. Policies: `documents` select/update when `exists(document_access where user_id = auth.uid())`; delete when role = `owner`. `chunks` select via document access. `document_access` select own rows + owner's rows; insert only `user_id = auth.uid()` (sharing goes through the API, which inserts as the owner). `conversations`/`messages` isolated by `user_id = auth.uid()`.
- [x] `0002_storage.sql`: bucket `documents` private. Storage policy = owner prefix only (`name` like `(select auth.uid())::text || '/' || '%'` for select/insert/delete). Viewers never touch Storage directly: the API mints a signed URL for anyone holding a `document_access` row.
- [x] Pushed to the hosted project with `supabase db push` (the CLI is still used for migrations only).

## Task 2: FastAPI skeleton — settings, JWT auth, RLS-scoped DB connection — done

**Files:** `api/requirements.txt`, `api/app/__init__.py`, `config.py`, `auth.py`, `db.py`, `main.py`

- [x] `Settings` (pydantic-settings): `supabase_url`, `supabase_db_url`, `supabase_service_role_key`, `openai_api_key`, `openai_base_url` (default `https://api.openai.com/v1`), `embedding_model` (`text-embedding-3-small`), `chat_model` (`gpt-4o-mini`), `embedding_dimensions` (1536), `jina_api_key: str | None`.
- [x] `get_current_user(token)` → `AuthUser(user_id: uuid.UUID, email: str | None)`; verifies JWT signature via JWKS at `${supabase_url}/auth/v1/.well-known/jwks.json`, checks `iss == supabase_url`, `aud == authenticated`, expiry.
- [x] `user_conn(user)` context manager: psycopg connection from `supabase_db_url`, runs `SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims', <claims json>, true)` inside a transaction. Pooler port 5432, not 6543: `SET LOCAL` needs a real session.
- [x] FastAPI app, CORS from `CORS_ORIGINS`, health route.

## Task 3: Ingest — parse, chunk, embed, store — done

**Files:** `api/app/ingest.py`, `api/app/documents.py`

- [x] `parse_upload(filename, data)` in `ingest.py`: `.pdf` via pypdf (page number kept), `.txt`/`.md` as one page. Anything else → `DocumentError("unsupported file type…")`, shown to the user as a `failed` row. `DocumentError` lives in `ingest.py`.
- [x] `chunk_pages(pages)`: paragraphs packed to ~500 tokens (`TARGET_CHARS = 2000`, i.e. 4 chars/token), hard cap 4000, never across pages, long paragraphs split.
- [x] `embed(texts)`: OpenAI-compatible `/embeddings`; raises `DocumentError` when the vector length ≠ `embedding_dimensions`.
- [x] `POST /api/documents`: validates `storage_path` starts with `documents/{user.id}/`, inserts the row `processing`, downloads the file with the service role, chunks, embeds, inserts chunks, flips to `ready` with `chunk_count`/`page_count`. Any failure → row `failed` with a user-safe error string, file removed, `422`.

## Task 4: Search — hybrid, RRF, rerank — done

**Files:** `api/app/search.py`

- [x] `hybrid_search(user, query, k)`: embed the query, vector match (cosine) + full-text match, fuse with RRF k=60.
- [x] Optional Jina rerank of the top 20 → 5 when `JINA_API_KEY` is set; otherwise the fused top 5. Passthrough when unset.
- [x] Runs under `user_conn`, so RLS restricts hits to documents the caller can access — no owner filter in the query.

## Task 5: Chat — SSE answer with citations, persistence — done

**Files:** `api/app/chat.py`, `api/app/schemas.py`, `api/tests/test_chat.py`

- [x] `build_messages(history, question, hits)`: system prompt (answer only from the numbered passages, cite as `[n]`, say so when they don't contain the answer), history, passages, question.
- [x] `parse_citations(answer)`: numbered `[n]` only, in order of first appearance, distinct; each `n` resolves to the hit with that number.
- [x] `POST /api/chat`: saves the user message, streams SSE (`token` events, then `citations`, then `done` with the `conversation_id`), saves the assistant message with its citations. `conversation_id` omitted → new conversation titled after the question.
- [x] A failing model call: `error` SSE event carrying only the exception class, logged server-side, no assistant row.

## Task 6: Documents and sharing endpoints — done

**Files:** `api/app/documents.py`, `api/app/security.py`, `api/tests/test_security.py`

- [x] `GET /api/documents`: documents the caller holds a `document_access` row for, with their role.
- [x] `POST /api/documents/{id}/share {email}`: owner only; recipient must exist → `404` otherwise; inserts a `viewer` row as the owner.
- [x] `DELETE /api/documents/{id}/share/{user_id}`: owner only.
- [x] `GET /api/documents/{id}/url`: signed URL for anyone with access; the only way a viewer reaches the file.
- [x] `GET /api/documents/{id}/chunks`: the document's chunks in order, for the source viewer; same access as the document.
- [x] `DELETE /api/documents/{id}`: owner only; file first, then the row (a storage failure leaves the row).
- [x] `storage_delete` treats an already-missing object as success — Storage answers `400` with a `NoSuchKey`/`404` body, not HTTP 404 — so a `failed` document (file already gone) can still be deleted.

## Task 7: Next.js web client — done

**Files:** `web/`

- [x] Supabase browser + server clients (`@supabase/ssr`), middleware refreshing the session, `signin` and `signup` pages, `Sign out`.
- [x] App shell: sidebar (New chat, Documents, conversation list, sign out), theme toggle, glass top bar.
- [x] Chat page: question box, streamed answer, citations rendered as links to the source viewer, follow-ups stay in the conversation.
- [x] Documents page: upload (`.pdf`/`.txt`/`.md`) to Storage under the caller's prefix, then `POST /api/documents`; rows with status badge, Share (owner) and Delete (owner).
- [x] Share dialog: add an email, list who has access, remove.
- [x] Source viewer `/c/[doc]?chunk=<id>`: page number and the passage, highlighted.

## Task 8: Hosting and operations — done

**Produces:** a hosted Supabase project; `.env` + `web/.env.local`; no Compose, no Dockerfile.

- [x] Hosted Supabase project created, both migrations pushed, `docker-compose.yml` removed. `supabase/config.toml` stays: the CLI needs it to push migrations.
- [x] `.env.example` lists every `Settings` field; `web/.env.example` lists `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- [x] `SUPABASE_DB_URL` uses the pooler's session port 5432 (`SET LOCAL` needs a real session).
- [x] Users are created in the Supabase dashboard or by `scripts/e2e.py`; there is no seed script.
- [x] README: hosted setup, run commands, the two verification scripts. (Written with this plan.)

## Task 9: End-to-end verification — done

- [x] `api/tests`: 24 tests — message building, citation parsing, chunk packing, RRF, rerank fallback, `storage_delete` contract, `parse_upload` type dispatch. `uv run --directory api pytest`.
- [x] `scripts/check_rls.py`: 21 checks. Every policy exercised the way FastAPI connects (`SET LOCAL ROLE authenticated` + claims), then again through PostgREST with real bearer tokens. Needs the hosted env.
- [x] `scripts/e2e.py`: 38 assertions (35 single `check()` calls plus one inside the 3-document ingest loop). Three users ingest real one-page PDFs; every cross-user path is probed over HTTP against a running API and the stub LLM: listing, retrieval, citations, history, sharing, signed URLs, chunks, deletes, bad tokens. Own `e2e-*` accounts, deletes its documents and conversations.
- [x] Browser smoke on the real surface: sign in/out, upload (ready and failed), share dialog, viewer sees only the shared document with no owner controls, delete a `failed` row, ask a question, click a citation into the source viewer.

## Running it

```bash
# env
cp .env.example .env                        # Supabase URL/DB/service key + any OpenAI-compatible provider
cp web/.env.example web/.env.local          # Supabase URL + anon key

# API (port 8000)
uv run --directory api uvicorn app.main:app

# Web (port 3000)
cd web && npm install && npm run dev

# Verification — against the hosted project, with the stub LLM so no real key is needed
set -a; . ./.env; . ./web/.env.local; set +a
export SUPABASE_ANON_KEY="$NEXT_PUBLIC_SUPABASE_ANON_KEY"
uv run python scripts/stub_llm.py &                             # port 9099
OPENAI_BASE_URL=http://127.0.0.1:9099/v1 OPENAI_API_KEY=stub \
    uv run --directory api uvicorn app.main:app --port 8001 &   # API on the stub
PANE_API_URL=http://127.0.0.1:8001 uv run --with psycopg python scripts/e2e.py
uv run --directory api python ../scripts/check_rls.py
```
