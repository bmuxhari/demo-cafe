-- Kaapi: walk-in orders, placed by staff in the admin (Tables > New order) for guests who don't scan the QR.
-- Run in Supabase > SQL Editor, after 045_bill-prints.sql. Safe to run again. Nothing is dropped, so Supabase shouldn't warn.
--
--   A walk-in order is like a QR order: it gets the next bill number, its KOT and BOT print by themselves, it shows on
--   Live orders, Tables and Payments, and it is paid and printed the same way. It has no customer account, so it earns
--   no stars or rewards; staff can give it money off by hand.
--   Dine-in: on a free table that staff pick (a table with guests is refused; "Add items" adds to a table in use).
--   Takeaway: table number 0, which is never a real table. Any number of takeaways can be open at once.
--
--   orders.walk_in          true for orders staff placed
--   orders.placed_by        the staff login that placed it; orders.placed_by_name their name then
--   orders.walk_in_phone    the guest's phone number, if staff typed one in (not required)

begin;

alter table public.orders add column if not exists walk_in boolean not null default false;
alter table public.orders add column if not exists placed_by uuid references auth.users (id) on delete set null;
alter table public.orders add column if not exists placed_by_name text;
alter table public.orders add column if not exists walk_in_phone text check (walk_in_phone is null or walk_in_phone ~ '^[6-9][0-9]{9}$');

-- table number 0 is the takeaway counter: orders and table clearings may use it (was 1 and up)
do $$
declare v_name text;
begin
  for v_name in
    select conname from pg_constraint
    where conrelid = 'public.orders'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ 'table_number >= 1'
  loop
    execute format('alter table public.orders drop constraint %I', v_name);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.orders'::regclass and conname = 'orders_table_number_from_0') then
    alter table public.orders add constraint orders_table_number_from_0 check (table_number >= 0);
  end if;
  for v_name in
    select conname from pg_constraint
    where conrelid = 'public.table_clearings'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ 'table_number > 0'
  loop
    execute format('alter table public.table_clearings drop constraint %I', v_name);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.table_clearings'::regclass and conname = 'table_clearings_table_number_from_0') then
    alter table public.table_clearings add constraint table_clearings_table_number_from_0 check (table_number >= 0);
  end if;
end $$;

/* Places a walk-in order. Only the website's server calls it (POST /api/staff-order), after checking the staff login and
   pricing the items from the menu, the same way as a QR order. p_add_to_table: more items for a table that has guests
   already ("Add items"); otherwise a dine-in table must be free. */
CREATE OR REPLACE FUNCTION public.place_staff_order(p_staff_id uuid, p_table_number integer, p_add_to_table boolean, p_customer_name text, p_phone text, p_people_count integer, p_items jsonb, p_request_key text, p_subtotal integer, p_discount integer, p_discount_percent integer, p_service_charge integer, p_cgst integer, p_sgst integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_today       date := (now() at time zone 'Asia/Kolkata')::date;
  v_staff_name  text;
  v_order_id    uuid;
  v_bill_number integer;
  v_cleared     timestamptz;
  v_name        text := btrim(coalesce(p_customer_name, ''));
begin
  select full_name into v_staff_name from public.staff_members
  where user_id = p_staff_id and is_active and role in ('owner', 'manager', 'cashier');
  if not found then
    raise exception 'not_allowed';
  end if;
  if p_table_number is null or p_table_number < 0 or char_length(v_name) < 2
     or p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0
     or p_discount_percent not between 0 and 100 or p_discount not between 0 and p_subtotal
     or (p_table_number > 0 and (p_people_count is null or p_people_count not between 1 and 50)) then
    raise exception 'bad_order';
  end if;

  if p_request_key is not null then -- the same tap sent twice
    select id into v_order_id from public.orders where placed_by = p_staff_id and request_key = p_request_key;
    if found then
      return v_order_id;
    end if;
  end if;

  -- one walk-in at a time picks a table, so two staff can't put guests on the same free table
  perform pg_advisory_xact_lock(hashtext('kaapi-walk-in-table'));
  if p_table_number > 0 and not coalesce(p_add_to_table, false) then
    select cleared_at into v_cleared from public.table_clearings where table_number = p_table_number;
    if exists (
      select 1 from public.orders
      where table_number = p_table_number and placed_at is not null and status <> 'cancelled'
        and (placed_at at time zone 'Asia/Kolkata')::date = v_today
        and placed_at > coalesce(v_cleared, '-infinity'::timestamptz)
    ) then
      raise exception 'table_in_use';
    end if;
  end if;

  -- the next bill number of the day (the same lock as place_customer_order)
  perform pg_advisory_xact_lock(hashtext('kaapi-bill-number'));
  select coalesce(max(bill_number), 0) + 1 into v_bill_number from public.orders where bill_date = v_today;

  insert into public.orders (
    people_count, bill_date, bill_number, customer_id, customer_name, table_number, subtotal, drink_off, dessert_off,
    discount, discount_percent, used_reward, used_drink_reward, service_charge, cgst, sgst, total,
    star_earned, reward_earned, drink_star_earned, drink_reward_earned, has_spin, request_key, placed_at,
    walk_in, placed_by, placed_by_name, walk_in_phone
  ) values (
    p_people_count, v_today, v_bill_number, null, left(v_name, 40), p_table_number, p_subtotal, 0, 0,
    p_discount, p_discount_percent, false, false, p_service_charge, p_cgst, p_sgst, p_subtotal - p_discount + p_service_charge + p_cgst + p_sgst,
    false, false, false, false, false, p_request_key, now(),
    true, p_staff_id, v_staff_name, nullif(p_phone, '')
  )
  returning id into v_order_id;

  -- the stock check of 018_product-stock.sql runs here too: not enough left and nothing is saved
  insert into public.order_items (order_id, menu_item_id, item_name, unit_price, quantity)
  select v_order_id, item ->> 'id', item ->> 'name', (item ->> 'price')::integer, (item ->> 'qty')::integer
  from jsonb_array_elements(p_items) with ordinality as list (item, position)
  order by position;

  return v_order_id;
end;
$function$;

revoke all on function public.place_staff_order(uuid, integer, boolean, text, text, integer, jsonb, text, integer, integer, integer, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.place_staff_order(uuid, integer, boolean, text, text, integer, jsonb, text, integer, integer, integer, integer, integer, integer)
  to service_role;

commit;

notify pgrst, 'reload schema';

-- should say: ready
select case when to_regprocedure('public.place_staff_order(uuid, integer, boolean, text, text, integer, jsonb, text, integer, integer, integer, integer, integer, integer)') is not null
             and exists (select 1 from pg_constraint where conname = 'orders_table_number_from_0')
             and exists (select 1 from pg_constraint where conname = 'table_clearings_table_number_from_0')
            then 'ready' else 'not finished: run this file again' end as walk_in_orders;
