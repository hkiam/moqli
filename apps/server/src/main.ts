/**
 * Start des Moqli-Servers. Konfiguration über Umgebungsvariablen, siehe src/config.ts und docs/07-phase1-stand.md.
 *   HOST / PORT  Standard 127.0.0.1:4800
 */
import { buildApp } from "./app.ts";

const host = process.env["HOST"] ?? "127.0.0.1";
const port = Number(process.env["PORT"] ?? 4800);
const { app, services } = await buildApp({ logger: true, background: true, isolateImports: true });
await app.listen({ host, port });
const { config, db, blobs } = services;
app.log.info(`Moqli läuft auf http://${host}:${port} – Datenbank: ${db.kind}, Ablage: ${blobs.kind}, SSO: ${config.oidc.map((p) => p.name).join(", ") || "keins"}`);
if (config.backup.at) app.log.info(`Tägliche Sicherung um ${config.backup.at} nach ${config.backup.dir} (${config.backup.keep} werden aufbewahrt)`);
if ((await services.auth.userCount()) === 0) app.log.info(`Noch nicht eingerichtet – im Browser öffnen: ${config.publicUrl ?? `http://${host}:${port}`}/setup`);

// Sauber beenden: offene Verbindungen schließen, Datenbank schließen (PGlite schreibt sonst nicht sicher zurück).
// Hängt das Schließen, wird die Datenbank nach 8 s direkt geschlossen.
for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => {
  const fallback = setTimeout(() => { app.log.warn("Beenden hängt – Datenbank wird direkt geschlossen"); void db.close().catch(() => {}).finally(() => process.exit(1)); }, 8000);
  void app.close().then(() => { clearTimeout(fallback); process.exit(0); });
});
