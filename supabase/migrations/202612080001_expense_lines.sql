-- Product lines read from a receipt or invoice: [{ description, quantity, unit, unitPrice, lineTotal }].
alter table public.expenses add column if not exists lines jsonb not null default '[]'::jsonb;
