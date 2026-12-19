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
