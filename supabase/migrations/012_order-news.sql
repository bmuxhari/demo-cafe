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
