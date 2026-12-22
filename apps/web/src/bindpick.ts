/**
 * Reine Logik des Bindungs-Popovers (BindPopover.tsx): Variablen eines Typs für den Inspektor aufbereiten, Suche
 * (Groß-/Kleinschreibung und Umlaute egal: „grun“ und „gruen“ finden „Grün“), Gruppenbaum nach Collection und
 * Gruppenpfad („Farbe/Primär/500“ liegt in den Gruppen „Farbe“ › „Primär“), „Zuletzt verwendet“ je Typ im Browser.
 */
import { byCollectionAndPosition, defaultModes, easingLabel, formatTiming, resolveVariableBoolean, resolveVariableColor, resolveVariableEasing, resolveVariableNumber, resolveVariableString, resolveVariableTiming, resolveVariableValue, type Color, type ModeSelection, type MoqliDocument, type VariableScope } from "@moqli/model";

/** Typ der Variablen, die ein Feld annimmt */
export type BindKind = "color" | "number" | "string" | "boolean" | "timing" | "easing";

/** Variable im Bindungs-Popover */
export interface BindVariable {
  id: string;
  /** „Collection / Gruppe/Name“ (Titel, Chip-Hinweis) */
  name: string;
  /** Name der Collection (fehlt: aus `name` vor dem ersten „ / “) */
  collection?: string;
  /** Name in der Collection samt Gruppenpfad, z. B. „Farbe/Primär/500“ */
  path?: string;
  scopes?: VariableScope[];
  /** stammt aus einer Bibliothek */
  library?: boolean;
  /** Farbe im Standard-Mode (so wird sie gespeichert) */
  color?: Color;
  /** Farbe im Mode, der an der Ebene gilt (Farbmuster im Popover), falls abweichend */
  shown?: Color;
  value?: number | string | boolean;
  /** Wert als fertiger Text (Timing „300 ms“, Easing „Abbremsen“); sonst aus `value` */
  valueText?: string;
  /** veraltet: gekennzeichnet und in seiner Gruppe ans Ende sortiert */
  deprecated?: boolean;
}

/** Collection und Gruppenpfad einer Variable */
export function splitName(v: Pick<BindVariable, "name" | "collection" | "path">): { collection: string; path: string[] } {
  let collection = v.collection, path = v.path;
  if (collection === undefined || path === undefined) {
    const i = v.name.indexOf(" / ");
    collection ??= i >= 0 ? v.name.slice(0, i) : "";
    path ??= i >= 0 ? v.name.slice(i + 3) : v.name;
  }
  return { collection: collection.trim(), path: path.split("/").map((s) => s.trim()).filter(Boolean) };
}

/** Letzter Teil des Namens (ohne Collection und Gruppen) – für Chips und Zeilen */
export function leafName(v: Pick<BindVariable, "name" | "collection" | "path">): string {
  const p = splitName(v).path;
  return p[p.length - 1] ?? v.name;
}

/**
 * Text für die Suche vereinheitlichen: klein, ohne Akzente, Umlaute und ihre Umschreibung gleich (ä/ae → a, ö/oe → o,
 * ü/ue → u, ß/ss → s), Trenner („/“, „-“, „_“, „.“) als Leerzeichen.
 */
