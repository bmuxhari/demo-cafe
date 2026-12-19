-- Kaapi: placing an order in one safe step. Run once in Supabase > SQL Editor, after 001_initial-schema.sql.
--
-- Placing an order changes the customer (stars, rewards) and adds the order and its items. Doing it all in one
-- database function means two quick taps can't spend the same reward twice, and a half-saved order can't happen.
-- The cafe's rules (how many stars, the minimum order) stay in menu-data.js; the server passes them in.
-- Only the server (secret key) may run it.

create or replace function public.place_customer_order(
  p_customer_id      uuid,
  p_table_number     integer,
  p_items            jsonb,      -- [{ "id": "spanish-latte", "name": "Spanish Latte", "price": 220, "qty": 2 }, ...]
  p_request_key      text,       -- the same tap sent twice gets the first order back
  p_subtotal         integer,
  p_discount         integer,
  p_discount_percent integer,
  p_used_reward      boolean,
  p_has_spin         boolean,
  p_star_min_order   integer,
  p_stars_needed     integer,
  p_month            text        -- this month in India, 'YYYY-MM': stars start again each month
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_customer     public.customers%rowtype;
  v_order_id     uuid;
  v_total        integer := p_subtotal - p_discount;
  v_star_earned  boolean := false;
  v_reward_earned boolean := false;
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

  if p_used_reward and v_customer.rewards < 1 then
    raise exception 'reward_already_used';  -- the server works the bill out again without the reward
  end if;

  if v_customer.stars_month <> p_month then
    v_customer.stars := 0;
    v_customer.stars_month := p_month;
  end if;
  if p_used_reward then
    v_customer.rewards := v_customer.rewards - 1;
  end if;
  if v_total >= p_star_min_order then
    v_star_earned := true;
    v_customer.stars := v_customer.stars + 1;
    if v_customer.stars >= p_stars_needed then
      v_customer.stars := 0;
      v_customer.rewards := v_customer.rewards + 1;
      v_reward_earned := true;
    end if;
  end if;

  update public.customers
  set stars = v_customer.stars, stars_month = v_customer.stars_month, rewards = v_customer.rewards
  where id = p_customer_id;

  insert into public.orders (
    customer_id, customer_name, table_number, subtotal, discount, discount_percent, used_reward, total,
    star_earned, reward_earned, has_spin, request_key, placed_at
  ) values (
    p_customer_id, v_customer.name, p_table_number, p_subtotal, p_discount, p_discount_percent, p_used_reward, v_total,
    v_star_earned, v_reward_earned, p_has_spin, p_request_key, now()
  )
  returning id into v_order_id;

  insert into public.order_items (order_id, menu_item_id, item_name, unit_price, quantity)
  select v_order_id, item ->> 'id', item ->> 'name', (item ->> 'price')::integer, (item ->> 'qty')::integer
  from jsonb_array_elements(p_items) with ordinality as list (item, position)
  order by position;

  return v_order_id;
end;
$$;

revoke all on function public.place_customer_order(uuid, integer, jsonb, text, integer, integer, integer, boolean, boolean, integer, integer, text)
  from public, anon, authenticated;
grant execute on function public.place_customer_order(uuid, integer, jsonb, text, integer, integer, integer, boolean, boolean, integer, integer, text)
  to service_role;
