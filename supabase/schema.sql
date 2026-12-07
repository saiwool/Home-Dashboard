-- Run this in your Supabase SQL editor to set up the database schema.

-- Profiles (extends auth.users)
create table if not exists public.profiles (
  id uuid references auth.users(id) on delete cascade primary key,
  display_name text,
  first_name text,
  last_name text,
  avatar_url text,
  created_at timestamptz default now()
);

alter table public.profiles enable row level security;

create policy "Users can view all profiles" on public.profiles
  for select using (auth.uid() is not null);

create policy "Users can insert their own profile" on public.profiles
  for insert with check (auth.uid() = id);

create policy "Users can update their own profile" on public.profiles
  for update using (auth.uid() = id)
  with check (auth.uid() = id);

-- Backfill profiles for users created before trigger was set up (run once if needed):
-- insert into public.profiles (id, display_name)
-- select id, split_part(email, '@', 1) from auth.users
-- where id not in (select id from public.profiles)
-- on conflict (id) do nothing;

-- Per-user preferences. Readable and writable only by that user, so one
-- person's theme and landing tab cannot change the other's.
create table if not exists public.user_preferences (
  id uuid primary key references auth.users(id) on delete cascade,
  theme text not null default 'system' check (theme in ('light', 'dark', 'system')),
  default_tab text not null default 'overview' check (default_tab in (
    'overview', 'calendar', 'meals', 'shopping', 'date-nights', 'budget',
    'cleaning', 'maintenance', 'projects', 'agreements', 'documents',
    'home-contacts', 'inbox', 'profile'
  )),
  updated_at timestamptz not null default now()
);

alter table public.user_preferences enable row level security;

create policy "Users can view their own preferences" on public.user_preferences
  for select using (auth.uid() = id);

create policy "Users can insert their own preferences" on public.user_preferences
  for insert with check (auth.uid() = id);

create policy "Users can update their own preferences" on public.user_preferences
  for update using (auth.uid() = id)
  with check (auth.uid() = id);

grant select, insert, update on table public.user_preferences to authenticated;

-- Auto-create profile and preferences on sign up
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, split_part(new.email, '@', 1))
  on conflict (id) do nothing;
  insert into public.user_preferences (id)
  values (new.id)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Calendar Events
-- google_calendar_id + google_event_id is unique so a shared calendar synced by
-- both people is stored once. origin = dashboard stays in Home if Google is
-- disconnected. origin = google is removed when nobody still syncs that calendar.
create table if not exists public.calendar_events (
  id uuid default gen_random_uuid() primary key,
  created_by uuid references auth.users(id) on delete cascade not null,
  title text not null,
  description text,
  start_date date not null,
  end_date date,
  all_day boolean default true,
  start_time timestamptz,
  end_time timestamptz,
  google_calendar_id text,
  google_event_id text,
  calendar_name text,
  calendar_color text,
  google_owner_id uuid references auth.users(id) on delete set null,
  origin text not null default 'dashboard' check (origin in ('dashboard', 'google')),
  created_at timestamptz default now()
);

alter table public.calendar_events enable row level security;

create policy "Authenticated users can view all events" on public.calendar_events
  for select using (auth.uid() is not null);

create policy "Users can insert their own events" on public.calendar_events
  for insert with check (auth.uid() = created_by);

create policy "Users can delete their own events" on public.calendar_events
  for delete using (auth.uid() = created_by and google_event_id is null);

create policy "Users can update their own events" on public.calendar_events
  for update using (auth.uid() = created_by and google_event_id is null)
  with check (auth.uid() = created_by and google_event_id is null);

create unique index if not exists calendar_events_google_identity_key
  on public.calendar_events (google_calendar_id, google_event_id);

comment on column public.calendar_events.google_event_id is
  'Google event id. Together with google_calendar_id this is unique, so a shared calendar selected by both people is stored once.';

revoke all on table public.calendar_events from anon, authenticated;

grant select on table public.calendar_events to authenticated;

grant insert (
  id,
  created_by,
  title,
  description,
  start_date,
  end_date,
  all_day,
  start_time,
  end_time,
  created_at
) on table public.calendar_events to authenticated;

grant update (
  title,
  description,
  start_date,
  end_date,
  all_day,
  start_time,
  end_time
) on table public.calendar_events to authenticated;

grant delete on table public.calendar_events to authenticated;

-- One Google account per household user. Tokens are encrypted by the app.
-- Authenticated users can read their own status columns and disconnect.
-- They cannot read token columns. Server routes use the service role.
create table if not exists public.google_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  google_email text,
  refresh_token text not null,
  access_token text,
  access_token_expires_at timestamptz,
  scope text,
  token_status text not null default 'active' check (token_status in ('active', 'needs_reconnect')),
  last_synced_at timestamptz,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.google_connections enable row level security;

