-- Run this once in your Supabase project's SQL editor (Project > SQL Editor > New query).
-- This creates one table holding the whole club's shared data as a single JSON blob,
-- which keeps the app's logic close to how it worked inside Claude's artifact storage.

create table if not exists club_state (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Row Level Security: since there's no login system, we allow anyone with your
-- anon key (which is meant to be public-safe) to read and write this table.
-- This is fine for a small private book club link, but be aware: anyone who has
-- your published URL can read and modify this data. Don't put anything sensitive in it.
alter table club_state enable row level security;

create policy "Public read access"
  on club_state for select
  using (true);

create policy "Public write access"
  on club_state for insert
  with check (true);

create policy "Public update access"
  on club_state for update
  using (true);

-- Seed the single row the app expects. Safe to run once; ignored if it already exists.
insert into club_state (id, data)
values ('main', '{}'::jsonb)
on conflict (id) do nothing;

-- Enable realtime so all members see updates live without needing to refresh.
alter publication supabase_realtime add table club_state;
