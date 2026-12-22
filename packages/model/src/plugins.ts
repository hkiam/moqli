/**
 * Plugins: Manifest, Rechte und die Sicht eines Plugins auf das Dokument.
 *
 * Ein Plugin ist ein Manifest plus JavaScript. Es läuft im Browser in einem abgeschotteten iframe (eigene, leere
 * Herkunft, keine Cookies, kein Zugriff auf Moqli) und spricht über eine Nachrichtenschnittstelle mit dem Editor
 * (`moqli.*`, alle Aufrufe asynchron). Ebenen sieht es als schlichte Objekte (`PluginNode`); geändert wird über
 * dieselben Befehle wie bei MCP und REST (`Op`), jeder Aufruf ist ein Undo-Schritt.
 */
import type { Color, MoqliDocument, Node, NodeId, Paint } from "./index.ts";

/** „#rrggbb“ bzw. „#rrggbbaa“ bei Transparenz */
export function colorHex(c: Color): string {
  const h = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}${c.a < 0.999 ? h(c.a) : ""}`;
}

export const PLUGIN_API_VERSION = 1;

/** Rechte über das Lesen hinaus */
export type PluginPermission = "write" | "export";
export const PLUGIN_PERMISSIONS: Record<PluginPermission, string> = {
  write: "Datei ändern",
  export: "Ebenen als Bild exportieren",
};

export interface PluginMenuItem { name: string; command: string }

export interface PluginManifest {
  /** eindeutiger Schlüssel, z. B. „de.firma.kontrast“ */
  id: string;
  name: string;
  version?: string;
  description?: string;
  /** API-Version, gegen die das Plugin geschrieben ist */
  api: number;
  permissions?: PluginPermission[];
  /** erlaubte Netzwerkziele (Herkünfte wie „https://api.example.com“); fehlt = kein Netzwerk */
  network?: string[];
  /** Unterbefehle im Menü; ohne Menü startet das Plugin direkt */
  menu?: PluginMenuItem[];
}

const ID = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const COMMAND = /^[A-Za-z0-9_.-]{1,64}$/;

/** Manifest prüfen (aus JSON); unbekannte Felder werden ignoriert */
export function parseManifest(raw: unknown): { manifest?: PluginManifest; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { errors: ["Das Manifest ist kein JSON-Objekt"] };
  const r = raw as Record<string, unknown>;
  const str = (k: string, max: number, required = false): string | undefined => {
    const v = r[k];
    if (v === undefined) { if (required) errors.push(`„${k}“ fehlt`); return undefined; }
    if (typeof v !== "string" || !v.trim() || v.length > max) { errors.push(`„${k}“ muss ein Text mit höchstens ${max} Zeichen sein`); return undefined; }
    return v.trim();
  };
  const id = str("id", 64, true);
  if (id && !ID.test(id)) errors.push("„id“ darf nur Kleinbuchstaben, Ziffern, Punkt, Binde- und Unterstrich enthalten (2–64 Zeichen)");
  const name = str("name", 60, true);
  const version = str("version", 20);
  const description = str("description", 300);
  const api = r["api"] ?? PLUGIN_API_VERSION;
  if (typeof api !== "number" || !Number.isInteger(api) || api < 1) errors.push("„api“ muss eine ganze Zahl ab 1 sein");
  else if (api > PLUGIN_API_VERSION) errors.push(`Das Plugin braucht API ${api}; dieser Server kann ${PLUGIN_API_VERSION}`);
  let permissions: PluginPermission[] | undefined;
  if (r["permissions"] !== undefined) {
    if (!Array.isArray(r["permissions"])) errors.push("„permissions“ muss eine Liste sein");
    else {
      permissions = [];
      for (const p of r["permissions"]) {
        if (typeof p === "string" && p in PLUGIN_PERMISSIONS) { if (!permissions.includes(p as PluginPermission)) permissions.push(p as PluginPermission); }
        else errors.push(`Unbekanntes Recht „${String(p)}“ (erlaubt: ${Object.keys(PLUGIN_PERMISSIONS).join(", ")})`);
      }
    }
  }
  let network: string[] | undefined;
  if (r["network"] !== undefined) {
    if (!Array.isArray(r["network"])) errors.push("„network“ muss eine Liste von Herkünften sein");
    else {
      network = [];
      for (const o of r["network"]) {
        const origin = typeof o === "string" ? normalizeOrigin(o) : undefined;
        if (origin) { if (!network.includes(origin)) network.push(origin); }
        else errors.push(`„${String(o)}“ ist keine Herkunft wie https://api.example.com`);
      }
    }
  }
  let menu: PluginMenuItem[] | undefined;
  if (r["menu"] !== undefined) {
    if (!Array.isArray(r["menu"])) errors.push("„menu“ muss eine Liste sein");
    else {
      menu = [];
      for (const m of r["menu"]) {
        const e = m as Record<string, unknown> | null;
        const n = typeof e?.["name"] === "string" ? e["name"].trim() : "", c = typeof e?.["command"] === "string" ? e["command"] : "";
        if (!n || n.length > 60 || !COMMAND.test(c)) errors.push("Menüeinträge brauchen „name“ (bis 60 Zeichen) und „command“ (Buchstaben, Ziffern, . _ -)");
        else if (menu.some((x) => x.command === c)) errors.push(`Befehl „${c}“ doppelt im Menü`);
        else menu.push({ name: n, command: c });
      }
      if (menu.length > 20) errors.push("Höchstens 20 Menüeinträge");
    }
  }
  if (errors.length || !id || !name) return { errors };
  const manifest: PluginManifest = { id, name, api: api as number };
  if (version) manifest.version = version;
  if (description) manifest.description = description;
  if (permissions?.length) manifest.permissions = permissions;
  if (network?.length) manifest.network = network;
  if (menu?.length) manifest.menu = menu;
  return { manifest, errors };
}

