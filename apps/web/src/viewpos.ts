import type { Matrix } from "@moqli/model";
import { invert } from "./editing.ts";

/**
 * Position einer Ebene für die Lesefassung „Maße“ im Inspektor (Nachlese):
 * wie im Bearbeitungsmodus und in Figma der Ursprung der Ebene (linke obere Ecke
 * vor der Drehung), nicht die linke obere Ecke des gedrehten Umrisses. Verschachtelte
 * Ebenen werden im Koordinatensystem des obersten Frames angegeben.
 */
export function layerOrigin(world: Matrix, topWorld?: Matrix): { x: number; y: number } {
  if (!topWorld) return { x: world[4], y: world[5] };
  const m = invert(topWorld);
  const r = (v: number) => (Math.abs(v) < 1e-9 ? 0 : Math.round(v * 1e6) / 1e6);
  return { x: r(m[0] * world[4] + m[2] * world[5] + m[4]), y: r(m[1] * world[4] + m[3] * world[5] + m[5]) };
}
