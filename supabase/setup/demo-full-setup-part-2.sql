-- Demo Cafe: new Supabase project, PART 2 of 2 (migrations 015_item-add-ons.sql to 051_one-bill-per-table.sql, 40 files).
-- Run ONLY after part 1 AND after the starting menu is loaded (npm run supabase:seed-menu):
-- 015 copies each category's add-ons onto the items, and 031 adds two dishes to the pide and pasta sections.
-- Supabase > SQL Editor > New query > paste ALL of this file > Run.


-- ============================== 015_item-add-ons.sql ==============================

-- 013: each menu item has its own add-on list (admin > Menu > Edit item > Add-ons).
--
-- Before: add-ons came from the item's category (menu_add_on_rules), e.g. every Mocktail got whipped cream and ice cream.
-- Now: every item has its own list here, and may charge its own price for an add-on.
--   price null  = the add-on's own price (menu_items.price of the add-on), the same on every product
--   price set   = this product only, e.g. Whipped Cream ₹40 on shakes while it's ₹35 elsewhere
-- menu_add_on_rules stays: it is the starting list for a NEW item in that category.
-- menu_items.has_add_ons (011) still switches all of an item's add-ons off without losing the list.
--
-- Run once in Supabase > SQL Editor. Safe to run again (it only fills the lists the first time).

create table if not exists public.menu_item_add_ons (
  item_id         text not null references public.menu_items (id) on update cascade on delete cascade,
  add_on_item_id  text not null references public.menu_items (id) on update cascade on delete cascade,
  price           integer check (price is null or price between 0 and 20000),
  sort_order      integer not null default 0,
  primary key (item_id, add_on_item_id),
  check (item_id <> add_on_item_id)
);
create index if not exists menu_item_add_ons_add_on_idx on public.menu_item_add_ons (add_on_item_id);

-- the same access as the other menu tables (003): staff read, owners and managers change, the server does anything
revoke all on public.menu_item_add_ons from anon, authenticated;
grant all on public.menu_item_add_ons to service_role;
grant select, insert, update, delete on public.menu_item_add_ons to authenticated;
alter table public.menu_item_add_ons enable row level security;

drop policy if exists "staff read menu_item_add_ons" on public.menu_item_add_ons;
drop policy if exists "managers change menu_item_add_ons" on public.menu_item_add_ons;
drop policy if exists "managers add menu_item_add_ons" on public.menu_item_add_ons;
drop policy if exists "managers remove menu_item_add_ons" on public.menu_item_add_ons;
create policy "staff read menu_item_add_ons" on public.menu_item_add_ons for select to authenticated
  using ((select private.current_staff_role()) is not null);
create policy "managers change menu_item_add_ons" on public.menu_item_add_ons for update to authenticated
  using ((select private.current_staff_role()) in ('owner', 'manager')) with check ((select private.current_staff_role()) in ('owner', 'manager'));
create policy "managers add menu_item_add_ons" on public.menu_item_add_ons for insert to authenticated
  with check ((select private.current_staff_role()) in ('owner', 'manager'));
create policy "managers remove menu_item_add_ons" on public.menu_item_add_ons for delete to authenticated
  using ((select private.current_staff_role()) in ('owner', 'manager'));

-- Day one: every item gets the add-ons its category gives today, so customers see no change.
-- Only when the table is still empty, so running this again never undoes the admin's choices.
insert into public.menu_item_add_ons (item_id, add_on_item_id, sort_order)
select i.id, r.add_on_item_id, r.sort_order
from public.menu_items i
join public.menu_add_on_rules r on r.category_id = i.category_id
where i.id <> r.add_on_item_id
  and not exists (select 1 from public.menu_item_add_ons)
on conflict do nothing;


-- ============================== 016_menu-photos-storage.sql ==============================

