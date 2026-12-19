-- Kaapi: when each table was last cleared (admin > Tables > Clear table).
-- Run once in Supabase > SQL Editor, after 004_wheel-on-off.sql.
-- A table counts as "in use" from its first order of the day after it was last cleared.
-- One row per table; clearing again just moves cleared_at on. The time is always the database's own
-- clock (set by the trigger below), so it lines up with orders.placed_at whatever the device's clock says.

create table if not exists public.table_clearings (
  table_number integer primary key check (table_number > 0),
  cleared_at   timestamptz not null default now(),
  cleared_by   uuid references auth.users (id) on delete set null
);

create or replace function private.stamp_table_clearing()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.cleared_at := now();
  new.cleared_by := auth.uid();
  return new;
end;
$$;

drop trigger if exists table_clearings_stamp on public.table_clearings;
create trigger table_clearings_stamp before insert or update on public.table_clearings
  for each row execute function private.stamp_table_clearing();

alter table public.table_clearings enable row level security;

revoke all on public.table_clearings from anon, authenticated;
grant all on public.table_clearings to service_role;
grant select, insert, update on public.table_clearings to authenticated;   -- no delete: a table is only ever cleared again

-- Any active staff member can see and clear tables (the cashier or a waiter clears them when guests leave)
drop policy if exists "staff see table clearings" on public.table_clearings;
create policy "staff see table clearings" on public.table_clearings
  for select to authenticated
  using ((select private.current_staff_role()) is not null);

drop policy if exists "staff clear tables" on public.table_clearings;
create policy "staff clear tables" on public.table_clearings
  for insert to authenticated
  with check ((select private.current_staff_role()) is not null);

drop policy if exists "staff clear tables again" on public.table_clearings;
create policy "staff clear tables again" on public.table_clearings
  for update to authenticated
  using ((select private.current_staff_role()) is not null)
  with check ((select private.current_staff_role()) is not null);
