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
