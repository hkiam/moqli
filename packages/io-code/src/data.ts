/**
 * Datenquellen einlesen: CSV (Trennzeichen erkannt, Anführungszeichen, BOM), JSON (erste Liste von Objekten bzw.
 * Pfad wie „data.items“), Excel (.xlsx: Tabellenblätter, geteilte Texte, Zahlen, Wahrheitswerte, Datumsformate).
 * Ergebnis ist eine Tabelle aus Feldern und Datensätzen für `makeDataSource`.
 */
import { unzipSync, strFromU8 } from "fflate";
import { tableFromObjects, tableFromRows, type DataField, type DataRecord } from "@moqli/model";

export interface DataTable { fields: DataField[]; records: DataRecord[] }

// ---------- CSV ----------

/** Trennzeichen raten: das Zeichen, das in den ersten Zeilen am gleichmäßigsten vorkommt */
export function detectDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 10);
  let best = ",", score = -1;
  for (const d of [",", ";", "\t", "|"]) {
    const counts = lines.map((l) => { let n = 0, q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === d && !q) n++; } return n; });
    if (!counts.length || counts[0] === 0) continue;
    const same = counts.filter((c) => c === counts[0]).length;
    const s = same * 100 + counts[0]!;
    if (s > score) { score = s; best = d; }
  }
  return best;
}

export function parseCsvRows(text: string, delimiter = detectDelimiter(text)): string[][] {
  const s = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"' && cell === "") q = true;
    else if (ch === delimiter) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function parseCsv(text: string, opts: { delimiter?: string; header?: boolean } = {}): DataTable {
  return tableFromRows(parseCsvRows(text, opts.delimiter), { header: opts.header !== false });
}

// ---------- JSON ----------

/** Wert an einem Pfad („data.items“, „value“, „0.rows“) */
function at(v: unknown, path: string): unknown {
  let cur = v;
  for (const k of path.split(".").filter(Boolean)) {
    if (cur && typeof cur === "object") cur = (cur as Record<string, unknown>)[k];
    else return undefined;
  }
  return cur;
}

/** Erste Liste im JSON (Breitensuche), bevorzugt Listen aus Objekten; liefert auch den Pfad */
export function findJsonList(v: unknown): { path: string; list: unknown[] } | undefined {
  if (Array.isArray(v)) return { path: "", list: v };
  const queue: { path: string; v: unknown }[] = [{ path: "", v }];
  let fallback: { path: string; list: unknown[] } | undefined;
  for (let i = 0; i < queue.length && i < 500; i++) {
    const { path, v: cur } = queue[i]!;
    if (!cur || typeof cur !== "object") continue;
    for (const [k, x] of Object.entries(cur as Record<string, unknown>)) {
      const p = path ? `${path}.${k}` : k;
      if (Array.isArray(x)) {
        if (x.some((e) => e && typeof e === "object" && !Array.isArray(e))) return { path: p, list: x };
        fallback ??= { path: p, list: x };
      } else if (x && typeof x === "object") queue.push({ path: p, v: x });
    }
  }
  return fallback;
}

export function parseJsonData(text: string | unknown, path?: string): DataTable & { path: string } {
  const v = typeof text === "string" ? JSON.parse(text.replace(/^﻿/, "")) as unknown : text;
  if (path) {
    const x = at(v, path);
    if (x === undefined) throw new Error(`Pfad ${path} gibt es im JSON nicht`);
    return { ...tableFromObjects(Array.isArray(x) ? x : [x]), path };
  }
  const found = findJsonList(v);
  if (found) return { ...tableFromObjects(found.list), path: found.path };
  // einzelnes Objekt: ein Datensatz
  return { ...tableFromObjects([v]), path: "" };
}

// ---------- Excel (.xlsx) ----------

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e] ?? m));
const attr = (tag: string, name: string) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m ? unescapeXml(m[1]!) : undefined; };
/** Text aus <t>-Elementen (auch in Rich-Text-Runs), ohne Lautschrift (<rPh>) */
const textOf = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g)].map((m) => unescapeXml(m[1] ?? "")).join("");

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
const isDateFormat = (code: string) => { const c = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ""); return /[dmyhs]/i.test(c) && !/^[#0.,%\s]+$/.test(c); };

/** Excel-Seriennummer (1900-System) → ISO-Datum */
export function excelDate(serial: number, date1904 = false): string {
  const ms = Math.round((serial - (date1904 ? -1462 : 0) - 25569) * 86400 * 1000);
  const d = new Date(ms);
  const iso = d.toISOString();
  return d.getUTCHours() || d.getUTCMinutes() || d.getUTCSeconds() ? iso.replace(/\.000Z$/, "Z") : iso.slice(0, 10);
}

const colIndex = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+$/, "").toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

export interface XlsxBook {
  sheets: string[];
  rows(sheet?: string): (string | number | boolean | null)[][];
}

