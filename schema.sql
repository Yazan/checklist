-- Checklist app schema. Paste into Supabase → SQL Editor → Run.

-- Items: either repeating on a weekday, or a one-off on a date. parent_id makes it a sub-item.
create table if not exists public.items (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null check (kind in ('repeat', 'oneoff')),
  weekday smallint check (weekday between 0 and 6),   -- repeat: 0 = Sunday … 6 = Saturday
  start_on date,                                       -- repeat: first date it applies
  end_on date,                                         -- repeat: removed from this date on
  date date,                                           -- oneoff: the day it belongs to
  done_on date,                                        -- oneoff: when it was ticked
  parent_id uuid,
  text text not null default '',
  position double precision not null default 0,
  deleted boolean not null default false,
  updated_at timestamptz not null,                     -- set by the device (last write wins)
  server_updated_at timestamptz not null default clock_timestamp()  -- set by the server (sync cursor)
);

-- Ticks for repeating items, one row per item per date.
create table if not exists public.checks (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  item_id uuid not null,
  date date not null,
  done boolean not null,
  updated_at timestamptz not null,
  server_updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, item_id, date)
);

create index if not exists items_sync on public.items (user_id, server_updated_at);
create index if not exists checks_sync on public.checks (user_id, server_updated_at);

create or replace function public.touch_server_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.server_updated_at := clock_timestamp();
  return new;
end $$;

drop trigger if exists items_touch on public.items;
create trigger items_touch before insert or update on public.items
  for each row execute function public.touch_server_updated_at();
drop trigger if exists checks_touch on public.checks;
create trigger checks_touch before insert or update on public.checks
  for each row execute function public.touch_server_updated_at();

-- API access: only signed-in users, never anonymous visitors. Explicit so this works whether or not
-- the project grants API access to new tables automatically.
revoke all on public.items, public.checks from anon;
grant select, insert, update on public.items, public.checks to authenticated;

-- Row-level security: each signed-in user can only see and change their own rows.
alter table public.items enable row level security;
alter table public.checks enable row level security;

drop policy if exists "own items" on public.items;
create policy "own items" on public.items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own checks" on public.checks;
create policy "own checks" on public.checks for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
