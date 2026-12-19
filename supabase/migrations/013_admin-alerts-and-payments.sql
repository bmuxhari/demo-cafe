-- Kaapi: staff get a notification for every new order, and marking an order paid frees its table.
-- Run once in Supabase > SQL Editor, after 012_order-news.sql.

begin;

-- ---------------------------------------------------------------------------
-- staff_push: the staff browsers (phone or computer) that want a notification for every new order.
-- Staff turn it on with the bell at the top of the admin panel; each person sees and changes only their own.
-- The server reads them all to send the alerts (server/api.js).
-- ---------------------------------------------------------------------------
create table if not exists public.staff_push (
  endpoint    text primary key check (endpoint like 'https://%' and length(endpoint) <= 1000),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  p256dh      text not null check (length(p256dh) between 80 and 100),
  auth        text not null check (length(auth) between 16 and 30),
  created_at  timestamptz not null default now()
);
create index if not exists staff_push_user_idx on public.staff_push (user_id);
alter table public.staff_push enable row level security;

grant all on public.staff_push to service_role;
grant select, insert, update, delete on public.staff_push to authenticated;

drop policy if exists "staff see their own alerts" on public.staff_push;
create policy "staff see their own alerts" on public.staff_push
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "staff turn their alerts on" on public.staff_push;
create policy "staff turn their alerts on" on public.staff_push
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.current_staff_role()) is not null);

drop policy if exists "staff renew their alerts" on public.staff_push;
create policy "staff renew their alerts" on public.staff_push
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (select private.current_staff_role()) is not null);

drop policy if exists "staff turn their alerts off" on public.staff_push;
create policy "staff turn their alerts off" on public.staff_push
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Payments: when an order was paid, and how. Null while it's waiting to be paid.
-- Staff mark it on the Payments page.
-- ---------------------------------------------------------------------------
alter table public.orders add column if not exists paid_at timestamptz;
alter table public.orders add column if not exists payment_method text check (payment_method in ('UPI', 'Cash', 'Card'));
grant update (paid_at, payment_method) on public.orders to authenticated;   -- the "staff update order status" rule covers these too

-- Once every order on a table since it was last cleared is paid, the table is free for the next guests:
-- the same as "Clear table" on the Tables page.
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

drop trigger if exists orders_free_paid_table on public.orders;
create trigger orders_free_paid_table after update of paid_at on public.orders
  for each row execute function private.free_paid_table();

commit;
