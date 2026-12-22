/** Minimale Typen für opentype.js 2.0 (das Paket bringt keine mit) – nur was die Textengine nutzt. */
declare module "opentype.js" {
  export interface PathCommand { type: "M" | "L" | "C" | "Q" | "Z"; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number }
  export interface Glyph { index: number; advanceWidth?: number; unicode?: number; path: { commands: PathCommand[] } }
  export interface RenderOptions { kerning?: boolean; features?: unknown; letterSpacing?: number }
  export interface Font {
    unitsPerEm: number;
    ascender: number;
    descender: number;
    names: Record<string, Record<string, string> | undefined>;
    tables: {
      hhea?: { lineGap?: number };
      os2?: { usWeightClass?: number; fsSelection?: number; sTypoLineGap?: number };
      post?: { underlinePosition?: number; underlineThickness?: number; italicAngle?: number };
      head?: { macStyle?: number };
    };
    charToGlyph(c: string): Glyph;
    glyphs: { get(index: number): Glyph };
    substitution?: {
      getSingle(feature: string, script: string, language: string): { sub: number; by: number }[];
      getLigatures(feature: string, script: string, language: string): { sub: number[]; by: number }[];
    };
    getKerningValue(left: Glyph, right: Glyph): number;
    forEachGlyph(text: string, x: number, y: number, fontSize: number, options: RenderOptions | undefined, cb: (glyph: Glyph, x: number, y: number, fontSize: number) => void): number;
  }
  export function parse(buffer: ArrayBuffer): Font;
}
