/** Farbumrechnung für den eigenen Farbwähler: RGB (0–1) ↔ HSB/HSV (h 0–360, s/v 0–1) ↔ HSL (h 0–360, s/l 0–1) */
export interface Rgb { r: number; g: number; b: number }
export interface Hsv { h: number; s: number; v: number }
export interface Hsl { h: number; s: number; l: number }

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function hueOf(r: number, g: number, b: number, max: number, d: number): number {
  if (d === 0) return 0;
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

export function rgbToHsv({ r, g, b }: Rgb): Hsv {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  return { h: hueOf(r, g, b, max, d), s: max === 0 ? 0 : d / max, v: max };
}

export function hsvToRgb({ h, s, v }: Hsv): Rgb {
  const f = (n: number) => {
    const k = (n + ((h % 360) + 360) % 360 / 60) % 6;
    return clamp01(v - v * s * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return { r: f(5), g: f(3), b: f(1) };
}

export function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return { h: hueOf(r, g, b, max, d), s: clamp01(s), l };
}

export function hslToRgb({ h, s, l }: Hsl): Rgb {
  const v = l + s * Math.min(l, 1 - l);
  return hsvToRgb({ h, s: v === 0 ? 0 : 2 * (1 - l / v), v });
}

/** Gleiche Farbe bis auf einen halben 8-Bit-Schritt (verhindert, dass der Farbton beim Zurückrechnen springt) */
export function sameRgb(a: Rgb, b: Rgb): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) < 0.5 / 255;
  return near(a.r, b.r) && near(a.g, b.g) && near(a.b, b.b);
}
