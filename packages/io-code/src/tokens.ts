/**
 * Export der Variablen (Design-Tokens) einer Datei:
 *  - css:      CSS-Custom-Properties, Standard-Mode in :root, weitere Modes als [data-<collection>="<mode>"]
 *  - tailwind: dieselben Variablen plus Tailwind-v4-Block `@theme inline` (Farben, Abstände, Radien, Schriftgrößen)
 *  - json:     W3C Design Tokens (DTCG): Gruppen aus „/“ im Namen, Aliase als {gruppe.name}, Modes unter $extensions
 *
 * Erweiterte Collections (Marken) erscheinen als weitere Modes der Eltern-Collection („Marke B / Hell“), im CSS
 * als [data-<collection>="marke-b-hell"] mit allen Werten, die vom Standard abweichen.
 *
 * Die Variablennamen sind dieselben wie in nodeToCss/generateReact (variableCssName), damit erzeugter
 * Code und exportierte Tokens zusammenpassen.
 */
import { breakpointList, formatExpr, isBezier, isExprValue, modeValue, resolveAny, selectableModes, type Color, type MoqliDocument, type ProtoExpr, type Variable, type VariableCollection } from "@moqli/model";
import { colorToCss, variableCssName } from "./index.ts";

export type TokenFormat = "css" | "tailwind" | "json";

export interface TokenExport { text: string; mime: string; ext: string; count: number; warnings: string[] }

const slug = (s: string) => s.replace(/ß/g, "ss").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "mode";
const isColor = (v: unknown): v is Color => !!v && typeof v === "object" && "r" in v && "g" in v && "b" in v;
const aliasOf = (v: unknown): string | undefined => (v && typeof v === "object" && "alias" in v ? String((v as { alias: unknown }).alias ?? "") : undefined);

/** Zahlen ohne Einheit, wenn der Name darauf hindeutet; sonst Pixel (Figma-Floats sind meist Maße). */
const UNITLESS = /opacity|weight|z-?index|ratio|scale|flex|grow|shrink|order|line-?height|count|columns|duration|delay/i;

/** Modes der Collection samt Modes ihrer Erweiterungen (Name „Marke B / Hell“) */
const extModes = (doc: MoqliDocument, cid: string) => selectableModes(doc, cid);

function defaultMode(c: VariableCollection | undefined): string | undefined {
  return c?.defaultModeId ?? c?.modes[0]?.id;
}

/** Breakpoints (Collections mit Mode „Breite“) im CSS: Media Queries (Fenster) oder Container Queries (umgebendes Element) */
export type BreakpointOutput = "media" | "container";

export interface TokenOptions { breakpoints?: BreakpointOutput }

interface Ctx { doc: MoqliDocument; warnings: string[]; breakpoints: BreakpointOutput; visibility: Set<string> }

/**
 * Berechneter Zahlenwert als CSS `calc()` mit den Variablen als var(--…); Längen (px) und reine Zahlen werden
 * auseinandergehalten. Nicht darstellbar (Texte, Vergleiche, Variablen außerhalb der Datei) → undefined.
 */
export function calcOf(doc: MoqliDocument, v: Variable, e: ProtoExpr): string | undefined {
  type Part = { s: string; dim: boolean } | undefined;
  const len = (p: NonNullable<Part>, lit: boolean) => (p.dim ? p.s : lit ? `${p.s}px` : `(${p.s} * 1px)`);
  const go = (x: ProtoExpr): Part => {
    if ("lit" in x) return typeof x.lit === "number" ? { s: String(round(x.lit)), dim: false } : undefined;
    if ("var" in x) {
      const t = doc.variables[x.var];
      return t && t.type === "number" ? { s: `var(${variableCssName(t)})`, dim: !UNITLESS.test(t.name) } : undefined;
    }
    const [a, b] = x.args.map(go);
    if (!a || (x.op !== "neg" && !b)) return undefined;
    switch (x.op) {
      case "neg": return { s: `(-1 * ${a.s})`, dim: a.dim };
      case "+": case "-": {
        if (a.dim === b!.dim) return { s: `(${a.s} ${x.op} ${b!.s})`, dim: a.dim };
        return { s: `(${len(a, "lit" in x.args[0]!)} ${x.op} ${len(b!, "lit" in x.args[1]!)})`, dim: true };
      }
      case "*": return a.dim && b!.dim ? undefined : { s: `(${a.s} * ${b!.s})`, dim: a.dim || b!.dim };
      case "/": return b!.dim ? undefined : { s: `(${a.s} / ${b!.s})`, dim: a.dim };
      default: return undefined;
    }
  };
  const r = go(e);
  if (!r) return undefined;
  const unit = !UNITLESS.test(v.name);
  if (!unit && r.dim) return undefined;
  const s = r.s.startsWith("(") && r.s.endsWith(")") ? r.s.slice(1, -1) : r.s;
  return unit && !r.dim ? `calc((${s}) * 1px)` : `calc(${s})`;
}

