/**
 * Stile anwenden (Inspektor, Assets-Panel, Ziehen auf die Fläche): reine Hilfen ohne React.
 */
import { styleParagraphSpacing, textStyleValues, type Color, type Node, type Style, type StyleKind, type TextStyle, type Variable, type VariableCollection } from "@moqli/model";
import type { TextChange } from "./textedit.ts";
import { leafOf, sortStyles } from "./styletree.ts";

/**
 * Textänderung für einen Textstil: Stilwerte (Schreibung und Dekoration ausdrücklich, damit ein Stil ohne sie
 * die der Ebene entfernt) und – wenn der Stil ihn festlegt – der Absatzabstand.
 */
export function textStyleChange(style: Style): TextChange {
  const t = style.text;
  if (!t) return {};
  const ps = styleParagraphSpacing(style);
  const values: Partial<TextStyle> = { ...textStyleValues(t), textCase: t.textCase, textDecoration: t.textDecoration };
  return { style: values, ...(ps ? { block: ps } : {}) };
}

/** Welche Verknüpfung ein Stil an einer Ebene bekommt (Farbstil = Füllung, Textstil nur an Texten, Raster nur an Rahmen) */
export function styleKindFor(node: Pick<Node, "type">, type: Style["type"]): StyleKind | undefined {
  switch (type) {
    case "paint": return "fill";
    case "effect": return "effect";
    case "text": return node.type === "text" ? "text" : undefined;
    case "grid": return node.type === "frame" || node.type === "component" || node.type === "instance" ? "grid" : undefined;
  }
}

/**
 * Füllung an eine Farbvariable binden: die oberste sichtbare Vollfarbe bekommt Variable und Farbe; ohne eine
 * Vollfarbe kommt eine neue Füllung dazu (wie Figma beim Wählen einer Farbe ohne Füllung).
 */
export function fillWithVariable(node: Pick<Node, "fills">, variableId: string, color: Color): Pick<Node, "fills"> {
  const fills = [...(node.fills ?? [])];
  let k = -1;
  for (let i = fills.length - 1; i >= 0; i--) if (fills[i]!.type === "solid" && fills[i]!.visible) { k = i; break; }
  const variable = { variableId };
  if (k < 0) return { fills: [...fills, { type: "solid", color, opacity: 1, visible: true, blendMode: "normal", variable }] };
  const p = fills[k]!;
  if (p.type === "solid") fills[k] = { ...p, color, variable };
  return { fills };
}

const hiddenName = (s: string) => s.startsWith("_") || s.startsWith(".");
const matches = (name: string, q: string) => !q || name.toLowerCase().includes(q);

export const STYLE_TYPE_LABEL: Record<Style["type"], string> = { paint: "Farbstile", text: "Textstile", effect: "Effektstile", grid: "Rasterstile" };

/** Stile für das Assets-Panel: je Art (Farbe, Text, Effekte, Raster) in Anzeigereihenfolge, versteckte („_“, „.“) nicht */
export function assetStyleGroups(styles: readonly Style[], q = ""): { type: Style["type"]; label: string; items: Style[] }[] {
  const order: Style["type"][] = ["paint", "text", "effect", "grid"];
  const shown = sortStyles(styles.filter((s) => !hiddenName(leafOf(s.name)) && matches(s.name, q)));
  return order.flatMap((type) => { const items = shown.filter((s) => s.type === type); return items.length ? [{ type, label: STYLE_TYPE_LABEL[type], items }] : []; });
}

/** Variablen für das Assets-Panel: je Collection (nach Name), in ihrer Reihenfolge; nicht veröffentlichte nur auf Wunsch */
export function assetVariableGroups(variables: readonly Variable[], collections: Record<string, Pick<VariableCollection, "name">>, q = "", opts: { withHidden?: boolean } = {}): { id: string; name: string; items: Variable[] }[] {
  const by = new Map<string, Variable[]>();
  for (const v of variables) {
    if ((!opts.withHidden && v.hiddenFromPublishing) || hiddenName(v.name) || !(matches(v.name, q) || matches(collections[v.collectionId]?.name ?? "", q))) continue;
    by.set(v.collectionId, [...(by.get(v.collectionId) ?? []), v]);
  }
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...by].map(([id, items]) => ({ id, name: collections[id]?.name ?? "Variablen", items: items.sort((a, b) => (a.position && b.position ? cmp(a.position, b.position) : a.position ? -1 : b.position ? 1 : 0) || a.name.localeCompare(b.name)) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Treffer für das Ablegen: der tiefste Treffer am Punkt, der `accept` erfüllt (z. B. keine Ebenen in Instanzen) */
export function deepestHitAt<H extends { address: string; depth: number; bounds: { x: number; y: number; w: number; h: number } }>(hits: readonly H[], x: number, y: number, accept: (h: H) => boolean): H | undefined {
  let best: H | undefined;
  for (const h of hits) {
    const b = h.bounds;
    if (x < b.x || y < b.y || x > b.x + b.w || y > b.y + b.h || !accept(h)) continue;
    if (!best || h.depth >= best.depth) best = h;
  }
  return best;
}
