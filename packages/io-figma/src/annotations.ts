/**
 * Dev-Mode-Annotationen und Maße aus Figma (Kiwi `annotations`, `measurements`, Dokument `annotationCategories`).
 *
 * Figma speichert Annotationen am Knoten – an Ebenen in Instanzen als Override (`symbolOverrides[].annotations`) –,
 * den Text als HTML (`<p>`, `<strong>`, `<code>`, Listen). Moqli führt Annotationen nicht im Dokument, sondern in
 * der Datenbank (list_annotations); der Import liefert sie deshalb als Liste mit Herkunftsschlüssel
 * (`figma:<Adresse>:<Index>` bzw. `figma:m:<Mess-ID>`), damit ein erneuter Import sie ersetzt statt verdoppelt.
 * Text wird Markdown (fett, kursiv, Code, Listen, Links); angeheftete Eigenschaften werden auf Moqlis Auswahl
 * abgebildet (z. B. FILL → fill, FONT_SIZE → typography), Kategorien auf die eingebauten bzw. eigene der Datei.
 */
import { BUILTIN_ANNOTATION_CATEGORIES, categoryTable, newAnnotationCategory, type AnnotationCategory, type MoqliDocument, type StoredAnnotationCategory } from "@moqli/model";
import { guidKey, type FigGUID } from "./types.ts";

type Raw = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Annotation aus dem Import (wird beim Speichern der Datei in die Tabelle `annotations` übernommen) */
export interface ImportedAnnotation {
  /** Herkunft: `figma:<Adresse>:<Index>` (Notiz) bzw. `figma:m:<ID>` (Maß); stabil über erneute Importe */
  origin: string;
  /** Moqli-Adresse (Knoten-ID, in Instanzen `instanz;pfad`) */
  address: string;
  /** Text als Markdown (leer bei Maßen ohne freien Text) */
  text: string;
  /** Moqlis angeheftete Eigenschaften (siehe ANNOTATION_PROPERTIES) */
  properties: string[];
  /** Zweite Ebene eines Maßes */
  measureTo?: string;
  /** Kategorie-ID (siehe annotationCategories) */
  category?: string;
}

/** Figma-Eigenschaft → Moqli (Moqli kennt weniger; mehrere Figma-Felder landen in einer Gruppe, z. B. Typografie) */
const PROPERTY: Record<string, string> = {
  FILL: "fill", STROKE: "stroke", STROKE_WIDTH: "stroke", WIDTH: "width", HEIGHT: "height", CORNER_RADIUS: "radius", EFFECT: "effects",
  TEXT_STYLE: "typography", FONT_FAMILY: "typography", FONT_SIZE: "typography", FONT_WEIGHT: "typography", FONT_STYLE: "typography",
  LINE_HEIGHT: "typography", LETTER_SPACING: "typography", STACK_SPACING: "gap", GRID_ROW_GAP: "gap", GRID_COLUMN_GAP: "gap",
  STACK_PADDING: "padding", OPACITY: "opacity",
};
/** Figma-Eigenschaften ohne Entsprechung: bleiben als Hinweis im Text */
const PROPERTY_LABEL: Record<string, string> = {
  MIN_WIDTH: "Mindestbreite", MIN_HEIGHT: "Mindesthöhe", MAX_WIDTH: "Maximalbreite", MAX_HEIGHT: "Maximalhöhe",
  TEXT_ALIGN_HORIZONTAL: "Textausrichtung", STACK_MODE: "Auto-Layout-Richtung", STACK_ALIGNMENT: "Auto-Layout-Ausrichtung",
  COMPONENT: "Komponente", GRID_ROW_COUNT: "Rasterzeilen", GRID_COLUMN_COUNT: "Rasterspalten", GRID_ROW_ANCHOR_INDEX: "Rasterzeile",
  GRID_COLUMN_ANCHOR_INDEX: "Rasterspalte", GRID_ROW_SPAN: "Zeilenspanne", GRID_COLUMN_SPAN: "Spaltenspanne",
};

