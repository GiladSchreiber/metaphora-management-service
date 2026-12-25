-- Team members scan documents (delivery notes, invoices, receipts), as in the Baroque site.
-- A scan is saved straight into the cash flow, marked with who scanned it. Team members
-- still cannot read the cash flow: they save through submit_team_document, and the
-- duplicate check returns only type, number, supplier and date (no amounts).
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
