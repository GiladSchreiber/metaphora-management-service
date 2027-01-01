-- Metaphora management — run this once in the Supabase SQL editor.
--
-- Sign-in is by email (Supabase Auth). The workforce section at the end turns
-- on row level security: cash flow, tasks, contacts and receipts are for
-- admins only, and workers see only what they need. See the README for the
-- one-time steps after the first sign-in.

create table if not exists public.partners (
  id          text primary key,
  name        text not null unique,
  sort_order  int not null default 0
);

create table if not exists public.categories (
  id          text primary key,
  name        text not null unique,
  sort_order  int not null default 0
);

create table if not exists public.expenses (
  id           text primary key,
  date         date not null,
  topic        text not null,
  payer_id     text not null references public.partners(id),
  category_id  text not null references public.categories(id),
  amount       numeric(12,2) not null,
  description  text not null default '',
  receipt_url  text,
  created_at   timestamptz not null default now()
);

create table if not exists public.tasks (
  id           text primary key,
  topic        text not null,
  description  text not null default '',
  category_id  text not null references public.categories(id),
  urgency      text not null default 'medium' check (urgency in ('low', 'medium', 'high')),
  status       text not null default 'open' check (status in ('open', 'done')),
  done_at      timestamptz,
  photo_url    text,
  created_at   timestamptz not null default now()
);

create table if not exists public.task_owners (
  task_id     text not null references public.tasks(id) on delete cascade,
  partner_id  text not null references public.partners(id),
  primary key (task_id, partner_id)
);

create table if not exists public.task_updates (
  id          text primary key,
  task_id     text not null references public.tasks(id) on delete cascade,
  body        text not null,
  partner_id  text references public.partners(id),
  created_at  timestamptz not null default now()
);

create table if not exists public.contacts (
  id          text primary key,
  name        text not null,
  phone       text not null default '',
  role        text not null default '',
  email       text not null default '',
  notes       text not null default '',
  created_at  timestamptz not null default now()
);

create table if not exists public.app_meta (
  key    text primary key,
  value  text not null
);

alter table public.partners      disable row level security;
alter table public.categories    disable row level security;
alter table public.expenses      disable row level security;
alter table public.tasks         disable row level security;
alter table public.task_owners   disable row level security;
alter table public.task_updates  disable row level security;
alter table public.contacts      disable row level security;
alter table public.app_meta      disable row level security;

grant select, insert, update, delete on public.partners to anon, authenticated;
grant select, insert, update, delete on public.categories to anon, authenticated;
grant select, insert, update, delete on public.expenses to anon, authenticated;
grant select, insert, update, delete on public.tasks to anon, authenticated;
grant select, insert, update, delete on public.task_owners to anon, authenticated;
grant select, insert, update, delete on public.task_updates to anon, authenticated;
grant select, insert, update, delete on public.contacts to anon, authenticated;
grant select, insert, update, delete on public.app_meta to anon, authenticated;

-- Receipts and task photos. The bucket is public so saved links open directly;
-- the workforce section below allows only admins to upload or delete.
insert into storage.buckets (id, name, public)
values ('attachments', 'attachments', true)
on conflict (id) do update set public = excluded.public;

drop policy if exists "metaphora attachments read" on storage.objects;
drop policy if exists "metaphora attachments insert" on storage.objects;
drop policy if exists "metaphora attachments update" on storage.objects;
drop policy if exists "metaphora attachments delete" on storage.objects;

create policy "metaphora attachments read"
  on storage.objects for select
  using (bucket_id = 'attachments');

create policy "metaphora attachments insert"
  on storage.objects for insert
  with check (bucket_id = 'attachments');

create policy "metaphora attachments update"
  on storage.objects for update
  using (bucket_id = 'attachments');

create policy "metaphora attachments delete"
  on storage.objects for delete
  using (bucket_id = 'attachments');

-- Apply to existing databases before deploying the subtask UI.
alter table public.tasks
  add column if not exists subtasks jsonb not null default '[]'::jsonb
  check (jsonb_typeof(subtasks) = 'array');

-- Update one checkbox atomically so different subtask clicks do not overwrite each other.
create or replace function public.set_task_subtask_done(task_id text, subtask_id text, is_done boolean)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  update public.tasks
  set subtasks = (
    select jsonb_agg(
      case when item->>'id' = subtask_id
        then jsonb_set(item, '{done}', to_jsonb(is_done))
        else item end order by position
    )
    from jsonb_array_elements(subtasks) with ordinality as entries(item, position)
  )
  where id = task_id and subtasks @> jsonb_build_array(jsonb_build_object('id', subtask_id));
  if not found then
    raise exception 'תת המשימה לא נמצאה';
  end if;
