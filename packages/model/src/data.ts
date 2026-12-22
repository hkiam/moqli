/**
 * Daten im Design: Datenquellen (JSON, CSV, Excel, REST, Microsoft Graph, von Hand) stehen in `doc.dataSources` als
 * Tabelle (Felder + Datensätze). Ebenen binden sich über `Node.data` an Felder:
 *
 * - Text: `field` (Wert) oder `template` („{Vorname} {Nachname}“), optional mit `format`
 * - Bild: `field` mit Bild-URL bzw. Asset-Hash → erste Bildfüllung (oder neue Füllung)
 * - Sichtbarkeit: `visibleField` (leer, 0, false, „nein“ → ausgeblendet)
 * - Instanz: `props` (Komponenten-Eigenschaft → Feld)
 * - Liste: `list` an einem Rahmen – das erste Kind ist die Vorlage, je weiterer Datensatz entsteht eine Kopie
 *   (`dataRow` markiert sie; beim nächsten Einsetzen werden sie neu erzeugt)
 * - Variablen: `Variable.data` setzt den Wert aus einem Datensatz (alle Modes)
 *
 * Gebundene Ebenen innerhalb einer Liste nehmen die Quelle der Liste und den Datensatz ihrer Zeile; außerhalb gilt die
 * eigene Quelle und `record` (Standard: erster Datensatz). `dataOps` erzeugt daraus Befehle für `planOps` (Text wird
 * dort neu gesetzt, Auto Layout zieht nach). Stress-Profile (lang, leer, viele, keine) prüfen das Layout mit
 * schwierigen Daten; `dataPreviewDocument` stellt die Profile nebeneinander und meldet Überläufe.
 */
import type { MoqliDocument, Node, NodeId, Variable } from "./index.ts";
import { buildChildIndex } from "./index.ts";
import { applyPlan, planOps, type Op, type OpPlan, type OpProps, type TextLayouter } from "./ops.ts";
import { findIssues, liveIndex, materializeCopy, type BreakpointIssue, type BreakpointTextLayouter } from "./breakpoints.ts";
import { addPaths, deleteNodes, fromYDoc, insertNodes, setTableEntries, updateNodes, type Y } from "./crdt.ts";
import { numberBindingChanges } from "./bindings.ts";
import { booleanBindingChanges } from "./responsive.ts";
import { affectedFilter, changedVariableEntries } from "./affectedvars.ts";

export type DataFieldType = "text" | "number" | "boolean" | "date" | "image";
export type DataValue = string | number | boolean | null;
export type DataRecord = Record<string, DataValue>;

export interface DataField { name: string; type: DataFieldType }

export interface DataSource {
  id: string;
  name: string;
  kind: "json" | "csv" | "excel" | "rest" | "graph" | "manual";
  fields: DataField[];
  records: DataRecord[];
  /** Herkunft zum Aktualisieren (URL, Tabellenblatt, JSON-Pfad, SharePoint-Liste) */
  origin?: { url?: string; sheet?: string; path?: string; site?: string; list?: string; fileName?: string };
  /** heruntergeladene Bilder: URL → Asset-Hash */
  images?: Record<string, string>;
  updatedAt: string;
}

export type DataFormat = "number" | "integer" | "currency" | "percent" | "date" | "datetime" | "upper" | "lower";

export interface DataBinding {
  /** Quelle (fehlt innerhalb einer Liste: die Quelle der Liste) */
  source?: string;
  /** Feld für Text bzw. Bild */
  field?: string;
  /** Textvorlage mit {Feld}-Platzhaltern (statt `field`) */
  template?: string;
  format?: DataFormat;
  /** Sichtbarkeit nach einem Feld */
  visibleField?: string;
  /** Instanzen: Komponenten-Eigenschaft (ID oder Name) → Feld */
  props?: Record<string, string>;
  /** Datensatz außerhalb von Listen (Standard 0) */
  record?: number;
  /** Rahmen als Liste: erstes Kind ist die Vorlage */
  list?: { limit?: number; offset?: number; sort?: { field: string; desc?: boolean }; filter?: { field: string; equals: DataValue } };
}

export type StressProfile = "lang" | "leer" | "viele" | "keine";
export const STRESS_PROFILES: StressProfile[] = ["lang", "leer", "viele", "keine"];
export const STRESS_LABEL: Record<StressProfile | "daten", string> = { daten: "Echte Daten", lang: "Lange Texte", leer: "Leere Werte", viele: "Viele Einträge", keine: "Keine Einträge" };

/** Höchstgrenzen, damit Dokumente handlich bleiben */
export const DATA_LIMITS = { records: 2000, fields: 200, rows: 500, valueLength: 10000 };

// ---------- Quellen ----------

export function dataSources(doc: MoqliDocument): DataSource[] {
  return Object.values(doc.dataSources ?? {}).sort((a, b) => a.name.localeCompare(b.name));
}

/** Quelle über ID oder Namen (Groß-/Kleinschreibung egal) */
export function findDataSource(doc: MoqliDocument, key: string): DataSource | undefined {
  const all = doc.dataSources ?? {};
  if (all[key]) return all[key];
  const k = key.trim().toLowerCase();
  return Object.values(all).find((s) => s.name.toLowerCase() === k);
}

