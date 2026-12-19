/* kaapi-kot.exe: the print helper for the café computer, as one program (built by kot-exe/build.mjs, npm run build:kot-exe).
   It needs no Node and no project folder. Next to it:
     kaapi-kot.env   the print key from the admin (Settings > Kitchen printers > Print key): KOT_PRINT_KEY=kpk_…
     kot-log.txt     what it printed and any problem (the last 2 MB; the one before is kot-log-old.txt)
   The site and Supabase addresses are built in (from .env when it was built); kaapi-kot.env can change them.
   start-hidden.vbs runs it with no window and starts it again if it stops; install.bat makes that start with Windows.
   Exit codes: 2 = the settings are missing or wrong (not started again), 3 = it is running already. */
import { appendFileSync, existsSync, renameSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { startKeyHelper, keyHelperSettings } from "../server/KitchenKotKeyHelper.js";

/* global __KAAPI_DEFAULTS__ */
const DEFAULTS = typeof __KAAPI_DEFAULTS__ === "object" ? __KAAPI_DEFAULTS__ : {}; // put in by build.mjs
const LOCK_PORT = 47719;           // only one copy runs: the second one finds this port taken
const LOG_MAX = 2 * 1024 * 1024;

const here = process.execPath.toLowerCase().endsWith("kaapi-kot.exe") ? dirname(process.execPath) : process.cwd();
const logFile = join(here, "kot-log.txt");

/* everything it says goes to kot-log.txt, with the time (India), as there is no window to show it */
const time = () => new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour12: false });
function log(level, args) {
  const line = `${time()} ${level === "error" ? "PROBLEM " : ""}${args.map((a) => (a instanceof Error ? a.message : String(a))).join(" ").trim()}\r\n`;
  try {
    if (existsSync(logFile) && statSync(logFile).size > LOG_MAX) renameSync(logFile, join(here, "kot-log-old.txt"));
    appendFileSync(logFile, line);
  } catch {}
  process.stdout.write?.(line);
}
console.log = (...a) => log("info", a);
console.info = console.log;
console.warn = (...a) => log("warn", a);
console.error = (...a) => log("error", a);
process.on("uncaughtException", (e) => { console.error("Stopped:", e?.stack || e); process.exit(1); }); // start-hidden.vbs starts it again
process.on("unhandledRejection", (e) => console.error("Problem:", e?.stack || e));

// the settings: built in, then kaapi-kot.env (which wins)
const env = { ...DEFAULTS, ...process.env };
const settingsFile = join(here, "kaapi-kot.env");
if (existsSync(settingsFile)) {
  try { process.loadEnvFile(settingsFile); Object.assign(env, process.env); } catch (e) { console.error(`kaapi-kot.env can't be read: ${e.message}`); process.exit(2); }
}
const { missing } = keyHelperSettings(env);
if (missing.length) {
  console.error(`Kaapi KOT can't start. In kaapi-kot.env (in ${here}), set: ${missing.join(", ")}. The print key is made in the admin: Settings > Kitchen printers > Print key.`);
  process.exit(2);
}

// one copy at a time: two would each try every ticket (they wouldn't print twice, but there's no need)
const lock = createServer();
lock.once("error", () => { console.log("Kaapi KOT is already running on this computer."); process.exit(3); });
lock.listen(LOCK_PORT, "127.0.0.1", () => {
  console.log(`Kaapi KOT started (${here}). New orders print by themselves; this log says what printed.`);
  startKeyHelper(env);
});
