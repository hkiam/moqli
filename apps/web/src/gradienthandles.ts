/**
 * Verlaufsgriffe auf der Fläche (wie in Figma): Anfang A, Ende B und Breite C im Knotenraum (px).
 * Die Verlaufsmatrix bildet den Einheits-Verlaufsraum auf den normierten Knotenraum (0..1) ab; linear läuft
 * von (0, ½) nach (1, ½), radial/Winkel/Raute haben die Mitte (½, ½) und den Radius ½.
 */
import type { Matrix, Paint } from "@moqli/model";

type Pt = { x: number; y: number };
type GradientType = Extract<Paint, { stops: unknown }>["type"];
export type GradientHandles = [Pt, Pt, Pt];

/** Punkte im Verlaufsraum: Anfang, Ende, Breite */
const BASE = (type: GradientType): GradientHandles =>
  type === "linear-gradient" ? [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0, y: 1 }] : [{ x: 0.5, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }];

export function gradientHandles(type: GradientType, t: Matrix, size: Pt): GradientHandles {
  const ap = (q: Pt) => ({ x: (t[0] * q.x + t[2] * q.y + t[4]) * size.x, y: (t[1] * q.x + t[3] * q.y + t[5]) * size.y });
  const [a, b, c] = BASE(type);
  return [ap(a), ap(b), ap(c)];
}

/** Verlaufsmatrix aus den drei Griffen (Knotenraum px) */
export function gradientFromHandles(type: GradientType, h: GradientHandles, size: Pt): Matrix {
  const sx = size.x || 1, sy = size.y || 1;
  const [A, B, C] = h.map((q) => ({ x: q.x / sx, y: q.y / sy })) as GradientHandles;
  const [a, b, c] = BASE(type);
  // Spalten aus den Differenzen (b − a liegt auf der x-, c − a auf der y-Achse)
  const ex = b.x - a.x, ey = c.y - a.y;
  const m0 = (B.x - A.x) / ex, m1 = (B.y - A.y) / ex, m2 = (C.x - A.x) / ey, m3 = (C.y - A.y) / ey;
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return [r(m0), r(m1), r(m2), r(m3), r(A.x - m0 * a.x - m2 * a.y), r(A.y - m1 * a.x - m3 * a.y)];
}

/**
 * Griff verschieben: Anfang/Ende drehen und skalieren die Breite mit (gleiche Lage relativ zur Achse),
 * die Breite bleibt senkrecht zur Achse.
 */
export function moveGradientHandle(h: GradientHandles, which: 0 | 1 | 2, p: Pt): GradientHandles {
  const [A, B, C] = h;
  const u = { x: B.x - A.x, y: B.y - A.y }, w = { x: C.x - A.x, y: C.y - A.y };
  const len2 = u.x * u.x + u.y * u.y || 1;
  const perp = (v: Pt) => ({ x: -v.y, y: v.x });
  const pu = perp(u);
  if (which === 2) {
    const beta = ((p.x - A.x) * pu.x + (p.y - A.y) * pu.y) / len2;
    return [A, B, { x: A.x + beta * pu.x, y: A.y + beta * pu.y }];
  }
  const alpha = (w.x * u.x + w.y * u.y) / len2, beta = (w.x * pu.x + w.y * pu.y) / len2;
  const A2 = which === 0 ? p : A, B2 = which === 1 ? p : B;
  const u2 = { x: B2.x - A2.x, y: B2.y - A2.y }, pu2 = perp(u2);
  return [A2, B2, { x: A2.x + alpha * u2.x + beta * pu2.x, y: A2.y + alpha * u2.y + beta * pu2.y }];
}
