/**
 * Plugins im Editor: Rahmen bauen, Nachrichten beantworten, Ereignisse senden.
 *
 * Das Plugin läuft in einem iframe mit `sandbox="allow-scripts"` (eigene, leere Herkunft: keine Cookies, kein Zugriff
 * auf Moqli, keine Fenster, keine Formulare) und einer CSP, die Netzwerk nur zu den im Manifest genannten Herkünften
 * zulässt. Die Verbindung zum Editor ist ein MessagePort, der beim Start übergeben wird – andere Fenster können
 * darüber nichts schicken. Lädt sich der Rahmen neu (Navigation), wird das Plugin beendet.
 */
import {
  colorHex, findPluginNodes, hasPermission, pluginCsp, pluginNode, withPluginData, PLUGIN_API_VERSION,
  type MoqliDocument, type Node, type NodeId, type Op, type PluginManifest, type PluginQuery,
} from "@moqli/model";

export interface PluginSource { manifest: PluginManifest; code: string }

/** Was der Editor einem Plugin bereitstellt */
export interface PluginBridge {
  doc(): MoqliDocument;
  children(): Map<NodeId, Node[]>;
  pageId(): NodeId | undefined;
  selection(): string[];
  /** darf gerade geändert werden (Bearbeiten an, Recht vorhanden) */
  editable(): boolean;
  /** Befehle als ein Undo-Schritt anwenden; liefert `$ref` → neue ID */
  apply(ops: Op[]): Promise<Record<string, NodeId>>;
  /** Felder direkt schreiben (Plugin-Daten) */
  writeNodes(changes: Record<NodeId, Partial<Node>>): void;
  select(ids: NodeId[]): void;
  focus(ids: NodeId[]): void;
  setPage(id: NodeId): void;
  notify(message: string, error?: boolean): void;
  exportNode(id: NodeId, format: "png" | "jpg" | "svg" | "pdf", scale: number): Promise<Uint8Array>;
}

export interface PluginUiState { visible: boolean; title: string; width: number; height: number }

/** Speicher je Plugin und Gerät (localStorage), höchstens 1 MB je Plugin */
export const STORAGE_LIMIT = 1_000_000;
const storageKey = (id: string) => `moqli.plugin.${id}`;
function readStorage(id: string): Record<string, unknown> {
  try { return JSON.parse(localStorage.getItem(storageKey(id)) ?? "{}") as Record<string, unknown>; } catch { return {}; }
}
function writeStorage(id: string, data: Record<string, unknown>) {
  const json = JSON.stringify(data);
  if (json.length > STORAGE_LIMIT) throw new Error(`Speicher des Plugins voll (höchstens ${STORAGE_LIMIT / 1_000_000} MB)`);
  try { if (Object.keys(data).length) localStorage.setItem(storageKey(id), json); else localStorage.removeItem(storageKey(id)); } catch { throw new Error("Speicher nicht verfügbar"); }
}

const MAX_SIDE = 4000;

/** Fehler mit Meldung für das Plugin */
class PluginError extends Error {}

export interface PluginCallContext {
  manifest: PluginManifest;
  bridge: PluginBridge;
  ui: (patch: Partial<PluginUiState>) => void;
  close: (message?: string) => void;
}

const asIds = (v: unknown, what = "ids"): string[] => {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new PluginError(`${what} muss eine Liste von IDs sein`);
  return v as string[];
};
const asId = (v: unknown): string => { if (typeof v !== "string" || !v) throw new PluginError("id fehlt"); return v; };

