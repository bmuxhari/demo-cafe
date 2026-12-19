-- Kaapi: two kinds of stars (the loyalty cards on the order page).
-- Run once in Supabase > SQL Editor, after 005_table-clearings.sql.
--
--   Drink stars: each order of ₹999 or more (food and drink, before any discount) earns one.
--                Six in a month = one free drink: the dearest drink in a later order comes off.
--   Gold stars:  each order of ₹1,999 or more earns one (and a drink star too).
--                Six in a month = 25% off a later order of ₹2,000 or more, or 50% off one of ₹4,000 or more.
--                A smaller order keeps the gold reward for later.
-- Both kinds start again each month (customers.stars_month). Rewards waiting don't run out.

-- ---------------------------------------------------------------------------
-- customers: drink stars this month, and free drinks waiting
-- ---------------------------------------------------------------------------
alter table public.customers
  add column if not exists drink_stars integer not null default 0 check (drink_stars >= 0),
  add column if not exists drinks      integer not null default 0 check (drinks >= 0);

-- ---------------------------------------------------------------------------
-- orders: the free drink, and what the order did for each kind of star
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists free_drink_id       text,                 -- menu item id of the drink that came off
  add column if not exists free_drink_name     text,
  add column if not exists drink_off           integer not null default 0 check (drink_off >= 0),
  add column if not exists drink_star_earned   boolean not null default false,
  add column if not exists drink_reward_earned boolean not null default false;

-- total = subtotal − free drink − discount (it was subtotal − discount)
do $$
declare v_name text;
begin
  for v_name in
    select conname from pg_constraint
    where conrelid = 'public.orders'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%total = (subtotal - discount)%'
  loop
    execute format('alter table public.orders drop constraint %I', v_name);
  end loop;
end;
$$;
alter table public.orders drop constraint if exists orders_total_adds_up;
alter table public.orders add constraint orders_total_adds_up check (total = subtotal - drink_off - discount);

-- ---------------------------------------------------------------------------
-- cafe_settings: the drink star minimum and the two gold reward levels,
-- in place of the single reward_percent
-- ---------------------------------------------------------------------------
alter table public.cafe_settings
  add column if not exists drink_min_order     integer not null default 999  check (drink_min_order >= 0),
  add column if not exists reward_low_min      integer not null default 2000 check (reward_low_min >= 0),
  add column if not exists reward_low_percent  integer not null default 25   check (reward_low_percent between 1 and 100),
  add column if not exists reward_high_min     integer not null default 4000 check (reward_high_min >= 0),
  add column if not exists reward_high_percent integer not null default 50   check (reward_high_percent between 1 and 100);
alter table public.cafe_settings drop constraint if exists cafe_settings_reward_levels_in_order;
alter table public.cafe_settings add constraint cafe_settings_reward_levels_in_order check (reward_low_min < reward_high_min);
alter table public.cafe_settings drop column if exists reward_percent;

update public.cafe_settings set star_min_order = 1999 where star_min_order = 199;  -- gold stars now start at ₹1,999

-- ---------------------------------------------------------------------------
-- place_customer_order: now gives drink stars and uses a free drink too, in the same one safe step.
-- The old version (12 inputs) is removed so nothing can place an order without drink stars.
-- ---------------------------------------------------------------------------
drop function if exists public.place_customer_order(uuid, integer, jsonb, text, integer, integer, integer, boolean, boolean, integer, integer, text);

create or replace function public.place_customer_order(
  p_customer_id      uuid,
  p_table_number     integer,
  p_items            jsonb,      -- [{ "id": "spanish-latte", "name": "Spanish Latte", "price": 220, "qty": 2 }, ...]
  p_request_key      text,       -- the same tap sent twice gets the first order back
  p_subtotal         integer,
  p_free_drink       jsonb,      -- { "id", "name", "price" } of the drink that comes off, or null
  p_discount         integer,
  p_discount_percent integer,
  p_used_reward      boolean,    -- a gold reward is used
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
  v_total               integer := p_subtotal - v_drink_off - p_discount;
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
  if p_used_reward and v_customer.rewards < 1 then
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
  if p_used_reward then
    v_customer.rewards := v_customer.rewards - 1;
  end if;
  if p_free_drink is not null then
    v_customer.drinks := v_customer.drinks - 1;
  end if;

  -- stars go by the food and drink total, before any discount
  if p_subtotal >= p_drink_min_order then
    v_drink_star_earned := true;
    v_customer.drink_stars := v_customer.drink_stars + 1;
    if v_customer.drink_stars >= p_stars_needed then
      v_customer.drink_stars := 0;
      v_customer.drinks := v_customer.drinks + 1;
      v_drink_reward_earned := true;
    end if;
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
    discount, discount_percent, used_reward, total,
    star_earned, reward_earned, drink_star_earned, drink_reward_earned, has_spin, request_key, placed_at
  ) values (
    p_customer_id, v_customer.name, p_table_number, p_subtotal, p_free_drink ->> 'id', p_free_drink ->> 'name', v_drink_off,
    p_discount, p_discount_percent, p_used_reward, v_total,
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

revoke all on function public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text)
  from public, anon, authenticated;
grant execute on function public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text)
  to service_role;
