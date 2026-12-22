/**
 * `npm start`: baut die Web-App, falls sie noch nicht gebaut ist, und startet den Server.
 * Ohne weitere Angaben landen Datenbank (eingebettetes PostgreSQL) und Dateien in ./data.
 */
import { spawnSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

if (!existsSync(join(root, "apps/web/dist/index.html"))) {
  console.log("Web-App wird gebaut (nur beim ersten Start, etwa eine halbe Minute) …");
  const r = spawnSync(npm, ["run", "build", "-w", "@moqli/web"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const server = spawn(process.execPath, ["--import", "tsx", "apps/server/src/main.ts"], { cwd: root, stdio: "inherit" });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => server.kill(sig));
server.on("exit", (code) => process.exit(code ?? 0));