-- Menu photos uploaded in the admin (Menu > Edit item > 3 Photo > Upload photo).
-- The admin crops and filters the photo in the browser, turns it into WebP, and puts it in the
-- Supabase Storage bucket "menu-photos". menu_items.photo_path then holds the photo's full https link
-- (older items keep a path under public/images, e.g. 'menu/latte.jpg').
--
-- Who can do what:
--   * anyone (customers too) can view the photos: the bucket is public, so its links work without a login
--   * owners and managers upload and remove them; every staff member can list them
--   * WebP only, at most 2 MB a photo (the admin makes ~1200 × 900 photos of about 100-250 KB)
-- Safe to run again.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('menu-photos', 'menu-photos', true, 2097152, array['image/webp'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "staff see menu photos" on storage.objects;
drop policy if exists "managers upload menu photos" on storage.objects;
drop policy if exists "managers remove menu photos" on storage.objects;

create policy "staff see menu photos" on storage.objects for select to authenticated
  using (bucket_id = 'menu-photos' and (select private.current_staff_role()) is not null);
create policy "managers upload menu photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'menu-photos' and (select private.current_staff_role()) in ('owner', 'manager'));
create policy "managers remove menu photos" on storage.objects for delete to authenticated
  using (bucket_id = 'menu-photos' and (select private.current_staff_role()) in ('owner', 'manager'));
-- No update policy: a changed photo is always a new file (new name), so old links never show a stale picture.


-- ============================== 017_product-codes.sql ==============================

-- Product ID for every menu item: SC-001, SC-002 … (admin > Menu > Edit item > Item details > Product ID).
--   * every item there today gets one, in menu order (category order, then the item's place in it)
--   * a new item gets the next number by itself; numbers are never reused, even after an item is removed
--   * it never changes: the admin shows it read-only and the database keeps the old one on any update
-- menu_items.id ("espresso", "iced-mocha") stays the key that orders and add-ons use; product_code is the
-- short number people read on screens and bills. Safe to run again.

alter table public.menu_items add column if not exists product_code text;

create sequence if not exists private.menu_product_code_seq;

-- 1. today's items, in menu order (only those without one yet)
with numbered as (
  select i.id,
         (select coalesce(max(substring(product_code from 4)::int), 0) from public.menu_items where product_code ~ '^SC-\d+$')
           + row_number() over (order by c.sort_order nulls last, i.sort_order, i.id) as n
  from public.menu_items i
  left join public.menu_categories c on c.id = i.category_id
  where i.product_code is null
)
update public.menu_items i
set product_code = 'SC-' || case when numbered.n < 1000 then lpad(numbered.n::text, 3, '0') else numbered.n::text end
from numbered
where numbered.id = i.id;

-- 2. the counter carries on after the highest number given out
select setval('private.menu_product_code_seq',
  greatest(1, (select coalesce(max(substring(product_code from 4)::int), 0) from public.menu_items where product_code ~ '^SC-\d+$')),
  (select count(*) > 0 from public.menu_items where product_code ~ '^SC-\d+$'));

-- 3. new items get the next number; an update never changes it
create or replace function private.keep_product_code() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n bigint;
begin
  if tg_op = 'UPDATE' and old.product_code is not null then
    new.product_code := old.product_code;
  elsif new.product_code is null then
    n := nextval('private.menu_product_code_seq');
    new.product_code := 'SC-' || case when n < 1000 then lpad(n::text, 3, '0') else n::text end;
  end if;
  return new;
end $$;
revoke all on function private.keep_product_code() from public, anon, authenticated;

drop trigger if exists menu_items_product_code on public.menu_items;
create trigger menu_items_product_code before insert or update on public.menu_items
  for each row execute function private.keep_product_code();

alter table public.menu_items alter column product_code set not null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'menu_items_product_code_key') then
    alter table public.menu_items add constraint menu_items_product_code_key unique (product_code);
  end if;
end $$;


-- ============================== 018_product-stock.sql ==============================

-- Stock for menu items (admin > Menu > Edit item > 2 Price and stock).
--
-- Each item can track its own stock, or not (track_stock off = it works as before: Available / Sold out by hand).
--   stock_unit       l, kg, g, mg (an amount), or piece, packet (whole numbers)
--   stock_left       how much is left, in that unit                       e.g. 10   (litres of milk)
--   stock_per_order  how much one of this item uses, in the same unit     e.g. 1    (litre)  -> 10 orders
--   low_stock_at     at or below this it is "low stock" ("Only 4 left")   e.g. 4
-- At less than one order's worth it is "out of stock": customers see it but can't order it.
--
-- The database itself takes the stock off when an order's items are saved (trigger on order_items, inside
-- place_customer_order's one safe step). Each item row is locked while that happens, so when 5 customers order the
-- last 4, the first 4 orders go through and the 5th is refused with 'out_of_stock' (nothing of it is saved).
-- An add-on line ('latte~ice-cream') uses the add-on's own stock (Ice Cream).
-- A cancelled order (cancel_order, 014) gets its stock added back.
-- Safe to run again.

alter table public.menu_items
  add column if not exists track_stock     boolean       not null default false,
  add column if not exists stock_unit      text          not null default 'piece',
  add column if not exists stock_left      numeric(12,3) not null default 0,
  add column if not exists stock_per_order numeric(12,3) not null default 1,
  add column if not exists low_stock_at    numeric(12,3) not null default 0;

alter table public.menu_items drop constraint if exists menu_items_stock_unit_check;
alter table public.menu_items add constraint menu_items_stock_unit_check
  check (stock_unit in ('l', 'kg', 'g', 'mg', 'piece', 'packet'));
alter table public.menu_items drop constraint if exists menu_items_stock_amounts_check;
alter table public.menu_items add constraint menu_items_stock_amounts_check
  check (stock_left >= 0 and stock_left <= 1000000
     and stock_per_order > 0 and stock_per_order <= 100000
     and low_stock_at >= 0 and low_stock_at <= 1000000);
alter table public.menu_items drop constraint if exists menu_items_stock_whole_check;
alter table public.menu_items add constraint menu_items_stock_whole_check
  check (stock_unit not in ('piece', 'packet')
     or (stock_left = trunc(stock_left) and stock_per_order = trunc(stock_per_order) and low_stock_at = trunc(low_stock_at)));

-- what each order line took, so a cancel puts back exactly that (even if the item's settings change later)
alter table public.order_items
  add column if not exists stock_item_id text,
  add column if not exists stock_used    numeric(12,3);

-- ---------------------------------------------------------------------------
-- Taking stock off when an order line is saved
-- ---------------------------------------------------------------------------
create or replace function private.take_order_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id   text := case when position('~' in new.menu_item_id) > 0 then split_part(new.menu_item_id, '~', 2) else new.menu_item_id end;
  v_item public.menu_items%rowtype;
  v_need numeric;
begin
  select * into v_item from public.menu_items where id = v_id for update;   -- one order at a time per item
  if not found or not v_item.track_stock then
    return new;
  end if;
  v_need := v_item.stock_per_order * new.quantity;
  if v_item.stock_left < v_need then
    raise exception 'out_of_stock'
      using detail = jsonb_build_object('id', v_id, 'name', v_item.name, 'left', floor(v_item.stock_left / v_item.stock_per_order))::text,
            hint = 'Not enough stock left for this order.';
  end if;
  update public.menu_items set stock_left = stock_left - v_need where id = v_id;
  new.stock_item_id := v_id;
  new.stock_used := v_need;
  return new;
end;
$$;
revoke all on function private.take_order_stock() from public, anon, authenticated;
drop trigger if exists order_items_take_stock on public.order_items;
create trigger order_items_take_stock before insert on public.order_items
  for each row execute function private.take_order_stock();

-- ---------------------------------------------------------------------------
-- Putting it back when an order is cancelled
-- ---------------------------------------------------------------------------
create or replace function private.return_order_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    update public.menu_items m
    set stock_left = least(m.stock_left + used.amount, 1000000)
    from (
      select stock_item_id, sum(stock_used) as amount
      from public.order_items
      where order_id = new.id and stock_item_id is not null and stock_used > 0
      group by stock_item_id
    ) used
    where m.id = used.stock_item_id;
  end if;
  return new;
end;
$$;
revoke all on function private.return_order_stock() from public, anon, authenticated;
drop trigger if exists orders_return_stock on public.orders;
create trigger orders_return_stock after update of status on public.orders
  for each row execute function private.return_order_stock();


-- ============================== 019_weekly-wheel.sql ==============================

-- The treat wheel now shows 6 treats a week, picked from all the active treats, and swaps them every
-- Monday at midnight (India time). The site works this out itself (wheelPrizes in menu-data.js);
-- this only adds more treats so the weeks differ. Existing treats keep their settings.
-- Run once in Supabase > SQL Editor, after 018_product-stock.sql.

begin;

insert into public.wheel_prizes (name, photo_item_id, is_active, sort_order)
select v.name, (select id from public.menu_items where id = v.photo), true, v.sort_order
from (values
  ('Waffle',       'waffle',               8),
  ('Pancakes',     'pancake',              9),
  ('French fries', 'classic-french-fries', 10),
  ('Garlic bread', 'cheesy-garlic-bread',  11),
  ('Hash brown',   'hash-brown',           12)
) as v(name, photo, sort_order)
on conflict (name) do update set is_active = true;

commit;


-- ============================== 020_dessert-stars.sql ==============================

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


-- ============================== 021_weekday-specials.sql ==============================

-- Kaapi: Monday and Wednesday specials. SWITCHED OFF FOR NOW: nothing to run.
-- (Kept so the numbers after it stay in order. When the specials come back, this will add Chat Pizza
--  and Basil Pasta to the menu; see SPECIALS in menu-data.js.)

select 1;


-- ============================== 022_five-points.sql ==============================

-- Kaapi: loyalty points now need 5 stars, not 6.
--   Each order of ₹499 or more earns a dessert star; after 5, the 6th order of ₹499 or more gets
--   a brownie, cookie or croissant free.
--   Each order of ₹599 or more earns a drink star (and a dessert star); after 5, the 6th order of
--   ₹599 or more gets any beverage free.
-- Run once in Supabase > SQL Editor, after 020_dessert-stars.sql (021 is switched off: nothing to run).
-- (The owner can change these later in admin > Offers > Star rewards.)
-- Customers who already have 5 stars this month get their reward when they next order.

update public.cafe_settings set stars_needed = 5, star_min_order = 499, drink_min_order = 599 where id;


-- ============================== 023_star-money-off.sql ==============================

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


-- ============================== 024_staff-settings-refunds.sql ==============================

-- Kaapi: the last sample pages of the admin move to real data.
--   Staff: a phone number for each person, and there is always at least one active owner.
--   Roles & permissions: which admin pages each role can see (the owner sees everything).
--   Settings: the café's name, phone, address and map link (shown on the customer site) and the kitchen screen PIN.
--   Refunds & complaints: problems written down against an order, refunded or closed by the owner.
-- Run once in Supabase > SQL Editor, after 014_order-cancel.sql.

begin;

create extension if not exists pgcrypto with schema extensions;   -- for the kitchen PIN's hash

-- ---------------------------------------------------------------------------
-- Staff: an optional mobile number; and the café can never be left without an active owner
-- ---------------------------------------------------------------------------
alter table public.staff_members
  add column if not exists phone text check (phone is null or phone ~ '^[6-9][0-9]{9}$');

create or replace function private.keep_an_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stops_being_owner boolean;
begin
  if tg_op = 'DELETE' then
    v_stops_being_owner := true;
  else
    v_stops_being_owner := new.role <> 'owner' or not new.is_active;
  end if;
  if old.role = 'owner' and old.is_active and v_stops_being_owner
     and not exists (select 1 from public.staff_members where role = 'owner' and is_active and user_id <> old.user_id) then
    raise exception 'last_owner' using hint = 'The café needs at least one owner who can log in.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function private.keep_an_owner() from public, anon, authenticated;
drop trigger if exists staff_members_keep_an_owner on public.staff_members;
create trigger staff_members_keep_an_owner before update or delete on public.staff_members
  for each row execute function private.keep_an_owner();

-- ---------------------------------------------------------------------------
-- Roles & permissions: the admin pages each role can see. The owner sees every page and isn't listed.
-- Staff, Roles & permissions and Settings are for the owner only, whatever this says.
-- ---------------------------------------------------------------------------
create table if not exists public.role_page_access (
  role     text not null check (role in ('manager', 'cashier', 'kitchen')),
  page     text not null check (page in ('dashboard', 'live-orders', 'tables', 'payments', 'refunds', 'menu', 'offers', 'customers', 'reports')),
  can_see  boolean not null,
  primary key (role, page)
);
insert into public.role_page_access (role, page, can_see)
select r.role, p.page,
  case r.role
    when 'manager' then true
    when 'cashier' then p.page in ('dashboard', 'live-orders', 'tables', 'payments', 'refunds', 'menu')
    else p.page in ('live-orders', 'menu')
  end
from (values ('manager'), ('cashier'), ('kitchen')) as r (role),
     (values ('dashboard'), ('live-orders'), ('tables'), ('payments'), ('refunds'), ('menu'), ('offers'), ('customers'), ('reports')) as p (page)
on conflict (role, page) do nothing;

alter table public.role_page_access enable row level security;
revoke all on public.role_page_access from anon, authenticated;
grant all on public.role_page_access to service_role;
grant select, update on public.role_page_access to authenticated;
drop policy if exists "staff read page access" on public.role_page_access;
create policy "staff read page access" on public.role_page_access
  for select to authenticated using ((select private.current_staff_role()) is not null);
drop policy if exists "owners change page access" on public.role_page_access;
create policy "owners change page access" on public.role_page_access
  for update to authenticated
  using ((select private.current_staff_role()) = 'owner')
  with check ((select private.current_staff_role()) = 'owner');

-- ---------------------------------------------------------------------------
-- Settings: the café's details for the customer site (contact, address, map)
-- ---------------------------------------------------------------------------
alter table public.cafe_settings
  add column if not exists cafe_name    text check (char_length(cafe_name) between 1 and 60),
  add column if not exists cafe_phone   text check (cafe_phone ~ '^[6-9][0-9]{9}$'),
  add column if not exists cafe_address text check (char_length(cafe_address) between 5 and 200),
  add column if not exists maps_link    text check (maps_link is null or maps_link ~ '^https://\S+$');
update public.cafe_settings set
  cafe_name = coalesce(cafe_name, 'Demo Cafe'),
  cafe_phone = coalesce(cafe_phone, '9000000000'),
  cafe_address = coalesce(cafe_address, '123 Demo Street, MG Road, Bengaluru 560001'),
  maps_link = coalesce(maps_link, 'https://maps.google.com/?q=MG+Road,+Bengaluru')
where id;

-- only the owner saves them (managers can change the menu rules in this row, but not the café's details)
create or replace function public.save_cafe_details(p_name text, p_phone text, p_address text, p_maps_link text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'not_allowed' using hint = 'Only the owner can change the café''s details.';
  end if;
  update public.cafe_settings set
    cafe_name = btrim(p_name), cafe_phone = p_phone, cafe_address = btrim(p_address), maps_link = nullif(btrim(coalesce(p_maps_link, '')), '')
  where id;
end;
$$;
revoke all on function public.save_cafe_details(text, text, text, text) from public, anon;
grant execute on function public.save_cafe_details(text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- The kitchen screen PIN: kept as a salted hash that only the server can read. Until one is saved here,
-- the KITCHEN_PIN setting on the server is used.
-- ---------------------------------------------------------------------------
create table if not exists public.kitchen_pin (
  id          boolean primary key default true check (id),   -- one row only
  salt        text not null,
  pin_hash    text not null,                                 -- sha256 of salt || PIN, hex
  changed_at  timestamptz not null default now(),
  changed_by  uuid references auth.users (id) on delete set null
);
alter table public.kitchen_pin enable row level security;   -- no rules: only the server (service_role) reads it
revoke all on public.kitchen_pin from anon, authenticated;
grant all on public.kitchen_pin to service_role;

create or replace function public.set_kitchen_pin(p_pin text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_salt text := encode(extensions.gen_random_bytes(16), 'hex');
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'not_allowed' using hint = 'Only the owner can change the kitchen PIN.';
  end if;
  if p_pin !~ '^[0-9]{4,6}$' then
    raise exception 'bad_pin' using hint = 'Use 4 to 6 numbers.';
  end if;
  insert into public.kitchen_pin (id, salt, pin_hash, changed_at, changed_by)
  values (true, v_salt, encode(extensions.digest(v_salt || p_pin, 'sha256'), 'hex'), now(), auth.uid())
  on conflict (id) do update set salt = excluded.salt, pin_hash = excluded.pin_hash, changed_at = now(), changed_by = auth.uid();
end;
$$;
revoke all on function public.set_kitchen_pin(text) from public, anon;
grant execute on function public.set_kitchen_pin(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Refunds & complaints: written down by the owner, a manager or a cashier against a paid order;
-- refunded (money given back, how) or closed without a refund by the owner. Sales stay as billed;
-- Reports shows the money given back on its own.
-- ---------------------------------------------------------------------------
create table if not exists public.order_complaints (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null references public.orders (id) on delete cascade,
  reason            text not null check (reason in ('Item ran out', 'Wrong item', 'Food quality', 'Waited too long', 'Charged twice', 'Other')),
  note              text not null check (char_length(note) between 1 and 200),
  amount_asked      integer not null default 0 check (amount_asked >= 0),
  status            text not null default 'open' check (status in ('open', 'refunded', 'closed')),
  refunded_amount   integer not null default 0 check (refunded_amount >= 0),
  refund_method     text check (refund_method in ('UPI', 'Cash', 'Card')),
  close_note        text check (close_note is null or char_length(close_note) between 1 and 200),
  created_by        uuid references auth.users (id) on delete set null,
  created_by_name   text,
  created_at        timestamptz not null default now(),
  resolved_by       uuid references auth.users (id) on delete set null,
  resolved_by_name  text,
  resolved_at       timestamptz,
  check ((status = 'refunded') = (refunded_amount > 0 and refund_method is not null)),
  check ((status = 'open') = (resolved_at is null))
);
create index if not exists order_complaints_order_idx on public.order_complaints (order_id);
create index if not exists order_complaints_resolved_idx on public.order_complaints (resolved_at);

alter table public.order_complaints enable row level security;
revoke all on public.order_complaints from anon, authenticated;
grant all on public.order_complaints to service_role;
grant select on public.order_complaints to authenticated;   -- changes only through the functions below
drop policy if exists "staff see complaints" on public.order_complaints;
create policy "staff see complaints" on public.order_complaints
  for select to authenticated using ((select private.current_staff_role()) is not null);

-- what is still left to give back on an order (its bill less what was refunded already)
create or replace function private.refundable_left(p_order_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select o.total - coalesce((select sum(c.refunded_amount) from public.order_complaints c where c.order_id = o.id), 0)::integer
  from public.orders o where o.id = p_order_id;
$$;
revoke all on function private.refundable_left(uuid) from public, anon, authenticated;

create or replace function public.add_complaint(p_order_id uuid, p_reason text, p_note text, p_amount_asked integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_id    uuid;
begin
  if private.current_staff_role() is null or private.current_staff_role() not in ('owner', 'manager', 'cashier') then
    raise exception 'not_allowed' using hint = 'The owner, a manager or a cashier writes complaints down.';
  end if;
  select * into v_order from public.orders where id = p_order_id and placed_at is not null;
  if not found then raise exception 'order_not_found'; end if;
  if v_order.status = 'cancelled' then raise exception 'order_cancelled'; end if;
  if v_order.paid_at is null then raise exception 'order_not_paid' using hint = 'Fix the bill instead of refunding.'; end if;
  if coalesce(p_amount_asked, 0) < 0 or coalesce(p_amount_asked, 0) > private.refundable_left(p_order_id) then
    raise exception 'amount_too_big';
  end if;
  insert into public.order_complaints (order_id, reason, note, amount_asked, created_by, created_by_name)
  values (p_order_id, p_reason, btrim(p_note), coalesce(p_amount_asked, 0), auth.uid(),
          (select full_name from public.staff_members where user_id = auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.add_complaint(uuid, text, text, integer) from public, anon;
grant execute on function public.add_complaint(uuid, text, text, integer) to authenticated;

create or replace function public.refund_complaint(p_complaint_id uuid, p_amount integer, p_method text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_complaint public.order_complaints%rowtype;
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'not_allowed' using hint = 'Only the owner gives refunds.';
  end if;
  select * into v_complaint from public.order_complaints where id = p_complaint_id for update;
  if not found then raise exception 'complaint_not_found'; end if;
  if v_complaint.status <> 'open' then raise exception 'already_resolved'; end if;
  perform 1 from public.orders where id = v_complaint.order_id for update;   -- one refund at a time on an order
  if p_amount is null or p_amount < 1 or p_amount > private.refundable_left(v_complaint.order_id) then
    raise exception 'amount_too_big';
  end if;
  update public.order_complaints set
    status = 'refunded', refunded_amount = p_amount, refund_method = p_method,
    resolved_by = auth.uid(), resolved_by_name = (select full_name from public.staff_members where user_id = auth.uid()), resolved_at = now()
  where id = p_complaint_id;
end;
$$;
revoke all on function public.refund_complaint(uuid, integer, text) from public, anon;
grant execute on function public.refund_complaint(uuid, integer, text) to authenticated;

create or replace function public.close_complaint(p_complaint_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'not_allowed' using hint = 'Only the owner closes complaints.';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) < 1 then raise exception 'note_needed'; end if;
  update public.order_complaints set
    status = 'closed', close_note = btrim(p_note),
    resolved_by = auth.uid(), resolved_by_name = (select full_name from public.staff_members where user_id = auth.uid()), resolved_at = now()
  where id = p_complaint_id and status = 'open';
  if not found then raise exception 'already_resolved'; end if;
end;
$$;
revoke all on function public.close_complaint(uuid, text) from public, anon;
grant execute on function public.close_complaint(uuid, text) to authenticated;

commit;


-- ============================== 025_order-seen.sql ==============================

-- Kaapi: orders no longer move through steps (preparing, ready, served). A new order is "new" until someone on the staff
-- opens it in Live orders; then it is "seen" for everybody. The Live orders item in the admin sidebar shows how many are new.
-- Run once in Supabase > SQL Editor, after 024_staff-settings-refunds.sql.

begin;

-- when it was first opened, and by whom (the name is kept, so it still shows if that staff login is removed)
alter table public.orders
  add column if not exists seen_at      timestamptz,
  add column if not exists seen_by_name text;

-- every order placed before today counts as seen already, so the badge starts at nothing new
update public.orders
set seen_at = coalesce(placed_at, now())
where seen_at is null and placed_at is not null;

-- the new-order count: placed, not cancelled, not opened yet
create index if not exists orders_unseen_idx on public.orders (placed_at)
  where seen_at is null and placed_at is not null;

-- ---------------------------------------------------------------------------
-- mark_order_seen: any active staff login. Only the first opening counts; later ones change nothing.
-- Returns true if this call marked it.
-- ---------------------------------------------------------------------------
create or replace function public.mark_order_seen(p_order_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.current_staff_role();
  v_name text;
begin
  if v_role is null then
    raise exception 'not_allowed' using hint = 'Only staff can open orders.';
  end if;
  select full_name into v_name from public.staff_members where user_id = auth.uid();
  update public.orders
  set seen_at = now(), seen_by_name = v_name
  where id = p_order_id and placed_at is not null and seen_at is null;
  return found;
end;
$$;
revoke all on function public.mark_order_seen(uuid) from public, anon;
grant execute on function public.mark_order_seen(uuid) to authenticated;

commit;


-- ============================== 026_qr-sticker-note.sql ==============================

-- Kaapi: the offers printed on every table's QR sticker (loyalty rewards, big order offers, the weekly special).
-- The owner edits the text in Settings; the Tables page prints it beside each QR. Plain text:
--   a blank line starts a new block, the first line of a block is its heading, a line starting with "- " is a bullet.
-- Run once in Supabase > SQL Editor, after 025_order-seen.sql.

begin;

alter table public.cafe_settings
  add column if not exists sticker_note text check (char_length(sticker_note) <= 1200);

-- the wording agreed for the first stickers
update public.cafe_settings set sticker_note = $note$Loyalty rewards
- Spend ₹499 or more on an order five times in a month, and your next order of ₹499 or more earns you a free brownie, croissant or cookie. The visits don't have to be in a row.
- If that order is ₹999 or more, you get a free beverage instead.
- On that same order, get a flat 25% off on a bill of ₹1,999 or more, or a flat 50% off on a bill of ₹3,999 or more.$note$
where id and sticker_note is null;

-- only the owner saves it, like the café's other details (an empty text means no offers on the sticker)
create or replace function public.save_sticker_note(p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'not_allowed' using hint = 'Only the owner can change the sticker text.';
  end if;
  if char_length(coalesce(p_note, '')) > 1200 then
    raise exception 'note_too_long' using hint = 'Keep the sticker text under 1,200 letters.';
  end if;
  update public.cafe_settings set sticker_note = nullif(btrim(coalesce(p_note, '')), '') where id;
end;
$$;
revoke all on function public.save_sticker_note(text) from public, anon;
grant execute on function public.save_sticker_note(text) to authenticated;

commit;


-- ============================== 027_qr-ordering.sql ==============================

-- Ordering by table QR only (admin > Settings > Website ordering, admin > Tables > QR stickers).
--
--   cafe_settings.web_ordering
--     on  = anyone can order on the website (choose a table), as before
--     off = the website only shows the menu and the customer's order history; an order needs the table's QR,
--           whose link carries the table's secret code: orders.html?table=10&key=<qr_key>
--   It starts ON, so the stickers printed before this keep working. The owner prints the new stickers
--   (with codes), pastes them on the tables, and then turns website ordering off. Only the owner can switch it.
--
--   public.table_qr_keys: one secret code per table number. Every table gets one here, and a table added later
--   gets one by itself. The server checks it when an order is placed (server/api.js).
-- Safe to run again.

alter table public.cafe_settings add column if not exists web_ordering boolean not null default true;

-- only the owner may switch website ordering (managers can still change the other settings)
create or replace function private.owner_switches_web_ordering()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.web_ordering is distinct from old.web_ordering
     and coalesce(private.current_staff_role(), 'owner') <> 'owner' then   -- null: the server or the SQL editor
    raise exception 'owner_only' using hint = 'Only the owner can switch website ordering.';
  end if;
  return new;
end;
$$;
revoke all on function private.owner_switches_web_ordering() from public, anon, authenticated;
drop trigger if exists cafe_settings_owner_web_ordering on public.cafe_settings;
create trigger cafe_settings_owner_web_ordering before update on public.cafe_settings
  for each row execute function private.owner_switches_web_ordering();

-- ---------------------------------------------------------------------------
-- A secret code for each table's QR
-- ---------------------------------------------------------------------------
create table if not exists public.table_qr_keys (
  table_number integer primary key check (table_number between 1 and 200),
  qr_key       text not null unique check (qr_key ~ '^[a-z0-9]{12}$'),
  created_at   timestamptz not null default now()
);
revoke all on public.table_qr_keys from anon, authenticated;
grant all on public.table_qr_keys to service_role;
grant select on public.table_qr_keys to authenticated;   -- staff, to print the stickers on the Tables page (policy below)
alter table public.table_qr_keys enable row level security;
drop policy if exists "managers read table_qr_keys" on public.table_qr_keys;
drop policy if exists "staff read table_qr_keys" on public.table_qr_keys;
create policy "staff read table_qr_keys" on public.table_qr_keys for select to authenticated
  using ((select private.current_staff_role()) is not null);

-- every table number up to the café's count has a code (12 random letters and digits)
create or replace function private.make_table_qr_keys()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.table_qr_keys (table_number, qr_key)
  select n, substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
  from generate_series(1, new.table_count) as n
  on conflict (table_number) do nothing;
  return new;
end;
$$;
revoke all on function private.make_table_qr_keys() from public, anon, authenticated;
drop trigger if exists cafe_settings_table_qr_keys on public.cafe_settings;
create trigger cafe_settings_table_qr_keys after insert or update of table_count on public.cafe_settings
  for each row execute function private.make_table_qr_keys();

-- today's tables
insert into public.table_qr_keys (table_number, qr_key)
select n, substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
from public.cafe_settings, generate_series(1, table_count) as n
on conflict (table_number) do nothing;


-- ============================== 028_wheel-treat-stock.sql ==============================

-- The treat wheel uses stock: winning a treat takes one order's worth off its product's stock, like ordering it does.
-- Run once in Supabase > SQL Editor, after 027_qr-ordering.sql.
--
--   The treat's product is wheel_prizes.photo_item_id. Only products with "track stock" on (018_product-stock.sql) change.
--   When the last one was taken a moment ago, the win is refused with 'out_of_stock' and the server (POST /api/spin)
--   picks another treat, so two customers can never win the same last one.
--   A cancelled order gets its treat's stock back, together with its items' stock.
--   Treats won before this was run aren't counted.
-- Safe to run again.

begin;

-- what the win took, so a cancel puts back exactly that (even if the product's settings change later)
alter table public.orders
  add column if not exists prize_stock_item_id text,
  add column if not exists prize_stock_used    numeric(12,3);

-- ---------------------------------------------------------------------------
-- Taking stock off when a treat is won
-- ---------------------------------------------------------------------------
create or replace function private.take_prize_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item public.menu_items%rowtype;
begin
  if old.prize is not null or new.prize is null then
    return new;   -- only the moment it is won
  end if;
  select m.* into v_item
  from public.menu_items m
  join public.wheel_prizes p on p.photo_item_id = m.id
  where p.name = new.prize
  for update of m;   -- one order or win at a time per item
  if not found or not v_item.track_stock then
    return new;
  end if;
  if v_item.stock_left < v_item.stock_per_order then
    raise exception 'out_of_stock' using hint = 'This treat has just run out.';
  end if;
  update public.menu_items set stock_left = stock_left - v_item.stock_per_order where id = v_item.id;
  new.prize_stock_item_id := v_item.id;
  new.prize_stock_used := v_item.stock_per_order;
  return new;
end;
$$;
revoke all on function private.take_prize_stock() from public, anon, authenticated;
drop trigger if exists orders_take_prize_stock on public.orders;
create trigger orders_take_prize_stock before update of prize on public.orders
  for each row execute function private.take_prize_stock();

-- ---------------------------------------------------------------------------
-- Putting it back when an order is cancelled (the same as 018, with the treat added)
-- ---------------------------------------------------------------------------
create or replace function private.return_order_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    update public.menu_items m
    set stock_left = least(m.stock_left + used.amount, 1000000)
    from (
      select took.item_id, sum(took.amount) as amount
      from (
        select stock_item_id as item_id, stock_used as amount from public.order_items where order_id = new.id
        union all
        select new.prize_stock_item_id, new.prize_stock_used
      ) took
      where took.item_id is not null and took.amount > 0
      group by took.item_id
    ) used
    where m.id = used.item_id;
  end if;
  return new;
end;
$$;
revoke all on function private.return_order_stock() from public, anon, authenticated;

commit;


-- ============================== 029_two-star-cards.sql ==============================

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


-- ============================== 030_one-star-card.sql ==============================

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


-- ============================== 031_todays-special.sql ==============================

-- Kaapi: adds Chat Pizza (₹295) and Basil Pasta (₹285) to the menu, for Today's special.
-- Run in Supabase > SQL Editor AFTER the new website is live: the website is what keeps these dishes to
-- Monday and Wednesday, 11am to 4pm (SPECIALS in menu-data.js). The older website would show them all day, every day.
-- Melanzane Parmigiana is on the menu already; its price is not changed.
-- Safe to run again: it only puts the two prices back to the ones below.

begin;

insert into public.menu_items (id, category_id, name, note, price, photo_path, is_available, sort_order)
select v.id, v.category_id, v.name, '', v.price, v.photo_path, true,
  (select coalesce(max(m.sort_order), 0) + 10 from public.menu_items m where m.category_id = v.category_id)
from (values
  ('chat-pizza',  'pide',  'Chat Pizza',  295, 'menu/chat-pizza.jpg'),
  ('basil-pasta', 'pasta', 'Basil Pasta', 285, 'menu/basil-pasta.jpg')
) as v (id, category_id, name, price, photo_path)
on conflict (id) do update set price = excluded.price, is_available = true;

-- the same add-ons as the other dishes in their category
insert into public.menu_item_add_ons (item_id, add_on_item_id, sort_order)
select i.id, r.add_on_item_id, r.sort_order
from public.menu_items i
join public.menu_add_on_rules r on r.category_id = i.category_id
where i.id in ('chat-pizza', 'basil-pasta')
on conflict do nothing;

commit;

-- shows the three dishes: all three should be listed, with "available" true
select name, price, is_available as available from public.menu_items
where id in ('melanzane-parmigiana', 'chat-pizza', 'basil-pasta') order by price;


-- ============================== 032_loyalty-rules.sql ==============================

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


-- ============================== 033_gst-and-daily-bills.sql ==============================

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


-- ============================== 033_live-changes.sql ==============================

-- Kaapi: one small number that moves whenever the orders, tables or settings change.
-- The admin pages (Live orders, the bell, Tables, Payments, Dashboard) ask for this number every few seconds and load
-- the orders again only when it has moved, so a page left open uses far less of Supabase's monthly data.
-- Run in Supabase > SQL Editor, after 032_loyalty-rules.sql. Safe to run again.
-- Until it is run, the pages refresh the way they did before.
--
-- The number moves at the very end of each save (a deferred trigger): it never shows before the order itself can be read,
-- and two orders placed together never hold each other up for longer than that last moment.
-- For later SQL files: in one begin … commit, change columns (alter table) before changing rows in the tables below.

begin;

create table if not exists public.live_changes (
  id         boolean primary key default true check (id),  -- only ever one row
  number     bigint not null default 1,
  changed_in bigint not null default 0                      -- the save that last moved it: each save moves it once
);
insert into public.live_changes (id) values (true) on conflict do nothing;

alter table public.live_changes enable row level security;
revoke all on public.live_changes from anon, authenticated;
grant all on public.live_changes to service_role;
grant select on public.live_changes to authenticated;   -- staff only (policy below); nobody changes it by hand
drop policy if exists "staff read live changes" on public.live_changes;
create policy "staff read live changes" on public.live_changes
  for select to authenticated
  using ((select private.current_staff_role()) is not null);

create or replace function private.note_live_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.live_changes
  set number = number + 1, changed_in = txid_current()
  where id and changed_in <> txid_current();
  return null;
end;
$$;
revoke all on function private.note_live_change() from public, anon, authenticated;

-- orders: placed, opened, paid, cancelled, a treat won. The kitchen printer's and the notifications' own notes don't count.
drop trigger if exists orders_live_change on public.orders;
create constraint trigger orders_live_change after insert or delete on public.orders
  deferrable initially deferred for each row execute function private.note_live_change();
drop trigger if exists orders_live_change_update on public.orders;
create constraint trigger orders_live_change_update after update on public.orders
  deferrable initially deferred for each row
  when (to_jsonb(new) - '{kot_printed_at,kot_requested_at,kot_reprint,notified_status,updated_at}'::text[]
    is distinct from to_jsonb(old) - '{kot_printed_at,kot_requested_at,kot_reprint,notified_status,updated_at}'::text[])
  execute function private.note_live_change();

drop trigger if exists order_items_live_change on public.order_items;
create constraint trigger order_items_live_change after insert or update or delete on public.order_items
  deferrable initially deferred for each row execute function private.note_live_change();

drop trigger if exists table_clearings_live_change on public.table_clearings;
create constraint trigger table_clearings_live_change after insert or update or delete on public.table_clearings
  deferrable initially deferred for each row execute function private.note_live_change();

drop trigger if exists cafe_settings_live_change on public.cafe_settings;
create constraint trigger cafe_settings_live_change after insert or update or delete on public.cafe_settings
  deferrable initially deferred for each row execute function private.note_live_change();

drop trigger if exists table_qr_keys_live_change on public.table_qr_keys;
create constraint trigger table_qr_keys_live_change after insert or update or delete on public.table_qr_keys
  deferrable initially deferred for each row execute function private.note_live_change();

commit;

-- tell the API about the new table straight away
notify pgrst, 'reload schema';

-- should say: ready
select case when count(*) = 6 then 'ready' else 'not finished: run this file again' end as live_changes
from pg_trigger where tgname like '%\_live\_change%' and not tgisinternal;


-- ============================== 034_ordering-area.sql ==============================

-- Ordering only near the café (admin > Settings > Ordering area).
--
--   cafe_settings.ordering_area_on    on = an order is taken only from a phone inside the area. Starts OFF.
--   cafe_settings.ordering_area_lat / ordering_area_lng   the middle of the area (the café), in GPS degrees
--   cafe_settings.ordering_area_meters   how far from there customers can order, 100 meters to begin with
--
--   The server (server/ordering-area.js) checks the customer's location on every order. The location isn't saved.
--   Only the owner can change these. Run in Supabase > SQL Editor, after the 033 files. Safe to run again.
--   Until it is run, the website takes orders from anywhere, as before.

begin;

alter table public.cafe_settings add column if not exists ordering_area_on boolean not null default false;
alter table public.cafe_settings add column if not exists ordering_area_lat double precision;
alter table public.cafe_settings add column if not exists ordering_area_lng double precision;
alter table public.cafe_settings add column if not exists ordering_area_meters integer not null default 100;

alter table public.cafe_settings drop constraint if exists cafe_settings_ordering_area;
alter table public.cafe_settings add constraint cafe_settings_ordering_area check (
  ordering_area_meters between 20 and 5000
  and (ordering_area_lat is null or ordering_area_lat between -90 and 90)
  and (ordering_area_lng is null or ordering_area_lng between -180 and 180)
  and (ordering_area_lat is null) = (ordering_area_lng is null)
  and (not ordering_area_on or ordering_area_lat is not null)   -- it can't be on without the café's location
);

-- only the owner may change the area (managers can still change the other settings)
create or replace function private.owner_sets_ordering_area()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.ordering_area_on, new.ordering_area_lat, new.ordering_area_lng, new.ordering_area_meters)
     is distinct from (old.ordering_area_on, old.ordering_area_lat, old.ordering_area_lng, old.ordering_area_meters)
     and coalesce(private.current_staff_role(), 'owner') <> 'owner' then   -- null: the server or the SQL editor
    raise exception 'owner_only' using hint = 'Only the owner can change the ordering area.';
  end if;
  return new;
end;
$$;
revoke all on function private.owner_sets_ordering_area() from public, anon, authenticated;
drop trigger if exists cafe_settings_owner_ordering_area on public.cafe_settings;
create trigger cafe_settings_owner_ordering_area before update on public.cafe_settings
  for each row execute function private.owner_sets_ordering_area();

commit;

-- lets the website and the admin see the new columns straight away
notify pgrst, 'reload schema';


-- ============================== 034_two-star-cards-again.sql ==============================

-- Kaapi: two separate kinds of loyalty stars again (the rules of 029), in place of the one kind of 030 and 032.
-- Run in Supabase > SQL Editor, after 033_gst-and-daily-bills.sql, together with the new website. Safe to run again.
-- Don't run 029, 030, 032 or 033_gst-and-daily-bills.sql after this one.
--
--   One star per order:  ₹499 or more earns a dessert star; ₹999 or more earns a beverage star instead.
--   Five of a kind in a month, on the next order:
--     dessert stars      a brownie, cookie or croissant free, on ₹499 or more   (customers.stars / rewards)
--     beverage stars     any one beverage free, on ₹999 or more                 (customers.drink_stars / drinks)
--     either, big order  25% off from ₹1,999, 50% off from ₹3,999, and a spin of the wheel, instead of the free item
--   Nobody loses a star: the stars so far from orders of ₹999 or more become beverage stars, the others stay dessert stars.
--   Rewards waiting stay as they are. GST, the service charge and the daily bill numbers of 033 stay too.

begin;

-- only the first time: 032 counted every star in customers.stars, and drink_stars was how many of those came from big orders
do $convert$
begin
  if position('v_customer.drink_stars >= v_customer.stars' in pg_get_functiondef((select oid from pg_proc where proname = 'place_customer_order' and pronamespace = 'public'::regnamespace))) > 0 then
    update public.customers set stars = greatest(stars - drink_stars, 0) where drink_stars > 0;
    update public.orders set star_earned = false where star_earned and drink_star_earned; -- a cancel then takes the right star back
  end if;
end
$convert$;

-- place_customer_order: the stars of 029, with the bill of 033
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

-- cancel_order: gives back the right kind of reward, and takes back the right kind of star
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
      if v_order.used_drink_reward then v_customer.drinks := v_customer.drinks + 1; end if;
      if v_order.free_dessert_id is not null or (not v_order.used_drink_reward and (v_order.used_reward or v_order.free_drink_id is not null)) then
        v_customer.rewards := v_customer.rewards + 1;   -- an order can use one of each kind
      end if;

      -- the reward it completed goes, and its star
      if v_order.reward_earned then
        if v_customer.rewards > 0 then v_customer.rewards := v_customer.rewards - 1; end if;
        if v_customer.stars_month = v_order_month then v_customer.stars := least(v_customer.stars + v_needed - 1, v_needed - 1); end if;
      elsif v_order.star_earned and v_customer.stars_month = v_order_month then
        v_customer.stars := greatest(v_customer.stars - 1, 0);
      end if;
      if v_order.drink_reward_earned then
        if v_customer.drinks > 0 then v_customer.drinks := v_customer.drinks - 1; end if;
        if v_customer.stars_month = v_order_month then v_customer.drink_stars := least(v_customer.drink_stars + v_needed - 1, v_needed - 1); end if;
      elsif v_order.drink_star_earned and v_customer.stars_month = v_order_month then
        v_customer.drink_stars := greatest(v_customer.drink_stars - 1, 0);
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

-- shows the result
select case when position('v_customer.drink_stars >= v_customer.stars' in pg_get_functiondef(oid)) = 0 and position('v_bill_number' in pg_get_functiondef(oid)) > 0 then 'two kinds of stars: ready' else 'not changed' end as loyalty
from pg_proc where proname = 'place_customer_order' and pronamespace = 'public'::regnamespace;


-- ============================== 035_kot-printers.sql ==============================

-- Kaapi: the kitchen ticket (KOT) printers are set up in the admin (Settings > Kitchen printers), as many as the café needs.
-- Run in Supabase > SQL Editor, after 033 and 034. Safe to run again. Then start the print helper in the café again
-- (npm run kot-helper) so it uses the new version.
--
--   public.kot_printers   one row per printer: its name, IP address, port and paper width, and how it is doing
--   public.kot_prints     which printer has printed which ticket. Each order prints once on EVERY printer that is on;
--                         a printer that is off or out of paper never holds up the others, and catches up once it's back
--   public.kot_helper     when the print helper in the café was last running
--   cafe_settings.kot_printing_on   all KOT printing, on or off. Orders placed while it's off don't print later
--
--   Only the owner changes the printers. The print helper (server/KitchenKotPrinter.js) writes the rest with the secret key.
--   orders.kot_printed_at is now set once every printer that is on has printed the order.

begin;

alter table public.cafe_settings add column if not exists kot_printing_on boolean not null default true;

-- the café's first printer, as it was in .env; only when the table is new, so a printer removed in the admin stays removed
create temporary table kot_first_run on commit drop as select to_regclass('public.kot_printers') is null as is_new;

create table if not exists public.kot_printers (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (char_length(btrim(name)) between 1 and 40),
  -- an address inside the café's own network (10.x, 172.16-31.x or 192.168.x)
  ip                text not null check (ip ~ '^(10(\.(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])){3}|(192\.168|172\.(1[6-9]|2[0-9]|3[01]))(\.(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])){2})$'),
  port              integer not null default 9100 check (port between 1 and 65535),
  paper_width       integer not null default 80 check (paper_width in (58, 80)),   -- mm
  is_on             boolean not null default true,
  created_at        timestamptz not null default now(),
  -- written by the print helper
  last_printed_at   timestamptz,
  problem           text,          -- why the last ticket didn't go through; empty when it's fine
  problem_at        timestamptz,
  test_requested_at timestamptz,   -- "Print a test" was pressed and hasn't been done yet
  unique (ip, port)                -- the same printer twice would print every ticket twice
);
insert into public.kot_printers (name, ip, port, paper_width)
select 'Kitchen', '192.168.88.6', 9100, 58 from kot_first_run where is_new;

create table if not exists public.kot_prints (
  order_id     uuid not null references public.orders (id) on delete cascade,
  printer_id   uuid not null references public.kot_printers (id) on delete cascade,
  requested_at timestamptz not null,               -- orders.kot_requested_at: "Reprint KOT" asks again with a new time
  claimed_at   timestamptz not null default now(), -- a helper is sending it; only one can claim it
  printed_at   timestamptz,                        -- the printer took it
  primary key (order_id, printer_id, requested_at)
);
create index if not exists kot_prints_printer_idx on public.kot_prints (printer_id);

create table if not exists public.kot_helper (
  id      boolean primary key default true check (id),
  seen_at timestamptz
);
insert into public.kot_helper (id) values (true) on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Who may do what
-- ---------------------------------------------------------------------------
alter table public.kot_printers enable row level security;
alter table public.kot_prints enable row level security;
alter table public.kot_helper enable row level security;
revoke all on public.kot_printers, public.kot_prints, public.kot_helper from anon, authenticated;
grant all on public.kot_printers, public.kot_prints, public.kot_helper to service_role;
grant select, delete on public.kot_printers to authenticated;
grant insert (name, ip, port, paper_width, is_on), update (name, ip, port, paper_width, is_on) on public.kot_printers to authenticated;

drop policy if exists "staff see kot printers" on public.kot_printers;
create policy "staff see kot printers" on public.kot_printers for select to authenticated
  using ((select private.current_staff_role()) is not null);
drop policy if exists "owner adds kot printers" on public.kot_printers;
create policy "owner adds kot printers" on public.kot_printers for insert to authenticated
  with check ((select private.current_staff_role()) = 'owner');
drop policy if exists "owner changes kot printers" on public.kot_printers;
create policy "owner changes kot printers" on public.kot_printers for update to authenticated
  using ((select private.current_staff_role()) = 'owner') with check ((select private.current_staff_role()) = 'owner');
drop policy if exists "owner removes kot printers" on public.kot_printers;
create policy "owner removes kot printers" on public.kot_printers for delete to authenticated
  using ((select private.current_staff_role()) = 'owner');

-- a printer moved to another address starts with a clean slate
create or replace function private.kot_printer_moved()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.ip, new.port) is distinct from (old.ip, old.port) then
    new.last_printed_at := null; new.problem := null; new.problem_at := null; new.test_requested_at := null;
  end if;
  return new;
end;
$$;
revoke all on function private.kot_printer_moved() from public, anon, authenticated;
drop trigger if exists kot_printers_moved on public.kot_printers;
create trigger kot_printers_moved before update on public.kot_printers
  for each row execute function private.kot_printer_moved();

-- only the owner switches KOT printing; switching it on again skips the orders placed while it was off
create or replace function private.kot_printing_switched()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kot_printing_on is distinct from old.kot_printing_on then
    if coalesce(private.current_staff_role(), 'owner') <> 'owner' then   -- null: the server or the SQL editor
      raise exception 'owner_only' using hint = 'Only the owner can switch KOT printing.';
    end if;
    if new.kot_printing_on then
      update public.orders set kot_printed_at = now(), kot_reprint = false
      where kot_printed_at is null and placed_at is not null;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.kot_printing_switched() from public, anon, authenticated;
drop trigger if exists cafe_settings_kot_printing on public.cafe_settings;
create trigger cafe_settings_kot_printing before update on public.cafe_settings
  for each row execute function private.kot_printing_switched();

-- "Print a test" in the admin: the print helper does it within a few seconds
create or replace function public.request_kot_test(p_printer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'not_allowed' using hint = 'Only the owner can test a printer.';
  end if;
  update public.kot_printers set test_requested_at = now() where id = p_printer_id;
end;
$$;
revoke all on function public.request_kot_test(uuid) from public, anon;
grant execute on function public.request_kot_test(uuid) to authenticated;

-- is the print helper running? (it checks in every 30 seconds)
create or replace function public.kot_helper_is_running()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.current_staff_role() is not null
    and coalesce((select seen_at > now() - interval '100 seconds' from public.kot_helper), false);
$$;
revoke all on function public.kot_helper_is_running() from public, anon;
grant execute on function public.kot_helper_is_running() to authenticated;

-- the helper checking in. It also frees tickets a helper was sending when it was switched off, and forgets old tests.
create or replace function public.note_kot_helper()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.kot_helper set seen_at = now() where id;
  delete from public.kot_prints where printed_at is null and claimed_at < now() - interval '2 minutes';
  update public.kot_printers set test_requested_at = null where test_requested_at < now() - interval '2 minutes';
$$;
revoke all on function public.note_kot_helper() from public, anon, authenticated;
grant execute on function public.note_kot_helper() to service_role;

commit;

-- lets the website, the admin and the print helper see the new tables straight away
notify pgrst, 'reload schema';

-- shows the printers
select name, ip, port, paper_width, is_on from public.kot_printers order by created_at;


-- ============================== 036_bill-service-charge.sql ==============================

-- Kaapi: the café takes the service charge off a bill, or puts it back, when the customer asks (admin > Payments > View bill).
--   Customers can't change it themselves any more: every new order starts with it.
--   The owner can always do it. Other roles can once the owner allows it in Roles & permissions (off for all of them to begin with).
--   Only a bill that isn't paid or cancelled can change. GST is worked out again, as it is also due on the service charge.
-- Run once in Supabase > SQL Editor, after 033_gst-and-daily-bills.sql. Safe to run again: the owner's choices are kept.

begin;

-- ---------------------------------------------------------------------------
-- Special permissions: what a role may do beyond the pages it can open. The owner may do everything and isn't listed.
-- ---------------------------------------------------------------------------
create table if not exists public.role_permissions (
  role        text not null check (role in ('manager', 'cashier', 'kitchen')),
  permission  text not null check (permission in ('service-charge')),
  is_allowed  boolean not null default false,
  primary key (role, permission)
);
insert into public.role_permissions (role, permission)
values ('manager', 'service-charge'), ('cashier', 'service-charge'), ('kitchen', 'service-charge')
on conflict (role, permission) do nothing;

alter table public.role_permissions enable row level security;
revoke all on public.role_permissions from anon, authenticated;
grant all on public.role_permissions to service_role;
grant select, update on public.role_permissions to authenticated;
drop policy if exists "staff read role permissions" on public.role_permissions;
create policy "staff read role permissions" on public.role_permissions
  for select to authenticated using ((select private.current_staff_role()) is not null);
drop policy if exists "owners change role permissions" on public.role_permissions;
create policy "owners change role permissions" on public.role_permissions
  for update to authenticated
  using ((select private.current_staff_role()) = 'owner')
  with check ((select private.current_staff_role()) = 'owner');

-- ---------------------------------------------------------------------------
-- The service charge on one bill, on or off. Returns the new total.
-- The percents and the rounding are the ones in menu-data.js (CHARGES, chargesOn): change both together.
-- ---------------------------------------------------------------------------
create or replace function public.set_bill_service_charge(p_order_id uuid, p_is_on boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role    text := private.current_staff_role();
  v_order   public.orders%rowtype;
  v_food    integer;
  v_service integer;
  v_gst     integer;   -- CGST, and the same again for SGST
begin
  if v_role is null or (v_role <> 'owner' and not exists (
    select 1 from public.role_permissions where role = v_role and permission = 'service-charge' and is_allowed
  )) then
    raise exception 'not_allowed' using hint = 'Only the owner, or a role the owner allows, can change the service charge.';
  end if;

  select * into v_order from public.orders where id = p_order_id and placed_at is not null for update;
  if not found then raise exception 'order_not_found'; end if;
  if v_order.status = 'cancelled' then raise exception 'already_cancelled'; end if;
  if v_order.paid_at is not null then raise exception 'already_paid'; end if;

  v_food := v_order.subtotal - v_order.drink_off - v_order.dessert_off - v_order.discount;
  -- a bill from before GST (033): it has no charges, and none are added to it now. From Rs 20 up, a newer bill always has GST.
  if v_order.cgst = 0 and v_food >= 20 then raise exception 'no_charges_on_bill'; end if;

  v_service := case when p_is_on then round(v_food * 5 / 100.0) else 0 end;
  v_gst := round((v_food + v_service) * 2.5 / 100);
  update public.orders set
    service_charge = v_service, cgst = v_gst, sgst = v_gst, total = v_food + v_service + 2 * v_gst
  where id = p_order_id;
  return v_food + v_service + 2 * v_gst;
end;
$$;
revoke all on function public.set_bill_service_charge(uuid, boolean) from public, anon;
grant execute on function public.set_bill_service_charge(uuid, boolean) to authenticated;

commit;

notify pgrst, 'reload schema';


-- ============================== 037_continuous-bill-numbers.sql ==============================

-- Kaapi: bill numbers that never start again (500 today, 501 tomorrow), beside the KOT number, which starts from 1 each day.
-- Run in Supabase > SQL Editor, after 036_bill-service-charge.sql and BEFORE the new website goes live. Safe to run again.
-- The older website keeps working after it; its orders get their number too.
--
--   orders.running_bill_number   the bill number: 1, 2, 3... for good. Orders so far are numbered from the oldest, and new ones
--                                carry on from there. A cancelled order keeps its number. Once given, a number is never used again.
--   orders.bill_number           stays the number of the day (bill_date, India time; 033): the KOT number.
--   private.bill_counter         the last bill number given out

begin;

-- no order is placed while the old ones are being numbered
lock table public.orders in share row exclusive mode;

alter table public.orders add column if not exists running_bill_number bigint check (running_bill_number >= 1);
create unique index if not exists orders_running_bill_number on public.orders (running_bill_number);

create table if not exists private.bill_counter (
  id          boolean primary key default true check (id),  -- only ever one row
  last_number bigint not null default 0
);
insert into private.bill_counter (id) values (true) on conflict do nothing;
revoke all on private.bill_counter from public, anon, authenticated;

-- The next number, when an order is placed. Two orders at the same moment wait for each other here, and an order that
-- fails to save gives its number back, so there are no gaps.
create or replace function private.give_bill_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.placed_at is not null and new.running_bill_number is null then
    update private.bill_counter set last_number = last_number + 1 where id returning last_number into new.running_bill_number;
  end if;
  return new;
end;
$$;
revoke all on function private.give_bill_number() from public, anon, authenticated;
drop trigger if exists orders_give_bill_number on public.orders;
create trigger orders_give_bill_number before insert or update of placed_at on public.orders
  for each row execute function private.give_bill_number();

-- the orders so far, oldest first
with numbered as (
  select id, (select last_number from private.bill_counter) + row_number() over (order by placed_at, order_number) as next_number
  from public.orders where placed_at is not null and running_bill_number is null
)
update public.orders o set running_bill_number = n.next_number from numbered n where n.id = o.id;
update private.bill_counter
set last_number = greatest(last_number, (select coalesce(max(running_bill_number), 0) from public.orders)) where id;

commit;

-- lets the website, the admin and the print helper see the new column straight away
notify pgrst, 'reload schema';

-- shows the result: the next order gets this bill number
select last_number + 1 as next_bill_number from private.bill_counter;


-- ============================== 038_bot-and-kot-printers.sql ==============================

-- Kaapi: beverages print on one printer (BOT, at the counter) and everything else on the other (KOT, in the kitchen).
-- Run in Supabase > SQL Editor, after 037_continuous-bill-numbers.sql. Safe to run again: the owner's later choices are kept.
-- Then start the print helper in the cafe again with the new files (npm run kot-helper). Until then both printers keep
-- printing the whole order.
--
--   kot_printers.prints   'drinks' = beverages only (BOT), 'food' = everything else (KOT), 'all' = the whole order.
--                         The owner changes it in the admin (Settings > Kitchen printers)
--   kot_prints.prints     which of these a printer has printed of an order

begin;

create temporary table bot_first_run on commit drop as
  select not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'kot_printers' and column_name = 'prints') as is_new;

alter table public.kot_printers add column if not exists prints text not null default 'all' check (prints in ('all', 'drinks', 'food'));
alter table public.kot_prints add column if not exists prints text not null default 'all' check (prints in ('all', 'drinks', 'food'));
grant insert (prints), update (prints) on public.kot_printers to authenticated;   -- only the owner, by the rules of 035

-- the cafe's two printers, only the first time
update public.kot_printers set name = 'BOT', prints = 'drinks' where lower(btrim(name)) = 'counter' and (select is_new from bot_first_run);
update public.kot_printers set name = 'KOT', prints = 'food' where lower(btrim(name)) = 'kitchen' and (select is_new from bot_first_run);

commit;

-- lets the admin and the print helper see the new columns straight away
notify pgrst, 'reload schema';

-- shows the printers: BOT should say drinks, KOT should say food
select name, ip, prints, is_on from public.kot_printers order by created_at;


-- ============================== 039_people-at-table.sql ==============================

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


-- ============================== 040_rewards.sql ==============================

-- Kaapi: the new rewards. Four rewards by the size of the order, each with its own stars, and an offer on the first order.
-- Run in Supabase > SQL Editor, after 039_people-at-table.sql and BEFORE the new website goes live. Safe to run again.
-- Supabase may warn about "destructive operations" (it drops the old version of two functions): that is expected.
--
--   Reward 249    orders of ₹249 to ₹498       5 stars, then a coin toss on the next order that size
--   Reward 499    orders of ₹499 to ₹998       5 stars, then a spin
--   Reward 999    orders of ₹999 to ₹1,998     5 stars, then a spin
--   Reward 1999   orders of ₹1,999 or more     5 stars, then 10% off; a spin on a reward order of ₹3,999 or more
--   First order   a customer's first order of ₹3,999 or more: 10% off or a spin (and a Reward 1999 star too)
--
--   Each order earns one star, only for the reward its size falls in (none below ₹249). The first star starts that
--   reward's month: stars and a reward not used by then are gone, and the next star starts a new month.
--   A reward is used by the next order in its own range: that order gets the free item (or money off), earns no star,
--   and gets none of the normal bill offers. The toss or spin happens in the cart, and its result is kept, so there is
--   one spin per reward.
--   Everything above can be changed in the admin (Offers > Rewards).
--
--   reward_rules       the five rewards and their rules
--   reward_prizes      what each toss or spin can give: an item, the customer's pick from a list or a menu section, or money off
--   customer_rewards   each customer's stars, month and saved spin, per reward (everyone starts from zero)
--   orders             which reward an order earned a star for or used, and what it gave
-- The old dessert and beverage stars, free treats and the treat wheel stop with the new website; old orders keep them.

begin;

-- ---------------------------------------------------------------------------
-- The rewards
-- ---------------------------------------------------------------------------
create table if not exists public.reward_rules (
  id            text primary key check (id in ('r249', 'r499', 'r999', 'r1999', 'first')),
  name          text not null check (char_length(name) between 2 and 40),
  min_subtotal  integer not null check (min_subtotal between 0 and 1000000),       -- food and drink total, before any discount
  max_subtotal  integer check (max_subtotal is null or max_subtotal >= min_subtotal), -- empty: no top
  stars_needed  integer not null default 5 check (stars_needed between 1 and 20),
  valid_months  integer not null default 1 check (valid_months between 1 and 12),
  play          text not null default 'spin' check (play in ('toss', 'spin')),      -- a coin toss (two prizes) or a spin
  spin_min      integer check (spin_min is null or spin_min >= 0),                  -- a spin only on reward orders this big; below it percent_off
  percent_off   integer not null default 0 check (percent_off between 0 and 90),    -- see spin_min; on 'first', the "money off" choice
  is_on         boolean not null default true,
  sort_order    integer not null default 0,
  updated_at    timestamptz not null default now()
);

create table if not exists public.reward_prizes (
  id           bigint generated by default as identity primary key,
  rule_id      text not null references public.reward_rules (id) on delete cascade,
  kind         text not null check (kind in ('item', 'pick', 'percent')),
  label        text not null check (char_length(label) between 1 and 40),         -- what the wheel or the coin says
  item_ids     text[] not null default '{}',   -- item: the one item; pick: the items to choose from (menu_items.id)
  category_id  text,                           -- pick: or every item in this menu section
  percent      integer check (percent between 1 and 100),                         -- percent: money off the bill
  sort_order   integer not null default 0,
  is_on        boolean not null default true,
  check (kind <> 'item' or cardinality(item_ids) = 1),
  check (kind <> 'pick' or cardinality(item_ids) > 0 or category_id is not null),
  check (kind <> 'percent' or percent is not null)
);
create index if not exists reward_prizes_rule_idx on public.reward_prizes (rule_id, sort_order);

create table if not exists public.customer_rewards (
  customer_id  uuid not null references public.customers (id) on delete cascade,
  rule_id      text not null references public.reward_rules (id) on delete cascade,
  stars        integer not null default 0 check (stars >= 0),
  is_ready     boolean not null default false,   -- all stars collected: the next order in range uses it
  started_at   timestamptz,                      -- the first star of this month
  ends_at      timestamptz,                      -- the moment it ends: midnight after the last day, India time
  prize        jsonb,                            -- the toss or spin's result, kept until it is used: {id, kind, label, itemIds, categoryId, percent}
  updated_at   timestamptz not null default now(),
  primary key (customer_id, rule_id)
);

alter table public.orders add column if not exists star_rule text;                  -- the reward this order earned a star for
alter table public.orders add column if not exists star_window_start timestamptz;   -- the month that star counts in
alter table public.orders add column if not exists reward_ready_earned boolean not null default false; -- its star completed the reward
alter table public.orders add column if not exists reward_rule text;                -- the reward this order used ('first': the first-order offer)
alter table public.orders add column if not exists reward_prize jsonb;              -- what it gave: {id, kind, label, percent, item: {id, name, price}}
alter table public.orders add column if not exists reward_off integer not null default 0; -- what that was worth, in rupees
alter table public.orders add column if not exists reward_saved jsonb;              -- the reward as it was before: put back if the order is cancelled
alter table public.orders add column if not exists reward_started_at timestamptz;
alter table public.orders add column if not exists reward_ends_at timestamptz;

-- the rewards as agreed, only the first time (after that the admin changes them)
insert into public.reward_rules (id, name, min_subtotal, max_subtotal, stars_needed, valid_months, play, spin_min, percent_off, sort_order) values
  ('r249',  'Reward 249',  249,  498,  5, 1, 'toss', null, 0,  1),
  ('r499',  'Reward 499',  499,  998,  5, 1, 'spin', null, 0,  2),
  ('r999',  'Reward 999',  999,  1998, 5, 1, 'spin', null, 0,  3),
  ('r1999', 'Reward 1999', 1999, null, 5, 1, 'spin', 3999, 10, 4),
  ('first', 'First order', 3999, null, 1, 1, 'spin', null, 10, 5)
on conflict (id) do nothing;

insert into public.reward_prizes (rule_id, kind, label, item_ids, category_id, percent, sort_order)
select * from (values
  ('r249',  'item',    'Ginger Honey Lemon Tea', array['ginger-honey-lemon-tea'], null::text, null::integer, 1),
  ('r249',  'pick',    'Croissant',              array['mediterranean-croissant', 'greek-caress-croissant'], null, null, 2),
  ('r499',  'item',    'Guava Zing',             array['guava-zing'], null, null, 1),
  ('r499',  'item',    'Lemon Iced Tea',         array['lemon-iced-tea'], null, null, 2),
  ('r499',  'item',    'Cookie with Ice Cream',  array['double-chocolate-cookie-with-ice-cream'], null, null, 3),
  ('r999',  'item',    'Hazelnut Frappe',        array['hazelnut-frappe'], null, null, 1),
  ('r999',  'item',    'Hot Mocha',              array['hot-mocha'], null, null, 2),
  ('r999',  'pick',    'Dessert',                array[]::text[], 'desserts', null, 3),
  ('r999',  'item',    'Classic Tres Leches',    array['classic-tres-leches'], null, null, 4),
  ('r1999', 'pick',    'Cheesecake',             array['biscoff-cheesecake', 'strawberry-cheesecake'], null, null, 1),
  ('r1999', 'item',    'Classic Matcha',         array['classic-matcha'], null, null, 2),
  ('r1999', 'pick',    'Garlic Bread',           array['cheesy-garlic-bread', 'roasted-mushroom-cheese-garlic-bread'], null, null, 3),
  ('r1999', 'percent', '50% off',                array[]::text[], null, 50, 4),
  ('first', 'item',    'Jalapeno Cheese Balls',  array['jalapeno-cheese-balls'], null, null, 1),
  ('first', 'item',    'Fresh Lime Soda',        array['fresh-lime-soda'], null, null, 2),
  ('first', 'pick',    'Hot Tea',                array['turmeric-ginger-herbal-tea', 'green-tea', 'ginger-honey-lemon-tea'], null, null, 3)
) as seed (rule_id, kind, label, item_ids, category_id, percent, sort_order)
where not exists (select 1 from public.reward_prizes);

-- ---------------------------------------------------------------------------
-- Access: staff read the rewards, owners and managers change them; customers' stars only through the website's server
-- ---------------------------------------------------------------------------
revoke all on public.reward_rules, public.reward_prizes, public.customer_rewards from anon, authenticated;
grant all on public.reward_rules, public.reward_prizes, public.customer_rewards to service_role;
grant select, update on public.reward_rules to authenticated;                 -- the five rewards are never added or removed
grant select, insert, update, delete on public.reward_prizes to authenticated;
grant select on public.customer_rewards to authenticated;

alter table public.reward_rules     enable row level security;
alter table public.reward_prizes    enable row level security;
alter table public.customer_rewards enable row level security;

drop policy if exists "staff read reward_rules" on public.reward_rules;
drop policy if exists "managers change reward_rules" on public.reward_rules;
drop policy if exists "staff read reward_prizes" on public.reward_prizes;
drop policy if exists "managers change reward_prizes" on public.reward_prizes;
drop policy if exists "managers add reward_prizes" on public.reward_prizes;
drop policy if exists "managers remove reward_prizes" on public.reward_prizes;
drop policy if exists "staff read customer_rewards" on public.customer_rewards;
create policy "staff read reward_rules" on public.reward_rules for select to authenticated using ((select private.current_staff_role()) is not null);
create policy "managers change reward_rules" on public.reward_rules for update to authenticated
  using ((select private.current_staff_role()) in ('owner', 'manager')) with check ((select private.current_staff_role()) in ('owner', 'manager'));
create policy "staff read reward_prizes" on public.reward_prizes for select to authenticated using ((select private.current_staff_role()) is not null);
create policy "managers change reward_prizes" on public.reward_prizes for update to authenticated
  using ((select private.current_staff_role()) in ('owner', 'manager')) with check ((select private.current_staff_role()) in ('owner', 'manager'));
create policy "managers add reward_prizes" on public.reward_prizes for insert to authenticated with check ((select private.current_staff_role()) in ('owner', 'manager'));
create policy "managers remove reward_prizes" on public.reward_prizes for delete to authenticated using ((select private.current_staff_role()) in ('owner', 'manager'));
create policy "staff read customer_rewards" on public.customer_rewards for select to authenticated using ((select private.current_staff_role()) is not null);

-- ---------------------------------------------------------------------------
-- place_customer_order: the bill, people and bill numbers as in 039; the rewards above in place of the old stars.
-- p_reward: the reward this order uses, as the server worked it out:
--   {rule, prize: {id, kind, label, percent, item: {id, name, price}} | null, off}; rule 'first' = the first-order offer.
-- The database checks it against the customer's stars as they are now (two orders at once can't use one reward) and
-- refuses with 'reward_changed' if it doesn't fit; the server then works the bill out again.
-- The old inputs (free drink, free dessert, stars) are still taken, so an older website can't break it, but not used.
-- ---------------------------------------------------------------------------
drop function if exists public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text, integer, integer, integer, integer);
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

  -- a reward ready in this range is used by this order, and only that one
  if v_rule.id is not null and v_row.is_ready then
    if v_use is distinct from v_rule.id then
      raise exception 'reward_changed';
    end if;
    v_below_spin := v_rule.spin_min is not null and p_subtotal < v_rule.spin_min;
    if not v_below_spin then
      if v_row.prize is null then
        raise exception 'spin_first';                                  -- the toss or spin comes before the order
      end if;
      if (p_reward -> 'prize' ->> 'id') is distinct from (v_row.prize ->> 'id') then
        raise exception 'reward_changed';
      end if;
    elsif coalesce((p_reward -> 'prize' ->> 'percent')::integer, -1) <> v_rule.percent_off then
      raise exception 'reward_changed';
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
  elsif v_rule.id is not null then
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

-- ---------------------------------------------------------------------------
-- cancel_order: as in 034 for old orders; for new ones the reward used comes back (if its month isn't over),
-- and the star the order earned is taken back
-- ---------------------------------------------------------------------------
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
  v_row         public.customer_rewards%rowtype;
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
      -- old orders: the dessert and beverage stars of 034
      select stars_needed into v_needed from public.cafe_settings limit 1;
      v_needed := coalesce(v_needed, 6);
      v_order_month := to_char(v_order.placed_at at time zone 'Asia/Kolkata', 'YYYY-MM');
      if v_order.used_drink_reward then v_customer.drinks := v_customer.drinks + 1; end if;
      if v_order.reward_rule is null and (v_order.free_dessert_id is not null or (not v_order.used_drink_reward and (v_order.used_reward or v_order.free_drink_id is not null))) then
        v_customer.rewards := v_customer.rewards + 1;
      end if;
      if v_order.reward_earned then
        if v_customer.rewards > 0 then v_customer.rewards := v_customer.rewards - 1; end if;
        if v_customer.stars_month = v_order_month then v_customer.stars := least(v_customer.stars + v_needed - 1, v_needed - 1); end if;
      elsif v_order.star_earned and v_customer.stars_month = v_order_month then
        v_customer.stars := greatest(v_customer.stars - 1, 0);
      end if;
      if v_order.drink_reward_earned then
        if v_customer.drinks > 0 then v_customer.drinks := v_customer.drinks - 1; end if;
        if v_customer.stars_month = v_order_month then v_customer.drink_stars := least(v_customer.drink_stars + v_needed - 1, v_needed - 1); end if;
      elsif v_order.drink_star_earned and v_customer.stars_month = v_order_month then
        v_customer.drink_stars := greatest(v_customer.drink_stars - 1, 0);
      end if;
      update public.customers
      set stars = v_customer.stars, drink_stars = v_customer.drink_stars, rewards = v_customer.rewards, drinks = v_customer.drinks
      where id = v_customer.id;

      -- new orders: the reward it used comes back as it was, while its month lasts
      if v_order.reward_rule is not null and v_order.reward_rule <> 'first' and v_order.reward_saved is not null
         and coalesce(v_order.reward_ends_at, 'infinity'::timestamptz) > now() then
        insert into public.customer_rewards (customer_id, rule_id, stars, is_ready, started_at, ends_at, prize, updated_at)
        values (v_customer.id, v_order.reward_rule, coalesce((v_order.reward_saved ->> 'stars')::integer, 0), true,
                v_order.reward_started_at, v_order.reward_ends_at, nullif(v_order.reward_saved -> 'prize', 'null'::jsonb), now())
        on conflict (customer_id, rule_id) do update
          set stars = excluded.stars, is_ready = true, started_at = excluded.started_at, ends_at = excluded.ends_at,
              prize = excluded.prize, updated_at = now();
      end if;

      -- and the star it earned goes, if that month is still the one running
      if v_order.star_rule is not null then
        select * into v_row from public.customer_rewards where customer_id = v_customer.id and rule_id = v_order.star_rule for update;
        if found and v_row.started_at = v_order.star_window_start then
          select stars_needed into v_needed from public.reward_rules where id = v_order.star_rule;
          if v_row.is_ready then
            v_row.is_ready := false; v_row.prize := null; v_row.stars := greatest(coalesce(v_needed, v_row.stars) - 1, 0);
          else
            v_row.stars := greatest(v_row.stars - 1, 0);
          end if;
          if v_row.stars = 0 then v_row.started_at := null; v_row.ends_at := null; end if;
          update public.customer_rewards
          set stars = v_row.stars, is_ready = v_row.is_ready, prize = v_row.prize, started_at = v_row.started_at, ends_at = v_row.ends_at, updated_at = now()
          where customer_id = v_customer.id and rule_id = v_order.star_rule;
        end if;
      end if;
    end if;
  end if;

  select full_name into v_staff_name from public.staff_members where user_id = auth.uid();

  perform set_config('kaapi.cancelling', 'on', true);   -- lets the guard of 014 allow this one change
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

-- lets the website and the admin see the new tables, columns and input straight away
notify pgrst, 'reload schema';

-- should say: ready
select case when (select count(*) from public.reward_rules) = 5
             and (select count(*) from pg_proc where proname = 'place_customer_order' and pronamespace = 'public'::regnamespace) = 1
             and position('reward_saved' in pg_get_functiondef('public.cancel_order(uuid, text)'::regprocedure)) > 0
            then 'ready' else 'not finished: run this file again' end as rewards;


-- ============================== 041_reward-not-now.sql ==============================

-- Kaapi: rewards, part 2. Run in Supabase > SQL Editor, after 040_rewards.sql. Safe to run again.
-- Nothing is dropped, so Supabase shouldn't warn this time.
--
--   A ready reward no longer has to be used by the next order in its range: the customer can say "Not now".
--   That order earns no star (that reward's stars are already full) and the reward waits, until its month ends.
--   Once the toss or spin has been won, the prize is kept, and the next order in that range has to use it
--   (Reward 1999: even below ₹3,999).
--   The first-order offer stays as it was: that order has to take 10% off or the spin.
--   An order of another size works as before: a star for its own range, and the ready reward keeps waiting.

begin;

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
  -- Once its toss or spin is won, the next order in the range has to use it.
  if v_rule.id is not null and v_row.is_ready then
    if v_use is null then
      if v_row.prize is not null then
        raise exception 'reward_changed';                              -- won already: it goes on this order
      end if;
    elsif v_use is distinct from v_rule.id then
      raise exception 'reward_changed';
    elsif v_row.prize is not null then
      if (p_reward -> 'prize' ->> 'id') is distinct from (v_row.prize ->> 'id') then
        raise exception 'reward_changed';
      end if;
    else
      v_below_spin := v_rule.spin_min is not null and p_subtotal < v_rule.spin_min;
      if not v_below_spin then
        raise exception 'spin_first';                                  -- the toss or spin comes before the order
      elsif coalesce((p_reward -> 'prize' ->> 'percent')::integer, -1) <> v_rule.percent_off then
        raise exception 'reward_changed';
      end if;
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
select case when position('won already' in pg_get_functiondef('public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text, integer, integer, integer, integer, jsonb)'::regprocedure)) > 0
            then 'ready' else 'not finished: run this file again' end as rewards_part_2;


-- ============================== 042_reward-always-win.sql ==============================

-- Kaapi: "Always win" for a reward. Run in Supabase > SQL Editor, after 041_reward-not-now.sql. Safe to run again.
-- Nothing is dropped, so Supabase shouldn't warn.
--
--   reward_rules.fixed_prize_id   empty: every toss or spin lands on a random prize (each the same chance).
--                                 a prize of this reward: every toss or spin lands on it. If it is out of stock or
--                                 switched off, the toss or spin is random again until it is back.
--   Set in the admin: Offers > Rewards > Edit > "Always win". Prizes already won stay as they are.
--   A prize that is removed takes its "Always win" with it (back to random).

begin;

alter table public.reward_rules
  add column if not exists fixed_prize_id bigint references public.reward_prizes (id) on delete set null;

commit;

notify pgrst, 'reload schema';

-- should say: ready
select case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reward_rules' and column_name = 'fixed_prize_id')
            then 'ready' else 'not finished: run this file again' end as always_win;


-- ============================== 042_split-payments.sql ==============================

-- Kaapi: paying a bill by more than one method (admin > Tables > a table > Paid > Split), and paying a whole table at once.
--   e.g. a ₹300 bill: ₹200 by UPI and ₹100 in cash.
--
--   orders.payment_split   how much each method paid, e.g. {"UPI": 200, "Cash": 100}; empty when one method paid it all.
--                          payment_method stays one of UPI, Cash or Card (the method that paid the most), so refunds and
--                          every older screen keep working.
--   pay_orders(ids, payments)   marks one order, or every unpaid order of a table, paid in one safe step. For a whole
--                          table the money is shared out over its orders, oldest first, so each order's split adds up to
--                          its own total. When the last order of the table is paid, the table is freed (free_paid_table, 013).
--
-- Run in Supabase > SQL Editor, after 041_reward-not-now.sql. Safe to run again. (Already run on the live database on 17 Dec 2026.) The admin keeps working before it is run:
-- only Split and "pay the whole table" need it.

begin;

alter table public.orders add column if not exists payment_split jsonb
  check (payment_split is null or jsonb_typeof(payment_split) = 'object');

create or replace function public.pay_orders(p_order_ids uuid[], p_payments jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_methods   text[] := array['UPI', 'Card', 'Cash'];   -- the order money is taken in when a table's bill is shared out
  v_method    text;
  v_left      jsonb := '{}'::jsonb;                     -- what each method still has to give out
  v_amount    integer;
  v_paying    integer := 0;
  v_due       integer := 0;
  v_order     record;
  v_need      integer;
  v_take      integer;
  v_split     jsonb;
  v_most      text;
  v_table     integer;
  v_cleared   timestamptz;
  v_count     integer := 0;
begin
  if (select private.current_staff_role()) is null then
    raise exception 'not_allowed';
  end if;
  if p_order_ids is null or cardinality(p_order_ids) = 0 then
    raise exception 'order_not_found';
  end if;

  -- the payments: only UPI, Card and Cash, whole rupees, none below zero
  if p_payments is null or jsonb_typeof(p_payments) <> 'object' or p_payments = '{}'::jsonb then
    raise exception 'bad_payment';
  end if;
  for v_method in select jsonb_object_keys(p_payments) loop
    if not v_method = any (v_methods) or jsonb_typeof(p_payments -> v_method) <> 'number' then
      raise exception 'bad_payment';
    end if;
    v_amount := (p_payments ->> v_method)::numeric;
    if v_amount < 0 or v_amount <> (p_payments ->> v_method)::numeric then
      raise exception 'bad_payment';
    end if;
    v_left := v_left || jsonb_build_object(v_method, v_amount);
    v_paying := v_paying + v_amount;
  end loop;

  -- the orders: all there, all from one table, none cancelled or paid already (locked, so two tills can't pay them twice)
  for v_order in
    select id, table_number, status, paid_at, total from public.orders
    where id = any (p_order_ids) and placed_at is not null
    order by placed_at, id
    for update
  loop
    if v_order.status = 'cancelled' then raise exception 'already_cancelled'; end if;
    if v_order.paid_at is not null then raise exception 'already_paid'; end if;
    if v_table is not null and v_table <> v_order.table_number then raise exception 'different_tables'; end if;
    v_table := v_order.table_number;
    v_due := v_due + v_order.total;
    v_count := v_count + 1;
  end loop;
  if v_count <> cardinality(p_order_ids) then raise exception 'order_not_found'; end if;
  if v_paying <> v_due then
    raise exception 'amounts_dont_match' using detail = json_build_object('due', v_due, 'paying', v_paying)::text;
  end if;

  select cleared_at into v_cleared from public.table_clearings where table_number = v_table;

  -- share the money out, oldest order first; each order's own split adds up to its total
  for v_order in
    select id, total from public.orders where id = any (p_order_ids) order by placed_at, id
  loop
    v_need := v_order.total;
    v_split := '{}'::jsonb;
    foreach v_method in array v_methods loop
      v_amount := coalesce((v_left ->> v_method)::integer, 0);
      continue when v_amount = 0 or v_need = 0;
      v_take := least(v_amount, v_need);
      v_split := v_split || jsonb_build_object(v_method, v_take);
      v_left := v_left || jsonb_build_object(v_method, v_amount - v_take);
      v_need := v_need - v_take;
    end loop;
    -- the method that paid the most of this order (a ₹0 order: the first method given)
    select key into v_most from jsonb_each_text(v_split) order by value::integer desc, array_position(v_methods, key) limit 1;
    if v_most is null then
      select m into v_most from unnest(v_methods) as m where p_payments ? m limit 1;
    end if;
    update public.orders set
      paid_at = now(),
      payment_method = v_most,
      payment_split = case when (select count(*) from jsonb_object_keys(v_split)) > 1 then v_split end
    where id = v_order.id;
  end loop;

  return jsonb_build_object(
    'paid', v_count,
    'table_freed', (select cleared_at from public.table_clearings where table_number = v_table) is distinct from v_cleared
  );
end;
$$;
revoke all on function public.pay_orders(uuid[], jsonb) from public, anon;
grant execute on function public.pay_orders(uuid[], jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';


-- ============================== 043_reward-1999-bonus.sql ==============================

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


-- ============================== 044_payment-edits.sql ==============================

-- Kaapi: changing how a paid bill was paid (admin > Payments > a paid bill > Edit), with the reason.
--   e.g. a ₹300 bill saved as UPI that was really ₹200 UPI and ₹100 cash.
--
--   edit_payment(order, payments, reason)   the owner or a manager changes a paid bill's payment. The new amounts must
--                          add up to the bill's total and a reason is a must. The bill keeps its paid time; Payments and
--                          Reports use the new payment from then on.
--   orders.payment_edited_at / payment_edited_by_name / payment_edit_reason   the last change, for the "Edited" tag.
--   payment_edits          every change kept: the old payment, the new one, the reason, who and when.
--
-- Run in Supabase > SQL Editor, after 042_split-payments.sql and 043_reward-1999-bonus.sql. Safe to run again. (Already run on the live database on 17 Dec 2026.)

begin;

alter table public.orders add column if not exists payment_edited_at timestamptz;
alter table public.orders add column if not exists payment_edited_by_name text;
alter table public.orders add column if not exists payment_edit_reason text;

create table if not exists public.payment_edits (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.orders (id) on delete cascade,
  old_method     text,
  old_split      jsonb,
  new_method     text not null,
  new_split      jsonb,
  reason         text not null check (char_length(btrim(reason)) between 3 and 300),
  edited_by      uuid default auth.uid(),
  edited_by_name text,
  edited_at      timestamptz not null default now()
);
create index if not exists payment_edits_order_id on public.payment_edits (order_id, edited_at);
alter table public.payment_edits enable row level security;
revoke all on public.payment_edits from anon, authenticated;
grant all on public.payment_edits to service_role;
grant select on public.payment_edits to authenticated;
-- staff can read the record; it is only written by edit_payment below, never by hand
drop policy if exists "staff read payment_edits" on public.payment_edits;
create policy "staff read payment_edits" on public.payment_edits
  for select to authenticated using ((select private.current_staff_role()) is not null);

create or replace function public.edit_payment(p_order_id uuid, p_payments jsonb, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_methods    text[] := array['UPI', 'Card', 'Cash'];
  v_method     text;
  v_amount     integer;
  v_paying     integer := 0;
  v_split      jsonb := '{}'::jsonb;    -- the new payment, ₹0 methods left out
  v_most       text;
  v_new_split  jsonb;
  v_old_split  jsonb;
  v_order      record;
  v_reason     text := btrim(coalesce(p_reason, ''));
  v_staff_name text;
begin
  if (select private.current_staff_role()) is null or (select private.current_staff_role()) not in ('owner', 'manager') then
    raise exception 'not_allowed';
  end if;
  if char_length(v_reason) < 3 then raise exception 'reason_needed'; end if;
  if char_length(v_reason) > 300 then raise exception 'reason_too_long'; end if;

  -- the payments: only UPI, Card and Cash, whole rupees, none below zero
  if p_payments is null or jsonb_typeof(p_payments) <> 'object' or p_payments = '{}'::jsonb then
    raise exception 'bad_payment';
  end if;
  for v_method in select jsonb_object_keys(p_payments) loop
    if not v_method = any (v_methods) or jsonb_typeof(p_payments -> v_method) <> 'number' then
      raise exception 'bad_payment';
    end if;
    v_amount := (p_payments ->> v_method)::numeric;
    if v_amount < 0 or v_amount <> (p_payments ->> v_method)::numeric then
      raise exception 'bad_payment';
    end if;
    if v_amount > 0 then v_split := v_split || jsonb_build_object(v_method, v_amount); end if;
    v_paying := v_paying + v_amount;
  end loop;

  -- the bill: there, paid, not cancelled (locked, so two screens can't change it at once)
  select id, status, paid_at, total, payment_method, payment_split into v_order
  from public.orders where id = p_order_id and placed_at is not null
  for update;
  if not found then raise exception 'order_not_found'; end if;
  if v_order.status = 'cancelled' then raise exception 'already_cancelled'; end if;
  if v_order.paid_at is null then raise exception 'not_paid'; end if;
  if v_paying <> v_order.total then
    raise exception 'amounts_dont_match' using detail = json_build_object('due', v_order.total, 'paying', v_paying)::text;
  end if;

  -- the method that paid the most (a ₹0 bill: the first method given)
  select key into v_most from jsonb_each_text(v_split) order by value::integer desc, array_position(v_methods, key) limit 1;
  if v_most is null then
    select m into v_most from unnest(v_methods) as m where p_payments ? m limit 1;
  end if;
  v_new_split := case when (select count(*) from jsonb_object_keys(v_split)) > 1 then v_split end;
  v_old_split := case when v_order.payment_split is not null and (select count(*) from jsonb_object_keys(v_order.payment_split)) > 1 then v_order.payment_split end;
  if v_most = v_order.payment_method and v_new_split is not distinct from v_old_split then
    raise exception 'no_change';
  end if;

  select full_name into v_staff_name from public.staff_members where user_id = auth.uid();

  insert into public.payment_edits (order_id, old_method, old_split, new_method, new_split, reason, edited_by_name)
  values (v_order.id, v_order.payment_method, v_old_split, v_most, v_new_split, v_reason, v_staff_name);

  update public.orders set
    payment_method = v_most,
    payment_split = v_new_split,
    payment_edited_at = now(),
    payment_edited_by_name = v_staff_name,
    payment_edit_reason = v_reason
  where id = v_order.id;

  return jsonb_build_object('payment_method', v_most, 'payment_split', v_new_split);
end;
$$;
revoke all on function public.edit_payment(uuid, jsonb, text) from public, anon;
grant execute on function public.edit_payment(uuid, jsonb, text) to authenticated;

commit;

notify pgrst, 'reload schema';


-- ============================== 045_bill-prints.sql ==============================

-- Kaapi: print the table's final bill on the BOT printer. Run in Supabase > SQL Editor, after 044. Safe to run again. (It was 044_bill-prints.sql before: already run = nothing to do.)
-- Nothing is dropped, so Supabase shouldn't warn.
--
--   bill_prints   the bills asked for with "Print on BOT" in the admin (Tables > a table's bill). The print helper in
--                 the café (npm run kot-helper) works the bill out from the orders and prints it on the BOT printer
--                 (or, with none on, the printer that prints everything), then marks it printed. A bill that couldn't
--                 print within 30 minutes is left, so an old one never comes out by surprise.
--   request_bill_print(order ids)   any staff login: one order, or every order of one table, not cancelled.

begin;

create table if not exists public.bill_prints (
  id            bigint generated by default as identity primary key,
  table_number  integer not null,
  order_ids     uuid[] not null check (cardinality(order_ids) between 1 and 60),
  requested_at  timestamptz not null default now(),
  requested_by  uuid,
  claimed_at    timestamptz,       -- the print helper is printing it (a claim older than a minute is taken again)
  printed_at    timestamptz,
  printer_id    uuid,              -- the printer it came out on
  problem       text               -- why it hasn't printed yet, for the admin
);
create index if not exists bill_prints_waiting_idx on public.bill_prints (requested_at) where printed_at is null;

alter table public.bill_prints enable row level security;
revoke all on public.bill_prints from anon, authenticated;
grant all on public.bill_prints to service_role;
grant select on public.bill_prints to authenticated;
drop policy if exists "staff see bill prints" on public.bill_prints;
create policy "staff see bill prints" on public.bill_prints for select to authenticated using ((select private.current_staff_role()) is not null);

create or replace function public.request_bill_print(p_order_ids uuid[])
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tables integer[];
  v_found  integer;
  v_id     bigint;
begin
  if private.current_staff_role() is null then
    raise exception 'not_allowed' using hint = 'Only staff can print bills.';
  end if;
  if p_order_ids is null or cardinality(p_order_ids) = 0 or cardinality(p_order_ids) > 60 then
    raise exception 'no_orders' using hint = 'Choose the orders to print.';
  end if;
  select array_agg(distinct table_number), count(*) into v_tables, v_found
  from public.orders where id = any (p_order_ids) and placed_at is not null and status <> 'cancelled';
  if v_found <> cardinality(p_order_ids) then
    raise exception 'order_not_found' using hint = 'An order was cancelled or isn''t there any more. Open the table again.';
  end if;
  if cardinality(v_tables) <> 1 then
    raise exception 'one_table_only' using hint = 'A bill is for one table.';
  end if;
  insert into public.bill_prints (table_number, order_ids, requested_by) values (v_tables[1], p_order_ids, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.request_bill_print(uuid[]) from public, anon;
grant execute on function public.request_bill_print(uuid[]) to authenticated;

commit;

notify pgrst, 'reload schema';

-- should say: ready
select case when to_regclass('public.bill_prints') is not null and to_regprocedure('public.request_bill_print(uuid[])') is not null
            then 'ready' else 'not finished: run this file again' end as bill_prints;


-- ============================== 046_walk-in-orders.sql ==============================

-- Kaapi: walk-in orders, placed by staff in the admin (Tables > New order) for guests who don't scan the QR.
-- Run in Supabase > SQL Editor, after 045_bill-prints.sql. Safe to run again. Nothing is dropped, so Supabase shouldn't warn.
--
--   A walk-in order is like a QR order: it gets the next bill number, its KOT and BOT print by themselves, it shows on
--   Live orders, Tables and Payments, and it is paid and printed the same way. It has no customer account, so it earns
--   no stars or rewards; staff can give it money off by hand.
--   Dine-in: on a free table that staff pick (a table with guests is refused; "Add items" adds to a table in use).
--   Takeaway: table number 0, which is never a real table. Any number of takeaways can be open at once.
--
--   orders.walk_in          true for orders staff placed
--   orders.placed_by        the staff login that placed it; orders.placed_by_name their name then
--   orders.walk_in_phone    the guest's phone number, if staff typed one in (not required)

begin;

alter table public.orders add column if not exists walk_in boolean not null default false;
alter table public.orders add column if not exists placed_by uuid references auth.users (id) on delete set null;
alter table public.orders add column if not exists placed_by_name text;
alter table public.orders add column if not exists walk_in_phone text check (walk_in_phone is null or walk_in_phone ~ '^[6-9][0-9]{9}$');

-- table number 0 is the takeaway counter: orders and table clearings may use it (was 1 and up)
do $$
declare v_name text;
begin
  for v_name in
    select conname from pg_constraint
    where conrelid = 'public.orders'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ 'table_number >= 1'
  loop
    execute format('alter table public.orders drop constraint %I', v_name);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.orders'::regclass and conname = 'orders_table_number_from_0') then
    alter table public.orders add constraint orders_table_number_from_0 check (table_number >= 0);
  end if;
  for v_name in
    select conname from pg_constraint
    where conrelid = 'public.table_clearings'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ 'table_number > 0'
  loop
    execute format('alter table public.table_clearings drop constraint %I', v_name);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.table_clearings'::regclass and conname = 'table_clearings_table_number_from_0') then
    alter table public.table_clearings add constraint table_clearings_table_number_from_0 check (table_number >= 0);
  end if;
end $$;

/* Places a walk-in order. Only the website's server calls it (POST /api/staff-order), after checking the staff login and
   pricing the items from the menu, the same way as a QR order. p_add_to_table: more items for a table that has guests
   already ("Add items"); otherwise a dine-in table must be free. */
CREATE OR REPLACE FUNCTION public.place_staff_order(p_staff_id uuid, p_table_number integer, p_add_to_table boolean, p_customer_name text, p_phone text, p_people_count integer, p_items jsonb, p_request_key text, p_subtotal integer, p_discount integer, p_discount_percent integer, p_service_charge integer, p_cgst integer, p_sgst integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_today       date := (now() at time zone 'Asia/Kolkata')::date;
  v_staff_name  text;
  v_order_id    uuid;
  v_bill_number integer;
  v_cleared     timestamptz;
  v_name        text := btrim(coalesce(p_customer_name, ''));
begin
  select full_name into v_staff_name from public.staff_members
  where user_id = p_staff_id and is_active and role in ('owner', 'manager', 'cashier');
  if not found then
    raise exception 'not_allowed';
  end if;
  if p_table_number is null or p_table_number < 0 or char_length(v_name) < 2
     or p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0
     or p_discount_percent not between 0 and 100 or p_discount not between 0 and p_subtotal
     or (p_table_number > 0 and (p_people_count is null or p_people_count not between 1 and 50)) then
    raise exception 'bad_order';
  end if;

  if p_request_key is not null then -- the same tap sent twice
    select id into v_order_id from public.orders where placed_by = p_staff_id and request_key = p_request_key;
    if found then
      return v_order_id;
    end if;
  end if;

  -- one walk-in at a time picks a table, so two staff can't put guests on the same free table
  perform pg_advisory_xact_lock(hashtext('kaapi-walk-in-table'));
  if p_table_number > 0 and not coalesce(p_add_to_table, false) then
    select cleared_at into v_cleared from public.table_clearings where table_number = p_table_number;
    if exists (
      select 1 from public.orders
      where table_number = p_table_number and placed_at is not null and status <> 'cancelled'
        and (placed_at at time zone 'Asia/Kolkata')::date = v_today
        and placed_at > coalesce(v_cleared, '-infinity'::timestamptz)
    ) then
      raise exception 'table_in_use';
    end if;
  end if;

  -- the next bill number of the day (the same lock as place_customer_order)
  perform pg_advisory_xact_lock(hashtext('kaapi-bill-number'));
  select coalesce(max(bill_number), 0) + 1 into v_bill_number from public.orders where bill_date = v_today;

  insert into public.orders (
    people_count, bill_date, bill_number, customer_id, customer_name, table_number, subtotal, drink_off, dessert_off,
    discount, discount_percent, used_reward, used_drink_reward, service_charge, cgst, sgst, total,
    star_earned, reward_earned, drink_star_earned, drink_reward_earned, has_spin, request_key, placed_at,
    walk_in, placed_by, placed_by_name, walk_in_phone
  ) values (
    p_people_count, v_today, v_bill_number, null, left(v_name, 40), p_table_number, p_subtotal, 0, 0,
    p_discount, p_discount_percent, false, false, p_service_charge, p_cgst, p_sgst, p_subtotal - p_discount + p_service_charge + p_cgst + p_sgst,
    false, false, false, false, false, p_request_key, now(),
    true, p_staff_id, v_staff_name, nullif(p_phone, '')
  )
  returning id into v_order_id;

  -- the stock check of 018_product-stock.sql runs here too: not enough left and nothing is saved
  insert into public.order_items (order_id, menu_item_id, item_name, unit_price, quantity)
  select v_order_id, item ->> 'id', item ->> 'name', (item ->> 'price')::integer, (item ->> 'qty')::integer
  from jsonb_array_elements(p_items) with ordinality as list (item, position)
  order by position;

  return v_order_id;
end;
$function$;

revoke all on function public.place_staff_order(uuid, integer, boolean, text, text, integer, jsonb, text, integer, integer, integer, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.place_staff_order(uuid, integer, boolean, text, text, integer, jsonb, text, integer, integer, integer, integer, integer, integer)
  to service_role;

commit;

notify pgrst, 'reload schema';

-- should say: ready
select case when to_regprocedure('public.place_staff_order(uuid, integer, boolean, text, text, integer, jsonb, text, integer, integer, integer, integer, integer, integer)') is not null
             and exists (select 1 from pg_constraint where conname = 'orders_table_number_from_0')
             and exists (select 1 from pg_constraint where conname = 'table_clearings_table_number_from_0')
            then 'ready' else 'not finished: run this file again' end as walk_in_orders;


-- ============================== 047_big-order-offer.sql ==============================

-- Kaapi: the big order offer. Run in Supabase > SQL Editor, after 046_walk-in-orders.sql. Safe to run again.
-- Nothing is dropped, so Supabase shouldn't warn.
--
--   Every order of ₹3,999 or more, on any day, chooses 10% off or a spin for a free item, like the first-order offer.
--   Saturday and Sunday only from 11am to 4pm, like the bill offers. The order still earns its Reward 1999 star.
--   Not with a reward: Reward 1999's own order (the 6th) stays 50% off + a spin.
--   The spin's result is kept on the customer's 'big' card until an order uses it, so spinning again gives the same item;
--   after that order the next big order spins again. Cancelling that order doesn't bring the spin back.
--   The amount, the % off, the items on the wheel and "Always win" are changed in the admin: Offers > Rewards > Big order offer.

begin;

-- the 'big' reward row (reward_rules allowed only the five rewards until now)
do $$
declare v_name text;
begin
  for v_name in
    select conname from pg_constraint
    where conrelid = 'public.reward_rules'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ 'r1999' and pg_get_constraintdef(oid) !~ 'big'
  loop
    execute format('alter table public.reward_rules drop constraint %I', v_name);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.reward_rules'::regclass and conname = 'reward_rules_id_known') then
    alter table public.reward_rules add constraint reward_rules_id_known check (id in ('r249', 'r499', 'r999', 'r1999', 'first', 'big'));
  end if;
end $$;

insert into public.reward_rules (id, name, min_subtotal, max_subtotal, stars_needed, valid_months, play, spin_min, percent_off, sort_order)
values ('big', 'Big order', 3999, null, 1, 1, 'spin', null, 10, 6)
on conflict (id) do nothing;

-- its wheel starts with Reward 1999's items (not its money off); the admin changes them
insert into public.reward_prizes (rule_id, kind, label, item_ids, category_id, percent, sort_order, is_on)
select 'big', kind, label, item_ids, category_id, percent, sort_order, is_on
from public.reward_prizes
where rule_id = 'r1999' and kind <> 'percent'
  and not exists (select 1 from public.reward_prizes where rule_id = 'big');

-- place_customer_order: as in 043, and the big order offer ('big' in p_reward.rule)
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
  v_big          public.reward_rules%rowtype;
  v_local        timestamp := now() at time zone 'Asia/Kolkata';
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
  where id not in ('first', 'big') and is_on and p_subtotal >= min_subtotal and (max_subtotal is null or p_subtotal <= max_subtotal)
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
    if v_use is null or v_use = 'big' then                              -- no reward used (kept with "Not now", or none chosen)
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
  elsif v_use is not null and v_use not in ('first', 'big') then
    raise exception 'reward_changed';
  end if;

  -- the big order offer (047): orders of its size or more, in offer hours (Saturday and Sunday 11am to 4pm only),
  -- its money off, or the spin the customer won (kept on their 'big' card until an order uses it)
  if v_use = 'big' then
    select * into v_big from public.reward_rules where id = 'big' and is_on;
    if not found or p_subtotal < v_big.min_subtotal
       or (extract(isodow from v_local) in (6, 7) and extract(hour from v_local) not between 11 and 15) then
      raise exception 'reward_changed';
    end if;
    if (p_reward -> 'prize' ->> 'kind') = 'percent' and (p_reward -> 'prize' ->> 'id') is null then
      if coalesce((p_reward -> 'prize' ->> 'percent')::integer, -1) <> v_big.percent_off or p_discount_percent <> v_big.percent_off then
        raise exception 'reward_changed';
      end if;
    else
      select prize into v_saved from public.customer_rewards where customer_id = p_customer_id and rule_id = 'big';
      if v_saved is null then
        raise exception 'spin_first';
      end if;
      if (p_reward -> 'prize' ->> 'id') is distinct from (v_saved ->> 'id') or p_discount_percent <> 0 then
        raise exception 'reward_changed';
      end if;
      update public.customer_rewards set prize = null, updated_at = v_now where customer_id = p_customer_id and rule_id = 'big'; -- used: the next big order spins again
    end if;
    v_saved := null;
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

  if v_use is not null and v_use not in ('first', 'big') then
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
select case when exists (select 1 from public.reward_rules where id = 'big')
             and position('''big''' in pg_get_functiondef('public.place_customer_order(uuid, integer, jsonb, text, integer, jsonb, jsonb, integer, integer, boolean, boolean, integer, integer, integer, text, integer, integer, integer, integer, jsonb)'::regprocedure)) > 0
            then 'ready' else 'not finished: run this file again' end as big_order_offer;


-- ============================== 048_print-helper-key.sql ==============================

-- 048: a print key for the print helper in the café (the KOT exe), instead of the Supabase secret key.
--
-- The print helper (kaapi-kot.exe, or npm run kot-helper with KOT_PRINT_KEY) signs in with the site's public
-- (publishable) key and sends its print key in the x-print-key header. With a print key that is on, it can only:
--   read    the orders of the last day and their items, the menu (to tell beverages from food), the printers,
--           the café's details (the top of the bill), and the print queues (kot_prints, bill_prints)
--   change  only what printing writes: an order's kot_printed_at / kot_reprint, a printer's last printed / problem /
--           test, the print queues; and note_print_helper() (it's running)
-- It can't see customers, their phones or rewards, payments, staff or alerts, or change menus, prices or settings.
--
--   print_helper_keys                 only a hash (sha256) of each key is kept; the key itself is shown once
--   make_print_helper_key()           owner: a new key (any older key stops working at once); returns the key
--   turn_off_print_helper_key()       owner: the key stops working at once
--   print_helper_key_status()         staff: is there a key on, when was it made, when was the helper last seen
--   is_print_helper()                 true for a request with a print key that is on
--   note_print_helper()               the helper checks in (as note_kot_helper does for the old helper)
--
-- The old way (npm run kot-helper with SUPABASE_SECRET_KEY in .env) keeps working.
-- Safe to run again. Run it in the Supabase SQL Editor; it ends with "ready".

begin;

create table if not exists public.print_helper_keys (
  id             uuid primary key default gen_random_uuid(),
  key_hash       text not null unique,       -- sha256 of the key, in hex
  made_at        timestamptz not null default now(),
  made_by        uuid,                       -- the owner's login
  turned_off_at  timestamptz,                -- null: this key works
  last_seen_at   timestamptz                 -- the helper last checked in with it
);
-- only one key works at a time
create unique index if not exists print_helper_keys_one_on on public.print_helper_keys (turned_off_at) nulls not distinct where turned_off_at is null;

alter table public.print_helper_keys enable row level security;
revoke all on public.print_helper_keys from anon, authenticated;
grant all on public.print_helper_keys to service_role;

-- the request's print key, if it is one that works. "security definer": the keys table stays closed to everyone else
create or replace function public.is_print_helper()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.print_helper_keys k
    where k.turned_off_at is null
      and k.key_hash = encode(sha256(convert_to(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-print-key', ''), 'UTF8')), 'hex')
      and char_length(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-print-key', '')) >= 40
  );
$$;
revoke all on function public.is_print_helper() from public;
grant execute on function public.is_print_helper() to anon, authenticated, service_role;

create or replace function public.make_print_helper_key()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := 'kpk_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'owner_only' using hint = 'Only the owner can make a print key.';
  end if;
  update public.print_helper_keys set turned_off_at = now() where turned_off_at is null;
  insert into public.print_helper_keys (key_hash, made_by) values (encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), auth.uid());
  return v_key;
end;
$$;
revoke all on function public.make_print_helper_key() from public, anon;
grant execute on function public.make_print_helper_key() to authenticated;

create or replace function public.turn_off_print_helper_key()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'owner_only' using hint = 'Only the owner can turn off the print key.';
  end if;
  update public.print_helper_keys set turned_off_at = now() where turned_off_at is null;
end;
$$;
revoke all on function public.turn_off_print_helper_key() from public, anon;
grant execute on function public.turn_off_print_helper_key() to authenticated;

create or replace function public.print_helper_key_status()
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select case when private.current_staff_role() is null then null else
    coalesce((select json_build_object('has_key', true, 'made_at', made_at, 'last_seen_at', last_seen_at)
              from public.print_helper_keys where turned_off_at is null),
             json_build_object('has_key', false, 'made_at', null, 'last_seen_at', null)) end;
$$;
revoke all on function public.print_helper_key_status() from public, anon;
grant execute on function public.print_helper_key_status() to authenticated;

-- the helper checks in: the same as note_kot_helper (035), for a helper with a print key
create or replace function public.note_print_helper()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_print_helper() then
    raise exception 'not_allowed' using hint = 'This print key is wrong or has been turned off.';
  end if;
  update public.kot_helper set seen_at = now() where id;
  update public.print_helper_keys set last_seen_at = now() where turned_off_at is null;
  delete from public.kot_prints where printed_at is null and claimed_at < now() - interval '2 minutes';
  update public.kot_printers set test_requested_at = null where test_requested_at < now() - interval '2 minutes';
end;
$$;
revoke all on function public.note_print_helper() from public;
grant execute on function public.note_print_helper() to anon, service_role;

-- ---------------------------------------------------------------------------
-- What the print helper may read and write (anon with a print key; nobody else as anon)
-- ---------------------------------------------------------------------------
grant usage on schema public to anon;
grant select on public.orders, public.order_items, public.menu_items, public.cafe_settings,
  public.kot_printers, public.kot_prints, public.bill_prints to anon;
grant update (kot_printed_at, kot_reprint) on public.orders to anon;
grant update (last_printed_at, problem, problem_at, test_requested_at) on public.kot_printers to anon;
grant insert (order_id, printer_id, requested_at, prints, claimed_at, printed_at),
  update (prints, claimed_at, printed_at), delete on public.kot_prints to anon;
grant update (claimed_at, printed_at, printer_id, problem) on public.bill_prints to anon;

drop policy if exists "print helper reads orders" on public.orders;
create policy "print helper reads orders" on public.orders for select to anon
  using ((select public.is_print_helper()) and placed_at > now() - interval '1 day');
drop policy if exists "print helper marks orders printed" on public.orders;
create policy "print helper marks orders printed" on public.orders for update to anon
  using ((select public.is_print_helper()) and placed_at > now() - interval '1 day')
  with check ((select public.is_print_helper()));

drop policy if exists "print helper reads order items" on public.order_items;
create policy "print helper reads order items" on public.order_items for select to anon
  using ((select public.is_print_helper()) and exists (select 1 from public.orders o where o.id = order_id and o.placed_at > now() - interval '1 day'));

drop policy if exists "print helper reads the menu" on public.menu_items;
create policy "print helper reads the menu" on public.menu_items for select to anon
  using ((select public.is_print_helper()));

drop policy if exists "print helper reads the settings" on public.cafe_settings;
create policy "print helper reads the settings" on public.cafe_settings for select to anon
  using ((select public.is_print_helper()));

drop policy if exists "print helper reads printers" on public.kot_printers;
create policy "print helper reads printers" on public.kot_printers for select to anon
  using ((select public.is_print_helper()));
drop policy if exists "print helper notes printers" on public.kot_printers;
create policy "print helper notes printers" on public.kot_printers for update to anon
  using ((select public.is_print_helper())) with check ((select public.is_print_helper()));

drop policy if exists "print helper reads kot prints" on public.kot_prints;
create policy "print helper reads kot prints" on public.kot_prints for select to anon
  using ((select public.is_print_helper()));
drop policy if exists "print helper adds kot prints" on public.kot_prints;
create policy "print helper adds kot prints" on public.kot_prints for insert to anon
  with check ((select public.is_print_helper()));
drop policy if exists "print helper changes kot prints" on public.kot_prints;
create policy "print helper changes kot prints" on public.kot_prints for update to anon
  using ((select public.is_print_helper())) with check ((select public.is_print_helper()));
drop policy if exists "print helper removes kot prints" on public.kot_prints;
create policy "print helper removes kot prints" on public.kot_prints for delete to anon
  using ((select public.is_print_helper()));

drop policy if exists "print helper reads bill prints" on public.bill_prints;
create policy "print helper reads bill prints" on public.bill_prints for select to anon
  using ((select public.is_print_helper()) and requested_at > now() - interval '1 day');
drop policy if exists "print helper notes bill prints" on public.bill_prints;
create policy "print helper notes bill prints" on public.bill_prints for update to anon
  using ((select public.is_print_helper()) and requested_at > now() - interval '1 day')
  with check ((select public.is_print_helper()));

commit;

notify pgrst, 'reload schema';

select case when to_regclass('public.print_helper_keys') is not null
             and to_regprocedure('public.make_print_helper_key()') is not null
             and to_regprocedure('public.note_print_helper()') is not null
            then 'ready' else 'not finished: run this file again' end as print_helper_key;


-- ============================== 049_reprint-old-bills.sql ==============================

-- 049: the print key's helper (the KOT exe) can print a bill again from Payments > Bills, even an old one.
--
-- With 048 the print key reads only the orders of the last day. A bill printed again from Payments > Bills can be older,
-- so the helper can now also read an order (and its items) that is on a bill waiting to print (bill_prints, asked for
-- in the last day and not printed yet). Nothing else changes: once that bill is printed, the order is out of reach again.
--
--   is_bill_to_print(order id)   true for the print helper while that order is on a bill waiting to print
--
-- Run it in the Supabase SQL Editor, after 048_print-helper-key.sql. Safe to run again; it ends with "ready".
-- Without it, the Print button still works for bills of the last day.

begin;

create or replace function public.is_bill_to_print(p_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_print_helper() and exists (
    select 1 from public.bill_prints b
    where p_order_id = any (b.order_ids) and b.printed_at is null and b.requested_at > now() - interval '1 day');
$$;
revoke all on function public.is_bill_to_print(uuid) from public;
grant execute on function public.is_bill_to_print(uuid) to anon;

drop policy if exists "print helper reads orders" on public.orders;
create policy "print helper reads orders" on public.orders for select to anon
  using ((select public.is_print_helper()) and (placed_at > now() - interval '1 day' or public.is_bill_to_print(id)));

drop policy if exists "print helper reads order items" on public.order_items;
create policy "print helper reads order items" on public.order_items for select to anon
  using ((select public.is_print_helper()) and exists (select 1 from public.orders o where o.id = order_id
    and (o.placed_at > now() - interval '1 day' or public.is_bill_to_print(o.id))));

commit;

notify pgrst, 'reload schema';

select case when to_regprocedure('public.is_bill_to_print(uuid)') is not null
            then 'ready' else 'not finished: run this file again' end as reprint_old_bills;


-- ============================== 050_water-category.sql ==============================

-- 050: a "Water" section on the menu, for water bottles.
--
-- Adds the section to menu_categories, with the drinks: right after "Tea and hot drinks" (before "Breakfast").
-- Then it's in the Category list in Admin > Menu & pricing, to add "Water Bottle" with its price (and a photo).
-- The section shows on the customer site once it has an item on sale. Its items print on the BOT printer with the other
-- beverages (DRINK_CATS in menu-data.js has "water").
-- Nothing else changes: no items are added, and no add-ons go with it.
--
-- Run it in the Supabase SQL Editor. Safe to run again (a section already there is left as it is); it ends with "ready".

begin;

insert into public.menu_categories (id, name, sort_order)
select 'water', 'Water',
  coalesce(
    -- halfway between "Tea and hot drinks" and the section after it
    (select (t.sort_order + coalesce((select min(n.sort_order) from public.menu_categories n where n.sort_order > t.sort_order), t.sort_order + 10)) / 2
       from public.menu_categories t where t.id = 'tea'),
    (select max(sort_order) + 10 from public.menu_categories),
    10)
on conflict (id) do nothing;

commit;

notify pgrst, 'reload schema';

select case when exists (select 1 from public.menu_categories where id = 'water')
            then 'ready' else 'not finished: run this file again' end as water_section;


-- ============================== 051_one-bill-per-table.sql ==============================

-- 051: one bill for a table's whole visit.
--
-- Before: every order got its own bill number, so a table that ordered twice had Bill 198 and Bill 199.
-- Now:    the first order at a free table starts a new bill; every later order at that table (from the customer's phone
--         or added by staff) joins the SAME bill number, however long apart. Once the table is cleared (Clear table, or
--         everyone has paid), the next order there starts a new bill. Each order still has its own KOT / BOT number.
--         Takeaway (table 0) is not changed: every takeaway order is its own bill.
--         A table's visit is the same as on admin > Tables: its orders of today (India time) since it was last cleared.
--
--   orders.running_bill_number   no longer unique: the orders of one table visit share it
--   give_bill_number()           gives a dine-in order the bill number of its table's visit, or the next number
--   set_bill_service_charge()    takes the service charge off (or puts it back) for the WHOLE bill: every unpaid order on it.
--                                An order that joins a bill without the service charge comes without it too.
--   edit_bill_payment()          Payments > Edit for a bill of several orders: the money is shared out over them, oldest
--                                first, as when it was paid (pay_orders, 042). Every change is kept in payment_edits (044).
--
-- Old bills keep their numbers. Bill numbers still never repeat: they go up once per table visit, not once per order.
-- Run it in the Supabase SQL Editor, after 050_water-category.sql. Safe to run again; it ends with "ready".

begin;

-- the orders of one table visit share a number now
drop index if exists public.orders_running_bill_number;
create index if not exists orders_running_bill_number_bill on public.orders (running_bill_number);

-- ---------------------------------------------------------------------------
-- The bill number, when an order is placed
-- ---------------------------------------------------------------------------
create or replace function private.give_bill_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_since   timestamptz;
  v_number  bigint;
  v_removed boolean;
  v_food    integer;
  v_gst     integer;
begin
  if new.placed_at is null or new.running_bill_number is not null then
    return new;
  end if;

  if coalesce(new.table_number, 0) <> 0 then
    -- two orders at the same table at the same moment wait for each other here, so they get the same bill
    perform pg_advisory_xact_lock(hashtext('kaapi-table-bill'), new.table_number);
    -- the table's visit: today (India time), since it was last cleared
    v_since := greatest(
      coalesce((select cleared_at from public.table_clearings where table_number = new.table_number), '-infinity'::timestamptz),
      (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'));
    select running_bill_number into v_number from public.orders
    where table_number = new.table_number and placed_at is not null and running_bill_number is not null
      and placed_at > v_since and id <> new.id
    order by placed_at desc
    limit 1;

    if v_number is not null then
      new.running_bill_number := v_number;
      -- the service charge was taken off this bill: the new order comes without it too (GST worked out again, as in 036)
      select exists (
        select 1 from public.orders
        where running_bill_number = v_number and table_number = new.table_number and status <> 'cancelled'
          and service_charge = 0 and cgst > 0 and subtotal - drink_off - dessert_off - discount >= 10
      ) into v_removed;
      if v_removed and coalesce(new.service_charge, 0) > 0 then
        v_food := new.subtotal - coalesce(new.drink_off, 0) - coalesce(new.dessert_off, 0) - coalesce(new.discount, 0);
        v_gst := round(v_food * 2.5 / 100);
        new.service_charge := 0;
        new.cgst := v_gst;
        new.sgst := v_gst;
        new.total := v_food + 2 * v_gst;
      end if;
      return new;
    end if;
  end if;

  -- a new bill: the next number (an order that fails to save gives it back, so there are no gaps)
  update private.bill_counter set last_number = last_number + 1 where id returning last_number into new.running_bill_number;
  return new;
end;
$$;
revoke all on function private.give_bill_number() from public, anon, authenticated;
drop trigger if exists orders_give_bill_number on public.orders;
create trigger orders_give_bill_number before insert or update of placed_at on public.orders
  for each row execute function private.give_bill_number();

-- ---------------------------------------------------------------------------
-- The service charge on a bill, on or off: every unpaid order on it. Returns the bill's new total.
-- The percents and the rounding are the ones in menu-data.js (CHARGES, chargesOn): change both together.
-- ---------------------------------------------------------------------------
create or replace function public.set_bill_service_charge(p_order_id uuid, p_is_on boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role    text := private.current_staff_role();
  v_order   public.orders%rowtype;
  v_row     public.orders%rowtype;
  v_food    integer;
  v_service integer;
  v_gst     integer;
  v_count   integer := 0;
begin
  if v_role is null or (v_role <> 'owner' and not exists (
    select 1 from public.role_permissions where role = v_role and permission = 'service-charge' and is_allowed
  )) then
    raise exception 'not_allowed' using hint = 'Only the owner, or a role the owner allows, can change the service charge.';
  end if;

  select * into v_order from public.orders where id = p_order_id and placed_at is not null;
  if not found then raise exception 'order_not_found'; end if;
  if v_order.status = 'cancelled' then raise exception 'already_cancelled'; end if;

  -- every unpaid order on this bill (locked, so a payment can't slip in between)
  for v_row in
    select * from public.orders
    where placed_at is not null and status <> 'cancelled' and paid_at is null
      and (id = p_order_id or (running_bill_number = v_order.running_bill_number and table_number = v_order.table_number))
    order by placed_at, id
    for update
  loop
    v_food := v_row.subtotal - v_row.drink_off - v_row.dessert_off - v_row.discount;
    -- a bill from before GST (033): it has no charges, and none are added to it now. From Rs 20 up, a newer bill always has GST.
    if v_row.cgst = 0 and v_food >= 20 then
      if v_row.id = p_order_id then raise exception 'no_charges_on_bill'; end if;
      continue;
    end if;
    v_service := case when p_is_on then round(v_food * 5 / 100.0) else 0 end;
    v_gst := round((v_food + v_service) * 2.5 / 100);
    update public.orders set
      service_charge = v_service, cgst = v_gst, sgst = v_gst, total = v_food + v_service + 2 * v_gst
    where id = v_row.id;
    v_count := v_count + 1;
  end loop;
  if v_count = 0 then raise exception 'already_paid'; end if;

  return (select coalesce(sum(total), 0) from public.orders
          where placed_at is not null and status <> 'cancelled'
            and (id = p_order_id or (running_bill_number = v_order.running_bill_number and table_number = v_order.table_number)));
end;
$$;
revoke all on function public.set_bill_service_charge(uuid, boolean) from public, anon;
grant execute on function public.set_bill_service_charge(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Payments > Edit for a bill of several orders: the owner or a manager changes how it was paid, with the reason.
-- The new amounts must add up to the bill. They are shared out over its orders oldest first (as pay_orders does), and
-- each order whose payment changes gets the change and a row in payment_edits.
-- ---------------------------------------------------------------------------
create or replace function public.edit_bill_payment(p_order_ids uuid[], p_payments jsonb, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_methods    text[] := array['UPI', 'Card', 'Cash'];
  v_method     text;
  v_amount     integer;
  v_paying     integer := 0;
  v_due        integer := 0;
  v_left       jsonb := '{}'::jsonb;
  v_order      record;
  v_count      integer := 0;
  v_changed    integer := 0;
  v_bill       bigint;
  v_table      integer;
  v_need       integer;
  v_take       integer;
  v_split      jsonb;
  v_most       text;
  v_new_split  jsonb;
  v_old_split  jsonb;
  v_reason     text := btrim(coalesce(p_reason, ''));
  v_staff_name text;
begin
  if (select private.current_staff_role()) is null or (select private.current_staff_role()) not in ('owner', 'manager') then
    raise exception 'not_allowed';
  end if;
  if char_length(v_reason) < 3 then raise exception 'reason_needed'; end if;
  if char_length(v_reason) > 300 then raise exception 'reason_too_long'; end if;
  if p_order_ids is null or cardinality(p_order_ids) = 0 then raise exception 'order_not_found'; end if;

  -- the payments: only UPI, Card and Cash, whole rupees, none below zero
  if p_payments is null or jsonb_typeof(p_payments) <> 'object' or p_payments = '{}'::jsonb then
    raise exception 'bad_payment';
  end if;
  for v_method in select jsonb_object_keys(p_payments) loop
    if not v_method = any (v_methods) or jsonb_typeof(p_payments -> v_method) <> 'number' then
      raise exception 'bad_payment';
    end if;
    v_amount := (p_payments ->> v_method)::numeric;
    if v_amount < 0 or v_amount <> (p_payments ->> v_method)::numeric then
      raise exception 'bad_payment';
    end if;
    v_left := v_left || jsonb_build_object(v_method, v_amount);
    v_paying := v_paying + v_amount;
  end loop;

  -- the orders: all there, one bill, all paid, none cancelled (locked, so two screens can't change them at once)
  for v_order in
    select id, status, paid_at, total, running_bill_number, table_number from public.orders
    where id = any (p_order_ids) and placed_at is not null
    order by placed_at, id
    for update
  loop
    if v_order.status = 'cancelled' then raise exception 'already_cancelled'; end if;
    if v_order.paid_at is null then raise exception 'not_paid'; end if;
    if v_bill is not null and (v_bill <> v_order.running_bill_number or v_table <> v_order.table_number) then raise exception 'different_bills'; end if;
    v_bill := v_order.running_bill_number;
    v_table := v_order.table_number;
    v_due := v_due + v_order.total;
    v_count := v_count + 1;
  end loop;
  if v_count <> cardinality(p_order_ids) then raise exception 'order_not_found'; end if;
  if v_paying <> v_due then
    raise exception 'amounts_dont_match' using detail = json_build_object('due', v_due, 'paying', v_paying)::text;
  end if;

  select full_name into v_staff_name from public.staff_members where user_id = auth.uid();

  -- share the money out, oldest order first; each order's own payment adds up to its total
  for v_order in
    select id, total, payment_method, payment_split from public.orders where id = any (p_order_ids) order by placed_at, id
  loop
    v_need := v_order.total;
    v_split := '{}'::jsonb;
    foreach v_method in array v_methods loop
      v_amount := coalesce((v_left ->> v_method)::integer, 0);
      continue when v_amount = 0 or v_need = 0;
      v_take := least(v_amount, v_need);
      v_split := v_split || jsonb_build_object(v_method, v_take);
      v_left := v_left || jsonb_build_object(v_method, v_amount - v_take);
      v_need := v_need - v_take;
    end loop;
    -- the method that paid the most of this order (a ₹0 order: the first method given)
    select key into v_most from jsonb_each_text(v_split) order by value::integer desc, array_position(v_methods, key) limit 1;
    if v_most is null then
      select m into v_most from unnest(v_methods) as m where p_payments ? m and (p_payments ->> m)::integer > 0 limit 1;
    end if;
    if v_most is null then
      select m into v_most from unnest(v_methods) as m where p_payments ? m limit 1;
    end if;
    v_new_split := case when (select count(*) from jsonb_object_keys(v_split)) > 1 then v_split end;
    v_old_split := case when v_order.payment_split is not null and (select count(*) from jsonb_object_keys(v_order.payment_split)) > 1 then v_order.payment_split end;
    continue when v_most = v_order.payment_method and v_new_split is not distinct from v_old_split;

    insert into public.payment_edits (order_id, old_method, old_split, new_method, new_split, reason, edited_by_name)
    values (v_order.id, v_order.payment_method, v_old_split, v_most, v_new_split, v_reason, v_staff_name);
    update public.orders set
      payment_method = v_most,
      payment_split = v_new_split,
      payment_edited_at = now(),
      payment_edited_by_name = v_staff_name,
      payment_edit_reason = v_reason
    where id = v_order.id;
    v_changed := v_changed + 1;
  end loop;
  if v_changed = 0 then raise exception 'no_change'; end if;

  return jsonb_build_object('changed', v_changed);
end;
$$;
revoke all on function public.edit_bill_payment(uuid[], jsonb, text) from public, anon;
grant execute on function public.edit_bill_payment(uuid[], jsonb, text) to authenticated;

commit;

notify pgrst, 'reload schema';

select case when to_regprocedure('public.edit_bill_payment(uuid[], jsonb, text)') is not null
             and position('kaapi-table-bill' in pg_get_functiondef('private.give_bill_number()'::regprocedure)) > 0
            then 'ready' else 'not finished: run this file again' end as one_bill_per_table;