const IMAGE_URL = /^(https?:\/\/\S+\.(png|jpe?g|gif|webp|svg)(\?\S*)?|data:image\/[a-z+]+;base64,.+)$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
/** Feld, dessen Name nach Bild klingt (Bild-URLs ohne Endung, z. B. aus APIs) */
const IMAGE_NAME = /(^|[_\s-])(bild|image|img|foto|photo|avatar|logo|picture|thumbnail|icon)s?($|[_\s-]|url)/i;

/** Feldtyp aus den Werten ableiten */
export function inferFieldType(name: string, values: DataValue[]): DataFieldType {
  const present = values.filter((v) => v !== null && v !== "");
  if (!present.length) return "text";
  if (present.every((v) => typeof v === "boolean")) return "boolean";
  if (present.every((v) => typeof v === "number")) return "number";
  const strings = present.filter((v): v is string => typeof v === "string");
  if (strings.length === present.length) {
    if (strings.every((s) => IMAGE_URL.test(s.trim()))) return "image";
    if (IMAGE_NAME.test(name) && strings.every((s) => /^https?:\/\//i.test(s.trim()))) return "image";
    if (strings.every((s) => ISO_DATE.test(s.trim()))) return "date";
  }
  return "text";
}

/** Rohwert (JSON, Zelle) in einen Datenwert umwandeln */
export function toDataValue(v: unknown): DataValue {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return v.length > DATA_LIMITS.valueLength ? v.slice(0, DATA_LIMITS.valueLength) : v;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  return JSON.stringify(v).slice(0, DATA_LIMITS.valueLength);
}

/**
 * Tabelle aus Objekten: verschachtelte Objekte werden zu Feldern mit Punkt („adresse.ort“), Felder in der Reihenfolge
 * ihres ersten Auftretens, Typen aus den Werten.
 */
export function tableFromObjects(rows: unknown[]): { fields: DataField[]; records: DataRecord[] } {
  const names: string[] = [];
  const seen = new Set<string>();
  const records: DataRecord[] = [];
  const flatten = (o: Record<string, unknown>, prefix: string, out: DataRecord, depth: number) => {
    for (const [k, v] of Object.entries(o)) {
      const name = prefix + k;
      if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && depth < 3) { flatten(v as Record<string, unknown>, `${name}.`, out, depth + 1); continue; }
      if (!seen.has(name)) { if (names.length >= DATA_LIMITS.fields) continue; seen.add(name); names.push(name); }
      out[name] = toDataValue(v);
    }
  };
  for (const r of rows.slice(0, DATA_LIMITS.records)) {
    const out: DataRecord = {};
    if (r && typeof r === "object" && !Array.isArray(r)) flatten(r as Record<string, unknown>, "", out, 0);
    else { if (!seen.has("Wert")) { seen.add("Wert"); names.push("Wert"); } out.Wert = toDataValue(r); }
    records.push(out);
  }
  for (const r of records) for (const n of names) if (!(n in r)) r[n] = null;
  return { fields: names.map((name) => ({ name, type: inferFieldType(name, records.map((r) => r[name] ?? null)) })), records };
}

/** Tabelle aus Zeilen mit Kopfzeile (CSV, Excel); Zahlen und Wahrheitswerte in Textzellen werden erkannt */
export function tableFromRows(rows: (string | number | boolean | null)[][], opts: { header?: boolean } = {}): { fields: DataField[]; records: DataRecord[] } {
  const nonEmpty = rows.filter((r) => r.some((c) => c !== null && c !== ""));
  if (!nonEmpty.length) return { fields: [], records: [] };
  const width = Math.min(DATA_LIMITS.fields, Math.max(...nonEmpty.map((r) => r.length)));
  const header = opts.header !== false;
  const names: string[] = [];
  for (let i = 0; i < width; i++) {
    const raw = header ? String(nonEmpty[0]![i] ?? "").trim() : "";
    let name = raw || `Spalte ${i + 1}`;
    for (let k = 2; names.includes(name); k++) name = `${raw || `Spalte ${i + 1}`} ${k}`;
    names.push(name);
  }
  const body = (header ? nonEmpty.slice(1) : nonEmpty).slice(0, DATA_LIMITS.records);
  const typed = (v: string | number | boolean | null | undefined): DataValue => {
    if (v === undefined || v === null) return null;
    if (typeof v !== "string") return toDataValue(v);
    const s = v.trim();
    if (s === "") return "";
    if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(s) && !/^-?0\d/.test(s)) return Number(s);
    if (/^-?\d{1,3}(\.\d{3})*(,\d+)?$|^-?\d+,\d+$/.test(s) && s.includes(",")) return Number(s.replace(/\./g, "").replace(",", "."));
    return toDataValue(v);
  };
  const records = body.map((r) => Object.fromEntries(names.map((n, i) => [n, typed(r[i])])) as DataRecord);
  // Spalten nur aus ja/nein, true/false, wahr/falsch werden Wahrheitswerte
  const YES = /^(true|wahr|ja|yes)$/i, NO = /^(false|falsch|nein|no)$/i;
  for (const n of names) {
    const vals = records.map((r) => r[n]).filter((v) => v !== null && v !== "");
    if (vals.length && vals.every((v) => typeof v === "boolean" || (typeof v === "string" && (YES.test(v.trim()) || NO.test(v.trim()))))) {
      for (const r of records) { const v = r[n]; if (typeof v === "string") r[n] = v.trim() === "" ? null : YES.test(v.trim()); }
    }
  }
  // Spalten mit gemischten Zahlen und Texten bleiben Text (z. B. Postleitzahlen mit Buchstaben)
  for (const n of names) {
    const vals = records.map((r) => r[n]);
    if (vals.some((v) => typeof v === "number") && vals.some((v) => typeof v === "string" && v !== "")) for (const r of records) if (typeof r[n] === "number") r[n] = String(r[n]);
  }
  return { fields: names.map((name) => ({ name, type: inferFieldType(name, records.map((r) => r[name] ?? null)) })), records };
}

