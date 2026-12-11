-- Remove the tasks section (משימות): its tables, functions and trigger.
-- Partners and categories stay; expenses still use them.
drop trigger if exists tasks_check_parent on public.tasks;
drop function if exists public.check_task_parent();
drop function if exists public.set_task_subtask_done(text, text, boolean);
drop table if exists public.task_updates;
drop table if exists public.task_owners;
drop table if exists public.tasks;
