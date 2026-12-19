/* The print helper with a print key (048_print-helper-key.sql) instead of the Supabase secret key: what kaapi-kot.exe
   runs on the café computer (kot-exe/), and npm run kot-helper when KOT_PRINT_KEY is set.
   The print key is made in the admin (Settings > Kitchen printers > Print key) and can only read and write what printing
   needs. It prints the KOT and BOT tickets and the bills (KitchenKotPrinter.js), and every 30 seconds asks the site to
   send customers the news of their orders (POST /api/print-clock): the alert keys stay on the server. */
import { createClient } from "@supabase/supabase-js";
import { createKitchenKotPrinter } from "./KitchenKotPrinter.js";

const CLOCK_EVERY = 30_000;

/* the settings it needs, from env: what is missing, or null when it can start */
export function keyHelperSettings(env) {
  const settings = {
    url: String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || "").trim(),
    publicKey: String(env.SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY || "").trim(),
    printKey: String(env.KOT_PRINT_KEY || "").trim(),
    site: String(env.SITE_URL || env.VITE_SITE_URL || "").trim().replace(/\/+$/, ""),
  };
  const missing = [!settings.printKey && "KOT_PRINT_KEY", !settings.url && "SUPABASE_URL", !settings.publicKey && "SUPABASE_PUBLISHABLE_KEY"].filter(Boolean);
  if (settings.printKey && !/^kpk_[0-9a-f]{64}$/.test(settings.printKey)) missing.push("KOT_PRINT_KEY (it should start with kpk_, copied whole from the admin)");
  return { settings, missing };
}

export function startKeyHelper(env = process.env) {
  const { settings, missing } = keyHelperSettings(env);
  if (missing.length) throw new Error(`missing: ${missing.join(", ")}`);
  const db = createClient(settings.url, settings.publicKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { "x-print-key": settings.printKey } },
  });
  createKitchenKotPrinter(env, { keepAlive: true, db });

  // customers' order alerts: the site sends them (it has the alert keys); this only says "look now"
  if (!settings.site) { console.warn("[kaapi] SITE_URL is missing, so customers' order alerts are only sent while someone has the site open."); return; }
  let problem = "";
  const tick = async () => {
    try {
      const answer = await fetch(`${settings.site}/api/print-clock`, { method: "POST", headers: { "x-print-key": settings.printKey, "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(15_000) });
      if (!answer.ok) throw new Error(`the site answered ${answer.status}${answer.status === 401 ? " (the print key is wrong or turned off)" : ""}`);
      if (problem) console.log("[kaapi] Order alerts are working again.");
      problem = "";
    } catch (e) {
      const msg = String(e.message || e);
      if (msg !== problem) console.error(`[kaapi] Order alerts: can't reach ${settings.site}: ${msg}`);
      problem = msg;
    }
  };
  setInterval(tick, CLOCK_EVERY);
  tick();
}