end;
$$;

grant execute on function public.set_task_subtask_done(text, text, boolean) to anon, authenticated;

-- Remember the selected task detail style, including an empty checklist or update feed.
alter table public.tasks
  add column if not exists details_mode text
  check (details_mode in ('checklist', 'updates'));

-- Preserve existing content. Tasks that used both keep their checklist as the
-- primary section; their older updates remain accessible in a collapsed section.
update public.tasks as task
set details_mode = case
  when jsonb_array_length(task.subtasks) > 0 then 'checklist'
  when exists (select 1 from public.task_updates where task_id = task.id) then 'updates'
  else null
end
where details_mode is null;

-- Link full tasks without turning them into plain checklist entries.
alter table public.tasks
  add column if not exists parent_task_id text references public.tasks(id) on delete set null
  check (parent_task_id is distinct from id);

create index if not exists tasks_parent_task_id_idx on public.tasks(parent_task_id);

-- Serialize hierarchy changes so simultaneous attachments cannot create a cycle.
-- Ordinary checkbox updates do not take this lock.
create or replace function public.check_task_parent()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.parent_task_id is null then
    return new;
  end if;

  perform pg_advisory_xact_lock(188621751, 1);

  if exists (
    with recursive ancestors as (
      select id, parent_task_id from public.tasks where id = new.parent_task_id
      union
      select task.id, task.parent_task_id
      from public.tasks task
      join ancestors on task.id = ancestors.parent_task_id
    )
    select 1 from ancestors where id = new.id
  ) or new.parent_task_id = new.id then
    raise exception 'אי אפשר לשייך משימה לעצמה או לאחת מתתי המשימות שלה';
  end if;

  return new;
end;
$$;

drop trigger if exists tasks_check_parent on public.tasks;
create trigger tasks_check_parent
  before insert or update of parent_task_id on public.tasks
  for each row execute function public.check_task_parent();

-- Optional supplier details. Existing contacts retain their information.
-- Passwords stay in the external password manager; only its item URL is stored here.
alter table public.contacts
  add column if not exists supplier_categories text[] not null default '{}'::text[]
    check (supplier_categories <@ array['food', 'alcohol', 'coffee_tea', 'professionals']::text[]),
  add column if not exists delivery_days int[] not null default '{}'::int[]
    check (delivery_days <@ array[0, 1, 2, 3, 4, 5, 6]::int[]),
  add column if not exists ordering_methods text[] not null default '{}'::text[]
    check (ordering_methods <@ array['app', 'website', 'whatsapp']::text[]),
  add column if not exists app_url text not null default '',
  add column if not exists website_url text not null default '',
  add column if not exists whatsapp_number text not null default '',
  add column if not exists customer_number text not null default '',
  add column if not exists account_username text not null default '',
  add column if not exists password_manager_url text not null default '';

-- Receipts and invoices on expenses: auto-read details, several files per
-- expense, company payments, and a mark for what was sent to the accountant.
-- Existing expenses keep their data. Their single receipt becomes the first file.

-- Who can be chosen as the payer. Ariel is a partner for tasks but does not pay.
alter table public.partners
  add column if not exists is_payer boolean not null default true;
update public.partners set is_payer = false where id = 'p-ariel';

-- An empty payer means the company paid (מטאפורה, from the business account).
alter table public.expenses alter column payer_id drop not null;

alter table public.expenses
  add column if not exists doc_type text
    check (doc_type in ('tax_invoice', 'credit_note', 'receipt', 'other', 'unread')),
  add column if not exists supplier_name text not null default '',
  add column if not exists supplier_tax_id text,
  add column if not exists doc_number text,
  add column if not exists amount_before_vat numeric(12,2),
  add column if not exists vat_amount numeric(12,2),
  add column if not exists receipt_urls text[] not null default '{}'::text[],
  add column if not exists sent_at timestamptz,
  add column if not exists extraction jsonb;

update public.expenses
  set receipt_urls = array[receipt_url]
  where receipt_url is not null and cardinality(receipt_urls) = 0;

create index if not exists expenses_supplier_idx on public.expenses (supplier_name);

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
  hourly_wage   numeric(10,2) not null default 40 check (hourly_wage >= 0),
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
  -- When the trainee starts, if later than the shift. Null = with the shift.
  internship_start text check (internship_start ~ '^\d{2}:\d{2}$'),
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

