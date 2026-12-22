/**
 * Katalog-Struktur aus einer Bibliotheksdatei für einen Storybook-basierten Patternkatalog-Generator
 * (`storybook/tools/generate.mjs`): `figma-achsen.json`, `figma-seiten.json` und
 * `beschreibungen/<seitenschluessel>.json` samt `.md`-Lesefassung – im selben Format, das bisher die
 * Figma-Messung geschrieben hat. Moqli übernimmt beim .fig-Import die Figma-Knoten-IDs („136:9828“), die IDs in
 * den Dateien bleiben also gleich.
 *
 * Rein funktional über einem Dokument (kein Server-Zustand): genutzt von `export_catalog_structure` (MCP/REST)
 * und vom CLI (`moqli katalog-export`, auch direkt aus einer .fig).
 */
import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseVariantName, resolveTree, styleWeight, type MoqliDocument, type Node, type NodeId, type ResolvedNode } from "@moqli/model";

// ---- Dateiformate (wie in katalog/struktur des Generators) ----

export interface AchsenSet {
  id: string; name: string; katalog: string | null; typ: "COMPONENT_SET" | "COMPONENT";
  varianten: number; moeglich: number; vollstaendig: boolean | null;
  achsen: Record<string, string[]>; breiten: number[]; hoehen: number[];
  variantenNamen: { id: string; name: string }[];
}
export interface AchsenDatei { erzeugt: string; hinweis: string; datei: string; pages: { page: string; pageId: string; sets: AchsenSet[] }[]; [k: string]: unknown }
export interface SeitenEintrag { name: string; id: string; knoten: { id: string; name: string; typ: "COMPONENT_SET" | "COMPONENT" }[]; doku: { id: string; name: string; textknoten: number }[] }
export interface SeitenDatei {
  erzeugt: string; hinweis: string; seiten: SeitenEintrag[];
  zuordnung: { hinweis?: string; seite?: Record<string, unknown>; ausgenommen?: Record<string, unknown>; aufgeloest?: Record<string, unknown>; [k: string]: unknown };
  gliederung: { name: string; seiten: { name: string; id: string }[] }[];
  gliederungHinweis: string;
  [k: string]: unknown;
}
export type Block =
  | { typ: "absatz"; text: string }
  | { typ: "liste"; punkte: string[] }
  | { typ: "tabelle"; kopf: string[]; zeilen: string[][] }
  | { typ: "karte"; titel: string; art: "erlaubt" | "verboten" | "neutral"; zeichen: string; punkte: string[] }
  | { typ: "steckbrief"; felder: { name: string; wert: string }[] }
  | { typ: "code"; zeilen: string[] };
export interface Beschreibung { name: string; id: string; einleitung: string; abschnitte: { titel: string; bloecke: Block[] }[] }

export interface CatalogTemplate {
  achsen?: Partial<AchsenDatei>; seiten?: Partial<SeitenDatei>;
  /** bisherige figma-achsen.md (Lesefassung der Achsen): wird dann aus den Daten neu erzeugt, ihr Vorspann bleibt */
  achsenMd?: string;
}

export interface CatalogOptions {
  /** Schlüssel der Datei für `datei` in figma-achsen.json (wie in storybook/figma.config.json) */
  datei: string;
  /** Herkunft für `erzeugt`, z. B. „Moqli-Datei „Designsystem“ (Live-Stand)“ */
  quelle: string;
  /** Datum JJJJ-MM-TT für `erzeugt` */
  datum: string;
  vorlage?: CatalogTemplate;
  /** nur diese Seiten (Name oder ID); sonst nach Vorlage bzw. alle Seiten außer Trennern */
  pages?: string[];
  /** Rahmen, die als Doku-Rahmen gelten (Name) – Standard /dokumentation|documentation/i */
  docPattern?: RegExp;
  /** Moqli-Adresse eines Knotens (Deep-Link) */
  link?: (pageId: string, nodeId?: string) => string;
}

export interface CatalogLink { id: string; name: string; typ: string; katalog: string | null; page: string; pageId: string; url: string }

export interface CatalogResult {
  achsen: AchsenDatei;
  seiten: SeitenDatei;
  /** Schlüssel = seitenSchluessel(Seitenname) */
  beschreibungen: Record<string, { json: Beschreibung; md: string; rundlauf: boolean }>;
  links: CatalogLink[];
  /** figma-achsen.md, neu erzeugt (nur wenn die Vorlage eine hatte) */
  achsenMd?: string;
  /**
   * Schlüssel aller Seiten der Datei mit Doku-Rahmen – auch außerhalb von `pages`. Eine Beschreibung im Zielordner mit
   * anderem Schlüssel ist verwaist (siehe `verwaisteBeschreibungen`).
   */
  beschreibungSchluessel: string[];
  /** Schlüssel aller Seiten der Datei (für die Begründung bei verwaisten Beschreibungen) */
  seitenSchluesselAlle: string[];
  /** Hinweise zur Messung (Rundläufe, Zuordnungen über Namen, Sets ohne Katalogeintrag, verschwundene Knoten) */
  befunde: string[];
}

