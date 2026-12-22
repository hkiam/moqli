import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** Stand der Web-App (wie der Server: build-info.json, sonst git) – zeigt Admins, ob Browser und Server zusammenpassen */
const commit = (() => {
  try { return String(JSON.parse(readFileSync(new URL("../../build-info.json", import.meta.url), "utf8")).commit ?? ""); } catch { /* keine Datei */ }
  try { return execFileSync("git", ["rev-parse", "--short=10", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; }
})();

export default defineConfig({
  plugins: [react()],
  define: { __MOQLI_COMMIT__: JSON.stringify(commit) },
  // changeOrigin: false – der Server prüft Origin gegen Host (Schutz vor Cross-Site-Anfragen)
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:4800", changeOrigin: false },
      "/mcp": { target: "http://127.0.0.1:4800", changeOrigin: false },
      "/scim": { target: "http://127.0.0.1:4800", changeOrigin: false },
      // OAuth für MCP-Clients; /oauth/authorize bleibt die Zustimmungsseite der Web-App
      "/.well-known": { target: "http://127.0.0.1:4800", changeOrigin: false },
      "^/oauth/(token|register|revoke)": { target: "http://127.0.0.1:4800", changeOrigin: false },
    },
  },
  optimizeDeps: { include: ["canvaskit-wasm"] },
  build: { target: "es2022", chunkSizeWarningLimit: 2000 },
});
