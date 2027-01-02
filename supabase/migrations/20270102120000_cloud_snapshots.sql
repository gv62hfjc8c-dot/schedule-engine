-- PR103 — Cloud snapshots per authenticated GitHub account.
-- The GitHub ID comes exclusively from the Cloudflare Worker's signed session.
-- This table is NOT accessible to the browser. The service key is secret.
-- Apply only after reviewing existing Supabase migrations and backup.
create table if not exists public.schedule_engine_cloud_snapshots (
  github_user_id bigint primary key check (github_user_id > 0),
  revision bigint not null check (revision >= 1),
  snapshot jsonb not null
    check (jsonb_typeof(snapshot) = 'object')
    check (pg_column_size(snapshot) < 8000000),
  updated_at timestamptz not null default now()
);

-- Accessible schema != public data. All anon/authenticated access is denied.
alter table public.schedule_engine_cloud_snapshots enable row level security;
revoke all privileges on public.schedule_engine_cloud_snapshots
  from public, anon, authenticated;
grant select, insert, update on public.schedule_engine_cloud_snapshots
  to service_role;
-- Intentionally NO RLS policies for anon / authenticated.
-- A security-reviewed server route must enforce ownership, max payload size,
-- and compare-and-swap revision before using service_role permissions.

comment on table public.schedule_engine_cloud_snapshots is
  'Schedule Engine private multi-device snapshots: server-only; no browser role may read or modify';
