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
