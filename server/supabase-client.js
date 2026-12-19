/* Supabase for the Node server. It uses the secret key, which skips every security rule,
   so it must only ever run on the server: never import this file from a page. See .env.example for the keys. */
import { createClient } from "@supabase/supabase-js";

let client = null;

export function hasSupabase() {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY);
}

export function getSupabase() {
  if (client) return client;
  if (!hasSupabase()) throw new Error("Set SUPABASE_URL and SUPABASE_SECRET_KEY in .env first.");
  client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, // the server keeps no login of its own
  });
  return client;
}