/** Neue bzw. ersetzte Quelle mit geprüften Grenzen */
export function makeDataSource(id: string, name: string, kind: DataSource["kind"], table: { fields: DataField[]; records: DataRecord[] }, origin?: DataSource["origin"], now = new Date()): DataSource {
  return {
    id, name: name.trim() || "Daten", kind,
    fields: table.fields.slice(0, DATA_LIMITS.fields),
    records: table.records.slice(0, DATA_LIMITS.records),
    ...(origin && Object.keys(origin).length ? { origin } : {}),
    updatedAt: now.toISOString(),
  };
}

// ---------- Werte ----------

export function isTruthy(v: DataValue | undefined): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  const s = v.trim().toLowerCase();
  return s !== "" && !["0", "false", "falsch", "nein", "no", "aus", "off"].includes(s);
}

/** Wert für die Anzeige (deutsche Zahlen- und Datumsformate) */
export function formatDataValue(v: DataValue | undefined, format?: DataFormat, locale = "de-DE"): string {
  if (v === null || v === undefined) return "";
  try {
    if (format === "upper") return String(v).toLocaleUpperCase(locale);
    if (format === "lower") return String(v).toLocaleLowerCase(locale);
    if (format === "date" || format === "datetime") {
      const d = new Date(typeof v === "number" ? v : String(v));
      if (Number.isNaN(d.getTime())) return String(v);
      return format === "date" ? d.toLocaleDateString(locale, { timeZone: "UTC" }) : d.toLocaleString(locale, { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" });
    }
    if (format) {
      const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
      if (!Number.isFinite(n)) return String(v);
      if (format === "integer") return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(n);
      if (format === "currency") return new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }).format(n);
      if (format === "percent") return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(n > 1 ? n / 100 : n);
      return new Intl.NumberFormat(locale).format(n);
    }
  } catch { /* Format nicht verfügbar */ }
  if (typeof v === "boolean") return v ? "Ja" : "Nein";
  if (typeof v === "number") return new Intl.NumberFormat(locale).format(v);
  return v;
}

/** Felder in einer Textvorlage */
export function templateFields(template: string): string[] {
  return [...template.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]!.trim());
}

/** Text einer Bindung für einen Datensatz (undefined: keine Textbindung) */
export function boundText(b: DataBinding, record: DataRecord | undefined): string | undefined {
  if (b.template !== undefined) return b.template.replace(/\{([^{}]+)\}/g, (_, f: string) => formatDataValue(record?.[f.trim()], b.format));
  if (b.field !== undefined) return formatDataValue(record?.[b.field], b.format);
  return undefined;
}

/** Asset-Hash für einen Bildwert (Hash direkt oder heruntergeladene URL) */
export function imageHashFor(doc: MoqliDocument, source: DataSource | undefined, v: DataValue | undefined): string | undefined {
  if (typeof v !== "string" || !v.trim()) return undefined;
  const s = v.trim();
  if (/^[0-9a-f]{40}$/i.test(s) && doc.assets[s.toLowerCase()]) return s.toLowerCase();
  const h = source?.images?.[s];
  return h && doc.assets[h] ? h : undefined;
}

/** Bild-URLs einer Quelle, die noch nicht heruntergeladen sind */
export function pendingImageUrls(source: DataSource): string[] {
  const out = new Set<string>();
  for (const f of source.fields) if (f.type === "image") for (const r of source.records) {
    const v = r[f.name];
    if (typeof v === "string" && /^(https?:|data:image\/)/i.test(v.trim()) && !source.images?.[v.trim()]) out.add(v.trim());
  }
  return [...out];
}

/** Datensätze einer Liste (Filter, Sortierung, Ausschnitt) */
export function listRecords(source: DataSource, list: NonNullable<DataBinding["list"]>, records = source.records): DataRecord[] {
  let out = records;
  if (list.filter) { const f = list.filter; out = out.filter((r) => String(r[f.field] ?? "") === String(f.equals ?? "")); }
  if (list.sort) {
    const { field, desc } = list.sort;
    const coll = new Intl.Collator("de", { numeric: true, sensitivity: "base" });
    out = [...out].sort((a, b) => {
      const x = a[field] ?? null, y = b[field] ?? null;
      const c = x === null ? (y === null ? 0 : 1) : y === null ? -1 : typeof x === "number" && typeof y === "number" ? x - y : coll.compare(String(x), String(y));
      return desc ? -c : c;
    });
  }
  const off = Math.max(0, list.offset ?? 0);
  return out.slice(off, off + Math.min(DATA_LIMITS.rows, list.limit ?? DATA_LIMITS.rows));
}