function cssValue(ctx: Ctx, v: Variable, raw: unknown, modeId?: string): string | undefined {
  if (isExprValue(raw)) {
    // berechneter Wert: Zahlen als calc() mit var(), sonst der ausgerechnete Wert dieses Modes
    const calc = v.type === "number" ? calcOf(ctx.doc, v, raw.expr) : undefined;
    if (calc) return calc;
    const value = resolveAny(ctx.doc, v.id, modeId ? { [v.collectionId]: modeId } : {});
    return value === undefined ? undefined : cssValue(ctx, v, value);
  }
  const alias = aliasOf(raw);
  if (alias !== undefined) {
    const target = ctx.doc.variables[alias];
    if (target) return `var(${variableCssName(target)})`;
    ctx.warnings.push(`${v.name}: verweist auf eine Variable aus einer Bibliothek, die nicht in der Datei liegt`);
    return undefined;
  }
  switch (v.type) {
    case "color": return isColor(raw) ? colorToCss(raw, 1, ctx.doc.colorProfile) : undefined;
    case "number": return typeof raw === "number" ? (UNITLESS.test(v.name) ? String(round(raw)) : `${round(raw)}px`) : undefined;
    case "string": return typeof raw === "string" ? JSON.stringify(raw) : undefined;
    // Sichtbarkeit: „none“ blendet aus, „initial“ lässt var(--x, <display>) auf den Rückfallwert fallen
    case "boolean": return ctx.visibility.has(v.id) && typeof raw === "boolean" ? (raw ? "initial" : "none") : undefined;
    case "timing": return typeof raw === "number" ? `${round(raw)}ms` : undefined;
    case "easing": return isBezier(raw) ? `cubic-bezier(${raw.map(round).join(", ")})` : undefined;
  }
}

const round = (n: number) => Math.round(n * 1000) / 1000;