-- Workers sign in with their email only. Admins also need a password.
--
-- Every worker account gets the same kind of fixed password, built from the email
-- ('metaphora-worker:' + email), so the browser can sign in with the email alone.
-- When an admin sets a real password for someone, has_password becomes true and the
-- email alone stops working for them. Admin access needs a real password.

alter table public.workers add column if not exists has_password boolean not null default false;

-- Accounts that are admins now were created with a real password.
update public.workers set has_password = true where 'admin' = any(roles);

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.workers
    where auth_user_id = auth.uid() and status = 'active' and 'admin' = any(roles) and has_password
  )
$$;

create or replace function public.can_schedule()
returns boolean
language sql stable security definer set search_path = public
as $$ select public.is_admin() or public.worker_has_role('scheduler') $$;

-- An admin sets a worker's password, or clears it (null) so they sign in with the email only.
create or replace function public.set_worker_password(p_worker_id uuid, p_password text)
returns void
language plpgsql security definer set search_path = public, extensions
as $$
declare
  target public.workers;
begin
  if not public.is_admin() then
    raise exception 'רק מנהל יכול לשנות סיסמה';
  end if;
  select * into target from public.workers where id = p_worker_id;
  if target.id is null or target.auth_user_id is null then
    raise exception 'העובד לא נמצא';
  end if;
  if p_password is not null and length(p_password) < 6 then
    raise exception 'הסיסמה צריכה להיות לפחות 6 תווים';
  end if;

  update auth.users
  set encrypted_password = crypt(coalesce(p_password, 'metaphora-worker:' || lower(target.email)), gen_salt('bf')),
      updated_at = now()
  where id = target.auth_user_id;

  update public.workers set has_password = (p_password is not null) where id = p_worker_id;
end;
$$;

revoke execute on function public.set_worker_password(uuid, text) from public, anon;
grant execute on function public.set_worker_password(uuid, text) to authenticated;

-- Ariel can pay expenses too, and shows in the totals by payer.
update public.partners set is_payer = true where id = 'p-ariel';

-- Product lines read from a receipt or invoice: [{ description, quantity, unit, unitPrice, lineTotal }].
alter table public.expenses add column if not exists lines jsonb not null default '[]'::jsonb;

-- As in the Baroque site: a new worker joins the team right away as an employee.
-- Admins can still change their positions and wage, or remove them, on the team page.
alter table public.workers alter column status set default 'active';

-- Workers who were waiting for approval are let in.
update public.workers set status = 'active' where status = 'pending';

-- Remove the tasks section (משימות): its tables, functions and trigger.
-- Partners and categories stay; expenses still use them.
drop trigger if exists tasks_check_parent on public.tasks;
drop function if exists public.check_task_parent();
drop function if exists public.set_task_subtask_done(text, text, boolean);
drop table if exists public.task_updates;
drop table if exists public.task_owners;
drop table if exists public.tasks;

-- Register closing (סגירת קופה): tip split into cash and credit, and the number of transactions.
-- tips stays the total (cash + credit), so pay and tip sharing are unchanged.
alter table public.shifts add column if not exists tips_cash numeric(12,2);
alter table public.shifts add column if not exists tips_credit numeric(12,2);
alter table public.shifts add column if not exists transactions integer check (transactions >= 0);

-- Team members scan documents (delivery notes, invoices, receipts), as in the Baroque site.
-- A scan is saved straight into the cash flow through submit_team_document, marked with who
-- scanned it. Team members still cannot read the cash flow.
-- Run once in the Supabase SQL editor. Safe to run again.

-- Delivery notes (תעודת משלוח). They do not count in the totals, since the invoice comes later.
alter table public.expenses drop constraint if exists expenses_doc_type_check;
alter table public.expenses add constraint expenses_doc_type_check
  check (doc_type in ('tax_invoice', 'credit_note', 'receipt', 'delivery_note', 'other', 'unread'));

-- Who scanned the document. Empty for expenses entered by an admin.
alter table public.expenses
  add column if not exists uploaded_by_worker_id uuid references public.workers(id) on delete set null,
  add column if not exists uploaded_by_name text;

