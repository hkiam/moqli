/**
 * Doku-Seite einer Bibliothek: Komponenten (Bild, Beschreibung, Varianten, Eigenschaften, Code-Nutzung) und
 * Design-Tokens (Variablen je Mode, Stile) als eigenständige HTML-Seite – zum Ansehen im Browser oder als
 * statisches Paket. Dazu Storybook-Stories (CSF 3) je verbundener Komponente aus Varianten und Prop-Zuordnung.
 */
import {
  componentPropDefs, formatExpr, isExprValue, modeValue, parseVariantName, resolveAny, valueText, variantInfo,
  type Color, type MoqliDocument, type Node, type NodeId, type Variable,
} from "@moqli/model";
import { colorToCss, variableCssName } from "./index.ts";
import { connectableComponents, type PropMap } from "./code-connect.ts";

export interface DocsCodeLink { component?: string | undefined; path?: string | undefined; repo?: string | undefined; url?: string | undefined; storybook?: string | undefined; props?: PropMap | undefined }

export interface DocsOptions {
  title: string;
  /** Bild-URL einer Komponente (oder undefined ohne Bild) */
  image?: (nodeId: NodeId) => string | undefined;
  codeLinks?: Record<NodeId, DocsCodeLink>;
  /** Fußzeile, z. B. Version und Datum */
  footer?: string;
}