// ---------- Stress-Profile ----------

/** Datensätze, die das Layout an seine Grenzen bringen */
export function stressRecords(source: DataSource, profile: StressProfile): DataRecord[] {
  const base = source.records.length ? source.records : [Object.fromEntries(source.fields.map((f) => [f.name, null]))];
  if (profile === "keine") return [];
  if (profile === "viele") {
    const out: DataRecord[] = [];
    for (let i = 0; out.length < Math.max(50, base.length); i++) out.push(base[i % base.length]!);
    return out;
  }
  if (profile === "leer") return base.map((r) => Object.fromEntries(source.fields.map((f) => [f.name, f.type === "number" ? null : f.type === "boolean" ? false : f.type === "image" ? (r[f.name] ?? null) : ""])) as DataRecord);
  // lang: längster Wert je Feld, verdreifacht; große Zahlen
  const longest = new Map<string, string>();
  for (const f of source.fields) for (const r of source.records) { const s = String(r[f.name] ?? ""); if (s.length > (longest.get(f.name)?.length ?? 0)) longest.set(f.name, s); }
  return base.map((r) => Object.fromEntries(source.fields.map((f) => {
    if (f.type === "number") return [f.name, 1234567.89];
    if (f.type === "text") { const s = longest.get(f.name) || "Ein ungewöhnlich langer Beispieltext"; return [f.name, `${s} ${s} ${s}`.slice(0, 600)]; }
    if (f.type === "date") return [f.name, "2026-12-31T23:59:00Z"];
    return [f.name, r[f.name] ?? null];
  })) as DataRecord);
}

// ---------- Bindungen ----------

/** Ebenen mit Datenbindung (für Listen und Prüfungen) */
export function boundNodes(doc: MoqliDocument, rootId?: NodeId, children?: Map<NodeId, Node[]>): Node[] {
  if (!rootId) return Object.values(doc.nodes).filter((n) => n.data && !inDataRow(doc, n));
  const index = children ?? buildChildIndex(doc);
  const out: Node[] = [];
  const walk = (id: NodeId) => { const n = doc.nodes[id]; if (!n || n.dataRow) return; if (n.data) out.push(n); for (const c of index.get(id) ?? []) walk(c.id); };
  walk(rootId);
  return out;
}

/** Felder, die eine Bindung liest */
export function bindingFields(b: DataBinding): string[] {
  return [...(b.field ? [b.field] : []), ...(b.template ? templateFields(b.template) : []), ...(b.visibleField ? [b.visibleField] : []), ...Object.values(b.props ?? {})];
}

export interface DataIssue { nodeId: NodeId; name: string; message: string }

/** Bindungen, deren Quelle oder Felder fehlen, und Listen ohne Vorlage */
export function checkDataBindings(doc: MoqliDocument, children?: Map<NodeId, Node[]>): DataIssue[] {
  const index = children ?? buildChildIndex(doc);
  const out: DataIssue[] = [];
  for (const n of Object.values(doc.nodes)) {
    if (!n.data || inDataRow(doc, n)) continue;
    const src = sourceFor(doc, n);
    if (!src) { out.push({ nodeId: n.id, name: n.name, message: n.data.source ? `Datenquelle ${n.data.source} fehlt` : "Keine Datenquelle (weder an der Ebene noch an einer Liste darüber)" }); continue; }
    const names = new Set(src.fields.map((f) => f.name));
    for (const f of bindingFields(n.data)) if (!names.has(f)) out.push({ nodeId: n.id, name: n.name, message: `Feld „${f}“ fehlt in ${src.name}` });
    if (n.data.list && !(index.get(n.id) ?? []).some((c) => !c.dataRow)) out.push({ nodeId: n.id, name: n.name, message: "Liste ohne Vorlage (erstes Kind fehlt)" });
    if (n.data.list?.sort && !names.has(n.data.list.sort.field)) out.push({ nodeId: n.id, name: n.name, message: `Sortierfeld „${n.data.list.sort.field}“ fehlt in ${src.name}` });
  }
  return out;
}

/** Liegt die Ebene in einer erzeugten Listenzeile? (wird beim nächsten Einsetzen ersetzt) */
export function inDataRow(doc: MoqliDocument, n: Node): boolean {
  for (let p: Node | undefined = n; p; p = p.parentId ? doc.nodes[p.parentId] : undefined) if (p.dataRow) return true;
  return false;
}

/** Nächste Liste über einer Ebene (ohne die Ebene selbst) */
function listAbove(doc: MoqliDocument, n: Node): Node | undefined {
  for (let p = n.parentId ? doc.nodes[n.parentId] : undefined; p; p = p.parentId ? doc.nodes[p.parentId] : undefined) if (p.data?.list) return p;
  return undefined;
}

