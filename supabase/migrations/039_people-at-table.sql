-- Kaapi: how many people are at the table, which the customer enters with each order.
-- Run in Supabase > SQL Editor, after 038_bot-and-kot-printers.sql and BEFORE the new website goes live. Safe to run again.
-- Don't run 033_gst-and-daily-bills.sql or 034_two-star-cards-again.sql after this one.
-- The older website keeps working after it: its orders are saved without a number of people.
--
--   orders.people_count   1 to 50; empty on orders from before this

begin;

alter table public.orders add column if not exists people_count integer check (people_count between 1 and 50);

-- place_customer_order: the same as 034, and one more input
drop function if exists public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text, integer, integer, integer);
CREATE OR REPLACE FUNCTION public.place_customer_order(p_customer_id uuid, p_table_number integer, p_items jsonb, p_request_key text, p_subtotal integer, p_free_drink jsonb, p_free_dessert jsonb, p_discount integer, p_discount_percent integer, p_used_reward boolean, p_has_spin boolean, p_drink_min_order integer, p_star_min_order integer, p_stars_needed integer, p_month text, p_service_charge integer DEFAULT 0, p_cgst integer DEFAULT 0, p_sgst integer DEFAULT 0, p_people_count integer DEFAULT NULL)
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
    people_count, bill_date, bill_number, customer_id, customer_name, table_number, subtotal, free_drink_id, free_drink_name, drink_off,
    free_dessert_id, free_dessert_name, dessert_off, discount, discount_percent, used_reward, used_drink_reward, service_charge, cgst, sgst, total,
    star_earned, reward_earned, drink_star_earned, drink_reward_earned, has_spin, request_key, placed_at
  ) values (
    p_people_count, v_bill_date, v_bill_number, p_customer_id, v_customer.name, p_table_number, p_subtotal, p_free_drink ->> 'id', p_free_drink ->> 'name', v_drink_off,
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

-- only the website's server may call it (as before)
revoke all on function public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text, integer, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text, integer, integer, integer, integer)
  to service_role;

commit;

-- lets the website and the admin see the new column and input straight away
notify pgrst, 'reload schema';

-- should say: ready
select case when count(*) = 1 then 'ready' else 'not finished: run this file again' end as people_at_table
from pg_proc where proname = 'place_customer_order' and pronamespace = 'public'::regnamespace;
