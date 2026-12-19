-- 051: one bill for a table's whole visit.
--
-- Before: every order got its own bill number, so a table that ordered twice had Bill 198 and Bill 199.
-- Now:    the first order at a free table starts a new bill; every later order at that table (from the customer's phone
--         or added by staff) joins the SAME bill number, however long apart. Once the table is cleared (Clear table, or
--         everyone has paid), the next order there starts a new bill. Each order still has its own KOT / BOT number.
--         Takeaway (table 0) is not changed: every takeaway order is its own bill.
--         A table's visit is the same as on admin > Tables: its orders of today (India time) since it was last cleared.
--
--   orders.running_bill_number   no longer unique: the orders of one table visit share it
--   give_bill_number()           gives a dine-in order the bill number of its table's visit, or the next number
--   set_bill_service_charge()    takes the service charge off (or puts it back) for the WHOLE bill: every unpaid order on it.
--                                An order that joins a bill without the service charge comes without it too.
--   edit_bill_payment()          Payments > Edit for a bill of several orders: the money is shared out over them, oldest
--                                first, as when it was paid (pay_orders, 042). Every change is kept in payment_edits (044).
--
-- Old bills keep their numbers. Bill numbers still never repeat: they go up once per table visit, not once per order.
-- Run it in the Supabase SQL Editor, after 050_water-category.sql. Safe to run again; it ends with "ready".

begin;

-- the orders of one table visit share a number now
drop index if exists public.orders_running_bill_number;
create index if not exists orders_running_bill_number_bill on public.orders (running_bill_number);

-- ---------------------------------------------------------------------------
-- The bill number, when an order is placed
-- ---------------------------------------------------------------------------
create or replace function private.give_bill_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_since   timestamptz;
  v_number  bigint;
  v_removed boolean;
  v_food    integer;
  v_gst     integer;
