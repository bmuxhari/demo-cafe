-- Kaapi: the owner or a manager can cancel an order that isn't paid yet (an emergency, the guest had to leave),
-- with the reason. The order is never deleted: it stays in the records as "cancelled", with who cancelled it,
-- when and why, and it no longer counts as a sale. Customers can't cancel orders.
-- Run once in Supabase > SQL Editor, after 013_admin-alerts-and-payments.sql.

begin;

-- ---------------------------------------------------------------------------
-- "cancelled" joins the order steps (and the customer can be told about it: notified_status)
-- ---------------------------------------------------------------------------
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.orders'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ~ '^CHECK \(\(\(?(status|notified_status)\y'   -- \y: word end in Postgres (\b means backspace there)
  loop
    execute format('alter table public.orders drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders drop constraint if exists orders_notified_status_check;
alter table public.orders add constraint orders_status_check
  check (status in ('placed', 'preparing', 'ready', 'served', 'cancelled'));
alter table public.orders add constraint orders_notified_status_check
  check (notified_status in ('placed', 'preparing', 'ready', 'served', 'cancelled'));

-- who cancelled it, when and why. The name is kept as well, so it still shows if that staff login is removed.
alter table public.orders
  add column if not exists cancelled_at      timestamptz,
  add column if not exists cancelled_by      uuid references auth.users (id) on delete set null,
  add column if not exists cancelled_by_name text,
  add column if not exists cancel_reason     text check (char_length(cancel_reason) between 5 and 300);
alter table public.orders drop constraint if exists orders_cancelled_has_reason;
alter table public.orders add constraint orders_cancelled_has_reason
  check ((status = 'cancelled') = (cancelled_at is not null and cancel_reason is not null));
alter table public.orders drop constraint if exists orders_cancelled_not_paid;
alter table public.orders add constraint orders_cancelled_not_paid
  check (status <> 'cancelled' or paid_at is null);

-- ---------------------------------------------------------------------------
-- Guard: staff logins may move an order's status along, but only cancel_order() can cancel one,
-- and a cancelled order never changes again (no new status, no payment, no new reason).
-- ---------------------------------------------------------------------------
create or replace function private.guard_order_cancel()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  cancelling boolean := coalesce(current_setting('kaapi.cancelling', true), '') = 'on';
begin
  if old.status = 'cancelled' then
    if new.status <> 'cancelled' or new.paid_at is not null
       or new.cancelled_at is distinct from old.cancelled_at or new.cancel_reason is distinct from old.cancel_reason
       or new.cancelled_by_name is distinct from old.cancelled_by_name then
      raise exception 'order_cancelled' using hint = 'A cancelled order stays as it is.';
    end if;
  elsif not cancelling and (new.status = 'cancelled' or new.cancelled_at is not null or new.cancel_reason is not null) then
    raise exception 'cancel_with_reason' using hint = 'Orders are cancelled with cancel_order(), by the owner or a manager.';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_order_cancel() from public, anon, authenticated;
drop trigger if exists orders_guard_cancel on public.orders;
create trigger orders_guard_cancel before update on public.orders
  for each row execute function private.guard_order_cancel();

-- ---------------------------------------------------------------------------
-- A table is free once everyone at it has paid: cancelled orders don't count as still to pay.
-- (The same as 013, with "and status <> 'cancelled'".)
-- ---------------------------------------------------------------------------
create or replace function private.free_paid_table()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  last_cleared timestamptz;
begin
  if new.paid_at is null or old.paid_at is not null or new.table_number is null then
    return new;
  end if;
  select cleared_at into last_cleared from public.table_clearings where table_number = new.table_number;
  if exists (
    select 1 from public.orders
    where table_number = new.table_number
      and placed_at is not null
      and placed_at > coalesce(last_cleared, '-infinity'::timestamptz)
      and paid_at is null
      and status <> 'cancelled'
      and id <> new.id
  ) then
    return new;   -- someone at the table still has to pay
  end if;
  insert into public.table_clearings (table_number) values (new.table_number)
    on conflict (table_number) do update set cleared_at = now();
  return new;
end;
$$;
revoke all on function private.free_paid_table() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- cancel_order: the one way to cancel. Owner or manager only; the order must not be paid or cancelled already.
-- In one safe step it also puts the customer's stars right:
--   a gold reward or free drink used on it comes back; a star earned with it is taken back (if it's still
--   this month's), and a reward that star completed is taken back if it hasn't been used yet.
-- Its kitchen ticket won't print, and if it was the last open bill at its table, the table is free again.
-- ---------------------------------------------------------------------------
create or replace function public.cancel_order(p_order_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role        text := private.current_staff_role();
  v_reason      text := btrim(coalesce(p_reason, ''));
  v_order       public.orders%rowtype;
  v_customer    public.customers%rowtype;
  v_needed      integer;
  v_order_month text;
  v_staff_name  text;
  v_last_clear  timestamptz;
  v_table_freed boolean := false;
begin
  if v_role is null or v_role not in ('owner', 'manager') then
    raise exception 'not_allowed' using hint = 'Only the owner or a manager can cancel an order.';
  end if;
  if char_length(v_reason) < 5 or char_length(v_reason) > 300 then
    raise exception 'reason_needed' using hint = 'Write why the order is cancelled (5 to 300 letters).';
  end if;

  select * into v_order from public.orders where id = p_order_id and placed_at is not null for update;
  if not found then
    raise exception 'order_not_found';
  end if;
  if v_order.status = 'cancelled' then
    raise exception 'already_cancelled';
  end if;
  if v_order.paid_at is not null then
    raise exception 'already_paid' using hint = 'A paid order needs a refund, not a cancel.';
  end if;

  -- the customer's stars and rewards (a deleted account has none to put right)
  if v_order.customer_id is not null then
    select * into v_customer from public.customers where id = v_order.customer_id for update;
    if found then
      select stars_needed into v_needed from public.cafe_settings limit 1;
      v_needed := coalesce(v_needed, 6);
      v_order_month := to_char(v_order.placed_at at time zone 'Asia/Kolkata', 'YYYY-MM');

      if v_order.used_reward then v_customer.rewards := v_customer.rewards + 1; end if;
      if v_order.free_drink_id is not null then v_customer.drinks := v_customer.drinks + 1; end if;

      if v_order.reward_earned then
        if v_customer.rewards > 0 then v_customer.rewards := v_customer.rewards - 1; end if;
        if v_customer.stars_month = v_order_month then v_customer.stars := least(v_customer.stars + v_needed - 1, v_needed - 1); end if;
      elsif v_order.star_earned and v_customer.stars_month = v_order_month then
        v_customer.stars := greatest(v_customer.stars - 1, 0);
      end if;

      if v_order.drink_reward_earned then
        if v_customer.drinks > 0 then v_customer.drinks := v_customer.drinks - 1; end if;
        if v_customer.stars_month = v_order_month then v_customer.drink_stars := least(v_customer.drink_stars + v_needed - 1, v_needed - 1); end if;
      elsif v_order.drink_star_earned and v_customer.stars_month = v_order_month then
        v_customer.drink_stars := greatest(v_customer.drink_stars - 1, 0);
      end if;

      update public.customers
      set stars = v_customer.stars, drink_stars = v_customer.drink_stars, rewards = v_customer.rewards, drinks = v_customer.drinks
      where id = v_customer.id;
    end if;
  end if;

  select full_name into v_staff_name from public.staff_members where user_id = auth.uid();

  perform set_config('kaapi.cancelling', 'on', true);   -- lets the guard above allow this one change
  update public.orders
  set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancelled_by_name = v_staff_name,
      cancel_reason = v_reason,
      kot_printed_at = coalesce(kot_printed_at, now()), kot_reprint = false   -- its kitchen ticket won't print now
  where id = v_order.id;
  perform set_config('kaapi.cancelling', 'off', true);

  -- the table is free again if nobody else at it still has an open bill
  select cleared_at into v_last_clear from public.table_clearings where table_number = v_order.table_number;
  if v_order.placed_at > coalesce(v_last_clear, '-infinity'::timestamptz) and not exists (
    select 1 from public.orders
    where table_number = v_order.table_number and placed_at is not null
      and placed_at > coalesce(v_last_clear, '-infinity'::timestamptz)
      and status <> 'cancelled' and paid_at is null
  ) then
    insert into public.table_clearings (table_number, cleared_by) values (v_order.table_number, auth.uid())
      on conflict (table_number) do update set cleared_at = now(), cleared_by = auth.uid();
    v_table_freed := true;
  end if;

  return jsonb_build_object('order_number', v_order.order_number, 'table_freed', v_table_freed);
end;
$$;
revoke all on function public.cancel_order(uuid, text) from public, anon;
grant execute on function public.cancel_order(uuid, text) to authenticated;

commit;
