-- Kaapi: the loyalty rewards as worded on the menu card.
-- Run in Supabase > SQL Editor, after 030_one-star-card.sql, once the new website is live. Safe to run again.
-- Don't run 029 or 030 after this one.
--
--   Stars:       each order of ₹499 or more earns one. They restart on the 1st of each month (as before).
--   Five stars:  all five from orders of ₹999 or more = a free beverage (customers.drinks);
--                or else a free brownie, croissant or cookie (customers.rewards).
--   Sixth order: ₹499 or more (as before). On it, a flat 25% off from ₹1,999 or 50% off from ₹3,999 as well.
--   customers.drink_stars = how many of the stars so far came from orders of ₹999 or more.
--   Rewards waiting now stay as a free brownie, croissant or cookie.

begin;

do $check$
declare d text := pg_get_functiondef((select oid from pg_proc where proname = 'place_customer_order' and pronamespace = 'public'::regnamespace));
begin
  if position('p_subtotal >= p_drink_min_order' in d) > 0 and position('v_customer.drink_stars >= v_customer.stars' in d) = 0 then
    raise exception 'Run 030_one-star-card.sql first, then this one.';
  end if;
end
$check$;

-- this month's orders: mark the stars that came from big orders, then count them for each customer's stars so far
update public.orders
set drink_star_earned = true
where star_earned and not drink_star_earned and status <> 'cancelled'
  and subtotal >= (select drink_min_order from public.cafe_settings where id)
  and to_char(placed_at at time zone 'Asia/Kolkata', 'YYYY-MM') = to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM');

update public.customers c
set drink_stars = (
  select count(*) filter (where recent.drink_star_earned) from (
    select o.drink_star_earned from public.orders o
    where o.customer_id = c.id and o.star_earned and o.status <> 'cancelled'
      and to_char(o.placed_at at time zone 'Asia/Kolkata', 'YYYY-MM') = c.stars_month
    order by o.placed_at desc, o.order_number desc limit c.stars
  ) recent)
where c.stars > 0 and c.stars_month = to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM');

