-- Menu photos uploaded in the admin (Menu > Edit item > 3 Photo > Upload photo).
-- The admin crops and filters the photo in the browser, turns it into WebP, and puts it in the
-- Supabase Storage bucket "menu-photos". menu_items.photo_path then holds the photo's full https link
-- (older items keep a path under public/images, e.g. 'menu/latte.jpg').
--
-- Who can do what:
--   * anyone (customers too) can view the photos: the bucket is public, so its links work without a login
--   * owners and managers upload and remove them; every staff member can list them
--   * WebP only, at most 2 MB a photo (the admin makes ~1200 × 900 photos of about 100-250 KB)
-- Safe to run again.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('menu-photos', 'menu-photos', true, 2097152, array['image/webp'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "staff see menu photos" on storage.objects;
drop policy if exists "managers upload menu photos" on storage.objects;
drop policy if exists "managers remove menu photos" on storage.objects;

create policy "staff see menu photos" on storage.objects for select to authenticated
  using (bucket_id = 'menu-photos' and (select private.current_staff_role()) is not null);
create policy "managers upload menu photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'menu-photos' and (select private.current_staff_role()) in ('owner', 'manager'));
create policy "managers remove menu photos" on storage.objects for delete to authenticated
  using (bucket_id = 'menu-photos' and (select private.current_staff_role()) in ('owner', 'manager'));
-- No update policy: a changed photo is always a new file (new name), so old links never show a stale picture.
