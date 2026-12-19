-- Kaapi: orders no longer move through steps (preparing, ready, served). A new order is "new" until someone on the staff
-- opens it in Live orders; then it is "seen" for everybody. The Live orders item in the admin sidebar shows how many are new.
-- Run once in Supabase > SQL Editor, after 024_staff-settings-refunds.sql.

begin;

-- when it was first opened, and by whom (the name is kept, so it still shows if that staff login is removed)
alter table public.orders
  add column if not exists seen_at      timestamptz,
  add column if not exists seen_by_name text;

-- every order placed before today counts as seen already, so the badge starts at nothing new
update public.orders
set seen_at = coalesce(placed_at, now())
where seen_at is null and placed_at is not null;

-- the new-order count: placed, not cancelled, not opened yet
create index if not exists orders_unseen_idx on public.orders (placed_at)
  where seen_at is null and placed_at is not null;

-- ---------------------------------------------------------------------------
-- mark_order_seen: any active staff login. Only the first opening counts; later ones change nothing.
-- Returns true if this call marked it.
-- ---------------------------------------------------------------------------
create or replace function public.mark_order_seen(p_order_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.current_staff_role();
  v_name text;
begin
  if v_role is null then
    raise exception 'not_allowed' using hint = 'Only staff can open orders.';
  end if;
  select full_name into v_name from public.staff_members where user_id = auth.uid();
  update public.orders
  set seen_at = now(), seen_by_name = v_name
  where id = p_order_id and placed_at is not null and seen_at is null;
  return found;
end;
$$;
revoke all on function public.mark_order_seen(uuid) from public, anon;
grant execute on function public.mark_order_seen(uuid) to authenticated;

commit;
