/* Vercel: every /api/<name> request on the live site runs the same ordering server as npm start (server/api.js).
   Vercel runs any file in this "api" folder as a server function. Its settings come from
   Vercel > Project > Settings > Environment Variables (the same names as .env.example). */
import { createApi } from "../server/api.js";

const api = createApi(); // made once and kept while Vercel keeps this copy running, so the menu stays cached

export default function handler(req, res) {
  return api(req, res, () => {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "Not found." }));
  });
}
