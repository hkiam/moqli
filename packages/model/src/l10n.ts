/**
 * Lokalisierung: Sprachen als Mode der Datei, Texte je Sprache über Schlüssel, ICU-Nachrichten, Rechts-nach-links.
 *
 * - Sprachen stehen in `doc.languages` (eine davon ist die Quellsprache: die Texte, wie sie im Entwurf stehen).
 * - Übersetzt wird über den Schlüssel am Text (`text.key`); Übersetzungen stehen in `doc.translations` als
 *   ICU-Nachrichten (Plural, Auswahl, Platzhalter). Eigene Texte einer Instanz brauchen einen eigenen Schlüssel.
 * - In einer RTL-Sprache (Arabisch, Hebräisch, Persisch, Urdu …) werden Auto Layout und Ausrichtungen gespiegelt.
 *
 * `languageDocument` setzt einen Frame in mehreren Sprachen nebeneinander (Texte neu gesetzt, Auto Layout
 * nachgezogen) und meldet, was in welcher Sprache überläuft, abgeschnitten wird oder nicht darstellbar ist.
 */
import type { AutoLayout, MoqliDocument, Node, NodeId, TextData } from "./index.ts";
import { buildChildIndex } from "./index.ts";
import { findByAddress } from "./resolve.ts";
import { overridesAt, setOverride, splitAddress } from "./overrides.ts";
import { PARAGRAPH_BREAK } from "./textruns.ts";
import { checkMessage, formatMessage, type MessageIssue, type MessageValues } from "./icu.ts";
import { findIssues, liveIndex, materializeCopy, settleCopy, type BreakpointIssue, type BreakpointTextLayouter } from "./breakpoints.ts";

export interface Language {
  /** BCP-47-Code, z. B. „de“, „en-US“, „ar“ */
  code: string;
  name: string;
  /** Schreibrichtung (fehlt = nach Sprachcode) */
  dir?: "ltr" | "rtl";
  /** Quellsprache: die Texte im Entwurf */
  source?: boolean;
  /** Sortierung (Bruchindex) */
  position?: string;
}

const RTL = new Set(["ar", "arc", "ckb", "dv", "fa", "he", "iw", "ks", "ku-arab", "pa-arab", "ps", "sd", "syr", "ug", "ur", "yi"]);

/** Wird die Sprache von rechts nach links geschrieben? */
export function isRtlLanguage(code: string | Language): boolean {
  if (typeof code !== "string") return code.dir ? code.dir === "rtl" : isRtlLanguage(code.code);
  const c = code.toLowerCase();
  if (/-arab\b|-hebr\b|-thaa\b|-syrc\b/.test(c)) return true;
  return RTL.has(c) || RTL.has(c.split("-")[0]!);
}

/** Name einer Sprache in der Oberflächensprache („fr“ → „Französisch“) */
export function languageDisplayName(code: string, uiLocale = "de"): string {
  try { return new Intl.DisplayNames([uiLocale], { type: "language" }).of(code) ?? code; } catch { return code; }
}

/** Gültiger Sprachcode? (kanonische Schreibweise, z. B. „en-us“ → „en-US“) */
export function canonicalLanguage(code: string): string | undefined {
  try { return Intl.getCanonicalLocales(code.trim())[0]; } catch { return undefined; }
}

/** Sprachen der Datei: Quellsprache zuerst, dann nach Position bzw. Code */
export function documentLanguages(doc: MoqliDocument): Language[] {
  return Object.values(doc.languages ?? {}).sort((a, b) =>
    Number(!!b.source) - Number(!!a.source) || (a.position ?? "").localeCompare(b.position ?? "") || a.code.localeCompare(b.code));
}

export function sourceLanguage(doc: MoqliDocument): Language | undefined {
  const list = documentLanguages(doc);
  return list.find((l) => l.source) ?? list[0];
}

export interface SourceText {
  key: string;
  text: string;
  /** Knoten (und Instanz-Overrides als `instanz#pfad`), die den Schlüssel tragen */
  nodes: string[];
  /** abweichende Texte unter demselben Schlüssel */
  variants?: string[];
}