/** Quelle einer Ebene: eigene, sonst die der Liste darüber */
export function sourceFor(doc: MoqliDocument, n: Node): DataSource | undefined {
  if (n.data?.source) return findDataSource(doc, n.data.source);
  const l = listAbove(doc, n);
  return l?.data?.source ? findDataSource(doc, l.data.source) : undefined;
}

export interface DataOpsOptions {
  /** nur unterhalb dieser Ebene (Standard: ganzes Dokument) */
  rootId?: NodeId;
  /** Datensätze je Quelle ersetzen (Stress-Profile, Vorschau) */
  records?: (source: DataSource) => DataRecord[];
  children?: Map<NodeId, Node[]>;
}

export interface DataOpsResult {
  ops: Op[];
  /** Variablen mit neuen Werten (Variable.data) */
  variables: Record<string, Variable>;
  /** gebundene Ebenen und erzeugte Zeilen */
  stats: { lists: number; rows: number; bound: number };
}

/** Eigenschaften für eine gebundene Ebene aus einem Datensatz */
function bindingProps(doc: MoqliDocument, n: Node, b: DataBinding, src: DataSource, record: DataRecord | undefined): OpProps {
  const p: OpProps = {};
  if (b.visibleField) p.visible = isTruthy(record?.[b.visibleField]);
  const field = b.field ? src.fields.find((f) => f.name === b.field) : undefined;
  if (field?.type === "image" || (b.field && n.type !== "text" && n.type !== "instance")) {
    const h = imageHashFor(doc, src, record?.[b.field!]);
    if (h) p.imageHash = h;
  } else if (n.type === "text") {
    const t = boundText(b, record);
    if (t !== undefined) p.text = t;
  }
  if (b.props && n.type === "instance") {
    p.properties = {};
    for (const [prop, f] of Object.entries(b.props)) {
      const v = record?.[f];
      p.properties[prop] = typeof v === "boolean" ? v : formatDataValue(v);
    }
  }
  return p;
}

