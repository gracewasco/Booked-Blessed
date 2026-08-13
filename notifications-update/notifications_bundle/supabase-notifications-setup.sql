-- Run this in Supabase's SQL Editor (same place you ran the first setup script).
-- This adds a table to store each member's push notification subscription,
-- a Bible reading plan field on the existing club data, and locks the new
-- table down so it's only readable/writable by the server (never the browser).

create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  member text not null,
  endpoint text not null unique,
  subscription jsonb not null,
  created_at timestamptz not null default now()
);

-- Unlike club_state, this table is NOT publicly readable/writable — it holds
-- subscription endpoints, which should only be touched by the server-side API
-- routes (using the service role key), never directly from the browser.
alter table push_subscriptions enable row level security;
-- (No policies are added, which means: no public access at all by default.
-- Only requests using the service role key — i.e. your Vercel API routes —
-- can read or write this table.)
