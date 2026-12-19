-- Kaapi: the offers printed on every table's QR sticker (loyalty rewards, big order offers, the weekly special).
-- The owner edits the text in Settings; the Tables page prints it beside each QR. Plain text:
--   a blank line starts a new block, the first line of a block is its heading, a line starting with "- " is a bullet.
-- Run once in Supabase > SQL Editor, after 025_order-seen.sql.

begin;

alter table public.cafe_settings
  add column if not exists sticker_note text check (char_length(sticker_note) <= 1200);

-- the wording agreed for the first stickers
update public.cafe_settings set sticker_note = $note$Loyalty rewards
- Spend ₹499 or more on an order five times in a month, and your next order of ₹499 or more earns you a free brownie, croissant or cookie. The visits don't have to be in a row.
- If that order is ₹999 or more, you get a free beverage instead.
- On that same order, get a flat 25% off on a bill of ₹1,999 or more, or a flat 50% off on a bill of ₹3,999 or more.$note$
where id and sticker_note is null;

-- only the owner saves it, like the café's other details (an empty text means no offers on the sticker)
create or replace function public.save_sticker_note(p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_staff_role() is distinct from 'owner' then
    raise exception 'not_allowed' using hint = 'Only the owner can change the sticker text.';
  end if;
  if char_length(coalesce(p_note, '')) > 1200 then
    raise exception 'note_too_long' using hint = 'Keep the sticker text under 1,200 letters.';
  end if;
  update public.cafe_settings set sticker_note = nullif(btrim(coalesce(p_note, '')), '') where id;
end;
$$;
revoke all on function public.save_sticker_note(text) from public, anon;
grant execute on function public.save_sticker_note(text) to authenticated;

commit;
