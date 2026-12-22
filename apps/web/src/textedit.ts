/**
 * Text bearbeiten: Änderung (Zeichen, Stil, Größenmodus, Rahmengröße) → neu setzen mit der Textengine →
 * Knotenfelder plus neue Glyphen-Pfade. Rein und synchron; die Schriften müssen geladen sein.
 */
import { editParagraphs, PARAGRAPH_BREAK, editRuns, shiftTextPath, styleRange, textPathFrame, textPathPoint, type TextOnPath, type Matrix, type Node, type NodeId, type Paint, type TextData, type TextStyle } from "@moqli/model";
import { DEFAULT_TEXT_STYLE, layoutText, type FontLibrary } from "@moqli/text";
import { invert, newId } from "./editing.ts";
import { multiply } from "@moqli/model";

export interface TextChange {
  /** Wert kommt aus einer gebundenen Variable: Bindungen nicht lösen */
  keepBindings?: boolean;
  characters?: string;
  style?: Partial<TextStyle>;
  autoResize?: NonNullable<Node["text"]>["autoResize"];
  /** neue Rahmengröße (feste Breite/Höhe) */
  size?: { x: number; y: number };
  transform?: Matrix;
  /** Füllung (nur mit `range`: für diesen Abschnitt) */
  fills?: Paint[];
  /** Stil und Füllung nur auf Zeichen [start, end) anwenden (Style Run) */
  range?: [number, number];
  /** Absatz- und Kürzungsfelder (undefined löscht das Feld) */
  block?: Partial<Pick<TextData, "truncate" | "maxLines" | "paragraphSpacing" | "paragraphs" | "key">>;
  /** Liste für die Absätze im Bereich `range` (ohne: alle) setzen bzw. mit null entfernen */
  list?: "ordered" | "unordered" | null;
  /** Text auf Pfad (Welle 17.4): Felder ändern bzw. Pfad setzen; null löst den Text vom Pfad */
  textPath?: Partial<TextOnPath> | null;
}

/** Absatznummern, die den Bereich [a, b] berühren */
export function paragraphsIn(chars: string, a: number, b: number): [number, number] {
  const count = (s: string) => s.match(PARAGRAPH_BREAK)?.length ?? 0;
  return [count(chars.slice(0, a)), count(chars.slice(0, Math.max(a, b)))];
}

export interface TextEditResult { fields: Partial<Node>; paths: Record<string, string>; font: { family: string; style: string; exact: boolean } }