/** „https://api.example.com/pfad“ → „https://api.example.com“; nur https (http nur für localhost) */
export function normalizeOrigin(s: string): string | undefined {
  let u: URL;
  try { u = new URL(s.trim()); } catch { return undefined; }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return undefined;
  if (u.username || u.password) return undefined;
  return u.origin;
}

export const hasPermission = (m: PluginManifest, p: PluginPermission) => !!m.permissions?.includes(p);

/**
 * Content-Security-Policy im Plugin-Rahmen: Skripte nur eingebettet, Netzwerk nur zu den erlaubten Herkünften,
 * Bilder als data:/blob:, keine Formulare, keine eingebetteten Rahmen.
 */
export function pluginCsp(m: PluginManifest): string {
  const net = m.network?.length ? m.network.join(" ") : "'none'";
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval' blob:",
    "style-src 'unsafe-inline'",
    `img-src data: blob: ${m.network?.join(" ") ?? ""}`.trim(),
    "font-src data:",
    `connect-src ${net}`,
    "form-action 'none'",
    "frame-src 'none'",
    "worker-src blob:",
    "base-uri 'none'",
  ].join("; ");
}

// ---------- Sicht auf das Dokument ----------

export interface PluginPaint { type: Paint["type"]; visible: boolean; opacity: number; color?: string; imageHash?: string; variable?: string }

