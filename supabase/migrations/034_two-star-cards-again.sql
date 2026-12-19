-- Kaapi: two separate kinds of loyalty stars again (the rules of 029), in place of the one kind of 030 and 032.
-- Run in Supabase > SQL Editor, after 033_gst-and-daily-bills.sql, together with the new website. Safe to run again.
-- Don't run 029, 030, 032 or 033_gst-and-daily-bills.sql after this one.
--
--   One star per order:  ₹499 or more earns a dessert star; ₹999 or more earns a beverage star instead.
--   Five of a kind in a month, on the next order:
--     dessert stars      a brownie, cookie or croissant free, on ₹499 or more   (customers.stars / rewards)
--     beverage stars     any one beverage free, on ₹999 or more                 (customers.drink_stars / drinks)
--     either, big order  25% off from ₹1,999, 50% off from ₹3,999, and a spin of the wheel, instead of the free item
--   Nobody loses a star: the stars so far from orders of ₹999 or more become beverage stars, the others stay dessert stars.
--   Rewards waiting stay as they are. GST, the service charge and the daily bill numbers of 033 stay too.

begin;

-- only the first time: 032 counted every star in customers.stars, and drink_stars was how many of those came from big orders
do $convert$
begin
  if position('v_customer.drink_stars >= v_customer.stars' in pg_get_functiondef((select oid from pg_proc where proname = 'place_customer_order' and pronamespace = 'public'::regnamespace))) > 0 then
    update public.customers set stars = greatest(stars - drink_stars, 0) where drink_stars > 0;
    update public.orders set star_earned = false where star_earned and drink_star_earned; -- a cancel then takes the right star back
  end if;
end
$convert$;

-- place_customer_order: the stars of 029, with the bill of 033
CREATE OR REPLACE FUNCTION public.place_customer_order(p_customer_id uuid, p_table_number integer, p_items jsonb, p_request_key text, p_subtotal integer, p_free_drink jsonb, p_free_dessert jsonb, p_discount integer, p_discount_percent integer, p_used_reward boolean, p_has_spin boolean, p_drink_min_order integer, p_star_min_order integer, p_stars_needed integer, p_month text, p_service_charge integer DEFAULT 0, p_cgst integer DEFAULT 0, p_sgst integer DEFAULT 0)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_customer            public.customers%rowtype;
  v_order_id            uuid;
  v_bill_date           date := (now() at time zone 'Asia/Kolkata')::date;
  v_bill_number         integer;
  v_use_dessert         boolean := p_free_dessert is not null;   -- uses up a free dessert (customers.rewards)
  v_use_drink           boolean := p_free_drink is not null;     -- uses up a free beverage (customers.drinks)
  v_drink_off           integer := coalesce((p_free_drink ->> 'price')::integer, 0);
  v_dessert_off         integer := coalesce((p_free_dessert ->> 'price')::integer, 0);
  v_total               integer := p_subtotal - v_drink_off - v_dessert_off - p_discount + p_service_charge + p_cgst + p_sgst;
  v_star_earned         boolean := false;
  v_reward_earned       boolean := false;
  v_drink_star_earned   boolean := false;
  v_drink_reward_earned boolean := false;
