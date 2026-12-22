/**
 * Spec-Ebenen (Welle 10.1): ein Markdown-Dokument auf der Fläche – Idee, Anforderungen, Abläufe – mit Verweisen auf
 * Frames und Komponenten (`moqli://node/<id>`). Hier steht die reine Logik: Markdown in Blöcke zerlegen (Überschriften,
 * Absätze, Listen mit Haken, Tabellen, Code, Zitate, Linien), Verweise finden, „@“-Erwähnungen einsetzen und neue
 * Spec-Ebenen anlegen. Gezeichnet wird im Editor (HTML über der Fläche), gelesen und geschrieben auch über MCP.
 */
import type { Node, NodeId, Paint } from "./index.ts";

/** Inhalt einer Spec-Ebene */
export interface SpecData {
  /** Markdown (CommonMark-Teilmenge mit GFM-Tabellen und -Aufgabenlisten) */
  markdown: string;
}

/** Standardgröße einer neuen Spec-Ebene (Dokumentkarte) */
export const SPEC_SIZE = { x: 480, y: 640 } as const;
/** Höchstlänge des Markdown-Inhalts (Zeichen) */
export const SPEC_MAX_LENGTH = 200_000;
const NODE_LINK = /^moqli:\/\/node\/([^\s/?#)]+)$/;

export type Inline =
  | { t: "text"; text: string }
  | { t: "strong" | "em" | "del"; children: Inline[] }
  | { t: "code"; text: string }
  | { t: "link"; href: string; children: Inline[] }
  | { t: "br" };

export interface ListItem { content: Inline[]; checked?: boolean; children?: SpecBlock[] }
export type Align = "left" | "center" | "right" | undefined;
export type SpecBlock =
  | { t: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; content: Inline[]; line: number }
  | { t: "paragraph"; content: Inline[]; line: number }
  | { t: "list"; ordered: boolean; start?: number; items: ListItem[]; line: number }
  | { t: "table"; align: Align[]; head: Inline[][]; rows: Inline[][][]; line: number }
  | { t: "code"; lang: string; text: string; line: number }
  | { t: "quote"; blocks: SpecBlock[]; line: number }
  | { t: "hr"; line: number };

/** Adresse eines Verweises auf eine Ebene */
export const nodeLink = (id: NodeId): string => `moqli://node/${id}`;
/** Ebenen-ID aus einem Verweis (`moqli://node/<id>`), sonst undefined */
export function parseNodeLink(href: string): NodeId | undefined {
  const m = NODE_LINK.exec(href.trim());
  return m ? decodeURIComponent(m[1]!) : undefined;
}

/** Markdown-Link auf eine Ebene; eckige Klammern im Namen werden maskiert */
export function nodeLinkMarkdown(id: NodeId, name: string): string {
  return `[${name.replace(/([[\]\\])/g, "\\$1") || id}](${nodeLink(id)})`;
}

// ---- Inline ----

const ESCAPABLE = new Set("\\`*_{}[]()#+-.!|~<>".split(""));

/** Inline-Markdown: **fett**, *kursiv*, ~~durchgestrichen~~, `Code`, [Link](url), <https://…>, Zeilenumbruch mit zwei Leerzeichen */
export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let buf = "";
  const flush = () => { if (buf) { out.push({ t: "text", text: buf }); buf = ""; } };
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === "\\" && i + 1 < src.length && ESCAPABLE.has(src[i + 1]!)) { buf += src[i + 1]; i += 2; continue; }
    if (c === "\n") {
      // harter Umbruch: zwei Leerzeichen oder Backslash am Zeilenende
      if (/ {2,}$/.test(buf)) { buf = buf.replace(/ +$/, ""); flush(); out.push({ t: "br" }); }
      else buf += " ";
      i++; continue;
    }
    if (c === "`") {
      let n = 1; while (src[i + n] === "`") n++;
      const fence = "`".repeat(n);
      const end = src.indexOf(fence, i + n);
      if (end > 0) { flush(); out.push({ t: "code", text: src.slice(i + n, end).replace(/^ (.*) $/, "$1") }); i = end + n; continue; }
      buf += fence; i += n; continue;
    }
    if (c === "[") {
      const close = matchBracket(src, i);
      if (close > 0 && src[close + 1] === "(") {
        const paren = src.indexOf(")", close + 2);
        if (paren > 0) {
          const href = src.slice(close + 2, paren).trim().replace(/^<(.*)>$/, "$1").replace(/\s+"[^"]*"$/, "");
          flush();
          out.push({ t: "link", href, children: parseInline(src.slice(i + 1, close)) });
          i = paren + 1; continue;
        }
      }
    }
    if (c === "<") {
      const m = /^<((?:https?|mailto|moqli):[^\s>]+)>/.exec(src.slice(i));
      if (m) { flush(); out.push({ t: "link", href: m[1]!, children: [{ t: "text", text: m[1]! }] }); i += m[0].length; continue; }
    }
    if (c === "~" && src[i + 1] === "~") {
      const end = src.indexOf("~~", i + 2);
      if (end > i + 2) { flush(); out.push({ t: "del", children: parseInline(src.slice(i + 2, end)) }); i = end + 2; continue; }
    }
    if (c === "*" || c === "_") {
      const dbl = src[i + 1] === c;
      const mark = dbl ? c + c : c;
      // Unterstriche mitten im Wort (snake_case) sind kein Kursiv
      const prev = src[i - 1];
      if (!(c === "_" && prev && /\w/.test(prev)) && src[i + mark.length] && !/\s/.test(src[i + mark.length]!)) {
        const end = findClose(src, i + mark.length, mark);
        if (end > 0) {
          flush();
          out.push({ t: dbl ? "strong" : "em", children: parseInline(src.slice(i + mark.length, end)) });
          i = end + mark.length; continue;
        }
      }
    }
    buf += c; i++;
  }
  flush();
  return out;
}