export function foldSearch(s: string): string {
  return s.toLowerCase()
    .replace(/ä|ae/g, "a").replace(/ö|oe/g, "o").replace(/ü|ue/g, "u").replace(/ß|ss/g, "s")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[/\-_.]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Passt die Variable zur Suche? Jedes Wort muss in Collection oder Name vorkommen */
export function matchesQuery(v: BindVariable, query: string): boolean {
  const q = foldSearch(query);
  if (!q) return true;
  const { collection, path } = splitName(v);
  const hay = foldSearch(`${collection} ${path.join(" ")}`);
  return q.split(" ").every((w) => hay.includes(w));
}

/** Zeile im Popover: Überschrift (Collection, Gruppe, „Zuletzt verwendet“) oder Variable */
export type BindRow =
  | { kind: "header"; key: string; label: string; depth: number; collapsed: boolean; count: number }
  | { kind: "var"; key: string; v: BindVariable; depth: number; label: string };

interface Tree { label: string; key: string; vars: BindVariable[]; groups: Map<string, Tree> }

const count = (t: Tree): number => t.vars.length + [...t.groups.values()].reduce((k, g) => k + count(g), 0);

/**
 * Zeilen des Popovers. Ohne Suche zuerst „Zuletzt verwendet“ (in dieser Reihenfolge, nur vorhandene), dann je
 * Collection ihr Gruppenbaum: Variablen ohne Gruppe zuerst, danach die Gruppen in der Reihenfolge ihres ersten
 * Auftretens. Zugeklappte Überschriften (`collapsed`, Schlüssel der Überschrift) verbergen ihren Inhalt. Mit Suche
 * nur die Treffer, alles aufgeklappt, ohne „Zuletzt verwendet“. Eine einzige Collection ohne Namen bekommt keine
 * Überschrift.
 */
export function bindRows(vars: BindVariable[], opts: { query?: string; recent?: string[]; collapsed?: ReadonlySet<string> } = {}): BindRow[] {
  const q = opts.query?.trim() ?? "";
  const list = q ? vars.filter((v) => matchesQuery(v, q)) : vars;
  const collapsed = q ? new Set<string>() : opts.collapsed ?? new Set<string>();
  const rows: BindRow[] = [];
  if (!q && opts.recent?.length) {
    const byId = new Map(vars.map((v) => [v.id, v]));
    const recent = opts.recent.map((id) => byId.get(id)).filter((v): v is BindVariable => !!v);
    if (recent.length) {
      const closed = collapsed.has("recent");
      rows.push({ kind: "header", key: "recent", label: "Zuletzt verwendet", depth: 0, collapsed: closed, count: recent.length });
      if (!closed) for (const v of recent) rows.push({ kind: "var", key: `recent:${v.id}`, v, depth: 1, label: splitName(v).path.join(" / ") || v.name });
    }
  }
  const roots = new Map<string, Tree>();
  for (const v of list) {
    const { collection, path } = splitName(v);
    let t: Tree | undefined = roots.get(collection);
    if (!t) { t = { label: collection, key: `c:${collection}`, vars: [], groups: new Map() }; roots.set(collection, t); }
    for (const g of path.slice(0, -1)) {
      let next: Tree | undefined = t.groups.get(g);
      if (!next) { next = { label: g, key: `${t.key}/${g}`, vars: [], groups: new Map() }; t.groups.set(g, next); }
      t = next;
    }
    t.vars.push(v);
  }
  const single = roots.size === 1 && !roots.keys().next().value;
  const walk = (t: Tree, depth: number) => {
    // veraltete Variablen ans Ende ihrer Gruppe (stabile Sortierung)
    const vs = t.vars.some((v) => v.deprecated) ? [...t.vars.filter((v) => !v.deprecated), ...t.vars.filter((v) => v.deprecated)] : t.vars;
    for (const v of vs) rows.push({ kind: "var", key: v.id, v, depth, label: leafName(v) });
    for (const g of t.groups.values()) {
      const closed = collapsed.has(g.key);
      rows.push({ kind: "header", key: g.key, label: g.label, depth, collapsed: closed, count: count(g) });
      if (!closed) walk(g, depth + 1);
    }
  };
  for (const t of roots.values()) {
    if (single) { walk(t, 0); continue; }
    const closed = collapsed.has(t.key);
    rows.push({ kind: "header", key: t.key, label: t.label || "Ohne Collection", depth: 0, collapsed: closed, count: count(t) });
    if (!closed) walk(t, 1);
  }
  return rows;
}

/** Nächste Variablenzeile ab `active` in Richtung `delta` (Überschriften werden übersprungen); bleibt am Rand stehen */
export function moveActive(rows: BindRow[], active: number, delta: number): number {
  const step = delta > 0 ? 1 : -1;
  let left = Math.abs(delta), i = active < 0 ? (step > 0 ? -1 : rows.length) : active, last = active;
  while (left > 0) {
    i += step;
    if (i < 0 || i >= rows.length) break;
    if (rows[i]!.kind === "var") { last = i; left--; }
  }
  return last;
}

/** Zeile, die beim Öffnen aktiv ist: die gebundene Variable (außerhalb von „Zuletzt verwendet“), sonst die erste */
export function initialActive(rows: BindRow[], current?: string): number {
  const at = current ? rows.findIndex((r) => r.kind === "var" && r.key === current) : -1;
  return at >= 0 ? at : rows.findIndex((r) => r.kind === "var");
}

/** Wert einer Variable kurz als Text (Zahlen gerundet, Wahrheitswerte als „wahr“/„falsch“) */
export function bindValueText(v: BindVariable): string {
  if (v.valueText !== undefined) return v.valueText;
  if (typeof v.value === "number") return String(Math.round(v.value * 100) / 100);
  if (typeof v.value === "boolean") return v.value ? "wahr" : "falsch";
  if (typeof v.value === "string") return v.value.length > 18 ? `${v.value.slice(0, 17)}…` : v.value;
  return "";
}

// ---- Zuletzt verwendet (je Typ, im Browser) ----

export const RECENT_MAX = 5;
const recentKey = (kind: BindKind) => `moqli.bind.recent.${kind}`;

/** Minimaler Speicher (localStorage oder Ersatz im Test) */
export interface RecentStore { getItem(key: string): string | null; setItem(key: string, value: string): void }
const browserStore = (): RecentStore | undefined => { try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; } };

