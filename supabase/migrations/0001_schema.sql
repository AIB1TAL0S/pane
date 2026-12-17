-- Pane schema: documents, chunks, access, conversations. RLS is the only permission gate.

create extension if not exists vector;

create type access_role as enum ('owner', 'viewer');

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  filename text not null,
  storage_path text not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'ready', 'failed')),
  error text,
  page_count int,
  chunk_count int,
  created_at timestamptz not null default now()
);

create table public.document_access (
  document_id uuid not null references public.documents (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role access_role not null,
  primary key (document_id, user_id)
);

create table public.chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  ordinal int not null,
  page int not null,
  content text not null,
  embedding vector(1536) not null,
  tsv tsvector generated always as (to_tsvector('english', content)) stored,
  unique (document_id, ordinal)
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default 'New conversation',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  citations jsonb,
  created_at timestamptz not null default now()
);

create index chunks_document_idx on public.chunks (document_id);
create index chunks_tsv_idx on public.chunks using gin (tsv);
create index chunks_embedding_idx on public.chunks
  using hnsw (embedding vector_cosine_ops) with (m = 16, ef_construction = 64);
create index document_access_user_idx on public.document_access (user_id);
create index messages_conversation_idx on public.messages (conversation_id, created_at);
create index conversations_user_idx on public.conversations (user_id, updated_at desc);

-- ---------------------------------------------------------------------------
-- Row level security. A user sees a document iff they hold an access row.
-- FastAPI connects as the caller (SET LOCAL ROLE authenticated + jwt claims),
-- so these policies govern the API's queries too.
-- ---------------------------------------------------------------------------

-- has_access: can the caller read this document?
create or replace function public.has_access(doc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.document_access
    where document_id = doc and user_id = (select auth.uid())
  );
$$;

-- owns_document: is the caller the document's owner? Reads owner_id directly so
-- it works before the owner's own access row exists (ingest inserts that row).
create or replace function public.owns_document(doc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.documents where id = doc and owner_id = (select auth.uid()));
$$;

revoke all on function public.has_access(uuid) from public;
revoke all on function public.owns_document(uuid) from public;
grant execute on function public.has_access(uuid) to authenticated;
grant execute on function public.owns_document(uuid) to authenticated;

alter table public.documents enable row level security;
alter table public.chunks enable row level security;
alter table public.document_access enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

-- documents
create policy documents_select on public.documents for select
  to authenticated using (public.has_access(id));

create policy documents_insert on public.documents for insert
  to authenticated with check (owner_id = (select auth.uid()));

create policy documents_update on public.documents for update
  to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy documents_delete on public.documents for delete
  to authenticated using (owner_id = (select auth.uid()));

-- chunks
create policy chunks_select on public.chunks for select
  to authenticated using (public.has_access(document_id));

create policy chunks_insert on public.chunks for insert
  to authenticated with check (public.owns_document(document_id));

-- document_access: see rows for documents you can already see.
-- Only a document's OWNER may add or remove access rows. There is deliberately no
-- "insert a row for yourself" policy: that would let any user grant themselves
-- access to any document. Ingest inserts the owner's own row under the same policy.
create policy document_access_select on public.document_access for select
  to authenticated using (public.has_access(document_id));

create policy document_access_insert on public.document_access for insert
  to authenticated with check (public.owns_document(document_id));

create policy document_access_delete on public.document_access for delete
  to authenticated using (public.owns_document(document_id));

-- conversations / messages: strictly per user
create policy conversations_all on public.conversations for all
  to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy messages_select on public.messages for select
  to authenticated using (
    exists (select 1 from public.conversations c
            where c.id = conversation_id and c.user_id = (select auth.uid()))
  );

create policy messages_insert on public.messages for insert
  to authenticated with check (
    exists (select 1 from public.conversations c
            where c.id = conversation_id and c.user_id = (select auth.uid()))
  );

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.documents to authenticated;
grant select, insert on public.chunks to authenticated;
grant select, insert, delete on public.document_access to authenticated;
grant select, insert, update, delete on public.conversations to authenticated;
grant select, insert, delete on public.messages to authenticated;
grant usage on type access_role to authenticated;
