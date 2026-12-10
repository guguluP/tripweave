-- Last good Puri forecast. The question is never stored.
-- Paste after schema.sql. Safe to re-run. The app still answers from memory if this table is missing.

create table if not exists public.puri_bulletin (
  id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.puri_bulletin enable row level security;
drop policy if exists "block_client_puri_bulletin" on public.puri_bulletin;
create policy "block_client_puri_bulletin"
  on public.puri_bulletin for all to anon, authenticated
  using (false) with check (false);
revoke all on public.puri_bulletin from public, anon, authenticated;
grant all on public.puri_bulletin to service_role;
