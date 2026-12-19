-- Kaapi: the last sample pages of the admin move to real data.
--   Staff: a phone number for each person, and there is always at least one active owner.
--   Roles & permissions: which admin pages each role can see (the owner sees everything).
--   Settings: the café's name, phone, address and map link (shown on the customer site) and the kitchen screen PIN.
--   Refunds & complaints: problems written down against an order, refunded or closed by the owner.
-- Run once in Supabase > SQL Editor, after 014_order-cancel.sql.

begin;

create extension if not exists pgcrypto with schema extensions;   -- for the kitchen PIN's hash

-- ---------------------------------------------------------------------------
-- Staff: an optional mobile number; and the café can never be left without an active owner
-- ---------------------------------------------------------------------------
alter table public.staff_members
  add column if not exists phone text check (phone is null or phone ~ '^[6-9][0-9]{9}$');

create or replace function private.keep_an_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stops_being_owner boolean;
begin
  if tg_op = 'DELETE' then
    v_stops_being_owner := true;
  else
    v_stops_being_owner := new.role <> 'owner' or not new.is_active;
  end if;
  if old.role = 'owner' and old.is_active and v_stops_being_owner
     and not exists (select 1 from public.staff_members where role = 'owner' and is_active and user_id <> old.user_id) then
    raise exception 'last_owner' using hint = 'The café needs at least one owner who can log in.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function private.keep_an_owner() from public, anon, authenticated;
drop trigger if exists staff_members_keep_an_owner on public.staff_members;
create trigger staff_members_keep_an_owner before update or delete on public.staff_members
  for each row execute function private.keep_an_owner();

-- ---------------------------------------------------------------------------
-- Roles & permissions: the admin pages each role can see. The owner sees every page and isn't listed.
-- Staff, Roles & permissions and Settings are for the owner only, whatever this says.
-- ---------------------------------------------------------------------------
create table if not exists public.role_page_access (
  role     text not null check (role in ('manager', 'cashier', 'kitchen')),
  page     text not null check (page in ('dashboard', 'live-orders', 'tables', 'payments', 'refunds', 'menu', 'offers', 'customers', 'reports')),
  can_see  boolean not null,
  primary key (role, page)
);
insert into public.role_page_access (role, page, can_see)
select r.role, p.page,
  case r.role
    when 'manager' then true
    when 'cashier' then p.page in ('dashboard', 'live-orders', 'tables', 'payments', 'refunds', 'menu')
    else p.page in ('live-orders', 'menu')
  end
from (values ('manager'), ('cashier'), ('kitchen')) as r (role),
     (values ('dashboard'), ('live-orders'), ('tables'), ('payments'), ('refunds'), ('menu'), ('offers'), ('customers'), ('reports')) as p (page)
on conflict (role, page) do nothing;

alter table public.role_page_access enable row level security;
revoke all on public.role_page_access from anon, authenticated;
grant all on public.role_page_access to service_role;
grant select, update on public.role_page_access to authenticated;
drop policy if exists "staff read page access" on public.role_page_access;
create policy "staff read page access" on public.role_page_access
  for select to authenticated using ((select private.current_staff_role()) is not null);
drop policy if exists "owners change page access" on public.role_page_access;
create policy "owners change page access" on public.role_page_access
  for update to authenticated
  using ((select private.current_staff_role()) = 'owner')
  with check ((select private.current_staff_role()) = 'owner');

-- ---------------------------------------------------------------------------
-- Settings: the café's details for the customer site (contact, address, map)
-- ---------------------------------------------------------------------------
alter table public.cafe_settings
  add column if not exists cafe_name    text check (char_length(cafe_name) between 1 and 60),
  add column if not exists cafe_phone   text check (cafe_phone ~ '^[6-9][0-9]{9}$'),
  add column if not exists cafe_address text check (char_length(cafe_address) between 5 and 200),
  add column if not exists maps_link    text check (maps_link is null or maps_link ~ '^https://\S+$');