/** Zuletzt gebundene Variablen dieses Typs (neueste zuerst); ohne Speicher leer */
export function readRecent(kind: BindKind, store: RecentStore | undefined = browserStore()): string[] {
  try {
    const raw = store?.getItem(recentKey(kind));
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string").slice(0, RECENT_MAX) : [];
  } catch { return []; }
}

/** Variable nach vorn holen (ohne Doppel, höchstens `RECENT_MAX`) und merken; gibt die neue Liste zurück */
export function rememberRecent(kind: BindKind, id: string, store: RecentStore | undefined = browserStore()): string[] {
  const next = [id, ...readRecent(kind, store).filter((x) => x !== id)].slice(0, RECENT_MAX);
  try { store?.setItem(recentKey(kind), JSON.stringify(next)); } catch { /* ohne Speicher (privates Fenster) */ }
  return next;
}

// ---- Variablen der Datei für den Inspektor ----

const isColor = (v: unknown): v is Color => !!v && typeof v === "object" && "r" in v && "g" in v && "b" in v;
const sameColor = (a: Color, b: Color) => Math.abs(a.r - b.r) < 1e-6 && Math.abs(a.g - b.g) < 1e-6 && Math.abs(a.b - b.b) < 1e-6 && Math.abs(a.a - b.a) < 1e-6;

/**
 * Variablen eines Typs, sortiert wie in der Variablenverwaltung, mit Collection, Gruppenpfad, Bibliotheksmerker und
 * Wert im Standard-Mode. Farben zeigen zusätzlich die Farbe im Mode der Ebene (`modes`, z. B. Dunkel), wenn er abweicht.
 * Variablen ohne auflösbaren Wert (Farbe, Zahl, Text) bleiben weg.
 */
export function bindVariables(doc: MoqliDocument, kind: BindKind, opts: { modes?: ModeSelection } = {}): BindVariable[] {
  const sel = opts.modes && Object.keys(opts.modes).length ? { ...defaultModes(doc), ...opts.modes } : undefined;
  return Object.values(doc.variables).filter((v) => v.type === kind).sort(byCollectionAndPosition(doc)).flatMap((v): BindVariable[] => {
    const c = doc.variableCollections[v.collectionId];
    const collection = (c?.name ?? "?").trim();
    const base: BindVariable = {
      id: v.id, name: `${collection} / ${v.name}`, collection, path: v.name,
      ...(v.scopes ? { scopes: v.scopes } : {}),
      ...(v.library || v.sourceLibrary || c?.library || c?.sourceLibrary ? { library: true } : {}),
      ...(v.deprecated ? { deprecated: true } : {}),
    };
    if (kind === "color") {
      const color = resolveVariableValue(doc, v.id);
      if (!isColor(color)) return [];
      const shown = sel ? resolveVariableColor(doc, v.id, sel) : undefined;
      return [{ ...base, color, ...(shown && !sameColor(shown, color) ? { shown } : {}) }];
    }
    if (kind === "number") { const x = resolveVariableNumber(doc, v.id); return x === undefined ? [] : [{ ...base, value: x }]; }
    if (kind === "string") { const x = resolveVariableString(doc, v.id); return x === undefined ? [] : [{ ...base, value: x }]; }
    if (kind === "timing") { const x = resolveVariableTiming(doc, v.id); return x === undefined ? [] : [{ ...base, value: x, valueText: formatTiming(x) }]; }
    if (kind === "easing") { const x = resolveVariableEasing(doc, v.id); return x === undefined ? [] : [{ ...base, valueText: easingLabel(x) }]; }
    const b = resolveVariableBoolean(doc, v.id);
    return [{ ...base, ...(b !== undefined ? { value: b } : {}) }];
  });
}
