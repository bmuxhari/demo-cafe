-- Kaapi: CGST 2.5%, SGST 2.5% and an optional 5% service charge on every new bill, bill numbers that start from 1 each day,
-- and the café's GST number for the top of the bill (Settings in the admin).
-- Also brings the café up to 12 tables (the new table gets its QR code by itself; more can be added on the Tables page).
-- Run in Supabase > SQL Editor, after 032_loyalty-rules.sql and BEFORE the new website goes live. Safe to run again.
-- The older website keeps working after it: its orders are saved with none of the three.
--
--   The percentages are CHARGES in menu-data.js; the website's server works out the amounts and this saves them.
--   Orders placed before this keep their totals. Stars and offers still go by the food and drink subtotal.
--   orders.bill_number counts 1, 2, 3... for each day (bill_date, India time). orders.order_number stays unique for good,
--   and is what orders from before this still show.

begin;

alter table public.orders add column if not exists service_charge integer not null default 0 check (service_charge >= 0);
alter table public.orders add column if not exists cgst integer not null default 0 check (cgst >= 0);
alter table public.orders add column if not exists sgst integer not null default 0 check (sgst >= 0);

alter table public.orders add column if not exists bill_date date;
alter table public.orders add column if not exists bill_number integer check (bill_number >= 1);
create unique index if not exists orders_bill_of_the_day on public.orders (bill_date, bill_number);

alter table public.orders drop constraint if exists orders_total_adds_up;
alter table public.orders add constraint orders_total_adds_up
  check (total = subtotal - drink_off - dessert_off - discount + service_charge + cgst + sgst);

-- place_customer_order: the same as 032, and three more inputs that are 0 when they are left out
drop function if exists public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text);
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

-- only the website's server may call it (as before)
revoke all on function public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text, integer, integer, integer)
  to service_role;

-- the GST number, for the top of the bill: only the owner saves it
alter table public.cafe_settings add column if not exists gst_number text
  check (gst_number is null or gst_number ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$');
create or replace function public.save_gst_number(p_gst text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_gst text := nullif(upper(btrim(coalesce(p_gst, ''))), '');
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'not_allowed' using hint = 'Only the owner can change the GST number.';
  end if;
  if v_gst is not null and v_gst !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    raise exception 'bad_gst';
  end if;
  update public.cafe_settings set gst_number = v_gst where id;
end;
$$;
revoke all on function public.save_gst_number(text) from public, anon;
grant execute on function public.save_gst_number(text) to authenticated;

-- 12 tables; a café that already has more keeps them
update public.cafe_settings set table_count = 12 where id and table_count < 12;

commit;

-- lets the website see the new inputs straight away
notify pgrst, 'reload schema';
