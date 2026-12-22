/**
 * Import von Design-Tokens im W3C-Format (DTCG, auch die ältere Tokens-Studio-Schreibweise mit `value`/`type`) als
 * Variablen. Gruppen werden zu „/“ im Namen, Aliase `{gruppe.name}` zu Variablen-Aliasen. Was der eigene Export unter
 * `$extensions["app.moqli"]` mitgibt (Collection, Modes, Code-Syntax, Scopes), wird wieder übernommen – Export und
 * Import ergeben so dieselben Variablen.
 *
 * Vorhandene Variablen (gleiche Collection und gleicher Name) werden aktualisiert, neue angelegt, nichts gelöscht.
 * Zusammengesetzte Tokens (Typografie, Schatten, Rahmen, Verläufe …) haben keine Variablen-Entsprechung und werden
 * übersprungen. `duration`-Tokens werden Timing-Variablen (ms), `cubicBezier`-Tokens Easing-Variablen.
 */
import { parseEasing, parseTiming, type Color, type MoqliDocument, type Variable, type VariableCollection, type VariableScope } from "@moqli/model";

export interface TokenImportOptions {
  /** Collection für Tokens ohne eigene Angabe (Standard: „Tokens“) */
  collection?: string;
  /** Mode, in den die Werte gehen (Standard: Standard-Mode der Collection); fehlt er, wird er angelegt */
  mode?: string;
  /** Erzeugt neue IDs */
  newId(): string;
}

export interface TokenImport {
  variables: Record<string, Variable>;
  collections: Record<string, VariableCollection>;
  created: number;
  updated: number;
  skipped: number;
  warnings: string[];
}

interface RawToken {
  path: string[];
  /** oberste Gruppe im eigenen Export je Collection (Teil der Alias-Pfade) */
  group?: string;
  type?: string;
  value: unknown;
  description?: string;
  ext?: { id?: string; name?: string; collectionId?: string; collection?: string; defaultMode?: string; modes?: Record<string, unknown>; codeSyntax?: Record<string, string>; scopes?: string[] };
}

const COMPOSITE = new Set(["typography", "shadow", "border", "gradient", "transition", "strokeStyle"]);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const aliasPath = (v: unknown): string | undefined => (typeof v === "string" ? /^\{([^{}]+)\}$/.exec(v.trim())?.[1] : undefined);

/** Alle Tokens einer Datei einsammeln (Typ wird von Gruppen geerbt) */
function collect(json: unknown, warnings: string[]): RawToken[] {
  const out: RawToken[] = [];
  const walk = (node: Record<string, unknown>, path: string[], inherited: string | undefined) => {
    const groupType = typeof node["$type"] === "string" ? String(node["$type"]) : inherited;
    for (const [k, v] of Object.entries(node)) {
      if ((k.startsWith("$") && k !== "$root") || !isObj(v)) continue;
      // $root: Token mit dem Namen der Gruppe selbst
      const p = k === "$root" ? path : [...path, k];
      const value = "$value" in v ? v["$value"] : "value" in v && (!isObj(v["value"]) || "type" in v) ? v["value"] : undefined;
      if (value !== undefined) {
        const type = typeof v["$type"] === "string" ? String(v["$type"]) : typeof v["type"] === "string" ? String(v["type"]) : groupType;
        const ext = isObj(v["$extensions"]) && isObj(v["$extensions"]["app.moqli"]) ? v["$extensions"]["app.moqli"] as RawToken["ext"] : undefined;
        const description = typeof v["$description"] === "string" ? v["$description"] : typeof v["description"] === "string" ? v["description"] : undefined;
        out.push({ path: p, value, ...(type ? { type } : {}), ...(description ? { description } : {}), ...(ext ? { ext } : {}) });
      } else walk(v, p, groupType);
    }
  };
  if (!isObj(json)) { warnings.push("Die Datei enthält kein Token-Objekt."); return out; }
  // eigener Export mit einer Gruppe je Collection: oberste Ebene ist der Collection-Name, nicht Teil des Namens
  const meta = isObj(json["$extensions"]) && isObj(json["$extensions"]["app.moqli"]) ? json["$extensions"]["app.moqli"] : undefined;
  if (meta?.["groupedByCollection"]) {
    for (const [k, v] of Object.entries(json)) if (!k.startsWith("$") && isObj(v)) { const from = out.length; walk(v, [], undefined); for (const t of out.slice(from)) { t.group = k; t.ext = { ...t.ext, collection: t.ext?.collection ?? k }; } }
    return out;
  }
  // Tokens Studio: mehrere Sets auf oberster Ebene (Reihenfolge aus $metadata), Pfade ohne Set-Namen
  const order = isObj(json["$metadata"]) && Array.isArray(json["$metadata"]["tokenSetOrder"]) ? (json["$metadata"]["tokenSetOrder"] as unknown[]).map(String) : undefined;
  if (order?.length) {
    warnings.push(`Tokens-Studio-Sets zusammengeführt (${order.join(", ")}); spätere Sets überschreiben frühere.`);
    for (const set of order) if (isObj(json[set])) walk(json[set] as Record<string, unknown>, [], undefined);
  } else walk(json, [], undefined);
  return out;
}