function grouped(doc: MoqliDocument) {
  const byCollection = new Map<string, Variable[]>();
  for (const v of Object.values(doc.variables)) {
    if (!byCollection.has(v.collectionId)) byCollection.set(v.collectionId, []);
    byCollection.get(v.collectionId)!.push(v);
  }
  for (const list of byCollection.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  return byCollection;
}

function exportCss(ctx: Ctx): { text: string; count: number; vars: Variable[] } {
  const { doc } = ctx;
  const root: string[] = [];
  const themes = new Map<string, string[]>();
  const names = new Map<string, string>();
  const vars: Variable[] = [];
  let count = 0;
  for (const [cid, list] of grouped(doc)) {
    const c = doc.variableCollections[cid];
    const def = c?.breakpoints ? breakpointList(c)[0]?.modeId ?? defaultMode(c) : defaultMode(c);
    if (!def) continue;
    root.push(`  /* ${c?.name ?? cid}${c?.breakpoints ? ` – Breakpoints (${ctx.breakpoints === "container" ? "Container Queries: umgebendes Element mit container-type: inline-size" : "Media Queries"})` : ""} */`);
    for (const v of list) {
      const val = cssValue(ctx, v, v.valuesByMode[def], def);
      if (val === undefined) continue;
      const cssName = variableCssName(v);
      // Mehrere Figma-Variablen dürfen per Code-Syntax auf dieselbe CSS-Variable zeigen – nur abweichende Werte sind ein Problem
      const prev = names.get(cssName);
      if (prev !== undefined) {
        if (prev !== val) ctx.warnings.push(`${cssName}: ${v.name} hat einen anderen Wert als eine gleichnamige Variable (${prev} ≠ ${val}); die letzte gewinnt`);
        else continue;
      }
      names.set(cssName, val);
      root.push(`  ${cssName}: ${val};`);
      vars.push(v);
      count++;
      if (c?.breakpoints) {
        // aufsteigend: jeder Breakpoint setzt, was sich gegenüber dem vorigen ändert
        const list = breakpointList(c);
        let prev = val;
        for (const b of list.slice(1)) {
          const raw = modeValue(doc, v, b.modeId);
          const mv = raw === undefined ? prev : cssValue({ ...ctx, warnings: [] }, v, raw, b.modeId) ?? prev;
          if (mv !== prev) {
            const key = ctx.breakpoints === "container" ? `@container (min-width: ${b.minWidth}px) {\n  :where(*)` : `@media (min-width: ${b.minWidth}px) {\n  :root`;
            if (!themes.has(key)) themes.set(key, []);
            themes.get(key)!.push(`    ${variableCssName(v)}: ${mv};`);
          }
          prev = mv;
        }
        continue;
      }
      for (const m of extModes(doc, cid)) {
        if (m.id === def) continue;
        const raw = modeValue(doc, v, m.id);
        if (raw === undefined) continue;
        const mv = cssValue({ ...ctx, warnings: [] }, v, raw, m.id);
        if (mv === undefined || mv === val) continue;
        const key = `[data-${slug(c?.name ?? cid)}="${slug(m.name)}"]`;
        if (!themes.has(key)) themes.set(key, []);
        themes.get(key)!.push(`  ${variableCssName(v)}: ${mv};`);
      }
    }
  }
  const parts = [`:root {\n${root.join("\n")}\n}`];
  // Themen-Attribute zuerst, Breakpoints aufsteigend danach
  const bpKeys = [...themes.keys()].filter((k) => k.startsWith("@")).sort((a, b) => Number(/(\d+)px/.exec(a)?.[1]) - Number(/(\d+)px/.exec(b)?.[1]));
  for (const [sel, lines] of themes) if (!sel.startsWith("@")) parts.push(`${sel} {\n${lines.join("\n")}\n}`);
  for (const sel of bpKeys) parts.push(`${sel} {\n${themes.get(sel)!.join("\n")}\n  }\n}`);
  return { text: parts.join("\n\n") + "\n", count, vars };
}

/** Tailwind-Namensraum aus Typ und Name. */
function tailwindNamespace(v: Variable): string | undefined {
  if (v.type === "color") return "color";
  if (v.type !== "number") return undefined;
  const n = v.name.toLowerCase();
  if (/radius|corner/.test(n)) return "radius";
  if (/line-?height|leading/.test(n)) return "leading";
  if (/font-?weight/.test(n)) return "font-weight";
  if (/font-?size|text-?size|type-?size|size\/font/.test(n)) return "text";
  if (/spacing|space|gap|padding|margin|inset|size|width|height/.test(n)) return "spacing";
  return undefined;
}

function exportTailwind(ctx: Ctx): { text: string; count: number } {
  const css = exportCss(ctx);
  const theme: string[] = [];
  const seen = new Set<string>();
  for (const v of css.vars) {
    const ns = tailwindNamespace(v);
    if (!ns) continue;
    const base = `--${ns}-${variableCssName(v).replace(/^--/, "")}`;
    let name = base;
    for (let i = 2; seen.has(name); i++) name = `${base}-${i}`;
    seen.add(name);
    theme.push(`  ${name}: var(${variableCssName(v)});`);
  }
  const head = "/* Tailwind CSS v4: diese Datei nach @import \"tailwindcss\"; einbinden. Klassen z. B. bg-<name>, rounded-<name>, p-<name>. */\n\n";
  return { text: `${head}${css.text}\n@theme inline {\n${theme.join("\n")}\n}\n`, count: css.count };
}

/** Pfade der Tokens im DTCG-Baum (Gruppen aus „/“, bei Namensgleichheit über Collections hinweg je Collection eine Gruppe) */
function tokenLayout(doc: MoqliDocument) {
  // DTCG: Namen ohne „.“, „{“, „}“ und nicht mit „$“ beginnend (Originalname steht in $extensions)
  const clean = (p: string) => p.replace(/[.{}]/g, "_").replace(/^\$/, "_");
  const segs = (v: Variable) => v.name.split("/").map((p) => clean(p.trim())).filter(Boolean);
  // Gleiche Namen in verschiedenen Collections würden sich überschreiben → dann je Collection eine oberste Gruppe
  const seen = new Map<string, string>();
  let nested = false;
  for (const v of Object.values(doc.variables)) {
    const k = segs(v).join(".");
    const prev = seen.get(k);
    if (prev !== undefined && prev !== v.collectionId) { nested = true; break; }
    seen.set(k, v.collectionId);
  }
  // Gruppenname je Collection, bei gleichnamigen Collections mit Zähler
  const groupName = new Map<string, string>();
  const used = new Set<string>();
  for (const c of Object.values(doc.variableCollections)) {
    let g = clean(c.name || c.id);
    for (let i = 2; used.has(g); i++) g = `${clean(c.name)} (${i})`;
    used.add(g);
    groupName.set(c.id, g);
  }
  const path = (v: Variable) => (nested ? [groupName.get(v.collectionId) ?? v.collectionId, ...segs(v)] : segs(v));
  // Pfade, die zugleich Gruppe sind („green“ und „green/default“): Token unter $root (DTCG 2025)
  const groups = new Set<string>();
  for (const v of Object.values(doc.variables)) { const p = path(v); for (let i = 1; i < p.length; i++) groups.add(p.slice(0, i).join(".")); }
  const ref = (v: Variable) => { const p = path(v).join("."); return `{${groups.has(p) ? `${p}.$root` : p}}`; };
  return { path, ref, nested };
}

/** Token an seinen Pfad hängen (Gruppen anlegen; Pfade, die zugleich Gruppe sind, unter $root) */
function placeToken(out: Record<string, unknown>, p: string[], token: Record<string, unknown>, fallback: string) {
  let node = out;
  for (const seg of p.slice(0, -1)) {
    if (typeof node[seg] !== "object" || node[seg] === null) node[seg] = {};
    else if ("$value" in (node[seg] as object)) node[seg] = { $root: node[seg] };
    node = node[seg] as Record<string, unknown>;
  }
  const leaf = p.at(-1) ?? fallback;
  const existing = node[leaf];
  const into = existing && typeof existing === "object" && !("$value" in existing) ? existing as Record<string, unknown> : undefined;
  (into ?? node)[into ? "$root" : leaf] = token;
}

const TYPE: Record<Variable["type"], string> = { color: "color", number: "dimension", string: "string", boolean: "boolean", timing: "duration", easing: "cubicBezier" };
const tokenType = (v: Variable) => (v.type === "number" && UNITLESS.test(v.name) ? "number" : TYPE[v.type]);

/** Wert eines Tokens (Alias als Referenz) */
const tokenValue = (doc: MoqliDocument, ref: (v: Variable) => string) => (v: Variable, raw: unknown, modeId?: string): unknown => {
  // berechneter Wert: ausgerechnet (Style Dictionary kennt keine Ausdrücke); der Ausdruck steht in $extensions
  if (isExprValue(raw)) {
    const value = resolveAny(doc, v.id, modeId ? { [v.collectionId]: modeId } : {});
    return value === undefined ? undefined : tokenValue(doc, ref)(v, value);
  }
  const alias = aliasOf(raw);
  if (alias !== undefined) {
    const t = doc.variables[alias];
    return t ? ref(t) : undefined;
  }
  if (v.type === "color") return isColor(raw) ? colorToCss(raw, 1, doc.colorProfile) : undefined;
  if (v.type === "number") return typeof raw === "number" ? (UNITLESS.test(v.name) ? round(raw) : `${round(raw)}px`) : undefined;
  if (v.type === "timing") return typeof raw === "number" ? `${round(raw)}ms` : undefined;
  if (v.type === "easing") return isBezier(raw) ? raw.map(round) : undefined;
  return raw;
};

function exportJson(ctx: Ctx): { text: string; count: number } {
  const { doc } = ctx;
  const out: Record<string, unknown> = {};
  const { path, ref, nested } = tokenLayout(doc);
  const value = tokenValue(doc, ref);
  let count = 0;
  for (const [cid, list] of grouped(doc)) {
    const c = doc.variableCollections[cid];
    const def = defaultMode(c);
    if (!def) continue;
    for (const v of list) {
      const val = value(v, v.valuesByMode[def], def);
      if (val === undefined) { if (aliasOf(v.valuesByMode[def]) !== undefined) ctx.warnings.push(`${v.name}: Alias auf eine Variable außerhalb der Datei`); continue; }
      const modes = Object.fromEntries(extModes(doc, cid).filter((m) => m.id !== def).map((m) => { const raw = modeValue(doc, v, m.id); return [m.name, raw === undefined ? undefined : value(v, raw, m.id)]; }).filter(([, x]) => x !== undefined));
      const raw0 = v.valuesByMode[def];
      const expression = isExprValue(raw0) ? formatExpr(raw0.expr, doc) : undefined;
      placeToken(out, path(v), {
        $type: tokenType(v),
        $value: val,
        ...(v.description ? { $description: v.description } : {}),
        $extensions: { "app.moqli": { id: v.id, name: v.name, collectionId: v.collectionId, collection: c?.name, defaultMode: c?.modes.find((m) => m.id === def)?.name, ...(c?.breakpoints ? { breakpoints: Object.fromEntries(breakpointList(c).map((b) => [b.name, b.minWidth])) } : {}), cssVar: variableCssName(v), ...(expression ? { expression } : {}), ...(Object.keys(modes).length ? { modes } : {}), ...(v.codeSyntax ? { codeSyntax: v.codeSyntax } : {}), ...(v.scopes ? { scopes: v.scopes } : {}) } },
      }, v.id);
      count++;
    }
  }
  if (nested) out["$extensions"] = { "app.moqli": { groupedByCollection: true } };
  return { text: JSON.stringify(out, null, 2) + "\n", count };
}

export function exportTokens(doc: MoqliDocument, format: TokenFormat, opts: TokenOptions = {}): TokenExport {
  const visibility = new Set<string>();
  for (const n of Object.values(doc.nodes)) if (n.visibleVariable) visibility.add(n.visibleVariable);
  const ctx: Ctx = { doc, warnings: [], breakpoints: opts.breakpoints ?? "media", visibility };
  const r = format === "json" ? exportJson(ctx) : format === "tailwind" ? exportTailwind(ctx) : exportCss(ctx);
  const warnings = [...new Set(ctx.warnings)];
  return {
    text: r.text, count: r.count, warnings,
    mime: format === "json" ? "application/json" : "text/css",
    ext: format === "json" ? "tokens.json" : format === "tailwind" ? "tailwind.css" : "tokens.css",
  };
}

export interface StyleDictionaryExport { files: Record<string, string>; count: number; warnings: string[] }

/**
 * Paket für Style Dictionary (v4, DTCG-Eingabe): je Collection und Mode (auch Marken-Modes) eine Token-Datei,
 * dazu `config.mjs`, das je Thema (Standard und jeder weitere Mode einer Collection) CSS, SCSS, JS, iOS (Swift)
 * und Android (XML) baut. Aliase bleiben Referenzen; Collections in ihrem Standard-Mode lösen sie auf.
 */
export function exportStyleDictionary(doc: MoqliDocument, name = "tokens"): StyleDictionaryExport {
  const warnings: string[] = [];
  const { path, ref } = tokenLayout(doc);
  const value = tokenValue(doc, ref);
  const files: Record<string, string> = {};
  const collections: { slug: string; name: string; defaultMode: string; modes: { slug: string; name: string; file: string }[] }[] = [];
  const usedSlugs = new Set<string>();
  let count = 0;
  for (const [cid, list] of grouped(doc)) {
    const c = doc.variableCollections[cid];
    const def = defaultMode(c);
    if (!def) continue;
    let cs = slug(c?.name ?? cid);
    for (let i = 2; usedSlugs.has(cs); i++) cs = `${slug(c?.name ?? cid)}-${i}`;
    usedSlugs.add(cs);
    const modes: { slug: string; name: string; file: string; id: string }[] = [];
    const modeSlugs = new Set<string>();
    for (const m of selectableModes(doc, cid)) {
      let ms = slug(m.name);
      for (let i = 2; modeSlugs.has(ms); i++) ms = `${slug(m.name)}-${i}`;
      modeSlugs.add(ms);
      modes.push({ slug: ms, name: m.name, id: m.id, file: `tokens/${cs}/${ms}.json` });
    }
    for (const m of modes) {
      const out: Record<string, unknown> = {};
      for (const v of list) {
        // fehlt der Wert im Mode (oder zeigt er aus der Datei hinaus), gilt der Standard – sonst fehlen Referenzziele
        const own = m.id === def ? undefined : modeValue(doc, v, m.id);
        const ownVal = own === undefined ? undefined : value(v, own, m.id);
        const raw = ownVal !== undefined ? own : v.valuesByMode[def];
        const val = ownVal ?? (raw === undefined ? undefined : value(v, raw, ownVal !== undefined ? m.id : def));
        if (val === undefined) { if (aliasOf(raw) !== undefined) warnings.push(`${v.name}: Alias auf eine Variable außerhalb der Datei`); continue; }
        placeToken(out, path(v), { $type: tokenType(v), $value: val, ...(v.description ? { $description: v.description } : {}) }, v.id);
        if (m.id === def) count++;
      }
      files[m.file] = JSON.stringify(out, null, 2) + "\n";
    }
    collections.push({ slug: cs, name: c?.name ?? cid, defaultMode: modes.find((m) => m.id === def)?.slug ?? modes[0]!.slug, modes: modes.map(({ id: _i, ...m }) => m) });
  }
  const pkg = slug(name) || "tokens";
  files["themes.json"] = JSON.stringify(collections, null, 2) + "\n";
  files["config.mjs"] = SD_CONFIG.replace("__CLASS__", pascalName(name));
  files["package.json"] = JSON.stringify({ name: `${pkg}-tokens`, private: true, type: "module", scripts: { build: "node config.mjs" }, devDependencies: { "style-dictionary": "^4.4.0" } }, null, 2) + "\n";
  files["README.md"] = `# Design-Tokens: ${name}\n\nAus Moqli exportiert (W3C Design Tokens, je Collection und Mode eine Datei unter \`tokens/\`).\n\n\`\`\`bash\nnpm install\nnpm run build\n\`\`\`\n\nErgebnis unter \`build/\`:\n\n- \`css/\`, \`scss/\`, \`js/\`: \`default.*\` mit allen Collections im Standard-Mode (CSS in \`:root\`), dazu je weiterem Mode eine Datei nur mit dessen Collection (CSS-Selektor \`[data-<collection>="<mode>"]\`).\n- \`ios/\` (Swift) und \`android/\` (XML) je Thema.\n\nModes und Marken stehen in \`themes.json\`; \`config.mjs\` lässt sich frei anpassen.\n`;
  return { files, count, warnings: [...new Set(warnings)] };
}

const pascalName = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, " ").trim().split(/\s+/).map((w) => w[0]!.toUpperCase() + w.slice(1)).join("") || "Tokens";

