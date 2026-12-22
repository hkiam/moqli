/**
 * Sprachansicht auf der Zeichenfläche: Texte mit Schlüssel werden beim Zeichnen durch die Übersetzung ersetzt und
 * mit der Textengine neu gesetzt (RTL: Richtung und Ausrichtung gespiegelt). Das Dokument bleibt unverändert;
 * die genaue Prüfung mit nachgezogenem Layout macht die Sprachvorschau (LanguageView).
 */
import { derivedValue, translateNode, type Language, type MessageValues, type MoqliDocument, type Node } from "@moqli/model";
import { layoutText } from "@moqli/text";
import type { FontService } from "./fonts.ts";

/** Schriften eines Textknotens als Schlüssel (Familie|Schnitt|Gewicht je Stil, auch Abschnittsstile) */
function nodeFonts(n: Node | undefined): string {
  const t = n?.text;
  if (!t) return "";
  const key = (s: { fontFamily?: string; fontStyle?: string; fontWeight?: number } | undefined) => (s?.fontFamily ? `${s.fontFamily}|${s.fontStyle}|${s.fontWeight ?? ""}` : "");
  return t.runs?.length ? [key(t.style), ...t.runs.map((r) => key(r.style))].join("\n") : key(t.style);
}

const fontKeys = new WeakMap<MoqliDocument, string>();
/**
 * Alle in der Datei benutzten Schriften als Schlüssel (sortiert). Gemerkt je Dokumentstand und über Änderungen ohne
 * neue Schrift hinweg weiterverwendet (Herkunft, `derivedValue`): Die Sprachansicht baut ihren Text-Hook nur neu, wenn
 * eine Schrift dazukommt – nicht bei jeder Live-Änderung (sonst zeichnete die Szene jedes Mal die ganze Seite neu,
 * Review-Korrekturen Darstellung).
 */
export function documentFontKeys(doc: MoqliDocument): string {
  return derivedValue(fontKeys, doc, (d) => {
    const all = new Set<string>();
    for (const n of Object.values(d.nodes)) for (const k of nodeFonts(n).split("\n")) if (k) all.add(k);
    return [...all].sort().join("\n");
  }, { relevant: (a, b) => nodeFonts(a) !== nodeFonts(b) });
}

/** Schriften aller Texte der Datei laden (für synchronen Satz beim Zeichnen) */
export async function ensureDocumentFonts(fonts: FontService, doc: MoqliDocument): Promise<void> {
  const want = new Map<string, [string, string, number | undefined]>();
  const add = (s: { fontFamily?: string; fontStyle?: string; fontWeight?: number } | undefined) => { if (s?.fontFamily) want.set(`${s.fontFamily}|${s.fontStyle}|${s.fontWeight ?? ""}`, [s.fontFamily, s.fontStyle ?? "Regular", s.fontWeight]); };
  for (const n of Object.values(doc.nodes)) if (n.text) { add(n.text.style); for (const r of n.text.runs ?? []) add(r.style); }
  await Promise.all([...want.values()].map(([f, s, w]) => fonts.ensure(f, s, w).catch(() => fonts.ensure(fonts.lib.fallbackFamily, "Regular").catch(() => {}))));
}

/**
 * Text-Hook für den Renderer: übersetzt und setzt neu (mit Zwischenspeicher). `paths` ist die (veränderliche)
 * Pfadtabelle des Ansichtsdokuments – neue Glyphen landen dort, bevor der Renderer sie braucht.
 */
export function languageTextHook(doc: MoqliDocument, lang: Language, fonts: FontService, paths: Record<string, string>, values?: MessageValues): (node: Node) => Node {
  const cache = new Map<string, Node>();
  return (node) => {
    if (!node.text?.key) return node;
    const k = `${node.text.key}|${node.text.characters}|${node.size.x}|${node.size.y}|${node.text.autoResize}|${node.text.style.fontFamily}|${node.text.style.fontSize}|${node.text.style.textAlign}`;
    const hit = cache.get(k);
    if (hit) return { ...node, text: hit.text, size: hit.size, derived: hit.derived };
    const t = translateNode(doc, node, lang, values);
    if (!t) return node;
    let out: Node = { ...node, text: t.text };
    try {
      const r = layoutText(fonts.lib, t.text, node.size, paths);
      Object.assign(paths, r.paths);
      out = { ...out, size: r.size, derived: { ...node.derived, text: r.derived } };
    } catch { /* ohne Schrift: alte Glyphen */ }
    if (cache.size > 5000) cache.clear();
    cache.set(k, out);
    return out;
  };
}