/** Einen Aufruf des Plugins beantworten (ohne Rahmen testbar) */
export async function handlePluginCall(c: PluginCallContext, method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const { bridge, manifest } = c;
  const id = manifest.id;
  const view = (n: Node) => pluginNode(n, bridge.children(), id);
  const node = (nid: string) => bridge.doc().nodes[nid];
  const needWrite = () => {
    if (!hasPermission(manifest, "write")) throw new PluginError("Das Plugin hat kein Recht „write“ im Manifest");
    if (!bridge.editable()) throw new PluginError("Die Datei ist nicht im Bearbeitungsmodus");
  };
  switch (method) {
    case "selection.get":
      return bridge.selection().map(node).filter((n): n is Node => !!n).map(view);
    case "selection.set": {
      const ids = asIds(params["ids"]).filter((x) => node(x));
      bridge.select(ids);
      return ids;
    }
    case "nodes.get":
      return asIds(params["ids"]).map((x) => { const n = node(x); return n ? view(n) : null; });
    case "nodes.find": {
      const q = (params["query"] ?? {}) as PluginQuery;
      const root = q.within ?? bridge.pageId() ?? bridge.doc().rootId;
      if (!node(root)) throw new PluginError(`Ebene ${root} gibt es nicht`);
      return findPluginNodes(bridge.doc(), bridge.children(), root, q).map(view);
    }
    case "page.current": { const p = bridge.pageId(); const n = p ? node(p) : undefined; return n ? view(n) : null; }
    case "page.set": {
      const p = asId(params["id"]);
      if (node(p)?.type !== "page") throw new PluginError(`${p} ist keine Seite`);
      bridge.setPage(p);
      return null;
    }
    case "pages.list": {
      const doc = bridge.doc();
      return (bridge.children().get(doc.rootId) ?? []).filter((n) => n.type === "page").map(view);
    }
    case "variables.list": {
      const doc = bridge.doc();
      return Object.values(doc.variables).map((v) => {
        const col = doc.variableCollections[v.collectionId];
        const values: Record<string, unknown> = {};
        for (const m of col?.modes ?? []) {
          const raw = v.valuesByMode[m.id];
          values[m.name] = raw && typeof raw === "object" && "r" in raw ? colorHex(raw as never) : raw && typeof raw === "object" && "alias" in raw ? { alias: (raw as { alias: string }).alias } : raw;
        }
        return { id: v.id, name: v.name, type: v.type, collection: col?.name ?? "", values };
      });
    }
    case "apply": {
      needWrite();
      const ops = params["ops"];
      if (!Array.isArray(ops) || !ops.length) throw new PluginError("ops muss eine nicht leere Liste von Befehlen sein");
      if (ops.length > 5000) throw new PluginError("Höchstens 5000 Befehle je Aufruf");
      return { refs: await bridge.apply(ops as Op[]) };
    }
    case "pluginData.get": {
      const n = node(asId(params["id"]));
      if (!n) throw new PluginError("Ebene nicht gefunden");
      const key = params["key"];
      const mine = n.pluginData?.[id] ?? {};
      return typeof key === "string" ? (mine[key] ?? null) : { ...mine };
    }
    case "pluginData.set": {
      needWrite();
      const nid = asId(params["id"]);
      const n = node(nid);
      if (!n) throw new PluginError("Ebene nicht gefunden");
      const key = params["key"], value = params["value"];
      if (typeof key !== "string" || !key || key.length > 100) throw new PluginError("key muss ein Text bis 100 Zeichen sein");
      if (value !== null && typeof value !== "string") throw new PluginError("value muss ein Text sein (null entfernt)");
      let pd;
      try { pd = withPluginData(n, id, key, value ?? undefined); } catch (e) { throw new PluginError((e as Error).message); }
      bridge.writeNodes({ [nid]: { pluginData: pd } });
      return null;
    }
    case "viewport.focus": bridge.focus(asIds(params["ids"]).filter((x) => node(x))); return null;
    case "notify": {
      const msg = String(params["message"] ?? "").slice(0, 300);
      if (msg) bridge.notify(`${manifest.name}: ${msg}`, params["error"] === true);
      return null;
    }
    case "export": {
      if (!hasPermission(manifest, "export")) throw new PluginError("Das Plugin hat kein Recht „export“ im Manifest");
      const n = node(asId(params["id"]));
      if (!n) throw new PluginError("Ebene nicht gefunden");
      const format = (params["format"] ?? "png") as string;
      if (!["png", "jpg", "svg", "pdf"].includes(format)) throw new PluginError("format: png, jpg, svg oder pdf");
      const want = typeof params["scale"] === "number" ? params["scale"] : 1;
      const scale = Math.max(0.01, Math.min(want, MAX_SIDE / Math.max(n.size.x, n.size.y, 1)));
      return bridge.exportNode(n.id, format as "png", scale);
    }
    case "storage.get": { const k = String(params["key"] ?? ""); return readStorage(id)[k] ?? null; }
    case "storage.keys": return Object.keys(readStorage(id));
    case "storage.set": {
      const k = String(params["key"] ?? "");
      if (!k) throw new PluginError("key fehlt");
      const all = readStorage(id);
      if (params["value"] === undefined || params["value"] === null) delete all[k]; else all[k] = params["value"];
      try { writeStorage(id, all); } catch (e) { throw new PluginError((e as Error).message); }
      return null;
    }
    case "ui.show": case "ui.resize": {
      const w = Number(params["width"]), h = Number(params["height"]);
      c.ui({
        ...(method === "ui.show" ? { visible: true } : {}),
        ...(typeof params["title"] === "string" ? { title: params["title"].slice(0, 80) } : {}),
        ...(Number.isFinite(w) ? { width: Math.round(Math.min(1200, Math.max(120, w))) } : {}),
        ...(Number.isFinite(h) ? { height: Math.round(Math.min(900, Math.max(60, h))) } : {}),
      });
      return null;
    }
    case "ui.hide": c.ui({ visible: false }); return null;
    case "close": c.close(typeof params["message"] === "string" ? params["message"] : undefined); return null;
    default: throw new PluginError(`Unbekannte Funktion ${method}`);
  }
}

