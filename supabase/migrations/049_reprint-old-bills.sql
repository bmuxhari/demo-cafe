-- 049: the print key's helper (the KOT exe) can print a bill again from Payments > Bills, even an old one.
--
-- With 048 the print key reads only the orders of the last day. A bill printed again from Payments > Bills can be older,
-- so the helper can now also read an order (and its items) that is on a bill waiting to print (bill_prints, asked for
-- in the last day and not printed yet). Nothing else changes: once that bill is printed, the order is out of reach again.
--
--   is_bill_to_print(order id)   true for the print helper while that order is on a bill waiting to print
--
-- Run it in the Supabase SQL Editor, after 048_print-helper-key.sql. Safe to run again; it ends with "ready".
-- Without it, the Print button still works for bills of the last day.

begin;

create or replace function public.is_bill_to_print(p_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_print_helper() and exists (
    select 1 from public.bill_prints b
    where p_order_id = any (b.order_ids) and b.printed_at is null and b.requested_at > now() - interval '1 day');
$$;
revoke all on function public.is_bill_to_print(uuid) from public;
grant execute on function public.is_bill_to_print(uuid) to anon;

drop policy if exists "print helper reads orders" on public.orders;
create policy "print helper reads orders" on public.orders for select to anon
  using ((select public.is_print_helper()) and (placed_at > now() - interval '1 day' or public.is_bill_to_print(id)));

drop policy if exists "print helper reads order items" on public.order_items;
create policy "print helper reads order items" on public.order_items for select to anon
  using ((select public.is_print_helper()) and exists (select 1 from public.orders o where o.id = order_id
    and (o.placed_at > now() - interval '1 day' or public.is_bill_to_print(o.id))));

commit;

notify pgrst, 'reload schema';

select case when to_regprocedure('public.is_bill_to_print(uuid)') is not null
            then 'ready' else 'not finished: run this file again' end as reprint_old_bills;