update public.cafe_settings set
  cafe_name = coalesce(cafe_name, 'Demo Cafe'),
  cafe_phone = coalesce(cafe_phone, '9000000000'),
  cafe_address = coalesce(cafe_address, '123 Demo Street, MG Road, Bengaluru 560001'),
  maps_link = coalesce(maps_link, 'https://maps.google.com/?q=MG+Road,+Bengaluru')
where id;

-- only the owner saves them (managers can change the menu rules in this row, but not the café's details)
create or replace function public.save_cafe_details(p_name text, p_phone text, p_address text, p_maps_link text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'not_allowed' using hint = 'Only the owner can change the café''s details.';
  end if;
  update public.cafe_settings set
    cafe_name = btrim(p_name), cafe_phone = p_phone, cafe_address = btrim(p_address), maps_link = nullif(btrim(coalesce(p_maps_link, '')), '')
  where id;
end;
$$;
revoke all on function public.save_cafe_details(text, text, text, text) from public, anon;
grant execute on function public.save_cafe_details(text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- The kitchen screen PIN: kept as a salted hash that only the server can read. Until one is saved here,
-- the KITCHEN_PIN setting on the server is used.
-- ---------------------------------------------------------------------------
create table if not exists public.kitchen_pin (
  id          boolean primary key default true check (id),   -- one row only
  salt        text not null,
  pin_hash    text not null,                                 -- sha256 of salt || PIN, hex
  changed_at  timestamptz not null default now(),
  changed_by  uuid references auth.users (id) on delete set null
);
alter table public.kitchen_pin enable row level security;   -- no rules: only the server (service_role) reads it
revoke all on public.kitchen_pin from anon, authenticated;
grant all on public.kitchen_pin to service_role;

create or replace function public.set_kitchen_pin(p_pin text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_salt text := encode(extensions.gen_random_bytes(16), 'hex');
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'not_allowed' using hint = 'Only the owner can change the kitchen PIN.';
  end if;
  if p_pin !~ '^[0-9]{4,6}$' then
    raise exception 'bad_pin' using hint = 'Use 4 to 6 numbers.';
  end if;
  insert into public.kitchen_pin (id, salt, pin_hash, changed_at, changed_by)
  values (true, v_salt, encode(extensions.digest(v_salt || p_pin, 'sha256'), 'hex'), now(), auth.uid())
  on conflict (id) do update set salt = excluded.salt, pin_hash = excluded.pin_hash, changed_at = now(), changed_by = auth.uid();
end;
$$;
revoke all on function public.set_kitchen_pin(text) from public, anon;
grant execute on function public.set_kitchen_pin(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Refunds & complaints: written down by the owner, a manager or a cashier against a paid order;
-- refunded (money given back, how) or closed without a refund by the owner. Sales stay as billed;
-- Reports shows the money given back on its own.
-- ---------------------------------------------------------------------------
create table if not exists public.order_complaints (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null references public.orders (id) on delete cascade,
  reason            text not null check (reason in ('Item ran out', 'Wrong item', 'Food quality', 'Waited too long', 'Charged twice', 'Other')),
  note              text not null check (char_length(note) between 1 and 200),
  amount_asked      integer not null default 0 check (amount_asked >= 0),
  status            text not null default 'open' check (status in ('open', 'refunded', 'closed')),
  refunded_amount   integer not null default 0 check (refunded_amount >= 0),
  refund_method     text check (refund_method in ('UPI', 'Cash', 'Card')),
  close_note        text check (close_note is null or char_length(close_note) between 1 and 200),
  created_by        uuid references auth.users (id) on delete set null,
  created_by_name   text,
  created_at        timestamptz not null default now(),
  resolved_by       uuid references auth.users (id) on delete set null,
  resolved_by_name  text,
  resolved_at       timestamptz,
  check ((status = 'refunded') = (refunded_amount > 0 and refund_method is not null)),
  check ((status = 'open') = (resolved_at is null))
);
create index if not exists order_complaints_order_idx on public.order_complaints (order_id);
create index if not exists order_complaints_resolved_idx on public.order_complaints (resolved_at);

alter table public.order_complaints enable row level security;
revoke all on public.order_complaints from anon, authenticated;
grant all on public.order_complaints to service_role;
grant select on public.order_complaints to authenticated;   -- changes only through the functions below
drop policy if exists "staff see complaints" on public.order_complaints;
create policy "staff see complaints" on public.order_complaints
  for select to authenticated using ((select private.current_staff_role()) is not null);

-- what is still left to give back on an order (its bill less what was refunded already)
create or replace function private.refundable_left(p_order_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select o.total - coalesce((select sum(c.refunded_amount) from public.order_complaints c where c.order_id = o.id), 0)::integer
  from public.orders o where o.id = p_order_id;
$$;
revoke all on function private.refundable_left(uuid) from public, anon, authenticated;

create or replace function public.add_complaint(p_order_id uuid, p_reason text, p_note text, p_amount_asked integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_id    uuid;
begin
  if private.current_staff_role() is null or private.current_staff_role() not in ('owner', 'manager', 'cashier') then
    raise exception 'not_allowed' using hint = 'The owner, a manager or a cashier writes complaints down.';
  end if;
  select * into v_order from public.orders where id = p_order_id and placed_at is not null;
  if not found then raise exception 'order_not_found'; end if;
  if v_order.status = 'cancelled' then raise exception 'order_cancelled'; end if;
  if v_order.paid_at is null then raise exception 'order_not_paid' using hint = 'Fix the bill instead of refunding.'; end if;
  if coalesce(p_amount_asked, 0) < 0 or coalesce(p_amount_asked, 0) > private.refundable_left(p_order_id) then
    raise exception 'amount_too_big';
  end if;
  insert into public.order_complaints (order_id, reason, note, amount_asked, created_by, created_by_name)
  values (p_order_id, p_reason, btrim(p_note), coalesce(p_amount_asked, 0), auth.uid(),
          (select full_name from public.staff_members where user_id = auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.add_complaint(uuid, text, text, integer) from public, anon;
grant execute on function public.add_complaint(uuid, text, text, integer) to authenticated;

create or replace function public.refund_complaint(p_complaint_id uuid, p_amount integer, p_method text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_complaint public.order_complaints%rowtype;
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'not_allowed' using hint = 'Only the owner gives refunds.';
  end if;
  select * into v_complaint from public.order_complaints where id = p_complaint_id for update;
  if not found then raise exception 'complaint_not_found'; end if;
  if v_complaint.status <> 'open' then raise exception 'already_resolved'; end if;
  perform 1 from public.orders where id = v_complaint.order_id for update;   -- one refund at a time on an order
  if p_amount is null or p_amount < 1 or p_amount > private.refundable_left(v_complaint.order_id) then
    raise exception 'amount_too_big';
  end if;
  update public.order_complaints set
    status = 'refunded', refunded_amount = p_amount, refund_method = p_method,
    resolved_by = auth.uid(), resolved_by_name = (select full_name from public.staff_members where user_id = auth.uid()), resolved_at = now()
  where id = p_complaint_id;
end;
$$;
revoke all on function public.refund_complaint(uuid, integer, text) from public, anon;
grant execute on function public.refund_complaint(uuid, integer, text) to authenticated;

create or replace function public.close_complaint(p_complaint_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'not_allowed' using hint = 'Only the owner closes complaints.';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) < 1 then raise exception 'note_needed'; end if;
  update public.order_complaints set
    status = 'closed', close_note = btrim(p_note),
    resolved_by = auth.uid(), resolved_by_name = (select full_name from public.staff_members where user_id = auth.uid()), resolved_at = now()
  where id = p_complaint_id and status = 'open';
  if not found then raise exception 'already_resolved'; end if;
end;
$$;
revoke all on function public.close_complaint(uuid, text) from public, anon;
grant execute on function public.close_complaint(uuid, text) to authenticated;

commit;
