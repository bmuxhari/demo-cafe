-- The treat wheel uses stock: winning a treat takes one order's worth off its product's stock, like ordering it does.
-- Run once in Supabase > SQL Editor, after 027_qr-ordering.sql.
--
--   The treat's product is wheel_prizes.photo_item_id. Only products with "track stock" on (018_product-stock.sql) change.
--   When the last one was taken a moment ago, the win is refused with 'out_of_stock' and the server (POST /api/spin)
--   picks another treat, so two customers can never win the same last one.
--   A cancelled order gets its treat's stock back, together with its items' stock.
--   Treats won before this was run aren't counted.
-- Safe to run again.

begin;

-- what the win took, so a cancel puts back exactly that (even if the product's settings change later)
alter table public.orders
  add column if not exists prize_stock_item_id text,
  add column if not exists prize_stock_used    numeric(12,3);

-- ---------------------------------------------------------------------------
-- Taking stock off when a treat is won
-- ---------------------------------------------------------------------------
create or replace function private.take_prize_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item public.menu_items%rowtype;
begin
  if old.prize is not null or new.prize is null then
    return new;   -- only the moment it is won
  end if;
  select m.* into v_item
  from public.menu_items m
  join public.wheel_prizes p on p.photo_item_id = m.id
  where p.name = new.prize
  for update of m;   -- one order or win at a time per item
  if not found or not v_item.track_stock then
    return new;
  end if;
  if v_item.stock_left < v_item.stock_per_order then
    raise exception 'out_of_stock' using hint = 'This treat has just run out.';
  end if;
  update public.menu_items set stock_left = stock_left - v_item.stock_per_order where id = v_item.id;
  new.prize_stock_item_id := v_item.id;
  new.prize_stock_used := v_item.stock_per_order;
  return new;
end;
$$;
revoke all on function private.take_prize_stock() from public, anon, authenticated;
drop trigger if exists orders_take_prize_stock on public.orders;
create trigger orders_take_prize_stock before update of prize on public.orders
  for each row execute function private.take_prize_stock();

-- ---------------------------------------------------------------------------
-- Putting it back when an order is cancelled (the same as 018, with the treat added)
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
      select took.item_id, sum(took.amount) as amount
      from (
        select stock_item_id as item_id, stock_used as amount from public.order_items where order_id = new.id
        union all
        select new.prize_stock_item_id, new.prize_stock_used
      ) took
      where took.item_id is not null and took.amount > 0
      group by took.item_id
    ) used
    where m.id = used.item_id;
  end if;
  return new;
end;
$$;
revoke all on function private.return_order_stock() from public, anon, authenticated;

commit;
