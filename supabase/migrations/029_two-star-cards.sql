-- Kaapi: separate loyalty stars for desserts and beverages, and all of today's offer amounts.
-- Run in Supabase > SQL Editor, after 028_wheel-treat-stock.sql. It takes the place of 022 and 023: there is no need to
-- run those two (it is fine if you did). Put the new website live first. Running this again is safe, but it sets the amounts back to these.
--
--   One star per order:  ₹499 or more earns a dessert star; ₹999 or more earns a beverage star instead.
--   Five of a kind in a month, on the next order:
--     dessert stars      a brownie, cookie or croissant free, on ₹499 or more   (customers.stars / rewards)
--     beverage stars     any one beverage free, on ₹999 or more                 (customers.drink_stars / drinks)
--     either, big order  25% off from ₹1,999, 50% off from ₹3,999, and a spin of the wheel, instead of the free item
--   Every order:         5% off from ₹999, 10% off from ₹1,999, a spin from ₹4,000
--   Stars customers have now stay as dessert stars, and rewards waiting stay as free desserts.

begin;

update public.cafe_settings set stars_needed = 5, star_min_order = 499, drink_min_order = 999, spin_min_order = 4000,
  reward_low_min = 1999, reward_low_percent = 25, reward_high_min = 3999, reward_high_percent = 50 where id;

update public.order_offers set is_active = false where min_subtotal not in (999, 1999);
insert into public.order_offers (min_subtotal, percent_off, is_active)
values (999, 5, true), (1999, 10, true)
on conflict (min_subtotal) do update set percent_off = excluded.percent_off, is_active = true;

-- orders.used_reward: any star reward was used. used_drink_reward: a beverage reward was (so a cancelled order gives the right one back)
alter table public.orders add column if not exists used_drink_reward boolean not null default false;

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
  p_used_reward      boolean,    -- a reward is used: a dessert or beverage came off, or the 25% / 50% off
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

  -- the money off uses the dessert reward if there is one, or else the beverage one (the same as priceOrder)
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

-- cancel_order (014, or as 023 changed it): gives back the reward that was used, of the right kind.
-- An older order with no used_drink_reward: its free drink came from the old drink stars, unless used_reward says it was a treat.
do $patch$
declare
  d text;
  v_reward constant text := 'if v_order.used_reward then v_customer.rewards := v_customer.rewards + 1; end if;';
  v_old14  constant text := 'if v_order.free_drink_id is not null then v_customer.drinks := v_customer.drinks + 1; end if;';
  v_old23  constant text := 'if v_order.free_drink_id is not null and not v_order.used_reward then v_customer.rewards := v_customer.rewards + 1; end if;';
begin
  select pg_get_functiondef('public.cancel_order(uuid, text)'::regprocedure) into d;
  if position('v_order.used_drink_reward' in d) > 0 then
    return;   -- already done
  end if;
  if position(v_reward in d) = 0 or (position(v_old14 in d) = 0 and position(v_old23 in d) = 0) then
    raise exception 'cancel_order is not the 014 or 023 version: put the rewards right by hand';
  end if;
  d := replace(d, v_reward, 'if v_order.used_reward and (v_order.free_dessert_id is not null or not v_order.used_drink_reward) then v_customer.rewards := v_customer.rewards + 1; end if;');
  d := replace(replace(d, v_old14, v_old23), v_old23, 'if v_order.used_drink_reward or (v_order.free_drink_id is not null and not v_order.used_reward) then v_customer.drinks := v_customer.drinks + 1; end if;');
  execute d;
end
$patch$;

commit;

-- shows the offers now switched on: 999 / 5 and 1999 / 10
select min_subtotal, percent_off from public.order_offers where is_active order by min_subtotal;
