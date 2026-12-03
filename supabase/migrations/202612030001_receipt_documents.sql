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
