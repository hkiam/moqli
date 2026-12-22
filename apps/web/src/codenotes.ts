/**
 * Annotationen im erzeugten Code (Welle 14.1): Notizen als Kommentare – im React-Code über dem jeweiligen
 * Element (wie `generate_code` auf dem Server), im CSS über der Regel; Maße als eigene Kommentarzeile.
 * Ausgeblendete Kategorien (Filter) fehlen auch im Code.
 */
import type { AnnotationCategory } from "@moqli/model";
import type { Annotation } from "./api.ts";
import { annotationShown } from "./annfilter.ts";

const label = (a: Annotation, cats: readonly AnnotationCategory[]) => {
  const c = a.category ? cats.find((x) => x.id === a.category!.id) : undefined;
  return c ? `[${c.name}] ` : "";
};

const noteText = (a: Annotation, cats: readonly AnnotationCategory[]) => {
  const props = Object.entries(a.properties).map(([k, v]) => `${k}: ${v}`).join("; ");
  return `${label(a, cats)}${[a.text, props].filter(Boolean).join(" – ")}`;
};

/** Notizen je Adresse für `generateReact({ notes })` */
export function reactNotes(list: readonly Annotation[], cats: readonly AnnotationCategory[], hidden: ReadonlySet<string> = new Set()): Record<string, string[]> {
  const known = new Set(cats.map((c) => c.id));
  const out: Record<string, string[]> = {};
  for (const a of list) {
    if (a.kind !== "note" || a.missing || !annotationShown(a, hidden, known)) continue;
    const t = noteText(a, cats);
    if (t) (out[a.address] ??= []).push(t);
  }
  return out;
}

/** Kommentarzeilen zur gewählten Ebene (Notizen und Maße), z. B. über CSS */
export function noteLines(list: readonly Annotation[], address: string, cats: readonly AnnotationCategory[], hidden: ReadonlySet<string> = new Set(), unit: (px: number) => string = (v) => `${v}px`): string[] {
  const known = new Set(cats.map((c) => c.id));
  const out: string[] = [];
  for (const a of list) {
    if (a.missing || !annotationShown(a, hidden, known)) continue;
    if (a.kind === "note" && a.address === address) { const t = noteText(a, cats); if (t) out.push(`Annotation ${t}`); }
    if (a.kind === "measure" && (a.address === address || a.measureTo?.address === address)) {
      const other = a.address === address ? a.measureTo!.name : a.name;
      out.push(`${label(a, cats)}Maß zu „${other ?? "?"}“: ${a.values.length ? a.values.map((v) => `${unit(v.value)} ${v.axis === "x" ? "waagerecht" : "senkrecht"}`).join(", ") : "überlappt"}`);
    }
  }
  return out;
}

/** Kommentarblock für CSS (ohne Zeilen: leer); `*\/` im Text wird entschärft */
export function cssComment(lines: readonly string[]): string {
  if (!lines.length) return "";
  return `/*\n${lines.map((l) => ` * ${l.replace(/\*\//g, "* /").replace(/\n/g, "\n *   ")}`).join("\n")}\n */\n`;
}