function matchBracket(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "\\") { i++; continue; }
    if (s[i] === "[") depth++;
    else if (s[i] === "]" && --depth === 0) return i;
  }
  return -1;
}

function findClose(s: string, from: number, mark: string): number {
  for (let i = from; i < s.length; i++) {
    if (s[i] === "\\") { i++; continue; }
    if (s[i] === "`") { const e = s.indexOf("`", i + 1); if (e > 0) { i = e; continue; } }
    if (s.startsWith(mark, i) && !/\s/.test(s[i - 1] ?? " ")) {
      // bei einfachem Zeichen nicht in einem doppelten enden
      if (mark.length === 1 && s[i + 1] === mark && s[i - 1] !== mark) { i++; continue; }
      return i;
    }
  }
  return -1;
}

/** Reiner Text eines Inline-Baums (für Titel, Suche, Gliederung) */
export function inlineText(list: Inline[]): string {
  return list.map((x) => (x.t === "text" || x.t === "code" ? x.text : x.t === "br" ? " " : inlineText(x.children))).join("");
}

// ---- Blöcke ----

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const BULLET = /^( *)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const QUOTE = /^ {0,3}> ?(.*)$/;
const TABLE_SEP = /^ *\|? *:?-{1,}:? *(\| *:?-{1,}:? *)*\|? *$/;

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") { cur += "|"; i++; continue; }
    if (s[i] === "|") { cells.push(cur.trim()); cur = ""; continue; }
    cur += s[i];
  }
  cells.push(cur.trim());
  return cells;
}

const blank = (l: string | undefined) => l === undefined || l.trim() === "";
const startsBlock = (l: string) => HEADING.test(l) || FENCE.test(l) || HR.test(l) || BULLET.test(l) || QUOTE.test(l);

