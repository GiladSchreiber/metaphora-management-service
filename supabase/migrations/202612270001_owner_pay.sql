-- An owner (e.g. Ariel) is paid only by the global entries an admin adds, never for hours.
-- Their share of the tips goes to the business.
-- Run once in the Supabase SQL editor. Safe to run again.
alter table public.workers
  add column if not exists is_owner boolean not null default false;

-- Admins set it, like the wage.
grant update (is_owner) on public.workers to authenticated;
