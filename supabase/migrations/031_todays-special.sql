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
