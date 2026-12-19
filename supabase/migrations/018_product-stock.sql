-- Stock for menu items (admin > Menu > Edit item > 2 Price and stock).
--
-- Each item can track its own stock, or not (track_stock off = it works as before: Available / Sold out by hand).
--   stock_unit       l, kg, g, mg (an amount), or piece, packet (whole numbers)
--   stock_left       how much is left, in that unit                       e.g. 10   (litres of milk)
--   stock_per_order  how much one of this item uses, in the same unit     e.g. 1    (litre)  -> 10 orders
--   low_stock_at     at or below this it is "low stock" ("Only 4 left")   e.g. 4
-- At less than one order's worth it is "out of stock": customers see it but can't order it.
--
-- The database itself takes the stock off when an order's items are saved (trigger on order_items, inside
-- place_customer_order's one safe step). Each item row is locked while that happens, so when 5 customers order the
-- last 4, the first 4 orders go through and the 5th is refused with 'out_of_stock' (nothing of it is saved).
-- An add-on line ('latte~ice-cream') uses the add-on's own stock (Ice Cream).
-- A cancelled order (cancel_order, 014) gets its stock added back.
-- Safe to run again.

alter table public.menu_items
  add column if not exists track_stock     boolean       not null default false,
  add column if not exists stock_unit      text          not null default 'piece',
  add column if not exists stock_left      numeric(12,3) not null default 0,
  add column if not exists stock_per_order numeric(12,3) not null default 1,
  add column if not exists low_stock_at    numeric(12,3) not null default 0;

alter table public.menu_items drop constraint if exists menu_items_stock_unit_check;
alter table public.menu_items add constraint menu_items_stock_unit_check
  check (stock_unit in ('l', 'kg', 'g', 'mg', 'piece', 'packet'));
alter table public.menu_items drop constraint if exists menu_items_stock_amounts_check;
alter table public.menu_items add constraint menu_items_stock_amounts_check
  check (stock_left >= 0 and stock_left <= 1000000
     and stock_per_order > 0 and stock_per_order <= 100000
     and low_stock_at >= 0 and low_stock_at <= 1000000);
alter table public.menu_items drop constraint if exists menu_items_stock_whole_check;
alter table public.menu_items add constraint menu_items_stock_whole_check
  check (stock_unit not in ('piece', 'packet')
     or (stock_left = trunc(stock_left) and stock_per_order = trunc(stock_per_order) and low_stock_at = trunc(low_stock_at)));

-- what each order line took, so a cancel puts back exactly that (even if the item's settings change later)
alter table public.order_items
  add column if not exists stock_item_id text,
  add column if not exists stock_used    numeric(12,3);

-- ---------------------------------------------------------------------------
-- Taking stock off when an order line is saved
-- ---------------------------------------------------------------------------
create or replace function private.take_order_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id   text := case when position('~' in new.menu_item_id) > 0 then split_part(new.menu_item_id, '~', 2) else new.menu_item_id end;
  v_item public.menu_items%rowtype;
  v_need numeric;
begin
  select * into v_item from public.menu_items where id = v_id for update;   -- one order at a time per item
  if not found or not v_item.track_stock then
    return new;
  end if;
  v_need := v_item.stock_per_order * new.quantity;
  if v_item.stock_left < v_need then
    raise exception 'out_of_stock'
      using detail = jsonb_build_object('id', v_id, 'name', v_item.name, 'left', floor(v_item.stock_left / v_item.stock_per_order))::text,
            hint = 'Not enough stock left for this order.';
  end if;
  update public.menu_items set stock_left = stock_left - v_need where id = v_id;
  new.stock_item_id := v_id;
  new.stock_used := v_need;
  return new;
end;
$$;
revoke all on function private.take_order_stock() from public, anon, authenticated;
drop trigger if exists order_items_take_stock on public.order_items;
create trigger order_items_take_stock before insert on public.order_items
  for each row execute function private.take_order_stock();

-- ---------------------------------------------------------------------------
-- Putting it back when an order is cancelled
-- ---------------------------------------------------------------------------
create or replace function private.return_order_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    update public.menu_items m
    set stock_left = least(m.stock_left + used.amount, 1000000)
    from (
      select stock_item_id, sum(stock_used) as amount
      from public.order_items
      where order_id = new.id and stock_item_id is not null and stock_used > 0
      group by stock_item_id
    ) used
    where m.id = used.stock_item_id;
  end if;
  return new;
end;
$$;
revoke all on function private.return_order_stock() from public, anon, authenticated;
drop trigger if exists orders_return_stock on public.orders;
create trigger orders_return_stock after update of status on public.orders
  for each row execute function private.return_order_stock();