revoke all on table public.google_connections from public, anon, authenticated;

grant select (
  user_id,
  google_email,
  scope,
  token_status,
  last_synced_at,
  connected_at,
  updated_at
) on table public.google_connections to authenticated;

grant delete on table public.google_connections to authenticated;

create policy "Users can view their own Google connection" on public.google_connections
  for select using (auth.uid() = user_id);

create policy "Users can delete their own Google connection" on public.google_connections
  for delete using (auth.uid() = user_id);

comment on table public.google_connections is
  'One Google account per household user. Refresh and access tokens are encrypted with GOOGLE_CLIENT_SECRET. Authenticated users can read their own status and disconnect. Server routes use the service role to store tokens.';

-- Calendars discovered for one user. selected is the household sync toggle.
create table if not exists public.google_calendars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  google_calendar_id text not null,
  summary text not null default '',
  description text,
  background_color text,
  foreground_color text,
  access_role text,
  primary_calendar boolean not null default false,
  selected boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint google_calendars_user_fk foreign key (user_id) references auth.users(id) on delete cascade,
  constraint google_calendars_connection_fk foreign key (user_id) references public.google_connections(user_id) on delete cascade,
  constraint google_calendars_user_calendar_key unique (user_id, google_calendar_id)
);

create index if not exists google_calendars_user_selected_idx
  on public.google_calendars (user_id, selected);

alter table public.google_calendars enable row level security;

revoke all on table public.google_calendars from public, anon, authenticated;

grant select on table public.google_calendars to authenticated;

grant update (selected, updated_at) on table public.google_calendars to authenticated;

create policy "Users can view their own Google calendars" on public.google_calendars
  for select using (auth.uid() = user_id);

create policy "Users can update their own Google calendars" on public.google_calendars
  for update using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

comment on table public.google_calendars is
  'Calendars discovered for one user. selected is the household sync toggle. Server routes write the list; the signed-in user can change selected on their own rows.';

-- Budget Items
create table if not exists public.budget_items (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  name text not null,
  amount numeric(10, 2) not null,
  category text not null default 'General',
  type text not null check (type in ('income', 'expense')),
  item_date date not null default current_date,
  created_at timestamptz default now()
);

alter table public.budget_items enable row level security;

create policy "Authenticated users can view all budget items" on public.budget_items
  for select using (auth.uid() is not null);

create policy "Users can insert their own budget items" on public.budget_items
  for insert with check (auth.uid() = user_id);

create policy "Users can delete their own budget items" on public.budget_items
  for delete using (auth.uid() = user_id);

-- Agreements
-- content is the short description. pdf_path is an optional object in the
-- private agreements storage bucket (the full terms). Both PDF columns are
-- null together when no file is attached. Existing rows keep their text.
create table if not exists public.agreements (
  id uuid default gen_random_uuid() primary key,
  created_by uuid references auth.users(id) on delete cascade not null,
  title text not null,
  content text not null,
  pdf_path text,
  pdf_filename text,
  pdf_bytes bigint,
  status text not null default 'pending' check (status in ('pending', 'approved', 'denied')),
  responded_by uuid references auth.users(id),
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  constraint agreements_pdf_pair_check check (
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
  ),
  constraint agreements_pdf_bytes_check check (
    pdf_bytes is null
    or (pdf_path is not null and pdf_bytes > 0 and pdf_bytes <= 20971520)
  )
);

alter table public.agreements enable row level security;

create policy "Authenticated users can view all agreements" on public.agreements
  for select using (auth.uid() is not null);

create policy "Users can create agreements" on public.agreements
  for insert with check (auth.uid() = created_by);

create policy "Users can update agreements they did not create" on public.agreements
  for update
  to authenticated
  using ((select auth.uid()) <> created_by)
  with check ((select auth.uid()) <> created_by);

create policy "Authors can edit their agreement terms" on public.agreements
  for update
  to authenticated
  using ((select auth.uid()) = created_by)
  with check ((select auth.uid()) = created_by);

create policy "Users can delete their own agreements" on public.agreements
  for delete using (auth.uid() = created_by);

-- The author may edit terms. They cannot approve or deny their own agreement.
-- Editing an approved agreement sends it back to pending.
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

create trigger agreements_guard_update
  before insert or update on public.agreements
  for each row
  execute function public.agreements_guard_update();

-- Append-only change log. No foreign key, so deleting an agreement keeps the
-- row and the title stored in details. Select only for signed-in users.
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

