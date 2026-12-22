/**
 * Annotationen im Dev Mode: Notizen an Ebenen mit angehefteten Eigenschaften (Werte werden immer aus
 * der aktuellen Version gelesen, veralten also nicht) und Maße zwischen zwei Ebenen.
 */
import type { MoqliDocument, Node } from "@moqli/model";
import { nodeToCss } from "./index.ts";

export const ANNOTATION_PROPERTIES = ["width", "height", "fill", "stroke", "radius", "padding", "gap", "typography", "opacity", "effects"] as const;
export type AnnotationProperty = (typeof ANNOTATION_PROPERTIES)[number];

export const ANNOTATION_PROPERTY_LABEL: Record<AnnotationProperty, string> = {
  width: "Breite", height: "Höhe", fill: "Füllung", stroke: "Kontur", radius: "Eckenradius", padding: "Innenabstand",
  gap: "Abstand", typography: "Typografie", opacity: "Deckkraft", effects: "Effekte",
};

const r2 = (v: number) => `${Math.round(v * 100) / 100}`;

/** Aktuelle Werte der angehefteten Eigenschaften (fehlt eine, steht „–“). */
export function annotationValues(doc: MoqliDocument, n: Node, props: readonly string[]): Record<string, string> {
  const css = nodeToCss(doc, n, { isRoot: true });
  const out: Record<string, string> = {};
  // feste Reihenfolge, unabhängig davon, in welcher Reihenfolge angeheftet wurde
  const order = (p: string) => { const i = ANNOTATION_PROPERTIES.indexOf(p as AnnotationProperty); return i < 0 ? 99 : i; };
  for (const p of [...props].sort((a, b) => order(a) - order(b))) {
    let v: string | undefined;
    switch (p as AnnotationProperty) {
      case "width": v = r2(n.size.x); break;
      case "height": v = r2(n.size.y); break;
      case "fill": v = n.type === "text" ? css["color"] : css["background"]; break;
      case "stroke": v = css["border"] ?? (n.stroke ? css["box-shadow"] : undefined); break;
      case "radius": v = css["border-radius"]; break;
      case "padding": v = css["padding"]; break;
      case "gap": v = css["gap"]; break;
      case "typography": v = n.text ? [css["font-family"]?.replace(/"/g, ""), css["font-size"], css["font-weight"] ?? "400", css["line-height"] ? `/ ${css["line-height"]}` : ""].filter(Boolean).join(" ") : undefined; break;
      case "opacity": v = r2(n.opacity); break;
      case "effects": v = css["box-shadow"] && !n.stroke ? css["box-shadow"] : css["filter"] ?? css["backdrop-filter"]; break;
      default: continue;
    }
    out[p] = v ?? "–";
  }
  return out;
}
