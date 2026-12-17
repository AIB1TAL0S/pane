# Pane Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Users upload documents, ask questions, get streamed answers with clickable citations, and only ever see documents they can access — enforced by Postgres RLS.

**Architecture:** Next.js client talks to Supabase (Auth, Storage, Postgres+pgvector) and to FastAPI. FastAPI verifies the caller's JWT, opens a per-request connection as `authenticated` carrying the caller's claims, so the same RLS applies to its queries. Service-role is used only for Storage reads during ingest and for looking up share recipients.

**Tech Stack:** Next.js 16 (App Router), React 19, Tailwind 4, shadcn/ui, `@supabase/ssr`, FastAPI, psycopg 3, pgvector, openai SDK (any OpenAI-compatible provider), Jina Reranker, Supabase CLI, Docker Compose.

## Global Constraints

- API: Python `>=3.11,<3.14`. Web: Node >= 20.
- Permissions enforced by Postgres RLS. FastAPI never queries `documents`/`chunks` under a role that bypasses RLS.
- Chunks ~500 tokens; page number kept.
- Reciprocal Rank Fusion, k = 60. Rerank top 20 → keep 5; no `JINA_API_KEY` → fused top 5.
- Citations as `[n]`; each resolves to a chunk the caller can access.
- Embedding dimension fixed at 1536 in the migration. Model change = re-embed all.
- Storage prefix `<ownerId>/<docId>/<filename>`; files opened via signed URLs.
- Ingest runs inside the request; failures leave the row `failed` with an error string.
- Answers stream over SSE: token events, a `citations` event, then `done`.
- Public repo `AIB1TAL0S/pane`, default branch `main`.

## File Structure

```
pane/
  README.md  .gitignore  .env.example  docker-compose.yml
  docs/design.md
  api/
    Dockerfile  requirements.txt
    app/  main.py config.py auth.py db.py security.py schemas.py ingest.py search.py
    tests/ conftest.py test_ingest.py test_search.py
  scripts/ seed_users.py eval_retrieval.py
  web/            Next.js app
  supabase/
    config.toml
    migrations/  0001_schema.sql  0002_storage.sql
```

## Task 1: Supabase schema, RLS, storage

**Files:** `supabase/config.toml`, `supabase/migrations/0001_schema.sql`, `supabase/migrations/0002_storage.sql`

**Produces:** tables `documents`, `chunks`, `document_access`, `conversations`, `messages`; RLS policies; private bucket `documents` with prefix policies.

**Verify:** `supabase start`, `supabase db reset`, then SQL probe: `rls_enabled = true` on all five tables and `vector` extension present.

- [ ] `supabase init` (layout: `supabase/`), then write `0001_schema.sql`: enable `vector`, create the five tables, `document_access.role` as enum `owner | viewer`, `chunks.tsv` generated column (`to_tsvector('english', content)`), indexes (`chunks_embedding_idx` hnsw cosine, gist on tsv, btree on `chunks(document_id)`).
- [ ] Enable RLS on all five tables. Policies: `documents` select/update when `exists(document_access where user_id = auth.uid())`; delete when role = `owner`. `chunks` select via document access. `document_access` select own rows + owner's rows; insert only `user_id = auth.uid()` (sharing goes through the API, which inserts as the owner). `conversations`/`messages` isolated by `user_id = auth.uid()`.
- [ ] `0002_storage.sql`: bucket `documents` private. Storage policy = owner prefix only (`name` like `(select auth.uid())::text || '/' || '%'` for select/insert/delete). Viewers never touch Storage directly: the API mints a signed URL for anyone holding a `document_access` row.
- [ ] Commit.

## Task 2: FastAPI skeleton — settings, JWT auth, RLS-scoped DB connection

**Files:** `api/requirements.txt`, `api/app/__init__.py`, `config.py`, `auth.py`, `db.py`, `main.py`

