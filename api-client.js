/* Talks to the ordering server. If the site is opened somewhere that has no ordering
   server at all, the same steps run as a demo inside this browser (see demo-api.js). */
let mode; // "server" | "demo"
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
// a dropped connection or a server restarting for a moment shouldn't show up as an error: try again quietly a few times
const PAUSES = [400, 1000, 2000, 3000];
async function patiently(send) {
  for (let i = 0; ; i++) {
    try {
      const r = await send();
      if (![502, 503, 504].includes(r.status) || i >= 2) return r; // a server that's busy or starting up gets two more tries
    } catch (e) { if (i >= PAUSES.length) throw e; }
    await wait(PAUSES[Math.min(i, PAUSES.length - 1)]);
  }
}
async function findMode() {
  let r;
  try { r = await patiently(() => fetch("/api/config")); } catch { throw offline(); }
  if (/json/.test(r.headers.get("content-type") || "")) {
    const config = await r.json().catch(() => ({}));
    return (mode = config.demo ? "demo" : "server"); // a server with no database yet asks for the demo
  }
  // a page instead of data, or "not found", means there is no ordering server here.
  // Any other answer is a real server having trouble, and must never turn into a demo.
  if (r.ok || r.status === 404) return (mode = "demo");
  throw offline();
}
const offline = () => new Error("We can't reach the café right now. Check your connection and try again.");

export async function api(path, body, headers = {}) {
  if (!mode) await findMode();
  if (mode === "demo") return (await import("./demo-api.js")).demoApi(path, body, headers);
  let r, data;
  try {
    const send = () => fetch("/api/" + path, body ? { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) } : { headers });
    // reads, and an order (which carries a key so it can never be placed twice), are safe to send again
    r = await (!body || path === "orders" || path === "push" ? patiently(send) : send());
    data = await r.json();
  } catch { throw offline(); }
  if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status, code: data.code });
  return data;
}
