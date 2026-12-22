/**
 * Lokalisierung: Abschätzung, ob Texte nach der Übersetzung noch passen, Pseudo-Lokalisierung und
 * Text-Export mit Schlüsseln.
 *
 * Moqli zeichnet Texte derzeit aus den beim Import vorberechneten Glyphen; ein echtes Neusetzen
 * kommt mit der Text-Engine (Phase 2). Bis dahin wird rechnerisch geprüft: Zeilenbreite × Faktor
 * gegen den Platz, den das Layout dem Text lässt.
 */
import type { Matrix, MoqliDocument, Node, ResolvedNode } from "@moqli/model";
import { multiply } from "@moqli/model";

type Box = { x: number; y: number; w: number; h: number };

/**
 * Typische Verlängerung von Englisch in andere Sprachen nach Textlänge (IBM-Richtwerte, gekürzt);
 * Deutsch liegt meist bei 20–35 %, kurze Beschriftungen deutlich darüber.
 */
export function expansionFor(length: number): number {
  if (length <= 10) return 1.0;
  if (length <= 20) return 0.8;
  if (length <= 30) return 0.6;
  if (length <= 50) return 0.5;
  if (length <= 70) return 0.4;
  return 0.3;
}

export interface ExpansionIssue {
  address: string;
  name: string;
  text: string;
  severity: "warning" | "info";
  /** angenommene Verlängerung, z. B. 0,4 = +40 % */
  expansion: number;
  message: string;
  bounds: Box;
}

export interface ExpansionOptions {
  /** feste Verlängerung statt der Richtwerte nach Länge */
  factor?: number;
}

