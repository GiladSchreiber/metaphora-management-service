-- Owner (בעלים) becomes a position instead of a separate checkbox.
-- Run once in the Supabase SQL editor. Safe to run again.
alter table public.workers drop constraint if exists workers_roles_check;
alter table public.workers add constraint workers_roles_check
  check (roles <@ array['employee', 'duty', 'scheduler', 'admin', 'owner']::text[]);

-- Whoever was already marked as an owner keeps it, as a position.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'workers' and column_name = 'is_owner') then
    update public.workers set roles = array_append(roles, 'owner')
      where is_owner and not ('owner' = any(roles));
    alter table public.workers drop column is_owner;
  end if;
end $$;
