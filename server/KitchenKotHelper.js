/* npm run kot-helper: the KOT print helper. Run it on any computer inside the café that stays on while
   the café is open, on the same network as the kitchen printers. It prints the ticket for every order placed
   on the live site (Vercel), within a few seconds, and keeps running until the window is closed.
   It needs in .env: SUPABASE_URL and SUPABASE_SECRET_KEY (see .env.example). The printers are added in the admin
   (Settings > Kitchen printers, 035_kot-printers.sql); a change there reaches this helper within a few seconds.
   If this computer is off, ordering still works; the tickets print once it is back on.
   With KOT_PRINT_KEY in .env it uses the print key instead of the secret key (KitchenKotKeyHelper.js), the same as
   kaapi-kot.exe on the café computer (kot-exe/). */
import { existsSync } from "node:fs";
import { createKitchenKotPrinter } from "./KitchenKotPrinter.js";
import { hasSupabase } from "./supabase-client.js";

if (existsSync(".env")) process.loadEnvFile(".env");

if (process.env.KOT_PRINT_KEY) {
  const { startKeyHelper } = await import("./KitchenKotKeyHelper.js");
  console.log("\n  Kaapi KOT print helper (print key). Keep this window open: new orders print here by themselves.\n  Press Ctrl+C to stop.\n");
  try { startKeyHelper(process.env); } catch (e) { console.error(`\n  The print helper can't start: ${e.message} (in .env).\n`); process.exit(1); }
} else {
  const { createApi } = await import("./api.js");
  const missing = ["SUPABASE_URL", "SUPABASE_SECRET_KEY"].filter((k) => !process.env[k]);
  if (missing.length || !hasSupabase()) {
    console.error(`\n  The print helper can't start: add ${missing.join(", ") || "the Supabase keys"} to .env (see .env.example).\n`);
    process.exit(1);
  }

  console.log("\n  Kaapi KOT print helper. Keep this window open: new orders print here by themselves.\n  Press Ctrl+C to stop.\n");
  createKitchenKotPrinter(process.env, { keepAlive: true });
  // it also winds the order clock every 15 seconds: orders move on and customers get their alerts, even with the site closed.
  // Set the same VAPID_PRIVATE_KEY here as on Vercel, or the alerts can't be sent.
  if (!process.env.VAPID_PRIVATE_KEY) console.warn("  VAPID_PRIVATE_KEY is missing from .env, so order alerts won't be sent from here.\n");
  createApi({ clockOnly: true });
}
