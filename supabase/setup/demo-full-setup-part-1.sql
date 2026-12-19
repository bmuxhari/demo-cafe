-- Demo Cafe: new Supabase project, PART 1 of 2 (migrations 001_initial-schema.sql to 014_order-cancel.sql, 14 files).
-- Supabase > SQL Editor > New query > paste ALL of this file > Run. Then tell Claude: it loads the starting menu
-- (npm run supabase:seed-menu), and only after that run demo-full-setup-part-2.sql.
-- Made by joining supabase/migrations in name order; each file keeps its own begin/commit.


-- ============================== 001_initial-schema.sql ==============================

-- Kaapi: first tables. Run once in Supabase > SQL Editor (paste all of it, press Run).
--
-- Who can reach what:
--   * The Node server uses the SECRET key, which skips row-level security. Customers (WhatsApp login) only ever go through it.
--   * The admin panel logs in with Supabase Auth and uses the PUBLISHABLE key. The rules below only let people
--     listed in staff_members (and still active) read data, and only some roles change it.
--   * Visitors who are not logged in (the "anon" role) get nothing.
--
-- Money is in whole rupees (integers), the same as menu-data.js.

begin;

-- ---------------------------------------------------------------------------
-- Helpers live in a "private" schema that the Data API does not expose.
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

create or replace function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- staff_members: who may use the admin panel. One row per Supabase Auth user.
-- ---------------------------------------------------------------------------
create table public.staff_members (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null check (char_length(full_name) between 1 and 80),
  role        text not null default 'cashier' check (role in ('owner', 'manager', 'cashier', 'kitchen')),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
comment on table public.staff_members is 'Admin panel users. role: owner > manager > cashier / kitchen.';

create trigger staff_members_touch before update on public.staff_members
  for each row execute function private.touch_updated_at();

-- The signed-in person's role, or null if they are not active staff. "security definer" lets the
-- rules below look at staff_members without tripping over staff_members' own rules.
create or replace function private.current_staff_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select role from public.staff_members
  where user_id = (select auth.uid()) and is_active;
$$;

revoke all on function private.current_staff_role() from public, anon;
grant execute on function private.current_staff_role() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- customers: people who log in on the site with a WhatsApp code.
-- ---------------------------------------------------------------------------
create table public.customers (
  id           uuid primary key default gen_random_uuid(),
  phone        text not null unique check (phone ~ '^[6-9][0-9]{9}$'),  -- 10-digit Indian mobile, no +91
  name         text not null check (char_length(name) between 2 and 40),
  stars        integer not null default 0 check (stars >= 0),           -- stars this month
  stars_month  text not null default to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM'),
  rewards      integer not null default 0 check (rewards >= 0),         -- rewards waiting to be used
  joined_at    timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create trigger customers_touch before update on public.customers
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- customer_sessions: login cookies. Only a hash of the cookie is stored. Server only.
-- ---------------------------------------------------------------------------
create table public.customer_sessions (
  token_hash   text primary key,
  customer_id  uuid not null references public.customers (id) on delete cascade,
  expires_at   timestamptz not null,
  created_at   timestamptz not null default now()
);
create index customer_sessions_customer_idx on public.customer_sessions (customer_id);
create index customer_sessions_expires_idx on public.customer_sessions (expires_at);

-- ---------------------------------------------------------------------------
-- orders and order_items
-- ---------------------------------------------------------------------------
create table public.orders (
  id                uuid primary key default gen_random_uuid(),
  order_number      bigint generated always as identity (start with 101) unique,  -- the number shown to guests
  customer_id       uuid not null references public.customers (id) on delete restrict,
  customer_name     text not null,               -- name at the time of ordering
  table_number      integer not null check (table_number >= 1),
  subtotal          integer not null check (subtotal >= 0),
  discount          integer not null default 0 check (discount >= 0),
  discount_percent  integer not null default 0 check (discount_percent between 0 and 100),
  used_reward       boolean not null default false,
  total             integer not null check (total >= 0),
  status            text not null default 'placed' check (status in ('placed', 'preparing', 'ready', 'served')),
  star_earned       boolean not null default false,
  reward_earned     boolean not null default false,
  has_spin          boolean not null default false,
  prize             text,
  prize_given       boolean not null default false,
  request_key       text,                        -- stops the same tap from making two orders
  created_at        timestamptz not null default now(),
  placed_at         timestamptz,
  updated_at        timestamptz not null default now(),
  check (total = subtotal - discount)
);
create index orders_customer_idx on public.orders (customer_id, created_at desc);
create index orders_open_idx on public.orders (status) where status <> 'served';
create unique index orders_request_key_idx on public.orders (customer_id, request_key) where request_key is not null;

create trigger orders_touch before update on public.orders
  for each row execute function private.touch_updated_at();

create table public.order_items (
  id            bigint generated always as identity primary key,
  order_id      uuid not null references public.orders (id) on delete cascade,
  menu_item_id  text not null,                   -- the id from menu-data.js, e.g. 'spanish-latte'
  item_name     text not null,                   -- name and price at the time of ordering
  unit_price    integer not null check (unit_price >= 0),
  quantity      integer not null check (quantity between 1 and 20),
  line_total    integer generated always as (unit_price * quantity) stored
);
create index order_items_order_idx on public.order_items (order_id);

-- ---------------------------------------------------------------------------
-- Access. Grant only what the admin panel needs; the rules below narrow it further.
-- ---------------------------------------------------------------------------
revoke all on public.staff_members, public.customers, public.customer_sessions, public.orders, public.order_items from anon, authenticated;
grant all on public.staff_members, public.customers, public.customer_sessions, public.orders, public.order_items to service_role;

grant select, insert, update, delete on public.staff_members to authenticated;
grant select on public.customers, public.orders, public.order_items to authenticated;
grant update (status, prize_given) on public.orders to authenticated;   -- staff move orders along, nothing else

alter table public.staff_members     enable row level security;
alter table public.customers         enable row level security;
alter table public.customer_sessions enable row level security;   -- no rules at all: server only
alter table public.orders            enable row level security;
alter table public.order_items       enable row level security;

-- staff_members: everyone sees their own row (so the panel can tell a non-staff login apart);
-- active staff see the team; only an owner adds, changes or removes staff.
create policy "staff see themselves and the team" on public.staff_members
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.current_staff_role()) is not null);

