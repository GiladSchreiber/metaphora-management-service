-- Workers, hours, pay, income and work arrangement, with sign-in by email.
--
-- Run once in the Supabase SQL editor. Safe to run again.
--
-- After this runs, the site requires sign-in. Cash flow, tasks, contacts and
-- receipts are visible to admins only. Make yourself an admin right after you
-- sign up (see the README).

-- ---------------------------------------------------------------------------
-- Workers
-- ---------------------------------------------------------------------------

create table if not exists public.workers (
  id            uuid primary key default gen_random_uuid(),
  auth_user_id  uuid unique references auth.users(id) on delete set null,
  email         text not null unique check (email = lower(email)),
  name          text not null check (btrim(name) <> ''),
  roles         text[] not null default array['employee']::text[]
                check (roles <@ array['employee', 'duty', 'scheduler', 'admin']::text[]),
  status        text not null default 'pending' check (status in ('pending', 'active', 'inactive')),
  hourly_wage   numeric(10,2) not null default 35.40 check (hourly_wage >= 0),
  wage_from     date,
  prev_wage     numeric(10,2) check (prev_wage >= 0),
  id_number     text not null default '',
  phone         text not null default '',
  bank_number   text not null default '',
  bank_branch   text not null default '',
  bank_account  text not null default '',
  created_at    timestamptz not null default now()
);

-- Helpers for the access rules. SECURITY DEFINER so they can read workers
-- without being blocked by the workers table's own rules.
create or replace function public.current_worker_id()
returns uuid
language sql stable security definer set search_path = public
as $$
  select id from public.workers where auth_user_id = auth.uid() and status = 'active'
$$;

create or replace function public.worker_has_role(wanted text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.workers
    where auth_user_id = auth.uid() and status = 'active' and wanted = any(roles)
  )
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$ select public.worker_has_role('admin') $$;

create or replace function public.is_active_worker()
returns boolean
language sql stable security definer set search_path = public
as $$ select public.current_worker_id() is not null $$;

create or replace function public.can_schedule()
returns boolean
language sql stable security definer set search_path = public
as $$ select public.worker_has_role('admin') or public.worker_has_role('scheduler') $$;

create or replace function public.is_active_worker_id(worker uuid)
returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.workers where id = worker and status = 'active') $$;

revoke execute on function public.current_worker_id() from public, anon;
revoke execute on function public.worker_has_role(text) from public, anon;
revoke execute on function public.is_admin() from public, anon;
revoke execute on function public.is_active_worker() from public, anon;
revoke execute on function public.can_schedule() from public, anon;
revoke execute on function public.is_active_worker_id(uuid) from public, anon;
grant execute on function public.current_worker_id() to authenticated;
grant execute on function public.worker_has_role(text) to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_active_worker() to authenticated;
grant execute on function public.can_schedule() to authenticated;
grant execute on function public.is_active_worker_id(uuid) to authenticated;

-- A signed-in user creates their own worker record. It waits for an admin.
-- The email always comes from the sign-in, never from the browser.
create or replace function public.register_worker(
  p_name text,
  p_id_number text,
  p_phone text,
  p_bank_number text,
  p_bank_branch text,
  p_bank_account text
)
returns public.workers
language plpgsql security definer set search_path = public
as $$
declare
  signed_in_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  result public.workers;
begin
  if auth.uid() is null or signed_in_email = '' then
    raise exception 'יש להתחבר קודם';
  end if;
  if btrim(coalesce(p_name, '')) = '' then
    raise exception 'יש להזין שם';
  end if;
  if exists (select 1 from public.workers where auth_user_id = auth.uid()) then
    raise exception 'כבר נרשמת';
  end if;

  -- Reconnect a worker whose sign-in account was deleted and created again.
  update public.workers
    set auth_user_id = auth.uid()
    where email = signed_in_email and auth_user_id is null
    returning * into result;
  if found then
    return result;
  end if;

  insert into public.workers (auth_user_id, email, name, id_number, phone, bank_number, bank_branch, bank_account)
  values (
    auth.uid(), signed_in_email, btrim(p_name),
    btrim(coalesce(p_id_number, '')), btrim(coalesce(p_phone, '')),
    btrim(coalesce(p_bank_number, '')), btrim(coalesce(p_bank_branch, '')), btrim(coalesce(p_bank_account, ''))
  )
  returning * into result;
  return result;
