-- Ordering only near the café (admin > Settings > Ordering area).
--
--   cafe_settings.ordering_area_on    on = an order is taken only from a phone inside the area. Starts OFF.
--   cafe_settings.ordering_area_lat / ordering_area_lng   the middle of the area (the café), in GPS degrees
--   cafe_settings.ordering_area_meters   how far from there customers can order, 100 meters to begin with
--
--   The server (server/ordering-area.js) checks the customer's location on every order. The location isn't saved.
--   Only the owner can change these. Run in Supabase > SQL Editor, after the 033 files. Safe to run again.
--   Until it is run, the website takes orders from anywhere, as before.

begin;

alter table public.cafe_settings add column if not exists ordering_area_on boolean not null default false;
alter table public.cafe_settings add column if not exists ordering_area_lat double precision;
alter table public.cafe_settings add column if not exists ordering_area_lng double precision;
alter table public.cafe_settings add column if not exists ordering_area_meters integer not null default 100;

alter table public.cafe_settings drop constraint if exists cafe_settings_ordering_area;
alter table public.cafe_settings add constraint cafe_settings_ordering_area check (
  ordering_area_meters between 20 and 5000
  and (ordering_area_lat is null or ordering_area_lat between -90 and 90)
  and (ordering_area_lng is null or ordering_area_lng between -180 and 180)
  and (ordering_area_lat is null) = (ordering_area_lng is null)
  and (not ordering_area_on or ordering_area_lat is not null)   -- it can't be on without the café's location
);

-- only the owner may change the area (managers can still change the other settings)
create or replace function private.owner_sets_ordering_area()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.ordering_area_on, new.ordering_area_lat, new.ordering_area_lng, new.ordering_area_meters)
     is distinct from (old.ordering_area_on, old.ordering_area_lat, old.ordering_area_lng, old.ordering_area_meters)
     and coalesce(private.current_staff_role(), 'owner') <> 'owner' then   -- null: the server or the SQL editor
    raise exception 'owner_only' using hint = 'Only the owner can change the ordering area.';
  end if;
  return new;
end;
$$;
revoke all on function private.owner_sets_ordering_area() from public, anon, authenticated;
drop trigger if exists cafe_settings_owner_ordering_area on public.cafe_settings;
create trigger cafe_settings_owner_ordering_area before update on public.cafe_settings
  for each row execute function private.owner_sets_ordering_area();

commit;

-- lets the website and the admin see the new columns straight away
notify pgrst, 'reload schema';
