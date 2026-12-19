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