-- Save a scanned document. The company is the payer, and the category is the first one;
-- an admin can change both later.
create or replace function public.submit_team_document(
  p_doc_type text,
  p_date date,
  p_topic text,
  p_supplier_name text,
  p_supplier_tax_id text,
  p_doc_number text,
  p_amount numeric,
  p_amount_before_vat numeric,
  p_vat_amount numeric,
  p_lines jsonb,
  p_notes text,
  p_receipt_urls text[],
  p_extraction jsonb
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_worker public.workers%rowtype;
  v_category text;
  v_id text := 'exp-' || gen_random_uuid()::text;
  v_url text;
begin
  select * into v_worker from public.workers where id = public.current_worker_id();
  if v_worker.id is null then
    raise exception 'רק חברי צוות פעילים יכולים לשמור מסמכים';
  end if;
  if p_receipt_urls is null or cardinality(p_receipt_urls) = 0 then
    raise exception 'יש לצרף לפחות קובץ אחד';
  end if;
  foreach v_url in array p_receipt_urls loop
    if position('/storage/v1/object/public/attachments/team/' in v_url) = 0 then
      raise exception 'קובץ לא תקין';
    end if;
  end loop;
  if p_lines is not null and jsonb_typeof(p_lines) <> 'array' then
    raise exception 'רשימת פריטים לא תקינה';
  end if;

  select id into v_category from public.categories order by sort_order, name limit 1;
  if v_category is null then
    raise exception 'אין קטגוריות בתזרים';
  end if;

  insert into public.expenses (
    id, date, topic, payer_id, category_id, amount, description,
    doc_type, supplier_name, supplier_tax_id, doc_number, amount_before_vat, vat_amount,
    receipt_urls, receipt_url, lines, extraction, uploaded_by_worker_id, uploaded_by_name
  ) values (
    v_id,
    coalesce(p_date, current_date),
    coalesce(nullif(btrim(p_topic), ''), 'מסמך מהצוות'),
    null,
    v_category,
    greatest(coalesce(p_amount, 0), 0),
    coalesce(btrim(p_notes), ''),
    p_doc_type,
    coalesce(btrim(p_supplier_name), ''),
    nullif(regexp_replace(coalesce(p_supplier_tax_id, ''), '\D', '', 'g'), ''),
    nullif(btrim(p_doc_number), ''),
    p_amount_before_vat,
    p_vat_amount,
    p_receipt_urls,
    p_receipt_urls[1],
    coalesce(p_lines, '[]'::jsonb),
    p_extraction,
    v_worker.id,
    v_worker.name
  );
  return v_id;
end;
$$;

-- Saved documents with this document number (already normalized by the site: lower case,
-- digits and letters only, no leading zeros). The site compares the supplier.
create or replace function public.team_document_matches(p_doc_number text)
returns table (doc_type text, doc_number text, supplier_name text, supplier_tax_id text, date date)
language sql
stable
security definer
set search_path = public
as $$
  select e.doc_type, e.doc_number, e.supplier_name, e.supplier_tax_id, e.date
  from public.expenses e
  where public.is_active_worker()
    and coalesce(p_doc_number, '') <> ''
    and regexp_replace(regexp_replace(lower(coalesce(e.doc_number, '')), '[^0-9a-z֐-׿]', '', 'g'), '^0+(?=.)', '') = p_doc_number
  limit 20
$$;

revoke execute on function public.submit_team_document(text, date, text, text, text, text, numeric, numeric, numeric, jsonb, text, text[], jsonb) from public, anon;
grant execute on function public.submit_team_document(text, date, text, text, text, text, numeric, numeric, numeric, jsonb, text, text[], jsonb) to authenticated;
revoke execute on function public.team_document_matches(text) from public, anon;
grant execute on function public.team_document_matches(text) to authenticated;

-- Team members may add files under team/ in the attachments bucket. Only admins can
-- replace or delete them (the existing admin policies).
drop policy if exists "team uploads documents" on storage.objects;
create policy "team uploads documents"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = 'team' and public.is_active_worker());

-- 202612270001_owner_pay.sql
-- An owner (e.g. Ariel) is paid only by the global entries an admin adds, never for hours.
-- Their share of the tips goes to the business.
-- Run once in the Supabase SQL editor. Safe to run again.
alter table public.workers
  add column if not exists is_owner boolean not null default false;

-- Admins set it, like the wage.
grant update (is_owner) on public.workers to authenticated;

-- 202612270002_owner_role.sql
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

-- 202701010001_default_wage.sql
-- New workers start at 40 ₪ an hour instead of minimum wage.
-- Run once in the Supabase SQL editor. Safe to run again.
alter table public.workers alter column hourly_wage set default 40;

-- Workers still waiting for approval get the new default too.
update public.workers set hourly_wage = 40 where status = 'pending' and hourly_wage = 35.40;
