/* The small number that moves whenever the orders, tables or settings change (supabase/migrations/033_live-changes.sql).
   Pages that refresh by themselves ask for it first and load their data again only when it has moved, so a page left open
   all day downloads very little. Always read the number BEFORE the data: a change in between is then caught next time. */
import { startOfDay } from "../sample-data/sampleCafeHistory";
import { needAdminSupabase } from "./adminSupabaseRequests";

const FULL_READ_EVERY_MS = 5 * 60_000; // even if nothing moved, as a safety net
const ASK_AGAIN_AFTER_MS = 5 * 60_000; // 033 hasn't been run yet: look again after this

let asking: Promise<number | null> | null = null;
let notSetUpUntil = 0;

/* null: not known (033 hasn't been run, or no answer), so the page loads its data as if something changed */
export function readChangeNumber(): Promise<number | null> {
  if (Date.now() < notSetUpUntil) return Promise.resolve(null);
  asking ??= askChangeNumber().finally(() => { asking = null; }); // the bell and the page asking together share one answer
  return asking;
}
async function askChangeNumber(): Promise<number | null> {
  try {
    const { data, error } = await needAdminSupabase().from("live_changes").select("number").maybeSingle();
    if (error?.code === "PGRST205" || error?.code === "42P01") notSetUpUntil = Date.now() + ASK_AGAIN_AFTER_MS;
    return error ? null : (data as { number: number } | null)?.number ?? null;
  } catch {
    return null;
  }
}

/* Remembers the number a page's data was loaded at */
export function createChangeCheck() {
  let last: { number: number; readAt: number } | null = null;
  return {
    /* nothing has changed since the last load, it's still the same day, and the last load isn't too old */
    isUpToDate(number: number | null, now = Date.now()): boolean {
      return number !== null && last !== null && number === last.number
        && now - last.readAt < FULL_READ_EVERY_MS && startOfDay(now) === startOfDay(last.readAt);
    },
    /* readAt: when the load began */
    loaded(number: number | null, readAt: number) { last = number === null ? null : { number, readAt }; },
    /* the last load failed: the next look loads again */
    failed() { last = null; },
  };
}