/** Alle Texte mit Schlüssel (an Knoten und an Instanz-Overrides) – die Quelltexte der Übersetzung. */
export function sourceTexts(doc: MoqliDocument): Map<string, SourceText> {
  const out = new Map<string, SourceText>();
  const add = (key: string, text: string, where: string) => {
    const e = out.get(key);
    if (!e) { out.set(key, { key, text, nodes: [where] }); return; }
    e.nodes.push(where);
    if (text !== e.text && !e.variants?.includes(text)) (e.variants ??= []).push(text);
  };
  for (const n of Object.values(doc.nodes)) {
    if (n.text?.key) add(n.text.key, n.text.characters, n.id);
    for (const o of n.component?.overrides ?? []) if (o.props.text?.key) add(o.props.text.key, o.props.text.characters, `${n.id}#${o.path.join("/")}`);
  }
  return out;
}

/**
 * Nachricht eines Schlüssels in einer Sprache. Für die Quellsprache: eigener Eintrag, sonst der Text im Entwurf
 * (`fallback`). Fehlt die Übersetzung, `undefined`.
 */
export function messageFor(doc: MoqliDocument, key: string, lang: string, fallback?: string): string | undefined {
  const t = doc.translations?.[key]?.[lang];
  if (t !== undefined) return t;
  return sourceLanguage(doc)?.code === lang ? fallback : undefined;
}

const SWAP_ALIGN: Record<string, "left" | "right"> = { left: "right", right: "left" };

/** Text in einer Sprache: Zeichen ersetzt (Abschnittsstile fallen weg, wenn sich der Text ändert), Richtung gesetzt */
export function localizedText(text: TextData, characters: string, rtl: boolean): TextData {
  const changed = characters !== text.characters;
  const { runs, paragraphs, ...rest } = text;
  const out: TextData = { ...rest, characters };
  if (!changed && runs) out.runs = runs;
  // Absatzformate nur behalten, wenn die Zahl der Absätze gleich bleibt
  if (paragraphs && (!changed || characters.split(PARAGRAPH_BREAK).length === text.characters.split(PARAGRAPH_BREAK).length)) out.paragraphs = paragraphs;
  if (rtl) {
    out.direction = "rtl";
    const a = text.style.textAlign ?? "left";
    if (SWAP_ALIGN[a]) out.style = { ...text.style, textAlign: SWAP_ALIGN[a] };
  }
  return out;
}

const FLIP = { start: "end", end: "start" } as const;

/** Auto Layout für RTL spiegeln: Innenabstand links/rechts, Ausrichtung auf der waagerechten Achse */
export function mirrorAutoLayout(al: AutoLayout): AutoLayout {
  const padding = { ...al.padding, left: al.padding.right, right: al.padding.left };
  if (al.direction === "horizontal") {
    const primaryAlign = al.primaryAlign === "start" || al.primaryAlign === "end" ? FLIP[al.primaryAlign] : al.primaryAlign;
    return { ...al, padding, primaryAlign };
  }
  const counterAlign = al.counterAlign === "start" || al.counterAlign === "end" ? FLIP[al.counterAlign] : al.counterAlign;
  return { ...al, padding, counterAlign };
}

export interface TranslationProblem {
  key: string;
  lang: string;
  severity: "error" | "warning";
  message: string;
}

/** Übersetzungen prüfen: fehlende Einträge, ICU-Syntax, Pluralformen, Platzhalter gegenüber der Quelle */
export function checkTranslations(doc: MoqliDocument, langs?: string[]): TranslationProblem[] {
  const src = sourceLanguage(doc);
  const texts = sourceTexts(doc);
  const targets = (langs ?? documentLanguages(doc).map((l) => l.code)).filter((l) => l !== src?.code);
  const out: TranslationProblem[] = [];
  for (const [key, s] of texts) {
    const source = doc.translations?.[key]?.[src?.code ?? ""] ?? s.text;
    if (s.variants?.length) out.push({ key, lang: src?.code ?? "", severity: "warning", message: `Schlüssel steht an Texten mit unterschiedlichem Inhalt: „${[s.text, ...s.variants].map((t) => t.slice(0, 40)).join("“, „")}“` });
    for (const lang of targets) {
      const msg = doc.translations?.[key]?.[lang];
      if (msg === undefined) { out.push({ key, lang, severity: "warning", message: "Übersetzung fehlt" }); continue; }
      for (const i of checkMessage(msg, lang, source)) out.push({ key, lang, ...i });
    }
  }
  return out;
}

