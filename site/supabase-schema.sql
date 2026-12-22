-- Run this SQL in Supabase if you choose Supabase instead of Upstash Redis / Vercel KV.
-- RLS is enabled with no public policies; only the server-side service role key accesses these tables.

create table if not exists public.quipu_reviews (
  id uuid primary key,
  name text not null,
  role text not null default '',
  rating smallint not null check (rating between 1 and 5),
  message text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create index if not exists quipu_reviews_status_created_idx
  on public.quipu_reviews (status, created_at desc);

create table if not exists public.quipu_suggestions (
  id uuid primary key,
  name text not null default 'Anonymous',
  category text not null default 'Feature' check (category in ('Feature', 'Bug', 'UI / Feel', 'Other')),
  message text not null,
  status text not null default 'new' check (status in ('new', 'noted', 'done')),
  created_at timestamptz not null default now()
);

create index if not exists quipu_suggestions_created_idx
  on public.quipu_suggestions (created_at desc);

alter table public.quipu_reviews enable row level security;
alter table public.quipu_suggestions enable row level security;
