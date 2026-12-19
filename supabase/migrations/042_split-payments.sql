-- Kaapi: paying a bill by more than one method (admin > Tables > a table > Paid > Split), and paying a whole table at once.
--   e.g. a ₹300 bill: ₹200 by UPI and ₹100 in cash.
--
--   orders.payment_split   how much each method paid, e.g. {"UPI": 200, "Cash": 100}; empty when one method paid it all.
--                          payment_method stays one of UPI, Cash or Card (the method that paid the most), so refunds and
--                          every older screen keep working.
--   pay_orders(ids, payments)   marks one order, or every unpaid order of a table, paid in one safe step. For a whole
--                          table the money is shared out over its orders, oldest first, so each order's split adds up to
--                          its own total. When the last order of the table is paid, the table is freed (free_paid_table, 013).
--
-- Run in Supabase > SQL Editor, after 041_reward-not-now.sql. Safe to run again. (Already run on the live database on 17 Dec 2026.) The admin keeps working before it is run:
-- only Split and "pay the whole table" need it.

begin;

alter table public.orders add column if not exists payment_split jsonb
  check (payment_split is null or jsonb_typeof(payment_split) = 'object');

create or replace function public.pay_orders(p_order_ids uuid[], p_payments jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_methods   text[] := array['UPI', 'Card', 'Cash'];   -- the order money is taken in when a table's bill is shared out
  v_method    text;
  v_left      jsonb := '{}'::jsonb;                     -- what each method still has to give out
  v_amount    integer;
  v_paying    integer := 0;
  v_due       integer := 0;
  v_order     record;
  v_need      integer;
  v_take      integer;
  v_split     jsonb;
  v_most      text;
  v_table     integer;
  v_cleared   timestamptz;
  v_count     integer := 0;
begin
  if (select private.current_staff_role()) is null then
    raise exception 'not_allowed';
  end if;
  if p_order_ids is null or cardinality(p_order_ids) = 0 then
    raise exception 'order_not_found';
  end if;

  -- the payments: only UPI, Card and Cash, whole rupees, none below zero
  if p_payments is null or jsonb_typeof(p_payments) <> 'object' or p_payments = '{}'::jsonb then
    raise exception 'bad_payment';
  end if;
  for v_method in select jsonb_object_keys(p_payments) loop
    if not v_method = any (v_methods) or jsonb_typeof(p_payments -> v_method) <> 'number' then
      raise exception 'bad_payment';
    end if;
    v_amount := (p_payments ->> v_method)::numeric;
    if v_amount < 0 or v_amount <> (p_payments ->> v_method)::numeric then
      raise exception 'bad_payment';
    end if;
    v_left := v_left || jsonb_build_object(v_method, v_amount);
    v_paying := v_paying + v_amount;
  end loop;

  -- the orders: all there, all from one table, none cancelled or paid already (locked, so two tills can't pay them twice)
  for v_order in
    select id, table_number, status, paid_at, total from public.orders
    where id = any (p_order_ids) and placed_at is not null
    order by placed_at, id
    for update
  loop
    if v_order.status = 'cancelled' then raise exception 'already_cancelled'; end if;
    if v_order.paid_at is not null then raise exception 'already_paid'; end if;
    if v_table is not null and v_table <> v_order.table_number then raise exception 'different_tables'; end if;
    v_table := v_order.table_number;
    v_due := v_due + v_order.total;
    v_count := v_count + 1;
  end loop;
  if v_count <> cardinality(p_order_ids) then raise exception 'order_not_found'; end if;
  if v_paying <> v_due then
    raise exception 'amounts_dont_match' using detail = json_build_object('due', v_due, 'paying', v_paying)::text;
  end if;

  select cleared_at into v_cleared from public.table_clearings where table_number = v_table;

  -- share the money out, oldest order first; each order's own split adds up to its total
  for v_order in
    select id, total from public.orders where id = any (p_order_ids) order by placed_at, id
  loop
    v_need := v_order.total;
    v_split := '{}'::jsonb;
    foreach v_method in array v_methods loop
      v_amount := coalesce((v_left ->> v_method)::integer, 0);
      continue when v_amount = 0 or v_need = 0;
      v_take := least(v_amount, v_need);
      v_split := v_split || jsonb_build_object(v_method, v_take);
      v_left := v_left || jsonb_build_object(v_method, v_amount - v_take);
      v_need := v_need - v_take;
    end loop;
    -- the method that paid the most of this order (a ₹0 order: the first method given)
    select key into v_most from jsonb_each_text(v_split) order by value::integer desc, array_position(v_methods, key) limit 1;
    if v_most is null then
      select m into v_most from unnest(v_methods) as m where p_payments ? m limit 1;
    end if;
    update public.orders set
      paid_at = now(),
      payment_method = v_most,
      payment_split = case when (select count(*) from jsonb_object_keys(v_split)) > 1 then v_split end
    where id = v_order.id;
  end loop;

  return jsonb_build_object(
    'paid', v_count,
    'table_freed', (select cleared_at from public.table_clearings where table_number = v_table) is distinct from v_cleared
  );
end;
$$;
revoke all on function public.pay_orders(uuid[], jsonb) from public, anon;
grant execute on function public.pay_orders(uuid[], jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
