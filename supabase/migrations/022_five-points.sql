-- Kaapi: loyalty points now need 5 stars, not 6.
--   Each order of ₹499 or more earns a dessert star; after 5, the 6th order of ₹499 or more gets
--   a brownie, cookie or croissant free.
--   Each order of ₹599 or more earns a drink star (and a dessert star); after 5, the 6th order of
--   ₹599 or more gets any beverage free.
-- Run once in Supabase > SQL Editor, after 020_dessert-stars.sql (021 is switched off: nothing to run).
-- (The owner can change these later in admin > Offers > Star rewards.)
-- Customers who already have 5 stars this month get their reward when they next order.

update public.cafe_settings set stars_needed = 5, star_min_order = 499, drink_min_order = 599 where id;