/** Markdown in Blöcke zerlegen; `line` ist die Zeilennummer (0-basiert) im Quelltext, für Sprünge aus der Vorschau */
export function parseMarkdown(md: string, lineOffset = 0): SpecBlock[] {
  const lines = md.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  const out: SpecBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i]!;
    const line = i + lineOffset;
    if (blank(l)) { i++; continue; }
    const fence = FENCE.exec(l);
    if (fence) {
      const mark = fence[1]!;
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trimStart().startsWith(mark)) body.push(lines[i++]!);
      i++;
      out.push({ t: "code", lang: fence[2] ?? "", text: body.join("\n"), line });
      continue;
    }
    const h = HEADING.exec(l);
    if (h) { out.push({ t: "heading", level: h[1]!.length as 1, content: parseInline(h[2] ?? ""), line }); i++; continue; }
    if (HR.test(l)) { out.push({ t: "hr", line }); i++; continue; }
    if (QUOTE.test(l)) {
      const body: string[] = [];
      while (i < lines.length && !blank(lines[i]) && (QUOTE.test(lines[i]!) || !startsBlock(lines[i]!))) body.push(QUOTE.exec(lines[i]!)?.[1] ?? lines[i]!), i++;
      out.push({ t: "quote", blocks: parseMarkdown(body.join("\n"), line), line });
      continue;
    }
    // Tabelle: Kopfzeile mit |, darunter die Trennzeile
    if (l.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!) && lines[i + 1]!.includes("-")) {
      const head = splitRow(l);
      const align: Align[] = splitRow(lines[i + 1]!).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : undefined));
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && !blank(lines[i]) && lines[i]!.includes("|")) {
        const cells = splitRow(lines[i++]!);
        rows.push(head.map((_, k) => parseInline(cells[k] ?? "")));
      }
      out.push({ t: "table", align: head.map((_, k) => align[k]), head: head.map(parseInline), rows, line });
      continue;
    }
    const b = BULLET.exec(l);
    if (b) { i = parseList(lines, i, out, lineOffset); continue; }
    // Absatz bis zur Leerzeile oder dem nächsten Block
    const para: string[] = [l.trim()];
    i++;
    while (i < lines.length && !blank(lines[i]) && !startsBlock(lines[i]!)) {
      if (lines[i]!.includes("|") && TABLE_SEP.test(lines[i + 1] ?? "")) break;
      para.push(lines[i++]!.replace(/^ +/, ""));
    }
    out.push({ t: "paragraph", content: parseInline(para.join("\n")), line });
  }
  return out;
}

/** Liste ab Zeile `start` (gleiche Art, gleiche Einrückung); tiefer eingerückte Zeilen gehören zum Eintrag */
function parseList(lines: string[], start: number, out: SpecBlock[], lineOffset: number): number {
  const first = BULLET.exec(lines[start]!)!;
  const indent = first[1]!.length;
  const ordered = /\d/.test(first[2]!);
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    const m = BULLET.exec(lines[i]!);
    if (!m || m[1]!.length !== indent || /\d/.test(m[2]!) !== ordered) break;
    let text = m[3]!;
    let checked: boolean | undefined;
    const task = /^\[([ xX])\](?:[ \t]+(.*))?$/.exec(text);
    if (task) { checked = task[1] !== " "; text = task[2] ?? ""; }
    const body: string[] = [text];
    const sub: string[] = [];
    const subLine = i + 1;
    i++;
    while (i < lines.length) {
      const nl = lines[i]!;
      if (blank(nl)) {
        // Leerzeile: Liste geht weiter, wenn danach eingerückt oder ein weiterer Eintrag folgt
        const next = lines[i + 1];
        if (next !== undefined && (next.length - next.trimStart().length > indent || BULLET.exec(next)?.[1]?.length === indent)) { if (sub.length) sub.push(""); i++; continue; }
        break;
      }
      const ind = nl.length - nl.trimStart().length;
      if (ind > indent) { if (sub.length || BULLET.test(nl)) sub.push(nl.slice(Math.min(ind, indent + 2))); else body.push(nl.trim()); i++; continue; }
      if (BULLET.test(nl) || startsBlock(nl)) break;
      body.push(nl.trim()); i++; // Fortsetzungszeile
    }
    const item: ListItem = { content: parseInline(body.join("\n")) };
    if (checked !== undefined) item.checked = checked;
    if (sub.length) item.children = parseMarkdown(sub.join("\n"), subLine + lineOffset);
    items.push(item);
  }
  const block: SpecBlock = { t: "list", ordered, items, line: start + lineOffset };
  if (ordered) { const n = parseInt(first[2]!, 10); if (n !== 1) block.start = n; }
  out.push(block);
  return i;
}