alter table public.agreement_history enable row level security;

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

create trigger agreement_history_write
  after insert or update or delete on public.agreements
  for each row
  execute function public.record_agreement_history();

-- Cleaning Tasks
create table if not exists public.cleaning_tasks (
  id uuid default gen_random_uuid() primary key,
  created_by uuid references auth.users(id) on delete cascade not null,
  assigned_to uuid references auth.users(id),
  name text not null,
  frequency text not null default 'weekly' check (frequency in ('daily', 'weekly', 'biweekly', 'monthly')),
  last_done date,
  next_due date,
  created_at timestamptz default now()
);

alter table public.cleaning_tasks enable row level security;

create policy "Authenticated users can view all cleaning tasks" on public.cleaning_tasks
  for select using (auth.uid() is not null);

create policy "Users can insert cleaning tasks" on public.cleaning_tasks
  for insert with check (auth.uid() = created_by);

create policy "Authenticated users can update cleaning tasks" on public.cleaning_tasks
  for update using (auth.uid() is not null);

create policy "Users can delete their own cleaning tasks" on public.cleaning_tasks
  for delete using (auth.uid() = created_by);

-- Inbox Messages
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

create policy "Users can view their own messages" on public.inbox_messages
  for select
  to authenticated
  using ((select auth.uid()) = from_user_id or (select auth.uid()) = to_user_id);

create policy "Users can send messages" on public.inbox_messages
  for insert
  to authenticated
  with check ((select auth.uid()) = from_user_id);

create policy "Recipients can archive messages" on public.inbox_messages
  for update
  to authenticated
  using ((select auth.uid()) = to_user_id)
  with check ((select auth.uid()) = to_user_id);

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

-- Safe if the profiles table already existed without these columns.
alter table public.profiles add column if not exists first_name text;
alter table public.profiles add column if not exists last_name text;
alter table public.profiles add column if not exists avatar_url text;

-- Shopping list
-- Shared by every signed-in household member. Either person can check off,
-- edit, and clear items, including ones the other person added.
-- category is the grocery aisle. store stays the shop (Grocery, Costco, and so on).
-- url is an optional product link. The app shows the item name, not the raw address.
create table if not exists public.shopping_items (
  id uuid default gen_random_uuid() primary key,
  created_by uuid references auth.users(id) on delete cascade not null,
  name text not null,
  quantity text,
  store text,
  category text not null default 'Other',
  url text,
  checked boolean not null default false,
  checked_at timestamptz,
  created_at timestamptz default now(),
  constraint shopping_items_category_check check (category in (
    'Produce',
    'Bakery & Bread',
    'Meat & Seafood',
    'Dairy & Eggs',
    'Frozen',
    'Pantry',
    'Snacks',
    'Beverages',
    'Baby',
    'Personal Care & Health',
    'Household & Cleaning',
    'Pet',
    'Other'
  )),
  constraint shopping_items_url_check check (
    url is null
    or (
      char_length(url) between 1 and 2048
      and url = btrim(url)
      and url !~ '[[:cntrl:]]'
      and url !~ '://[^/[:space:]]*@'
      and url ~* '^https?://[^[:space:]]+$'
    )
  )
);

alter table public.shopping_items enable row level security;

create policy "Authenticated users can view shopping items" on public.shopping_items
  for select using (auth.uid() is not null);

create policy "Users can insert shopping items" on public.shopping_items
  for insert with check (auth.uid() = created_by);

create policy "Authenticated users can update shopping items" on public.shopping_items
  for update using (auth.uid() is not null);

create policy "Authenticated users can delete shopping items" on public.shopping_items
  for delete using (auth.uid() is not null);

create index if not exists shopping_items_checked_created_idx
  on public.shopping_items (checked, created_at);

-- Realtime so both people see adds, checks, and clears immediately.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'shopping_items'
     ) then
    alter publication supabase_realtime add table public.shopping_items;
  end if;
end $$;

-- Meals
-- One row per day and slot. Ingredients are sent to the shopping list from the app.
create table if not exists public.meals (
  id uuid default gen_random_uuid() primary key,
  created_by uuid references auth.users(id) on delete cascade not null,
  meal_date date not null,
  slot text not null default 'dinner' check (slot in ('breakfast', 'lunch', 'dinner')),
  title text not null,
  notes text,
  ingredients jsonb not null default '[]'::jsonb,
  created_at timestamptz default now(),
  constraint meals_one_per_slot unique (meal_date, slot)
);

alter table public.meals enable row level security;

create policy "Authenticated users can view meals" on public.meals
  for select using (auth.uid() is not null);

