// @ts-check
/**
 * Kern der VS-Code-Erweiterung ohne Abhängigkeit von VS Code (testbar): MCP-Client (Streamable HTTP, zustandslos,
 * Zugriffstoken), Gruppierung der Dev-Einträge und Aufbereitung von Änderungen und Annotationen als Markdown.
 */
"use strict";

/** @typedef {"ready" | "in_progress" | "done"} DevStatus */
/** @typedef {"ready" | "changed" | "in_progress" | "done" | "all"} Filter */
/**
 * @typedef {{ fileId: string; nodeId: string; name: string; type: string; pageName: string | null; fileName: string; project?: string;
 *   status: DevStatus | null; statusVersion: number | null; currentVersion: number; changedSince: boolean;
 *   code: { path?: string; component?: string; repo?: string; url?: string; storybook?: string } | null; note: string | null;
 *   updatedAt: string; updatedBy: { name: string } | null }} DevItem
 */

const STATUS_LABEL = { ready: "Bereit für Entwicklung", in_progress: "In Arbeit", done: "Umgesetzt" };
const ASPECT_LABEL = { geometry: "Größe/Lage", style: "Stil", text: "Text", structure: "Struktur", component: "Komponente" };
const FILTERS = /** @type {[Filter, string][]} */ ([
  ["ready", "Bereit für Entwicklung"], ["changed", "Geändert seit Status"], ["in_progress", "In Arbeit"], ["done", "Umgesetzt"], ["all", "Alle"],
]);

class MoqliError extends Error {
  /** @param {string} message @param {number} [status] */
  constructor(message, status) { super(message); this.name = "MoqliError"; this.status = status; }
}

/**
 * Ruft Werkzeuge des Moqli-MCP-Servers auf (dieselben wie für KI-Agenten).
 * Antwort ist JSON oder ein Ereignisstrom (text/event-stream) – beides wird gelesen.
 */
class MoqliClient {
  /** @param {{ baseUrl: string; token: string; fetch?: typeof fetch }} o */
  constructor(o) {
    this.baseUrl = o.baseUrl.replace(/\/+$/, "");
    this.token = o.token;
    this.fetch = o.fetch ?? globalThis.fetch.bind(globalThis);
    this.seq = 0;
  }