create policy "owners add staff" on public.staff_members
  for insert to authenticated
  with check ((select private.current_staff_role()) = 'owner');

create policy "owners change staff" on public.staff_members
  for update to authenticated
  using ((select private.current_staff_role()) = 'owner')
  with check ((select private.current_staff_role()) = 'owner');

create policy "owners remove staff" on public.staff_members
  for delete to authenticated
  using ((select private.current_staff_role()) = 'owner' and user_id <> (select auth.uid()));  -- an owner can't remove themselves

-- customers: owners and managers only (phone numbers are personal data).
create policy "managers see customers" on public.customers
  for select to authenticated
  using ((select private.current_staff_role()) in ('owner', 'manager'));

-- orders and their items: any active staff member.
create policy "staff see orders" on public.orders
  for select to authenticated
  using ((select private.current_staff_role()) is not null);

create policy "staff update order status" on public.orders
  for update to authenticated
  using ((select private.current_staff_role()) is not null)
  with check ((select private.current_staff_role()) is not null);

create policy "staff see order items" on public.order_items
  for select to authenticated
  using ((select private.current_staff_role()) is not null);

commit;


-- ============================== 002_place-order-function.sql ==============================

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


-- ============================== 003_menu-and-rules.sql ==============================

-- Kaapi: the menu and the cafe's rules. Run once in Supabase > SQL Editor, after 002_place-order-function.sql.
-- Then fill it with the real menu: npm run supabase:seed-menu (copies what menu-data.js has today).
--
-- The website reads these through the server (/api/menu). Staff can read them in the admin panel;
-- owners and managers can change them. Visitors who are not logged in get nothing directly.
-- Ids are lowercase words with dashes, e.g. 'spanish-latte'. Prices are whole rupees.

begin;

