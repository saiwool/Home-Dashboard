-- Append-only history for household agreements.
-- Safe to re-run in the Supabase SQL Editor (Dashboard → SQL → New query).
-- Run this after supabase/migrations/20261206_agreement_pdfs.sql.
-- Run this file, not the full supabase/schema.sql, on a database that already has data.
--
-- Existing agreements are not deleted or edited. Each one gets a single
-- "created" history row if it does not have one yet. A second run does not
-- add another created row.
--
-- There is no foreign key from agreement_history to agreements. Deleting an
-- agreement leaves the history, including the title, and does not cascade.
-- Signed-in users can read history. They cannot update or delete it.
-- The trigger writes the rows, so the app cannot skip them.
--
-- Replacing a PDF still deletes the previous file from Storage. History keeps
-- the old and new file names and sizes, not a copy of the old file.

alter table public.agreements
  add column if not exists pdf_bytes bigint;

comment on column public.agreements.pdf_bytes is
  'Size in bytes of the current PDF. Null when no PDF is attached. Older files are not kept.';

alter table public.agreements drop constraint if exists agreements_pdf_bytes_check;

alter table public.agreements
  add constraint agreements_pdf_bytes_check check (
    pdf_bytes is null
    or (pdf_path is not null and pdf_bytes > 0 and pdf_bytes <= 20971520)
  );

-- An approved agreement goes back to pending when the terms or PDF change,
-- so a swap cannot stay approved. The author still cannot approve their own.
create or replace function public.agreements_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  terms_changed boolean := false;
  reopened boolean := false;
  measured bigint;
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id or new.created_by is distinct from old.created_by then
      raise exception 'agreement author cannot be changed';
    end if;

    terms_changed :=
      new.title is distinct from old.title
      or new.content is distinct from old.content
      or new.pdf_path is distinct from old.pdf_path
      or new.pdf_filename is distinct from old.pdf_filename
      or (
        new.pdf_path is not null
        and old.pdf_path is not distinct from new.pdf_path
        and old.pdf_bytes is not null
        and new.pdf_bytes is not null
        and old.pdf_bytes is distinct from new.pdf_bytes
      );

    if terms_changed and old.status = 'approved' then
      new.status := 'pending';
      new.responded_by := null;
      reopened := true;
    end if;

    if auth.uid() is not null and auth.uid() = old.created_by and not reopened then
      if new.status is distinct from old.status
         or new.responded_by is distinct from old.responded_by then
        raise exception 'agreement author cannot decide their own proposal';
      end if;
    end if;
  end if;

  if new.pdf_path is null then
    new.pdf_bytes := null;
  else
    select case
      when coalesce(o.metadata->>'size', o.metadata->>'contentLength') ~ '^[0-9]+$'
        then coalesce(o.metadata->>'size', o.metadata->>'contentLength')::bigint
      else null
    end
    into measured
    from storage.objects o
    where o.bucket_id = 'agreements'
      and o.name = new.pdf_path
    limit 1;

    if measured is not null then
      new.pdf_bytes := measured;
    elsif tg_op = 'UPDATE'
      and new.pdf_path is not distinct from old.pdf_path
      and new.pdf_bytes is null then
      new.pdf_bytes := old.pdf_bytes;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.agreements_guard_update() from public;
revoke all on function public.agreements_guard_update() from anon, authenticated;

drop trigger if exists agreements_guard_update on public.agreements;
create trigger agreements_guard_update
  before insert or update on public.agreements
  for each row
  execute function public.agreements_guard_update();

create table if not exists public.agreement_history (
  id uuid default gen_random_uuid() primary key,
  agreement_id uuid,
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default now(),
  action text not null check (action in (
    'created',
    'edited',
    'pdf_added',
    'pdf_replaced',
    'pdf_removed',
    'approved',
    'denied',
    'deleted'
  )),
  details jsonb not null default '{}'::jsonb
);

comment on table public.agreement_history is
  'Append-only log of agreement changes. No foreign key to agreements, so deleting an agreement keeps the log. The title is stored in details.';

alter table public.agreement_history enable row level security;

drop policy if exists "Household can read agreement history" on public.agreement_history;
create policy "Household can read agreement history" on public.agreement_history
  for select
  to authenticated
  using ((select auth.uid()) is not null);

revoke all on table public.agreement_history from public;
revoke all on table public.agreement_history from anon, authenticated;
grant select on table public.agreement_history to authenticated;

create index if not exists agreement_history_agreement_id_changed_at_idx
  on public.agreement_history (agreement_id, changed_at desc);