// ---- Auswertung ----

function walkInline(list: Inline[], fn: (x: Inline) => void): void {
  for (const x of list) { fn(x); if ("children" in x) walkInline(x.children, fn); }
}
function walkBlocks(blocks: SpecBlock[], fn: (x: Inline[]) => void): void {
  for (const b of blocks) {
    if (b.t === "heading" || b.t === "paragraph") fn(b.content);
    else if (b.t === "list") for (const it of b.items) { fn(it.content); if (it.children) walkBlocks(it.children, fn); }
    else if (b.t === "table") { b.head.forEach(fn); b.rows.forEach((r) => r.forEach(fn)); }
    else if (b.t === "quote") walkBlocks(b.blocks, fn);
  }
}

/** Verweise auf Ebenen (IDs in Reihenfolge des ersten Vorkommens) mit Linktext */
export function specRefs(md: string): { id: NodeId; label: string }[] {
  const seen = new Map<NodeId, string>();
  walkBlocks(parseMarkdown(md), (list) => walkInline(list, (x) => {
    if (x.t !== "link") return;
    const id = parseNodeLink(x.href);
    if (id && !seen.has(id)) seen.set(id, inlineText(x.children));
  }));
  return [...seen].map(([id, label]) => ({ id, label }));
}

/** Gliederung: Überschriften mit Ebene und Zeile */
export function specOutline(md: string): { level: number; text: string; line: number }[] {
  return parseMarkdown(md).filter((b): b is Extract<SpecBlock, { t: "heading" }> => b.t === "heading").map((b) => ({ level: b.level, text: inlineText(b.content), line: b.line }));
}

/** Aufgaben (Listeneinträge mit Haken) mit Text und Stand – z. B. als Abnahmekriterien einer Anforderung */
export function specTaskList(md: string): { text: string; done: boolean }[] {
  const out: { text: string; done: boolean }[] = [];
  const visit = (blocks: SpecBlock[]) => {
    for (const b of blocks) {
      if (b.t === "list") for (const it of b.items) { if (it.checked !== undefined) { const text = inlineText(it.content).trim(); if (text) out.push({ text, done: it.checked }); } if (it.children) visit(it.children); }
      else if (b.t === "quote") visit(b.blocks);
    }
  };
  visit(parseMarkdown(md));
  return out;
}

/** Aufgaben (Listeneinträge mit Haken, ohne leere) gesamt und erledigt */
export function specTasks(md: string): { total: number; done: number } {
  const list = specTaskList(md);
  return { total: list.length, done: list.filter((t) => t.done).length };
}

/** Titel: erste Überschrift, sonst erste Zeile mit Text (ohne Markdown-Zeichen) */
export function specTitle(md: string): string | undefined {
  const blocks = parseMarkdown(md);
  const h = blocks.find((b) => b.t === "heading");
  const first = h ?? blocks.find((b) => b.t === "paragraph");
  const text = first && (first.t === "heading" || first.t === "paragraph") ? inlineText(first.content).trim() : "";
  return text ? text.slice(0, 120) : undefined;
}