-- ---------------------------------------------------------------------------
-- Categories and items
-- ---------------------------------------------------------------------------
create table public.menu_categories (
  id             text primary key check (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name           text not null check (char_length(name) between 1 and 60),
  cover_item_id  text,                          -- the item whose photo stands for the category on the home page
  sort_order     integer not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table public.menu_items (
  id            text primary key check (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  category_id   text not null references public.menu_categories (id) on update cascade on delete restrict,
  name          text not null check (char_length(name) between 1 and 80),
  note          text not null default '' check (char_length(note) <= 60),   -- e.g. 'Chef special', '20 min'
  price         integer not null check (price between 0 and 100000),
  photo_path    text,                           -- under public/images, e.g. 'menu/latte.jpg'
  is_available  boolean not null default true,  -- false = sold out: hidden from the site, can't be ordered
  popular_rank  integer check (popular_rank > 0), -- 1, 2, 3 … = shown first under "Popular drinks"; empty = not shown
  sort_order    integer not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index menu_items_category_idx on public.menu_items (category_id, sort_order);
create unique index menu_items_popular_rank_idx on public.menu_items (popular_rank) where popular_rank is not null;

alter table public.menu_categories
  add constraint menu_categories_cover_item_fk foreign key (cover_item_id)
  references public.menu_items (id) on update cascade on delete set null;

-- Which add-ons can go on the dishes of a category (e.g. whipped cream on hot coffee)
create table public.menu_add_on_rules (
  category_id     text not null references public.menu_categories (id) on update cascade on delete cascade,
  add_on_item_id  text not null references public.menu_items (id) on update cascade on delete cascade,
  sort_order      integer not null default 0,
  primary key (category_id, add_on_item_id)
);

-- ---------------------------------------------------------------------------
-- The cafe's rules: one row of settings, the order offers, the treat wheel
-- ---------------------------------------------------------------------------
create table public.cafe_settings (
  id              boolean primary key default true check (id),   -- there is only ever one row
  table_count     integer not null check (table_count between 1 and 200),
  stars_needed    integer not null check (stars_needed between 1 and 50),     -- orders in a month for a reward
  star_min_order  integer not null check (star_min_order >= 0),               -- rupees an order must reach to earn a star
  reward_percent  integer not null check (reward_percent between 1 and 100),
  spin_min_order  integer not null check (spin_min_order >= 0),               -- order size that earns a spin of the wheel
  updated_at      timestamptz not null default now()
);

create table public.order_offers (
  id            bigint generated always as identity primary key,
  min_subtotal  integer not null unique check (min_subtotal > 0),   -- spend at least this (before any discount) …
  percent_off   integer not null check (percent_off between 1 and 100),  -- … to get this much off
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.wheel_prizes (
  name           text primary key check (char_length(name) between 1 and 40),
  photo_item_id  text references public.menu_items (id) on update cascade on delete set null,
  is_active      boolean not null default true,   -- false = no longer won, but old orders still show its photo
  sort_order     integer not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create trigger menu_categories_touch before update on public.menu_categories for each row execute function private.touch_updated_at();
create trigger menu_items_touch      before update on public.menu_items      for each row execute function private.touch_updated_at();
create trigger cafe_settings_touch   before update on public.cafe_settings   for each row execute function private.touch_updated_at();
create trigger order_offers_touch    before update on public.order_offers    for each row execute function private.touch_updated_at();
create trigger wheel_prizes_touch    before update on public.wheel_prizes    for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
revoke all on public.menu_categories, public.menu_items, public.menu_add_on_rules, public.cafe_settings, public.order_offers, public.wheel_prizes
  from anon, authenticated;
grant all on public.menu_categories, public.menu_items, public.menu_add_on_rules, public.cafe_settings, public.order_offers, public.wheel_prizes
  to service_role;
grant select, insert, update, delete on public.menu_categories, public.menu_items, public.menu_add_on_rules, public.order_offers, public.wheel_prizes
  to authenticated;
grant select, update on public.cafe_settings to authenticated;   -- the one settings row is never added or removed from the admin

alter table public.menu_categories   enable row level security;
alter table public.menu_items        enable row level security;
alter table public.menu_add_on_rules enable row level security;
alter table public.cafe_settings     enable row level security;
alter table public.order_offers      enable row level security;
alter table public.wheel_prizes      enable row level security;

-- Every active staff member can read the menu and rules; owners and managers can change them.
do $$
declare
  t text;
begin
  foreach t in array array['menu_categories', 'menu_items', 'menu_add_on_rules', 'cafe_settings', 'order_offers', 'wheel_prizes'] loop
    execute format('create policy "staff read %1$s" on public.%1$I for select to authenticated using ((select private.current_staff_role()) is not null)', t);
    execute format('create policy "managers change %1$s" on public.%1$I for update to authenticated using ((select private.current_staff_role()) in (''owner'', ''manager'')) with check ((select private.current_staff_role()) in (''owner'', ''manager''))', t);
    if t <> 'cafe_settings' then
      execute format('create policy "managers add %1$s" on public.%1$I for insert to authenticated with check ((select private.current_staff_role()) in (''owner'', ''manager''))', t);
      execute format('create policy "managers remove %1$s" on public.%1$I for delete to authenticated using ((select private.current_staff_role()) in (''owner'', ''manager''))', t);
    end if;
  end loop;
end;
$$;

commit;


-- ============================== 004_wheel-on-off.sql ==============================

-- Kaapi: an on/off switch for the treat wheel (admin > Offers > Edit wheel).
-- Run once in Supabase > SQL Editor, after 003_menu-and-rules.sql. Off = no order gets a spin.

alter table public.cafe_settings
  add column if not exists wheel_is_on boolean not null default true;


-- ============================== 005_table-clearings.sql ==============================

-- Kaapi: when each table was last cleared (admin > Tables > Clear table).
-- Run once in Supabase > SQL Editor, after 004_wheel-on-off.sql.
-- A table counts as "in use" from its first order of the day after it was last cleared.
-- One row per table; clearing again just moves cleared_at on. The time is always the database's own
-- clock (set by the trigger below), so it lines up with orders.placed_at whatever the device's clock says.

create table if not exists public.table_clearings (
  table_number integer primary key check (table_number > 0),
  cleared_at   timestamptz not null default now(),
  cleared_by   uuid references auth.users (id) on delete set null
);

create or replace function private.stamp_table_clearing()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.cleared_at := now();
  new.cleared_by := auth.uid();
  return new;
end;
$$;

drop trigger if exists table_clearings_stamp on public.table_clearings;
create trigger table_clearings_stamp before insert or update on public.table_clearings
  for each row execute function private.stamp_table_clearing();

alter table public.table_clearings enable row level security;

revoke all on public.table_clearings from anon, authenticated;
grant all on public.table_clearings to service_role;
grant select, insert, update on public.table_clearings to authenticated;   -- no delete: a table is only ever cleared again

-- Any active staff member can see and clear tables (the cashier or a waiter clears them when guests leave)
drop policy if exists "staff see table clearings" on public.table_clearings;
create policy "staff see table clearings" on public.table_clearings
  for select to authenticated
  using ((select private.current_staff_role()) is not null);

drop policy if exists "staff clear tables" on public.table_clearings;
create policy "staff clear tables" on public.table_clearings
  for insert to authenticated
  with check ((select private.current_staff_role()) is not null);

drop policy if exists "staff clear tables again" on public.table_clearings;
create policy "staff clear tables again" on public.table_clearings
  for update to authenticated
  using ((select private.current_staff_role()) is not null)
  with check ((select private.current_staff_role()) is not null);


-- ============================== 006_drink-stars.sql ==============================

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


-- ============================== 007_kot-printing.sql ==============================

-- Kaapi: the kitchen ticket (KOT) printer.
-- Run once in Supabase > SQL Editor, after 006_drink-stars.sql.
--
-- The server prints each new order's KOT on the kitchen's LAN printer (server/KitchenKotPrinter.js).
-- kot_printed_at says when the ticket came out. It stays empty until the printer has taken the ticket,
-- so an order is never printed twice and one placed while the printer was off prints once it is back.

alter table public.orders
  add column if not exists kot_printed_at timestamptz;

-- orders placed before this printer existed never print
update public.orders set kot_printed_at = coalesce(placed_at, created_at)
where kot_printed_at is null;

-- the server looks for orders still waiting for their ticket every few seconds
create index if not exists orders_kot_waiting_idx on public.orders (placed_at)
  where kot_printed_at is null and placed_at is not null;

-- Staff in the admin panel can see it (they can already read orders); only the server (secret key) sets it.


-- ============================== 008_live-server.sql ==============================

-- Kaapi: the ordering server on Vercel, and the KOT print helper in the café.
-- Run once in Supabase > SQL Editor, after 007_kot-printing.sql.
--
-- On Vercel the server forgets everything between requests, so two things move into the database:
--   1. login_codes: the WhatsApp login code each phone is waiting to type in (it was kept in the server's memory).
--   2. The KOT print queue: Vercel can't reach the café's printer, so a print helper in the café
--      (server/KitchenKotHelper.js) prints the tickets. "Reprint KOT" now asks the helper to print one again.

-- ---------------------------------------------------------------------------
-- login_codes: one row per phone. Only the server (secret key) can see it.
-- ---------------------------------------------------------------------------
create table if not exists public.login_codes (
  phone       text primary key check (phone ~ '^[6-9][0-9]{9}$'),
  name        text not null,
  code_hash   text,                                   -- empty once used, or when sending failed
  tries       integer not null default 0 check (tries >= 0),
  sent_at     timestamptz not null default now(),
  sends       integer not null default 0 check (sends >= 0),   -- codes sent since sends_since (5 an hour at most)
  sends_since timestamptz not null default now()
);

alter table public.login_codes enable row level security;  -- no policies: staff and customers can't read it
revoke all on public.login_codes from anon, authenticated;
grant all on public.login_codes to service_role;

-- ---------------------------------------------------------------------------
-- orders: the KOT print queue
--   kot_requested_at: when the ticket was asked for (the order being placed, or "Reprint KOT")
--   kot_reprint:      the next ticket for this order says REPRINT
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists kot_requested_at timestamptz not null default now(),
  add column if not exists kot_reprint      boolean     not null default false;

update public.orders set kot_requested_at = coalesce(placed_at, created_at)
where kot_requested_at > coalesce(placed_at, created_at);

drop index if exists public.orders_kot_waiting_idx;
create index if not exists orders_kot_queue_idx on public.orders (kot_requested_at)
  where kot_printed_at is null and placed_at is not null;


-- ============================== 009_push-and-delete.sql ==============================

-- Kaapi: order alerts (web push) and customers deleting their own account.
-- Run once in Supabase > SQL Editor, after 008_live-server.sql.

-- ---------------------------------------------------------------------------
-- customer_push: the browsers that want a notification when a customer's order moves on.
-- One row per browser; the server sends to these and removes the ones a browser has dropped. Server only.
-- ---------------------------------------------------------------------------
create table if not exists public.customer_push (
  endpoint     text primary key,
  customer_id  uuid not null references public.customers (id) on delete cascade,
  p256dh       text not null,
  auth         text not null,
  created_at   timestamptz not null default now()
);
create index if not exists customer_push_customer_idx on public.customer_push (customer_id);
alter table public.customer_push enable row level security;   -- no rules at all: server only
revoke all on public.customer_push from anon, authenticated;
grant all on public.customer_push to service_role;

-- ---------------------------------------------------------------------------
-- A customer can delete their account. Their past orders stay for the café's records,
-- named "Guest" and no longer tied to anyone.
-- ---------------------------------------------------------------------------
alter table public.orders alter column customer_id drop not null;
alter table public.orders drop constraint if exists orders_customer_id_fkey;
alter table public.orders
  add constraint orders_customer_id_fkey foreign key (customer_id) references public.customers (id) on delete set null;


-- ============================== 010_removed-tables.sql ==============================

-- Kaapi: removing any table (Admin > Tables > Remove table).
-- Run once in Supabase > SQL Editor, after 009_push-and-delete.sql.
--
-- The café's tables are numbered 1 to table_count. Removing a table in the middle (say table 5 of 10) puts its number
-- in removed_tables instead of renumbering, so tables 6 to 10 keep their numbers and their printed QR stickers.
-- Adding a table brings a removed number back first (its old sticker works again), then the next new number.
-- The site, the server and the admin read it with the other cafe_settings; owners and managers can change it
-- (they can already update cafe_settings).

alter table public.cafe_settings
  add column if not exists removed_tables integer[] not null default '{}';

-- at least one table must be left
alter table public.cafe_settings drop constraint if exists cafe_settings_one_table_left;
alter table public.cafe_settings add constraint cafe_settings_one_table_left
  check (cardinality(removed_tables) < table_count);


-- ============================== 011_item-add-ons-switch.sql ==============================

-- 008: an on/off switch for add-ons on each menu item (admin > Menu > Edit item > Add-ons).
--
-- Add-ons still come from the item's category (menu_add_on_rules), e.g. whipped cream and ice cream for
-- Mocktails. Switch it off on an item that shouldn't get them, e.g. Fresh Lime Soda or Espresso.
-- Every item starts with it on, so nothing changes until someone switches an item off.
--
-- Run once in Supabase > SQL Editor, BEFORE the new site code goes live (the site reads this column).
-- Safe to run again.

alter table public.menu_items add column if not exists has_add_ons boolean not null default true;

comment on column public.menu_items.has_add_ons is
  'false = no add-ons on this item, even if its category has some (menu_add_on_rules)';


-- ============================== 012_order-news.sql ==============================

-- Kaapi: customers get a notification the moment staff move their order on (admin panel or kitchen screen).
-- Run once in Supabase > SQL Editor, after 011_item-add-ons-switch.sql.
--
-- notified_status is the last step the customer was told about ("being prepared", "ready").
-- The server compares it with status and sends the news once, even if several copies of it look at the same time.

alter table public.orders
  add column if not exists notified_status text not null default 'placed'
    check (notified_status in ('placed', 'preparing', 'ready', 'served'));

-- orders from before this never send old news
update public.orders set notified_status = status where notified_status <> status;


-- ============================== 013_admin-alerts-and-payments.sql ==============================

-- Kaapi: staff get a notification for every new order, and marking an order paid frees its table.
-- Run once in Supabase > SQL Editor, after 012_order-news.sql.

begin;

-- ---------------------------------------------------------------------------
-- staff_push: the staff browsers (phone or computer) that want a notification for every new order.
-- Staff turn it on with the bell at the top of the admin panel; each person sees and changes only their own.
-- The server reads them all to send the alerts (server/api.js).
-- ---------------------------------------------------------------------------
create table if not exists public.staff_push (
  endpoint    text primary key check (endpoint like 'https://%' and length(endpoint) <= 1000),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  p256dh      text not null check (length(p256dh) between 80 and 100),
  auth        text not null check (length(auth) between 16 and 30),
  created_at  timestamptz not null default now()
);
create index if not exists staff_push_user_idx on public.staff_push (user_id);
alter table public.staff_push enable row level security;

grant all on public.staff_push to service_role;
grant select, insert, update, delete on public.staff_push to authenticated;

drop policy if exists "staff see their own alerts" on public.staff_push;
create policy "staff see their own alerts" on public.staff_push
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "staff turn their alerts on" on public.staff_push;
create policy "staff turn their alerts on" on public.staff_push
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.current_staff_role()) is not null);

drop policy if exists "staff renew their alerts" on public.staff_push;
create policy "staff renew their alerts" on public.staff_push
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (select private.current_staff_role()) is not null);

drop policy if exists "staff turn their alerts off" on public.staff_push;
create policy "staff turn their alerts off" on public.staff_push
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Payments: when an order was paid, and how. Null while it's waiting to be paid.
-- Staff mark it on the Payments page.
-- ---------------------------------------------------------------------------
alter table public.orders add column if not exists paid_at timestamptz;
alter table public.orders add column if not exists payment_method text check (payment_method in ('UPI', 'Cash', 'Card'));
grant update (paid_at, payment_method) on public.orders to authenticated;   -- the "staff update order status" rule covers these too

-- Once every order on a table since it was last cleared is paid, the table is free for the next guests:
-- the same as "Clear table" on the Tables page.
create or replace function private.free_paid_table()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  last_cleared timestamptz;
begin
  if new.paid_at is null or old.paid_at is not null or new.table_number is null then
    return new;
  end if;
  select cleared_at into last_cleared from public.table_clearings where table_number = new.table_number;
  if exists (
    select 1 from public.orders
    where table_number = new.table_number
      and placed_at is not null
      and placed_at > coalesce(last_cleared, '-infinity'::timestamptz)
      and paid_at is null
      and id <> new.id
  ) then
    return new;   -- someone at the table still has to pay
  end if;
  insert into public.table_clearings (table_number) values (new.table_number)
    on conflict (table_number) do update set cleared_at = now();
  return new;
end;
$$;
revoke all on function private.free_paid_table() from public, anon, authenticated;

drop trigger if exists orders_free_paid_table on public.orders;
create trigger orders_free_paid_table after update of paid_at on public.orders
  for each row execute function private.free_paid_table();

commit;


-- ============================== 014_order-cancel.sql ==============================

-- Kaapi: the owner or a manager can cancel an order that isn't paid yet (an emergency, the guest had to leave),
-- with the reason. The order is never deleted: it stays in the records as "cancelled", with who cancelled it,
-- when and why, and it no longer counts as a sale. Customers can't cancel orders.
-- Run once in Supabase > SQL Editor, after 013_admin-alerts-and-payments.sql.

begin;

-- ---------------------------------------------------------------------------
-- "cancelled" joins the order steps (and the customer can be told about it: notified_status)
-- ---------------------------------------------------------------------------
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.orders'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ~ '^CHECK \(\(\(?(status|notified_status)\y'   -- \y: word end in Postgres (\b means backspace there)
  loop
    execute format('alter table public.orders drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders drop constraint if exists orders_notified_status_check;
alter table public.orders add constraint orders_status_check
  check (status in ('placed', 'preparing', 'ready', 'served', 'cancelled'));
alter table public.orders add constraint orders_notified_status_check
  check (notified_status in ('placed', 'preparing', 'ready', 'served', 'cancelled'));

-- who cancelled it, when and why. The name is kept as well, so it still shows if that staff login is removed.
alter table public.orders
  add column if not exists cancelled_at      timestamptz,
  add column if not exists cancelled_by      uuid references auth.users (id) on delete set null,
  add column if not exists cancelled_by_name text,
  add column if not exists cancel_reason     text check (char_length(cancel_reason) between 5 and 300);
alter table public.orders drop constraint if exists orders_cancelled_has_reason;
alter table public.orders add constraint orders_cancelled_has_reason
  check ((status = 'cancelled') = (cancelled_at is not null and cancel_reason is not null));
alter table public.orders drop constraint if exists orders_cancelled_not_paid;
alter table public.orders add constraint orders_cancelled_not_paid
  check (status <> 'cancelled' or paid_at is null);

-- ---------------------------------------------------------------------------
-- Guard: staff logins may move an order's status along, but only cancel_order() can cancel one,
-- and a cancelled order never changes again (no new status, no payment, no new reason).
-- ---------------------------------------------------------------------------
create or replace function private.guard_order_cancel()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  cancelling boolean := coalesce(current_setting('kaapi.cancelling', true), '') = 'on';
begin
  if old.status = 'cancelled' then
    if new.status <> 'cancelled' or new.paid_at is not null
       or new.cancelled_at is distinct from old.cancelled_at or new.cancel_reason is distinct from old.cancel_reason
       or new.cancelled_by_name is distinct from old.cancelled_by_name then
      raise exception 'order_cancelled' using hint = 'A cancelled order stays as it is.';
    end if;
  elsif not cancelling and (new.status = 'cancelled' or new.cancelled_at is not null or new.cancel_reason is not null) then
    raise exception 'cancel_with_reason' using hint = 'Orders are cancelled with cancel_order(), by the owner or a manager.';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_order_cancel() from public, anon, authenticated;
drop trigger if exists orders_guard_cancel on public.orders;
create trigger orders_guard_cancel before update on public.orders
  for each row execute function private.guard_order_cancel();

-- ---------------------------------------------------------------------------
-- A table is free once everyone at it has paid: cancelled orders don't count as still to pay.
-- (The same as 013, with "and status <> 'cancelled'".)
-- ---------------------------------------------------------------------------
create or replace function private.free_paid_table()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  last_cleared timestamptz;
begin
  if new.paid_at is null or old.paid_at is not null or new.table_number is null then
    return new;
  end if;
  select cleared_at into last_cleared from public.table_clearings where table_number = new.table_number;
  if exists (
    select 1 from public.orders
    where table_number = new.table_number
      and placed_at is not null
      and placed_at > coalesce(last_cleared, '-infinity'::timestamptz)
      and paid_at is null
      and status <> 'cancelled'
      and id <> new.id
  ) then
    return new;   -- someone at the table still has to pay
  end if;
  insert into public.table_clearings (table_number) values (new.table_number)
    on conflict (table_number) do update set cleared_at = now();
  return new;
end;
$$;
revoke all on function private.free_paid_table() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- cancel_order: the one way to cancel. Owner or manager only; the order must not be paid or cancelled already.
-- In one safe step it also puts the customer's stars right:
--   a gold reward or free drink used on it comes back; a star earned with it is taken back (if it's still
--   this month's), and a reward that star completed is taken back if it hasn't been used yet.
-- Its kitchen ticket won't print, and if it was the last open bill at its table, the table is free again.
-- ---------------------------------------------------------------------------
create or replace function public.cancel_order(p_order_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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

      if v_order.used_reward then v_customer.rewards := v_customer.rewards + 1; end if;
      if v_order.free_drink_id is not null then v_customer.drinks := v_customer.drinks + 1; end if;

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
$$;
revoke all on function public.cancel_order(uuid, text) from public, anon;
grant execute on function public.cancel_order(uuid, text) to authenticated;

commit;
