-- Kaapi: bill numbers that never start again (500 today, 501 tomorrow), beside the KOT number, which starts from 1 each day.
-- Run in Supabase > SQL Editor, after 036_bill-service-charge.sql and BEFORE the new website goes live. Safe to run again.
-- The older website keeps working after it; its orders get their number too.
--
--   orders.running_bill_number   the bill number: 1, 2, 3... for good. Orders so far are numbered from the oldest, and new ones
--                                carry on from there. A cancelled order keeps its number. Once given, a number is never used again.
--   orders.bill_number           stays the number of the day (bill_date, India time; 033): the KOT number.
--   private.bill_counter         the last bill number given out

begin;

-- no order is placed while the old ones are being numbered
lock table public.orders in share row exclusive mode;

alter table public.orders add column if not exists running_bill_number bigint check (running_bill_number >= 1);
create unique index if not exists orders_running_bill_number on public.orders (running_bill_number);

create table if not exists private.bill_counter (
  id          boolean primary key default true check (id),  -- only ever one row
  last_number bigint not null default 0
);
insert into private.bill_counter (id) values (true) on conflict do nothing;
revoke all on private.bill_counter from public, anon, authenticated;

-- The next number, when an order is placed. Two orders at the same moment wait for each other here, and an order that
-- fails to save gives its number back, so there are no gaps.
create or replace function private.give_bill_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.placed_at is not null and new.running_bill_number is null then
    update private.bill_counter set last_number = last_number + 1 where id returning last_number into new.running_bill_number;
  end if;
  return new;
end;
$$;
revoke all on function private.give_bill_number() from public, anon, authenticated;
drop trigger if exists orders_give_bill_number on public.orders;
create trigger orders_give_bill_number before insert or update of placed_at on public.orders
  for each row execute function private.give_bill_number();

-- the orders so far, oldest first
with numbered as (
  select id, (select last_number from private.bill_counter) + row_number() over (order by placed_at, order_number) as next_number
  from public.orders where placed_at is not null and running_bill_number is null
)
update public.orders o set running_bill_number = n.next_number from numbered n where n.id = o.id;
update private.bill_counter
set last_number = greatest(last_number, (select coalesce(max(running_bill_number), 0) from public.orders)) where id;

commit;

-- lets the website, the admin and the print helper see the new column straight away
notify pgrst, 'reload schema';

-- shows the result: the next order gets this bill number
select last_number + 1 as next_bill_number from private.bill_counter;
