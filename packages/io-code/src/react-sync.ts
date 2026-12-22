/**
 * Skript im exportierten React-Projekt (scripts/moqli-sync.mjs): holt den aktuellen Stand aus Moqli und
 * überschreibt nur die erzeugten Dateien; eigene Dateien legt es nur an, wenn sie fehlen.
 * Bewusst ohne Backticks und Template-Ausdrücke, damit der Text hier sicher eingebettet ist.
 */
export const PROJECT_SYNC = String.raw`// Moqli-Abgleich – erzeugt von Moqli. Aufruf: MOQLI_TOKEN=mqk_… npm run moqli:sync
// Überschreibt nur die erzeugten Dateien (Liste in moqli.json); eigene Dateien bleiben, fehlende werden angelegt.
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const cfg = JSON.parse(await readFile("moqli.json", "utf8"));
const server = (process.env.MOQLI_SERVER || cfg.server || "").replace(/\/+$/, "");
const token = process.env.MOQLI_TOKEN;
if (!server) { console.error("Server-Adresse fehlt: MOQLI_SERVER setzen oder in moqli.json eintragen"); process.exit(1); }
if (!token) { console.error("MOQLI_TOKEN fehlt (Zugriffstoken aus Moqli: Konto › Zugriffstokens)"); process.exit(1); }
const auth = { authorization: "Bearer " + token };
const qs = new URLSearchParams({ page: cfg.pageId, format: "json" });
if (cfg.start) qs.set("start", cfg.start);
const res = await fetch(server + "/api/files/" + cfg.fileId + "/export/react?" + qs, { headers: auth });
if (!res.ok) { console.error("Moqli antwortet " + res.status + ": " + (await res.text()).slice(0, 300)); process.exit(1); }
const p = await res.json();

const exists = (f) => access(f).then(() => true, () => false);
const write = async (f, data) => { await mkdir(dirname(f), { recursive: true }); await writeFile(f, data); };
const generated = new Set(p.generated);
let updated = 0, created = 0, removed = 0;
for (const [f, text] of Object.entries(p.files)) {
  if (f === "moqli.json") continue;
  if (generated.has(f)) {
    const old = await readFile(f, "utf8").catch(() => undefined);
    if (old !== text) { await write(f, text); updated++; }
  } else if (!(await exists(f))) { await write(f, text); created++; console.log("neu: " + f); }
}
for (const a of [...p.assets, ...p.fonts]) {
  if (p.assets.includes(a) && (await exists(a.path))) continue; // Bilder heißen nach ihrem Inhalt
  const r = await fetch(server + a.url, { headers: auth });
  if (r.ok) { await write(a.path, new Uint8Array(await r.arrayBuffer())); updated++; }
  else console.warn("nicht geladen: " + a.path + " (" + r.status + ")");
}
for (const b of p.binary ?? []) {
  const bytes = Uint8Array.from(Buffer.from(b.base64, "base64"));
  const old = await readFile(b.path).catch(() => undefined);
  if (!old || Buffer.compare(old, Buffer.from(bytes)) !== 0) { await write(b.path, bytes); updated++; }
}
for (const f of cfg.generated ?? []) {
  if (generated.has(f) || f.startsWith("public/assets/")) continue;
  await rm(f, { force: true }); removed++;
  console.log("entfernt: " + f);
  const own = f.replace("/generated/", "/").replace(/\.module\.css$/, "");
  if (own !== f && own.endsWith(".tsx") && (await exists(own))) console.warn("  eigene Datei " + own + " verweist noch darauf – löschen oder anpassen");
}
cfg.generated = p.generated;
await writeFile("moqli.json", JSON.stringify(cfg, null, 2) + "\n");
for (const w of p.warnings ?? []) console.warn("Hinweis: " + w);
console.log("Moqli-Abgleich: " + updated + " aktualisiert, " + created + " neu, " + removed + " entfernt");
`;
