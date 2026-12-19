-- Kaapi: an on/off switch for the treat wheel (admin > Offers > Edit wheel).
-- Run once in Supabase > SQL Editor, after 003_menu-and-rules.sql. Off = no order gets a spin.

alter table public.cafe_settings
  add column if not exists wheel_is_on boolean not null default true;
