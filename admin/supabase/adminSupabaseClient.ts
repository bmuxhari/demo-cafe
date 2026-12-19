/* The admin panel's link to Supabase. It uses the PUBLISHABLE key only: the database's security rules
   (supabase/migrations/001_initial-schema.sql) decide what each staff member can see and change. */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const ADMIN_SUPABASE_NOT_SET_UP_MESSAGE =
  "Admin login isn't set up yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to .env, then restart npm run dev.";

/* Opened from an invite email or a "set a new password" email: Supabase puts the login in the address
   (#access_token=…&type=invite or type=recovery). Read before Supabase takes it out of the address,
   so the admin knows to ask for a password first. */
export const ARRIVED_TO_SET_PASSWORD = typeof window !== "undefined" && /[#&?]type=(invite|recovery)\b/.test(window.location.hash + window.location.search);

function makeAdminSupabase(): SupabaseClient | null {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) return null;
  if (publishableKey.startsWith("sb_secret_")) {
    console.error("[admin] VITE_SUPABASE_PUBLISHABLE_KEY holds the SECRET key. Put the publishable key there instead.");
    return null; // never use the secret key in a browser
  }
  return createClient(url, publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: "kaapi-admin-auth" }, // stays logged in after a reload
  });
}

/* null when the keys are missing: the login page then explains what to set up */
export const adminSupabase = makeAdminSupabase();