const STD_HINWEIS_ACHSEN = "Diese Datei wird nicht von Hand gepflegt. Wer eine Achse ändern will, ändert sie in der Bibliothek (Moqli) und lässt den Export neu laufen.";
const STD_HINWEIS_SEITEN = "Die Pattern-Seiten der Bibliothek mit allen Bausteinen, gleich wie tief sie liegen. Nicht von Hand pflegen.";
const STD_GLIEDERUNG = "Die Blöcke der Seitenliste, getrennt durch die Trenner (Seiten wie „---“). Unbenannte Trenner übernehmen den Blocknamen aus der Vorlage.";

/** Dateiname einer Beschreibung wie im Generator (`seitenSchluessel`) */
export const seitenSchluessel = (s: string) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const norm = (x: string) => String(x || "").toLowerCase().replace(/[\s._-]+/g, "");

/** Trennerseite („---“, „——“, „-- Controls --“): Name des Blocks oder undefined, wenn keine Trennerseite */
export function separatorName(name: string): string | undefined {
  const m = /^\s*[-–—_=*·•─━]{2,}\s*(.*?)\s*[-–—_=*·•─━]*\s*$/.exec(name);
  return m ? m[1]! : undefined;
}

const typOf = (n: Node): "COMPONENT_SET" | "COMPONENT" => (n.type === "component-set" ? "COMPONENT_SET" : "COMPONENT");

/** Komponenten und Sets einer Seite (beliebig tief, ohne Varianten in Sets und ohne Innenleben von Instanzen) */
function pageComponents(children: Map<NodeId, Node[]>, pageId: string): Node[] {
  const out: Node[] = [];
  const walk = (id: string) => {
    for (const k of children.get(id) ?? []) {
      if (k.type === "component" || k.type === "component-set") { out.push(k); continue; }
      if (k.type === "instance") continue;
      walk(k.id);
    }
  };
  walk(pageId);
  return out;
}

/** Doku-Rahmen einer Seite (Name passt auf docPattern; nicht in Komponenten oder Instanzen) */
function docFrames(children: Map<NodeId, Node[]>, pageId: string, pattern: RegExp): Node[] {
  const out: Node[] = [];
  const walk = (id: string) => {
    for (const k of children.get(id) ?? []) {
      if (k.type === "component" || k.type === "component-set" || k.type === "instance") continue;
      if ((k.type === "frame" || k.type === "section" || k.type === "group") && pattern.test(k.name)) { out.push(k); continue; }
      if (k.type === "frame" || k.type === "section" || k.type === "group") walk(k.id);
    }
  };
  walk(pageId);
  return out;
}

function countTexts(children: Map<NodeId, Node[]>, id: string): number {
  let n = 0;
  const walk = (x: string) => { for (const k of children.get(x) ?? []) { if (k.type === "text") n++; if (k.type !== "instance") walk(k.id); } };
  walk(id);
  return n;
}

/** Achsen eines Sets aus den Variantennamen: Werte in der Reihenfolge ihres ersten Auftretens */
export function measureSet(doc: MoqliDocument, children: Map<NodeId, Node[]>, n: Node): Omit<AchsenSet, "katalog"> {
  const round = (v: number) => Math.round(v);
  const uniq = (xs: number[]) => [...new Set(xs.map(round))].sort((a, b) => a - b);
  if (n.type !== "component-set") {
    return { id: n.id, name: n.name, typ: "COMPONENT", varianten: 1, moeglich: 0, vollstaendig: null, achsen: {}, breiten: uniq([n.size.x]), hoehen: uniq([n.size.y]), variantenNamen: [{ id: n.id, name: n.name }] };
  }
  const variants = (children.get(n.id) ?? []).filter((c) => c.type === "component");
  const achsen: Record<string, string[]> = {};
  for (const v of variants) for (const [k, x] of Object.entries(parseVariantName(v.name))) { const list = (achsen[k] ??= []); if (!list.includes(x)) list.push(x); }
  const axes = Object.values(achsen);
  const moeglich = axes.length ? axes.reduce((a, l) => a * l.length, 1) : 0;
  void doc;
  return {
    id: n.id, name: n.name, typ: "COMPONENT_SET", varianten: variants.length, moeglich,
    vollstaendig: moeglich ? variants.length >= moeglich : null,
    achsen, breiten: uniq(variants.map((v) => v.size.x)), hoehen: uniq(variants.map((v) => v.size.y)),
    variantenNamen: variants.map((v) => ({ id: v.id, name: v.name })),
  };
}

// ---- Doku-Rahmen → Beschreibung ----

const GENERIC = /^(frame|group|gruppe|rahmen|rectangle|container|content|wrapper|section|auto ?layout|stack)(\s*\d+)?$/i;
const humanize = (name: string) => (GENERIC.test(name.trim()) ? "" : name.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().replace(/(^|\s)\p{Ll}/gu, (c) => c.toUpperCase()));
const BULLET = /^\s*(?:[•·▪◦‣∙*]|[-–](?=\s))\s*/;
const MONO = /mono|courier|consolas|menlo|monaco|source code|fira code|code pro|sf mono/i;
const CONTAINERS = new Set<Node["type"]>(["frame", "group", "instance", "component", "component-set", "section"]);