/** Bool-Eigenschaften brauchen Bool-Werte: Komponenten-Eigenschaften nach Typ angleichen */
function fixPropTypes(doc: MoqliDocument, n: Node, p: OpProps): OpProps {
  if (!p.properties || n.type !== "instance" || !n.component) return p;
  const comp = doc.nodes[n.component.componentId];
  const set = comp?.parentId ? doc.nodes[comp.parentId] : undefined;
  const defs = [...(comp?.componentProps ?? []), ...(set?.type === "component-set" ? set.componentProps ?? [] : [])];
  const norm = (s: string) => s.replace(/^[^\p{L}\p{N}]+/u, "").replace(/#.*$/, "").trim().toLowerCase();
  const out: NonNullable<OpProps["properties"]> = {};
  for (const [k, v] of Object.entries(p.properties)) {
    const d = defs.find((x) => x.id === k) ?? defs.find((x) => norm(x.name) === norm(k));
    if (typeof v === "object") { if (d?.type === "instance-swap") out[k] = v; continue; }
    if (d?.type === "boolean") out[k] = typeof v === "boolean" ? v : isTruthy(v);
    else if (d?.type === "text") out[k] = String(v);
    // Instance-Swap aus Daten: Komponentenname als Text
    else if (d?.type === "instance-swap" && typeof v === "string" && v) out[k] = v;
  }
  return Object.keys(out).length ? { ...p, properties: out } : (({ properties: _p, ...rest }) => rest)(p);
}

/**
 * Befehle, die die Daten ins Design übernehmen: alte Listenzeilen löschen, Vorlage mit dem ersten Datensatz füllen,
 * je weiterem Datensatz eine Kopie der Vorlage; gebundene Ebenen außerhalb von Listen mit ihrem Datensatz.
 */
export function dataOps(doc: MoqliDocument, opts: DataOpsOptions = {}): DataOpsResult {
  const index = opts.children ?? buildChildIndex(doc);
  const ops: Op[] = [];
  const stats = { lists: 0, rows: 0, bound: 0 };
  const recordsOf = (s: DataSource) => (opts.records ? opts.records(s) : s.records);
  const scope = new Set<NodeId>();
  if (opts.rootId) { const walk = (id: NodeId) => { scope.add(id); for (const c of index.get(id) ?? []) walk(c.id); }; walk(opts.rootId); }
  const inScope = (id: NodeId) => !opts.rootId || scope.has(id);

  // Ebenen einer Vorlage, die zur Liste gehören (verschachtelte Listen bleiben außen vor)
  const templateNodes = (templateId: NodeId): Node[] => {
    const out: Node[] = [];
    const walk = (id: NodeId) => { const n = doc.nodes[id]; if (!n || n.dataRow) return; out.push(n); if (n.data?.list && id !== templateId) return; for (const c of index.get(id) ?? []) walk(c.id); };
    walk(templateId);
    return out;
  };
  const handledInList = new Set<NodeId>();
  const lists = Object.values(doc.nodes).filter((n) => n.data?.list && inScope(n.id) && !inDataRow(doc, n));
  // äußere Listen zuerst nicht nötig: verschachtelte Listen innerhalb einer Vorlage werden nicht vervielfacht
  for (const l of lists) {
    if (listAbove(doc, l)) { handledInList.add(l.id); continue; }
    const src = l.data!.source ? findDataSource(doc, l.data!.source) : undefined;
    if (!src) continue;
    const kids = index.get(l.id) ?? [];
    const template = kids.find((k) => !k.dataRow);
    if (!template) continue;
    stats.lists++;
    for (const k of kids) if (k.dataRow) ops.push({ op: "delete", id: k.id });
    const recs = listRecords(src, l.data!.list!, recordsOf(src));
    const nodes = templateNodes(template.id);
    for (const n of nodes) handledInList.add(n.id);
    const propsFor = (n: Node, rec: DataRecord | undefined) => {
      const own = n.data && (!n.data.source || n.data.source === src.id || findDataSource(doc, n.data.source)?.id === src.id) ? n.data : undefined;
      if (!own || own.list) return {};
      stats.bound++;
      return fixPropTypes(doc, n, bindingProps(doc, n, own, src, rec));
    };
    // Vorlage: erster Datensatz (ohne Datensätze ausblenden)
    for (const n of nodes) {
      const p: OpProps = { ...propsFor(n, recs[0]) };
      if (n.id === template.id) { if (!recs.length) p.visible = false; else if (!template.visible && !n.data?.visibleField) p.visible = true; }
      if (Object.keys(p).length) ops.push({ op: "update", id: n.id, props: p });
    }
    const at = kids.filter((k) => !k.dataRow).indexOf(template);
    recs.slice(1).forEach((rec, i) => {
      const ref = `data:${l.id}:${i + 1}`;
      ops.push({ op: "clone", ref, id: template.id, parent: l.id, index: at + 1 + i, props: { dataRow: l.id } });
      stats.rows++;
      for (const n of nodes) {
        const p = propsFor(n, rec);
        if (!Object.keys(p).length) continue;
        ops.push({ op: "update", id: n.id === template.id ? `$${ref}` : `$${ref}/${n.id}`, props: p });
      }
    });
  }

  // gebundene Ebenen außerhalb von Listen
  for (const n of Object.values(doc.nodes)) {
    if (!n.data || n.data.list || handledInList.has(n.id) || !inScope(n.id) || inDataRow(doc, n)) continue;
    const src = sourceFor(doc, n);
    if (!src) continue;
    const recs = recordsOf(src);
    const p = fixPropTypes(doc, n, bindingProps(doc, n, n.data, src, recs[Math.max(0, n.data.record ?? 0)]));
    if (!Object.keys(p).length) continue;
    stats.bound++;
    ops.push({ op: "update", id: n.id, props: p });
  }

  // Variablen
  const variables: Record<string, Variable> = {};
  if (!opts.rootId) for (const v of Object.values(doc.variables)) {
    if (!v.data) continue;
    const src = findDataSource(doc, v.data.source);
    if (!src) continue;
    const raw = recordsOf(src)[Math.max(0, v.data.record ?? 0)]?.[v.data.field];
    const val = v.type === "number" ? (typeof raw === "number" ? raw : Number(String(raw ?? "").replace(",", "."))) : v.type === "boolean" ? isTruthy(raw) : v.type === "string" ? formatDataValue(raw, v.data.format) : undefined;
    if (val === undefined || (typeof val === "number" && !Number.isFinite(val))) continue;
    const values = Object.fromEntries(Object.keys(v.valuesByMode).map((m) => [m, val]));
    if (JSON.stringify(values) !== JSON.stringify(v.valuesByMode)) variables[v.id] = { ...v, valuesByMode: values };
  }
  return { ops, variables, stats };
}

/** Liste an einem Rahmen anlegen bzw. ändern (Bindung als Teiländerung des Knotens) */
export function dataBindingPatch(n: Node, binding: DataBinding | null): Partial<Node> {
  if (!binding) return { data: undefined };
  // leere Angaben weglassen (eine leere Liste `{}` bleibt: alle Datensätze)
  const clean = Object.fromEntries(Object.entries(binding).filter(([k, v]) => v !== undefined && v !== "" && (k === "list" || !(typeof v === "object" && v !== null && !Array.isArray(v) && !Object.keys(v).length)))) as DataBinding;
  if (clean.list && !(n.type === "frame" || n.type === "component" || n.type === "instance")) delete clean.list;
  return { data: Object.keys(clean).length ? clean : undefined };
}

/** Daten einsetzen, vorab geplant: was `applyDataWrite` schreibt und welche Knoten es dabei anfasst */
export interface DataWritePlan {
  res: DataOpsResult;
  plan: OpPlan;
  /** an Variablen gebundene Werte, die nach dem Schreiben der Variablen nachziehen (auch auf anderen Seiten) */
  bindings: Record<NodeId, Partial<Node>>;
  /** angefasste Knoten: gelöschte, geänderte, Eltern neuer Knoten und nachgezogene (seitenweise: welche Seiten laden) */
  nodes: Set<NodeId>;
}

/** Stand nach dem Schreiben eines Plans wie in `applyDataWrite` (Löschen samt Teilbaum, Einfügen, Ändern, Variablen) */
function documentAfter(doc: MoqliDocument, plan: OpPlan, variables: Record<string, Variable>): MoqliDocument {
  const nodes = { ...doc.nodes };
  if (plan.deleted.length) {
    const kids = buildChildIndex(doc);
    const stack = [...plan.deleted];
    while (stack.length) { const id = stack.pop()!; if (!(id in nodes)) continue; delete nodes[id]; for (const c of kids.get(id) ?? []) stack.push(c.id); }
  }
  for (const n of plan.created) if (!doc.nodes[n.id]) nodes[n.id] = n;
  for (const [id, p] of Object.entries(plan.updated)) if (doc.nodes[id] && !plan.deleted.includes(id) && nodes[id]) nodes[id] = { ...nodes[id]!, ...p };
  return { ...doc, nodes, paths: { ...doc.paths, ...plan.paths }, variables: { ...doc.variables, ...variables } };
}

/**
 * Daten einsetzen planen (gegen das ganze Dokument): Befehle, Text neu setzen, Auto Layout und die Werte gebundener
 * Ebenen nach neuen Variablenwerten. Wirft OpError, wenn ein Befehl nicht passt.
 */
export function planDataWrite(doc: MoqliDocument, opts: { newId(): NodeId; layoutText?: TextLayouter; rootId?: NodeId }): DataWritePlan {
  const res = dataOps(doc, opts.rootId ? { rootId: opts.rootId } : {});
  const plan = planOps(doc, res.ops, { newId: opts.newId, ...(opts.layoutText ? { layoutText: opts.layoutText } : {}) });
  let bindings: Record<NodeId, Partial<Node>> = {};
  if (Object.keys(res.variables).length) {
    const next = documentAfter(doc, plan, res.variables);
    // nur Bindungen an tatsächlich geänderte Variablen (Strang Y)
    const vars = affectedFilter(next, changedVariableEntries(doc, next, { variables: Object.keys(res.variables), collections: [] }));
    bindings = numberBindingChanges(next, undefined, vars);
    for (const [id, p] of Object.entries(booleanBindingChanges(next, undefined, vars))) bindings[id] = { ...bindings[id], ...p };
  }
  const nodes = new Set<NodeId>([...plan.deleted, ...Object.keys(plan.updated), ...Object.keys(bindings)]);
  const created = new Map(plan.created.map((n) => [n.id, n]));
  for (const n of plan.created) {
    let par = n.parentId;
    for (let i = 0; par && created.has(par) && i < 10_000; i++) par = created.get(par)!.parentId;
    if (par) nodes.add(par);
  }
  return { res, plan, bindings, nodes };
}

/** Stand nach `applyDataWrite` als Dokument (ohne Y.Doc) – z. B. für Antworten, wenn nur ein Teil geschrieben wird */
export function documentAfterDataWrite(doc: MoqliDocument, w: DataWritePlan): MoqliDocument {
  const out = documentAfter(doc, w.plan, w.res.variables);
  for (const [id, p] of Object.entries(w.bindings)) if (out.nodes[id]) out.nodes[id] = { ...out.nodes[id]!, ...p };
  return out;
}

/** Geplantes Einsetzen schreiben (eine Transaktion); `doc` ist der Stand, gegen den geplant wurde */
export function applyDataWrite(yd: Y.Doc, doc: MoqliDocument, w: DataWritePlan, origin: unknown = "local"): DataOpsResult["stats"] & { variables: number; created: number; deleted: number } {
  const { res, plan } = w;
  yd.transact(() => {
    addPaths(yd, plan.paths, origin);
    if (plan.deleted.length) deleteNodes(yd, doc, plan.deleted, origin);
    insertNodes(yd, plan.created.filter((n) => !doc.nodes[n.id]), origin);
    updateNodes(yd, Object.fromEntries(Object.entries(plan.updated).filter(([id]) => doc.nodes[id] && !plan.deleted.includes(id))), origin);
    if (Object.keys(res.variables).length) {
      setTableEntries(yd, "variables", res.variables, origin);
      if (Object.keys(w.bindings).length) updateNodes(yd, w.bindings, origin);
    }
  }, origin);
  return { ...res.stats, variables: Object.keys(res.variables).length, created: plan.created.length, deleted: plan.deleted.length };
}

/**
 * Daten ins Live-Dokument schreiben (eine Transaktion): Befehle planen (Text neu setzen, Auto Layout), Knoten und
 * Variablen schreiben, an Variablen gebundene Werte nachziehen. Wirft OpError, wenn ein Befehl nicht passt.
 */
export function writeDataToYDoc(yd: Y.Doc, opts: { newId(): NodeId; layoutText?: TextLayouter; rootId?: NodeId; origin?: unknown }): DataOpsResult["stats"] & { variables: number; created: number; deleted: number } {
  const doc = fromYDoc(yd);
  return applyDataWrite(yd, doc, planDataWrite(doc, opts), opts.origin ?? "local");
}

// ---------- Vorschau mit Stress-Profilen ----------

export const DATA_PAGE = "dp:page";
const GAP = 120;

export interface DataPreviewFrame {
  profile: StressProfile | "daten";
  rootId: NodeId;
  x: number; width: number; height: number;
  issues: BreakpointIssue[];
  rows: number;
}

export interface DataPreviewDocument { doc: MoqliDocument; pageId: NodeId; frames: DataPreviewFrame[] }

/**
 * Frame mit echten Daten und den gewählten Stress-Profilen nebeneinander: Daten eingesetzt, Texte neu gesetzt,
 * Auto Layout nachgezogen. Gemeldet werden Überläufe und abgeschnittene Texte, die es mit echten Daten nicht gibt.
 */
export function dataPreviewDocument(doc: MoqliDocument, frameId: NodeId, profiles: (StressProfile | "daten")[], layoutText?: BreakpointTextLayouter, opts: { children?: Map<NodeId, Node[]> } = {}): DataPreviewDocument | undefined {
  const frame = doc.nodes[frameId];
  const docNode = doc.nodes[doc.rootId];
  if (!frame || !docNode) return undefined;
  const index = opts.children ?? buildChildIndex(doc);
  const pageNode = Object.values(doc.nodes).find((n) => n.type === "page")!;
  const nodes: Record<NodeId, Node> = {
    [doc.rootId]: docNode,
    [DATA_PAGE]: { ...pageNode, id: DATA_PAGE, name: "Daten", parentId: doc.rootId, position: "a" },
  };
  const work: MoqliDocument = { ...doc, nodes, paths: { ...doc.paths } };
  const all: (StressProfile | "daten")[] = ["daten", ...profiles.filter((p) => p !== "daten")];
  // Ausgangslage ohne Daten: Überläufe, die es im Entwurf schon gibt, nicht melden
  const basePrefix = "dpb:";
  const baseNodes = materializeCopy(doc, frameId, index, basePrefix, DATA_PAGE, 0);
  const baseDoc: MoqliDocument = { ...work, nodes: { ...nodes, ...baseNodes } };
  const baseHeights = new Map<NodeId, number>();
  if (layoutText) for (const n of Object.values(baseNodes)) if (n.text?.autoResize === "none") { const r = layoutText(n); if (r?.contentHeight !== undefined) baseHeights.set(n.id, r.contentHeight); }
  const baseIssues = new Set(findIssues(baseDoc, basePrefix + frameId, basePrefix, baseHeights, buildChildIndex(baseDoc)).map((is) => `${is.kind}|${is.address}`));
  /** gleiche Meldung vieler Zeilen zusammenfassen */
  const collapse = (list: BreakpointIssue[]) => {
    const seen = new Map<string, { issue: BreakpointIssue; n: number }>();
    for (const is of list) { const k = `${is.kind}|${is.name}`; const e = seen.get(k); if (e) e.n++; else seen.set(k, { issue: is, n: 1 }); }
    return [...seen.values()].map(({ issue, n }) => (n > 1 ? { ...issue, name: `${issue.name} (${n}×)` } : issue));
  };
  const frames: DataPreviewFrame[] = [];
  let x = 0;
  all.forEach((profile, i) => {
    const heights = new Map<NodeId, number>(), missing = new Map<NodeId, number>();
    const lay: TextLayouter | undefined = layoutText ? (n) => {
      const r = layoutText(n);
      if (r?.contentHeight !== undefined && n.text?.autoResize === "none") heights.set(n.id, r.contentHeight); else heights.delete(n.id);
      if (r?.missing) missing.set(n.id, r.missing); else missing.delete(n.id);
      return r;
    } : undefined;
    const res = dataOps(doc, { rootId: frameId, children: index, ...(profile === "daten" ? {} : { records: (s) => stressRecords(s, profile) }) });
    let k = 0;
    let d2 = doc;
    try {
      const plan = planOps(doc, res.ops, { newId: () => `dpn${i}_${k++}`, ...(lay ? { layoutText: lay } : {}) });
      d2 = applyPlan(doc, plan);
    } catch { /* Befehle passen nicht (z. B. Eigenschaft fehlt): ohne Daten zeigen */ }
    const prefix = `dp${i}:`;
    const copy = materializeCopy(d2, frameId, buildChildIndex(d2), prefix, DATA_PAGE, x);
    Object.assign(nodes, copy);
    Object.assign(work.paths, d2.paths);
    const h = new Map<NodeId, number>(), m = new Map<NodeId, number>();
    for (const [id, v] of heights) if (copy[prefix + id]) h.set(prefix + id, v);
    for (const [id, v] of missing) if (copy[prefix + id]) m.set(prefix + id, v);
    const rootId = prefix + frameId;
    const found = findIssues(work, rootId, prefix, h, liveIndex(work), m);
    const issues = collapse(found.filter((is) => !baseIssues.has(`${is.kind}|${is.address}`)));
    // Stress-Profile: nur, was es mit echten Daten noch nicht gibt
    if (profile === "daten") for (const is of found) baseIssues.add(`${is.kind}|${is.address}`);
    const r = nodes[rootId]!;
    frames.push({ profile, rootId, x, width: r.size.x, height: r.size.y, issues, rows: res.stats.rows + res.stats.lists });
    x += r.size.x + GAP;
  });
  return { doc: work, pageId: DATA_PAGE, frames };
}
