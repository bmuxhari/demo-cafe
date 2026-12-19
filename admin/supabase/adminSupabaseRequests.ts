/* Reading and saving from admin pages, with problems turned into plain messages for the toast.
   Saves that must change a row are checked: when a security rule says no to an update, Supabase answers
   "done" but changes nothing, so "nothing changed" is reported as not being allowed. */
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { adminSupabase, ADMIN_SUPABASE_NOT_SET_UP_MESSAGE } from "./adminSupabaseClient";

export class AdminRequestError extends Error {}

type SupabaseAnswer<Data> = PromiseLike<{ data: Data | null; error: PostgrestError | null }>;

const NOT_ALLOWED = "You can't change this with your login. Ask the owner or a manager.";

export function needAdminSupabase(): SupabaseClient {
  if (!adminSupabase) throw new AdminRequestError(ADMIN_SUPABASE_NOT_SET_UP_MESSAGE);
  return adminSupabase;
}

export function explainSupabaseError(error: PostgrestError, messages: Partial<Record<string, string>> = {}): string {
  if (error.code && messages[error.code]) return messages[error.code]!;
  if (error.code === "42501") return NOT_ALLOWED;
  if (error.code === "23505") return "That's already there, so it wasn't added twice.";
  if (error.code === "23514" || error.code === "22P02") return "One of the values isn't allowed. Please check it.";
  if (!error.code || /fetch|network/i.test(error.message)) return "We can't reach the server. Check your internet and try again.";
  return "That didn't work. Please try again.";
}

export async function adminRead<Data>(request: SupabaseAnswer<Data>): Promise<Data> {
  const { data, error } = await request;
  if (error) throw new AdminRequestError(explainSupabaseError(error));
  return data as Data;
}

/* Every row, in batches: Supabase hands back at most 1,000 rows per request.
   makeRequest(from, to) must give the same order each time (e.g. .order("placed_at").order("id")). */
const BATCH = 1000;
export async function adminReadAll<Row>(makeRequest: (from: number, to: number) => SupabaseAnswer<Row[]>): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += BATCH) {
    const batch = await adminRead(makeRequest(from, from + BATCH - 1));
    rows.push(...batch);
    if (batch.length < BATCH) return rows;
  }
}

/* For a save. mustChangeRows: the request ends in .select(), and at least one row has to come back. */
export async function adminSave<Data>(
  request: SupabaseAnswer<Data>,
  options: { mustChangeRows?: boolean; messages?: Partial<Record<string, string>> } = {},
): Promise<Data | null> {
  const { data, error } = await request;
  if (error) throw new AdminRequestError(explainSupabaseError(error, options.messages));
  if (options.mustChangeRows && (!Array.isArray(data) || data.length === 0)) throw new AdminRequestError(NOT_ALLOWED);
  return data;
}

/* The message to show for anything a read or save threw */
export const problemMessage = (problem: unknown) =>
  problem instanceof AdminRequestError ? problem.message : "Something went wrong. Please try again.";
