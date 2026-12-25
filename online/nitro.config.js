import { defineConfig } from "nitro";

const headers = {
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex",
};

export default defineConfig({
  serverDir: "./server",
  modules: ["workflow/nitro"],
  workflow: { runtime: "nodejs24.x" },   // RailKit's lock needs Node 24
  routeRules: { "/": { headers }, "/api/**": { headers: { ...headers, "cache-control": "no-store" } } },
});