/** Name einer Spec aus einem Dateinamen („anmeldung.md“ → „anmeldung“) */
export const markdownFileName = (file: string): string => file.replace(/\.(md|markdown|mdown|txt)$/i, "").slice(0, 120) || "Spec";
/** Datei ist Markdown (Endung oder MIME-Typ) */
export const isMarkdownFile = (f: { name: string; type?: string }): boolean => /\.(md|markdown|mdown)$/i.test(f.name) || f.type === "text/markdown" || f.type === "text/x-markdown";

// ---- Editor-Hilfen ----

/** „@Suche“ direkt vor der Schreibmarke (für die Auswahl von Frames und Komponenten); `start` ist die Lage des „@“ */
export function mentionAt(text: string, caret: number): { start: number; query: string } | undefined {
  const before = text.slice(0, caret);
  const m = /(^|[\s(])@([^\s@[\]()]{0,40})$/.exec(before);
  if (!m) return undefined;
  return { start: caret - m[2]!.length - 1, query: m[2]! };
}

/** Erwähnung einsetzen: „@Suche“ durch den Link ersetzen; neue Schreibmarke dahinter */
export function insertMention(text: string, mention: { start: number; query: string }, id: NodeId, name: string): { text: string; caret: number } {
  const link = nodeLinkMarkdown(id, name);
  const end = mention.start + 1 + mention.query.length;
  return { text: text.slice(0, mention.start) + link + text.slice(end), caret: mention.start + link.length };
}

/** Verweise auf gelöschte bzw. unbekannte Ebenen */
export function brokenRefs(md: string, exists: (id: NodeId) => boolean): { id: NodeId; label: string }[] {
  return specRefs(md).filter((r) => !exists(r.id));
}

/** Aufgabe in Zeile `line` abhaken bzw. zurücksetzen (Klick auf den Haken in der Vorschau); unverändert, wenn dort keine ist */
export function toggleTask(md: string, line: number, checked: boolean): string {
  const lines = md.split("\n");
  const l = lines[line];
  if (l === undefined) return md;
  const m = /^(\s*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[([ xX])\]/.exec(l);
  if (!m) return md;
  lines[line] = `${m[1]}[${checked ? "x" : " "}]${l.slice(m[0].length)}`;
  return lines.join("\n");
}

const white: Paint = { type: "solid", color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true, blendMode: "normal" };

/** Neue Spec-Ebene (weiße Dokumentkarte mit feiner Kontur), Lage relativ zum Elternknoten */
export function newSpecNode(o: { id: NodeId; parentId: NodeId; position: string; x: number; y: number; markdown?: string; name?: string; width?: number; height?: number }): Node {
  const markdown = o.markdown ?? "# Spec\n\n## Ziel\n\nWorum geht es, für wen?\n\n## Screens\n\nMit „@“ Frames verlinken.\n\n## Anforderungen\n\n- [ ] Erste Anforderung\n";
  return {
    id: o.id, type: "spec", name: o.name ?? specTitle(markdown) ?? "Spec", parentId: o.parentId, position: o.position,
    visible: true, locked: false, opacity: 1, blendMode: "normal",
    transform: [1, 0, 0, 1, Math.round(o.x), Math.round(o.y)],
    size: { x: Math.round(o.width ?? SPEC_SIZE.x), y: Math.round(o.height ?? SPEC_SIZE.y) },
    fills: [white],
    stroke: { paints: [{ type: "solid", color: { r: 0, g: 0, b: 0, a: 0.12 }, opacity: 1, visible: true, blendMode: "normal" }], weight: 1, align: "inside", join: "miter", cap: "none" },
    effects: [], cornerRadius: 8, clipsContent: true, isMask: false,
    spec: { markdown },
  };
}

/** Alle Spec-Ebenen eines Dokuments (ohne interne Seiten) */
export function specNodes(nodes: Record<NodeId, Node>): Node[] {
  return Object.values(nodes).filter((n) => n.type === "spec" && !!n.spec);
}