end;
$$;

revoke execute on function public.register_worker(text, text, text, text, text, text) from public, anon;
grant execute on function public.register_worker(text, text, text, text, text, text) to authenticated;

alter table public.workers enable row level security;
revoke all on public.workers from anon, authenticated;
grant select on public.workers to authenticated;
-- Admins change details, positions, wages and status. Never the email or sign-in link.
grant update (name, roles, status, hourly_wage, wage_from, prev_wage, id_number, phone, bank_number, bank_branch, bank_account)
  on public.workers to authenticated;

drop policy if exists "workers read own or admin" on public.workers;
create policy "workers read own or admin" on public.workers
  for select to authenticated
  using (auth_user_id = auth.uid() or public.is_admin());

drop policy if exists "admins update workers" on public.workers;
create policy "admins update workers" on public.workers
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Names and positions for the team, without ID numbers, bank details or wages.
create or replace view public.worker_directory as
  select id, name, roles, status
  from public.workers
  where status <> 'pending' and public.is_active_worker();

revoke all on public.worker_directory from anon, authenticated;
grant select on public.worker_directory to authenticated;

-- ---------------------------------------------------------------------------
-- Hours and register reports
-- ---------------------------------------------------------------------------

create table if not exists public.shifts (
  id            uuid primary key default gen_random_uuid(),
  employee_id   uuid not null references public.workers(id),
  date          date not null,
  type          text not null check (type in (
                  'morning', 'afternoon', 'evening', 'support', 'manager', 'overlap',
                  'general', 'global', 'taxi', 'cashier', 'nesia')),
  start_time    text not null check (start_time ~ '^\d{2}:\d{2}$'),
  end_time      text not null check (end_time ~ '^\d{2}:\d{2}$'),
  note          text,
  revenue       numeric(12,2),
  cash          numeric(12,2),
  credit        numeric(12,2),
  tips          numeric(12,2),
  amount        numeric(12,2),
  submitted_by  uuid references public.workers(id),
  submitted_at  timestamptz not null default now(),
  updated_at    timestamptz
);

create index if not exists shifts_date_idx on public.shifts (date);
create index if not exists shifts_employee_idx on public.shifts (employee_id);

-- Report times and the reporter are set by the database.
-- Only admins can move a report to another worker.
create or replace function public.stamp_shift()
returns trigger
language plpgsql security invoker set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.submitted_by := public.current_worker_id();
    new.submitted_at := now();
    new.updated_at := null;
  else
    new.submitted_by := old.submitted_by;
    new.submitted_at := old.submitted_at;
    new.updated_at := now();
    if not public.is_admin() then
      new.employee_id := old.employee_id;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists shifts_stamp on public.shifts;
create trigger shifts_stamp
  before insert or update on public.shifts
  for each row execute function public.stamp_shift();

-- Workers can fix a report until the end of the day after they sent it.
create or replace function public.within_edit_window(sent timestamptz)
returns boolean
language sql stable set search_path = public
as $$
  select (sent at time zone 'Asia/Jerusalem')::date >= (now() at time zone 'Asia/Jerusalem')::date - 1
$$;

grant execute on function public.within_edit_window(timestamptz) to authenticated;

alter table public.shifts enable row level security;
revoke all on public.shifts from anon, authenticated;
grant select, insert, update, delete on public.shifts to authenticated;

-- Everyone on the team reads all reports, because tips are shared by overlapping shifts.
drop policy if exists "team reads shifts" on public.shifts;
create policy "team reads shifts" on public.shifts
  for select to authenticated
  using (public.is_active_worker());

