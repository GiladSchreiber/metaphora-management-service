-- A trainee (התלמדות) can join for part of a shift: the time they start.
-- Null = with the shift, as before.
alter table public.schedule_assignments
  add column if not exists internship_start text check (internship_start ~ '^\d{2}:\d{2}$');