begin
  if new.placed_at is null or new.running_bill_number is not null then
    return new;
  end if;

  if coalesce(new.table_number, 0) <> 0 then
    -- two orders at the same table at the same moment wait for each other here, so they get the same bill
    perform pg_advisory_xact_lock(hashtext('kaapi-table-bill'), new.table_number);
    -- the table's visit: today (India time), since it was last cleared
    v_since := greatest(
      coalesce((select cleared_at from public.table_clearings where table_number = new.table_number), '-infinity'::timestamptz),
      (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'));
    select running_bill_number into v_number from public.orders
    where table_number = new.table_number and placed_at is not null and running_bill_number is not null
      and placed_at > v_since and id <> new.id
    order by placed_at desc
    limit 1;

    if v_number is not null then
      new.running_bill_number := v_number;
      -- the service charge was taken off this bill: the new order comes without it too (GST worked out again, as in 036)
      select exists (
        select 1 from public.orders
        where running_bill_number = v_number and table_number = new.table_number and status <> 'cancelled'
          and service_charge = 0 and cgst > 0 and subtotal - drink_off - dessert_off - discount >= 10
      ) into v_removed;
      if v_removed and coalesce(new.service_charge, 0) > 0 then
        v_food := new.subtotal - coalesce(new.drink_off, 0) - coalesce(new.dessert_off, 0) - coalesce(new.discount, 0);
        v_gst := round(v_food * 2.5 / 100);
        new.service_charge := 0;
        new.cgst := v_gst;
        new.sgst := v_gst;
        new.total := v_food + 2 * v_gst;
      end if;
      return new;
    end if;
  end if;

  -- a new bill: the next number (an order that fails to save gives it back, so there are no gaps)
  update private.bill_counter set last_number = last_number + 1 where id returning last_number into new.running_bill_number;
  return new;
end;
$$;
revoke all on function private.give_bill_number() from public, anon, authenticated;
drop trigger if exists orders_give_bill_number on public.orders;
create trigger orders_give_bill_number before insert or update of placed_at on public.orders
  for each row execute function private.give_bill_number();

-- ---------------------------------------------------------------------------
-- The service charge on a bill, on or off: every unpaid order on it. Returns the bill's new total.
-- The percents and the rounding are the ones in menu-data.js (CHARGES, chargesOn): change both together.
-- ---------------------------------------------------------------------------
create or replace function public.set_bill_service_charge(p_order_id uuid, p_is_on boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role    text := private.current_staff_role();
  v_order   public.orders%rowtype;
  v_row     public.orders%rowtype;
  v_food    integer;
  v_service integer;
  v_gst     integer;
  v_count   integer := 0;
begin
  if v_role is null or (v_role <> 'owner' and not exists (
    select 1 from public.role_permissions where role = v_role and permission = 'service-charge' and is_allowed
  )) then
    raise exception 'not_allowed' using hint = 'Only the owner, or a role the owner allows, can change the service charge.';
  end if;

  select * into v_order from public.orders where id = p_order_id and placed_at is not null;
  if not found then raise exception 'order_not_found'; end if;
  if v_order.status = 'cancelled' then raise exception 'already_cancelled'; end if;

  -- every unpaid order on this bill (locked, so a payment can't slip in between)
  for v_row in
    select * from public.orders
    where placed_at is not null and status <> 'cancelled' and paid_at is null
      and (id = p_order_id or (running_bill_number = v_order.running_bill_number and table_number = v_order.table_number))
    order by placed_at, id
    for update
  loop
    v_food := v_row.subtotal - v_row.drink_off - v_row.dessert_off - v_row.discount;
    -- a bill from before GST (033): it has no charges, and none are added to it now. From Rs 20 up, a newer bill always has GST.
    if v_row.cgst = 0 and v_food >= 20 then
      if v_row.id = p_order_id then raise exception 'no_charges_on_bill'; end if;
      continue;
    end if;
    v_service := case when p_is_on then round(v_food * 5 / 100.0) else 0 end;
    v_gst := round((v_food + v_service) * 2.5 / 100);
    update public.orders set
      service_charge = v_service, cgst = v_gst, sgst = v_gst, total = v_food + v_service + 2 * v_gst
    where id = v_row.id;
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then raise exception 'already_paid'; end if;

  return (select coalesce(sum(total), 0) from public.orders
          where placed_at is not null and status <> 'cancelled'
            and (id = p_order_id or (running_bill_number = v_order.running_bill_number and table_number = v_order.table_number)));
end;
$$;
revoke all on function public.set_bill_service_charge(uuid, boolean) from public, anon;
grant execute on function public.set_bill_service_charge(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Payments > Edit for a bill of several orders: the owner or a manager changes how it was paid, with the reason.
-- The new amounts must add up to the bill. They are shared out over its orders oldest first (as pay_orders does), and
-- each order whose payment changes gets the change and a row in payment_edits.
-- ---------------------------------------------------------------------------
create or replace function public.edit_bill_payment(p_order_ids uuid[], p_payments jsonb, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_methods    text[] := array['UPI', 'Card', 'Cash'];
  v_method     text;
  v_amount     integer;
  v_paying     integer := 0;
  v_due        integer := 0;
  v_left       jsonb := '{}'::jsonb;
  v_order      record;
  v_count      integer := 0;
  v_changed    integer := 0;
  v_bill       bigint;
  v_table      integer;
  v_need       integer;
  v_take       integer;
  v_split      jsonb;
  v_most       text;
  v_new_split  jsonb;
  v_old_split  jsonb;
  v_reason     text := btrim(coalesce(p_reason, ''));
  v_staff_name text;
begin
  if (select private.current_staff_role()) is null or (select private.current_staff_role()) not in ('owner', 'manager') then
    raise exception 'not_allowed';
  end if;
  if char_length(v_reason) < 3 then raise exception 'reason_needed'; end if;
  if char_length(v_reason) > 300 then raise exception 'reason_too_long'; end if;
  if p_order_ids is null or cardinality(p_order_ids) = 0 then raise exception 'order_not_found'; end if;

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

  -- the orders: all there, one bill, all paid, none cancelled (locked, so two screens can't change them at once)
  for v_order in
    select id, status, paid_at, total, running_bill_number, table_number from public.orders
    where id = any (p_order_ids) and placed_at is not null
    order by placed_at, id
    for update
  loop
    if v_order.status = 'cancelled' then raise exception 'already_cancelled'; end if;
    if v_order.paid_at is null then raise exception 'not_paid'; end if;
    if v_bill is not null and (v_bill <> v_order.running_bill_number or v_table <> v_order.table_number) then raise exception 'different_bills'; end if;
    v_bill := v_order.running_bill_number;
    v_table := v_order.table_number;
    v_due := v_due + v_order.total;
    v_count := v_count + 1;
  end loop;
  if v_count <> cardinality(p_order_ids) then raise exception 'order_not_found'; end if;
  if v_paying <> v_due then
    raise exception 'amounts_dont_match' using detail = json_build_object('due', v_due, 'paying', v_paying)::text;
  end if;

  select full_name into v_staff_name from public.staff_members where user_id = auth.uid();

  -- share the money out, oldest order first; each order's own payment adds up to its total
  for v_order in
    select id, total, payment_method, payment_split from public.orders where id = any (p_order_ids) order by placed_at, id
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
      select m into v_most from unnest(v_methods) as m where p_payments ? m and (p_payments ->> m)::integer > 0 limit 1;
    end if;
    if v_most is null then
      select m into v_most from unnest(v_methods) as m where p_payments ? m limit 1;
    end if;
    v_new_split := case when (select count(*) from jsonb_object_keys(v_split)) > 1 then v_split end;
    v_old_split := case when v_order.payment_split is not null and (select count(*) from jsonb_object_keys(v_order.payment_split)) > 1 then v_order.payment_split end;
    continue when v_most = v_order.payment_method and v_new_split is not distinct from v_old_split;

    insert into public.payment_edits (order_id, old_method, old_split, new_method, new_split, reason, edited_by_name)
    values (v_order.id, v_order.payment_method, v_old_split, v_most, v_new_split, v_reason, v_staff_name);
    update public.orders set
      payment_method = v_most,
      payment_split = v_new_split,
      payment_edited_at = now(),
      payment_edited_by_name = v_staff_name,
      payment_edit_reason = v_reason
    where id = v_order.id;
    v_changed := v_changed + 1;
  end loop;
  if v_changed = 0 then raise exception 'no_change'; end if;

  return jsonb_build_object('changed', v_changed);
end;
$$;
revoke all on function public.edit_bill_payment(uuid[], jsonb, text) from public, anon;
grant execute on function public.edit_bill_payment(uuid[], jsonb, text) to authenticated;

commit;

notify pgrst, 'reload schema';

select case when to_regprocedure('public.edit_bill_payment(uuid[], jsonb, text)') is not null
             and position('kaapi-table-bill' in pg_get_functiondef('private.give_bill_number()'::regprocedure)) > 0
            then 'ready' else 'not finished: run this file again' end as one_bill_per_table;
