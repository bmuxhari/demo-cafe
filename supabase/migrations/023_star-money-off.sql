-- Kaapi: one loyalty card (the order page).
-- Run once in Supabase > SQL Editor, after 022_five-points.sql.
--
--   Stars:      each order of ₹499 or more earns one (customers.stars). No more drink stars.
--   Free treat: 5 stars in a month = a free treat waiting (customers.rewards). On the next order of ₹499 or more:
--               a bill under ₹999 gets a brownie, cookie or croissant free; ₹999 or more gets any one beverage free.
--               (cafe_settings.drink_min_order now holds that ₹999.)
--   Money off:  that order also gets 25% off from ₹1,999, 50% off from ₹3,999, in place of the normal
--               5% (from ₹1,000) / 10% (from ₹2,000). The free item, or the money off, uses the treat up.
--   Free drinks already waiting become free treats.

begin;

-- the two amounts and percents (cafe_settings.reward_*; the levels must stay in order, low below high)
update public.cafe_settings set drink_min_order = 999, reward_low_min = 1999, reward_low_percent = 25, reward_high_min = 3999, reward_high_percent = 50 where id;

-- free drinks waiting become free treats; drink stars stop
update public.customers set rewards = rewards + drinks, drinks = 0, drink_stars = 0 where drinks > 0 or drink_stars > 0;

-- place_customer_order: the free treat (a dessert, a beverage or the money off) uses up one reward.
-- Same inputs as 020_dessert-stars.sql (p_drink_min_order is no longer used), so nothing else changes.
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
  p_used_reward      boolean,    -- the free treat waiting is used: a dessert or beverage came off, or the money off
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
  v_used_reward         boolean := coalesce(p_used_reward, false) or p_free_dessert is not null or p_free_drink is not null;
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

  if v_used_reward and v_customer.rewards < 1 then
    raise exception 'reward_already_used';
  end if;

  if v_customer.stars_month <> p_month then
    v_customer.stars := 0;
    v_customer.drink_stars := 0;
    v_customer.stars_month := p_month;
  end if;
  if v_used_reward then
    v_customer.rewards := v_customer.rewards - 1;
  end if;

  if p_subtotal >= p_star_min_order then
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

  insert into public.orders (
    customer_id, customer_name, table_number, subtotal, free_drink_id, free_drink_name, drink_off,
    free_dessert_id, free_dessert_name, dessert_off, discount, discount_percent, used_reward, total,
    star_earned, reward_earned, drink_star_earned, drink_reward_earned, has_spin, request_key, placed_at
  ) values (
    p_customer_id, v_customer.name, p_table_number, p_subtotal, p_free_drink ->> 'id', p_free_drink ->> 'name', v_drink_off,
    p_free_dessert ->> 'id', p_free_dessert ->> 'name', v_dessert_off, p_discount, p_discount_percent, v_used_reward, v_total,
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

-- cancel_order (014): a free beverage now comes from the free treat, which used_reward already gives back.
-- Only an older order with a free drink and no used_reward gives one back, as a free treat.
do $patch$
declare d text;
begin
  select pg_get_functiondef('public.cancel_order(uuid, text)'::regprocedure) into d;
  if position('if v_order.free_drink_id is not null then v_customer.drinks := v_customer.drinks + 1; end if;' in d) = 0 then
    raise exception 'cancel_order is not the 014 version: put the free drink right by hand';
  end if;
  d := replace(d, 'if v_order.free_drink_id is not null then v_customer.drinks := v_customer.drinks + 1; end if;',
                  'if v_order.free_drink_id is not null and not v_order.used_reward then v_customer.rewards := v_customer.rewards + 1; end if;');
  execute d;
end
$patch$;

commit;