drop policy if exists "workers report shifts" on public.shifts;
create policy "workers report shifts" on public.shifts
  for insert to authenticated
  with check (
    public.is_admin()
    or (
      public.is_active_worker()
      and type not in ('global', 'nesia')
      and (
        employee_id = public.current_worker_id()
        or (
          (public.worker_has_role('duty') or public.worker_has_role('scheduler'))
          and public.is_active_worker_id(employee_id)
        )
      )
    )
  );

drop policy if exists "workers edit recent shifts" on public.shifts;
create policy "workers edit recent shifts" on public.shifts
  for update to authenticated
  using (
    public.is_admin()
    or (employee_id = public.current_worker_id() and public.within_edit_window(submitted_at))
  )
  with check (
    public.is_admin()
    or (employee_id = public.current_worker_id() and type not in ('global', 'nesia'))
  );

drop policy if exists "admins delete shifts" on public.shifts;
create policy "admins delete shifts" on public.shifts
  for delete to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Shabbat and holiday hours
-- ---------------------------------------------------------------------------

create table if not exists public.shabbat_settings (
  month         text primary key check (month ~ '^\d{4}-\d{2}$'),
  friday_start  text not null check (friday_start ~ '^\d{2}:\d{2}$'),
  saturday_end  text not null check (saturday_end ~ '^\d{2}:\d{2}$')
);

create table if not exists public.holiday_settings (
  id          uuid primary key default gen_random_uuid(),
  start_date  date not null,
  start_time  text not null check (start_time ~ '^\d{2}:\d{2}$'),
  end_date    date not null,
  end_time    text not null check (end_time ~ '^\d{2}:\d{2}$'),
  rate        text not null check (rate in ('150', '200')),
  label       text
);

-- ---------------------------------------------------------------------------
-- Work arrangement
-- ---------------------------------------------------------------------------

create table if not exists public.shift_templates (
  id           text primary key,
  day_of_week  smallint not null check (day_of_week between 0 and 6),
  label        text not null,
  grp          text not null check (grp in ('main', 'kitchen', 'support', 'duty')),
  start_time   text not null check (start_time ~ '^\d{2}:\d{2}$'),
  end_time     text not null check (end_time ~ '^\d{2}:\d{2}$'),
  sort_order   int not null default 0,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);

-- Slots hidden or added for a single week.
create table if not exists public.week_slot_overrides (
  id           uuid primary key default gen_random_uuid(),
  week_start   date not null,
  slot_id      text,
  is_removed   boolean not null default false,
  day_of_week  smallint check (day_of_week between 0 and 6),
  label        text,
  grp          text check (grp in ('main', 'kitchen', 'support', 'duty')),
  start_time   text,
  end_time     text,
  sort_order   int,
  created_at   timestamptz not null default now()
);

create index if not exists week_slot_overrides_week_idx on public.week_slot_overrides (week_start);

create table if not exists public.schedule_weeks (
  week_start    date primary key,
  title         text not null default '',
  is_published  boolean not null default false,
  published_at  timestamptz
);

create table if not exists public.availability_submissions (
  id                 uuid primary key default gen_random_uuid(),
  week_start         date not null,
  employee_id        uuid not null references public.workers(id) on delete cascade,
  is_vacation        boolean not null default false,
  notes              text not null default '',
  selected_slot_ids  text[] not null default '{}'::text[],
  blocked_days       smallint[] not null default '{}'::smallint[]
                     check (blocked_days <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]),
  submitted_at       timestamptz not null default now(),
  unique (week_start, employee_id)
);

create table if not exists public.schedule_assignments (
  week_start       date not null,
  slot_id          text not null,
  employee_id      uuid references public.workers(id) on delete set null,
  internship_note  text,
  primary key (week_start, slot_id)
);

