/**
 * Textbefehle (Welle 8.7): Ausrichten (⌥⌘L/T/R/J), Listen (⇧⌘7/8) und Schriftgröße (⇧⌘</>) als Änderung für
 * `textFields` – für gewählte Textebenen (ganzer Text) und beim Bearbeiten (markierter Bereich bzw. Absatz am Cursor).
 */
import { styleAt, type TextData } from "@moqli/model";
import { paragraphsIn, type TextChange } from "./textedit.ts";
import type { TextCommand } from "./TextEditor.tsx";

const ALIGN = { "text.alignLeft": "left", "text.alignCenter": "center", "text.alignRight": "right", "text.alignJustify": "justify" } as const;

/** Änderung für einen Textbefehl; `range` = Bereich beim Bearbeiten (auch leer: Cursor). Link: undefined (Dialog) */
export function textCommandChange(kind: TextCommand, text: TextData, range?: [number, number]): TextChange | undefined {
  if (kind in ALIGN) return { style: { textAlign: ALIGN[kind as keyof typeof ALIGN] } };
  if (kind === "text.listOrdered" || kind === "text.listUnordered") {
    const want = kind === "text.listOrdered" ? "ordered" : "unordered";
    // Umschalter: hat der erste betroffene Absatz schon diese Liste, wird sie entfernt
    const [p0] = range ? paragraphsIn(text.characters, range[0], range[1]) : [0];
    const has = text.paragraphs?.[p0]?.list === want;
    return { list: has ? null : want, ...(range ? { range } : {}) };
  }
  if (kind === "text.sizeUp" || kind === "text.sizeDown") {
    const span = range && range[1] > range[0] ? range : undefined;
    const size = (span ? styleAt(text, span[0]).style : text.style).fontSize;
    const next = Math.max(1, Math.round(size) + (kind === "text.sizeUp" ? 1 : -1));
    return { style: { fontSize: next }, ...(span ? { range: span } : {}) };
  }
  return undefined;
}

/** Link-Eingabe: leer = Link entfernen, ohne Schema wird https:// ergänzt (außer `node:` für Bildschirme) */
export function normalizeLink(input: string): string | undefined {
  const t = input.trim();
  if (!t || t === "https://") return undefined;
  if (/^(https?:|mailto:|tel:|node:)/i.test(t)) return t;
  return `https://${t}`;
}