export function readXlsx(bytes: Uint8Array): XlsxBook {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes, { filter: (f) => f.name.startsWith("xl/") && (f.name.endsWith(".xml") || f.name.endsWith(".rels")) }); }
  catch { throw new Error("Keine Excel-Datei (.xlsx)"); }
  const read = (p: string) => (files[p] ? strFromU8(files[p]!) : undefined);
  const wb = read("xl/workbook.xml");
  if (!wb) throw new Error("Keine Excel-Datei (.xlsx): Arbeitsmappe fehlt");
  const date1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(wb);
  const rels = new Map<string, string>();
  for (const m of (read("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], "Id"), target = attr(m[0], "Target");
    if (id && target) rels.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`);
  }
  const sheets: { name: string; path: string }[] = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(m[0], "name"), rid = attr(m[0], "r:id");
    const path = rid ? rels.get(rid) : undefined;
    if (name && path && attr(m[0], "state") !== "hidden") sheets.push({ name, path });
  }
  const shared = [...(read("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => textOf(m[1] ?? ""));
  // Formate: welche Zellstile Datumswerte sind
  const styles = read("xl/styles.xml") ?? "";
  const custom = new Map<number, string>();
  for (const m of styles.matchAll(/<numFmt\b[^>]*>/g)) { const id = Number(attr(m[0], "numFmtId")); const code = attr(m[0], "formatCode"); if (code !== undefined) custom.set(id, code); }
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? "";
  const dateStyle = [...xfs.matchAll(/<xf\b[^>]*>/g)].map((m) => { const id = Number(attr(m[0], "numFmtId") ?? 0); return BUILTIN_DATE.has(id) || (custom.has(id) && isDateFormat(custom.get(id)!)); });

  return {
    sheets: sheets.map((s) => s.name),
    rows(sheet) {
      const s = sheet ? sheets.find((x) => x.name === sheet) : sheets[0];
      if (!s) throw new Error(sheet ? `Tabellenblatt ${sheet} gibt es nicht` : "Die Arbeitsmappe hat keine Tabellenblätter");
      const xml = read(s.path);
      if (!xml) return [];
      const out: (string | number | boolean | null)[][] = [];
      for (const rm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
        const r = Number(attr(rm[0], "r") ?? out.length + 1) - 1;
        if (r > 20000) break;
        const row: (string | number | boolean | null)[] = [];
        let col = 0;
        for (const cm of rm[2]!.matchAll(/<c\b([^>]*?)(\/>|>([\s\S]*?)<\/c>)/g)) {
          const tag = `<c${cm[1]}>`;
          const ref = attr(tag, "r");
          if (ref) col = colIndex(ref);
          const t = attr(tag, "t") ?? "n", st = Number(attr(tag, "s") ?? 0);
          const body = cm[3] ?? "";
          const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
          let val: string | number | boolean | null = null;
          if (t === "s") val = v !== undefined ? shared[Number(v)] ?? "" : null;
          else if (t === "inlineStr") val = textOf(body);
          else if (t === "str") val = v !== undefined ? unescapeXml(v) : null;
          else if (t === "b") val = v === "1";
          else if (t === "e") val = null;
          else if (t === "d") val = v ?? null;
          else if (v !== undefined) { const n = Number(v); val = Number.isFinite(n) ? (dateStyle[st] ? excelDate(n, date1904) : n) : null; }
          if (col < 500) row[col] = val;
          col++;
        }
        for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null;
        out[r] = row;
      }
      for (let i = 0; i < out.length; i++) if (!out[i]) out[i] = [];
      return out;
    },
  };
}

export function parseXlsx(bytes: Uint8Array, sheet?: string): DataTable & { sheets: string[]; sheet: string } {
  const book = readXlsx(bytes);
  const name = sheet ?? book.sheets[0];
  if (!name) throw new Error("Die Arbeitsmappe hat keine Tabellenblätter");
  return { ...tableFromRows(book.rows(name)), sheets: book.sheets, sheet: name };
}

// ---------- Datei ----------

export type DataFileKind = "json" | "csv" | "excel";

/** Datei nach Endung bzw. Inhalt einlesen */
export function parseDataFile(name: string, bytes: Uint8Array, opts: { sheet?: string; path?: string; delimiter?: string } = {}): DataTable & { kind: DataFileKind; sheets?: string[]; sheet?: string; path?: string } {
  const lower = name.toLowerCase();
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (lower.endsWith(".xlsx") || lower.endsWith(".xlsm") || zip) return { ...parseXlsx(bytes, opts.sheet), kind: "excel" };
  if (lower.endsWith(".xls")) throw new Error("Altes Excel-Format (.xls) wird nicht unterstützt – bitte als .xlsx oder CSV speichern");
  const text = new TextDecoder("utf-8").decode(bytes);
  const trimmed = text.replace(/^﻿/, "").trimStart();
  if (lower.endsWith(".json") || trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const r = parseJsonData(text, opts.path);
    return { fields: r.fields, records: r.records, kind: "json", path: r.path };
  }
  return { ...parseCsv(text, opts.delimiter ? { delimiter: opts.delimiter } : {}), kind: "csv" };
}