**Produces:**
- `Settings` (pydantic-settings): `supabase_url`, `supabase_db_url`, `supabase_service_role_key`, `openai_api_key`, `openai_base_url` (default `https://api.openai.com/v1`), `embedding_model` (`text-embedding-3-small`), `chat_model` (`gpt-4o-mini`), `embedding_dimensions` (1536), `jina_api_key: str | None`.
- `get_current_user(token)` → `AuthUser(user_id: uuid.UUID, email: str | None)`; verifies JWT signature via JWKS at `${supabase_url}/auth/v1/.well-known/jwks.json`, checks `iss == supabase_url/auth/v1`, `aud == authenticated`, expiry.
- `user_conn(user)` context manager: psycopg connection from `supabase_db_url`, runs `SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims', <claims json>, true)` inside a transaction.

**Verify:** `pytest` — forged/expired token rejected; a real token from `supabase auth` yields a connection that sees only that user's rows.

- [ ] Write `requirements.txt`: fastapi, uvicorn[standard], psycopg[binary], pgvector, openai, httpx, pydantic-settings, python-multipart, pypdf, sse-starlette, pyjwt, cryptography, pytest, pytest-mock.
- [ ] Write `config.py` with the `Settings` above; `get_settings()` cached.
- [ ] Write `auth.py`: fetch JWKS (cache 10 min), RS256 verify via `jwt` (PyJWT) + `cryptography`, `HTTPBearer` dependency.
- [ ] Write `db.py`: `user_conn` as above.
- [ ] Write `main.py`: FastAPI app, `/api/health` → `{status: ok}`; include routers (added in later tasks).
- [ ] Commit.

## Task 3: Ingest — parse, chunk, embed, store

**Files:** `api/app/ingest.py`, `api/app/schemas.py`, `tests/test_ingest.py`

**Produces:**
- `parse_pdf(bytes) -> list[PageText(page: int, text: str)]`; `parse_markdown(text) -> list[PageText]` (one page, `page = 1`).
- `chunk_pages(pages, target_tokens=500) -> list[Chunk(page: int, content: str)]` — split on paragraph boundaries; never crosses a page; `~4 chars/token` estimate; hard cap 2× target.
- `embed(texts: list[str]) -> list[list[float]]` — OpenAI-compatible `/v1/embeddings`, batches of 96, `dimensions` param only if `settings.embedding_dimensions != native`.
- `ingest_document(conn, storage_path: str, doc_id: UUID, owner: AuthUser) -> IngestResult(pages, chunks)`.

**Verify:** `pytest tests/test_ingest.py` — chunker keeps page numbers, respects cap, handles empty page, single long paragraph.

- [ ] Write failing tests for `chunk_pages` (4 cases) and a markdown parse. Run → fail (import error).
- [ ] Write `ingest.py` (parse + chunk + embed) and `schemas.py` (`DocumentCreate`, `DocumentOut`, `ChunkOut`, `Citation`).
- [ ] `POST /api/documents`: body `{storage_path, title}`; inserts `documents` (status `processing`) + owner `document_access`; downloads bytes via service-role Storage; calls `ingest_document`; updates status `ready`/`failed` + counts. Returns `DocumentOut`.
- [ ] Run tests → pass. Commit.

## Task 4: Search — hybrid, RRF, rerank

**Files:** `api/app/search.py`, `tests/test_search.py`

**Produces:**
- `rrf(list_of_ranked_id_lists, k=60) -> list[(chunk_id, score)]`.
- `hybrid_search(conn, query_embedding, query_text, limit=50) -> list[Hit(chunk_id, document_id, page, content, score)]` — vector (`ORDER BY embedding <=> $1`) + keyword (`ts_rank_cd` on `websearch_to_tsquery('english', q)`) each `limit`, fused by RRF.
- `rerank(query, hits, top_n=20, keep=5) -> list[Hit]` — POST `https://api.jina.ai/v1/rerank` `{model: jina-reranker-v2-base-multilingual, query, documents: [...], top_n: 5}`; no key → `hits[:5]`.

**Verify:** `pytest tests/test_search.py` — RRF ordering, keyword-only/vector-only agreement, rerank passthrough without key, mocked Jina response honoured.

- [ ] Failing tests for `rrf` and `rerank` (mocked httpx). Run → fail.
- [ ] Write `search.py`. Run tests → pass. Commit.

## Task 5: Chat — SSE answer with citations, persistence

