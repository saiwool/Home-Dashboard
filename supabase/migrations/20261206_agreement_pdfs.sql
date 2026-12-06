-- Optional PDF of the full terms on each household agreement.
-- Safe to re-run in the Supabase SQL Editor (Dashboard → SQL → New query).
-- Run this file, not the full supabase/schema.sql, on a database that already has data.
--
-- Existing agreement rows are left in place. pdf_path and pdf_filename stay null
-- on those rows, so the short description in content is still the terms.
-- The private `agreements` bucket is created if it is missing. A second run
-- does not delete files. Storage policies are dropped and created again.

alter table public.agreements
  add column if not exists pdf_path text,
  add column if not exists pdf_filename text;

comment on column public.agreements.content is
  'Short description shown on the agreement. Existing rows keep the text saved before PDFs.';

comment on column public.agreements.pdf_path is
  'Object path in the private agreements storage bucket. Null when no PDF is attached.';

comment on column public.agreements.pdf_filename is
  'Original PDF file name shown in the dashboard.';

alter table public.agreements drop constraint if exists agreements_pdf_pair_check;

alter table public.agreements
  add constraint agreements_pdf_pair_check check (
    (
      pdf_path is null
      and pdf_filename is null
    )
    or (
      pdf_path is not null
      and pdf_filename is not null
      and char_length(btrim(pdf_filename)) between 1 and 180
      and pdf_filename !~ '[[:cntrl:]]'
      and char_length(pdf_path) between 5 and 240
      and pdf_path !~ '\.\.'
      and pdf_path !~ '^/'
      and pdf_path ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*\.pdf$'
    )
  );

-- The author can edit the title, description, and PDF.
-- They still cannot approve or deny their own agreement (see the trigger).
-- The partner policy is recreated with an explicit check so the author stays the author.
drop policy if exists "Users can update agreements they did not create" on public.agreements;
create policy "Users can update agreements they did not create" on public.agreements
  for update
  to authenticated
  using ((select auth.uid()) <> created_by)
  with check ((select auth.uid()) <> created_by);

drop policy if exists "Authors can edit their agreement terms" on public.agreements;
create policy "Authors can edit their agreement terms" on public.agreements
  for update
  to authenticated
  using ((select auth.uid()) = created_by)
  with check ((select auth.uid()) = created_by);

create or replace function public.agreements_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id or new.created_by is distinct from old.created_by then
    raise exception 'agreement author cannot be changed';
  end if;

  if auth.uid() is not null and auth.uid() = old.created_by then
    if new.status is distinct from old.status or new.responded_by is distinct from old.responded_by then
      raise exception 'agreement author cannot decide their own proposal';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.agreements_guard_update() from public;
revoke all on function public.agreements_guard_update() from anon, authenticated;

drop trigger if exists agreements_guard_update on public.agreements;
create trigger agreements_guard_update
  before update on public.agreements
  for each row
  execute function public.agreements_guard_update();

grant select, insert, update, delete on table public.agreements to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('agreements', 'agreements', false, 20971520, array['application/pdf'])
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Household can read agreement pdfs" on storage.objects;
create policy "Household can read agreement pdfs" on storage.objects
  for select
  to authenticated
  using (bucket_id = 'agreements' and (select auth.uid()) is not null);

drop policy if exists "Household can upload agreement pdfs" on storage.objects;
create policy "Household can upload agreement pdfs" on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'agreements'
    and (select auth.uid()) is not null
    and lower(storage.extension(name)) = 'pdf'
  );

drop policy if exists "Household can replace agreement pdfs" on storage.objects;
create policy "Household can replace agreement pdfs" on storage.objects
  for update
  to authenticated
  using (bucket_id = 'agreements' and (select auth.uid()) is not null)
  with check (
    bucket_id = 'agreements'
    and (select auth.uid()) is not null
    and lower(storage.extension(name)) = 'pdf'
  );

drop policy if exists "Household can delete agreement pdfs" on storage.objects;
create policy "Household can delete agreement pdfs" on storage.objects
  for delete
  to authenticated
  using (bucket_id = 'agreements' and (select auth.uid()) is not null);
