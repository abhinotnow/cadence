create table if not exists public.cadence_snapshots (
  user_id uuid primary key references auth.users (id) on delete cascade,
  payload jsonb not null default '{"areas":[],"habits":[],"logs":[],"tasks":[],"areaNotes":[],"tombstones":[]}'::jsonb,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now()
);

alter table public.cadence_snapshots enable row level security;

revoke all on table public.cadence_snapshots from anon, authenticated;
grant select, insert, update on table public.cadence_snapshots to authenticated;

create policy "Users can read their own Cadence snapshot"
  on public.cadence_snapshots for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can create their own Cadence snapshot"
  on public.cadence_snapshots for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their own Cadence snapshot"
  on public.cadence_snapshots for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
