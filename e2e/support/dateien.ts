/**
 * Hilfen für heruntergeladene Dateien (Export-Tests): Bildmaße aus PNG, JPEG und WebP lesen, ZIP entpacken,
 * PDF- und SVG-Kennzeichen prüfen – ohne zusätzliche Abhängigkeiten außer fflate.
 */
import type { Download, Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";

export interface Geladen { name: string; daten: Buffer }

/** zuletzt heruntergeladene Datei je Szenario (Schlüssel: die Welt des Szenarios) – gemeinsam für Export und Import */
export const heruntergeladen = new WeakMap<object, Geladen>();

/** Führt die Aktion aus und liefert die dabei heruntergeladene Datei */
export async function herunterladen(page: Page, aktion: () => Promise<unknown>): Promise<Geladen> {
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), aktion()]);
  return lesen(dl);
}

export async function lesen(dl: Download): Promise<Geladen> {
  const pfad = await dl.path();
  return { name: dl.suggestedFilename(), daten: readFileSync(pfad) };
}

export type Bildformat = "png" | "jpg" | "webp" | "svg" | "pdf" | "unbekannt";

export function formatVon(b: Buffer): Bildformat {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b[0] === 0xff && b[1] === 0xd8) return "jpg";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (/^\s*(<\?xml[^>]*>\s*)?<svg/.test(b.subarray(0, 300).toString("utf8"))) return "svg";
  return "unbekannt";
}

/** Pixelmaße eines Rasterbilds (PNG, JPEG, WebP) */
export function bildMasse(b: Buffer): { breite: number; hoehe: number; alpha?: boolean } {
  const f = formatVon(b);
  if (f === "png") return { breite: b.readUInt32BE(16), hoehe: b.readUInt32BE(20), alpha: b[25] === 6 || b[25] === 4 };
  if (f === "jpg") {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1]!;
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { breite: b.readUInt16BE(i + 7), hoehe: b.readUInt16BE(i + 5), alpha: false };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  if (f === "webp") {
    const chunk = b.subarray(12, 16).toString("latin1");
    if (chunk === "VP8X") return { breite: 1 + b.readUIntLE(24, 3), hoehe: 1 + b.readUIntLE(27, 3) };
    if (chunk === "VP8L") { const v = b.readUInt32LE(21); return { breite: (v & 0x3fff) + 1, hoehe: ((v >> 14) & 0x3fff) + 1 }; }
    if (chunk === "VP8 ") return { breite: b.readUInt16LE(26) & 0x3fff, hoehe: b.readUInt16LE(28) & 0x3fff };
  }
  throw new Error(`Bildmaße nicht lesbar (Format ${f})`);
}

/** Einträge eines ZIP-Archivs (Name → Inhalt) */
export function entpacken(b: Buffer): Record<string, Buffer> {
  const out: Record<string, Buffer> = {};
  for (const [k, v] of Object.entries(unzipSync(new Uint8Array(b)))) out[k] = Buffer.from(v);
  return out;
}

/** Breite und Höhe aus dem SVG-Wurzelelement (width/height oder viewBox) */
export function svgMasse(b: Buffer): { breite: number; hoehe: number } {
  const kopf = /<svg[^>]*>/.exec(b.toString("utf8"))?.[0] ?? "";
  const w = /\bwidth="([\d.]+)/.exec(kopf)?.[1], h = /\bheight="([\d.]+)/.exec(kopf)?.[1];
  if (w && h) return { breite: Number(w), hoehe: Number(h) };
  const vb = /viewBox="[\d.-]+ [\d.-]+ ([\d.]+) ([\d.]+)"/.exec(kopf);
  if (vb) return { breite: Number(vb[1]), hoehe: Number(vb[2]) };
  throw new Error("SVG ohne Maße");
}

/** Seitenmaße der ersten PDF-Seite (MediaBox, in pt) */
export function pdfSeite(b: Buffer): { breite: number; hoehe: number } {
  const m = /\/MediaBox\s*\[\s*([\d.-]+)\s+([\d.-]+)\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(b.toString("latin1"));
  if (!m) throw new Error("PDF ohne MediaBox");
  return { breite: Number(m[3]) - Number(m[1]), hoehe: Number(m[4]) - Number(m[2]) };
}
