-- Optional product link on each shopping item.
-- Safe to re-run in the Supabase SQL Editor (Dashboard → SQL → New query).
-- Run this file, not the full supabase/schema.sql, on a database that already has data.
--
-- Existing shopping rows stay as they are. url is null on those rows.
-- A second run does not change names, aisles, checks, or a link you already saved.
-- Only http and https addresses are allowed. An empty link is stored as null.

alter table public.shopping_items
  add column if not exists url text;

comment on column public.shopping_items.url is
  'Optional product link. Null when the item has no link. http and https only.';

alter table public.shopping_items
  drop constraint if exists shopping_items_url_check;

alter table public.shopping_items
  add constraint shopping_items_url_check
  check (
    url is null
    or (
      char_length(url) between 1 and 2048
      and url = btrim(url)
      and url !~ '[[:cntrl:]]'
      and url !~ '://[^/[:space:]]*@'
      and url ~* '^https?://[^[:space:]]+$'
    )
  );
