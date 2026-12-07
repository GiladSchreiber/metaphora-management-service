-- Ariel can pay expenses too, and shows in the totals by payer.
update public.partners set is_payer = true where id = 'p-ariel';