-- Starting weekly slots. Edit them in the app under סידור ← הגדרת משמרות.
insert into public.shift_templates (id, day_of_week, label, grp, start_time, end_time, sort_order)
select format('t-%s-%s', day_key, slot_order), day_number, slot_label, slot_group, slot_start, slot_end, slot_order
from (values (0, 'sun'), (1, 'mon'), (2, 'tue'), (3, 'wed'), (4, 'thu'), (5, 'fri'), (6, 'sat')) as days(day_number, day_key)
cross join (values
  (1, 'בוקר', 'main', '08:00', '16:00'),
  (2, 'מטבח בוקר', 'kitchen', '11:00', '16:00')
) as slots(slot_order, slot_label, slot_group, slot_start, slot_end)
where not exists (select 1 from public.shift_templates)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Access rules for settings and the arrangement
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  -- Everyone on the team reads; admins write.
  foreach t in array array['shabbat_settings', 'holiday_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "team reads %s" on public.%I', t, t);
    execute format('create policy "team reads %s" on public.%I for select to authenticated using (public.is_active_worker())', t, t);
    execute format('drop policy if exists "admins write %s" on public.%I', t, t);
    execute format('create policy "admins write %s" on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t, t);
  end loop;

  -- Everyone on the team reads; admins and arrangement managers write.
  foreach t in array array['shift_templates', 'week_slot_overrides', 'schedule_weeks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "team reads %s" on public.%I', t, t);
    execute format('create policy "team reads %s" on public.%I for select to authenticated using (public.is_active_worker())', t, t);
    execute format('drop policy if exists "schedulers write %s" on public.%I', t, t);
    execute format('create policy "schedulers write %s" on public.%I for all to authenticated using (public.can_schedule()) with check (public.can_schedule())', t, t);
  end loop;
end;
$$;

-- Workers see the arrangement only after it is published.
alter table public.schedule_assignments enable row level security;
revoke all on public.schedule_assignments from anon, authenticated;
grant select, insert, update, delete on public.schedule_assignments to authenticated;

drop policy if exists "team reads published assignments" on public.schedule_assignments;
create policy "team reads published assignments" on public.schedule_assignments
  for select to authenticated
  using (
    public.can_schedule()
    or (
      public.is_active_worker()
      and exists (
        select 1 from public.schedule_weeks week
        where week.week_start = schedule_assignments.week_start and week.is_published
      )
    )
  );

drop policy if exists "schedulers write assignments" on public.schedule_assignments;
create policy "schedulers write assignments" on public.schedule_assignments
  for all to authenticated
  using (public.can_schedule())
  with check (public.can_schedule());

-- Each worker sends and sees their own availability. Schedulers see all of it.
alter table public.availability_submissions enable row level security;
revoke all on public.availability_submissions from anon, authenticated;
grant select, insert, update, delete on public.availability_submissions to authenticated;

drop policy if exists "workers manage own availability" on public.availability_submissions;
create policy "workers manage own availability" on public.availability_submissions
  for all to authenticated
  using (public.can_schedule() or employee_id = public.current_worker_id())
  with check (public.can_schedule() or employee_id = public.current_worker_id());

-- ---------------------------------------------------------------------------
-- Existing data: admins only
-- ---------------------------------------------------------------------------
-- Until now these tables were open to anyone with the anon key (CWE-306).

do $$
declare
  t text;
begin
  foreach t in array array['partners', 'categories', 'expenses', 'tasks', 'task_owners', 'task_updates', 'contacts', 'app_meta'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "admins manage %s" on public.%I', t, t);
    execute format('create policy "admins manage %s" on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t, t);
  end loop;
end;
$$;

revoke execute on function public.set_task_subtask_done(text, text, boolean) from public, anon;
grant execute on function public.set_task_subtask_done(text, text, boolean) to authenticated;

-- Receipts and task photos: only admins list, upload, replace or delete.
-- The bucket stays public, so a saved file link still opens without signing in,
-- but nobody else can list the files to find them.
drop policy if exists "metaphora attachments read" on storage.objects;
drop policy if exists "metaphora attachments insert" on storage.objects;
drop policy if exists "metaphora attachments update" on storage.objects;
drop policy if exists "metaphora attachments delete" on storage.objects;

create policy "metaphora attachments read"
  on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and public.is_admin());

create policy "metaphora attachments insert"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and public.is_admin());

create policy "metaphora attachments update"
  on storage.objects for update to authenticated
  using (bucket_id = 'attachments' and public.is_admin());

create policy "metaphora attachments delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and public.is_admin());
