-- Kaapi: new loyalty rules (the two star cards on the order page).
-- Run once in Supabase > SQL Editor, after 019_weekly-wheel.sql.
--
--   Dessert stars: each order of ₹499 or more (food and drink, before any discount) earns one.
--                  Five in a month = the 6th order of ₹499 or more gets one brownie, cookie or croissant free
--                  (the dearest one in that order). They were "gold stars" (25% or 50% off) before.
--   Drink stars:   each order of ₹599 or more earns one (and a dessert star too).
--                  Five in a month = the 6th order of ₹599 or more gets one coffee or other drink free.
-- A smaller order, or one without a dessert or drink, keeps the reward for later.
-- Stars start again each month; rewards waiting don't run out. Gold rewards already waiting become free desserts.
-- customers.stars / customers.rewards keep their names: they now hold dessert stars and free desserts.

begin;

-- ---------------------------------------------------------------------------
-- orders: the free dessert that came off
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists free_dessert_id   text,                 -- menu item id of the dessert that came off
  add column if not exists free_dessert_name text,
  add column if not exists dessert_off       integer not null default 0 check (dessert_off >= 0);

-- total = subtotal − free drink − free dessert − discount
alter table public.orders drop constraint if exists orders_total_adds_up;
alter table public.orders add constraint orders_total_adds_up check (total = subtotal - drink_off - dessert_off - discount);

-- ---------------------------------------------------------------------------
-- cafe_settings: the new amounts (the owner can still change them in admin > Offers)
-- ---------------------------------------------------------------------------
update public.cafe_settings set star_min_order = 499, drink_min_order = 599 where id;

-- ---------------------------------------------------------------------------
-- place_customer_order: takes the free dessert too. The old version (14 inputs) is removed,
-- so nothing can place an order the old way.
-- ---------------------------------------------------------------------------
drop function if exists public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text);

create or replace function public.place_customer_order(
  p_customer_id      uuid,
  p_table_number     integer,
  p_items            jsonb,      -- [{ "id": "spanish-latte", "name": "Spanish Latte", "price": 220, "qty": 2 }, ...]
  p_request_key      text,       -- the same tap sent twice gets the first order back
  p_subtotal         integer,
  p_free_drink       jsonb,      -- { "id", "name", "price" } of the drink that comes off, or null
  p_free_dessert     jsonb,      -- { "id", "name", "price" } of the dessert that comes off, or null
  p_discount         integer,
  p_discount_percent integer,
  p_used_reward      boolean,    -- a free dessert is used (the same as p_free_dessert is not null)
  p_has_spin         boolean,
  p_drink_min_order  integer,
  p_star_min_order   integer,
  p_stars_needed     integer,
  p_month            text        -- this month in India, 'YYYY-MM': stars start again each month
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_customer            public.customers%rowtype;
  v_order_id            uuid;
  v_drink_off           integer := coalesce((p_free_drink ->> 'price')::integer, 0);
  v_dessert_off         integer := coalesce((p_free_dessert ->> 'price')::integer, 0);
  v_total               integer := p_subtotal - v_drink_off - v_dessert_off - p_discount;
  v_star_earned         boolean := false;
  v_reward_earned       boolean := false;
  v_drink_star_earned   boolean := false;
  v_drink_reward_earned boolean := false;
begin
  -- lock this customer until the order is saved, so their orders go one at a time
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

  -- the server works the bill out again with the customer as they are now
  if p_free_dessert is not null and v_customer.rewards < 1 then
    raise exception 'reward_already_used';
  end if;
  if p_free_drink is not null and v_customer.drinks < 1 then
    raise exception 'drink_already_used';
  end if;

  if v_customer.stars_month <> p_month then
    v_customer.stars := 0;
    v_customer.drink_stars := 0;
    v_customer.stars_month := p_month;
  end if;
  if p_free_dessert is not null then
    v_customer.rewards := v_customer.rewards - 1;
  end if;
  if p_free_drink is not null then
    v_customer.drinks := v_customer.drinks - 1;
  end if;

  -- stars go by the food and drink total, before any discount
  if p_subtotal >= p_star_min_order then
    v_star_earned := true;
    v_customer.stars := v_customer.stars + 1;
    if v_customer.stars >= p_stars_needed then
      v_customer.stars := 0;
      v_customer.rewards := v_customer.rewards + 1;
      v_reward_earned := true;
    end if;
  end if;
  if p_subtotal >= p_drink_min_order then
    v_drink_star_earned := true;
    v_customer.drink_stars := v_customer.drink_stars + 1;
    if v_customer.drink_stars >= p_stars_needed then
      v_customer.drink_stars := 0;
      v_customer.drinks := v_customer.drinks + 1;
      v_drink_reward_earned := true;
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
    p_free_dessert ->> 'id', p_free_dessert ->> 'name', v_dessert_off, p_discount, p_discount_percent, p_free_dessert is not null, v_total,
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

revoke all on function public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text)
  from public, anon, authenticated;
grant execute on function public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text)
  to service_role;

commit;
