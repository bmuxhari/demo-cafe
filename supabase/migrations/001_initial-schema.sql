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