const isText = (r: ResolvedNode) => r.node.type === "text" && !!r.node.text;
const textOf = (r: ResolvedNode) => (r.node.text?.characters ?? "").replace(/\u2028|\r\n?/g, "\n").trim();
const fontSize = (r: ResolvedNode) => r.node.text?.style.fontSize ?? 0;
const weightOf = (r: ResolvedNode) => r.node.text?.style.fontWeight ?? styleWeight(r.node.text?.style.fontStyle ?? "Regular");
const isMono = (r: ResolvedNode) => MONO.test(r.node.text?.style.fontFamily ?? "");

/**
 * Liest Doku-Rahmen (Dokuboxen) einer Seite als Abschnitte mit Blöcken. Abschnitte beginnen an Überschriften (Text
 * ab 18 px in einem senkrechten Rahmen); der Titel der Seite (ab 28 px) eröffnet die Einleitung. Rahmen ohne
 * Überschrift direkt im Doku-Rahmen (Kopfleiste, Stempel) werden Abschnitte mit ihrem Ebenennamen. Erkannt werden
 * Tabellen (Zeilen gleicher Zellenzahl), Steckbriefe (Paare Bezeichnung/Wert), Karten (Do/Don't mit Symbol),
 * Code (Festbreitenschrift), Listen (Aufzählungszeichen) und Textzeilen. Instanzen der dokumentierten Bausteine
 * (Beispiele) und ausgeblendete Ebenen zählen nicht.
 */
