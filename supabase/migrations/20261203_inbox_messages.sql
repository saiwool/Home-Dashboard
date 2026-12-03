-- Notes between the two household accounts.
-- Safe to re-run in the Supabase SQL Editor (Dashboard → SQL → New query).
-- Run this file, not the full supabase/schema.sql, on a database that already has data.
--
-- If inbox_messages already exists, it is left in place and its rows are not
-- changed or deleted. The four policies are dropped and created again.
-- authenticated can select, insert, update, and delete, still subject to those
-- policies. The table is added to supabase_realtime when that publication exists.

create table if not exists public.inbox_messages (
  id uuid default gen_random_uuid() primary key,
  from_user_id uuid references auth.users(id) on delete cascade not null,
  to_user_id uuid references auth.users(id) on delete cascade not null,
  subject text not null,
  body text not null,
  emoji text default '💌',
  created_at timestamptz default now(),
  expires_at timestamptz,
  archived_at timestamptz
);

alter table public.inbox_messages enable row level security;

drop policy if exists "Users can view their own messages" on public.inbox_messages;
create policy "Users can view their own messages" on public.inbox_messages
  for select
  to authenticated
  using ((select auth.uid()) = from_user_id or (select auth.uid()) = to_user_id);

drop policy if exists "Users can send messages" on public.inbox_messages;
create policy "Users can send messages" on public.inbox_messages
  for insert
  to authenticated
  with check ((select auth.uid()) = from_user_id);

drop policy if exists "Recipients can archive messages" on public.inbox_messages;
create policy "Recipients can archive messages" on public.inbox_messages
  for update
  to authenticated
  using ((select auth.uid()) = to_user_id)
  with check ((select auth.uid()) = to_user_id);

drop policy if exists "Senders can delete their messages" on public.inbox_messages;
create policy "Senders can delete their messages" on public.inbox_messages
  for delete
  to authenticated
  using ((select auth.uid()) = from_user_id);

grant select, insert, update, delete on table public.inbox_messages to authenticated;

create index if not exists inbox_messages_from_user_id_idx
  on public.inbox_messages (from_user_id);

create index if not exists inbox_messages_to_user_id_idx
  on public.inbox_messages (to_user_id);

-- Realtime so a note shows up for the other person without a refresh.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'inbox_messages'
     ) then
    alter publication supabase_realtime add table public.inbox_messages;
  end if;
end $$;
