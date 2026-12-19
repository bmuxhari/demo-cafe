/* npm run build:kot-exe: makes kot-exe/out/KaapiKOT, the folder to copy to the café computer (Windows):
   kaapi-kot.exe (the print helper and Node in one program, a Node "single executable application"), and the files in
   kot-exe/kit (install.bat, uninstall.bat, start-hidden.vbs, show-log.bat, kaapi-kot.env, README.txt).
   Only the public addresses from .env are built in (VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_SITE_URL):
   never a secret key. The print key goes in kaapi-kot.env on the café computer, typed in there.
   Build it on Windows, with the Node version the café computer should run (this one: see the end of the build). */
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url)), here = join(root, "kot-exe");
const out = join(here, "out", "KaapiKOT"), work = join(here, "out", "build");
const SITE_FALLBACK = "https://efac-pohs.vercel.app"; // the same as server/api.js

if (process.platform !== "win32") throw new Error("Build kaapi-kot.exe on Windows (the café computer runs Windows).");
const env = {};
if (existsSync(join(root, ".env"))) { process.loadEnvFile(join(root, ".env")); }
for (const k of ["VITE_SUPABASE_URL", "SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY", "VITE_SITE_URL", "SITE_URL"]) env[k] = String(process.env[k] || "").trim();
const defaults = {
  SUPABASE_URL: env.VITE_SUPABASE_URL || env.SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY: env.VITE_SUPABASE_PUBLISHABLE_KEY,
  SITE_URL: (env.VITE_SITE_URL || env.SITE_URL || SITE_FALLBACK).replace(/\/+$/, ""),
};
if (!defaults.SUPABASE_URL || !defaults.SUPABASE_PUBLISHABLE_KEY) throw new Error("Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env first (the same as for the admin).");
// the public key only: a secret one must never be built into a program that leaves this computer
const jwtRole = (k) => { try { return JSON.parse(Buffer.from(k.split(".")[1], "base64url").toString()).role; } catch { return ""; } };
if (/^sb_secret_/.test(defaults.SUPABASE_PUBLISHABLE_KEY) || jwtRole(defaults.SUPABASE_PUBLISHABLE_KEY) === "service_role") {
  throw new Error("VITE_SUPABASE_PUBLISHABLE_KEY in .env is a secret key. Put the publishable (public) key there.");
}

rmSync(join(here, "out"), { recursive: true, force: true });
mkdirSync(out, { recursive: true }); mkdirSync(work, { recursive: true });

// 1. the helper and everything it uses, in one file
const bundle = join(work, "kaapi-kot.cjs");
await build({
  entryPoints: [join(here, "kaapi-kot.js")], outfile: bundle, bundle: true, platform: "node", format: "cjs", target: "node20",
  define: { __KAAPI_DEFAULTS__: JSON.stringify(defaults) }, logLevel: "warning", legalComments: "none",
});

// 2. that file inside a copy of Node: kaapi-kot.exe
const config = join(work, "sea-config.json"), blob = join(work, "sea-prep.blob"), exe = join(out, "kaapi-kot.exe");
writeFileSync(config, JSON.stringify({ main: bundle, output: blob, disableExperimentalSEAWarning: true }));
execFileSync(process.execPath, ["--experimental-sea-config", config], { stdio: "inherit" });
copyFileSync(process.execPath, exe);
execFileSync(process.execPath, [join(root, "node_modules", "postject", "dist", "cli.js"), exe, "NODE_SEA_BLOB", blob,
  "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2"], { stdio: "inherit" });

// 3. the rest of the kit
for (const f of readdirSync(join(here, "kit"))) copyFileSync(join(here, "kit", f), join(out, f));
rmSync(work, { recursive: true, force: true });

const mb = (f) => (statSync(f).size / 1024 / 1024).toFixed(0);
console.log(`\n  Done: ${out}\n  kaapi-kot.exe (${mb(exe)} MB, Node ${process.version}) with:\n    site      ${defaults.SITE_URL}\n    Supabase  ${defaults.SUPABASE_URL}\n  Copy the KaapiKOT folder to the café computer (C:\\KaapiKOT) and follow its README.txt.\n`);