export function extractDescription(doc: MoqliDocument, children: Map<NodeId, Node[]>, page: Node, frames: Node[], skipComponents: Set<string>): Beschreibung {
  let einleitung: string[] = [];
  const abschnitte: { titel: string; bloecke: Block[] }[] = [];
  let current: { titel: string; bloecke: Block[] } | undefined;
  let hero = false;

  const kids = (r: ResolvedNode): ResolvedNode[] => {
    const list = r.children.filter((c) => c.node.visible !== false);
    if (r.node.autoLayout) return list;
    return [...list].sort((a, b) => (Math.abs(a.node.transform[5] - b.node.transform[5]) > 2 ? a.node.transform[5] - b.node.transform[5] : a.node.transform[4] - b.node.transform[4]));
  };
  const excluded = (r: ResolvedNode) => {
    if (r.node.type !== "instance" || !r.node.component) return false;
    const c = doc.nodes[r.node.component.componentId];
    return skipComponents.has(r.node.component.componentId) || (!!c?.parentId && skipComponents.has(c.parentId));
  };
  const texts = (r: ResolvedNode): ResolvedNode[] => {
    if (excluded(r)) return [];
    if (isText(r)) return textOf(r) ? [r] : [];
    return kids(r).flatMap(texts);
  };
  const isContainer = (r: ResolvedNode) => CONTAINERS.has(r.node.type) && kids(r).length > 0;
  const horizontal = (r: ResolvedNode): boolean => {
    if (r.node.autoLayout) return r.node.autoLayout.direction === "horizontal";
    const ks = kids(r);
    if (ks.length < 2) return false;
    // ohne Auto Layout: nebeneinander, wenn sich die Kinder senkrecht überdecken
    const top = Math.max(...ks.map((k) => k.node.transform[5])), bottom = Math.min(...ks.map((k) => k.node.transform[5] + k.node.size.y));
    return top < bottom;
  };
  const isHeading = (r: ResolvedNode) => isText(r) && fontSize(r) >= 18 && fontSize(r) < 28 && textOf(r).length <= 120 && !textOf(r).includes("\n");
  // Überschriften nur in senkrechten Rahmen: in einer Zeile (Titel und Abzeichen einer Karte) ist großer Text keine
  const hasHeading = (r: ResolvedNode): boolean => !excluded(r) && (isHeading(r) || (!(isContainer(r) && horizontal(r)) && kids(r).some(hasHeading)));
  const hasTitle = (r: ResolvedNode): boolean => !excluded(r) && ((isText(r) && fontSize(r) >= 28) || kids(r).some(hasTitle));

  const section = (titel: string) => { current = { titel, bloecke: [] }; abschnitte.push(current); };
  const emit = (b: Block) => {
    if (!current) section("");
    const list = current!.bloecke;
    const last = list[list.length - 1];
    if (b.typ === "liste" && last?.typ === "liste") { last.punkte.push(...b.punkte); return; }
    if (b.typ === "code" && last?.typ === "code") { last.zeilen.push(...b.zeilen); return; }
    list.push(b);
  };
  const lines = (r: ResolvedNode): string[] => {
    if (excluded(r)) return [];
    if (isText(r)) return textOf(r) ? [textOf(r).replace(BULLET, "")] : [];
    if (textRow(r)) { const t = texts(r).map(textOf).join(" ").replace(BULLET, ""); return t ? [t] : []; }
    return kids(r).flatMap(lines);
  };
  /** waagerechte Zeile nur aus Texten (Abzeichen mit einem Text zählen dazu) */
  const textRow = (r: ResolvedNode) => isContainer(r) && horizontal(r) && texts(r).length >= 1
    && kids(r).every((k) => isText(k) || !isContainer(k) || excluded(k) || texts(k).length <= 1);

  const rawLines = (r: ResolvedNode) => (r.node.text?.characters ?? "").replace(/\u2028|\r\n?/g, "\n").split("\n").map((l) => l.replace(/\s+$/, ""));
  /** Codezeilen: waagerechte Zeilen (z. B. \u201e\u2514\u2500\u2500\u201c und Name als zwei Texte) werden eine Zeile */
  const codeLines = (r: ResolvedNode): string[] => {
    if (excluded(r)) return [];
    if (isText(r)) return rawLines(r);
    if (isContainer(r) && horizontal(r)) { const t = texts(r); return t.length ? [t.map((x) => rawLines(x).join(" ")).join(" ")] : []; }
    return kids(r).flatMap(codeLines);
  };
  const asCode = (r: ResolvedNode): Block | undefined => {
    const t = texts(r);
    return t.length && t.every(isMono) ? { typ: "code", zeilen: codeLines(r) } : undefined;
  };
  const asSteckbrief = (r: ResolvedNode): Block | undefined => {
    const ks = kids(r).filter((k) => !excluded(k));
    if (ks.length < 2 || !ks.every(isContainer)) return undefined;
    const pairs = ks.map(texts);
    if (!pairs.every((p) => p.length === 2)) return undefined;
    const label = (p: ResolvedNode[]) => textOf(p[0]!).endsWith(":") || fontSize(p[0]!) < fontSize(p[1]!);
    if (!pairs.every(label)) return undefined;
    return { typ: "steckbrief", felder: pairs.map((p) => ({ name: textOf(p[0]!).replace(/:\s*$/, ""), wert: textOf(p[1]!) })) };
  };
  const asTable = (r: ResolvedNode): Block | undefined => {
    const rows = kids(r).filter((k) => !excluded(k));
    if (rows.length < 2 || !rows.every((k) => isContainer(k) && horizontal(k))) return undefined;
    let cells = rows.map((row) => kids(row).filter((c) => !excluded(c)).map((c) => texts(c).map(textOf).join(" ")));
    if (!cells.every((c) => c.length === cells[0]!.length)) return undefined;
    // Spalten ohne Text in allen Zeilen (Symbole, Farbfelder) fallen weg
    const keep = cells[0]!.map((_, i) => cells.some((c) => c[i]));
    cells = cells.map((c) => c.filter((_, i) => keep[i]));
    const n = cells[0]!.length;
    if (n < 2 || !cells[0]!.some(Boolean)) return undefined;
    return { typ: "tabelle", kopf: cells[0]!, zeilen: cells.slice(1) };
  };
  const asKarte = (r: ResolvedNode): Block | undefined => {
    if (horizontal(r)) return undefined;
    const ks = kids(r).filter((k) => !excluded(k));
    if (ks.length < 2) return undefined;
    const head = ks[0]!;
    let titleTexts: ResolvedNode[], icon = "";
    if (isText(head)) titleTexts = [head];
    else if (isContainer(head) && horizontal(head)) {
      titleTexts = texts(head);
      const graphic = kids(head).find((k) => !texts(k).length);
      icon = graphic ? graphic.node.name : "";
    } else return undefined;
    if (!titleTexts.length || titleTexts.some((t) => fontSize(t) >= 18)) return undefined;
    let titel = titleTexts.map(textOf).join(" ");
    let zeichen = "";
    const sym = /^([✓✔✗✘×⚠ℹ])\s*/.exec(titel);
    if (sym) { zeichen = sym[1]!; titel = titel.slice(sym[0].length); }
    const probe = `${icon} ${titel} ${zeichen}`;
    const art = /don'?t|\bnicht\b|verboten|falsch|x-circle|\bx\b|close|cross|error|✗|✘|×|forbid|wrong/i.test(probe) ? "verboten"
      : /\bdo\b|richtig|erlaubt|check|tick|success|✓|✔/i.test(probe) ? "erlaubt" : "neutral";
    if (art === "neutral" && !icon && !/card|karte|kachel/i.test(r.node.name)) return undefined;
    if (!zeichen) zeichen = art === "erlaubt" ? "✓" : art === "verboten" ? "✗" : "";
    const punkte = ks.slice(1).flatMap(lines).filter(Boolean);
    if (!punkte.length && art === "neutral") return undefined;
    return { typ: "karte", titel, art, zeichen, punkte };
  };

  const visitText = (r: ResolvedNode) => {
    const t = textOf(r);
    if (!t) return;
    if (fontSize(r) >= 28) { hero = true; return; }
    if (isHeading(r)) { hero = false; section(t); return; }
    if (hero && !current) { if (fontSize(r) >= 14) einleitung.push(t); return; }
    if (isMono(r)) { emit({ typ: "code", zeilen: rawLines(r) }); return; }
    if (BULLET.test(t)) { emit({ typ: "liste", punkte: [t.replace(BULLET, "")] }); return; }
    emit({ typ: "absatz", text: t });
  };
  const visit = (r: ResolvedNode) => {
    if (excluded(r)) return;
    if (isText(r)) { visitText(r); return; }
    if (!isContainer(r)) return;
    if (!hasHeading(r) && !hasTitle(r) && !(hero && !current)) {
      const b = asCode(r) ?? asSteckbrief(r) ?? asTable(r) ?? asKarte(r);
      if (b) { emit(b); return; }
      if (textRow(r)) { const t = texts(r).map(textOf).join(" "); if (BULLET.test(t)) emit({ typ: "liste", punkte: [t.replace(BULLET, "")] }); else emit({ typ: "absatz", text: t }); return; }
    }
    for (const k of kids(r)) visit(k);
  };

  for (const f of frames) {
    const root = resolveTree(doc, f.id, { children });
    if (!root) continue;
    hero = false;
    current = undefined;
    const before = einleitung.length;
    for (const k of kids(root)) {
      if (excluded(k)) continue;
      // Kopfleiste, Stempel und andere Rahmen ohne Überschrift direkt im Doku-Rahmen: eigener Abschnitt mit Ebenennamen
      if (isContainer(k) && !hasHeading(k) && !hasTitle(k)) {
        section(humanize(k.node.name));
        hero = false;
        visit(k);
        current = undefined;
        continue;
      }
      visit(k);
    }
    // nur die Einleitung des ersten Doku-Rahmens mit Titel
    if (before > 0) einleitung = einleitung.slice(0, before);
  }
  // leere Abschnitte entfallen
  return { name: page.name, id: page.id, einleitung: einleitung.join("\n\n"), abschnitte: abschnitte.filter((a) => a.bloecke.length) };
}