const boxOf = (m: Matrix, size: { x: number; y: number }): Box => {
  const xs = [m[4], m[0] * size.x + m[4], m[2] * size.y + m[4], m[0] * size.x + m[2] * size.y + m[4]];
  const ys = [m[5], m[1] * size.x + m[5], m[3] * size.y + m[5], m[1] * size.x + m[3] * size.y + m[5]];
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

/** Zeilen und längste Zeile aus den Glyphen (Fallback: Knotengröße). */
function lineInfo(n: Node): { lines: number; width: number; lineHeight: number } {
  const g = n.derived?.text?.glyphs ?? [];
  const fs = n.text?.style.fontSize ?? 14;
  if (!g.length) return { lines: 1, width: n.derived?.text?.layoutSize.x ?? n.size.x, lineHeight: fs * 1.2 };
  const rows = new Map<number, { min: number; max: number; fs: number }>();
  for (const x of g) {
    const key = Math.round(x.y);
    const r = rows.get(key) ?? { min: Infinity, max: -Infinity, fs: x.fontSize };
    r.min = Math.min(r.min, x.x); r.max = Math.max(r.max, x.x + x.fontSize * 0.55);
    rows.set(key, r);
  }
  const ys = [...rows.keys()].sort((a, b) => a - b);
  const width = Math.max(...[...rows.values()].map((r) => r.max - r.min));
  const lineHeight = ys.length > 1 ? (ys.at(-1)! - ys[0]!) / (ys.length - 1) : fs * 1.2;
  return { lines: ys.length, width: Math.min(width, n.derived?.text?.layoutSize.x ?? width), lineHeight };
}

/** Wächst der Knoten in dieser Richtung mit seinem Inhalt? */
function hugs(n: Node, axis: "x" | "y"): boolean {
  const al = n.autoLayout;
  if (!al) return false;
  const primary = (al.direction === "horizontal") === (axis === "x");
  return (primary ? al.primarySizing : al.counterSizing) === "hug";
}

interface Frame { node: Node; box: Box }

/** Erster Vorfahr, der in der Achse nicht mitwächst – er begrenzt den Platz. */
function limit(stack: Frame[], axis: "x" | "y"): Frame | undefined {
  for (let i = stack.length - 1; i >= 0; i--) if (!hugs(stack[i]!.node, axis)) return stack[i];
  return stack[0];
}

/** Zahlen und Zeichen, Tastenkürzel (⌘K, Strg+S), Dateinamen, Adressen */
const UNTRANSLATED = /^([\d\s.,:;%€$+\-–/()#×x]+|[⌘⌥⇧⌃]+\s*\S{1,3}|(ctrl|strg|alt|shift)\s*\+\s*\S{1,3}|[\w-]+\.[a-z0-9]{1,5}|https?:\/\/\S+|\S+@\S+\.\S+)$/i;

/** Wird der Text übersetzt? (nicht: Zahlen, Datumsangaben, Tastenkürzel, Dateinamen, Adressen, leere Texte) */
export const isTranslatable = (text: string) => !!text.trim() && !UNTRANSLATED.test(text.trim());

const pad = (n: Node, side: "right" | "bottom") => n.autoLayout?.padding[side] ?? 0;

export function checkTextExpansion(tree: ResolvedNode, opts: ExpansionOptions = {}): ExpansionIssue[] {
  const out: ExpansionIssue[] = [];
  const walk = (r: ResolvedNode, m: Matrix, stack: Frame[], isRoot: boolean) => {
    const n = r.node;
    if (!n.visible) return;
    const world = isRoot ? ([1, 0, 0, 1, 0, 0] as Matrix) : multiply(m, n.transform);
    const box = boxOf(world, n.size);
    if (n.type === "text" && n.text) {
      const chars = n.text.characters.trim();
      if (!chars || UNTRANSLATED.test(chars)) return; // Zahlen, Tastenkürzel, Dateinamen werden nicht übersetzt
      const e = opts.factor ?? expansionFor(chars.length);
      const li = lineInfo(n);
      const pct = `+${Math.round(e * 100)} %`;
      const base = { address: r.address, name: n.name, text: chars.slice(0, 80), expansion: e, bounds: box };
      const mode = n.text.autoResize;
      if (mode === "width-and-height") {
        const need = li.width * (1 + e);
        const lim = limit(stack, "x");
        const avail = lim ? lim.box.x + lim.box.w - pad(lim.node, "right") - box.x : Infinity;
        if (need > avail + 0.5) out.push({ ...base, severity: "warning", message: `Bei ${pct} braucht die Zeile ca. ${Math.round(need)} px, Platz bis „${lim!.node.name}“: ${Math.round(avail)} px` });
      } else {
        const width = Math.max(1, n.size.x);
        const lines = Math.max(li.lines, Math.ceil((li.width * li.lines * (1 + e)) / width - 0.05));
        const height = lines * li.lineHeight;
        if (mode === "truncate" && lines > li.lines) out.push({ ...base, severity: "info", message: `Bei ${pct} wird der Text gekürzt (${lines} statt ${li.lines} Zeilen nötig)` });
        else if (mode === "none" && height > n.size.y + 0.5) out.push({ ...base, severity: "warning", message: `Bei ${pct} ca. ${lines} Zeilen (${Math.round(height)} px) in einem festen Textfeld von ${Math.round(n.size.y)} px – Text läuft über` });
        else if (mode === "height" && lines > li.lines) {
          const lim = limit(stack, "y");
          const grow = height - n.size.y;
          const avail = lim ? lim.box.y + lim.box.h - pad(lim.node, "bottom") - (box.y + box.h) : Infinity;
          if (grow > avail + 0.5) out.push({ ...base, severity: "warning", message: `Bei ${pct} ${lines} statt ${li.lines} Zeilen; „${lim!.node.name}“ hat darunter nur ${Math.round(Math.max(0, avail))} px Platz` });
          else if (lines > li.lines) out.push({ ...base, severity: "info", message: `Bei ${pct} ${lines} statt ${li.lines} Zeilen – passt, verschiebt aber das Layout` });
        }
      }
      return;
    }
    const next = n.type === "frame" || n.type === "component" || n.type === "instance" || n.type === "section" ? [...stack, { node: n, box }] : stack;
    for (const c of r.children) walk(c, world, next, false);
  };
  walk(tree, [1, 0, 0, 1, 0, 0], [], true);
  return out;
}

// ---------- Pseudo-Lokalisierung ----------

const ACCENT: Record<string, string> = {
  a: "á", e: "é", i: "í", o: "ö", u: "ü", c: "ç", n: "ñ", y: "ý", s: "š", z: "ž",
  A: "Å", E: "É", I: "Î", O: "Ö", U: "Ü", C: "Ç", N: "Ñ", Y: "Ý", S: "Š", Z: "Ž",
};

/** „Save“ → „[Šávé·····]“: Akzente, Verlängerung und Klammern machen fehlende Übersetzungen und Abschneiden sichtbar. */
export function pseudoLocalize(s: string, factor?: number): string {
  if (!s.trim()) return s;
  const e = factor ?? expansionFor(s.length);
  // Platzhalter wie {name} oder %s bleiben unverändert
  const body = s.replace(/(\{[^}]*\}|%\w)|([A-Za-z])/g, (_m, ph, ch) => (ph ? ph : ACCENT[ch] ?? ch));
  return `[${body}${"·".repeat(Math.max(1, Math.round(s.length * e)))}]`;
}

// ---------- Text-Export ----------

/** `explicit`: Schlüssel an der Ebene festgelegt (sonst aus Frame, Pfad und Ebenenname vorgeschlagen) */
export interface StringEntry { key: string; text: string; address: string; maxWidth?: number; lines?: number; explicit?: boolean }

const keyPart = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "").toLowerCase().slice(0, 40) || "text";

/** Alle Texte eines Teilbaums mit vorgeschlagenem Schlüssel (Frame.Pfad.Ebene) und Platzangaben. */
export function extractStrings(doc: MoqliDocument, tree: ResolvedNode): StringEntry[] {
  void doc;
  const out: StringEntry[] = [];
  const used = new Map<string, number>();
  // Festgelegte Schlüssel zuerst reservieren, damit Vorschläge nicht mit ihnen kollidieren
  const explicitKeys = new Set<string>();
  const collect = (r: ResolvedNode) => { if (r.node.text?.key) explicitKeys.add(r.node.text.key); r.children.forEach(collect); };
  collect(tree);
  const walk = (r: ResolvedNode, path: string[]) => {
    const n = r.node;
    if (!n.visible) return;
    if (n.type === "text" && n.text?.characters.trim()) {
      const fixed = n.text.autoResize !== "width-and-height";
      const space = fixed ? { maxWidth: Math.round(n.size.x), lines: lineInfo(n).lines } : {};
      if (n.text.key) { out.push({ key: n.text.key, text: n.text.characters, address: r.address, ...space, explicit: true }); return; }
      const base = [...path, keyPart(n.name === n.text.characters ? n.text.characters.slice(0, 24) : n.name)].join(".");
      let key: string;
      do {
        const i = (used.get(base) ?? 0) + 1;
        used.set(base, i);
        key = i > 1 ? `${base}_${i}` : base;
      } while (explicitKeys.has(key));
      out.push({ key, text: n.text.characters, address: r.address, ...space });
      return;
    }
    const seg = path.length === 0 || n.type === "instance" || n.type === "component" || (n.type === "frame" && !/^(frame|group|auto layout)\s*\d*$/i.test(n.name)) ? [keyPart(n.name)] : [];
    for (const c of r.children) walk(c, path.length > 3 ? path : [...path, ...seg]);
  };
  walk(tree, []);
  return out;
}