create or replace function public.record_agreement_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  stamp timestamptz := statement_timestamp();
  text_changed boolean := false;
  pdf_action text := null;
  status_action text := null;
begin
  if tg_op = 'INSERT' then
    insert into public.agreement_history (agreement_id, changed_by, changed_at, action, details)
    values (
      new.id,
      coalesce(actor, new.created_by),
      coalesce(new.created_at, stamp),
      'created',
      jsonb_strip_nulls(jsonb_build_object(
        'title', new.title,
        'content', new.content,
        'status', new.status,
        'pdf_filename', new.pdf_filename,
        'pdf_bytes', new.pdf_bytes
      ))
    );
    return new;
  end if;

  if tg_op = 'DELETE' then
    insert into public.agreement_history (agreement_id, changed_by, changed_at, action, details)
    values (
      old.id,
      coalesce(actor, old.created_by),
      stamp,
      'deleted',
      jsonb_strip_nulls(jsonb_build_object(
        'title', old.title,
        'content', old.content,
        'status', old.status,
        'pdf_filename', old.pdf_filename,
        'pdf_bytes', old.pdf_bytes
      ))
    );
    return old;
  end if;

  text_changed := old.title is distinct from new.title
    or old.content is distinct from new.content;

  if old.pdf_path is null and new.pdf_path is not null then
    pdf_action := 'pdf_added';
  elsif old.pdf_path is not null and new.pdf_path is null then
    pdf_action := 'pdf_removed';
  elsif old.pdf_path is distinct from new.pdf_path
     or old.pdf_filename is distinct from new.pdf_filename then
    pdf_action := 'pdf_replaced';
  elsif old.pdf_path is not null
     and old.pdf_bytes is not null
     and new.pdf_bytes is not null
     and old.pdf_bytes is distinct from new.pdf_bytes then
    pdf_action := 'pdf_replaced';
  end if;

  if old.status is distinct from new.status and new.status in ('approved', 'denied') then
    status_action := new.status;
  end if;

  if not text_changed and pdf_action is null and status_action is null then
    return new;
  end if;

  if text_changed then
    insert into public.agreement_history (agreement_id, changed_by, changed_at, action, details)
    values (
      new.id,
      coalesce(actor, new.created_by),
      stamp,
      'edited',
      jsonb_build_object(
        'title', new.title,
        'before', jsonb_build_object(
          'title', old.title,
          'content', old.content,
          'status', old.status
        ),
        'after', jsonb_build_object(
          'title', new.title,
          'content', new.content,
          'status', new.status
        )
      )
    );
  end if;

  if pdf_action is not null then
    insert into public.agreement_history (agreement_id, changed_by, changed_at, action, details)
    values (
      new.id,
      coalesce(actor, new.created_by),
      stamp,
      pdf_action,
      jsonb_strip_nulls(jsonb_build_object(
        'title', new.title,
        'before', jsonb_strip_nulls(jsonb_build_object(
          'pdf_filename', old.pdf_filename,
          'pdf_bytes', old.pdf_bytes,
          'status', old.status
        )),
        'after', jsonb_strip_nulls(jsonb_build_object(
          'pdf_filename', new.pdf_filename,
          'pdf_bytes', new.pdf_bytes,
          'status', new.status
        ))
      ))
    );
  end if;

  if status_action is not null then
    insert into public.agreement_history (agreement_id, changed_by, changed_at, action, details)
    values (
      new.id,
      coalesce(actor, new.created_by),
      stamp,
      status_action,
      jsonb_build_object(
        'title', new.title,
        'before', jsonb_build_object('status', old.status),
        'after', jsonb_build_object('status', new.status)
      )
    );
  end if;

  return new;
end;
$$;

revoke all on function public.record_agreement_history() from public;
revoke all on function public.record_agreement_history() from anon, authenticated;

drop trigger if exists agreement_history_write on public.agreements;
create trigger agreement_history_write
  after insert or update or delete on public.agreements
  for each row
  execute function public.record_agreement_history();

insert into public.agreement_history (agreement_id, changed_by, changed_at, action, details)
select
  a.id,
  a.created_by,
  coalesce(a.created_at, now()),
  'created',
  jsonb_strip_nulls(jsonb_build_object(
    'title', a.title,
    'content', a.content,
    'status', a.status,
    'pdf_filename', a.pdf_filename,
    'pdf_bytes', a.pdf_bytes
  ))
from public.agreements a
where not exists (
  select 1
  from public.agreement_history h
  where h.agreement_id = a.id
    and h.action = 'created'
);
