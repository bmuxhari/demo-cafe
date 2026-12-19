-- Kaapi: order alerts (web push) and customers deleting their own account.
-- Run once in Supabase > SQL Editor, after 008_live-server.sql.

-- ---------------------------------------------------------------------------
-- customer_push: the browsers that want a notification when a customer's order moves on.
-- One row per browser; the server sends to these and removes the ones a browser has dropped. Server only.
-- ---------------------------------------------------------------------------
create table if not exists public.customer_push (
  endpoint     text primary key,
  customer_id  uuid not null references public.customers (id) on delete cascade,
  p256dh       text not null,
  auth         text not null,
  created_at   timestamptz not null default now()
);
create index if not exists customer_push_customer_idx on public.customer_push (customer_id);
alter table public.customer_push enable row level security;   -- no rules at all: server only
revoke all on public.customer_push from anon, authenticated;
grant all on public.customer_push to service_role;

-- ---------------------------------------------------------------------------
-- A customer can delete their account. Their past orders stay for the café's records,
-- named "Guest" and no longer tied to anyone.
-- ---------------------------------------------------------------------------
alter table public.orders alter column customer_id drop not null;
alter table public.orders drop constraint if exists orders_customer_id_fkey;
alter table public.orders
  add constraint orders_customer_id_fkey foreign key (customer_id) references public.customers (id) on delete set null;
