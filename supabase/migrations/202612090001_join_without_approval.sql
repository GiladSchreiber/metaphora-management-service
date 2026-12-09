-- As in the Baroque site: a new worker joins the team right away as an employee.
-- Admins can still change their positions and wage, or remove them, on the team page.
alter table public.workers alter column status set default 'active';

-- Workers who were waiting for approval are let in.
update public.workers set status = 'active' where status = 'pending';
