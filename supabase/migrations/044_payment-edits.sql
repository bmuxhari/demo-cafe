-- Kaapi: changing how a paid bill was paid (admin > Payments > a paid bill > Edit), with the reason.
--   e.g. a ₹300 bill saved as UPI that was really ₹200 UPI and ₹100 cash.
--
--   edit_payment(order, payments, reason)   the owner or a manager changes a paid bill's payment. The new amounts must
--                          add up to the bill's total and a reason is a must. The bill keeps its paid time; Payments and
--                          Reports use the new payment from then on.
--   orders.payment_edited_at / payment_edited_by_name / payment_edit_reason   the last change, for the "Edited" tag.
--   payment_edits          every change kept: the old payment, the new one, the reason, who and when.
--
-- Run in Supabase > SQL Editor, after 042_split-payments.sql and 043_reward-1999-bonus.sql. Safe to run again. (Already run on the live database on 17 Dec 2026.)

begin;

alter table public.orders add column if not exists payment_edited_at timestamptz;
alter table public.orders add column if not exists payment_edited_by_name text;
alter table public.orders add column if not exists payment_edit_reason text;

create table if not exists public.payment_edits (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.orders (id) on delete cascade,
  old_method     text,
  old_split      jsonb,
  new_method     text not null,
  new_split      jsonb,
  reason         text not null check (char_length(btrim(reason)) between 3 and 300),
  edited_by      uuid default auth.uid(),
  edited_by_name text,
  edited_at      timestamptz not null default now()
);
create index if not exists payment_edits_order_id on public.payment_edits (order_id, edited_at);
alter table public.payment_edits enable row level security;
revoke all on public.payment_edits from anon, authenticated;
grant all on public.payment_edits to service_role;
grant select on public.payment_edits to authenticated;
-- staff can read the record; it is only written by edit_payment below, never by hand
drop policy if exists "staff read payment_edits" on public.payment_edits;
create policy "staff read payment_edits" on public.payment_edits
  for select to authenticated using ((select private.current_staff_role()) is not null);

create or replace function public.edit_payment(p_order_id uuid, p_payments jsonb, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_methods    text[] := array['UPI', 'Card', 'Cash'];
  v_method     text;
  v_amount     integer;
  v_paying     integer := 0;
  v_split      jsonb := '{}'::jsonb;    -- the new payment, ₹0 methods left out
  v_most       text;
  v_new_split  jsonb;
  v_old_split  jsonb;
  v_order      record;
  v_reason     text := btrim(coalesce(p_reason, ''));
  v_staff_name text;
begin
  if (select private.current_staff_role()) is null or (select private.current_staff_role()) not in ('owner', 'manager') then
    raise exception 'not_allowed';
  end if;
  if char_length(v_reason) < 3 then raise exception 'reason_needed'; end if;
  if char_length(v_reason) > 300 then raise exception 'reason_too_long'; end if;

  -- the payments: only UPI, Card and Cash, whole rupees, none below zero
  if p_payments is null or jsonb_typeof(p_payments) <> 'object' or p_payments = '{}'::jsonb then
    raise exception 'bad_payment';
  end if;
  for v_method in select jsonb_object_keys(p_payments) loop
    if not v_method = any (v_methods) or jsonb_typeof(p_payments -> v_method) <> 'number' then
      raise exception 'bad_payment';
    end if;
    v_amount := (p_payments ->> v_method)::numeric;
    if v_amount < 0 or v_amount <> (p_payments ->> v_method)::numeric then
      raise exception 'bad_payment';
    end if;
    if v_amount > 0 then v_split := v_split || jsonb_build_object(v_method, v_amount); end if;
    v_paying := v_paying + v_amount;
  end loop;

  -- the bill: there, paid, not cancelled (locked, so two screens can't change it at once)
  select id, status, paid_at, total, payment_method, payment_split into v_order
  from public.orders where id = p_order_id and placed_at is not null
  for update;
  if not found then raise exception 'order_not_found'; end if;
  if v_order.status = 'cancelled' then raise exception 'already_cancelled'; end if;
  if v_order.paid_at is null then raise exception 'not_paid'; end if;
  if v_paying <> v_order.total then
    raise exception 'amounts_dont_match' using detail = json_build_object('due', v_order.total, 'paying', v_paying)::text;
  end if;

  -- the method that paid the most (a ₹0 bill: the first method given)
  select key into v_most from jsonb_each_text(v_split) order by value::integer desc, array_position(v_methods, key) limit 1;
  if v_most is null then
    select m into v_most from unnest(v_methods) as m where p_payments ? m limit 1;
  end if;
  v_new_split := case when (select count(*) from jsonb_object_keys(v_split)) > 1 then v_split end;
  v_old_split := case when v_order.payment_split is not null and (select count(*) from jsonb_object_keys(v_order.payment_split)) > 1 then v_order.payment_split end;
  if v_most = v_order.payment_method and v_new_split is not distinct from v_old_split then
    raise exception 'no_change';
  end if;

  select full_name into v_staff_name from public.staff_members where user_id = auth.uid();

  insert into public.payment_edits (order_id, old_method, old_split, new_method, new_split, reason, edited_by_name)
  values (v_order.id, v_order.payment_method, v_old_split, v_most, v_new_split, v_reason, v_staff_name);

  update public.orders set
    payment_method = v_most,
    payment_split = v_new_split,
    payment_edited_at = now(),
    payment_edited_by_name = v_staff_name,
    payment_edit_reason = v_reason
  where id = v_order.id;

  return jsonb_build_object('payment_method', v_most, 'payment_split', v_new_split);
end;
$$;
revoke all on function public.edit_payment(uuid, jsonb, text) from public, anon;
grant execute on function public.edit_payment(uuid, jsonb, text) to authenticated;

commit;

notify pgrst, 'reload schema';
