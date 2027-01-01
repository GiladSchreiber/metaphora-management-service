-- New workers start at 40 ₪ an hour instead of minimum wage.
-- Run once in the Supabase SQL editor. Safe to run again.
alter table public.workers alter column hourly_wage set default 40;

-- Workers still waiting for approval get the new default too.
update public.workers set hourly_wage = 40 where status = 'pending' and hourly_wage = 35.40;