create policy "Users can insert meals" on public.meals
  for insert with check (auth.uid() = created_by);

create policy "Authenticated users can update meals" on public.meals
  for update using (auth.uid() is not null);

create policy "Authenticated users can delete meals" on public.meals
  for delete using (auth.uid() is not null);

create index if not exists meals_meal_date_idx on public.meals (meal_date);

-- Maintenance
-- Home and life upkeep, separate from cleaning. Next due is stored so the
-- list can be sorted without recomputing a frequency on every read.
create table if not exists public.maintenance_tasks (
  id uuid default gen_random_uuid() primary key,
  created_by uuid references auth.users(id) on delete cascade not null,
  assigned_to uuid references auth.users(id),
  name text not null,
  frequency text not null default 'monthly' check (frequency in ('weekly', 'monthly', 'quarterly', 'semiannual', 'yearly', 'custom')),
  custom_days integer,
  last_done date,
  next_due date,
  notes text,
  created_at timestamptz default now(),
  constraint maintenance_tasks_custom_days_check check (
    frequency <> 'custom' or (custom_days is not null and custom_days > 0)
  )
);

alter table public.maintenance_tasks enable row level security;

create policy "Authenticated users can view maintenance tasks" on public.maintenance_tasks
  for select using (auth.uid() is not null);

create policy "Users can insert maintenance tasks" on public.maintenance_tasks
  for insert with check (auth.uid() = created_by);

create policy "Authenticated users can update maintenance tasks" on public.maintenance_tasks
  for update using (auth.uid() is not null);

create policy "Authenticated users can delete maintenance tasks" on public.maintenance_tasks
  for delete using (auth.uid() is not null);

create index if not exists maintenance_tasks_next_due_idx on public.maintenance_tasks (next_due);

-- House projects
-- A backlog, not a today list. Status moves from idea to done over time.
create table if not exists public.house_projects (
  id uuid default gen_random_uuid() primary key,
  created_by uuid references auth.users(id) on delete cascade not null,
  title text not null,
  status text not null default 'idea' check (status in ('idea', 'planned', 'in_progress', 'done')),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high')),
  target_date date,
  notes text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

alter table public.house_projects enable row level security;

create policy "Authenticated users can view house projects" on public.house_projects
  for select using (auth.uid() is not null);

create policy "Users can insert house projects" on public.house_projects
  for insert with check (auth.uid() = created_by);

create policy "Authenticated users can update house projects" on public.house_projects
  for update using (auth.uid() is not null);

create policy "Authenticated users can delete house projects" on public.house_projects
  for delete using (auth.uid() is not null);

create index if not exists house_projects_status_idx on public.house_projects (status, priority);

-- Date nights
-- Ideas stay pickable until someone marks one done on a date.
create table if not exists public.date_nights (
  id uuid default gen_random_uuid() primary key,
  created_by uuid references auth.users(id) on delete cascade not null,
  title text not null,
  category text,
  cost_level text check (cost_level is null or cost_level in ('free', '$', '$$', '$$$')),
  notes text,
  done_on date,
  created_at timestamptz default now()
);

alter table public.date_nights enable row level security;

create policy "Authenticated users can view date nights" on public.date_nights
  for select using (auth.uid() is not null);

create policy "Users can insert date nights" on public.date_nights
  for insert with check (auth.uid() = created_by);

create policy "Authenticated users can update date nights" on public.date_nights
  for update using (auth.uid() is not null);

create policy "Authenticated users can delete date nights" on public.date_nights
  for delete using (auth.uid() is not null);

create index if not exists date_nights_done_on_idx on public.date_nights (done_on);

-- Private PDFs for agreement terms. Signed URLs are the only way to read them.
-- Either signed-in person can read, upload, replace, and delete. The bucket
-- rejects anything that is not a PDF or is larger than 20 MB.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('agreements', 'agreements', false, 20971520, array['application/pdf'])
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Household can read agreement pdfs" on storage.objects
  for select
  to authenticated
  using (bucket_id = 'agreements' and (select auth.uid()) is not null);

create policy "Household can upload agreement pdfs" on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'agreements'
    and (select auth.uid()) is not null
    and lower(storage.extension(name)) = 'pdf'
  );

create policy "Household can replace agreement pdfs" on storage.objects
  for update
  to authenticated
  using (bucket_id = 'agreements' and (select auth.uid()) is not null)
  with check (
    bucket_id = 'agreements'
    and (select auth.uid()) is not null
    and lower(storage.extension(name)) = 'pdf'
  );

create policy "Household can delete agreement pdfs" on storage.objects
  for delete
  to authenticated
  using (bucket_id = 'agreements' and (select auth.uid()) is not null);