/** Skript im Rahmen: stellt `moqli` bereit und verbindet sich über den übergebenen Port */
export function bootstrapScript(manifest: PluginManifest, command: string | undefined): string {
  const info = JSON.stringify({ id: manifest.id, name: manifest.name, version: manifest.version ?? null, apiVersion: PLUGIN_API_VERSION, command: command ?? null });
  return `(() => {
  const info = ${info};
  let port, seq = 0;
  const pending = new Map(), queue = [], listeners = Object.create(null);
  const send = (m, t) => { if (port) port.postMessage(m, t || []); else queue.push([m, t]); };
  const call = (method, params) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); send({ id, method, params: params || {} }); });
  const fail = (e) => send({ type: "error", message: String((e && e.stack) || e) });
  addEventListener("message", function init(e) {
    if (port || !e.data || e.data.type !== "moqli-plugin:init" || !e.ports[0]) return;
    removeEventListener("message", init);
    port = e.ports[0];
    port.onmessage = (ev) => {
      const d = ev.data;
      if (d.id) { const p = pending.get(d.id); if (!p) return; pending.delete(d.id); if (d.error) p.reject(new Error(d.error)); else p.resolve(d.result); }
      else if (d.event) for (const fn of (listeners[d.event] || []).slice()) { try { fn(d.data); } catch (err) { fail(err); } }
    };
    for (const [m, t] of queue.splice(0)) port.postMessage(m, t || []);
  });
  addEventListener("error", (e) => fail(e.error || e.message));
  addEventListener("unhandledrejection", (e) => fail(e.reason));
  const moqli = Object.freeze({
    ...info,
    getSelection: () => call("selection.get"),
    setSelection: (ids) => call("selection.set", { ids }),
    getNode: (id) => call("nodes.get", { ids: [id] }).then((r) => r[0]),
    getNodes: (ids) => call("nodes.get", { ids }),
    findAll: (query) => call("nodes.find", { query: query || {} }),
    currentPage: () => call("page.current"),
    setCurrentPage: (id) => call("page.set", { id }),
    getPages: () => call("pages.list"),
    getVariables: () => call("variables.list"),
    apply: (ops) => call("apply", { ops }),
    getPluginData: (id, key) => call("pluginData.get", { id, key }),
    setPluginData: (id, key, value) => call("pluginData.set", { id, key, value: value === undefined ? null : value }),
    focus: (ids) => call("viewport.focus", { ids }),
    notify: (message, opts) => call("notify", { message, error: !!(opts && opts.error) }),
    exportNode: (id, opts) => call("export", { id, format: (opts && opts.format) || "png", scale: (opts && opts.scale) || 1 }),
    storage: Object.freeze({
      get: (key) => call("storage.get", { key }),
      set: (key, value) => call("storage.set", { key, value }),
      delete: (key) => call("storage.set", { key, value: null }),
      keys: () => call("storage.keys"),
    }),
    ui: Object.freeze({
      show: (opts) => call("ui.show", opts || {}),
      resize: (width, height) => call("ui.resize", { width, height }),
      hide: () => call("ui.hide"),
    }),
    on: (event, fn) => { (listeners[event] = listeners[event] || []).push(fn); },
    off: (event, fn) => { listeners[event] = (listeners[event] || []).filter((f) => f !== fn); },
    close: (message) => call("close", { message }),
  });
  Object.defineProperty(globalThis, "moqli", { value: moqli, writable: false, configurable: false });
  globalThis.__moqliFail = fail;
})();`;
}