const SD_CONFIG = `// Style Dictionary v4: baut je Thema CSS, SCSS, JS, iOS und Android (erzeugt von Moqli)
import { readFileSync } from "node:fs";
import StyleDictionary from "style-dictionary";

const collections = JSON.parse(readFileSync(new URL("./themes.json", import.meta.url), "utf8"));

// Bezeichner dürfen in JS, SCSS, Swift und Android nicht mit einer Ziffer beginnen
StyleDictionary.registerTransform({ name: "name/moqli-safe", type: "name", transform: (token) => (/^[0-9]/.test(token.name) ? \`_\${token.name}\` : token.name) });
const safe = (group) => ({ transforms: [...StyleDictionary.hooks.transformGroups[group], "name/moqli-safe"] });
const defaults = collections.map((c) => c.modes.find((m) => m.slug === c.defaultMode).file);

// Standard: alle Collections im Standard-Mode; dazu je weiterem Mode ein Thema nur mit dieser Collection
const themes = [{ name: "default", source: defaults, selector: ":root" }];
for (const c of collections) {
  for (const m of c.modes) {
    if (m.slug === c.defaultMode) continue;
    const own = c.modes.find((x) => x.slug === c.defaultMode).file;
    themes.push({ name: \`\${c.slug}-\${m.slug}\`, source: [...defaults.filter((f) => f !== own), m.file], selector: \`[data-\${c.slug}="\${m.slug}"]\`, only: m.file });
  }
}

for (const t of themes) {
  const filter = t.only ? (token) => token.filePath.replace(/\\\\/g, "/").endsWith(t.only) : undefined;
  const files = (destination, format, options = {}) => [{ destination, format, options, ...(filter ? { filter } : {}) }];
  const sd = new StyleDictionary({
    source: t.source,
    usesDtcg: true,
    log: { verbosity: "silent", warnings: "disabled" },
    platforms: {
      css: { transformGroup: "css", buildPath: "build/css/", files: files(\`\${t.name}.css\`, "css/variables", { selector: t.selector }) },
      scss: { ...safe("scss"), buildPath: "build/scss/", files: files(\`\${t.name}.scss\`, "scss/variables") },
      js: { ...safe("js"), buildPath: "build/js/", files: files(\`\${t.name}.js\`, "javascript/es6") },
      ios: { ...safe("ios-swift"), buildPath: "build/ios/", files: files(\`\${t.name}.swift\`, "ios-swift/class.swift", { className: "__CLASS__" + t.name.replace(/(^|-)(\\w)/g, (_, _d, c) => c.toUpperCase()) }) },
      android: { ...safe("android"), buildPath: "build/android/", files: files(\`\${t.name}.xml\`, "android/resources") },
    },
  });
  await sd.buildAllPlatforms();
}
console.log(\`\${themes.length} Themen gebaut → build/\`);
`;
