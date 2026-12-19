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
