/**
 * Tastaturlayout (Welle 17.5, wie Figmas Einstellung „Tastaturlayout“): Satzzeichen-Kürzel des Befehlsverzeichnisses sind
 * nach der US-Tastatur benannt („Mod+]“, „Mod+/“, „Mod+=“). Je Layout bildet eine Tabelle sie auf die dort erreichbare
 * Taste ab (deutsch: ] → Ä, [ → Ö, = → +, / → #) – für das Erkennen eines Tastendrucks und für die Anzeige.
 * Buchstaben zählen weiter nach dem Zeichen; mit ⌥ (der Mac liefert dann Sonderzeichen) nach der Lage, übersetzt mit
 * dem Layout (deutsch ⌥Z an der Lage „KeyY“).
 *
 * Reine Logik ohne React – getestet in apps/web/test/tastaturlayout-17.5.test.ts.
 */

export type KeyboardLayoutId = "us" | "uk" | "de" | "ch" | "fr";
/** Gespeicherte Einstellung: „auto“ erkennt das Layout über `navigator.keyboard.getLayoutMap()` */
export type KeyboardLayoutPref = "auto" | KeyboardLayoutId;

export const KEYBOARD_LAYOUTS: { id: KeyboardLayoutId; label: string }[] = [
  { id: "de", label: "Deutsch (QWERTZ)" },
  { id: "ch", label: "Deutsch (Schweiz)" },
  { id: "us", label: "Englisch (US)" },
  { id: "uk", label: "Englisch (UK)" },
  { id: "fr", label: "Französisch (AZERTY)" },
];

export const isKeyboardLayoutPref = (v: unknown): v is KeyboardLayoutPref => v === "auto" || KEYBOARD_LAYOUTS.some((l) => l.id === v);

/** Eine Taste des Layouts, die ein US-Satzzeichen ersetzt */
export interface Stroke {
  /** Zeichen, das die Taste liefert (e.key, klein) */
  key: string;
  /** Lage der Taste (e.code) – zählt mit ⌥ bzw. bei verlangtem ⇧ (das Zeichen ändert sich dann) und bei toten Tasten */
  code?: string;
  /** Das Zeichen braucht auf diesem Layout selbst ⇧ (deutsch „/“ = ⇧7): passt dann nur zu Belegungen ohne ⇧ */
  shifted?: boolean;
}

export interface LayoutEntry {
  /** Anzeige der Taste („Ä“) */
  label: string;
  strokes: Stroke[];
}

/** US-Satzzeichen, die je Layout abgebildet werden */
export const LAYOUT_SYMBOLS = ["[", "]", ";", "'", "/", "\\", "`", "=", "+", "-", ",", ".", "<", ">"] as const;

const e = (label: string, ...strokes: Stroke[]): LayoutEntry => ({ label, strokes });

const US: Record<string, LayoutEntry> = {
  "[": e("[", { key: "[", code: "BracketLeft" }),
  "]": e("]", { key: "]", code: "BracketRight" }),
  ";": e(";", { key: ";", code: "Semicolon" }),
  "'": e("'", { key: "'", code: "Quote" }),
  "/": e("/", { key: "/", code: "Slash" }),
  "\\": e("\\", { key: "\\", code: "Backslash" }),
  "`": e("`", { key: "`", code: "Backquote" }),
  "=": e("=", { key: "=", code: "Equal" }),
  // „+“ liegt auf ⇧=; Umschalt wird bei Satzzeichen ohne ⇧ in der Belegung nicht geprüft
  "+": e("+", { key: "+" }, { key: "=", code: "Equal" }),
  "-": e("-", { key: "-", code: "Minus" }),
  ",": e(",", { key: ",", code: "Comma" }),
  ".": e(".", { key: ".", code: "Period" }),
  // Figma ⇧⌘, / ⇧⌘.: „<“ und „>“ entstehen mit ⇧
  "<": e("<", { key: "<" }),
  ">": e(">", { key: ">" }),
};

