<div align="center">

# Pane

**Ask your documents. Answers you can check — and only ever see the documents you have access to.**

A small RAG app: upload PDFs, text or Markdown, ask questions, get a streamed answer with clickable citations. Each user brings their own AI key; access is enforced in code, in one place, on every path — and this README says plainly what that does and does not guarantee.

Next.js 16 · Convex (functions, database, file storage) · Better Auth (Google) · any OpenAI-compatible chat model + separate embedding provider · optional Jina reranker

[Features](#-features) · [How it works](#-how-it-works) · [How access is enforced](#-how-access-is-enforced) · [Screens](#-screens) · [Install](#-install) · [Configure](#-configure) · [Verified behaviour](#-verified-behaviour) · [Limitations](#️-limitations--honest-notes)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/landing-dark.png">
  <img src="docs/landing-light.png" alt="Pane landing page: a serif headline, a mock answer on an open page with two ledger-red citation chips and its two sources, a three-step ledger, and a 'Who sees what' table" width="100%">
</picture>

*The landing page. Paper and ink with a single ledger red — the colour of the citation chips, and of nothing else. Dark/light follows the viewer's system theme; both variants are real screenshots of the current build.*

</div>

---

## ✨ Features

| | |
|---|---|
| **Access checked on every path** | Every query and mutation that touches a document calls `requireAccess` / `requireOwner` in `web/convex/access.ts` before reading a row. Search runs only over documents the caller owns or has been shared. This is code, not database policy — see [How access is enforced](#-how-access-is-enforced). |
| **Answers with receipts** | Citations are `[n]` markers resolved to a chunk: document title, page number, snippet. Hover previews the passage; click opens the source viewer scrolled to that chunk. |
| **Bring your own AI keys** | Each user saves a **chat** provider key and, separately, an **embedding** provider key in Settings. Both are stored encrypted (`users.encryptedApiKey` / `users.encryptedEmbedApiKey`, AES-GCM via WebCrypto), decrypted only inside `use node` actions, and never returned to the browser (`getAiSettings` answers `hasKey` / `hasEmbedKey`). A viewer's question is embedded with the viewer's embedding key, never the owner's. |
| **Hybrid retrieval** | Vector (Convex `vectorIndex`, 1536-d) + text (Convex `searchIndex`), 50 each per document, fused by Reciprocal Rank Fusion (k = 60). Optional Jina rerank of the top 20 → keep 5 when `JINA_API_KEY` is set. |
| **Streaming** | `POST /chat/stream` answers server-sent events: one `citations` event first, then `token` events as the model writes, then `done`. The user and assistant rows are written together after the stream completes. |
| **Share by email** | Owner adds a `viewer` row by Google account email. The recipient needs a Pane account with that email — which is simply their Google identity. |
| **Honest ingest** | PDF, TXT, Markdown. Anything else becomes an `error` row with a user-visible reason. Ingest runs as a scheduled action, so it survives the upload request ending. |
| **Provider-agnostic** | Chat and embeddings are configured independently, per user. Chat: OpenAI, OpenRouter, Kilo Gateway or **Custom**. Embeddings: OpenAI, Jina or **Custom**. Any OpenAI-compatible endpoint works. |
| **One deploy target** | One Next.js app on Vercel, one Convex deployment. No separate API project. |

---

## 🧠 How it works

```mermaid
flowchart LR
    B([Browser]) -->|"Google sign-in<br/>/api/auth/* (via the Next.js app)"| A[Better Auth (Google)<br/>on the Convex site]
    A -->|"access token<br/>Authorization: Bearer"| B
    B -->|"useQuery / useMutation<br/>+ Bearer token"| F[Convex functions<br/>requireUser · requireAccess · requireOwner]
    B -->|"POST /chat/stream<br/>Bearer token"| H[http action /chat/stream]
    H --> F
    F --> D[(documents · chunks<br/>documentAccess · conversations · messages)]
    F --> S[(Convex file storage)]
    H -->|"decrypt both keys<br/>KEY_ENCRYPTION_SECRET"| K[AES-GCM]
    H -->|"embed question<br/>embedding key"| E[Embedding provider<br/>OpenAI · Jina · Custom]
    H -->|"chat/completions<br/>stream: true<br/>chat key"| O[Chat provider<br/>OpenAI · OpenRouter · Kilo · Custom]
    O -.->|"token*"| H
    H -->|"citations → token* → done"| B
    H -. after stream .-> M[(messages: user + assistant rows)]
```

*One question end to end. The browser talks to Convex three ways: Better Auth's `/api/auth/*` routes for the Google flow, the generated client for queries and mutations, and one HTTP action for the streamed answer. The user's two AI keys are decrypted only inside the backend for the single request that needs them.*

### Ingest

1. The browser calls `api.documents.generateUploadUrl`, then `POST`s the file bytes to the returned URL (Convex file storage).
2. The browser calls `api.documents.createDocument({ storageId, title, filename })`. The mutation inserts the row with `status: "uploading"` and schedules `internal.ingest.ingestDocument`.
3. `ingestDocument` (a `use node` action) reads the bytes back from storage, decrypts the **owner's embedding** key, parses (`unpdf` for PDF — page numbers kept; TXT/MD are one page), chunks to ~500 tokens (`TARGET_CHARS = 2000`, hard cap 4000, never across a page), embeds in batches of 96 with `dimensions: 1536` sent explicitly, then `storeChunks` inserts the `chunks` rows and flips the document to `ready` with `pageCount` and `chunkCount`.
4. Any failure → `markFailed` sets `status: "error"` with the error message (first 300 characters) shown on the Documents page. The row stays until the owner deletes it; chunks are only inserted on success, so a failure never leaves a half-searchable document.

### Retrieve + answer

1. `POST /chat/stream` resolves the bearer token to the signed-in user (`authComponent.safeGetAuthUser`), loads the caller's **chat** settings, and answers `400` before streaming if no chat key is saved.
2. `internal.search.hybridSearch` embeds the question with the **caller's embedding** key, then runs both arms **per accessible document** (owned ∪ shared, `status = "ready"`): one `vectorSearch` and one text search each, 50 candidates per arm per document, fused with RRF.
3. With `JINA_API_KEY`: the fused top 20 are reranked and the best 5 kept. Without it: the fused top 5, and no rerank call is made at all.
4. The system prompt says: answer **only** from the numbered passages, cite `[n]`, and say plainly when they don't contain the answer. The whole conversation so far is included as history; `temperature 0.2`.
5. Events: `citations` (the resolved passages, before any text), then `token` per delta, then `done` with the `conversationId`. `storeTurn` writes the user row and the assistant row (with the citations the answer actually used) only after the stream completes. On any failure an `error` event is sent and **no rows are written**.

### Data model

`web/convex/schema.ts` — six tables: `users` (profile keyed by the Better Auth user id, plus two encrypted provider configs: chat `aiProvider` / `aiBaseUrl` / `aiChatModel` / `encryptedApiKey`, embeddings `embedProvider` / `embedBaseUrl` / `embedModel` / `encryptedEmbedApiKey`), `documents`, `documentAccess` (`role: "viewer"`; the owner is `documents.ownerId`), `chunks` (with `search_text` and `by_embedding` indexes, both filtered by `documentId`), `conversations`, `messages` (citations stored as an array on the assistant row). Better Auth's own tables (sessions, accounts, verification tokens) live in the component and are not listed here.

---

## 🔒 How access is enforced

Convex has **no row-level security**. There is no policy a query must satisfy, no role a connection can be switched to, and nothing in the database that would reject a query for reaching into another user's rows. So access is enforced in code, in one place:

Sign-in is Better Auth (`@convex-dev/better-auth`) with Google as the only provider — no email or password. The browser calls `/api/auth/*` **on the web app**; `web/src/app/api/auth/[...all]/route.ts` exports the `handler` from `convexBetterAuthNextJs` (`src/lib/auth-server.ts`), which forwards to the Convex deployment, where `authComponent.registerRoutesLazy(http, createAuth, { cors: true, trustedOrigins: [env.SITE_URL] })` mounts the real routes and accepts only `SITE_URL`. The app's `users` profile row is created by Better Auth's `databaseHooks.user.create.after` hook → `internal.users.createProfile`, so it exists before any app call. `requireUser` resolves the Better Auth user with `authComponent.safeGetAuthUser(ctx)` and looks up `users.userId`.

**`web/convex/access.ts`** — three functions, and that is the whole mechanism:

| Function | Throws unless | Returns |
|---|---|---|
| `requireUser(ctx)` | a session is present **and** a `users` row exists for it (`"Profile missing; sign out and in again"` otherwise) | the caller's `users` id |
| `requireAccess(ctx, documentId)` | the caller is signed in **and** is the owner or a `viewer` of `documentId` | `{ userId, role }` |
| `requireOwner(ctx, documentId)` | the caller **owns** `documentId` | the owner's id |

A stranger gets the same `"Not found"` error as a missing document — existence is not disclosed.

These messages are thrown as `ConvexError`, not `Error`: Convex delivers a `ConvexError`'s payload on `error.data` verbatim, while a plain `Error` reaches the browser wrapped in a dump with the function path, request id and a server stack trace. The client reads it through `errorMessage(err, fallback)` (`src/lib/errors.ts`) — every toast and inline error uses that helper. A new user-facing throw must use `ConvexError`, or the user sees the dump.

**Every public function that touches a document row calls one of them first.** `grep -rn 'requireAccess\|requireOwner\|requireUser' web/convex --exclude-dir=_generated` lists the callers:

| File | Function | Gate |
|---|---|---|
| `documents.ts` | `listDocuments` | `requireUser` — then reads `by_owner` and `by_user` for that id only |
| | `getDocument`, `listShares`, `getStorageUrl`, `listChunks` | `requireAccess` |
| | `generateUploadUrl`, `createDocument` | `requireUser` — `ownerId` is set to the caller, never taken from args |
| | `deleteDocument`, `share`, `unshare` | `requireOwner` |
| `conversations.ts` | `createConversation`, `listConversations` | `requireUser` — `ownerId` from the session, list filtered by it |
| | `listMessages`, `deleteConversation` | `requireUser`, then `ownedConversation` checks `conversation.ownerId === userId` |
| `users.ts` | `listUsers` | `requireUser` |
| `search.ts` | `accessibleIds` (internal) | takes a `userId` resolved on the server; returns only documents that user owns or holds a grant for |

The internal functions (`internal.*`) are not callable from the browser. The HTTP action resolves the user from the bearer token and passes that id down; nothing it calls accepts a user id from the request body.

**What this is weaker than.** The previous version of Pane ran every query as the caller under Postgres row-level security (branch `supabase-version`, README there). There, forgetting an `owner_id` filter was harmless — the database dropped the rows anyway. Here, a new query that forgets `requireAccess` is **a bug that leaks data**, not a blocked query. Nothing in Convex will catch it. The guard is convention plus review, and the list above is the audit: a function that reads `documents`, `chunks`, `documentAccess` or `messages` without one of those calls is wrong.

**What is tested.** `web/convex/test/access.test.ts` swaps `authComponent.safeGetAuthUser` for a setter and runs the helper against an in-memory table: a signed-in user resolves their profile row, a user with no profile row throws, owner → `"owner"`, grant holder → `"viewer"`, stranger → throws `"Not found"`, missing document → throws, signed out → throws `"Not signed in"`, viewer on `requireOwner` → throws `"Forbidden"`. It covers the helper, not every caller — see [Verified behaviour](#-verified-behaviour) for what is and is not checked.

**Who sees what** — every operation, both ways, as the code above makes it:

| Operation | Owner | Viewer | Stranger (signed in) | Signed out |
|---|---|---|---|---|
| List documents | own + shared | own + shared | own + shared (never others') | error |
| Read document, chunks, file URL | yes | yes | `"Not found"` | `"Not signed in"` |
| Search / ask | own + shared | own + shared | own + shared | `401` |
| Upload | yes (becomes owner) | yes | yes | error |
| Share, unshare, delete | yes | `"Forbidden"` | `"Not found"` | `"Not signed in"` |
| Read a conversation | own only | — | — | error |

*The model is only ever shown passages from documents the caller can read, so it cannot cite one they cannot.*

---

## 🖼 Screens

Every screen below is a real screenshot of the current build. Signed-in pages were captured in a browser with a live session.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/signin-dark.png">
  <img src="docs/signin-light.png" alt="Pane sign-in: a split page. Left, the headline and a line about citations on paper; right, a 'Sign in' heading, one 'Continue with Google' button and a note about access" width="100%">
</picture>

*Sign-in. One button, "Continue with Google" — no email or password fields. A cancelled or expired flow shows a one-line error.*

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/chat-dark.png">
  <img src="docs/chat-light.png" alt="Pane chat, empty: a conversation sidebar on the left with 'New chat'; on the right a serif 'Ask your documents' heading, three numbered example questions as a ledger, and a question box at the bottom" width="100%">
</picture>

*Chat, before the first question. Once a question is sent, the thread renders as a `Q` / `A` ledger: each `[n]` in an answer becomes a ledger-red chip that hovers the cited passage and opens the source viewer at `/c/<doc>?chunk=<id>`. That state needs a saved AI key, so it is not screenshotted here — described below instead.*

**Signed-in layout, in words** (from the components):

- **Sign-in `/signin`** — a split page: the headline and a line about citations on the left, one "Continue with Google" button on the right. A cancelled or expired flow shows a one-line error. Signed-in visitors to `/` or `/signin` are redirected to `/chat` (`src/proxy.ts`).
- **Chat `/chat`** — a sidebar lists conversations (new, titled by the first question, deletable) and can be collapsed; the main column shows the thread as a `Q` / `A` ledger, each row labelled by a mono letter, the answer with each `[n]` as a chip, and streams the answer with a caret while it arrives. The bottom box is "Ask about your documents". With no key saved, a note links to Settings.
- **Documents `/documents`** — drop files on the page or pick them (`accept=".pdf,.txt,.md"`, several at once), then a ledger of rows: title, page count, chunk count, the caller's role, a status (`uploading` shown as *processing* / `ready` / `error` shown as *failed*), and owner-only **Share** and **Delete** actions. An `error` row shows the stored reason inline.
- **Settings `/settings`** — two sections, each a two-column ledger row with its explanation on the left. **Chat provider**: OpenAI / OpenRouter / Kilo Gateway / Custom, base URL, API key (password field; never echoed back — "Key saved" or "No key yet"), chat model. **Embedding provider**: OpenAI / Jina AI / Custom, base URL, its own API key, embedding model (must produce 1536-d vectors).
- **Share dialog** — "Only people listed here can read it. They need a Pane account with that email." Add by email; each listed viewer has a remove button. Unknown email → the mutation throws and the dialog shows the error.
- **Source viewer `/c/[id]?chunk=<id>`** — every chunk of the document in order, grouped under "Page N" headings, with the cited chunk marked by a ledger-red rule and scrolled to the centre.
- **Theme** — `next-themes` with `attribute="class"`, `defaultTheme="system"`; a toggle in the header. Light is paper (`#F7F6F2`) with ink text; dark is the inverse (`#141413`). The one accent is ledger red (`#B5301F` light / `#E0614F` dark), used only for citation chips, ledger indexes and error notes.

### Design

**Paper and ink, with one ledger red.** Pane is a reading tool, so its interface borrows from documents rather than dashboards: a flat paper ground, ink text, hairlines for structure and a single surface step (paper → card). Nothing is translucent, blurred or glowing; there are no gradients. Depth comes from rules — hairlines between rows, an ink-weight rule above each section.

- **Type** — Instrument Serif for the two or three display headings on a page (never bold); Geist for the interface; Geist Mono for citations, page numbers and ledger indexes.
- **The citation chip** — a small ledger-red square with a mono number. It is the only coloured element in the system and recurs wherever a source is cited: the landing hero, chat answers, source rows.
- **Shape** — 4 px corners. Nothing is a pill. Buttons are ink on paper (primary) or a hairline outline (secondary).
- **Tokens** — all of it is CSS variables in `src/app/globals.css` (`--paper`, `--ink`, `--ledger-red`, `--hairline` …), mapped onto the shadcn semantic variables so every primitive picks the look up without edits. Dark mode overrides the same variables.

The theme and a matching component library (`CitationChip`, `Button`, `LedgerRow`, `Nav`, `AnswerPreview`) also exist as a [Subframe project](https://app.subframe.com/a6bd60db379d/canvas/292ddf70-9298-4082-8a58-e3361b5fa7c1/edit), from which the landing page was designed and then ported. That link opens the editor, so it needs a Subframe account; everything it contains is reproduced in `web/src`.

---

## 🚀 Install

No Docker, no local database stack. The backend is a Convex deployment; the web app is Next.js.

**Prerequisites:** Node >= 20.9 (Next.js 16's floor) and a Google account for the OAuth client in [Configure](#-configure).

```bash
git clone https://github.com/AIB1TAL0S/pane.git
cd pane/web
npm install
npx convex dev          # first run: creates a project + dev deployment,
                        # pushes schema & functions, writes NEXT_PUBLIC_CONVEX_URL
                        # to .env.local, then watches for changes
```

`npx convex dev` needs to be running (or re-run with `--once`) for the app to work against the dev deployment. Leave it running in one terminal.

### Run

```bash
npm run dev              # web on http://localhost:3000 (from web/)
```

The web app needs two variables in `web/.env.local`: `NEXT_PUBLIC_CONVEX_URL` (written by `npx convex dev`) and `NEXT_PUBLIC_CONVEX_SITE_URL` (the same deployment's `.convex.site` URL — see [Configure](#-configure)). No auth or AI variable lives on the web app: auth is served by the Convex deployment, and every AI key is a per-user setting in the database. Sign-in will redirect to Google and land back on `/chat`.

---

## ⚙️ Configure

Environment variables live in **two places**, and they do not overlap.

### Web app — `web/.env.local` locally, Vercel project settings in production

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_CONVEX_URL` | The deployment's API URL (`https://<deployment>.convex.cloud`). Written by `npx convex dev`; set by hand on Vercel. |
| `NEXT_PUBLIC_CONVEX_SITE_URL` | The deployment's HTTP URL (`https://<deployment>.convex.site`). Used by `src/app/(app)/chat/page.tsx` to call `/chat/stream`, and by `convexBetterAuthNextJs` (`src/lib/auth-server.ts`) to forward `/api/auth/*` requests to the deployment. |

Both are read at build time on Vercel — redeploy after changing them.

### Convex deployment — `npx convex env set NAME value` (add `--prod` for production)

Declared in `web/convex/convex.config.ts`. **Nothing AI-related is here** — chat and embedding providers, models and keys are per-user rows in `users`, set in Settings and never env vars.

| Variable | Required | Purpose |
|---|---|---|
| `BETTER_AUTH_SECRET` | yes | Signs Better Auth sessions. Generate: `openssl rand -base64 32`. |
| `SITE_URL` | yes | The web app's public origin (`http://localhost:3000` in dev, the Vercel URL in production). Better Auth's `baseURL`, the only entry in `trustedOrigins`, **and** the `Access-Control-Allow-Origin` for `/chat/stream`. One value serves both roles. |
| `AUTH_GOOGLE_CLIENT_ID` | yes | Google OAuth client (`socialProviders.google` — the only sign-in method). |
| `AUTH_GOOGLE_CLIENT_SECRET` | yes | |
| `KEY_ENCRYPTION_SECRET` | yes | Derives the AES-256-GCM key for users' chat **and** embedding keys. Generate: `openssl rand -base64 32`. Losing it makes every saved key undecryptable; leaking it makes them recoverable. |
| `JINA_API_KEY` | no | Absent → fused top 5, no rerank call. |

### Google OAuth client

1. In the [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create an OAuth client of type **Web application**.
2. Authorized redirect URI: **the web app's origin** plus `/api/auth/callback/google` — not the Convex site. Better Auth's `baseURL` is `SITE_URL`, so Google returns to the Next.js app's `/api/auth/*` route, which forwards to the Convex deployment. Use the same value you set for `SITE_URL`:
   ```
   http://localhost:3000/api/auth/callback/google
   https://pane-web-gold.vercel.app/api/auth/callback/google
   ```
   Add one entry per environment (dev and production).
3. Configure the consent screen. In **Testing** mode only addresses you add as test users can sign in (up to 100) — add your own.

Then, per deployment (dev and prod each):

```bash
npx convex env set BETTER_AUTH_SECRET "$(openssl rand -base64 32)"
npx convex env set AUTH_GOOGLE_CLIENT_ID <client id from Google>        # from the OAuth client created above
npx convex env set AUTH_GOOGLE_CLIENT_SECRET                            # omit the value → prompted; keeps it out of shell history
npx convex env set SITE_URL http://localhost:3000                       # the Vercel URL for --prod
npx convex env set KEY_ENCRYPTION_SECRET "$(openssl rand -base64 32)"
# npx convex env set JINA_API_KEY                                      # optional
```

`BETTER_AUTH_SECRET` and `KEY_ENCRYPTION_SECRET` are the two you generate; the two `AUTH_GOOGLE_*` values come from the Google client. Add `--prod` to every line to set them on the production deployment instead.

### Retrieval constants (`web/convex/search.ts`)

`CANDIDATES = 50` per arm **per document** · `RERANK_IN = 20` · `KEEP = 5` · `RRF_K = 60` (`lib/rrf.ts`). History: the whole conversation (`lib/ai.ts` `buildMessages`).

### Deploy

| Where | What |
|---|---|
| **Convex** (prod) | `cd web && npx convex deploy` — typechecks, pushes functions + schema + indexes to the project's production deployment. Then set the same six variables there with `npx convex env set NAME value --prod`, with `SITE_URL` = the Vercel URL. |
| **Vercel** | One project, root directory `web/`, framework Next.js. Set `NEXT_PUBLIC_CONVEX_URL` and `NEXT_PUBLIC_CONVEX_SITE_URL` to the **production** deployment's URLs (`.convex.cloud` and `.convex.site`). Deploys on push to `main`. |

There is no API project to deploy — `web/convex/` ships with `npx convex deploy`, not with Vercel.

#### Deployment protection

New Vercel projects enable Vercel Authentication, which makes every production URL answer with a login page instead of the app. Set Settings → Deployment Protection → Vercel Authentication → Protection → `Preview` only. With the default, the browser gets a `200` whose body is Vercel's "Protected by Vercel Authentication" text, so a status check alone will not catch it.

| Project | Public URL |
|---|---|
| `pane-web` | https://pane-web-gold.vercel.app |

---

## 📄 Documents

PDF, TXT and Markdown. Anything else is rejected at ingest and shown as an `error` row with a user-visible reason.

| Status | Meaning |
|---|---|
| `uploading` | Inserted by `createDocument`; `internal.ingest.ingestDocument` is scheduled (runs as a Convex action, outside any request). Shown as *processing* in the list. |
| `ready` | Searchable. `pageCount` and `chunkCount` are set. |
| `error` | Not searchable. `error` holds the message (≤ 300 chars). The file stays in storage until the owner deletes the row; no chunks were written. |

---

## 🧪 Verified behaviour

**Unit tests — `cd web && npm test`** → vitest, **56 tests**, no network, in `web/convex/test/`:

| File | Tests | Covers |
|---|---|---|
| `access.test.ts` | 11 | `requireUser` (swaps `safeGetAuthUser`), `requireAccess`, `requireOwner`, `roleOn` against an in-memory table: signed-in user resolves their profile, no profile row throws, owner, viewer, stranger, missing document, signed out. |
| `ai.test.ts` | 11 | `embedTexts` batches, restores order from `index`, omits `dimensions` when not requested and sends it when set — including 1536, since a provider's default may differ; surfaces the provider's error message; `chatStream` parses SSE across chunk boundaries and stops at `[DONE]`, posts `stream: true` + bearer; `parseCitations`; `buildMessages` puts history before the question and names passage `[1] (Doc A, page 3)`; `rerank` is identity without a key, honours provider order. |
| `http.test.ts` | 10 | SSE framing (`event:` / `data:` lines), JSON error responses, bearer parsing. |
| `rrf.test.ts` | 8 | `rrf` prefers items in both lists, `k = 60` matches `2/61`; `fuse` orders best first, ties by id, vector-only when the keyword arm is empty. |
| `chunking.test.ts` | 6 | Paragraph packing to `TARGET_CHARS`; never crosses pages; empty pages skipped; long paragraph split on sentences under `HARD_CAP_CHARS`; no-punctuation hard-cut loses nothing. |
| `crypto.test.ts` | 5 | Round-trip; fresh IV per encryption; wrong secret and tampered ciphertext both throw; malformed tokens rejected. |
| `pdf.test.ts` | 5 | `parseUpload` extracts text from a real one-page PDF (built in the test), matches `.pdf` case-insensitively, one page for `.txt`/`.md` with bad UTF-8 replaced, throws on unsupported types. |

**What is gone, and what replaced it.** The previous version (branch `supabase-version`) had `scripts/check_rls.py` (23 assertions against live policies), `scripts/e2e.py` (38 checks over HTTP with three accounts) and `scripts/check_llm.py`, plus 24 pytest unit tests under `api/tests`. None of those exist on `main`: there is no database policy to check, no Python, and no end-to-end script. The unit tests above replaced pytest; **the end-to-end and RLS scripts were not replaced by an automated equivalent.** Cross-user behaviour is covered by the 11 `access.test.ts` cases on the helper and by the manual walkthrough below.

**Manual browser verification** — the list to run after changing anything in `access.ts`, `documents.ts`, `search.ts` or `http.ts` (three Google accounts, each with a chat key **and** an embedding key saved in Settings):

1. Sign in with Google → lands on `/chat`.
2. Save a chat key and an embedding key in Settings → badges say "Key saved"; the form never shows either key again.
3. Upload a PDF on Documents → row shows *processing*, then `ready` with a page count.
4. Ask a question → the answer streams with `[n]` chips; a citation hover shows the passage.
5. Click a citation → the source viewer opens scrolled to that chunk.
6. Share the document by email with a second account → it appears in the viewer's Documents list as `viewer`; they can open it and ask about it.
7. Ask the second account to open the first account's **unshared** document URL `/c/<id>` → "This document does not exist or you do not have access to it."
8. A third account → the document is absent from the list, and a question about it returns no citation of it.

---

## ⚠️ Limitations & honest notes

- **Access is enforced in code, not by the database.** No row-level security exists on Convex. A new query that forgets `requireAccess` leaks data silently; the test suite checks the helper, not every caller. See [How access is enforced](#-how-access-is-enforced).
- **No automated end-to-end check.** The old `e2e.py` / `check_rls.py` are gone and nothing scripted replaced them. The manual walkthrough above is the only cross-user verification.
- **A viewer uses their own embedding key to embed the question.** `search.ts` `hybridSearch` loads the **caller's** settings (`ingestStore.ownerSettings({ ownerId: userId })`), decrypts the caller's `encryptedEmbedApiKey` and embeds the query with it. A viewer therefore needs their own embedding key saved, and their embedding model must produce 1536-d vectors comparable with the owner's — if the owner embedded with `text-embedding-3-small` and the viewer's model is a different one, vector matches on the shared document degrade. The owner's key is never decrypted for a viewer's request.
- **Jina embeddings: `jina-embeddings-v4` with `dimensions=1536`.** Pane always sends `dimensions: 1536` explicitly because Jina v4's default is 2048 (`EMBEDDING_DIMENSIONS` in `lib/ai.ts`). A custom embedding provider must also produce 1536-d vectors, or the `by_embedding` index rejects them.
- **Search cost scales with the number of accessible documents.** Both the vector and the text index filter on `documentId`, so each query runs N `vectorSearch` calls and N text-search queries, where N = documents the caller owns or holds a grant for (ready only). 50 documents → 100 index probes before fusion. Fine for a personal corpus; not for thousands.
- **Key encryption is only as strong as `KEY_ENCRYPTION_SECRET`.** AES-GCM, key derived with PBKDF2 (100k iterations, SHA-256) from that one deployment-wide secret, salt = sha256(secret). Anyone with the secret and the database can recover every saved key (chat and embedding); changing the secret makes every saved key undecryptable (users must re-enter).
- **No rate limiting** on `/chat/stream`, uploads or sign-in. Anyone with a Google account in the consent screen's test users can spend their own provider quota without limit — but only their own.
- **`BETTER_AUTH_SECRET` rotates every session.** Changing it signs every user out; it does not touch saved AI keys (those depend on `KEY_ENCRYPTION_SECRET`). Add it to the same secret store as the others — it is as sensitive as a session cookie signing key.
- **Google consent in Testing mode** caps sign-in at 100 test users until the app is verified. The redirect URI Google must list is `${SITE_URL}/api/auth/callback/google` — the web app, not the Convex site.
- **Convex free-tier limits apply** — action duration, storage, bandwidth. A very large PDF may exceed the action time limit and end as `error`.
- **An `uploading` row can get stuck** if the scheduled action never runs (deployment paused, function error before `markFailed`). Nothing sweeps it; delete and re-upload.
- **Hosted LLM only.** Embeddings and chat come from OpenAI-compatible endpoints the user configures — separately. Local Ollama is not built. The only provider-free path is the unit tests' fake `fetch`.
- **Kilo Gateway serves chat only.** `https://ai-gateway.kilo.ai/api/v1` has no embedding model, which is why chat and embeddings are separate configs: pair it with OpenAI or Jina embeddings.
- **Changing the embedding model requires re-embedding every chunk.** The index is 1536-d; vectors from a different model are not comparable with the ones already stored, even at the same width. There is no re-embed script.
- **The whole conversation is sent as history** (`buildMessages`), so a long conversation grows the prompt without bound.
- **Search sees `ready` documents only**, including the caller's own. A document still `uploading` or in `error` cannot be cited.
- **Reranking is untested against the live Jina API.** `ai.test.ts` exercises `rerank()` with a fake `fetch`; the real call was not made.
- **File URLs are Convex storage URLs, gated by `requireAccess` on the query that mints them.** Once minted, the URL itself is a bearer for the file for as long as Convex serves it; the gate is on minting, not on fetching.
- **Deployment protection is a manual step.** If left at the default, the public URL answers `200` with Vercel's login text.
- **No auth unit test.** The previous auth stack's `customJwt` provider test was removed and has no Better Auth equivalent; `auth.ts` and `auth.config.ts` are exercised only by the manual sign-in step above.

---

## 🛠 Repo layout

```tree
web/                            # the whole app
├── convex/                     # backend — Convex functions (TypeScript)
│   ├── convex.config.ts        # app definition: env vars the functions may read, the Better Auth component
│   ├── auth.config.ts         # the token provider Convex verifies (Better Auth's issuer + JWKS) — used by the `convex` plugin
│   ├── auth.ts                 # Better Auth on Convex: Google-only socialProviders, user-create hook → users.createProfile, getCurrentUser
│   ├── access.ts               # requireUser (safeGetAuthUser → users.userId) · requireAccess · requireOwner — the one gate
│   ├── schema.ts               # users, documents, documentAccess, chunks, conversations, messages
│   ├── documents.ts            # list/get, generateUploadUrl, createDocument, delete, share/unshare, listShares, getStorageUrl, listChunks
│   ├── ingest.ts               # ingestDocument ("use node"): parse → chunk → embed (owner's embedding key) → storeChunks
│   ├── ingestStore.ts          # internal mutations/queries ingest composes (pending, ownerSettings, storeChunks, markFailed)
│   ├── search.ts               # hybridSearch: accessibleIds → embed (caller's embedding key) → per-document vector + text arms → RRF → optional rerank
│   ├── chat.ts                 # conversation/message steps the http action composes; toCitations, toMessages
│   ├── http.ts                 # POST /chat/stream (SSE) + CORS preflight
│   ├── conversations.ts        # create/list/delete conversations, listMessages (owner-only)
│   ├── settings.ts             # setAiKey action: validates and encrypts both keys
│   ├── users.ts                # createProfile (from Better Auth's hook), profileByUserId, listUsers, getAiSettings (hasKey + hasEmbedKey), applyAiKey
│   ├── lib/
│   │   ├── ai.ts               # embedTexts, chatStream, rerank, parseCitations, buildMessages, SYSTEM prompt
│   │   ├── chunking.ts         # chunkPages (~500 tokens, never across a page)
│   │   ├── crypto.ts           # AES-GCM encrypt/decrypt (PBKDF2 from KEY_ENCRYPTION_SECRET)
│   │   ├── pdf.ts              # parseUpload: unpdf for PDF, one page for TXT/MD, reject others
│   │   ├── rrf.ts              # rrf (k=60), fuse
│   │   └── http.ts             # sse / json / readBearer helpers
│   ├── _generated/             # api, dataModel, server — written by the Convex CLI (`npx convex dev`/`deploy`), never by hand
│   └── test/                   # 56 vitest tests (no network)
├── src/
│   ├── proxy.ts                # Next.js proxy (replaces middleware.ts): isAuthenticated gate for /chat, /documents, /settings, /c/*; /api/auth/* stays public
│   ├── app/
│   │   ├── page.tsx            # landing (public)
│   │   ├── signin/page.tsx     # Google-only sign-in
│   │   ├── settings/page.tsx   # two ledger sections: chat provider + embedding provider, keys never echoed
│   │   ├── api/auth/[...all]/route.ts   # Better Auth `handler` from convexBetterAuthNextJs — the browser's /api/auth/* entry point, forwarded to the Convex site
│   │   └── (app)/              # chat/, documents/, c/[id]/ (source viewer) behind the proxy
│   ├── components/
│   │   ├── pane/               # app-shell (one header for every signed-in page), nav (NavTab, SignOut), conversation-list, answer (citation chips), share-dialog, theme-toggle
│   │   └── ui/                 # shadcn primitives, squared off and de-glassed
│   └── lib/
│       ├── auth-client.ts      # createAuthClient + convexClient plugin — used by ConvexBetterAuthProvider; authClient.convex.token() feeds the chat stream
│       ├── auth-server.ts      # convexBetterAuthNextJs → handler (route.ts), isAuthenticated (proxy.ts), getToken (AuthedApp)
│       ├── errors.ts           # errorMessage(err, fallback): the user-facing message from a ConvexError's `data`, without the wrapper dump
│       └── types.ts            # Citation, ChatMessage, ChatProvider, EmbedProvider, AiSettings
├── package.json                # next 16.5.3, convex 1.52, @convex-dev/better-auth 0.13, better-auth 1.7, vitest
└── vitest.config.mts
docs/
├── design.md  plan.md          # original design + implementation plan (describe the previous architecture)
├── landing-{light,dark}.png    # landing page, current build
├── signin-{light,dark}.png     # sign-in, current build
└── chat-{light,dark}.png       # chat before the first question, current build
```

> The previous version's images (the FastAPI + Supabase request flow, schema and policies, and the email/password sign-in and sign-up pages) live on the `supabase-version` branch with its README. They are not on `main`.

### Images

| File | How it was made |
|---|---|
| `landing-{light,dark}.png` | `agent-browser` full-page screenshots of the current build at 1440 px, signed out, with the `dark` class toggled on `<html>` (the app follows the system theme via `next-themes`) |
| `signin-{light,dark}.png` | Same, at `/signin`, signed out |
| `chat-{light,dark}.png` | Same, at `/chat`, in a browser with a live session; the empty state, since asking a question needs a saved AI key |

---

## License

No license file is present in this repository. Supabase, Vercel, OpenAI and Jina are trademarks of their owners; this project is not affiliated.
