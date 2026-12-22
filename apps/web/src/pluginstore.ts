/**
 * Installierte Plugins: Entwicklungs-Plugins liegen nur in diesem Browser (localStorage, zum Ausprobieren eigener
 * Plugins), Plugins der Organisation auf dem Server (von Admins installiert).
 */
import { parseManifest, type PluginManifest } from "@moqli/model";
import { api, type OrgPlugin } from "./api.ts";
import type { PluginSource } from "./pluginhost.ts";

export interface InstalledPlugin {
  /** „local:<id>“ bzw. „org:<uuid>“ */
  key: string;
  origin: "local" | "org";
  manifest: PluginManifest;
  /** Server-ID (Organisation) */
  serverId?: string;
  updatedAt?: string | null;
  by?: string | null;
}

const LOCAL_KEY = "moqli.devPlugins";
const LOCAL_LIMIT = 2_000_000;

interface StoredLocal { manifest: PluginManifest; code: string; updatedAt: string }

function readLocal(): StoredLocal[] {
  try { const v = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "[]") as unknown; return Array.isArray(v) ? v as StoredLocal[] : []; } catch { return []; }
}
function writeLocal(list: StoredLocal[]) {
  try {
    if (list.length) localStorage.setItem(LOCAL_KEY, JSON.stringify(list)); else localStorage.removeItem(LOCAL_KEY);
  } catch { throw new Error("Der Browserspeicher ist voll – entferne ein anderes Entwicklungs-Plugin."); }
}

export function localPlugins(): InstalledPlugin[] {
  return readLocal().map((p) => ({ key: `local:${p.manifest.id}`, origin: "local", manifest: p.manifest, updatedAt: p.updatedAt }));
}

export function saveLocalPlugin(src: PluginSource) {
  if (src.code.length > LOCAL_LIMIT) throw new Error(`Plugin-Code zu groß (höchstens ${LOCAL_LIMIT / 1_000_000} MB)`);
  const list = readLocal().filter((p) => p.manifest.id !== src.manifest.id);
  list.push({ manifest: src.manifest, code: src.code, updatedAt: new Date().toISOString() });
  writeLocal(list);
}

export function removeLocalPlugin(id: string) { writeLocal(readLocal().filter((p) => p.manifest.id !== id)); }

export function fromOrg(p: OrgPlugin): InstalledPlugin {
  return { key: `org:${p.id}`, origin: "org", manifest: p.manifest, serverId: p.id, updatedAt: p.createdAt, by: p.createdBy };
}

/** Code eines installierten Plugins */
export async function pluginSource(p: InstalledPlugin, orgId: string | undefined): Promise<PluginSource> {
  if (p.origin === "local") {
    const s = readLocal().find((x) => x.manifest.id === p.manifest.id);
    if (!s) throw new Error("Das Entwicklungs-Plugin ist nicht mehr installiert");
    return { manifest: s.manifest, code: s.code };
  }
  if (!orgId || !p.serverId) throw new Error("Organisation unbekannt");
  return { manifest: p.manifest, code: await api.pluginCode(orgId, p.serverId) };
}

/**
 * Plugin aus Dateien: `manifest.json` plus JavaScript (der Name aus „main“ im Manifest, sonst die einzige .js-Datei).
 * Wirft mit einer verständlichen Meldung, wenn etwas fehlt.
 */
export async function readPluginFiles(files: File[]): Promise<PluginSource> {
  const mf = files.find((f) => f.name.toLowerCase() === "manifest.json") ?? files.find((f) => f.name.toLowerCase().endsWith(".json"));
  if (!mf) throw new Error("manifest.json fehlt – wähle Manifest und JavaScript-Datei zusammen aus.");
  let raw: unknown;
  try { raw = JSON.parse(await mf.text()); } catch (e) { throw new Error(`manifest.json ist kein gültiges JSON: ${(e as Error).message}`); }
  const { manifest, errors } = parseManifest(raw);
  if (!manifest) throw new Error(`Manifest ungültig: ${errors.join("; ")}`);
  const main = typeof (raw as { main?: unknown }).main === "string" ? (raw as { main: string }).main.split("/").pop()! : undefined;
  const scripts = files.filter((f) => /\.(m?js)$/i.test(f.name));
  const js = main ? scripts.find((f) => f.name === main) : scripts.length === 1 ? scripts[0] : undefined;
  if (!js) throw new Error(main ? `${main} (aus „main“) fehlt in der Auswahl.` : scripts.length ? "Mehrere JavaScript-Dateien – gib im Manifest „main“ an." : "Die JavaScript-Datei fehlt.");
  return { manifest, code: await js.text() };
}

/** Zuletzt gestartetes Plugin (für „Letztes Plugin erneut ausführen“) */
const LAST_KEY = "moqli.lastPlugin";
export function rememberLast(key: string, command: string | undefined) {
  try { localStorage.setItem(LAST_KEY, JSON.stringify({ key, command: command ?? null })); } catch { /* ohne Speicher */ }
}
export function lastPlugin(): { key: string; command?: string } | undefined {
  try { const v = JSON.parse(localStorage.getItem(LAST_KEY) ?? "null") as { key: string; command: string | null } | null; return v ? { key: v.key, ...(v.command ? { command: v.command } : {}) } : undefined; } catch { return undefined; }
}