/** Rundlauf wie im Generator: Abschnitt „Stempel“ mit „Erzeugt aus dem Patternkatalog“ */
export function istRundlauf(j: Pick<Beschreibung, "abschnitte">): boolean {
  return j.abschnitte.some((a) => a.titel === "Stempel" && a.bloecke.some((b) => /Erzeugt aus dem Patternkatalog/.test(String((b as { text?: string }).text ?? ""))));
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
function renderBlock(b: Block): string {
  switch (b.typ) {
    case "absatz": return b.text;
    case "liste": return b.punkte.map((p) => `- ${p}`).join("\n");
    case "code": return "```\n" + b.zeilen.join("\n") + "\n```";
    case "karte": return `**${[b.zeichen, b.titel].filter(Boolean).join(" ")}**${b.punkte.length ? `\n\n${b.punkte.map((p) => `- ${p}`).join("\n")}` : ""}`;
    case "tabelle": return [`| ${b.kopf.map(cell).join(" | ")} |`, `| ${b.kopf.map(() => "---").join(" | ")} |`, ...b.zeilen.map((z) => `| ${z.map(cell).join(" | ")} |`)].join("\n");
    case "steckbrief": return [`| ${b.felder.map((f) => cell(f.name)).join(" | ")} |`, `| ${b.felder.map(() => "---").join(" | ")} |`, `| ${b.felder.map((f) => cell(f.wert)).join(" | ")} |`].join("\n");
  }
}

/** Lesefassung einer Beschreibung (Markdown) */
export function describeMarkdown(j: Beschreibung, quelle: string): string {
  const out = [`# ${j.name}`, "", `Aus ${quelle} zurückgewonnen, Seite \`${j.id}\`.`, ""];
  if (j.einleitung) out.push(j.einleitung, "");
  for (const a of j.abschnitte) {
    if (a.titel) out.push(`### ${a.titel}`, "");
    for (const b of a.bloecke) out.push(renderBlock(b), "");
  }
  return out.join("\n");
}

// ---- Gesamtexport ----

export function exportCatalog(doc: MoqliDocument, children: Map<NodeId, Node[]>, opts: CatalogOptions): CatalogResult {
  const befunde: string[] = [];
  const docPattern = opts.docPattern ?? /dokumentation|documentation/i;
  const allPages = (children.get(doc.rootId) ?? []).filter((p) => p.type === "page" && !p.internal);

  // Blöcke der Seitenliste (Trennerseiten)
  const blocks: { name: string; pages: Node[] }[] = [{ name: "", pages: [] }];
  for (const p of allPages) {
    const sep = separatorName(p.name);
    if (sep !== undefined) { blocks.push({ name: sep, pages: [] }); continue; }
    blocks[blocks.length - 1]!.pages.push(p);
  }
  const tplSeiten = opts.vorlage?.seiten;
  const tplPageKeys = new Set<string>();
  for (const s of tplSeiten?.seiten ?? []) { tplPageKeys.add(s.id); tplPageKeys.add(`n:${norm(s.name)}`); }
  for (const g of tplSeiten?.gliederung ?? []) for (const s of g.seiten ?? []) { tplPageKeys.add(s.id); tplPageKeys.add(`n:${norm(s.name)}`); }
  const inTemplate = (p: Node) => tplPageKeys.has(p.id) || tplPageKeys.has(`n:${norm(p.name)}`);

  let chosen: { name: string; pages: Node[] }[];
  if (opts.pages?.length) {
    const want = opts.pages.map((x) => x.toLowerCase());
    const hit = (p: Node) => want.includes(p.id.toLowerCase()) || want.includes(p.name.toLowerCase());
    for (const w of opts.pages) if (!allPages.some((p) => p.id.toLowerCase() === w.toLowerCase() || p.name.toLowerCase() === w.toLowerCase())) befunde.push(`Seite „${w}“ gibt es in der Datei nicht.`);
    chosen = blocks.map((b) => ({ ...b, pages: b.pages.filter(hit) })).filter((b) => b.pages.length);
  } else if (tplPageKeys.size) {
    chosen = blocks.filter((b) => b.pages.some(inTemplate));
    const extra = chosen.flatMap((b) => b.pages.filter((p) => !inTemplate(p)));
    if (extra.length) befunde.push(`Neu gegenüber der Vorlage (in denselben Blöcken): ${extra.map((p) => `„${p.name}“`).join(", ")}.`);
  } else chosen = blocks.filter((b) => b.pages.length);
  const missingTpl = (tplSeiten?.seiten ?? []).filter((s) => !allPages.some((p) => p.id === s.id || norm(p.name) === norm(s.name)));
  if (missingTpl.length) befunde.push(`Seiten der Vorlage fehlen in der Datei: ${missingTpl.map((s) => `„${s.name}“ (${s.id})`).join(", ")}.`);

  // Blocknamen: Trennername, sonst der Block der Vorlage mit den meisten gemeinsamen Seiten
  const usedNames = new Set<string>();
  const gliederung = chosen.map((b, i) => {
    let name = b.name;
    if (!name) {
      let best: { name: string; score: number } | undefined;
      for (const g of tplSeiten?.gliederung ?? []) {
        if (usedNames.has(g.name)) continue;
        const score = b.pages.filter((p) => (g.seiten ?? []).some((s) => s.id === p.id || norm(s.name) === norm(p.name))).length;
        if (score && (!best || score > best.score)) best = { name: g.name, score };
      }
      name = best?.name ?? `Block ${i + 1}`;
    }
    usedNames.add(name);
    return { name, seiten: b.pages.map((p) => ({ name: p.name, id: p.id })) };
  });
  const pages = chosen.flatMap((b) => b.pages);

  // Katalog-Zuordnung aus der Vorlage: über die Set-ID, sonst über den Namen, wenn die alte ID verschwunden ist
  const tplSets = (opts.vorlage?.achsen?.pages ?? []).flatMap((p) => p.sets ?? []);
  const byId = new Map(tplSets.map((s) => [s.id, s]));
  const katalogFor = (n: Node): string | null => {
    const t = byId.get(n.id);
    if (t) return t.katalog ?? null;
    const same = tplSets.filter((s) => norm(s.name) === norm(n.name) && !doc.nodes[s.id]);
    if (same.length === 1 && same[0]!.katalog) {
      befunde.push(`Katalogzuordnung über den Namen nachgezogen: ${same[0]!.katalog} „${n.name}“ ${same[0]!.id} → ${n.id}.`);
      return same[0]!.katalog;
    }
    return null;
  };
  for (const s of tplSets) if (!doc.nodes[s.id] && s.katalog) {
    if (!tplSets.some((x) => x !== s && x.katalog === s.katalog && doc.nodes[x.id])) befunde.push(`Set ${s.id} „${s.name}“ (${s.katalog}) aus der Vorlage gibt es in der Datei nicht mehr.`);
  }

  const link = opts.link ?? (() => "");
  const links: CatalogLink[] = [];
  const achsenPages: AchsenDatei["pages"] = [];
  const seiten: SeitenEintrag[] = [];
  const beschreibungen: CatalogResult["beschreibungen"] = {};
  const ohneKatalog: string[] = [];
  for (const p of pages) {
    const comps = pageComponents(children, p.id);
    const frames = docFrames(children, p.id, docPattern);
    seiten.push({
      name: p.name, id: p.id,
      knoten: comps.map((c) => ({ id: c.id, name: c.name, typ: typOf(c) })),
      doku: frames.map((f) => ({ id: f.id, name: f.name, textknoten: countTexts(children, f.id) })),
    });
    if (comps.length) {
      const sets = comps.map((c) => { const m = measureSet(doc, children, c); const katalog = katalogFor(c); const { id, name, ...rest } = m; return { id, name, katalog, ...rest }; });
      achsenPages.push({ page: p.name, pageId: p.id, sets });
      for (const s of sets) {
        links.push({ id: s.id, name: s.name, typ: s.typ, katalog: s.katalog, page: p.name, pageId: p.id, url: link(p.id, s.id) });
        if (!s.katalog && tplSets.length && !s.name.startsWith(".") && !s.name.startsWith("_")) ohneKatalog.push(`${s.id} „${s.name}“`);
      }
    }
    if (frames.length) {
      const skip = new Set(comps.map((c) => c.id));
      const json = extractDescription(doc, children, p, frames, skip);
      const rundlauf = istRundlauf(json);
      if (rundlauf) befunde.push(`Beschreibung der Seite „${p.name}“ ist ein Rundlauf (Stempel „Erzeugt aus dem Patternkatalog“) – der Generator überspringt sie.`);
      const key = seitenSchluessel(p.name);
      if (beschreibungen[key]) befunde.push(`Zwei Seiten ergeben denselben Dateinamen ${key}.json – die spätere („${p.name}“) überschreibt die frühere.`);
      beschreibungen[key] = { json, md: describeMarkdown(json, opts.quelle), rundlauf };
    }
  }

  if (ohneKatalog.length) befunde.push(`${ohneKatalog.length} Komponenten bzw. Sets ohne Katalogeintrag in der Vorlage (der Generator übergeht sie): ${ohneKatalog.join(", ")}.`);
  const erzeugt = `gemessen aus ${opts.quelle} durch Moqli (export_catalog_structure) am ${opts.datum}`;
  const tplA = opts.vorlage?.achsen ?? {};
  const { erzeugt: _ea, hinweis: ha, datei: _da, pages: _pa, ...restA } = tplA as Record<string, unknown>;
  const achsen: AchsenDatei = { erzeugt, hinweis: typeof ha === "string" ? ha : STD_HINWEIS_ACHSEN, datei: opts.datei, pages: achsenPages, ...restA };
  const tplS = (tplSeiten ?? {}) as Record<string, unknown>;
  const { erzeugt: _es, hinweis: hs, seiten: _ss, zuordnung: zs, gliederung: _gs, gliederungHinweis: gh, ...restS } = tplS;
  const seitenDatei: SeitenDatei = {
    erzeugt: `vollständig gelesen aus ${opts.quelle} durch Moqli am ${opts.datum}`,
    hinweis: typeof hs === "string" ? hs : STD_HINWEIS_SEITEN,
    seiten,
    // von Hand gepflegt: nie überschreiben
    zuordnung: (zs as SeitenDatei["zuordnung"] | undefined) ?? { hinweis: "Von Hand entschieden, wo die Messung einen Eintrag keiner Seite zuordnen konnte.", seite: {}, ausgenommen: {}, aufgeloest: {} },
    gliederung,
    gliederungHinweis: typeof gh === "string" ? gh : STD_GLIEDERUNG,
    ...restS,
  };
  const docKeys = new Set<string>(), pageKeys = new Set<string>();
  for (const p of allPages) {
    if (separatorName(p.name) !== undefined) continue;
    pageKeys.add(seitenSchluessel(p.name));
    if (docFrames(children, p.id, docPattern).length) docKeys.add(seitenSchluessel(p.name));
  }
  const achsenMd = opts.vorlage?.achsenMd !== undefined ? renderAchsenMd(achsen, opts.vorlage.achsenMd, opts.datum, opts.quelle) : undefined;
  return {
    achsen, seiten: seitenDatei, beschreibungen, links, befunde, ...(achsenMd !== undefined ? { achsenMd } : {}),
    beschreibungSchluessel: [...docKeys].sort(), seitenSchluesselAlle: [...pageKeys].sort(),
  };
}

// ---- figma-achsen.md (Lesefassung) ----

const masse = (xs: number[]) => (xs.length ? xs.join("/") : "?");

/**
 * figma-achsen.md aus den Achsendaten – im Format der bisherigen Messung (Seite, Set mit Katalogeintrag,
 * Kombinationen, Maße, Achsentabelle). Der Vorspann der Vorlage (Titel, Hinweise bis zur ersten Seite) bleibt; der
 * Absatz „**Gemessen am …**“ nennt die neue Quelle. Erzeugt statt von Hand gepflegt, damit .md und .json nie
 * auseinanderlaufen.
 */
export function renderAchsenMd(achsen: Pick<AchsenDatei, "pages">, vorlageMd: string, datum: string, quelle: string): string {
  const cut = vorlageMd.search(/^## /m);
  const head = (cut >= 0 ? vorlageMd.slice(0, cut) : vorlageMd).replace(/\s+$/, "");
  const stand = `**Gemessen am ${datum}** aus ${quelle} durch Moqli (\`export_catalog_structure\`). Maschinenlesbar liegt\ndasselbe in [\`figma-achsen.json\`](figma-achsen.json).`;
  const absaetze = head ? head.split(/\n{2,}/) : ["# Achsen und Varianten aus Figma"];
  const i = absaetze.findIndex((a) => /^\*\*Gemessen am/.test(a.trim()));
  if (i >= 0) absaetze[i] = stand; else absaetze.splice(1, 0, stand);
  const out: string[] = [absaetze.join("\n\n"), ""];
  for (const p of achsen.pages) {
    out.push(`## ${p.page}  \`${p.pageId}\``, "");
    for (const s of p.sets) {
      out.push(`### ${s.name} · \`${s.id}\` · ${s.katalog ? `**${s.katalog}**` : "_ohne Katalogeintrag_"}`, "");
      const mass = `${masse(s.breiten)} × ${masse(s.hoehen)} px`;
      const achsenListe = Object.entries(s.achsen);
      if (s.typ === "COMPONENT") { out.push(`Einzelnes Component, keine Achsen. ${mass}`, ""); continue; }
      if (!achsenListe.length) { out.push(`${s.varianten} Varianten, keine Achsen. ${mass}`, ""); continue; }
      out.push(`${s.varianten} von ${s.moeglich} moeglichen Kombinationen${s.vollstaendig === false ? " — **nicht vollstaendig**" : ""}. ${mass}`, "");
      out.push("| Achse | Werte |", "|---|---|", ...achsenListe.map(([k, v]) => `| \`${k}\` | ${v.join(" · ")} |`), "");
    }
  }
  return out.join("\n");
}

// ---- verwaiste Beschreibungen ----

/**
 * Beschreibungen im Zielordner (Dateinamen aus beschreibungen/, z. B. „alerts.json“, „alerts.md“), die keiner Seite
 * mit Doku-Rahmen mehr gehören: Seite umbenannt, gelöscht oder ohne Doku-Rahmen. Der Generator liest jede .json im
 * Ordner – eine verwaiste würde weiter als Figma-Beschreibung gelten. Liefert Pfade relativ zum Zielordner samt Grund.
 */
export function verwaisteBeschreibungen(r: Pick<CatalogResult, "beschreibungSchluessel" | "seitenSchluesselAlle" | "beschreibungen">, vorhandene: string[]): { pfad: string; grund: string }[] {
  const gueltig = new Set([...r.beschreibungSchluessel, ...Object.keys(r.beschreibungen)]);
  const seiten = new Set(r.seitenSchluesselAlle);
  const out: { pfad: string; grund: string }[] = [];
  for (const raw of vorhandene) {
    const f = raw.replace(/^.*[\\/]/, "");
    const m = /^(.+)\.(json|md)$/.exec(f);
    if (!m || gueltig.has(m[1]!)) continue;
    out.push({ pfad: `beschreibungen/${f}`, grund: seiten.has(m[1]!) ? "Seite ohne Doku-Rahmen" : "keine Seite mit diesem Namen" });
  }
  return out.sort((a, b) => a.pfad.localeCompare(b.pfad));
}

/** Befundtext zu verwaisten Beschreibungen */
export function verwaistBefund(v: { pfad: string; grund: string }[], entfernt: boolean): string | undefined {
  if (!v.length) return undefined;
  const liste = v.map((x) => `${x.pfad} (${x.grund})`).join(", ");
  return entfernt
    ? `${v.length} verwaiste Beschreibungsdateien entfernt: ${liste}.`
    : `${v.length} verwaiste Beschreibungsdateien im Zielordner (keiner Seite mit Doku-Rahmen zugeordnet; der Generator läse sie weiter): ${liste} – prüfen und mit aufraeumen bzw. --aufraeumen entfernen.`;
}

// ---- Dateien schreiben und Vorlage lesen (CLI) ----

/** Dateien relativ zum Zielordner (katalog/struktur): figma-achsen.json, figma-seiten.json, beschreibungen/… */
export function catalogFiles(r: CatalogResult, opts: { only?: ("achsen" | "seiten" | "beschreibungen")[]; markdown?: boolean; links?: boolean } = {}): Record<string, string> {
  const want = (k: "achsen" | "seiten" | "beschreibungen") => !opts.only?.length || opts.only.includes(k);
  const out: Record<string, string> = {};
  const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
  if (want("achsen")) out["figma-achsen.json"] = json(r.achsen);
  if (want("achsen") && r.achsenMd !== undefined) out["figma-achsen.md"] = r.achsenMd;
  if (want("seiten")) out["figma-seiten.json"] = json(r.seiten);
  if (want("beschreibungen")) for (const [k, b] of Object.entries(r.beschreibungen)) {
    out[`beschreibungen/${k}.json`] = json(b.json);
    if (opts.markdown !== false) out[`beschreibungen/${k}.md`] = b.md;
  }
  if (opts.links) out["moqli-links.json"] = json(r.links);
  return out;
}

export async function writeCatalogFiles(dir: string, files: Record<string, string>): Promise<string[]> {
  const written: string[] = [];
  for (const [rel, text] of Object.entries(files)) {
    const path = join(dir, rel);
    await mkdir(dirname(path), { recursive: true });
    const old = await readFile(path, "utf8").catch(() => undefined);
    if (old === text) continue;
    await writeFile(path, text);
    written.push(rel);
  }
  return written;
}

/** Vorlage aus einem Ordner (figma-achsen.json, figma-seiten.json; fehlende werden übergangen) */
export async function readCatalogTemplate(dir: string): Promise<CatalogTemplate> {
  const read = async (f: string) => { try { return JSON.parse(await readFile(join(dir, f), "utf8")) as Record<string, unknown>; } catch { return undefined; } };
  const files = await readdir(dir).catch(() => [] as string[]);
  if (!files.length) throw new Error(`Vorlagenordner ${dir} ist leer oder fehlt`);
  const achsen = await read("figma-achsen.json"), seiten = await read("figma-seiten.json");
  const achsenMd = await readFile(join(dir, "figma-achsen.md"), "utf8").catch(() => undefined);
  return { ...(achsen ? { achsen: achsen as Partial<AchsenDatei> } : {}), ...(seiten ? { seiten: seiten as Partial<SeitenDatei> } : {}), ...(achsenMd !== undefined ? { achsenMd } : {}) };
}

/** Dateinamen in <dir>/beschreibungen (fehlt der Ordner: leer) */
export async function listDescriptionFiles(dir: string): Promise<string[]> {
  return (await readdir(join(dir, "beschreibungen")).catch(() => [] as string[])).filter((f) => /\.(json|md)$/.test(f));
}

/** Dateien relativ zum Zielordner löschen (nur unter beschreibungen/) */
export async function removeCatalogFiles(dir: string, rels: string[]): Promise<string[]> {
  const removed: string[] = [];
  for (const rel of rels) {
    if (!/^beschreibungen\/[^/\\]+\.(json|md)$/.test(rel)) continue;
    try { await unlink(join(dir, rel)); removed.push(rel); } catch { /* schon weg */ }
  }
  return removed;
}
