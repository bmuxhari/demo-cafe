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