export function textFields(lib: FontLibrary, n: Node, change: TextChange, knownPaths: Record<string, string>): TextEditResult {
  const old = n.text ?? { characters: "", autoResize: "width-and-height" as const, style: DEFAULT_TEXT_STYLE };
  let text: NonNullable<Node["text"]> = {
    ...old,
    ...(change.characters !== undefined ? { characters: change.characters } : {}),
    ...(change.autoResize ? { autoResize: change.autoResize } : {}),
  };
  // Style Runs wandern beim Tippen mit
  if (change.characters !== undefined && old.runs) {
    const runs = editRuns(old.runs, old.characters, change.characters);
    if (runs) text.runs = runs; else delete text.runs;
  }
  if (change.characters !== undefined && old.paragraphs) {
    const paragraphs = editParagraphs(old.paragraphs, old.characters, change.characters);
    if (paragraphs) text.paragraphs = paragraphs; else delete text.paragraphs;
  }
  if (change.block) {
    for (const [k, v] of Object.entries(change.block)) {
      if (v === undefined || v === false || (Array.isArray(v) && !v.some(Boolean))) delete (text as unknown as Record<string, unknown>)[k];
      else (text as unknown as Record<string, unknown>)[k] = v;
    }
  }
  if (change.list !== undefined) {
    const [p0, p1] = change.range ? paragraphsIn(text.characters, change.range[0], change.range[1]) : [0, paragraphsIn(text.characters, 0, text.characters.length)[1]];
    const paras = [...(text.paragraphs ?? [])];
    for (let i = p0; i <= p1; i++) paras[i] = change.list ? { ...(paras[i] ?? {}), list: change.list } : null;
    for (let i = 0; i < paras.length; i++) paras[i] ??= null;
    while (paras.length && !paras[paras.length - 1]) paras.pop();
    if (paras.length) text.paragraphs = paras; else delete text.paragraphs;
  }
  // Stil für einen Bereich oder den ganzen Text (dann verschwinden die Felder aus den Runs)
  let nodeFills: Paint[] | undefined;
  if (change.style || (change.fills && change.range)) {
    const [a, b] = change.range ?? [0, text.characters.length];
    const r = styleRange(text, a, b, { ...(change.style ? { style: change.style } : {}), ...(change.fills ? { fills: change.fills } : {}) });
    text = r.text;
    nodeFills = r.fills;
  }
  let transform = change.transform;
  let detachAt: { x: number; y: number } | undefined;
  if (change.textPath === null && text.path) {
    // vom Pfad lösen: gerader Text, der dort beginnt, wo der Text auf dem Pfad anfing
    const before = layoutText(lib, text, n.size, knownPaths);
    const { frame } = textPathFrame(text.path);
    detachAt = textPathPoint(frame, before.onPath?.start ?? 0, 0, 0);
    const { path: _p, ...plain } = text;
    text = { ...plain, autoResize: "width-and-height" };
  } else if (change.textPath) {
    const base = text.path ?? { path: { anchors: [], closed: false }, offset: 0 };
    text = { ...text, path: { ...base, ...change.textPath } };
  }
  const r = layoutText(lib, text, change.size ?? n.size, knownPaths);
  let derived = r.derived, size = r.size;
  const m = transform ?? n.transform;
  if (text.path && r.onPath) {
    // Ursprung und Größe des Knotens auf Pfad und Glyphen legen (Auswahlrahmen, Trefferprüfung, Bildausschnitt)
    const b = r.onPath.bounds;
    if (Math.abs(b.x) > 1e-4 || Math.abs(b.y) > 1e-4) {
      text = { ...text, path: shiftTextPath(text.path, b) };
      derived = { ...derived, glyphs: derived.glyphs.map((g) => ({ ...g, x: r5(g.x - b.x), y: r5(g.y - b.y) })) };
      transform = [m[0], m[1], m[2], m[3], r5(m[4] + m[0] * b.x + m[2] * b.y), r5(m[5] + m[1] * b.x + m[3] * b.y)];
    }
    size = { x: Math.max(1, r5(b.w)), y: Math.max(1, r5(b.h)) };
  } else if (detachAt) {
    const baseline = r.caret[0]?.baseline ?? 0;
    transform = [m[0], m[1], m[2], m[3], r5(m[4] + m[0] * detachAt.x + m[2] * (detachAt.y - baseline)), r5(m[5] + m[1] * detachAt.x + m[3] * (detachAt.y - baseline))];
  }
  const fields: Partial<Node> = {
    text,
    ...(nodeFills ? { fills: nodeFills } : {}),
    size,
    derived: { ...n.derived, text: derived },
    ...(transform ? { transform } : {}),
  };
  // Automatischer Name folgt dem Inhalt (wie in Figma), solange niemand umbenannt hat
  if (change.characters !== undefined && (n.name === "" || n.name === autoName(old.characters))) fields.name = autoName(text.characters);
  return { fields, paths: r.paths, font: r.font };
}

const r5 = (v: number) => Math.round(v * 1e5) / 1e5;

export const autoName = (chars: string) => chars.replace(/\s+/g, " ").trim().slice(0, 60) || "Text";

const BLACK: Paint = { type: "solid", color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" };

/** Leerer Textknoten mit automatischer Breite an einem Punkt (Seitenkoordinaten) */
export function newText(parentId: NodeId, position: string, parentWorld: Matrix, x: number, y: number, style: TextStyle = DEFAULT_TEXT_STYLE): Node {
  const t = multiply(invert(parentWorld), [1, 0, 0, 1, x, y]);
  return {
    id: newId(), type: "text", name: "", parentId, position,
    visible: true, locked: false, opacity: 1, blendMode: "normal",
    transform: [t[0], t[1], t[2], t[3], Math.round(t[4]), Math.round(t[5])],
    size: { x: 1, y: Math.round(style.fontSize * 1.2) },
    fills: [BLACK], effects: [], clipsContent: false, isMask: false,
    text: { characters: "", autoResize: "width-and-height", style },
  };
}
