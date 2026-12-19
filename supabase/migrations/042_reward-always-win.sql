-- Kaapi: "Always win" for a reward. Run in Supabase > SQL Editor, after 041_reward-not-now.sql. Safe to run again.
-- Nothing is dropped, so Supabase shouldn't warn.
--
--   reward_rules.fixed_prize_id   empty: every toss or spin lands on a random prize (each the same chance).
--                                 a prize of this reward: every toss or spin lands on it. If it is out of stock or
--                                 switched off, the toss or spin is random again until it is back.
--   Set in the admin: Offers > Rewards > Edit > "Always win". Prizes already won stay as they are.
--   A prize that is removed takes its "Always win" with it (back to random).

begin;

alter table public.reward_rules
  add column if not exists fixed_prize_id bigint references public.reward_prizes (id) on delete set null;

commit;

notify pgrst, 'reload schema';

-- should say: ready
select case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reward_rules' and column_name = 'fixed_prize_id')
            then 'ready' else 'not finished: run this file again' end as always_win;
