-- Kaapi: the café takes the service charge off a bill, or puts it back, when the customer asks (admin > Payments > View bill).
--   Customers can't change it themselves any more: every new order starts with it.
--   The owner can always do it. Other roles can once the owner allows it in Roles & permissions (off for all of them to begin with).
--   Only a bill that isn't paid or cancelled can change. GST is worked out again, as it is also due on the service charge.
-- Run once in Supabase > SQL Editor, after 033_gst-and-daily-bills.sql. Safe to run again: the owner's choices are kept.

begin;

-- ---------------------------------------------------------------------------
-- Special permissions: what a role may do beyond the pages it can open. The owner may do everything and isn't listed.
-- ---------------------------------------------------------------------------
create table if not exists public.role_permissions (
  role        text not null check (role in ('manager', 'cashier', 'kitchen')),
  permission  text not null check (permission in ('service-charge')),
  is_allowed  boolean not null default false,
  primary key (role, permission)
);
insert into public.role_permissions (role, permission)
values ('manager', 'service-charge'), ('cashier', 'service-charge'), ('kitchen', 'service-charge')
on conflict (role, permission) do nothing;

alter table public.role_permissions enable row level security;
revoke all on public.role_permissions from anon, authenticated;
grant all on public.role_permissions to service_role;
grant select, update on public.role_permissions to authenticated;
drop policy if exists "staff read role permissions" on public.role_permissions;
create policy "staff read role permissions" on public.role_permissions
  for select to authenticated using ((select private.current_staff_role()) is not null);
drop policy if exists "owners change role permissions" on public.role_permissions;
create policy "owners change role permissions" on public.role_permissions
  for update to authenticated
  using ((select private.current_staff_role()) = 'owner')
  with check ((select private.current_staff_role()) = 'owner');

-- ---------------------------------------------------------------------------
-- The service charge on one bill, on or off. Returns the new total.
-- The percents and the rounding are the ones in menu-data.js (CHARGES, chargesOn): change both together.
-- ---------------------------------------------------------------------------
create or replace function public.set_bill_service_charge(p_order_id uuid, p_is_on boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role    text := private.current_staff_role();
  v_order   public.orders%rowtype;
  v_food    integer;
  v_service integer;
  v_gst     integer;   -- CGST, and the same again for SGST
begin
  if v_role is null or (v_role <> 'owner' and not exists (
    select 1 from public.role_permissions where role = v_role and permission = 'service-charge' and is_allowed
  )) then
    raise exception 'not_allowed' using hint = 'Only the owner, or a role the owner allows, can change the service charge.';
  end if;

  select * into v_order from public.orders where id = p_order_id and placed_at is not null for update;
  if not found then raise exception 'order_not_found'; end if;
  if v_order.status = 'cancelled' then raise exception 'already_cancelled'; end if;
  if v_order.paid_at is not null then raise exception 'already_paid'; end if;

  v_food := v_order.subtotal - v_order.drink_off - v_order.dessert_off - v_order.discount;
  -- a bill from before GST (033): it has no charges, and none are added to it now. From Rs 20 up, a newer bill always has GST.
  if v_order.cgst = 0 and v_food >= 20 then raise exception 'no_charges_on_bill'; end if;

  v_service := case when p_is_on then round(v_food * 5 / 100.0) else 0 end;
  v_gst := round((v_food + v_service) * 2.5 / 100);
  update public.orders set
    service_charge = v_service, cgst = v_gst, sgst = v_gst, total = v_food + v_service + 2 * v_gst
  where id = p_order_id;
  return v_food + v_service + 2 * v_gst;
end;
$$;
revoke all on function public.set_bill_service_charge(uuid, boolean) from public, anon;
grant execute on function public.set_bill_service_charge(uuid, boolean) to authenticated;

commit;

notify pgrst, 'reload schema';
