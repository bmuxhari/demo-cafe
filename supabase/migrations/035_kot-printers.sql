-- Kaapi: the kitchen ticket (KOT) printers are set up in the admin (Settings > Kitchen printers), as many as the café needs.
-- Run in Supabase > SQL Editor, after 033 and 034. Safe to run again. Then start the print helper in the café again
-- (npm run kot-helper) so it uses the new version.
--
--   public.kot_printers   one row per printer: its name, IP address, port and paper width, and how it is doing
--   public.kot_prints     which printer has printed which ticket. Each order prints once on EVERY printer that is on;
--                         a printer that is off or out of paper never holds up the others, and catches up once it's back
--   public.kot_helper     when the print helper in the café was last running
--   cafe_settings.kot_printing_on   all KOT printing, on or off. Orders placed while it's off don't print later
--
--   Only the owner changes the printers. The print helper (server/KitchenKotPrinter.js) writes the rest with the secret key.
--   orders.kot_printed_at is now set once every printer that is on has printed the order.

begin;

alter table public.cafe_settings add column if not exists kot_printing_on boolean not null default true;

-- the café's first printer, as it was in .env; only when the table is new, so a printer removed in the admin stays removed
create temporary table kot_first_run on commit drop as select to_regclass('public.kot_printers') is null as is_new;

create table if not exists public.kot_printers (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (char_length(btrim(name)) between 1 and 40),
  -- an address inside the café's own network (10.x, 172.16-31.x or 192.168.x)
  ip                text not null check (ip ~ '^(10(\.(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])){3}|(192\.168|172\.(1[6-9]|2[0-9]|3[01]))(\.(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])){2})$'),
  port              integer not null default 9100 check (port between 1 and 65535),
  paper_width       integer not null default 80 check (paper_width in (58, 80)),   -- mm
  is_on             boolean not null default true,
  created_at        timestamptz not null default now(),
  -- written by the print helper
  last_printed_at   timestamptz,
  problem           text,          -- why the last ticket didn't go through; empty when it's fine
  problem_at        timestamptz,
  test_requested_at timestamptz,   -- "Print a test" was pressed and hasn't been done yet
  unique (ip, port)                -- the same printer twice would print every ticket twice
);
insert into public.kot_printers (name, ip, port, paper_width)
select 'Kitchen', '192.168.88.6', 9100, 58 from kot_first_run where is_new;

create table if not exists public.kot_prints (
  order_id     uuid not null references public.orders (id) on delete cascade,
  printer_id   uuid not null references public.kot_printers (id) on delete cascade,
  requested_at timestamptz not null,               -- orders.kot_requested_at: "Reprint KOT" asks again with a new time
  claimed_at   timestamptz not null default now(), -- a helper is sending it; only one can claim it
  printed_at   timestamptz,                        -- the printer took it
  primary key (order_id, printer_id, requested_at)
);
create index if not exists kot_prints_printer_idx on public.kot_prints (printer_id);

create table if not exists public.kot_helper (
  id      boolean primary key default true check (id),
  seen_at timestamptz
);
insert into public.kot_helper (id) values (true) on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Who may do what
-- ---------------------------------------------------------------------------
alter table public.kot_printers enable row level security;
alter table public.kot_prints enable row level security;
alter table public.kot_helper enable row level security;
revoke all on public.kot_printers, public.kot_prints, public.kot_helper from anon, authenticated;
grant all on public.kot_printers, public.kot_prints, public.kot_helper to service_role;
grant select, delete on public.kot_printers to authenticated;
grant insert (name, ip, port, paper_width, is_on), update (name, ip, port, paper_width, is_on) on public.kot_printers to authenticated;

drop policy if exists "staff see kot printers" on public.kot_printers;
create policy "staff see kot printers" on public.kot_printers for select to authenticated
  using ((select private.current_staff_role()) is not null);
drop policy if exists "owner adds kot printers" on public.kot_printers;
create policy "owner adds kot printers" on public.kot_printers for insert to authenticated
  with check ((select private.current_staff_role()) = 'owner');
drop policy if exists "owner changes kot printers" on public.kot_printers;
create policy "owner changes kot printers" on public.kot_printers for update to authenticated
  using ((select private.current_staff_role()) = 'owner') with check ((select private.current_staff_role()) = 'owner');
drop policy if exists "owner removes kot printers" on public.kot_printers;
create policy "owner removes kot printers" on public.kot_printers for delete to authenticated
  using ((select private.current_staff_role()) = 'owner');

-- a printer moved to another address starts with a clean slate
create or replace function private.kot_printer_moved()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.ip, new.port) is distinct from (old.ip, old.port) then
    new.last_printed_at := null; new.problem := null; new.problem_at := null; new.test_requested_at := null;
  end if;
  return new;
end;
$$;
revoke all on function private.kot_printer_moved() from public, anon, authenticated;
drop trigger if exists kot_printers_moved on public.kot_printers;
create trigger kot_printers_moved before update on public.kot_printers
  for each row execute function private.kot_printer_moved();

-- only the owner switches KOT printing; switching it on again skips the orders placed while it was off
create or replace function private.kot_printing_switched()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kot_printing_on is distinct from old.kot_printing_on then
    if coalesce(private.current_staff_role(), 'owner') <> 'owner' then   -- null: the server or the SQL editor
      raise exception 'owner_only' using hint = 'Only the owner can switch KOT printing.';
    end if;
    if new.kot_printing_on then
      update public.orders set kot_printed_at = now(), kot_reprint = false
      where kot_printed_at is null and placed_at is not null;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.kot_printing_switched() from public, anon, authenticated;
drop trigger if exists cafe_settings_kot_printing on public.cafe_settings;
create trigger cafe_settings_kot_printing before update on public.cafe_settings
  for each row execute function private.kot_printing_switched();

-- "Print a test" in the admin: the print helper does it within a few seconds
create or replace function public.request_kot_test(p_printer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'not_allowed' using hint = 'Only the owner can test a printer.';
  end if;
  update public.kot_printers set test_requested_at = now() where id = p_printer_id;
end;
$$;
revoke all on function public.request_kot_test(uuid) from public, anon;
grant execute on function public.request_kot_test(uuid) to authenticated;

-- is the print helper running? (it checks in every 30 seconds)
create or replace function public.kot_helper_is_running()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.current_staff_role() is not null
    and coalesce((select seen_at > now() - interval '100 seconds' from public.kot_helper), false);
$$;
revoke all on function public.kot_helper_is_running() from public, anon;
grant execute on function public.kot_helper_is_running() to authenticated;

-- the helper checking in. It also frees tickets a helper was sending when it was switched off, and forgets old tests.
create or replace function public.note_kot_helper()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.kot_helper set seen_at = now() where id;
  delete from public.kot_prints where printed_at is null and claimed_at < now() - interval '2 minutes';
  update public.kot_printers set test_requested_at = null where test_requested_at < now() - interval '2 minutes';
$$;
revoke all on function public.note_kot_helper() from public, anon, authenticated;
grant execute on function public.note_kot_helper() to service_role;

commit;

-- lets the website, the admin and the print helper see the new tables straight away
notify pgrst, 'reload schema';

-- shows the printers
select name, ip, port, paper_width, is_on from public.kot_printers order by created_at;
