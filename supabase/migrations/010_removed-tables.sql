-- Kaapi: removing any table (Admin > Tables > Remove table).
-- Run once in Supabase > SQL Editor, after 009_push-and-delete.sql.
--
-- The café's tables are numbered 1 to table_count. Removing a table in the middle (say table 5 of 10) puts its number
-- in removed_tables instead of renumbering, so tables 6 to 10 keep their numbers and their printed QR stickers.
-- Adding a table brings a removed number back first (its old sticker works again), then the next new number.
-- The site, the server and the admin read it with the other cafe_settings; owners and managers can change it
-- (they can already update cafe_settings).

alter table public.cafe_settings
  add column if not exists removed_tables integer[] not null default '{}';

-- at least one table must be left
alter table public.cafe_settings drop constraint if exists cafe_settings_one_table_left;
alter table public.cafe_settings add constraint cafe_settings_one_table_left
  check (cardinality(removed_tables) < table_count);