begin
  select * into v_customer from public.customers where id = p_customer_id for update;
  if not found then
    raise exception 'customer_not_found';
  end if;

  if p_request_key is not null then
    select id into v_order_id from public.orders where customer_id = p_customer_id and request_key = p_request_key;
    if found then
      return v_order_id;
    end if;
  end if;

  -- the money off alone uses the free dessert if there is one, or else the free beverage (the same as priceOrder)
  if coalesce(p_used_reward, false) and not v_use_dessert and not v_use_drink then
    v_use_dessert := v_customer.rewards > 0;
    v_use_drink := not v_use_dessert;
  end if;
  if v_use_dessert and v_customer.rewards < 1 then
    raise exception 'reward_already_used';
  end if;
  if v_use_drink and v_customer.drinks < 1 then
    raise exception 'drink_already_used';
  end if;

  if v_customer.stars_month <> p_month then
    v_customer.stars := 0;
    v_customer.drink_stars := 0;
    v_customer.stars_month := p_month;
  end if;
  if v_use_dessert then v_customer.rewards := v_customer.rewards - 1; end if;
  if v_use_drink then v_customer.drinks := v_customer.drinks - 1; end if;

  -- one star per order: a beverage star for a big enough order, or else a dessert star
  if p_subtotal >= p_drink_min_order then
    v_drink_star_earned := true;
    v_customer.drink_stars := v_customer.drink_stars + 1;
    if v_customer.drink_stars >= p_stars_needed then
      v_customer.drink_stars := 0;
      v_customer.drinks := v_customer.drinks + 1;
      v_drink_reward_earned := true;
    end if;
  elsif p_subtotal >= p_star_min_order then
    v_star_earned := true;
    v_customer.stars := v_customer.stars + 1;
    if v_customer.stars >= p_stars_needed then
      v_customer.stars := 0;
      v_customer.rewards := v_customer.rewards + 1;
      v_reward_earned := true;
    end if;
  end if;

  update public.customers
  set stars = v_customer.stars, drink_stars = v_customer.drink_stars, stars_month = v_customer.stars_month,
      rewards = v_customer.rewards, drinks = v_customer.drinks
  where id = p_customer_id;

  -- the next bill number of the day; two orders at the same moment wait for each other here, so no number is used twice
  perform pg_advisory_xact_lock(hashtext('kaapi-bill-number'));
  select coalesce(max(bill_number), 0) + 1 into v_bill_number from public.orders where bill_date = v_bill_date;

  insert into public.orders (
    bill_date, bill_number, customer_id, customer_name, table_number, subtotal, free_drink_id, free_drink_name, drink_off,
    free_dessert_id, free_dessert_name, dessert_off, discount, discount_percent, used_reward, used_drink_reward, service_charge, cgst, sgst, total,
    star_earned, reward_earned, drink_star_earned, drink_reward_earned, has_spin, request_key, placed_at
  ) values (
    v_bill_date, v_bill_number, p_customer_id, v_customer.name, p_table_number, p_subtotal, p_free_drink ->> 'id', p_free_drink ->> 'name', v_drink_off,
    p_free_dessert ->> 'id', p_free_dessert ->> 'name', v_dessert_off, p_discount, p_discount_percent, v_use_dessert or v_use_drink, v_use_drink, p_service_charge, p_cgst, p_sgst, v_total,
    v_star_earned, v_reward_earned, v_drink_star_earned, v_drink_reward_earned, p_has_spin, p_request_key, now()
  )
  returning id into v_order_id;

  insert into public.order_items (order_id, menu_item_id, item_name, unit_price, quantity)
  select v_order_id, item ->> 'id', item ->> 'name', (item ->> 'price')::integer, (item ->> 'qty')::integer
  from jsonb_array_elements(p_items) with ordinality as list (item, position)
  order by position;

  return v_order_id;
end;
$function$;

