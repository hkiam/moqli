/**
 * Startet eine flüchtige Moqli-Instanz für die E2E-Tests:
 * - eigenes Datenverzeichnis (e2e/.data/<port>, wird bei jedem Start geleert) mit eingebettetem PostgreSQL
 * - Port 4810 (E2E_PORT), keine Sicherungen, keine Mails, keine KI
 * - liefert eine Kopie der gebauten Web-App aus apps/web/dist aus (fehlt sie oder ist E2E_BUILD=1 gesetzt, wird gebaut)
 * Aufruf über webServer in playwright.config.ts; läuft vom Repository-Wurzelverzeichnis aus.
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, rmSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const port = process.env["E2E_PORT"] ?? "4810";
const data = join(root, "e2e", ".data", port);
const dist = join(root, "apps", "web", "dist");

if (!existsSync(join(dist, "index.html")) || process.env["E2E_BUILD"] === "1") {
  console.log("[e2e] Web-App wird gebaut …");
  const r = spawnSync("npm", ["run", "build", "-w", "@moqli/web"], { cwd: root, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
rmSync(data, { recursive: true, force: true });
mkdirSync(data, { recursive: true });
// eigene Kopie der Web-App je Lauf: ein Neubau von apps/web während des Laufs (andere Sitzung) bricht sonst die Seite
const web = join(root, "e2e", ".data", `${port}-web`);
rmSync(web, { recursive: true, force: true });
cpSync(dist, web, { recursive: true });

const child = spawn(process.execPath, [join(root, "node_modules", "tsx", "dist", "cli.mjs"), "apps/server/src/main.ts"], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    HOST: "127.0.0.1",
    PORT: port,
    MOQLI_DATA_DIR: data,
    MOQLI_WEB_DIST: web,
    MOQLI_BACKUP_AT: "off",
    MOQLI_PUBLIC_URL: `http://127.0.0.1:${port}`,
    MOQLI_SMTP_URL: "",
    MOQLI_AI_BASE_URL: "",
    MOQLI_OIDC: "",
    MOQLI_WEBHOOK_ALLOW_PRIVATE: "127.0.0.1,localhost",
  },
});
const stop = () => child.kill("SIGTERM");
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
child.on("exit", (code) => process.exit(code ?? 0));
