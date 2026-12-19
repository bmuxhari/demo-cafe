import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { createApi } from "./server/api.js";

const PRIVATE = /\/(data|server|\.git)\/|kaapi-db|\/\.env/i;
const kaapiApi = {
  name: "kaapi-api",
  configureServer(server) {
    // the dev server is open to phones on the same Wi-Fi, so never serve customer data or keys
    server.middlewares.use((req, res, next) => {
      let url = req.url;
      try { url = decodeURIComponent(url); } catch {}
      if (PRIVATE.test(url.replace(/\\/g, "/"))) { res.statusCode = 403; return res.end(); }
      next();
    });
    server.middlewares.use(createApi({ dev: true }));
  },
  configurePreviewServer(server) { server.middlewares.use(createApi({ dev: true })); },
};

export default defineConfig({
  base: "./",
  plugins: [react(), kaapiApi],
  // fixed port: a second copy stops with an error instead of hiding behind the first
  server: { host: true, port: 5180, strictPort: true, watch: { ignored: ["**/data/**"] } },
  preview: { host: true },
  build: { rollupOptions: { input: ["index.html", "orders.html", "kitchen.html", "credits.html", "privacy.html", "terms.html", "admin.html"] } },
});
