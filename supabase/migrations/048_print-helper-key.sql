-- 048: a print key for the print helper in the café (the KOT exe), instead of the Supabase secret key.
--
-- The print helper (kaapi-kot.exe, or npm run kot-helper with KOT_PRINT_KEY) signs in with the site's public
-- (publishable) key and sends its print key in the x-print-key header. With a print key that is on, it can only:
--   read    the orders of the last day and their items, the menu (to tell beverages from food), the printers,
--           the café's details (the top of the bill), and the print queues (kot_prints, bill_prints)
--   change  only what printing writes: an order's kot_printed_at / kot_reprint, a printer's last printed / problem /
--           test, the print queues; and note_print_helper() (it's running)
-- It can't see customers, their phones or rewards, payments, staff or alerts, or change menus, prices or settings.
--
--   print_helper_keys                 only a hash (sha256) of each key is kept; the key itself is shown once
--   make_print_helper_key()           owner: a new key (any older key stops working at once); returns the key
--   turn_off_print_helper_key()       owner: the key stops working at once
--   print_helper_key_status()         staff: is there a key on, when was it made, when was the helper last seen
--   is_print_helper()                 true for a request with a print key that is on
--   note_print_helper()               the helper checks in (as note_kot_helper does for the old helper)
--
-- The old way (npm run kot-helper with SUPABASE_SECRET_KEY in .env) keeps working.
-- Safe to run again. Run it in the Supabase SQL Editor; it ends with "ready".

begin;

create table if not exists public.print_helper_keys (
  id             uuid primary key default gen_random_uuid(),
  key_hash       text not null unique,       -- sha256 of the key, in hex
  made_at        timestamptz not null default now(),
  made_by        uuid,                       -- the owner's login
  turned_off_at  timestamptz,                -- null: this key works
  last_seen_at   timestamptz                 -- the helper last checked in with it
);
-- only one key works at a time
create unique index if not exists print_helper_keys_one_on on public.print_helper_keys (turned_off_at) nulls not distinct where turned_off_at is null;

alter table public.print_helper_keys enable row level security;
revoke all on public.print_helper_keys from anon, authenticated;
grant all on public.print_helper_keys to service_role;

-- the request's print key, if it is one that works. "security definer": the keys table stays closed to everyone else
create or replace function public.is_print_helper()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.print_helper_keys k
    where k.turned_off_at is null
      and k.key_hash = encode(sha256(convert_to(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-print-key', ''), 'UTF8')), 'hex')
      and char_length(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-print-key', '')) >= 40
  );
$$;
revoke all on function public.is_print_helper() from public;
grant execute on function public.is_print_helper() to anon, authenticated, service_role;

create or replace function public.make_print_helper_key()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := 'kpk_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'owner_only' using hint = 'Only the owner can make a print key.';
  end if;
  update public.print_helper_keys set turned_off_at = now() where turned_off_at is null;
  insert into public.print_helper_keys (key_hash, made_by) values (encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), auth.uid());
  return v_key;
end;
$$;
revoke all on function public.make_print_helper_key() from public, anon;
grant execute on function public.make_print_helper_key() to authenticated;

create or replace function public.turn_off_print_helper_key()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'owner_only' using hint = 'Only the owner can turn off the print key.';
  end if;
  update public.print_helper_keys set turned_off_at = now() where turned_off_at is null;
end;
$$;
revoke all on function public.turn_off_print_helper_key() from public, anon;
grant execute on function public.turn_off_print_helper_key() to authenticated;

create or replace function public.print_helper_key_status()
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select case when private.current_staff_role() is null then null else
    coalesce((select json_build_object('has_key', true, 'made_at', made_at, 'last_seen_at', last_seen_at)
              from public.print_helper_keys where turned_off_at is null),
             json_build_object('has_key', false, 'made_at', null, 'last_seen_at', null)) end;
$$;
revoke all on function public.print_helper_key_status() from public, anon;
grant execute on function public.print_helper_key_status() to authenticated;

-- the helper checks in: the same as note_kot_helper (035), for a helper with a print key
create or replace function public.note_print_helper()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_print_helper() then
    raise exception 'not_allowed' using hint = 'This print key is wrong or has been turned off.';
  end if;
  update public.kot_helper set seen_at = now() where id;
  update public.print_helper_keys set last_seen_at = now() where turned_off_at is null;
  delete from public.kot_prints where printed_at is null and claimed_at < now() - interval '2 minutes';
  update public.kot_printers set test_requested_at = null where test_requested_at < now() - interval '2 minutes';
end;
$$;
revoke all on function public.note_print_helper() from public;
grant execute on function public.note_print_helper() to anon, service_role;

-- ---------------------------------------------------------------------------
-- What the print helper may read and write (anon with a print key; nobody else as anon)
-- ---------------------------------------------------------------------------
grant usage on schema public to anon;
grant select on public.orders, public.order_items, public.menu_items, public.cafe_settings,
  public.kot_printers, public.kot_prints, public.bill_prints to anon;
grant update (kot_printed_at, kot_reprint) on public.orders to anon;
grant update (last_printed_at, problem, problem_at, test_requested_at) on public.kot_printers to anon;
grant insert (order_id, printer_id, requested_at, prints, claimed_at, printed_at),
  update (prints, claimed_at, printed_at), delete on public.kot_prints to anon;
grant update (claimed_at, printed_at, printer_id, problem) on public.bill_prints to anon;

drop policy if exists "print helper reads orders" on public.orders;
create policy "print helper reads orders" on public.orders for select to anon
  using ((select public.is_print_helper()) and placed_at > now() - interval '1 day');
drop policy if exists "print helper marks orders printed" on public.orders;
create policy "print helper marks orders printed" on public.orders for update to anon
  using ((select public.is_print_helper()) and placed_at > now() - interval '1 day')
  with check ((select public.is_print_helper()));

drop policy if exists "print helper reads order items" on public.order_items;
create policy "print helper reads order items" on public.order_items for select to anon
  using ((select public.is_print_helper()) and exists (select 1 from public.orders o where o.id = order_id and o.placed_at > now() - interval '1 day'));

drop policy if exists "print helper reads the menu" on public.menu_items;
create policy "print helper reads the menu" on public.menu_items for select to anon
  using ((select public.is_print_helper()));

drop policy if exists "print helper reads the settings" on public.cafe_settings;
create policy "print helper reads the settings" on public.cafe_settings for select to anon
  using ((select public.is_print_helper()));

drop policy if exists "print helper reads printers" on public.kot_printers;
create policy "print helper reads printers" on public.kot_printers for select to anon
  using ((select public.is_print_helper()));
drop policy if exists "print helper notes printers" on public.kot_printers;
create policy "print helper notes printers" on public.kot_printers for update to anon
  using ((select public.is_print_helper())) with check ((select public.is_print_helper()));

drop policy if exists "print helper reads kot prints" on public.kot_prints;
create policy "print helper reads kot prints" on public.kot_prints for select to anon
  using ((select public.is_print_helper()));
drop policy if exists "print helper adds kot prints" on public.kot_prints;
create policy "print helper adds kot prints" on public.kot_prints for insert to anon
  with check ((select public.is_print_helper()));
drop policy if exists "print helper changes kot prints" on public.kot_prints;
create policy "print helper changes kot prints" on public.kot_prints for update to anon
  using ((select public.is_print_helper())) with check ((select public.is_print_helper()));
drop policy if exists "print helper removes kot prints" on public.kot_prints;
create policy "print helper removes kot prints" on public.kot_prints for delete to anon
  using ((select public.is_print_helper()));

drop policy if exists "print helper reads bill prints" on public.bill_prints;
create policy "print helper reads bill prints" on public.bill_prints for select to anon
  using ((select public.is_print_helper()) and requested_at > now() - interval '1 day');
drop policy if exists "print helper notes bill prints" on public.bill_prints;
create policy "print helper notes bill prints" on public.bill_prints for update to anon
  using ((select public.is_print_helper()) and requested_at > now() - interval '1 day')
  with check ((select public.is_print_helper()));

commit;

notify pgrst, 'reload schema';

select case when to_regclass('public.print_helper_keys') is not null
             and to_regprocedure('public.make_print_helper_key()') is not null
             and to_regprocedure('public.note_print_helper()') is not null
            then 'ready' else 'not finished: run this file again' end as print_helper_key;
