# Pane

A small RAG app: upload documents, ask questions, get streamed answers with clickable citations — and only ever see the documents you have access to. Access is enforced by Postgres row-level security, not by application code.

## Stack

- **Web** — Next.js (App Router), React 19, Tailwind 4, shadcn/ui, `@supabase/ssr`
- **API** — FastAPI, psycopg 3, pgvector, OpenAI SDK (any OpenAI-compatible provider), Jina Reranker (optional)
- **Auth, database, files** — a hosted Supabase project: Auth, Postgres + pgvector + full-text search, Storage, RLS

There is no Docker and no local Supabase stack. Everything runs against the hosted project.

## Setup

Requires Python `>=3.11,<3.14` and Node >= 20.

```bash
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

`SUPABASE_DB_URL` is the project's Postgres connection string (pooler, port 5432). `JINA_API_KEY` is optional: without it retrieval is hybrid-only and skips reranking.

Apply the schema to the hosted project once:

```bash
supabase db push
```

Sign-up is public (`/signup`), or create users in the Supabase dashboard.

## Run

```bash
uv run --directory api uvicorn app.main:app --host 0.0.0.0 --port 8000   # API
cd web && npm run dev                                                    # Web on :3000
```

## Deploy (Vercel)

One GitHub repository, two Vercel projects — the API and web app have different runtimes, so they cannot share one deployment.

| Project | Root directory | Framework | Runtime |
| --- | --- | --- | --- |
| `pane-web` | `web/` | Next.js | Node |
| `pane-api` | `api/` | FastAPI (entrypoint `app/main.py`) | Python 3.12 |

Both projects connect to the same repository and deploy on push to `main`. Create them from the Vercel dashboard (Add New → Project → select the repo, set Root Directory), or with the CLI. `api/vercel.json` sets the function's maximum duration and keeps tests out of the bundle.

### Environment variables

`pane-api` — every key in `.env.example`. Leave `CORS_ORIGINS` empty and set `CORS_ORIGIN_REGEX` to `https://.*\.vercel\.app`: every preview deployment gets a new host, which a fixed list cannot name.

`pane-web` — the two `NEXT_PUBLIC_SUPABASE_*` keys from `web/.env.example`, plus:

```
NEXT_PUBLIC_API_URL=https://pane-api-three.vercel.app
```

`NEXT_PUBLIC_*` values are inlined at build time, so the web app is rebuilt whenever this changes. A preview deployment of the web app has no matching API preview to call, so it uses the API's production URL too.

### Deployment protection

New projects enable Vercel Authentication, which makes every production URL answer with a login page instead of the app. On **both** projects set Settings → Deployment Protection → Vercel Authentication → Protection → `Preview` only. With the default `All except custom domains`, the browser gets a `200` whose body is Vercel's "Protected by Vercel Authentication" text, so a status check alone will not catch it.

Only the project's domain alias is the public address:

| Project | Public URL |
| --- | --- |
| `pane-web` | https://pane-web-gold.vercel.app |
| `pane-api` | https://pane-api-three.vercel.app |

### After the first deploy

In Supabase → Authentication → URL Configuration, add the web app's public URL as Site URL and to Redirect URLs.

## Documents

PDF, TXT and Markdown. Anything else is rejected at ingest and shown as a `failed` row with a user-visible reason; the uploaded file is removed. A failure never leaves a half-processed document.

## Verify

Both scripts run against the hosted project and use their own accounts (`e2e-*`, `rls-*`), so they never touch documents or conversations created in the browser.

```bash
set -a; . ./.env; . ./web/.env.local; set +a
export SUPABASE_ANON_KEY="$NEXT_PUBLIC_SUPABASE_ANON_KEY"

uv run --directory api pytest                                   # 24 unit tests
uv run --directory api python ../scripts/check_rls.py           # 21 RLS checks, every policy both ways
uv run --directory api python ../scripts/check_llm.py           # provider: 1 embedding + 1 chat call, names a rejected key
PANE_API_URL=http://127.0.0.1:8000 uv run --directory api python ../scripts/e2e.py   # 38 end-to-end checks
```

`/api/health` only proves the process is up. A rejected key surfaces as a bare 500 on the first chat or upload, so run `check_llm.py` after changing any provider setting. It reads the same settings as the API (`OPENAI_API_KEY` etc.) and never prints the key.

`e2e.py` needs a running API. It ingests real one-page PDFs, asks questions and asserts on citations, history, sharing, signed URLs, chunks and every cross-user denial. To run it without an LLM provider, start the stub and point the API at it:

```bash
uv run python scripts/stub_llm.py                                       # OpenAI-compatible stub on :9099
OPENAI_BASE_URL=http://127.0.0.1:9099/v1 OPENAI_API_KEY=stub \
  uv run --directory api uvicorn app.main:app --port 8001
PANE_API_URL=http://127.0.0.1:8001 uv run --directory api python ../scripts/e2e.py
```

## Layout

```
api/        FastAPI app (app/) + tests/
web/        Next.js app
scripts/    e2e.py, check_rls.py, stub_llm.py
supabase/   migrations + config.toml (used only for `supabase db push`)
docs/       design.md, plan.md
```
