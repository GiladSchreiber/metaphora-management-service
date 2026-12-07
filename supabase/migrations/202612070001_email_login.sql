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