// ---- Werte ----

function hexColor(s: string): Color | undefined {
  const m = /^#([0-9a-f]{3,8})$/i.exec(s.trim());
  if (!m) return undefined;
  let h = m[1]!;
  if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
  if (h.length !== 6 && h.length !== 8) return undefined;
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) : 1 };
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

export function parseColor(v: unknown): Color | undefined {
  if (isObj(v)) {
    // DTCG 2025: { colorSpace, components, alpha, hex }
    const comps = Array.isArray(v["components"]) ? (v["components"] as unknown[]).map(Number) : undefined;
    const alpha = typeof v["alpha"] === "number" ? v["alpha"] : 1;
    if (comps?.length === 3 && comps.every(Number.isFinite)) {
      const space = String(v["colorSpace"] ?? "srgb");
      if (space === "srgb") return { r: comps[0]!, g: comps[1]!, b: comps[2]!, a: alpha };
      if (space === "hsl") { const [r, g, b] = hslToRgb(comps[0]!, comps[1]! / 100, comps[2]! / 100); return { r, g, b, a: alpha }; }
    }
    if (typeof v["hex"] === "string") { const c = hexColor(v["hex"]); return c && { ...c, a: alpha }; }
    return undefined;
  }
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  const hex = hexColor(s);
  if (hex) return hex;
  const num = (x: string, scale: number) => (x.endsWith("%") ? parseFloat(x) / 100 : parseFloat(x) / scale);
  let m = /^rgba?\(\s*([^)]+)\)$/i.exec(s);
  if (m) {
    const p = m[1]!.split(/[\s,/]+/).filter(Boolean);
    if (p.length < 3) return undefined;
    return { r: num(p[0]!, 255), g: num(p[1]!, 255), b: num(p[2]!, 255), a: p[3] !== undefined ? num(p[3], 1) : 1 };
  }
  m = /^hsla?\(\s*([^)]+)\)$/i.exec(s);
  if (m) {
    const p = m[1]!.split(/[\s,/]+/).filter(Boolean);
    if (p.length < 3) return undefined;
    const [r, g, b] = hslToRgb(parseFloat(p[0]!), parseFloat(p[1]!) / 100, parseFloat(p[2]!) / 100);
    return { r, g, b, a: p[3] !== undefined ? num(p[3], 1) : 1 };
  }
  if (/^transparent$/i.test(s)) return { r: 0, g: 0, b: 0, a: 0 };
  return undefined;
}

const WEIGHTS: Record<string, number> = { thin: 100, hairline: 100, "extra-light": 200, extralight: 200, "ultra-light": 200, light: 300, normal: 400, regular: 400, book: 400, medium: 500, "semi-bold": 600, semibold: 600, "demi-bold": 600, bold: 700, "extra-bold": 800, extrabold: 800, "ultra-bold": 800, black: 900, heavy: 900 };

/** Maß, Zahl, Dauer oder Schriftstärke als Zahl (rem/em mit 16 px) */
export function parseNumber(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (isObj(v) && typeof v["value"] === "number") {
    const unit = String(v["unit"] ?? "px");
    return unit === "rem" || unit === "em" ? v["value"] * 16 : unit === "s" ? v["value"] * 1000 : v["value"];
  }
  if (typeof v !== "string") return undefined;
  const s = v.trim().toLowerCase();
  if (s in WEIGHTS) return WEIGHTS[s];
  const m = /^(-?\d*\.?\d+(?:e-?\d+)?)\s*(px|rem|em|ms|s|%)?$/.exec(s);
  if (!m) return undefined;
  const n = parseFloat(m[1]!);
  return m[2] === "rem" || m[2] === "em" ? n * 16 : m[2] === "s" ? n * 1000 : n;
}