-- cancel_order: gives back the right kind of reward, and takes back the right kind of star
CREATE OR REPLACE FUNCTION public.cancel_order(p_order_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role        text := private.current_staff_role();
  v_reason      text := btrim(coalesce(p_reason, ''));
  v_order       public.orders%rowtype;
  v_customer    public.customers%rowtype;
  v_needed      integer;
  v_order_month text;
  v_staff_name  text;
  v_last_clear  timestamptz;
  v_table_freed boolean := false;
begin
  if v_role is null or v_role not in ('owner', 'manager') then
    raise exception 'not_allowed' using hint = 'Only the owner or a manager can cancel an order.';
  end if;
  if char_length(v_reason) < 5 or char_length(v_reason) > 300 then
    raise exception 'reason_needed' using hint = 'Write why the order is cancelled (5 to 300 letters).';
  end if;

  select * into v_order from public.orders where id = p_order_id and placed_at is not null for update;
  if not found then
    raise exception 'order_not_found';
  end if;
  if v_order.status = 'cancelled' then
    raise exception 'already_cancelled';
  end if;
  if v_order.paid_at is not null then
    raise exception 'already_paid' using hint = 'A paid order needs a refund, not a cancel.';
  end if;

  -- the customer's stars and rewards (a deleted account has none to put right)
  if v_order.customer_id is not null then
    select * into v_customer from public.customers where id = v_order.customer_id for update;
    if found then
      select stars_needed into v_needed from public.cafe_settings limit 1;
      v_needed := coalesce(v_needed, 6);
      v_order_month := to_char(v_order.placed_at at time zone 'Asia/Kolkata', 'YYYY-MM');

      -- the reward used on it comes back, of the right kind
      if v_order.used_drink_reward then v_customer.drinks := v_customer.drinks + 1; end if;
      if v_order.free_dessert_id is not null or (not v_order.used_drink_reward and (v_order.used_reward or v_order.free_drink_id is not null)) then
        v_customer.rewards := v_customer.rewards + 1;   -- an order can use one of each kind
      end if;

      -- the reward it completed goes, and its star
      if v_order.reward_earned then
        if v_customer.rewards > 0 then v_customer.rewards := v_customer.rewards - 1; end if;
        if v_customer.stars_month = v_order_month then v_customer.stars := least(v_customer.stars + v_needed - 1, v_needed - 1); end if;
      elsif v_order.star_earned and v_customer.stars_month = v_order_month then
        v_customer.stars := greatest(v_customer.stars - 1, 0);
      end if;
      if v_order.drink_reward_earned then
        if v_customer.drinks > 0 then v_customer.drinks := v_customer.drinks - 1; end if;
        if v_customer.stars_month = v_order_month then v_customer.drink_stars := least(v_customer.drink_stars + v_needed - 1, v_needed - 1); end if;
      elsif v_order.drink_star_earned and v_customer.stars_month = v_order_month then
        v_customer.drink_stars := greatest(v_customer.drink_stars - 1, 0);
      end if;

      update public.customers
      set stars = v_customer.stars, drink_stars = v_customer.drink_stars, rewards = v_customer.rewards, drinks = v_customer.drinks
      where id = v_customer.id;
    end if;
  end if;

  select full_name into v_staff_name from public.staff_members where user_id = auth.uid();

  perform set_config('kaapi.cancelling', 'on', true);   -- lets the guard above allow this one change
  update public.orders
  set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancelled_by_name = v_staff_name,
      cancel_reason = v_reason,
      kot_printed_at = coalesce(kot_printed_at, now()), kot_reprint = false   -- its kitchen ticket won't print now
  where id = v_order.id;
  perform set_config('kaapi.cancelling', 'off', true);

  -- the table is free again if nobody else at it still has an open bill
  select cleared_at into v_last_clear from public.table_clearings where table_number = v_order.table_number;
  if v_order.placed_at > coalesce(v_last_clear, '-infinity'::timestamptz) and not exists (
    select 1 from public.orders
    where table_number = v_order.table_number and placed_at is not null
      and placed_at > coalesce(v_last_clear, '-infinity'::timestamptz)
      and status <> 'cancelled' and paid_at is null
  ) then
    insert into public.table_clearings (table_number, cleared_by) values (v_order.table_number, auth.uid())
      on conflict (table_number) do update set cleared_at = now(), cleared_by = auth.uid();
    v_table_freed := true;
  end if;

  return jsonb_build_object('order_number', v_order.order_number, 'table_freed', v_table_freed);
end;
$function$;

commit;

-- shows the result
select case when position('v_customer.drink_stars >= v_customer.stars' in pg_get_functiondef(oid)) = 0 and position('v_bill_number' in pg_get_functiondef(oid)) > 0 then 'two kinds of stars: ready' else 'not changed' end as loyalty
from pg_proc where proname = 'place_customer_order' and pronamespace = 'public'::regnamespace;
