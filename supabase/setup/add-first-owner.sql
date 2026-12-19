-- Make yourself the first owner of the admin panel. Run once, AFTER 001_initial-schema.sql.
-- 1. Supabase > Authentication > Users > Add user > Create new user (email + password, tick "Auto Confirm User").
-- 2. Put that email and your name below, then run this in Supabase > SQL Editor.
-- After this, owners add the rest of the team (from the admin Staff page, in a later task).

insert into public.staff_members (user_id, full_name, role)
select id, 'YOUR NAME', 'owner'
from auth.users
where email = 'you@example.com'
on conflict (user_id) do update set role = 'owner', is_active = true;

-- Check: this should show one row with role "owner".
select s.full_name, s.role, s.is_active, u.email
from public.staff_members s join auth.users u on u.id = s.user_id;
