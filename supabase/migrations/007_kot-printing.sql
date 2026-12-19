-- Kaapi: the kitchen ticket (KOT) printer.
-- Run once in Supabase > SQL Editor, after 006_drink-stars.sql.
--
-- The server prints each new order's KOT on the kitchen's LAN printer (server/KitchenKotPrinter.js).
-- kot_printed_at says when the ticket came out. It stays empty until the printer has taken the ticket,
-- so an order is never printed twice and one placed while the printer was off prints once it is back.

alter table public.orders
  add column if not exists kot_printed_at timestamptz;

-- orders placed before this printer existed never print
update public.orders set kot_printed_at = coalesce(placed_at, created_at)
where kot_printed_at is null;

-- the server looks for orders still waiting for their ticket every few seconds
create index if not exists orders_kot_waiting_idx on public.orders (placed_at)
  where kot_printed_at is null and placed_at is not null;

-- Staff in the admin panel can see it (they can already read orders); only the server (secret key) sets it.