function kindOf(type: string | undefined, value: unknown): Variable["type"] | "composite" | undefined {
  switch (type) {
    case "color": return "color";
    case "duration": return "timing";
    case "cubicBezier": return "easing";
    case "dimension": case "number": case "fontWeight": case "spacing": case "sizing": case "borderRadius": case "borderWidth": case "opacity": case "fontSizes": case "lineHeights": case "letterSpacing": case "paragraphSpacing": return "number";
    case "fontFamily": case "fontFamilies": case "string": case "fontWeights": case "textCase": case "textDecoration": return type === "fontWeights" && parseNumber(value) !== undefined ? "number" : "string";
    case "boolean": return "boolean";
    case undefined: break;
    default: if (COMPOSITE.has(type) || type === "boxShadow") return "composite";
  }
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return "number";
  if (parseColor(value)) return "color";
  // ohne Typ: „200ms“/„0.2s“ ist eine Dauer, „cubic-bezier(…)“ bzw. vier Zahlen eine Kurve
  if (typeof value === "string" && /^\s*\d*\.?\d+\s*(ms|s)\s*$/i.test(value)) return "timing";
  if ((typeof value === "string" && /^\s*cubic-bezier\(/i.test(value)) || (Array.isArray(value) && parseEasing(value))) return "easing";
  if (parseNumber(value) !== undefined) return "number";
  if (typeof value === "string" || Array.isArray(value)) return "string";
  return isObj(value) ? "composite" : undefined;
}

function convert(kind: Variable["type"], value: unknown): unknown {
  switch (kind) {
    case "color": return parseColor(value);
    case "number": return parseNumber(value);
    case "timing": return parseTiming(value);
    case "easing": return parseEasing(value);
    case "boolean": return typeof value === "boolean" ? value : value === "true" ? true : value === "false" ? false : undefined;
    case "string": return Array.isArray(value) ? value.map(String).join(", ") : typeof value === "string" || typeof value === "number" ? String(value) : undefined;
  }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Tokens (JSON-Text oder geparstes Objekt) als Variablen-Änderungen für `doc` */
export function importTokens(doc: MoqliDocument, input: unknown, opts: TokenImportOptions): TokenImport {
  const warnings: string[] = [];
  let json = input;
  if (typeof input === "string") {
    try { json = JSON.parse(input); } catch (e) { return { variables: {}, collections: {}, created: 0, updated: 0, skipped: 0, warnings: [`Kein gültiges JSON: ${(e as Error).message}`] }; }
  }
  const tokens = collect(json, warnings);
  const out: TokenImport = { variables: {}, collections: {}, created: 0, updated: 0, skipped: 0, warnings };
  const colls = (): VariableCollection[] => [...Object.values(doc.variableCollections).filter((c) => !out.collections[c.id]), ...Object.values(out.collections)];
  const vars = (): Variable[] => [...Object.values(doc.variables).filter((v) => !out.variables[v.id]), ...Object.values(out.variables)];

  const collectionFor = (name: string, modeName: string | undefined): VariableCollection => {
    const found = colls().find((c) => sameName(c.name, name) && !c.library);
    if (found) return out.collections[found.id] ?? found;
    const id = `vc:${opts.newId()}`, mode = `vm:${opts.newId()}`;
    const c: VariableCollection = { id, name, modes: [{ id: mode, name: modeName ?? "Standard" }], defaultModeId: mode };
    out.collections[id] = c;
    return c;
  };
  const modeFor = (c: VariableCollection, name: string | undefined): string => {
    const def = c.defaultModeId ?? c.modes[0]!.id;
    if (!name) return def;
    const m = c.modes.find((x) => sameName(x.name, name));
    if (m) return m.id;
    const id = `vm:${opts.newId()}`;
    out.collections[c.id] = { ...c, modes: [...c.modes, { id, name }] };
    // vorhandene Variablen bekommen im neuen Mode den Wert des Standard-Modes
    for (const v of vars()) if (v.collectionId === c.id && v.valuesByMode[def] !== undefined) out.variables[v.id] = { ...v, valuesByMode: { ...v.valuesByMode, [id]: v.valuesByMode[def] } };
    return id;
  };

  // 1. Variablen anlegen bzw. finden, Rohwerte merken (Aliase erst, wenn alle Namen bekannt sind)
  const pending: { v: Variable; mode: string; raw: unknown; t: RawToken }[] = [];
  const byPath = new Map<string, Variable>();
  for (const t of tokens) {
    const name = typeof t.ext?.name === "string" && t.ext.name ? t.ext.name : t.path.join("/");
    const ref = aliasPath(t.value);
    let kind = kindOf(t.type, ref ? undefined : t.value);
    if (ref && !t.type) kind = undefined; // Typ kommt vom Ziel
    if (kind === "composite") { out.skipped++; warnings.push(`${name}: zusammengesetzter Token (${t.type ?? "Objekt"}) – übersprungen`); continue; }
    // gleiche Datei (IDs aus dem eigenen Export) vor gleichem Namen
    const own = t.ext?.collectionId ? doc.variableCollections[t.ext.collectionId] : undefined;
    const col = own && !opts.collection ? (out.collections[own.id] ?? own) : collectionFor(t.ext?.collection ?? opts.collection ?? "Tokens", opts.mode ?? t.ext?.defaultMode);
    const mode = modeFor(out.collections[col.id] ?? col, opts.mode ?? t.ext?.defaultMode);
    const byId = t.ext?.id ? (out.variables[t.ext.id] ?? doc.variables[t.ext.id]) : undefined;
    const existing = byId?.collectionId === col.id ? byId : vars().find((v) => v.collectionId === col.id && sameName(v.name, name));
    if (existing && kind && existing.type !== kind) { out.skipped++; warnings.push(`${name}: Typ ${kind} passt nicht zur vorhandenen Variable (${existing.type}) – übersprungen`); continue; }
    const v: Variable = existing ? { ...(out.variables[existing.id] ?? existing), valuesByMode: { ...(out.variables[existing.id] ?? existing).valuesByMode } } : { id: `v:${opts.newId()}`, name, collectionId: col.id, type: kind ?? "string", valuesByMode: {} };
    if (t.description) v.description = t.description;
    if (t.ext?.codeSyntax) v.codeSyntax = t.ext.codeSyntax;
    if (t.ext?.scopes) v.scopes = t.ext.scopes as VariableScope[];
    out.variables[v.id] = v;
    if (existing) out.updated++; else out.created++;
    byPath.set(t.group ? `${t.group}.${t.path.join(".")}` : t.path.join("."), v);
    pending.push({ v, mode, raw: t.value, t });
    for (const [mName, mVal] of Object.entries(t.ext?.modes ?? {})) pending.push({ v, mode: modeFor(out.collections[col.id] ?? col, mName), raw: mVal, t });
  }

  // 2. Werte setzen; Aliase auf importierte oder vorhandene Variablen
  const findTarget = (raw: string, from: Variable): Variable | undefined => {
    const path = raw.replace(/\.\$root$/, "");
    const hit = byPath.get(path);
    if (hit) return out.variables[hit.id];
    const name = path.split(".").join("/");
    const all = vars();
    return all.find((v) => v.collectionId === from.collectionId && sameName(v.name, name)) ?? all.find((v) => sameName(v.name, name));
  };
  const untyped = new Set(pending.filter((p) => !p.t.type && aliasPath(p.t.value) && !doc.variables[p.v.id]).map((p) => p.v.id));
  for (let round = 0; round < 2; round++) {
    for (const p of pending) {
      const v = out.variables[p.v.id]!;
      const ref = aliasPath(p.raw);
      if (ref) {
        const target = findTarget(ref, v);
        if (!target) { if (round === 1) warnings.push(`${v.name}: Alias {${ref}} nicht gefunden`); continue; }
        if (untyped.has(v.id)) v.type = target.type;
        if (target.type !== v.type) { if (round === 1) warnings.push(`${v.name}: Alias {${ref}} hat einen anderen Typ (${target.type})`); continue; }
        if (target.id === v.id) { if (round === 1) warnings.push(`${v.name}: verweist auf sich selbst`); continue; }
        v.valuesByMode[p.mode] = { alias: target.id };
      } else if (round === 0) {
        const val = convert(v.type, p.raw);
        if (val === undefined) { warnings.push(`${v.name}: Wert ${JSON.stringify(p.raw)} passt nicht zum Typ ${v.type}`); continue; }
        v.valuesByMode[p.mode] = val;
      }
    }
  }
  // Variablen ohne Wert im Standard-Mode: ersten vorhandenen Wert übernehmen bzw. verwerfen
  for (const v of Object.values(out.variables)) {
    const c = out.collections[v.collectionId] ?? doc.variableCollections[v.collectionId];
    if (!c) continue;
    const first = Object.values(v.valuesByMode)[0];
    if (first === undefined) { delete out.variables[v.id]; if (!doc.variables[v.id]) out.created--; else out.updated--; out.skipped++; continue; }
    for (const m of c.modes) if (v.valuesByMode[m.id] === undefined) v.valuesByMode[m.id] = v.valuesByMode[c.defaultModeId ?? c.modes[0]!.id] ?? first;
  }
  out.warnings = [...new Set(warnings)];
  return out;
}
