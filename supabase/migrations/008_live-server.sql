-- Kaapi: the ordering server on Vercel, and the KOT print helper in the café.
-- Run once in Supabase > SQL Editor, after 007_kot-printing.sql.
--
-- On Vercel the server forgets everything between requests, so two things move into the database:
--   1. login_codes: the WhatsApp login code each phone is waiting to type in (it was kept in the server's memory).
--   2. The KOT print queue: Vercel can't reach the café's printer, so a print helper in the café
--      (server/KitchenKotHelper.js) prints the tickets. "Reprint KOT" now asks the helper to print one again.

-- ---------------------------------------------------------------------------
-- login_codes: one row per phone. Only the server (secret key) can see it.
-- ---------------------------------------------------------------------------
create table if not exists public.login_codes (
  phone       text primary key check (phone ~ '^[6-9][0-9]{9}$'),
  name        text not null,
  code_hash   text,                                   -- empty once used, or when sending failed
  tries       integer not null default 0 check (tries >= 0),
  sent_at     timestamptz not null default now(),
  sends       integer not null default 0 check (sends >= 0),   -- codes sent since sends_since (5 an hour at most)
  sends_since timestamptz not null default now()
);

alter table public.login_codes enable row level security;  -- no policies: staff and customers can't read it
revoke all on public.login_codes from anon, authenticated;
grant all on public.login_codes to service_role;

-- ---------------------------------------------------------------------------
-- orders: the KOT print queue
--   kot_requested_at: when the ticket was asked for (the order being placed, or "Reprint KOT")
--   kot_reprint:      the next ticket for this order says REPRINT
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists kot_requested_at timestamptz not null default now(),
  add column if not exists kot_reprint      boolean     not null default false;

update public.orders set kot_requested_at = coalesce(placed_at, created_at)
where kot_requested_at > coalesce(placed_at, created_at);

drop index if exists public.orders_kot_waiting_idx;
create index if not exists orders_kot_queue_idx on public.orders (kot_requested_at)
  where kot_printed_at is null and placed_at is not null;
