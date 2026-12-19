-- Kaapi: beverages print on one printer (BOT, at the counter) and everything else on the other (KOT, in the kitchen).
-- Run in Supabase > SQL Editor, after 037_continuous-bill-numbers.sql. Safe to run again: the owner's later choices are kept.
-- Then start the print helper in the cafe again with the new files (npm run kot-helper). Until then both printers keep
-- printing the whole order.
--
--   kot_printers.prints   'drinks' = beverages only (BOT), 'food' = everything else (KOT), 'all' = the whole order.
--                         The owner changes it in the admin (Settings > Kitchen printers)
--   kot_prints.prints     which of these a printer has printed of an order

begin;

create temporary table bot_first_run on commit drop as
  select not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'kot_printers' and column_name = 'prints') as is_new;

alter table public.kot_printers add column if not exists prints text not null default 'all' check (prints in ('all', 'drinks', 'food'));
alter table public.kot_prints add column if not exists prints text not null default 'all' check (prints in ('all', 'drinks', 'food'));
grant insert (prints), update (prints) on public.kot_printers to authenticated;   -- only the owner, by the rules of 035

-- the cafe's two printers, only the first time
update public.kot_printers set name = 'BOT', prints = 'drinks' where lower(btrim(name)) = 'counter' and (select is_new from bot_first_run);
update public.kot_printers set name = 'KOT', prints = 'food' where lower(btrim(name)) = 'kitchen' and (select is_new from bot_first_run);

commit;

-- lets the admin and the print helper see the new columns straight away
notify pgrst, 'reload schema';

-- shows the printers: BOT should say drinks, KOT should say food
select name, ip, prints, is_on from public.kot_printers order by created_at;
