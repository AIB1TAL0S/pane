-- Private bucket. Only the uploader's own prefix is reachable directly;
-- viewers receive signed URLs minted by the API.

insert into storage.buckets (id, name, public, file_size_limit)
values ('documents', 'documents', false, 52428800)
on conflict (id) do nothing;

create policy documents_storage_select on storage.objects for select
  to authenticated using (
    (select auth.uid()) is not null
    and name like (select auth.uid())::text || '/%'
  );

create policy documents_storage_insert on storage.objects for insert
  to authenticated with check (
    (select auth.uid()) is not null
    and name like (select auth.uid())::text || '/%'
  );

create policy documents_storage_delete on storage.objects for delete
  to authenticated using (
    (select auth.uid()) is not null
    and name like (select auth.uid())::text || '/%'
  );
