/* npm run dev: start the site, or just open it if it's already running. */
import { exec } from "node:child_process";
import { createServer } from "vite";

const url = "http://localhost:5180/";
const running = await fetch(url + "api/config", { signal: AbortSignal.timeout(3000) })
  .then((r) => r.json()).then((c) => "demoOtp" in c).catch(() => false);

if (running) {
  console.log(`\n  Kaapi is already running: ${url}\n  Opening it in your browser.\n`);
  if (!process.argv.includes("--no-open")) exec(process.platform === "win32" ? `start "" ${url}` : process.platform === "darwin" ? `open ${url}` : `xdg-open ${url}`);
} else {
  const server = await createServer({ server: { open: !process.argv.includes("--no-open") } });
  await server.listen();
  server.printUrls();
}
