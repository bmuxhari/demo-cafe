-- Kaapi: Reward 1999's big order. Run in Supabase > SQL Editor, after 042_reward-always-win.sql. Safe to run again.
-- Nothing is dropped, so Supabase shouldn't warn.
--
--   Reward 1999, used on an order of ₹3,999 or more: 50% off the bill AND a spin for a free item, both.
--   Used on an order of ₹1,999 to ₹3,998: 10% off only, as before (a spin won on a bigger cart doesn't come with it).
--   reward_rules.spin_percent_off   the money off that comes with the toss or spin, on reward orders from spin_min
--                                   (Reward 1999: 50; the others 0). Changed in the admin: Offers > Rewards > Edit.
--   A toss or spin gives items only: the "50% off" prize comes off the wheel, and a "50% off" already won and not
--   used yet is cleared (that customer spins again, for an item, and gets the 50% off as well).

begin;

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reward_rules' and column_name = 'spin_percent_off') then
    alter table public.reward_rules add column spin_percent_off integer not null default 0 check (spin_percent_off between 0 and 90);
    update public.reward_rules set spin_percent_off = 50 where id = 'r1999';   -- only the first time: after that the admin sets it
  end if;
end $$;

delete from public.reward_prizes where kind = 'percent';
update public.customer_rewards set prize = null where prize ->> 'kind' = 'percent';

CREATE OR REPLACE FUNCTION public.place_customer_order(p_customer_id uuid, p_table_number integer, p_items jsonb, p_request_key text, p_subtotal integer, p_free_drink jsonb, p_free_dessert jsonb, p_discount integer, p_discount_percent integer, p_used_reward boolean, p_has_spin boolean, p_drink_min_order integer, p_star_min_order integer, p_stars_needed integer, p_month text, p_service_charge integer DEFAULT 0, p_cgst integer DEFAULT 0, p_sgst integer DEFAULT 0, p_people_count integer DEFAULT NULL, p_reward jsonb DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_now          timestamptz := now();
  v_today        date := (now() at time zone 'Asia/Kolkata')::date;
  v_customer     public.customers%rowtype;
  v_order_id     uuid;
  v_bill_number  integer;
  v_rule         public.reward_rules%rowtype;     -- the reward this order's size falls in
  v_first        public.reward_rules%rowtype;
  v_row          public.customer_rewards%rowtype; -- the customer's stars for v_rule
  v_has_row      boolean := false;
  v_use          text := nullif(p_reward ->> 'rule', '');
  v_off          integer := coalesce((p_reward ->> 'off')::integer, 0);
  v_saved        jsonb;
  v_start        timestamptz;
  v_end          timestamptz;
  v_star_rule    text;
  v_star_start   timestamptz;
  v_ready_earned boolean := false;
  v_below_spin   boolean;
  v_total        integer := p_subtotal - p_discount + p_service_charge + p_cgst + p_sgst;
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

  -- the reward this order's size falls in (none below the smallest, or if that reward is switched off)
  select * into v_rule from public.reward_rules
  where id <> 'first' and is_on and p_subtotal >= min_subtotal and (max_subtotal is null or p_subtotal <= max_subtotal)
  order by min_subtotal desc limit 1;
  if v_rule.id is not null then
    select * into v_row from public.customer_rewards where customer_id = p_customer_id and rule_id = v_rule.id for update;
    v_has_row := found;
    if not v_has_row then
      v_row.customer_id := p_customer_id; v_row.rule_id := v_rule.id; v_row.stars := 0; v_row.is_ready := false;
    elsif v_row.ends_at is not null and v_row.ends_at <= v_now then
      -- its month is over: the stars and any reward not used are gone
      v_row.stars := 0; v_row.is_ready := false; v_row.started_at := null; v_row.ends_at := null; v_row.prize := null;
    end if;
  end if;

  -- a reward ready in this range: the order uses it, or keeps it for later ("Not now": no star, the reward waits).
  -- Below spin_min (Reward 1999 under ₹3,999) it gives only its percent_off, never the item or the extra money off
  -- of a spin won on a bigger cart. From spin_min, the spin comes first; then its item, with spin_percent_off as well.
  -- Once the spin is won, an order in that part of the range has to use it.
  if v_rule.id is not null and v_row.is_ready then
    v_below_spin := v_rule.spin_min is not null and p_subtotal < v_rule.spin_min;
    if v_use is null then
      if v_row.prize is not null and not v_below_spin then
        raise exception 'reward_changed';                              -- won already: it goes on this order
      end if;
    elsif v_use is distinct from v_rule.id then
      raise exception 'reward_changed';
    elsif v_below_spin then
      if (p_reward -> 'prize' ->> 'id') is not null or (p_reward -> 'prize' -> 'item') is not null
         or coalesce((p_reward -> 'prize' ->> 'percent')::integer, -1) <> v_rule.percent_off or p_discount_percent <> v_rule.percent_off then
        raise exception 'reward_changed';
      end if;
    elsif v_row.prize is null then
      raise exception 'spin_first';                                    -- the toss or spin comes before the order
    elsif (p_reward -> 'prize' ->> 'id') is distinct from (v_row.prize ->> 'id') then
      raise exception 'reward_changed';
    elsif coalesce(v_row.prize ->> 'kind', '') <> 'percent' and p_discount_percent <> v_rule.spin_percent_off then
      raise exception 'reward_changed';                                -- the money off that comes with the spin
    end if;
  elsif v_use is not null and v_use <> 'first' then
    raise exception 'reward_changed';
  end if;

  -- the first-order offer: only on the customer's very first order, of the offer's size or more
  if v_use = 'first' then
    select * into v_first from public.reward_rules where id = 'first' and is_on;
    if not found or p_subtotal < v_first.min_subtotal
       or exists (select 1 from public.orders where customer_id = p_customer_id and placed_at is not null and status <> 'cancelled') then
      raise exception 'reward_changed';
    end if;
    if (p_reward -> 'prize' ->> 'kind') = 'percent' and (p_reward -> 'prize' ->> 'id') is null then
      if coalesce((p_reward -> 'prize' ->> 'percent')::integer, -1) <> v_first.percent_off then
        raise exception 'reward_changed';
      end if;
    else
      select prize into v_saved from public.customer_rewards where customer_id = p_customer_id and rule_id = 'first';
      if v_saved is null then
        raise exception 'spin_first';
      end if;
      if (p_reward -> 'prize' ->> 'id') is distinct from (v_saved ->> 'id') then
        raise exception 'reward_changed';
      end if;
    end if;
    v_saved := null;
  end if;

  if v_use is not null and v_use <> 'first' then
    -- the reward is used: it starts again from no stars, and the next star starts a new month
    v_saved := to_jsonb(v_row) - 'customer_id' - 'rule_id' - 'updated_at';
    v_start := v_row.started_at; v_end := v_row.ends_at;
    v_row.stars := 0; v_row.is_ready := false; v_row.started_at := null; v_row.ends_at := null; v_row.prize := null;
  elsif v_rule.id is not null and not v_row.is_ready then
    -- one star, for this range only
    if v_row.started_at is null then
      v_row.started_at := v_now;
      v_row.ends_at := ((v_today + make_interval(months => v_rule.valid_months))::date + 1)::timestamp at time zone 'Asia/Kolkata';
    end if;
    v_row.stars := v_row.stars + 1;
    v_star_rule := v_rule.id; v_star_start := v_row.started_at;
    if v_row.stars >= v_rule.stars_needed then
      v_row.stars := v_rule.stars_needed; v_row.is_ready := true; v_ready_earned := true;
    end if;
  end if;

  if v_rule.id is not null then
    insert into public.customer_rewards (customer_id, rule_id, stars, is_ready, started_at, ends_at, prize, updated_at)
    values (p_customer_id, v_rule.id, v_row.stars, v_row.is_ready, v_row.started_at, v_row.ends_at, v_row.prize, v_now)
    on conflict (customer_id, rule_id) do update
      set stars = excluded.stars, is_ready = excluded.is_ready, started_at = excluded.started_at,
          ends_at = excluded.ends_at, prize = excluded.prize, updated_at = excluded.updated_at;
  end if;

  -- the next bill number of the day; two orders at the same moment wait for each other here, so no number is used twice
  perform pg_advisory_xact_lock(hashtext('kaapi-bill-number'));
  select coalesce(max(bill_number), 0) + 1 into v_bill_number from public.orders where bill_date = v_today;

  insert into public.orders (
    people_count, bill_date, bill_number, customer_id, customer_name, table_number, subtotal, drink_off, dessert_off,
    discount, discount_percent, used_reward, used_drink_reward, service_charge, cgst, sgst, total,
    star_earned, reward_earned, drink_star_earned, drink_reward_earned, has_spin, request_key, placed_at,
    star_rule, star_window_start, reward_ready_earned, reward_rule, reward_prize, reward_off, reward_saved, reward_started_at, reward_ends_at
  ) values (
    p_people_count, v_today, v_bill_number, p_customer_id, v_customer.name, p_table_number, p_subtotal, 0, 0,
    p_discount, p_discount_percent, v_use is not null, false, p_service_charge, p_cgst, p_sgst, v_total,
    false, false, false, false, false, p_request_key, v_now,
    v_star_rule, v_star_start, v_ready_earned, v_use, case when v_use is not null then p_reward -> 'prize' end, case when v_use is not null then v_off else 0 end, v_saved, v_start, v_end
  )
  returning id into v_order_id;

  insert into public.order_items (order_id, menu_item_id, item_name, unit_price, quantity)
  select v_order_id, item ->> 'id', item ->> 'name', (item ->> 'price')::integer, (item ->> 'qty')::integer
  from jsonb_array_elements(p_items) with ordinality as list (item, position)
  order by position;

  return v_order_id;
end;
$function$;

revoke all on function public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text, integer, integer, integer, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text, integer, integer, integer, integer, jsonb)
  to service_role;

commit;

notify pgrst, 'reload schema';

-- should say: ready
select case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reward_rules' and column_name = 'spin_percent_off')
             and position('spin_percent_off' in pg_get_functiondef('public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text, integer, integer, integer, integer, jsonb)'::regprocedure)) > 0
            then 'ready' else 'not finished: run this file again' end as reward_1999_bonus;