**Files:** `api/app/chat.py`, `tests/test_citations.py`

**Produces:**
- `parse_citations(text) -> list[int]` — finds `[n]` markers in the answer.
- `build_messages(history, chunks) -> list[dict]` — system: answer only from chunks, cite `[n]`; prior turns; user question.
- `POST /api/chat` (SSE): body `{conversation_id?: UUID, question}`. Creates conversation if absent. Persists user message. Searches, reranks, streams tokens (`event: token`), final `event: citations` with `[{n, chunk_id, document_id, document_title, page, snippet}]`, `event: done`. Persists assistant message with citations.

**Verify:** `pytest tests/test_citations.py` — citation extraction incl. ranges like `[1][3]`; build_messages ordering.

- [ ] Failing tests. Run → fail.
- [ ] Write `chat.py`: endpoints `POST /api/conversations` (create), `GET /api/conversations`, `GET /api/conversations/{id}/messages`, `DELETE /api/conversations/{id}`, `POST /api/chat` (SSE).
- [ ] Run tests → pass. Commit.

## Task 6: Documents and sharing endpoints

**Files:** `api/app/documents.py`

**Produces:** `GET /api/documents` (ready + failed, with `role`), `DELETE /api/documents/{id}` (+ storage object), `POST /api/documents/{id}/share {email}` (resolves email → user id via service-role admin API, inserts viewer row), `DELETE /api/documents/{id}/share/{user_id}`, `GET /api/documents/{id}/url` (signed URL, only if access).

**Verify:** manual curl with two seeded users; automated in Task 8.

- [ ] Write `documents.py`; include router. Commit.

## Task 7: Next.js web client

**Files:** `web/` — Next.js 16, Tailwind 4, shadcn/ui, `@supabase/ssr`.

**Produces:** routes `/sign-in`, `/` (chat layout: sidebar = conversations + documents), source viewer sheet. Streaming SSE client. Citation chips → hover card + click → sheet with passage + "Open file" (signed URL).

- [ ] `npx create-next-app@latest web --ts --tailwind --app --src-dir --import-alias "@/*"`; `npx shadcn@latest init`; add `button input card sheet hover-card scroll-area sonner dialog avatar dropdown-menu skeleton`.
- [ ] Supabase clients (`lib/supabase/client.ts`, `server.ts`), middleware session refresh.
- [ ] `lib/api.ts`: fetch wrapper that injects the Supabase access token; SSE reader for `/api/chat`.
- [ ] Auth pages; chat layout with SSE streaming; documents panel (upload → Storage → `POST /api/documents`, poll status, share, delete); citation chip + source sheet.
- [ ] `npm run build` passes. Commit.

## Task 8: Compose, seed, eval script, README

**Files:** `docker-compose.yml`, `api/Dockerfile`, `scripts/seed_users.py`, `scripts/eval_retrieval.py`, `.env.example`, `README.md`

- [ ] `api/Dockerfile` (python:3.12-slim, non-root, uvicorn). `docker-compose.yml`: `api` + `web` services from `.env`.
- [ ] `scripts/seed_users.py`: creates two users (`alice@example.com`, `bob@example.com`, password `pane-demo`) via service-role admin API.
- [ ] `scripts/eval_retrieval.py`: reads `eval/questions.jsonl` (`question`, `doc_id`, `page`), embeds each question, runs the vector-only path and the fused path as the document owner's connection, prints hit@5 and MRR for both.
- [ ] `.env.example` lists every `Settings` field; README: local dev (supabase start), Compose, env, seed, run.
- [ ] Commit; `git remote add origin`, `gh repo create AIB1TAL0S/pane --public --source=. --push`.

## Task 9: End-to-end verification

- [ ] Start stack. Seed users. As alice: upload private PDF + shared PDF. As bob: ask about the private doc → answer says it can't find it; citations never reference it (assert via API). As alice: same question → cites correct doc/page.
- [ ] Run `scripts/eval_retrieval.py` on a 30-question set; hybrid+rerank hit@5 > vector-only.
- [ ] Browser smoke: sign in, upload, ask, click citation → sheet opens to right page; second user cannot see the doc.