-- the new wording on the QR stickers, if the old wording is still there (the owner's other text stays)
update public.cafe_settings set sticker_note =
  replace(replace(replace(sticker_note,
    $old$Spend ₹499 or more on an order five times in a month, and your next order of ₹499 or more earns you a free brownie, croissant or cookie. The visits don't have to be in a row.$old$,
    $new$Spend ₹499 or more on an order five times, and your sixth visit earns you a free brownie, croissant or cookie. The visits don't have to be in a row.$new$),
    $old$If that order is ₹999 or more, you get a free beverage instead.$old$,
    $new$Spend ₹999 or more on an order five times, and your sixth visit earns you a free beverage. The visits don't have to be in a row.$new$),
    $old$On that same order, get a flat 25% off on a bill of ₹1,999 or more, or a flat 50% off on a bill of ₹3,999 or more.$old$,
    $new$On your sixth order, get a flat 25% off on a bill of ₹1,999 or more, or a flat 50% off on a bill of ₹3,999 or more.$new$)
where id and sticker_note is not null;

-- place_customer_order: same inputs as before
create or replace function public.place_customer_order(
  p_customer_id      uuid,
  p_table_number     integer,
  p_items            jsonb,
  p_request_key      text,
  p_subtotal         integer,
  p_free_drink       jsonb,
  p_free_dessert     jsonb,
  p_discount         integer,
  p_discount_percent integer,
  p_used_reward      boolean,    -- a reward is used: a dessert or beverage came off, or the money off
  p_has_spin         boolean,
  p_drink_min_order  integer,
  p_star_min_order   integer,
  p_stars_needed     integer,
  p_month            text
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_customer            public.customers%rowtype;
  v_order_id            uuid;
  v_use_dessert         boolean := p_free_dessert is not null;   -- uses up a free dessert (customers.rewards)
  v_use_drink           boolean := p_free_drink is not null;     -- uses up a free beverage (customers.drinks)
  v_drink_off           integer := coalesce((p_free_drink ->> 'price')::integer, 0);
  v_dessert_off         integer := coalesce((p_free_dessert ->> 'price')::integer, 0);
  v_total               integer := p_subtotal - v_drink_off - v_dessert_off - p_discount;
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

  -- drink_stars: how many of the stars so far came from big orders. All of them big: a free beverage, or else a free dessert
  if p_subtotal >= p_star_min_order then
    v_star_earned := true;
    v_customer.stars := v_customer.stars + 1;
    if p_subtotal >= p_drink_min_order then
      v_drink_star_earned := true;
      v_customer.drink_stars := v_customer.drink_stars + 1;
    end if;
    if v_customer.stars >= p_stars_needed then
      if v_customer.drink_stars >= v_customer.stars then
        v_customer.drinks := v_customer.drinks + 1;
        v_drink_reward_earned := true;
      else
        v_customer.rewards := v_customer.rewards + 1;
        v_reward_earned := true;
      end if;
      v_customer.stars := 0;
      v_customer.drink_stars := 0;
    end if;
  end if;

  update public.customers
  set stars = v_customer.stars, drink_stars = v_customer.drink_stars, stars_month = v_customer.stars_month,
      rewards = v_customer.rewards, drinks = v_customer.drinks
  where id = p_customer_id;

  insert into public.orders (
    customer_id, customer_name, table_number, subtotal, free_drink_id, free_drink_name, drink_off,
    free_dessert_id, free_dessert_name, dessert_off, discount, discount_percent, used_reward, used_drink_reward, total,
    star_earned, reward_earned, drink_star_earned, drink_reward_earned, has_spin, request_key, placed_at
  ) values (
    p_customer_id, v_customer.name, p_table_number, p_subtotal, p_free_drink ->> 'id', p_free_drink ->> 'name', v_drink_off,
    p_free_dessert ->> 'id', p_free_dessert ->> 'name', v_dessert_off, p_discount, p_discount_percent, v_use_dessert or v_use_drink, v_use_drink, v_total,
    v_star_earned, v_reward_earned, v_drink_star_earned, v_drink_reward_earned, p_has_spin, p_request_key, now()
  )
  returning id into v_order_id;

  insert into public.order_items (order_id, menu_item_id, item_name, unit_price, quantity)
  select v_order_id, item ->> 'id', item ->> 'name', (item ->> 'price')::integer, (item ->> 'qty')::integer
  from jsonb_array_elements(p_items) with ordinality as list (item, position)
  order by position;

  return v_order_id;
end;
$$;

-- cancel_order: gives back the right kind of reward, and counts the stars again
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
      if v_order.used_drink_reward then v_customer.drinks := v_customer.drinks + 1;
      elsif v_order.used_reward or v_order.free_drink_id is not null then v_customer.rewards := v_customer.rewards + 1;
      end if;

      -- the reward it completed goes, and its star
      if v_order.drink_reward_earned and v_customer.drinks > 0 then v_customer.drinks := v_customer.drinks - 1; end if;
      if v_order.reward_earned and v_customer.rewards > 0 then v_customer.rewards := v_customer.rewards - 1; end if;
      if v_order.star_earned and v_customer.stars_month = v_order_month then
        if v_order.reward_earned or v_order.drink_reward_earned then
          v_customer.stars := least(v_customer.stars + v_needed - 1, v_needed - 1);
        else
          v_customer.stars := greatest(v_customer.stars - 1, 0);
        end if;
        -- how many of the stars left came from big orders: counted again from the newest orders that earned them
        select count(*) filter (where recent.drink_star_earned) into v_customer.drink_stars from (
          select o.drink_star_earned from public.orders o
          where o.customer_id = v_customer.id and o.id <> v_order.id and o.star_earned and o.status <> 'cancelled'
            and to_char(o.placed_at at time zone 'Asia/Kolkata', 'YYYY-MM') = v_order_month
          order by o.placed_at desc, o.order_number desc limit v_customer.stars
        ) recent;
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

-- shows the result: "new rules: ready" and "new wording"
select case when position('v_customer.drink_stars >= v_customer.stars' in pg_get_functiondef(p.oid)) > 0 then 'new rules: ready' else 'not changed' end as loyalty,
       (select case when sticker_note is null then 'no text' when position('earns you a free beverage' in sticker_note) > 0 then 'new wording' else 'change it in Settings' end from public.cafe_settings where id) as sticker
from pg_proc p where p.proname = 'place_customer_order' and p.pronamespace = 'public'::regnamespace;
