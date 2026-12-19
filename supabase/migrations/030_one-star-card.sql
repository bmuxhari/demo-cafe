-- Kaapi: back to ONE kind of loyalty star (the café's rule, as on the QR stickers). Undoes the two kinds of 029_two-star-cards.sql.
-- Run in Supabase > SQL Editor, after 029_two-star-cards.sql. Don't run 029 after this one, and don't run this one after 032_loyalty-rules.sql.
--
--   Stars:       each order of ₹499 or more earns one (customers.stars). Five in a month = a free treat waiting (customers.rewards).
--   Next order:  ₹499 to ₹998 a brownie, cookie or croissant free; ₹999 or more any one beverage free;
--                and on that same order a flat 25% off from ₹1,999, 50% off from ₹3,999.
--   Every order: 5% off from ₹999, 10% off from ₹1,999 (as 029 set them).
--   Beverage stars and free beverages customers have now become normal stars and free treats.

begin;

update public.cafe_settings set stars_needed = 5, star_min_order = 499, drink_min_order = 999,
  reward_low_min = 1999, reward_low_percent = 25, reward_high_min = 3999, reward_high_percent = 50 where id;

update public.order_offers set is_active = false where min_subtotal not in (999, 1999);
insert into public.order_offers (min_subtotal, percent_off, is_active)
values (999, 5, true), (1999, 10, true)
on conflict (min_subtotal) do update set percent_off = excluded.percent_off, is_active = true;

-- beverage stars join the normal stars; five together make a free treat
update public.customers
set rewards = rewards + drinks + (stars + drink_stars) / 5, stars = (stars + drink_stars) % 5, drinks = 0, drink_stars = 0
where drinks > 0 or drink_stars > 0;

-- orders placed while 029 was on (from 15 Dec 2026, 3:05 pm): their beverage star is a normal star now, so a cancel takes the right one back
update public.orders
set star_earned = true, reward_earned = reward_earned or drink_reward_earned, drink_star_earned = false, drink_reward_earned = false
where drink_star_earned and not star_earned and placed_at >= '2026-12-15 15:05:00+05:30';

-- place_customer_order: the same as 023_star-money-off.sql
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

-- cancel_order: whatever reward was used comes back as a free treat (the same as 023 made it)
do $patch$
declare
  d text;
  v_reward29 constant text := 'if v_order.used_reward and (v_order.free_dessert_id is not null or not v_order.used_drink_reward) then v_customer.rewards := v_customer.rewards + 1; end if;';
  v_drink29  constant text := 'if v_order.used_drink_reward or (v_order.free_drink_id is not null and not v_order.used_reward) then v_customer.drinks := v_customer.drinks + 1; end if;';
  v_reward23 constant text := 'if v_order.used_reward then v_customer.rewards := v_customer.rewards + 1; end if;';
  v_drink23  constant text := 'if v_order.free_drink_id is not null and not v_order.used_reward then v_customer.rewards := v_customer.rewards + 1; end if;';
begin
  select pg_get_functiondef('public.cancel_order(uuid, text)'::regprocedure) into d;
  if position(v_reward23 in d) > 0 and position(v_drink23 in d) > 0 then
    return;   -- already done
  end if;
  if position(v_reward29 in d) = 0 or position(v_drink29 in d) = 0 then
    raise exception 'cancel_order is not the 029 version: put the rewards right by hand';
  end if;
  execute replace(replace(d, v_reward29, v_reward23), v_drink29, v_drink23);
end
$patch$;

commit;

-- shows the result: one kind of star, and the offers 999 / 5 and 1999 / 10
select case when position('p_subtotal >= p_drink_min_order' in pg_get_functiondef(p.oid)) = 0 then 'one kind of star: ready' else 'still two kinds' end as stars,
       (select string_agg(min_subtotal || ' / ' || percent_off || '%', ', ' order by min_subtotal) from public.order_offers where is_active) as offers
from pg_proc p where p.proname = 'place_customer_order' and p.pronamespace = 'public'::regnamespace;