/** Figmas Kategorie-Voreinstellungen → eingebaute Moqli-Kategorien (BEHAVIOR gibt es in Moqli nicht: eigene Kategorie) */
const PRESET: Record<string, string> = { DEVELOPMENT: "development", INTERACTION: "interaction", ACCESSIBILITY: "accessibility", CONTENT: "content" };
const PRESET_NAME: Record<string, string> = { BEHAVIOR: "Verhalten" };
/** Figmas Farbpalette der Kategorien */
const COLOR: Record<string, string> = {
  YELLOW: "#ffcd29", ORANGE: "#ffa629", RED: "#f24822", PINK: "#ff24bd", VIOLET: "#9747ff", BLUE: "#0d99ff", TEAL: "#1bc4c4", GREEN: "#14ae5c",
};
const hex2 = (v: unknown) => Math.round(Math.min(1, Math.max(0, Number(v) || 0)) * 255).toString(16).padStart(2, "0");

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
const decodeEntities = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === "#") { const c = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(c) ? String.fromCodePoint(c) : m; }
  return ENTITY[e.toLowerCase()] ?? m;
});

interface Style { b: boolean; i: boolean; s: boolean; c: boolean; href: string | undefined }
const MARKS: { key: "b" | "i" | "s" | "c"; open: string; close: string }[] = [
  { key: "b", open: "**", close: "**" }, { key: "i", open: "*", close: "*" }, { key: "s", open: "~~", close: "~~" }, { key: "c", open: "`", close: "`" },
];

/** Eine Zeile aus Textstücken mit Auszeichnung → Markdown (Marker an den Stilwechseln, Leerraum außerhalb der Marker) */
function runsToMarkdown(runs: { text: string; style: Style }[]): string {
  let out = "";
  let open: Style = { b: false, i: false, s: false, c: false, href: undefined };
  let linkStart = -1;
  const closeFrom = (k: number) => {
    // Leerraum am Ende vor die schließenden Marker ziehen
    const ws = /\s*$/.exec(out)![0];
    out = out.slice(0, out.length - ws.length);
    for (let j = MARKS.length - 1; j >= k; j--) if (open[MARKS[j]!.key]) { out += MARKS[j]!.close; open = { ...open, [MARKS[j]!.key]: false }; }
    out += ws;
  };
  for (const { text, style } of runs) {
    if (!text) continue;
    if (open.href !== style.href) {
      closeFrom(0);
      if (open.href !== undefined) {
        const ws = /\s*$/.exec(out)![0];
        out = out.slice(0, out.length - ws.length) + `](${open.href})` + ws;
      }
      linkStart = -1;
      open = { ...open, href: style.href };
    }
    const k = MARKS.findIndex((m) => open[m.key] && !style[m.key]);
    if (k >= 0) closeFrom(k);
    // innere Marker schließen, wenn sich ein äußerer öffnet (sonst überkreuzen sie sich)
    const opening = MARKS.findIndex((m) => !open[m.key] && style[m.key]);
    if (opening >= 0 && MARKS.some((m, j) => j > opening && open[m.key])) closeFrom(opening + 1);
    // ohne Maskieren: Moqli zeigt den Text als Klartext, Agenten lesen ihn – Namen wie foo_bar bleiben lesbar
    let t = text;
    if (style.href !== undefined && linkStart < 0) {
      const ws = /^\s*/.exec(t)![0];
      out += ws + "[";
      t = t.slice(ws.length);
      linkStart = out.length;
    }
    if (MARKS.some((m) => !open[m.key] && style[m.key])) {
      if (!t.trim()) { out += t; continue; }
      const ws = /^\s*/.exec(t)![0];
      out += ws;
      t = t.slice(ws.length);
      for (const m of MARKS) if (!open[m.key] && style[m.key]) { out += m.open; open = { ...open, [m.key]: true }; }
    }
    out += t;
  }
  closeFrom(0);
  if (open.href !== undefined) {
    const ws = /\s*$/.exec(out)![0];
    out = out.slice(0, out.length - ws.length) + `](${open.href})` + ws;
  }
  return out.replace(/\s+$/, "");
}

/**
 * Figmas Annotationstext (HTML aus dem Rich-Text-Editor) → Markdown: Absätze als Zeilen, leere Absätze als
 * Leerzeile, **fett**, *kursiv*, ~~durchgestrichen~~, `Code`, Listen (`- ` bzw. `1. `), Links `[Text](URL)`.
 * Text ohne Tags bleibt (bis auf Entities) unverändert.
 */