export type { MessageIssue };

// ---------- Sprachvorschau ----------

export const LANGUAGE_PAGE = "lang:page";
const GAP = 120;

export interface LanguageFrame {
  lang: string;
  rtl: boolean;
  rootId: NodeId;
  x: number;
  width: number;
  height: number;
  /** Überläufe, abgeschnittene Texte, fehlende Glyphen – nur solche, die es in der Quellsprache nicht gibt */
  issues: (BreakpointIssue & { key?: string })[];
  /** Texte mit Schlüssel, aber ohne Übersetzung (Adresse, Schlüssel) */
  missing: { address: string; key: string; name: string }[];
  /** Texte ohne Schlüssel (werden nicht übersetzt) */
  unkeyed: number;
  translated: number;
}

export interface LanguageDocument {
  doc: MoqliDocument;
  pageId: NodeId;
  frames: LanguageFrame[];
  original(id: NodeId): string;
}

export interface LanguageOptions {
  /** Beispielwerte für Platzhalter (z. B. { count: 3 }) */
  values?: MessageValues;
  /** Wert für Zahlen-/Plural-Platzhalter ohne eigenen Beispielwert (Standard 2) */
  sampleNumber?: number;
  children?: Map<NodeId, Node[]>;
}

/** Beispielwerte: Plural-/Zahl-Argumente ohne Angabe bekommen eine Zahl, damit Pluralformen sichtbar werden */
function sampleValues(msg: string, values: MessageValues | undefined, sampleNumber = 2): MessageValues {
  const out: MessageValues = { ...values };
  for (const m of msg.matchAll(/\{\s*([\p{L}\p{N}_.-]+)\s*,\s*(plural|selectordinal|number)/gu)) if (out[m[1]!] === undefined) out[m[1]!] = sampleNumber;
  return out;
}

/** Text einer Sprache für einen (aufgelösten) Textknoten; undefined = bleibt wie im Entwurf */
export function translateNode(doc: MoqliDocument, n: Node, lang: Language, values?: MessageValues, sampleNumber?: number): { text: TextData; translated: boolean } | undefined {
  if (!n.text) return undefined;
  const rtl = isRtlLanguage(lang);
  const key = n.text.key;
  const msg = key ? messageFor(doc, key, lang.code, n.text.characters) : undefined;
  if (msg === undefined) return undefined;
  const chars = formatMessage(msg, lang.code, sampleValues(msg, values, sampleNumber));
  if (chars === n.text.characters && !rtl) return undefined;
  return { text: localizedText(n.text, chars, rtl), translated: true };
}

/**
 * Frame `frameId` in mehreren Sprachen nebeneinander: Instanzen aufgelöst, Texte übersetzt und neu gesetzt,
 * in RTL-Sprachen Auto Layout und freie Positionen gespiegelt, danach Layout nachgezogen. Gemeldet werden nur
 * Probleme, die es in der Quellsprache nicht gibt.
 */
export function languageDocument(doc: MoqliDocument, frameId: NodeId, langs: string[], layoutText?: BreakpointTextLayouter, opts: LanguageOptions = {}): LanguageDocument | undefined {
  const frame = doc.nodes[frameId];
  const docNode = doc.nodes[doc.rootId];
  if (!frame || !docNode) return undefined;
  const index = opts.children ?? buildChildIndex(doc);
  const pageNode = Object.values(doc.nodes).find((n) => n.type === "page")!;
  const nodes: Record<NodeId, Node> = {
    [doc.rootId]: docNode,
    [LANGUAGE_PAGE]: { ...pageNode, id: LANGUAGE_PAGE, name: "Sprachen", parentId: doc.rootId, position: "a" },
  };
  const work: MoqliDocument = { ...doc, nodes, paths: { ...doc.paths } };
  const known = doc.languages ?? {};
  const langOf = (code: string): Language => known[code] ?? { code, name: languageDisplayName(code) };

  // Ausgangslage (Entwurf): vorhandene Anschnitte später nicht melden
  const basePrefix = "lg0:";
  const baseNodes = materializeCopy(doc, frameId, index, basePrefix, LANGUAGE_PAGE, 0);
  const baseDoc: MoqliDocument = { ...work, nodes: { ...nodes, ...baseNodes } };
  const baseHeights = new Map<NodeId, number>(), baseMissing = new Map<NodeId, number>();
  if (layoutText) for (const n of Object.values(baseNodes)) if (n.text) { const r = layoutText(n); if (r?.contentHeight !== undefined && n.text.autoResize === "none") baseHeights.set(n.id, r.contentHeight); if (r?.missing) baseMissing.set(n.id, r.missing); }
  const baseIssues = new Set(findIssues(baseDoc, basePrefix + frameId, basePrefix, baseHeights, buildChildIndex(baseDoc), baseMissing).map((i) => `${i.kind}|${i.address}`));

  const frames: LanguageFrame[] = [];
  let x = 0;
  langs.forEach((code, i) => {
    const lang = langOf(code);
    const rtl = isRtlLanguage(lang);
    const prefix = `lg${i + 1}:`;
    const copy = materializeCopy(doc, frameId, index, prefix, LANGUAGE_PAGE, x);
    Object.assign(nodes, copy);
    const rootId = prefix + frameId;
    const heights = new Map<NodeId, number>(), missingGlyphs = new Map<NodeId, number>();
    const flow = new Set<NodeId>();
    const missing: LanguageFrame["missing"] = [];
    let unkeyed = 0, translated = 0;
    const keys = new Map<NodeId, string>();

    // Texte übersetzen
    for (const id of Object.keys(copy)) {
      const n = nodes[id]!;
      if (!n.text) continue;
      if (!n.text.characters.trim()) continue;
      if (!n.text.key) { unkeyed++; if (rtl) { nodes[id] = { ...n, text: localizedText(n.text, n.text.characters, true) }; flow.add(id); } continue; }
      keys.set(id, n.text.key);
      const t = translateNode(doc, n, lang, opts.values, opts.sampleNumber);
      if (!t && messageFor(doc, n.text.key, code, n.text.characters) === undefined) missing.push({ address: id.slice(prefix.length), key: n.text.key, name: n.name });
      if (!t) continue;
      translated++;
      nodes[id] = { ...n, text: t.text };
      flow.add(id);
    }

    // RTL: Auto Layout spiegeln (Reihenfolge umkehren), freie Kinder an der senkrechten Mittelachse spiegeln
    const reversed = new Set<NodeId>();
    if (rtl) {
      const kids = buildChildIndex({ ...work, nodes: copy });
      for (const id of Object.keys(copy)) {
        const n = nodes[id]!;
        if (n.autoLayout) {
          let al = mirrorAutoLayout(n.autoLayout);
          // „Abstand zwischen“ mit nur einem Kind beginnt am Anfang – in RTL also rechts
          if (al.direction === "horizontal" && al.primaryAlign === "space-between" && (kids.get(id) ?? []).filter((k) => k.visible && !k.layoutChild?.absolute).length === 1) al = { ...al, primaryAlign: "end" };
          nodes[id] = { ...n, autoLayout: al };
          if (n.autoLayout.direction === "horizontal") reversed.add(id);
          flow.add(id);
        }
      }
      for (const [pid, list] of kids) {
        // nur innerhalb der Kopie (die Kopie selbst bleibt auf der Hilfsseite stehen)
        const p = copy[pid] ? nodes[pid] : undefined;
        if (!p || p.autoLayout || p.grid) continue;
        for (const k of list) {
          const c = nodes[k.id]!;
          if (c.type === "text" && c.text?.autoResize !== "width-and-height" && c.size.x >= p.size.x - 1) continue;
          const t = c.transform;
          // Hülle des Kindes (auch gedreht) an der Mitte des Elternknotens spiegeln
          const xs = [t[4], t[0] * c.size.x + t[4], t[2] * c.size.y + t[4], t[0] * c.size.x + t[2] * c.size.y + t[4]];
          const left = Math.min(...xs), w = Math.max(...xs) - left;
          const dx = p.size.x - left - w - left;
          if (Math.abs(dx) > 0.01) nodes[k.id] = { ...c, transform: [t[0], t[1], t[2], t[3], t[4] + dx, t[5]] };
        }
      }
    }

    const live = liveIndex(work, (pid, ids) => (reversed.has(pid) ? [...ids].reverse() : ids));
    // Texte setzen, dann Auto Layout nachziehen
    for (const id of flow) if (nodes[id]?.text) {
      const n = nodes[id]!;
      const r = layoutText?.(n);
      if (r) {
        Object.assign(work.paths, r.paths);
        nodes[id] = { ...n, size: r.size, derived: { ...n.derived, text: r.derived } };
        if (r.contentHeight !== undefined && n.text!.autoResize === "none") heights.set(id, r.contentHeight);
        if (r.missing) missingGlyphs.set(id, r.missing);
      }
    }
    settleCopy(work, live, [], flow, layoutText, heights, missingGlyphs);
    const issues = findIssues(work, rootId, prefix, heights, live, missingGlyphs)
      .filter((is) => !baseIssues.has(`${is.kind}|${is.address}`))
      .map((is) => { const k = keys.get(prefix + is.address); return k ? { ...is, key: k } : is; });
    const r = nodes[rootId]!;
    frames.push({ lang: code, rtl, rootId, x, width: r.size.x, height: r.size.y, issues, missing, unkeyed, translated });
    x += r.size.x + GAP;
  });
  return { doc: work, pageId: LANGUAGE_PAGE, frames, original: (id) => id.replace(/^lg\d+:/, "") };
}

// ---------- Bearbeiten (Hilfen für Tabelleneinträge) ----------

/** Einträge für `translations` nach dem Setzen von Werten (`undefined`/leer löscht die Sprache) */
export function translationEntries(doc: MoqliDocument, values: Record<string, Record<string, string | undefined>>): Record<string, Record<string, string> | undefined> {
  const out: Record<string, Record<string, string> | undefined> = {};
  for (const [key, byLang] of Object.entries(values)) {
    const next: Record<string, string> = { ...doc.translations?.[key] };
    for (const [lang, v] of Object.entries(byLang)) { if (v === undefined || v === "") delete next[lang]; else next[lang] = v; }
    out[key] = Object.keys(next).length ? next : undefined;
  }
  return out;
}

/**
 * Schlüssel an einen Text (Adresse wie im Viewer) setzen oder entfernen. In Instanzen: an der Komponente, solange
 * die Instanz deren Text zeigt (gilt dann für alle Instanzen), sonst als Override der Instanz.
 */
export function assignTextKey(doc: MoqliDocument, address: string, key: string | undefined, children?: Map<NodeId, Node[]>): Record<NodeId, Partial<Node>> {
  const withKey = (t: TextData): TextData => { const { key: _k, ...rest } = t; return key ? { ...rest, key } : rest; };
  const split = splitAddress(address);
  if (!split) {
    const n = doc.nodes[address];
    return n?.text ? { [address]: { text: withKey(n.text) } } : {};
  }
  const r = findByAddress(doc, address, children);
  const inst = doc.nodes[split.instanceId];
  if (!r?.node.text || !inst?.component) return {};
  const own = overridesAt(inst.component.overrides, split.path).text;
  const master = doc.nodes[r.node.id];
  if (!own && master?.text && master.text.characters === r.node.text.characters) return { [master.id]: { text: withKey(master.text) } };
  const text = withKey(own ? { ...own, characters: r.node.text.characters } : r.node.text);
  return { [inst.id]: { component: { ...inst.component, overrides: setOverride(inst.component.overrides, split.path, { text }) } } };
}
