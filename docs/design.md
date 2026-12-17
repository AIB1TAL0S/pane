# Pane — design

A small RAG app: users upload documents, ask questions, and get answers with clickable citations, while seeing only the documents they have access to.

Source: `specs/simple-rag-project-spec.md`, plus decisions from 2026-12-17.

## Decisions

| Decision | Choice |
|---|---|
| LLM + embeddings | Hosted provider, configured by env. Pluggable interface; local Ollama is not built. |
| Reranker | Jina Reranker via `JINA_API_KEY`; without a key retrieval is fused-only. |
| Repo | `AIB1TAL0S/pane`, public, default branch `main`. |
| Chat | Multi-turn. Answers stream. History persists per user. |

## Stack

| Layer | Choice |
|---|---|
| Frontend | Next.js (App Router) + shadcn/ui + Tailwind |
| Auth, database, files | Supabase (Auth, Postgres + pgvector + full-text search, Storage, RLS) |
| API | FastAPI |
| LLM + embeddings | Hosted (OpenAI, Anthropic, Voyage) |
| Reranker | Jina Reranker, free tier |
| Hosting | Supabase Cloud project (Auth, Postgres, Storage). API and web deploy to Vercel as two projects; no Docker. |

## Auth and permissions

- Supabase Auth, email + password. Public signup (`/signup`); demo users can also be created in the dashboard or by `scripts/e2e.py`.
- Access is a row in `document_access(document_id, user_id, role)`. Owner: `role = 'owner'`. Sharing adds `role = 'viewer'`.
- Enforcement lives in Postgres RLS. `documents`, `chunks`, `document_access`, `conversations`, `messages` are readable only with a matching access row (own rows for conversations/messages). Writes to chunks and access rows go through the API using the caller's identity.
- Storage bucket `documents` is private. Uploads land at `<ownerId>/<docId>/<filename>`. Policy: owner-row read/write on the prefix. Files are opened via signed URLs.
- FastAPI trusts only the bearer JWT. It verifies the signature against the Supabase JWKS, then opens a per-request DB connection with `SET LOCAL ROLE authenticated` + `SET LOCAL request.jwt.claims`, so every query falls under the same RLS as the client. The service-role key is used for Storage reads during ingest only.

## Data model

- `documents(id, owner_id, title, filename, storage_path, status, error, page_count, chunk_count, created_at)` — `status`: `pending | processing | ready | failed`. Search only sees `ready`.
- `chunks(id, document_id, ordinal, page, content, embedding vector(n), tsv tsvector)` — `tsv` generated from `content` with the `english` config. `n` = embedding dimension, fixed in the migration.
- `document_access(document_id, user_id, role)`
- `conversations(id, user_id, title, created_at, updated_at)`
- `messages(id, conversation_id, role, content, citations jsonb, created_at)`

Changing the embedding model means re-embedding every chunk.

## Pipeline

Ingest:

1. Client uploads bytes to Storage under `<ownerId>/<docId>/<filename>`.
2. Client calls `POST /api/documents` with the storage path and title. FastAPI inserts the `documents` row (`processing`) and the owner's `document_access` row, downloads the bytes, parses (`parse_upload`: PDF, TXT, Markdown; anything else is a user-visible `failed` row), chunks (~500 tokens, page number kept), embeds in batches, inserts `chunks`, flips to `ready`. Any failure flips to `failed` with the error string; failed docs stay listed and are skipped by search.
3. There is no job queue: ingest runs inside the request. A failure marks the row `failed` with a user-safe message and deletes the uploaded file; the row can be deleted from the Documents page. If the API dies mid-ingest the row stays `processing` — re-upload is the remedy.

Retrieve + answer:

4. Question arrives at `POST /api/chat` (conversation id, question). Vector search (cosine) and keyword search (`ts_rank_cd`) run under the caller's RLS and `status = 'ready'`, limited to 50 each; Reciprocal Rank Fusion (k = 60) merges them.
5. Rerank the fused top 20 with Jina; keep the best 5. No key → fused top 5.
6. The LLM answers from those 5 chunks only, with prior turns of the conversation as history, citing `[n]`. Output is streamed to the client as SSE: token events, then one `citations` event, then `done`.
7. The turn is persisted: a user message and an assistant message (content + citations) in `messages`.

## Screens

- **Sign in:** email + password.
- **Chat:** conversation list (new, rename-by-first-question, delete), streaming answer, citation chips inline in the answer; hover previews the passage; click opens the source viewer with the passage and a link to the stored file.
- **Documents:** upload (PDF, Markdown, plain text), list with status, share by email, unshare, delete.

## Testing

- Unit: chunker keeps page numbers and respects size; RRF ordering; citation parser.
- Integration (script): two users, one private + one shared document — assert retrieval returns only permitted chunks.
- End-to-end (`scripts/e2e.py`): three users, real one-page PDFs, every cross-user path probed over HTTP against a running API and a stub LLM.
- RLS (`scripts/check_rls.py`): every policy exercised the way FastAPI connects, then again through PostgREST with real bearer tokens.

## Done when

- Answers cite the correct document and page
- A user cannot retrieve a document they have no access to
- `web` and `api` run locally against the hosted Supabase project; the browser smoke test passes