/**
 * Tabellen je Layout: nur Abweichungen von der US-Tabelle. Die erste Taste ist die angezeigte.
 * Deutsch: [ ] → Ö Ä (die Tasten an der US-Lage von ; und '), ' → Ü, / → # (dort liegt die US-Taste \), \ → ß,
 * = und + → +, - bleibt -, ; → , (nicht belegt). „<“/„>“ bleiben die eigene Taste links unten.
 */
const LAYOUTS: Record<KeyboardLayoutId, Record<string, LayoutEntry>> = {
  us: US,
  uk: {
    ...US,
    // PC: „#“ liegt dort, wo in den USA „\“ liegt; „\“ links unten (Mac: wie US)
    "\\": e("\\", { key: "\\", code: "IntlBackslash" }, { key: "#", code: "Backslash" }),
  },
  de: {
    ...US,
    "[": e("Ö", { key: "ö", code: "Semicolon" }),
    "]": e("Ä", { key: "ä", code: "Quote" }),
    "'": e("Ü", { key: "ü", code: "BracketLeft" }),
    ";": e("´", { key: "´", code: "Equal" }),
    "/": e("#", { key: "#", code: "Backslash" }),
    "\\": e("ß", { key: "ß", code: "Minus" }),
    "`": e("^", { key: "^", code: "Backquote" }),
    "=": e("+", { key: "+", code: "BracketRight" }),
    "+": e("+", { key: "+", code: "BracketRight" }),
    "-": e("-", { key: "-", code: "Slash" }),
    ",": e(",", { key: ",", code: "Comma" }),
    ".": e(".", { key: ".", code: "Period" }),
  },
  ch: {
    ...US,
    "[": e("Ö", { key: "ö", code: "Semicolon" }),
    "]": e("Ä", { key: "ä", code: "Quote" }),
    "'": e("Ü", { key: "ü", code: "BracketLeft" }),
    ";": e("¨", { key: "¨", code: "BracketRight" }),
    "/": e("$", { key: "$", code: "Backslash" }),
    "\\": e("§", { key: "§", code: "Backquote" }),
    "`": e("'", { key: "'", code: "Minus" }),
    // „+“ ist ⇧1 (= „Alles zeigen“) – Vergrößern deshalb wie in Figma auf der Taste rechts neben der 0 („^“, tot)
    "=": e("^", { key: "^", code: "Equal" }),
    "+": e("^", { key: "^", code: "Equal" }),
    "-": e("-", { key: "-", code: "Slash" }),
  },
  fr: {
    ...US,
    // Windows-AZERTY; auf dem Mac liegen „=“ und „-“ anders, die Zeichen passen trotzdem
    "[": e("^", { key: "^", code: "BracketLeft" }),
    "]": e("$", { key: "$", code: "BracketRight" }),
    "'": e("Ù", { key: "ù", code: "Quote" }),
    ";": e(";", { key: ";", code: "Comma" }),
    // „!“ rechts neben „:“ (Windows); auf dem Mac liegt „!“ unter der 8 und gilt dort als Ziffer
    "/": e("!", { key: "!", code: "Slash" }),
    "\\": e("*", { key: "*", code: "Backslash" }),
    "`": e("²", { key: "²", code: "Backquote" }),
    "=": e("=", { key: "=", code: "Equal" }),
    "+": e("=", { key: "=", code: "Equal" }, { key: "+", shifted: true }),
    // „-“ liegt unter der 6 (dort gilt die Ziffer: Deckkraft 60 %) – deshalb zusätzlich „)“ rechts neben der 0
    "-": e("-", { key: "-" }, { key: ")", code: "Minus" }),
    ",": e(",", { key: ",", code: "KeyM" }),
    ".": e(":", { key: ":", code: "Period" }),
  },
};

/** Abbildungstabelle eines Layouts */
export function layoutTable(id: KeyboardLayoutId): Record<string, LayoutEntry> { return LAYOUTS[id]; }