  /**
   * @param {string} name
   * @param {Record<string, unknown>} args
   * @returns {Promise<{ text: string; json: any; images: { data: string; mimeType: string }[] }>}
   */
  async callTool(name, args) {
    const id = ++this.seq;
    const res = await this.fetch(`${this.baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${this.token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
    });
    const body = await res.text();
    if (!res.ok) {
      let msg = body;
      try { msg = JSON.parse(body).error ?? JSON.parse(body).message ?? body; } catch { /* Text */ }
      throw new MoqliError(res.status === 401 ? "Zugriffstoken fehlt oder ist ungültig (Moqli: Zugriffstoken setzen)" : `Moqli ${res.status}: ${String(msg).slice(0, 300)}`, res.status);
    }
    const msg = parseRpc(body, id);
    if (msg.error) throw new MoqliError(msg.error.message ?? "MCP-Fehler");
    const content = /** @type {{ type: string; text?: string; data?: string; mimeType?: string }[]} */ (msg.result?.content ?? []);
    const text = content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
    if (msg.result?.isError) throw new MoqliError(text || "Werkzeug meldet einen Fehler");
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    const images = content.filter((c) => c.type === "image").map((c) => ({ data: c.data ?? "", mimeType: c.mimeType ?? "image/png" }));
    return { text, json, images };
  }

  /** @param {Filter} [filter] @returns {Promise<DevItem[]>} */
  async devItems(filter = "all") {
    const status = filter === "all" ? undefined : filter;
    return (await this.callTool("list_dev_items", status ? { status } : {})).json ?? [];
  }
}

/** @param {string} body @param {number} id */
function parseRpc(body, id) {
  const t = body.trim();
  if (t.startsWith("{") || t.startsWith("[")) {
    const v = JSON.parse(t);
    return Array.isArray(v) ? v.find((m) => m.id === id) ?? v[0] : v;
  }
  // Ereignisstrom: Zeilen „data: {…}“, Ereignisse durch Leerzeilen getrennt
  for (const ev of t.split(/\r?\n\r?\n/)) {
    const data = ev.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
    if (!data) continue;
    const m = JSON.parse(data);
    if (m.id === id) return m;
  }
  throw new MoqliError("Unerwartete Antwort des MCP-Servers");
}

/** Reihenfolge innerhalb einer Datei: geändert zuerst, dann bereit, in Arbeit, umgesetzt */
const RANK = { changed: 0, ready: 1, in_progress: 2, done: 3, none: 4 };
/** @param {DevItem} i */
const rank = (i) => (i.status && i.changedSince ? RANK.changed : RANK[i.status ?? "none"]);

/** @param {DevItem} i @param {Filter} f */
function matches(i, f) {
  if (!i.status) return false;
  if (f === "all") return true;
  if (f === "changed") return i.changedSince;
  return i.status === f;
}

/**
 * Einträge nach Datei gruppieren (Dateien alphabetisch, Einträge nach Dringlichkeit).
 * @param {DevItem[]} items @param {Filter} filter
 */
function groupByFile(items, filter) {
  /** @type {Map<string, { fileId: string; fileName: string; project?: string; items: DevItem[] }>} */
  const m = new Map();
  for (const i of items) {
    if (!matches(i, filter)) continue;
    let g = m.get(i.fileId);
    if (!g) m.set(i.fileId, (g = { fileId: i.fileId, fileName: i.fileName, ...(i.project ? { project: i.project } : {}), items: [] }));
    g.items.push(i);
  }
  const out = [...m.values()].sort((a, b) => a.fileName.localeCompare(b.fileName, "de"));
  for (const g of out) g.items.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "de"));
  return out;
}

/** Zähler für die Statusleiste: bereit und geändert (beides heißt „hier ist etwas zu tun“) */
/** @param {DevItem[]} items */
function counts(items) {
  return {
    ready: items.filter((i) => i.status === "ready" && !i.changedSince).length,
    changed: items.filter((i) => i.status && i.changedSince).length,
  };
}

/** @param {DevItem} i */
function describe(i) {
  const parts = [i.status ? STATUS_LABEL[i.status] : ""];
  if (i.changedSince) parts.push(`geändert seit v${i.statusVersion}`);
  if (i.code?.component) parts.push(i.code.component);
  return parts.filter(Boolean).join(" · ");
}

/** @param {string} baseUrl @param {{ fileId: string; nodeId: string }} i */
function viewerUrl(baseUrl, i) {
  return `${baseUrl.replace(/\/+$/, "")}/file/${i.fileId}?node=${encodeURIComponent(i.nodeId)}&panel=dev`;
}

/**
 * Pfad einer Datei relativ zum Arbeitsbereich (mit „/“) – für Code-Links.
 * @param {string} root @param {string} file
 */
function relativePath(root, file) {
  const norm = (/** @type {string} */ p) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const r = norm(root), f = norm(file);
  return f.startsWith(`${r}/`) ? f.slice(r.length + 1) : f;
}

/** Komponentenname aus einem Dateipfad raten (Button.tsx → Button, button-group/index.tsx → ButtonGroup) */
/** @param {string} path */
function componentFromPath(path) {
  const parts = path.replace(/\\/g, "/").split("/");
  let base = (parts.at(-1) ?? "").replace(/\.(stories|test|spec)?\.?[jt]sx?$/, "").replace(/\.[jt]sx?$/, "");
  if (base === "index" && parts.length > 1) base = parts.at(-2) ?? base;
  return base.split(/[-_ .]+/).filter(Boolean).map((s) => s[0]?.toUpperCase() + s.slice(1)).join("");
}

/**
 * Markdown-Bericht zu einem Eintrag: Status, Code, Notiz, Änderungen seit dem Status und Annotationen.
 * @param {DevItem} i
 * @param {{ frames: any[]; components: any[]; indirect?: any[]; variables?: any[]; from: number; to: number } | undefined} changes
 * @param {{ kind: string; name: string | null; text?: string; properties?: Record<string, string>; measureTo?: { name: string | null }; values?: { axis: string; value: number }[]; missing?: boolean; by?: string }[]} annotations
 * @param {string} url
 * @param {{ title: string; story?: string; status: string; criteria: { text: string; done: boolean }[]; issues: { system: string; key: string; url: string; state?: string }[] }[]} [requirements]
 */
function report(i, changes, annotations, url, requirements = []) {
  const L = [`# ${i.name}`, "", `${i.fileName}${i.pageName ? ` · ${i.pageName}` : ""} · [im Viewer öffnen](${url})`, ""];
  if (i.status) L.push(`**Status:** ${STATUS_LABEL[i.status]} (seit Version ${i.statusVersion}, aktuell ${i.currentVersion})${i.updatedBy ? ` – ${i.updatedBy.name}` : ""}`, "");
  if (i.code && Object.values(i.code).some(Boolean)) {
    const c = i.code;
    L.push(`**Code:** ${[c.component && `\`${c.component}\``, c.path && `\`${c.path}\``, c.repo, c.url && `[Link](${c.url})`, c.storybook && `[Storybook](${c.storybook})`].filter(Boolean).join(" · ")}`, "");
  }
  if (i.note) L.push("**Notiz:**", "", ...i.note.split("\n").map((l) => `> ${l}`), "");
  if (changes) {
    L.push(`## Änderungen seit Version ${changes.from}`, "");
    const hit = [...changes.frames, ...changes.components].find((f) => f.id === i.nodeId);
    if (hit) {
      L.push(`- **${hit.name}**: ${(hit.aspects ?? []).map((/** @type {keyof typeof ASPECT_LABEL} */ a) => ASPECT_LABEL[a] ?? a).join(", ") || hit.status}`);
      if (hit.added || hit.removed || hit.changed) L.push(`  - Ebenen: ${hit.added ?? 0} neu, ${hit.removed ?? 0} entfernt, ${hit.changed ?? 0} geändert`);
    }
    const via = (changes.indirect ?? []).find((f) => f.id === i.nodeId);
    if (via) L.push(`- indirekt über Komponenten: ${via.viaComponents.join(", ")}`);
    const comps = changes.components.filter((c) => c.id !== i.nodeId && (c.usedInFrames ?? []).includes(i.nodeId));
    for (const c of comps) L.push(`- Komponente **${c.name}**: ${(c.aspects ?? []).map((/** @type {keyof typeof ASPECT_LABEL} */ a) => ASPECT_LABEL[a] ?? a).join(", ")}`);
    if ((changes.variables ?? []).length) L.push(`- Variablen: ${changes.variables?.map((v) => v.name).join(", ")}`);
    if (!hit && !via && !comps.length && !(changes.variables ?? []).length) L.push("Keine Änderungen an diesem Frame.");
    L.push("");
  }
  if (requirements.length) {
    const RS = /** @type {Record<string, string>} */ ({ open: "offen", in_progress: "in Arbeit", done: "erfüllt" });
    L.push("## Anforderungen", "");
    for (const r of requirements) {
      L.push(`### ${r.title} (${RS[r.status] ?? r.status})`, "");
      if (r.story) L.push(r.story, "");
      for (const c of r.criteria) L.push(`- [${c.done ? "x" : " "}] ${c.text}`);
      if (r.criteria.length) L.push("");
      if (r.issues.length) L.push(`Tickets: ${r.issues.map((t) => `[${t.key}](${t.url})${t.state ? ` (${t.state})` : ""}`).join(", ")}`, "");
    }
  }
  if (annotations.length) {
    L.push("## Annotationen", "");
    for (const a of annotations) {
      const who = a.by ? ` _(${a.by})_` : "";
      const gone = a.missing ? " ~~(Ebene fehlt)~~" : "";
      if (a.kind === "measure") {
        L.push(`- Maß **${a.name ?? "?"}** ↔ **${a.measureTo?.name ?? "?"}**: ${(a.values ?? []).map((v) => `${v.axis} ${v.value} px`).join(", ")}${gone}${who}`);
      } else {
        L.push(`- **${a.name ?? "?"}**: ${a.text ?? ""}${gone}${who}`);
        for (const [k, v] of Object.entries(a.properties ?? {})) L.push(`  - ${k}: \`${v}\``);
      }
    }
    L.push("");
  }
  return L.join("\n");
}

// ---- Inspect (Welle 14.2): Ebene wie im Dev Mode ----

/**
 * @typedef {{ file: { id: string; name: string }; node: { id: string; name: string; type: string; page: { id: string; name: string } | null };
 *   size: { width: number; height: number }; position: { x: number; y: number; pageX?: number; pageY?: number }; rotation?: number;
 *   parent?: { id: string; name: string; type: string }; text?: string; css: string;
 *   codeConnect?: { lang: string; label: string; component: string; connected: boolean; code: string }[];
 *   assets: { kind: "export" | "icon" | "image"; nodeId: string; name: string; width: number; height: number; formats: { format: string; scale?: number; width?: number; height?: number; suffix: string }[] }[];
 *   assetsTruncated?: number }} Inspection
 */

/**
 * Datei und Ebene aus einem Moqli-Link („Link zur Ebene“ bzw. Adresszeile: …/file/<id>?node=<knoten>) oder aus
 * „<fileId> <nodeId>“. Figma-Schreibweise „node-id=1-2“ wird zu „1:2“.
 * @param {string} text @returns {{ fileId: string; nodeId: string } | undefined}
 */
function parseMoqliLink(text) {
  const t = String(text ?? "").trim();
  if (!t) return undefined;
  const m = /\/file\/([^/?#\s]+)[^?#\s]*\?([^#\s]*)/.exec(t);
  if (m) {
    const q = new URLSearchParams(m[2]);
    let node = q.get("node") ?? q.get("node-id") ?? "";
    if (!q.get("node") && /^\d+-\d+$/.test(node)) node = node.replace("-", ":");
    return node ? { fileId: decodeURIComponent(m[1] ?? ""), nodeId: node } : undefined;
  }
  const parts = t.split(/\s+/);
  if (parts.length === 2 && /^[0-9a-f-]{8,}$/i.test(parts[0] ?? "")) return { fileId: parts[0] ?? "", nodeId: parts[1] ?? "" };
  return undefined;
}

const ASSET_KIND = { export: "Export", icon: "Icon", image: "Bild" };

/** Dateiname für ein Asset („Icons/Star“ → „Icons_Star.svg“, mit Suffix) @param {string} name @param {string} format @param {string} [suffix] */
function assetFileName(name, format, suffix = "") {
  const base = String(name).split("/").map((p) => p.replace(/[\\:*?"<>|]+/g, "_").trim()).filter(Boolean).join("_") || "asset";
  return `${base}${suffix}.${format}`;
}

/** @param {string} s */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
/** @param {number} n */
const px = (n) => `${String(n).replace(".", ",")} px`;

/**
 * Inhalt der Inspect-Ansicht (Webview): Vorschau, Maße, CSS, Code Connect je Sprache, Assets mit Download.
 * Die Knöpfe schicken Nachrichten an die Erweiterung (copy, download, downloadAll, open).
 * @param {Inspection} d
 * @param {{ image?: string; nonce: string; cspSource: string; viewerUrl: string }} o
 */
function inspectHtml(d, o) {
  const rows = [["Breite", px(d.size.width)], ["Höhe", px(d.size.height)], ["X", px(d.position.x)], ["Y", px(d.position.y)]];
  if (d.position.pageX !== undefined) rows.push(["X auf der Seite", px(d.position.pageX)], ["Y auf der Seite", px(d.position.pageY ?? 0)]);
  if (d.rotation !== undefined) rows.push(["Drehung", `${String(d.rotation).replace(".", ",")}°`]);
  if (d.parent) rows.push(["Eltern", `${d.parent.name} (${d.parent.type})`]);
  const code = d.codeConnect ?? [];
  const copyBtn = (/** @type {string} */ id) => `<button class="copy" data-copy="${id}" title="Kopieren">Kopieren</button>`;
  return `<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${o.cspSource} data:; style-src 'unsafe-inline'; script-src 'nonce-${o.nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(d.node.name)}</title>
<style>
body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); padding: 8px 16px 24px; }
h1 { font-size: 1.3em; margin: 4px 0; } h2 { font-size: 1.05em; margin: 20px 0 6px; display: flex; align-items: center; gap: 8px; }
.muted { color: var(--vscode-descriptionForeground); }
.preview { margin: 10px 0; padding: 8px; border: 1px solid var(--vscode-panel-border); border-radius: 6px; text-align: center;
  background: repeating-conic-gradient(rgba(128,128,128,.15) 0 25%, transparent 0 50%) 0 0 / 16px 16px; }
.preview img { max-width: 100%; max-height: 320px; }
table { border-collapse: collapse; } td { padding: 2px 12px 2px 0; } td:first-child { color: var(--vscode-descriptionForeground); }
pre { background: var(--vscode-textCodeBlock-background); padding: 8px 10px; border-radius: 4px; overflow: auto; margin: 0; }
button { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border: none; padding: 3px 10px; border-radius: 2px; cursor: pointer; font: inherit; }
button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
button:hover { opacity: .9; } .copy { margin-left: auto; }
select { background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border); padding: 2px 4px; }
.badge { font-size: .85em; padding: 0 6px; border-radius: 8px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
ul.assets { list-style: none; padding: 0; margin: 0; } ul.assets li { display: flex; align-items: center; gap: 8px; padding: 3px 0; border-bottom: 1px solid var(--vscode-panel-border); }
ul.assets .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code[hidden] { display: none; }
</style></head><body>
<h1>${esc(d.node.name)}</h1>
<div class="muted">${esc(d.node.type)} · ${esc(d.file.name)}${d.node.page ? ` · ${esc(d.node.page.name)}` : ""} · <a href="${esc(o.viewerUrl)}" data-open>im Viewer öffnen</a></div>
${o.image ? `<div class="preview"><img src="${o.image}" alt="Vorschau von ${esc(d.node.name)}"></div>` : ""}
<h2>Maße</h2>
<table>${rows.map(([k, v]) => `<tr><td>${esc(k ?? "")}</td><td>${esc(v ?? "")}</td></tr>`).join("")}</table>
${d.text ? `<h2>Text ${copyBtn("text")}</h2><pre id="text">${esc(d.text)}</pre>` : ""}
<h2>Stile (CSS) ${copyBtn("css")}</h2>
<pre id="css">${esc(d.css || "/* keine Stile */")}</pre>
${code.length ? `<h2>Code <select id="lang" aria-label="Sprache">${code.map((c, i) => `<option value="${i}">${esc(c.label)}${c.connected ? "" : " (Vorschlag)"}</option>`).join("")}</select>
<button class="copy" id="copyCode" title="Kopieren">Kopieren</button></h2>
${code.map((c, i) => `<pre class="code" id="code-${i}"${i ? " hidden" : ""}>${esc(c.code)}</pre>`).join("")}` : ""}
<h2>Assets <span class="badge">${d.assets.length}</span>${d.assets.length > 1 ? `<button class="primary copy" id="all">Alle herunterladen</button>` : ""}</h2>
${d.assets.length ? `<ul class="assets">${d.assets.map((a, i) => `<li><span class="badge">${ASSET_KIND[a.kind] ?? a.kind}</span><span class="name" title="${esc(a.name)}">${esc(a.name)}</span>
<span class="muted">${a.formats.map((f) => `${f.scale && f.format !== "svg" ? `${String(f.scale).replace(".", ",")}x ` : ""}${f.format.toUpperCase()}`).join(", ")}</span>
<button data-asset="${i}">Herunterladen</button></li>`).join("")}</ul>${d.assetsTruncated ? `<p class="muted">Gezeigt sind ${d.assets.length} von ${d.assetsTruncated}.</p>` : ""}` : `<p class="muted">Keine Assets – Ebenen mit Export-Einstellung, Slices, Icons und Bilder erscheinen hier.</p>`}
<script nonce="${o.nonce}">
const vscode = acquireVsCodeApi();
const text = (id) => document.getElementById(id)?.textContent ?? "";
for (const b of document.querySelectorAll("[data-copy]")) b.addEventListener("click", () => vscode.postMessage({ type: "copy", text: text(b.dataset.copy) }));
const lang = document.getElementById("lang");
const shown = () => (lang ? Number(lang.value) : 0);
lang?.addEventListener("change", () => { document.querySelectorAll(".code").forEach((p, i) => { p.hidden = i !== shown(); }); });
document.getElementById("copyCode")?.addEventListener("click", () => vscode.postMessage({ type: "copy", text: text("code-" + shown()) }));
for (const b of document.querySelectorAll("[data-asset]")) b.addEventListener("click", () => vscode.postMessage({ type: "download", index: Number(b.dataset.asset) }));
document.getElementById("all")?.addEventListener("click", () => vscode.postMessage({ type: "downloadAll" }));
document.querySelector("[data-open]")?.addEventListener("click", (e) => { e.preventDefault(); vscode.postMessage({ type: "open" }); });
</script></body></html>`;
}

/**
 * Dateien eines Assets: je Format eine (SVG als Text, PNG mit Maßstab; Breite/Höhe → Maßstab aus der Größe).
 * @param {Inspection["assets"][number]} a
 * @returns {{ name: string; format: "svg" | "png"; scale: number }[]}
 */
function assetDownloads(a) {
  return a.formats.map((f) => {
    const format = f.format === "svg" ? "svg" : "png";
    const scale = f.scale ?? (f.width ? f.width / Math.max(a.width, 1) : f.height ? f.height / Math.max(a.height, 1) : 1);
    // JPG, WebP und PDF lädt die Erweiterung als PNG (der Server rendert PNG)
    return { name: assetFileName(a.name, format, f.suffix), format, scale: Math.min(4, Math.max(0.1, scale)) };
  });
}

module.exports = { MoqliClient, MoqliError, parseRpc, groupByFile, counts, describe, viewerUrl, relativePath, componentFromPath, report, matches, STATUS_LABEL, FILTERS, parseMoqliLink, assetFileName, assetDownloads, inspectHtml };