export interface DocComponent {
  node: Node;
  page: string;
  description?: string;
  variants: { name: string; values: string[] }[];
  variantCount: number;
  props: { id: string; name: string; type: string; default: string; description?: string }[];
  link?: DocsCodeLink;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const hidden = (name: string) => name.startsWith("_") || name.startsWith(".");
export const docsAnchor = (id: string) => `c-${id.replace(/[^a-zA-Z0-9]/g, "-")}`;

function pageOf(doc: MoqliDocument, id: NodeId): Node | undefined {
  let n = doc.nodes[id];
  for (let i = 0; n && i < 1000; i++) { if (n.type === "page") return n; n = n.parentId ? doc.nodes[n.parentId] : undefined; }
  return undefined;
}

/** Komponenten für die Doku: ohne versteckte („_“, „.“), ohne Bibliothekskopien und interne Seiten; in Seitenreihenfolge */
export function docComponents(doc: MoqliDocument, codeLinks: Record<NodeId, DocsCodeLink> = {}): DocComponent[] {
  const pages = Object.values(doc.nodes).filter((n) => n.type === "page" && !n.internal).sort((a, b) => (a.position < b.position ? -1 : 1));
  const order = new Map(pages.map((p, i) => [p.id, i]));
  return connectableComponents(doc).flatMap((n) => {
    const page = pageOf(doc, n.id);
    if (!page || page.internal || hidden(n.name)) return [];
    const info = n.type === "component-set" ? variantInfo(doc, n.id) : undefined;
    const defs = n.type === "component-set" ? (n.componentProps ?? []) : componentPropDefs(doc, n.id);
    const desc = n.docs?.description ?? n.ext?.figma?.["description"];
    const link = codeLinks[n.id];
    return [{
      node: n, page: page.name,
      ...(typeof desc === "string" && desc.trim() ? { description: desc.trim() } : {}),
      variants: info?.props ?? [], variantCount: info?.variants.length ?? 0,
      props: defs.map((d) => ({
        id: d.id, name: d.name, type: d.type,
        default: d.type === "instance-swap" ? (doc.nodes[String(d.default)]?.name ?? "") : d.type === "slot" ? "" : String(d.default),
        ...(d.description ? { description: d.description } : {}),
      })),
      ...(link?.component ? { link } : {}),
    }];
  }).sort((a, b) => (order.get(pageOf(doc, a.node.id)!.id)! - order.get(pageOf(doc, b.node.id)!.id)!) || a.node.name.localeCompare(b.node.name, "de"));
}

const jsxValue = (v: string | boolean) => (typeof v === "boolean" ? `{${v}}` : /["{}<>\n]/.test(v) ? `{${JSON.stringify(v)}}` : `"${v}"`);

/** Beispiel-Aufruf mit den Werten der ersten Variante bzw. den Standardwerten (Code-Standards entfallen) */
export function usageExample(c: DocComponent, doc: MoqliDocument): string | undefined {
  const l = c.link;
  if (!l?.component) return undefined;
  const map = l.props ?? {};
  const first = c.node.type === "component-set" ? Object.values(doc.nodes).filter((n) => n.parentId === c.node.id && n.type === "component").sort((a, b) => (a.position < b.position ? -1 : 1))[0] : undefined;
  const variant = first ? parseVariantName(first.name) : {};
  const attrs: string[] = [];
  let children: string | undefined;
  for (const [key, m] of Object.entries(map)) {
    if (key.startsWith("variant:")) {
      const v = variant[key.slice(8)];
      const cv = v !== undefined ? m.values?.[v] : undefined;
      if (cv === undefined) continue;
      if (m.boolean) { const on = cv === "true"; if (on !== (m.default ?? false)) attrs.push(on ? m.prop : `${m.prop}={false}`); }
      else if (cv !== m.default) attrs.push(`${m.prop}=${jsxValue(cv)}`);
      continue;
    }
    const def = c.props.find((p) => p.id === key);
    if (!def) continue;
    if (m.kind === "boolean") { const on = def.default === "true"; if (on !== (m.default ?? false)) attrs.push(on ? m.prop : `${m.prop}={false}`); }
    else if (m.kind === "text") { if (m.prop === "children") children = def.default; else if (def.default !== m.default) attrs.push(`${m.prop}=${jsxValue(def.default)}`); }
    else if (m.kind === "slot" || m.kind === "instance") { if (m.prop === "children") children = "…"; }
  }
  const open = `<${l.component}${attrs.length ? " " + attrs.join(" ") : ""}`;
  const path = l.path ? l.path.replace(/\.(tsx|jsx|ts|js)$/, "") : undefined;
  const imp = path ? `import { ${l.component} } from "${path.startsWith(".") || path.startsWith("@") ? path : "./" + path}";\n\n` : "";
  return imp + (children !== undefined ? `${open}>${children}</${l.component}>` : `${open} />`);
}

// ---------- Storybook ----------

const pascal = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/ß/g, "ss").split(/[^a-zA-Z0-9]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join("");

/**
 * Storybook-Stories (CSF 3) für eine verbundene Komponente: eine Story je Variante (höchstens 60), Werte über die
 * Prop-Zuordnung. Ablage neben der Komponente (`<pfad>/<Name>.stories.tsx`).
 */
export function generateStories(doc: MoqliDocument, c: DocComponent, title = "Komponenten"): { path: string; text: string } | undefined {
  const l = c.link;
  if (!l?.component) return undefined;
  const map = l.props ?? {};
  const args: Record<string, unknown> = {};
  for (const p of c.props) {
    const m = map[p.id];
    if (!m) continue;
    if (m.kind === "boolean") args[m.prop] = p.default === "true";
    else if (m.kind === "text") args[m.prop] = p.default;
  }
  const stories: { name: string; args: Record<string, unknown> }[] = [];
  const used = new Set<string>();
  const variants = c.node.type === "component-set" ? Object.values(doc.nodes).filter((n) => n.parentId === c.node.id && n.type === "component").sort((a, b) => (a.position < b.position ? -1 : 1)) : [];
  for (const v of variants.slice(0, 60)) {
    const props = parseVariantName(v.name);
    const a: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(props)) {
      const m = map[`variant:${k}`];
      const cv = m?.values?.[val];
      if (!m || cv === undefined) continue;
      a[m.prop] = m.boolean ? cv === "true" : cv;
    }
    let name = pascal(Object.values(props).join(" ")) || "Variante";
    if (/^\d/.test(name)) name = `V${name}`;
    for (let i = 2; used.has(name); i++) name = `${name.replace(/\d+$/, "")}${i}`;
    used.add(name);
    stories.push({ name, args: a });
  }
  if (!stories.length) stories.push({ name: "Standard", args: {} });
  const file = (l.path ?? `${l.component}.tsx`).replace(/\\/g, "/");
  const dir = file.includes("/") ? file.slice(0, file.lastIndexOf("/") + 1) : "";
  const base = file.slice(dir.length).replace(/\.(tsx|jsx|ts|js)$/, "");
  const fmt = (o: Record<string, unknown>) => `{ ${Object.entries(o).map(([k, v]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ")} }`;
  const text = `// Erzeugt von Moqli aus „${c.node.name.replace(/\n/g, " ")}“ – Varianten und Eigenschaften wie im Design
import type { Meta, StoryObj } from "@storybook/react";
import { ${l.component} } from "./${base}";

const meta = {
  title: ${JSON.stringify(`${title}/${c.node.name.split("/").map((s) => s.trim()).filter(Boolean).join("/")}`)},
  component: ${l.component},${Object.keys(args).length ? `\n  args: ${fmt(args)},` : ""}${c.description ? `\n  parameters: { docs: { description: { component: ${JSON.stringify(c.description)} } } },` : ""}
} satisfies Meta<typeof ${l.component}>;
export default meta;
type Story = StoryObj<typeof meta>;

${stories.map((s) => `export const ${s.name}: Story = ${Object.keys(s.args).length ? `{ args: ${fmt(s.args)} }` : "{}"};`).join("\n")}
`;
  return { path: `${dir}${base}.stories.tsx`, text };
}

// ---------- HTML ----------

function valueHtml(doc: MoqliDocument, v: Variable, modeId: string): string {
  const val = modeValue(doc, v, modeId);
  if (val && typeof val === "object" && "alias" in val) {
    const t = doc.variables[String((val as { alias: unknown }).alias)];
    return t ? `<span class="alias">→ ${esc(t.name)}</span>` : "–";
  }
  if (isExprValue(val)) {
    const x = resolveAny(doc, v.id, { [v.collectionId]: modeId });
    return `<code>= ${esc(formatExpr(val.expr, doc))}</code>${x === undefined ? "" : ` <span class="alias">→ ${esc(valueText(x))}</span>`}`;
  }
  if (val && typeof val === "object" && "r" in val) { const css = colorToCss(val as Color); return `<span class="sw" style="background:${css}"></span><code>${esc(css)}</code>`; }
  return val === undefined ? "–" : `<code>${esc(String(val))}</code>`;
}

function tokensHtml(doc: MoqliDocument): string {
  const cols = Object.values(doc.variableCollections).filter((c) => !c.library && !c.extends).sort((a, b) => a.name.localeCompare(b.name, "de"));
  const parts: string[] = [];
  for (const c of cols) {
    const vars = Object.values(doc.variables).filter((v) => v.collectionId === c.id && !(v as Variable & { library?: unknown }).library).sort((a, b) => a.name.localeCompare(b.name, "de"));
    if (!vars.length) continue;
    const modes = c.modes.slice(0, 6);
    parts.push(`<details class="coll"><summary><h3>${esc(c.name)}</h3><small>${vars.length} Variablen · ${c.modes.length} Modes</small></summary>
<div class="scroll"><table><thead><tr><th>Name</th><th>CSS</th>${modes.map((m) => `<th>${esc(m.name)}</th>`).join("")}</tr></thead><tbody>
${vars.slice(0, 2000).map((v) => `<tr><td>${esc(v.name)}${v.description ? `<div class="muted">${esc(v.description)}</div>` : ""}</td><td><code>var(${esc(variableCssName(v))})</code></td>${modes.map((m) => `<td>${valueHtml(doc, v, m.id)}</td>`).join("")}</tr>`).join("\n")}
</tbody></table></div></details>`);
  }
  const styles = Object.values(doc.styles ?? {}).filter((s) => !s.library && !hidden(s.name)).sort((a, b) => (a.position ?? a.name).localeCompare(b.position ?? b.name));
  const paint = styles.filter((s) => s.type === "paint");
  const text = styles.filter((s) => s.type === "text");
  if (paint.length) {
    parts.push(`<details class="coll"><summary><h3>Farbstile</h3><small>${paint.length}</small></summary><div class="swatches">${paint.map((s) => {
      const p = s.paints?.find((x) => x.type === "solid") as { color?: Color; opacity?: number } | undefined;
      const css = p?.color ? colorToCss({ ...p.color, a: p.color.a * (p.opacity ?? 1) }) : "transparent";
      return `<div class="swatch"><span style="background:${css}"></span><b>${esc(s.name)}</b><code>${esc(css)}</code></div>`;
    }).join("")}</div></details>`);
  }
  if (text.length) {
    parts.push(`<details class="coll"><summary><h3>Textstile</h3><small>${text.length}</small></summary><div class="scroll"><table><thead><tr><th>Name</th><th>Schrift</th><th>Größe</th><th>Zeilenhöhe</th></tr></thead><tbody>${text.map((s) => {
      const t = s.text as { fontFamily?: string; fontStyle?: string; fontSize?: number; lineHeight?: { value?: number; unit?: string } } | undefined;
      const lh = t?.lineHeight?.value !== undefined ? `${Math.round(t.lineHeight.value * 100) / 100}${t.lineHeight.unit === "percent" ? " %" : t.lineHeight.unit === "px" ? " px" : ""}` : "auto";
      return `<tr><td>${esc(s.name)}</td><td>${esc(`${t?.fontFamily ?? ""} ${t?.fontStyle ?? ""}`.trim())}</td><td>${t?.fontSize ?? ""} px</td><td>${esc(lh)}</td></tr>`;
    }).join("")}</tbody></table></div></details>`);
  }
  return parts.join("\n");
}

const CSS = `
:root{--bg:#fff;--fg:#1b1b1f;--muted:#6b6b76;--line:#e4e4ea;--card:#f7f7fa;--accent:#5b4ee6;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#141418;--fg:#ececf1;--muted:#9a9aa6;--line:#2c2c34;--card:#1c1c22;--accent:#9c94ff}}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--fg)}
header{padding:32px 24px 16px;border-bottom:1px solid var(--line)}h1{margin:0 0 4px;font-size:26px}
.layout{display:grid;grid-template-columns:240px 1fr;gap:0}nav{position:sticky;top:0;align-self:start;max-height:100vh;overflow:auto;padding:16px;border-right:1px solid var(--line);font-size:13px}
nav a{display:block;color:inherit;text-decoration:none;padding:2px 6px;border-radius:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}nav a:hover{background:var(--card)}nav h4{margin:12px 0 4px;color:var(--muted);font-weight:600;font-size:12px}
main{padding:16px 24px 64px;min-width:0}h2{margin:32px 0 12px;font-size:20px}section.comp{border:1px solid var(--line);border-radius:10px;padding:16px;margin:0 0 16px;background:var(--bg)}
section.comp h3{margin:0;font-size:16px}.page{color:var(--muted);font-size:12px}.preview{margin:12px 0;padding:16px;background:var(--card);border-radius:8px;text-align:center;overflow:auto}
.preview img{max-width:100%;max-height:420px;height:auto}table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;padding:4px 8px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:600}
code,pre{font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}pre{background:var(--card);padding:12px;border-radius:8px;overflow:auto;margin:8px 0}
.muted{color:var(--muted)}.chips span{display:inline-block;padding:0 6px;margin:2px;border:1px solid var(--line);border-radius:10px;font-size:12px}
.sw{display:inline-block;width:14px;height:14px;border-radius:3px;border:1px solid var(--line);vertical-align:-2px;margin-right:6px}.alias{color:var(--accent)}
.scroll{overflow:auto}details.coll{border:1px solid var(--line);border-radius:10px;padding:8px 16px;margin:0 0 12px}details.coll summary{cursor:pointer;display:flex;gap:8px;align-items:baseline}details.coll h3{display:inline;margin:0;font-size:15px}
.swatches{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px;margin:8px 0}.swatch{display:flex;flex-direction:column;font-size:12px}.swatch span{height:40px;border-radius:6px;border:1px solid var(--line);margin-bottom:4px}
a{color:var(--accent)}footer{padding:24px;color:var(--muted);font-size:12px;border-top:1px solid var(--line)}
input[type=search]{width:100%;padding:6px 8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:inherit;margin-bottom:8px}
@media (max-width:760px){.layout{grid-template-columns:1fr}nav{position:static;max-height:none;border-right:0;border-bottom:1px solid var(--line)}}
`;

const SCRIPT = `document.getElementById("q").addEventListener("input",e=>{const q=e.target.value.toLowerCase();document.querySelectorAll("[data-name]").forEach(el=>{el.hidden=q&&!el.dataset.name.includes(q)})});`;

/** Doku-Seite als eigenständiges HTML */
export function buildDocsPage(doc: MoqliDocument, opts: DocsOptions): { html: string; components: DocComponent[] } {
  const comps = docComponents(doc, opts.codeLinks);
  const byPage = new Map<string, DocComponent[]>();
  for (const c of comps) { const l = byPage.get(c.page) ?? []; l.push(c); byPage.set(c.page, l); }
  const tokens = tokensHtml(doc);
  const nav = [...byPage].map(([page, list]) => `<h4>${esc(page)}</h4>${list.map((c) => `<a href="#${docsAnchor(c.node.id)}" data-name="${esc(c.node.name.toLowerCase())}">${esc(c.node.name)}</a>`).join("")}`).join("");
  const section = (c: DocComponent) => {
    const img = opts.image?.(c.node.id);
    const usage = usageExample(c, doc);
    const map = c.link?.props ?? {};
    const linkInfo = c.link ? [c.link.repo ? esc(c.link.repo) : "", c.link.path ? `<code>${esc(c.link.path)}</code>` : "", c.link.url ? `<a href="${esc(c.link.url)}">Quelltext</a>` : "", c.link.storybook ? `<a href="${esc(c.link.storybook)}">Storybook</a>` : ""].filter(Boolean).join(" · ") : "";
    return `<section class="comp" id="${docsAnchor(c.node.id)}" data-name="${esc(c.node.name.toLowerCase())}">
<h3>${esc(c.node.name)}</h3><div class="page">${esc(c.page)}${c.variantCount ? ` · ${c.variantCount} Varianten` : ""}${c.link?.component ? ` · <code>&lt;${esc(c.link.component)}&gt;</code>` : ""}</div>
${c.description ? `<p>${esc(c.description).replace(/\n/g, "<br>")}</p>` : ""}
${img ? `<div class="preview"><img loading="lazy" src="${esc(img)}" alt="${esc(c.node.name)}"></div>` : ""}
${c.variants.length || c.props.length ? `<table><thead><tr><th>Eigenschaft</th><th>Art</th><th>Werte / Standard</th>${Object.keys(map).length ? "<th>Prop im Code</th>" : ""}</tr></thead><tbody>
${c.variants.map((v) => `<tr><td>${esc(v.name)}</td><td>Variante</td><td class="chips">${v.values.map((x) => `<span>${esc(x)}</span>`).join("")}</td>${Object.keys(map).length ? `<td>${map[`variant:${v.name}`] ? `<code>${esc(map[`variant:${v.name}`]!.prop)}</code>` : "–"}</td>` : ""}</tr>`).join("")}
${c.props.map((p) => `<tr><td>${esc(p.name)}${p.description ? `<div class="muted">${esc(p.description)}</div>` : ""}</td><td>${{ boolean: "Boolean", text: "Text", "instance-swap": "Instance Swap", slot: "Slot" }[p.type] ?? esc(p.type)}</td><td>${p.default ? esc(p.default) : "–"}</td>${Object.keys(map).length ? `<td>${map[p.id] ? `<code>${esc(map[p.id]!.prop)}</code>` : "–"}</td>` : ""}</tr>`).join("")}
</tbody></table>` : ""}
${usage ? `<pre><code>${esc(usage)}</code></pre>` : ""}
${linkInfo ? `<div class="muted">${linkInfo}</div>` : ""}
</section>`;
  };
  const html = `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(opts.title)} – Komponenten</title><style>${CSS}</style></head>
<body><header><h1>${esc(opts.title)}</h1><div class="muted">${comps.length} Komponenten · ${Object.keys(doc.variables).length} Variablen · ${Object.keys(doc.styles ?? {}).length} Stile</div></header>
<div class="layout"><nav><input id="q" type="search" placeholder="Suchen …" aria-label="Komponenten suchen">${tokens ? `<a href="#tokens"><b>Design-Tokens</b></a>` : ""}${nav}</nav>
<main>${[...byPage].map(([page, list]) => `<h2>${esc(page)}</h2>\n${list.map(section).join("\n")}`).join("\n")}
${tokens ? `<h2 id="tokens">Design-Tokens</h2>\n${tokens}` : ""}
${comps.length === 0 && !tokens ? `<p class="muted">Keine Komponenten oder Tokens in dieser Datei.</p>` : ""}
</main></div>
<footer>Erzeugt mit Moqli${opts.footer ? ` · ${esc(opts.footer)}` : ""}</footer>
<script>${SCRIPT}</script></body></html>`;
  return { html, components: comps };
}