export function figmaLabelToMarkdown(html: string): string {
  if (!/<[a-z/][^>]*>/i.test(html)) return decodeEntities(html).trim();
  const lines: string[] = [];
  let runs: { text: string; style: Style }[] = [];
  let prefix = "";
  let inBlock = false;
  const count = { b: 0, i: 0, s: 0, c: 0 };
  const links: (string | undefined)[] = [];
  const lists: { ordered: boolean; n: number }[] = [];
  const flush = (force = false) => {
    const text = runsToMarkdown(runs);
    if (text || force || prefix) lines.push(prefix + text);
    runs = []; prefix = "";
  };
  const style = (): Style => ({ b: count.b > 0, i: count.i > 0, s: count.s > 0, c: count.c > 0, href: links.length ? links[links.length - 1] : undefined });
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[4] !== undefined) {
      let t = decodeEntities(m[4]);
      if (!count.c) t = t.replace(/[\r\n]+/g, " ");
      runs.push({ text: t, style: style() });
      continue;
    }
    const close = m[1] === "/", tag = m[2]!.toLowerCase(), attrs = m[3] ?? "";
    switch (tag) {
      case "p": case "div": case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": case "blockquote": case "pre":
        if (close) { flush(true); inBlock = false; }
        else { if (runs.length) flush(); inBlock = true; }
        break;
      case "br":
        if (runs.some((r) => r.text)) { flush(); }
        else if (!inBlock) lines.push("");
        break;
      case "ul": case "ol":
        if (close) lists.pop();
        else { if (runs.length) flush(); lists.push({ ordered: tag === "ol", n: 0 }); }
        break;
      case "li": {
        if (close) { flush(); break; }
        if (runs.length) flush();
        const l = lists[lists.length - 1];
        const value = /\bvalue="(\d+)"/.exec(attrs)?.[1];
        if (l) l.n = value ? Number(value) : l.n + 1;
        prefix = "  ".repeat(Math.max(0, lists.length - 1)) + (l?.ordered ? `${l.n}. ` : "- ");
        break;
      }
      case "b": case "strong": count.b += close ? -1 : 1; break;
      case "i": case "em": count.i += close ? -1 : 1; break;
      case "s": case "strike": case "del": count.s += close ? -1 : 1; break;
      case "code": count.c += close ? -1 : 1; break;
      case "a":
        if (close) links.pop();
        else links.push(decodeEntities(/\bhref="([^"]*)"/.exec(attrs)?.[1] ?? "") || undefined);
        break;
      default: break;
    }
    for (const k of ["b", "i", "s", "c"] as const) count[k] = Math.max(0, count[k]);
  }
  if (runs.length) flush();
  // führende und abschließende Leerzeilen weg, mehrere in Folge zusammenfassen
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\s*\n|\n\s*$/g, "").trimEnd();
}

/** Kategorien der Figma-Datei (Dokument `annotationCategories.items`) auf Moqli abbilden */
function categoriesOf(rawDoc: Raw | undefined): { byGuid: Map<string, string>; table?: Record<string, StoredAnnotationCategory> } {
  const byGuid = new Map<string, string>();
  const list: AnnotationCategory[] = [];
  let custom = false;
  for (const it of (rawDoc?.["annotationCategories"]?.items ?? []) as Raw[]) {
    if (!it?.id) continue;
    const preset = String(it.preset ?? "NONE");
    const builtin = PRESET[preset];
    if (builtin) {
      const c = BUILTIN_ANNOTATION_CATEGORIES.find((x) => x.id === builtin)!;
      if (!list.some((x) => x.id === c.id)) list.push({ ...c });
      byGuid.set(guidKey(it.id as FigGUID), builtin);
      continue;
    }
    const name = String(it.custom?.label ?? "").trim() || PRESET_NAME[preset];
    if (!name) continue;
    const cc = it.custom?.customColor;
    const color = cc ? `#${hex2(cc.r)}${hex2(cc.g)}${hex2(cc.b)}` : COLOR[String(it.custom?.color ?? "")];
    const existing = list.find((x) => x.name.toLowerCase() === name.toLowerCase());
    const c = existing ?? newAnnotationCategory([...BUILTIN_ANNOTATION_CATEGORIES, ...list], name, color);
    if (!existing) { list.push(c); custom = true; }
    byGuid.set(guidKey(it.id as FigGUID), c.id);
  }
  if (!custom) return { byGuid };
  // eigene Kategorien: die Liste der Datei gilt vollständig – eingebaute, die Figma nicht führt, kommen ans Ende
  for (const b of BUILTIN_ANNOTATION_CATEGORIES) if (!list.some((x) => x.id === b.id)) list.push({ ...b });
  return { byGuid, table: categoryTable(list) };
}