const scriptSafe = (s: string) => s.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");

/** HTML für den Rahmen: CSP, Grundstil, Schnittstelle, Plugin-Code (in einer async-Funktion: `await` oben erlaubt) */
export function pluginDocument(p: PluginSource, command?: string): string {
  const csp = pluginCsp(p.manifest).replace(/"/g, "&quot;");
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">`
    + `<style>html,body{margin:0;font:13px/1.4 Inter,system-ui,sans-serif;color:CanvasText;background:Canvas;color-scheme:light dark}</style></head><body>`
    + `<script>${scriptSafe(bootstrapScript(p.manifest, command))}</script>`
    + `<script>(async () => {\n${scriptSafe(p.code)}\n})().catch((e) => __moqliFail(e));</script></body></html>`;
}

export type PluginEvent = "selectionchange" | "documentchange" | "pagechange";

/** Ein laufendes Plugin (genau ein Rahmen) */
export class PluginRun {
  readonly html: string;
  private port?: MessagePort;
  private loads = 0;
  private closed = false;
  ui: PluginUiState;

  constructor(readonly source: PluginSource, readonly command: string | undefined, private bridge: PluginBridge,
    private events: { onUi(ui: PluginUiState): void; onClose(message?: string, error?: string): void }) {
    this.html = pluginDocument(source, command);
    this.ui = { visible: false, title: source.manifest.name, width: 320, height: 400 };
  }

  get manifest() { return this.source.manifest; }

  /** Rahmen geladen: beim ersten Mal verbinden, danach (Navigation) beenden */
  attach(frame: HTMLIFrameElement) {
    if (this.closed) return;
    if (++this.loads > 1) { this.stop(undefined, "Das Plugin hat seinen Rahmen neu geladen und wurde beendet."); return; }
    const ch = new MessageChannel();
    this.port = ch.port1;
    this.port.onmessage = (e) => { void this.onMessage(e.data as { id?: number; method?: string; params?: Record<string, unknown>; type?: string; message?: string }); };
    frame.contentWindow?.postMessage({ type: "moqli-plugin:init" }, "*", [ch.port2]);
  }

  private async onMessage(d: { id?: number; method?: string; params?: Record<string, unknown>; type?: string; message?: string }) {
    if (this.closed) return;
    if (d.type === "error") { this.stop(undefined, d.message ?? "Fehler im Plugin"); return; }
    if (typeof d.id !== "number" || typeof d.method !== "string") return;
    const ctx: PluginCallContext = {
      manifest: this.manifest, bridge: this.bridge,
      ui: (patch) => { this.ui = { ...this.ui, ...patch }; this.events.onUi(this.ui); },
      close: (message) => { queueMicrotask(() => this.stop(message)); },
    };
    try {
      const result = await handlePluginCall(ctx, d.method, d.params);
      const transfer = result instanceof Uint8Array ? [result.buffer as ArrayBuffer] : [];
      this.port?.postMessage({ id: d.id, result }, transfer);
    } catch (e) {
      this.port?.postMessage({ id: d.id, error: e instanceof PluginError ? e.message : `Interner Fehler: ${(e as Error).message}` });
    }
  }

  emit(event: PluginEvent, data?: unknown) { if (!this.closed) this.port?.postMessage({ event, data }); }

  stop(message?: string, error?: string) {
    if (this.closed) return;
    this.closed = true;
    this.port?.close();
    this.events.onClose(message, error);
  }

  get running() { return !this.closed; }
}

