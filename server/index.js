/* Live server: the built site (dist) + the API. Run "npm run build" then "npm start". */
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { createApi } from "./api.js";

const api = createApi(), root = resolve("dist"), port = process.env.PORT || 3000;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".webmanifest": "application/manifest+json", ".json": "application/json", ".ico": "image/x-icon" };
createServer((req, res) => api(req, res, () => {
  let path;
  try { path = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { res.statusCode = 400; return res.end(); }
  const file = join(root, path.endsWith("/") ? path + "index.html" : path);
  const ok = file.startsWith(root + sep) && statSync(file, { throwIfNoEntry: false })?.isFile();
  if (!ok) { res.statusCode = 404; return res.end("Page not found"); }
  res.setHeader("Content-Type", TYPES[extname(file)] || "application/octet-stream");
  createReadStream(file).on("error", () => res.destroy()).pipe(res);
})).listen(port, () => console.log(`Kaapi is running on http://localhost:${port}`));