/** Eine Figma-Annotation → Text und Eigenschaften (unbekannte Eigenschaften als Hinweis im Text) */
function noteOf(a: Raw): { text: string; properties: string[] } | undefined {
  const label = typeof a.label === "string" && a.label ? a.label : typeof a.labelV2 === "string" ? a.labelV2 : "";
  let text = figmaLabelToMarkdown(label);
  const properties: string[] = [];
  const other: string[] = [];
  for (const p of (a.properties ?? []) as Raw[]) {
    const t = String(p?.type ?? "");
    const mapped = PROPERTY[t];
    if (mapped) { if (!properties.includes(mapped)) properties.push(mapped); }
    else if (t) { const l = PROPERTY_LABEL[t] ?? t.toLowerCase(); if (!other.includes(l)) other.push(l); }
  }
  if (other.length) text = [text, `Eigenschaften aus Figma: ${other.join(", ")}`].filter(Boolean).join("\n\n");
  return text || properties.length ? { text, properties } : undefined;
}

/**
 * Annotationen und Maße der Datei. `doc` ist das fertige Dokument (Override-Pfade schon vereinheitlicht): Ebenen in
 * Instanzen werden über den Override an derselben Stelle adressiert, den der Import aus `symbolOverrides` erzeugt.
 * Liefert außerdem die Kategorien-Tabelle fürs Dokument, wenn die Datei eigene Kategorien hat.
 */
export function figmaAnnotations(raw: readonly Raw[], doc: MoqliDocument): { annotations: ImportedAnnotation[]; categories?: Record<string, StoredAnnotationCategory>; skipped: number } {
  const rawDoc = raw.find((n) => n.type === "DOCUMENT");
  const { byGuid, table } = categoriesOf(rawDoc);
  const out: ImportedAnnotation[] = [];
  let skipped = 0;
  const push = (address: string, list: unknown) => {
    if (!Array.isArray(list)) return;
    list.forEach((a: Raw, i) => {
      const note = a ? noteOf(a) : undefined;
      if (!note) { if (a) skipped++; return; }
      const category = a.categoryId ? byGuid.get(guidKey(a.categoryId as FigGUID)) : undefined;
      out.push({ origin: `figma:${address}:${i}`, address, ...note, ...(category ? { category } : {}) });
    });
  };
  for (const n of raw) {
    if (!n?.guid) continue;
    const id = guidKey(n.guid as FigGUID);
    const node = doc.nodes[id];
    if (!node) { if ((n.annotations as unknown[] | undefined)?.length || (n.measurements as unknown[] | undefined)?.length) skipped++; continue; }
    push(id, n.annotations);
    // Annotationen an Ebenen in Instanzen: Override an derselben Stelle (Pfad nach dem Import vereinheitlicht)
    if (node.type === "instance" && node.component) {
      ((n.symbolData?.symbolOverrides ?? []) as Raw[]).forEach((o, k) => {
        if (!Array.isArray(o?.annotations) || !o.annotations.length) return;
        const path = node.component!.overrides[k]?.path;
        if (!path?.length) { skipped += o.annotations.length; return; }
        push(`${id};${path.join("/")}`, o.annotations);
      });
    }
    // Maße: zwischen zwei echten Ebenen (Ebenen in Instanzen über stabile Pfade bildet Moqli nicht ab)
    ((n.measurements ?? []) as Raw[]).forEach((m, i) => {
      const from = m?.fromNode ? guidKey(m.fromNode as FigGUID) : id;
      const stable = (m?.toNodeStablePath?.guids ?? []) as FigGUID[];
      const to = m?.toNode ? guidKey(m.toNode as FigGUID) : stable.length === 1 ? guidKey(stable[0]!) : undefined;
      if (!to || stable.length > 1 || !doc.nodes[from] || !doc.nodes[to] || from === to) { skipped++; return; }
      const text = typeof m.freeText === "string" ? m.freeText.trim() : "";
      out.push({ origin: m.id ? `figma:m:${guidKey(m.id as FigGUID)}` : `figma:m:${id}:${i}`, address: from, measureTo: to, text, properties: [] });
    });
  }
  // doppelte Herkunft (z. B. dieselbe Mess-ID an zwei Knoten) nur einmal
  const seen = new Set<string>();
  return { annotations: out.filter((a) => (seen.has(a.origin) ? false : (seen.add(a.origin), true))), ...(table ? { categories: table } : {}), skipped };
}
