/**
 * Eigenschaften kopieren und einfügen (wie Figma ⌥⌘C/⌥⌘V): Füllungen, Kontur, Effekte, Deckkraft, Mischmodus,
 * Eckenradius und – zwischen Texten – der Textstil. Geometrie, Name und Inhalt bleiben.
 */
import type { BlendMode, Effect, Node, Paint, Stroke, TextStyle } from "@moqli/model";

export interface PropsClip {
  fills: Paint[];
  stroke?: Stroke;
  effects: Effect[];
  opacity: number;
  blendMode: BlendMode;
  cornerRadius?: Node["cornerRadius"];
  text?: TextStyle;
}

const CORNERS = new Set<Node["type"]>(["frame", "component", "component-set", "instance", "rectangle", "section"]);
const CONTAINERS = new Set<Node["type"]>(["frame", "component", "component-set", "instance", "group", "section", "boolean"]);

export function copyProps(n: Node): PropsClip {
  return structuredClone({
    fills: n.fills, effects: n.effects, opacity: n.opacity, blendMode: n.blendMode,
    ...(n.stroke ? { stroke: n.stroke } : {}),
    ...(CORNERS.has(n.type) && n.cornerRadius !== undefined ? { cornerRadius: n.cornerRadius } : {}),
    ...(n.text ? { text: n.text.style } : {}),
  });
}

/** Änderung für eine Zielebene (ohne Textstil – den setzt der Aufrufer über das Neusetzen des Textes) */
export function propsPatch(target: Node, p: PropsClip): Partial<Node> {
  const blendMode = p.blendMode === "pass-through" && !CONTAINERS.has(target.type) ? "normal" : p.blendMode;
  return structuredClone({
    fills: p.fills, effects: p.effects, opacity: p.opacity, blendMode,
    stroke: target.type === "text" && !target.stroke ? undefined : p.stroke,
    ...(CORNERS.has(target.type) ? { cornerRadius: p.cornerRadius ?? 0 } : {}),
  });
}
