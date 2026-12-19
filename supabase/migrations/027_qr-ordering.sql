-- Ordering by table QR only (admin > Settings > Website ordering, admin > Tables > QR stickers).
--
--   cafe_settings.web_ordering
--     on  = anyone can order on the website (choose a table), as before
--     off = the website only shows the menu and the customer's order history; an order needs the table's QR,
--           whose link carries the table's secret code: orders.html?table=10&key=<qr_key>
--   It starts ON, so the stickers printed before this keep working. The owner prints the new stickers
--   (with codes), pastes them on the tables, and then turns website ordering off. Only the owner can switch it.
--
--   public.table_qr_keys: one secret code per table number. Every table gets one here, and a table added later
--   gets one by itself. The server checks it when an order is placed (server/api.js).
-- Safe to run again.

alter table public.cafe_settings add column if not exists web_ordering boolean not null default true;

-- only the owner may switch website ordering (managers can still change the other settings)
create or replace function private.owner_switches_web_ordering()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.web_ordering is distinct from old.web_ordering
     and coalesce(private.current_staff_role(), 'owner') <> 'owner' then   -- null: the server or the SQL editor
    raise exception 'owner_only' using hint = 'Only the owner can switch website ordering.';
  end if;
  return new;
end;
$$;
revoke all on function private.owner_switches_web_ordering() from public, anon, authenticated;
drop trigger if exists cafe_settings_owner_web_ordering on public.cafe_settings;
create trigger cafe_settings_owner_web_ordering before update on public.cafe_settings
  for each row execute function private.owner_switches_web_ordering();

-- ---------------------------------------------------------------------------
-- A secret code for each table's QR
-- ---------------------------------------------------------------------------
create table if not exists public.table_qr_keys (
  table_number integer primary key check (table_number between 1 and 200),
  qr_key       text not null unique check (qr_key ~ '^[a-z0-9]{12}$'),
  created_at   timestamptz not null default now()
);
revoke all on public.table_qr_keys from anon, authenticated;
grant all on public.table_qr_keys to service_role;
grant select on public.table_qr_keys to authenticated;   -- staff, to print the stickers on the Tables page (policy below)
alter table public.table_qr_keys enable row level security;
drop policy if exists "managers read table_qr_keys" on public.table_qr_keys;
drop policy if exists "staff read table_qr_keys" on public.table_qr_keys;
create policy "staff read table_qr_keys" on public.table_qr_keys for select to authenticated
  using ((select private.current_staff_role()) is not null);

-- every table number up to the café's count has a code (12 random letters and digits)
create or replace function private.make_table_qr_keys()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.table_qr_keys (table_number, qr_key)
  select n, substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
  from generate_series(1, new.table_count) as n
  on conflict (table_number) do nothing;
  return new;
end;
$$;
revoke all on function private.make_table_qr_keys() from public, anon, authenticated;
drop trigger if exists cafe_settings_table_qr_keys on public.cafe_settings;
create trigger cafe_settings_table_qr_keys after insert or update of table_count on public.cafe_settings
  for each row execute function private.make_table_qr_keys();

-- today's tables
insert into public.table_qr_keys (table_number, qr_key)
select n, substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
from public.cafe_settings, generate_series(1, table_count) as n
on conflict (table_number) do nothing;
