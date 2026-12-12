-- Register closing (סגירת קופה): tip split into cash and credit, and the number of transactions.
-- tips stays the total (cash + credit), so pay and tip sharing are unchanged.
alter table public.shifts add column if not exists tips_cash numeric(12,2);
alter table public.shifts add column if not exists tips_credit numeric(12,2);
alter table public.shifts add column if not exists transactions integer check (transactions >= 0);