/** Buchstaben, deren Lage sich vom US-Layout unterscheidet (für ⌥-Kürzel, die nach der Lage zählen) */
const LETTER_SWAPS: Record<KeyboardLayoutId, Record<string, string>> = {
  us: {}, uk: {},
  de: { KeyY: "z", KeyZ: "y" },
  ch: { KeyY: "z", KeyZ: "y" },
  fr: { KeyQ: "a", KeyA: "q", KeyW: "z", KeyZ: "w", Semicolon: "m", KeyM: "," },
};

/** Aktives Layout: Tabelle plus (bei erkanntem Layout) die Zeichen je Lage aus dem Browser */
export interface ActiveLayout {
  id: KeyboardLayoutId;
  /** Zeichen je e.code, aus `navigator.keyboard.getLayoutMap()` (nur „Automatisch erkennen“) */
  map?: ReadonlyMap<string, string>;
}

/** Buchstabe an einer Lage (e.code) auf diesem Layout; undefined, wenn dort kein Buchstabe liegt */
export function letterAt(layout: ActiveLayout, code: string): string | undefined {
  const fromMap = layout.map?.get(code)?.toLowerCase();
  if (fromMap !== undefined) return /^[a-z]$/.test(fromMap) ? fromMap : undefined;
  const swapped = LETTER_SWAPS[layout.id][code];
  if (swapped) return /^[a-z]$/.test(swapped) ? swapped : undefined;
  return /^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase();
}

/** Ausschnitt eines KeyboardEvent, den die Zuordnung braucht */
export type KeyLike = Pick<KeyboardEvent, "key" | "code" | "altKey" | "shiftKey">;

/**
 * Passt der Tastendruck zum US-Satzzeichen `symbol` (Modifikatoren außer ⇧ sind schon geprüft)?
 * `wantShift`: die Belegung verlangt ⇧ (⇧/ ≠ /). Ohne ⇧ in der Belegung wird Umschalt nicht geprüft, weil Satzzeichen oft
 * am Umschalter hängen. undefined = das Zeichen steht nicht in der Tabelle (wörtlich vergleichen).
 */
export function matchLayoutSymbol(layout: KeyboardLayoutId, symbol: string, wantShift: boolean, ev: KeyLike): boolean | undefined {
  const entry = LAYOUTS[layout][symbol];
  if (!entry) return undefined;
  if (wantShift && !ev.shiftKey) return false;
  // Tasten der Ziffernreihe gehören den Ziffern (Deckkraft, ⇧1/⇧2, ⇧⌘7) – auch wenn sie ein Satzzeichen liefern
  if (/^Digit/.test(ev.code)) return false;
  const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  for (const s of entry.strokes) {
    if (wantShift && s.shifted) continue;
    // ⇧ verlangt: das Zeichen ändert sich (# → '), deshalb nur nach der Lage
    if (!wantShift && k === s.key) return true;
    if (s.code && ev.code === s.code && (ev.altKey || wantShift || k === "Dead")) return true;
  }
  return false;
}

/** Anzeige eines US-Satzzeichens auf dem Layout („]“ → „Ä“); sonst das Zeichen selbst */
export function layoutLabel(layout: KeyboardLayoutId, symbol: string): string {
  return LAYOUTS[layout][symbol]?.label ?? symbol;
}

/**
 * Layout aus der Zeichentabelle des Browsers (`getLayoutMap()`: e.code → Zeichen) bestimmen.
 * undefined = nicht sicher erkannt (dann gilt die bisherige Zuordnung nach Zeichen und Lage).
 */
export function detectLayout(map: ReadonlyMap<string, string>): KeyboardLayoutId | undefined {
  const at = (code: string) => map.get(code)?.toLowerCase();
  if (at("KeyQ") === "a" && at("KeyW") === "z") return "fr";
  if (at("KeyY") === "z" && at("KeyZ") === "y") {
    if (at("Semicolon") === "ö" && at("Minus") === "ß") return "de";
    if (at("Semicolon") === "ö" && at("Minus") === "'") return "ch";
    return undefined;
  }
  if (at("KeyQ") === "q" && at("Semicolon") === ";" && at("BracketLeft") === "[") {
    // PC-UK: „#“ an der US-Lage von „\“
    return at("Backslash") === "#" ? "uk" : "us";
  }
  return undefined;
}
