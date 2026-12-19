-- Kaapi: one small number that moves whenever the orders, tables or settings change.
-- The admin pages (Live orders, the bell, Tables, Payments, Dashboard) ask for this number every few seconds and load
-- the orders again only when it has moved, so a page left open uses far less of Supabase's monthly data.
-- Run in Supabase > SQL Editor, after 032_loyalty-rules.sql. Safe to run again.
-- Until it is run, the pages refresh the way they did before.
--
-- The number moves at the very end of each save (a deferred trigger): it never shows before the order itself can be read,
-- and two orders placed together never hold each other up for longer than that last moment.
-- For later SQL files: in one begin … commit, change columns (alter table) before changing rows in the tables below.

begin;

create table if not exists public.live_changes (
  id         boolean primary key default true check (id),  -- only ever one row
  number     bigint not null default 1,
  changed_in bigint not null default 0                      -- the save that last moved it: each save moves it once
);
insert into public.live_changes (id) values (true) on conflict do nothing;

alter table public.live_changes enable row level security;
revoke all on public.live_changes from anon, authenticated;
grant all on public.live_changes to service_role;
grant select on public.live_changes to authenticated;   -- staff only (policy below); nobody changes it by hand
drop policy if exists "staff read live changes" on public.live_changes;
create policy "staff read live changes" on public.live_changes
  for select to authenticated
  using ((select private.current_staff_role()) is not null);

create or replace function private.note_live_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.live_changes
  set number = number + 1, changed_in = txid_current()
  where id and changed_in <> txid_current();
  return null;
end;
$$;
revoke all on function private.note_live_change() from public, anon, authenticated;

-- orders: placed, opened, paid, cancelled, a treat won. The kitchen printer's and the notifications' own notes don't count.
drop trigger if exists orders_live_change on public.orders;
create constraint trigger orders_live_change after insert or delete on public.orders
  deferrable initially deferred for each row execute function private.note_live_change();
drop trigger if exists orders_live_change_update on public.orders;
create constraint trigger orders_live_change_update after update on public.orders
  deferrable initially deferred for each row
  when (to_jsonb(new) - '{kot_printed_at,kot_requested_at,kot_reprint,notified_status,updated_at}'::text[]
    is distinct from to_jsonb(old) - '{kot_printed_at,kot_requested_at,kot_reprint,notified_status,updated_at}'::text[])
  execute function private.note_live_change();

drop trigger if exists order_items_live_change on public.order_items;
create constraint trigger order_items_live_change after insert or update or delete on public.order_items
  deferrable initially deferred for each row execute function private.note_live_change();

drop trigger if exists table_clearings_live_change on public.table_clearings;
create constraint trigger table_clearings_live_change after insert or update or delete on public.table_clearings
  deferrable initially deferred for each row execute function private.note_live_change();

drop trigger if exists cafe_settings_live_change on public.cafe_settings;
create constraint trigger cafe_settings_live_change after insert or update or delete on public.cafe_settings
  deferrable initially deferred for each row execute function private.note_live_change();

drop trigger if exists table_qr_keys_live_change on public.table_qr_keys;
create constraint trigger table_qr_keys_live_change after insert or update or delete on public.table_qr_keys
  deferrable initially deferred for each row execute function private.note_live_change();

commit;

-- tell the API about the new table straight away
notify pgrst, 'reload schema';

-- should say: ready
select case when count(*) = 6 then 'ready' else 'not finished: run this file again' end as live_changes
from pg_trigger where tgname like '%\_live\_change%' and not tgisinternal;