/** Ebene, wie ein Plugin sie sieht (Lage relativ zum Elternteil, Farben als Hex) */
export interface PluginNode {
  id: NodeId;
  type: Node["type"];
  name: string;
  parentId: NodeId | null;
  visible: boolean;
  locked: boolean;
  x: number; y: number; width: number; height: number;
  rotation: number;
  opacity: number;
  fills: PluginPaint[];
  strokes: PluginPaint[];
  /** IDs der Kinder in Zeichenreihenfolge */
  children: NodeId[];
  text?: string;
  /** Instanzen: Hauptkomponente */
  componentId?: NodeId;
  /** freie Daten des Plugins an der Ebene (nur die eigenen) */
  pluginData?: Record<string, string>;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

function paintView(p: Paint): PluginPaint {
  const base: PluginPaint = { type: p.type, visible: p.visible, opacity: r2(p.opacity ?? 1) };
  if (p.type === "solid") { base.color = colorHex(p.color); if (p.variable) base.variable = p.variable.variableId; }
  if (p.type === "image") base.imageHash = p.imageHash;
  return base;
}

export function pluginNode(n: Node, children: Map<NodeId, Node[]>, pluginId?: string): PluginNode {
  const t = n.transform;
  const out: PluginNode = {
    id: n.id, type: n.type, name: n.name, parentId: n.parentId ?? null,
    visible: n.visible !== false, locked: !!n.locked,
    x: r2(t[4]), y: r2(t[5]), width: r2(n.size.x), height: r2(n.size.y),
    rotation: r2(-(Math.atan2(t[1], t[0]) * 180) / Math.PI) || 0,
    opacity: r2(n.opacity ?? 1),
    fills: (n.fills ?? []).map(paintView),
    strokes: (n.stroke?.paints ?? []).map(paintView),
    children: (children.get(n.id) ?? []).map((c) => c.id),
  };
  if (n.text) out.text = n.text.characters;
  if (n.component) out.componentId = n.component.componentId;
  const data = pluginId ? n.pluginData?.[pluginId] : undefined;
  if (data && Object.keys(data).length) out.pluginData = { ...data };
  return out;
}

export interface PluginQuery {
  type?: Node["type"] | Node["type"][];
  /** Teil des Namens (ohne Groß-/Kleinschreibung) */
  name?: string;
  /** nur unterhalb dieser Ebene (Standard: aktuelle Seite) */
  within?: NodeId;
  /** Höchstzahl (Standard 1000, höchstens 10 000) */
  limit?: number;
}

/** Ebenen suchen (Tiefensuche in Zeichenreihenfolge) */
export function findPluginNodes(doc: MoqliDocument, children: Map<NodeId, Node[]>, root: NodeId, q: PluginQuery): Node[] {
  const types = q.type === undefined ? undefined : new Set(Array.isArray(q.type) ? q.type : [q.type]);
  const name = q.name?.toLowerCase();
  const limit = Math.min(10_000, Math.max(1, q.limit ?? 1000));
  const out: Node[] = [];
  const stack = [...(children.get(root) ?? [])].reverse();
  while (stack.length && out.length < limit) {
    const n = stack.pop()!;
    if ((!types || types.has(n.type)) && (!name || n.name.toLowerCase().includes(name))) out.push(n);
    const kids = children.get(n.id);
    if (kids) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
  }
  void doc;
  return out;
}

/** Größenbegrenzung für Plugin-Daten je Ebene und Plugin */
export const PLUGIN_DATA_LIMIT = 100_000;

/** Plugin-Daten einer Ebene setzen (`undefined` entfernt den Schlüssel); liefert das neue Feld `pluginData` */
export function withPluginData(n: Node, pluginId: string, key: string, value: string | undefined): Node["pluginData"] {
  const all = { ...(n.pluginData ?? {}) };
  const mine = { ...(all[pluginId] ?? {}) };
  if (value === undefined) delete mine[key]; else mine[key] = value;
  const size = Object.entries(mine).reduce((s, [k, v]) => s + k.length + String(v).length, 0);
  if (size > PLUGIN_DATA_LIMIT) throw new Error(`Plugin-Daten an „${n.name}“ zu groß (höchstens ${PLUGIN_DATA_LIMIT} Zeichen je Plugin)`);
  if (Object.keys(mine).length) all[pluginId] = mine; else delete all[pluginId];
  return Object.keys(all).length ? all : undefined;
}
