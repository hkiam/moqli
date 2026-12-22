/**
 * Variablen bearbeiten: Werte für die Standard-Modes auflösen, gebundene Farben nachziehen (Füllungen und
 * Konturen speichern die aufgelöste Farbe, damit Renderer und Export ohne Variablenauflösung auskommen),
 * Verwendungen zählen.
 */
import type { Color, MoqliDocument, Node, NodeId, Paint, Variable, VariableScope } from "./index.ts";
import { effectsWithVariables, paintsWithVariables, resolveVariableColor, type ModeSelection } from "./modes.ts";
import { modeValue } from "./extended.ts";
import { computedValue, isExprValue } from "./computed.ts";
import { boundVariableIds, resolveVariableNumber } from "./bindings.ts";
import type { VariableFilter } from "./affectedvars.ts";
import { nodeVariableUses, styleVariableRefs, variableValueRefs } from "./variableusage.ts";

/** Standard-Mode jeder Collection */
export function defaultModes(doc: MoqliDocument): ModeSelection {
  const out: ModeSelection = {};
  for (const c of Object.values(doc.variableCollections)) {
    const m = c.defaultModeId ?? c.modes[0]?.id;
    if (m) out[c.id] = m;
  }
  return out;
}

/** Wert einer Variable in einem Mode, Alias-Ketten aufgelöst (andere Collections in ihrem Standard-Mode) */
export function resolveVariableValue(doc: MoqliDocument, variableId: string, modeId?: string): unknown {
  const defaults = defaultModes(doc);
  let v: Variable | undefined = doc.variables[variableId];
  let mode = modeId;
  for (let i = 0; v && i < 32; i++) {
    const picked = mode ? modeValue(doc, v, mode) : undefined;
    const m = defaults[v.collectionId] ?? Object.keys(v.valuesByMode)[0];
    const val = picked !== undefined ? picked : m ? v.valuesByMode[m] : undefined;
    if (val && typeof val === "object" && "alias" in val) { v = doc.variables[String((val as { alias: unknown }).alias)]; mode = undefined; continue; }
    if (isExprValue(val)) return computedValue(doc, v, val, mode ? { ...defaults, [v.collectionId]: mode } : defaults);
    return val;
  }
  return undefined;
}

/**
 * Knotenänderungen, damit an Variablen gebundene Farben dem aktuellen Wert (Standard-Modes) entsprechen.
 * Betrifft Füllungen, Konturen (auch Farbstopps von Verläufen), Effekte (Schattenfarbe und gebundene Zahlen) und
 * Overrides in Instanzen. `vars`: nur Bindungen an diese Variablen (betroffene, `affectedFilter`), sonst alle.
 */
export function colorBindingChanges(doc: MoqliDocument, vars?: VariableFilter): Record<NodeId, Partial<Node>> {
  const modes = defaultModes(doc);
  const cache = new Map<string, Color | undefined>();
  const color = (id: string) => { if (!cache.has(id)) cache.set(id, vars && !vars(id) ? undefined : resolveVariableColor(doc, id, modes)); return cache.get(id); };
  const nums = new Map<string, number | undefined>();
  const number = (id: string) => { if (!nums.has(id)) nums.set(id, vars && !vars(id) ? undefined : resolveVariableNumber(doc, id, modes)); return nums.get(id); };
  const fix = (list: Paint[] | undefined) => paintsWithVariables(list, color);
  const fixFx = (list: Node["effects"] | undefined) => effectsWithVariables(list, color, number);
  const out: Record<NodeId, Partial<Node>> = {};
  for (const n of Object.values(doc.nodes)) {
    const f = fix(n.fills), s = fix(n.stroke?.paints), e = fixFx(n.effects);
    const patch: Partial<Node> = {};
    if (f) patch.fills = f;
    if (s && n.stroke) patch.stroke = { ...n.stroke, paints: s };
    if (e) patch.effects = e;
    const ov = n.component?.overrides;
    if (ov?.some((o) => o.props.fills || o.props.stroke || o.props.effects)) {
      let any = false;
      const next = ov.map((o) => {
        const of = fix(o.props.fills), os = fix(o.props.stroke?.paints), oe = fixFx(o.props.effects);
        if (!of && !os && !oe) return o;
        any = true;
        return { ...o, props: { ...o.props, ...(of ? { fills: of } : {}), ...(os && o.props.stroke ? { stroke: { ...o.props.stroke, paints: os } } : {}), ...(oe ? { effects: oe } : {}) } };
      });
      if (any) patch.component = { ...n.component!, overrides: next };
    }
    if (Object.keys(patch).length) out[n.id] = patch;
  }
  return out;
}

/** Wie oft eine Variable verwendet wird: Farben (auch in Textabschnitten), übrige Bindungen und Prototyp-Aktionen, Aliase bzw. Ausdrücke anderer Variablen, Stile */
export function variableUses(doc: MoqliDocument, variableId: string): { paints: number; aliases: number; numbers: number; styles: number } {
  let paints = 0, aliases = 0, numbers = 0, styles = 0;
  const scan = (list: Paint[] | undefined) => { let k = 0; for (const p of list ?? []) if (p.type === "solid" && p.variable?.variableId === variableId) k++; return k; };
  for (const n of Object.values(doc.nodes)) {
    let p = scan(n.fills) + scan(n.stroke?.paints);
    for (const r of n.text?.runs ?? []) p += scan(r.fills);
    for (const o of n.component?.overrides ?? []) { p += scan(o.props.fills) + scan(o.props.stroke?.paints); for (const r of o.props.text?.runs ?? []) p += scan(r.fills); }
    // übrige Verweise: gebundene Felder, Verläufe, Effekte, Übergänge, Prototyp-Aktionen
    const all = nodeVariableUses(n).filter((id) => id === variableId).length;
    paints += p; numbers += Math.max(0, all - p);
  }
  for (const v of Object.values(doc.variables)) if (v.id !== variableId) aliases += variableValueRefs(v).filter((id) => id === variableId).length;
  for (const st of Object.values(doc.styles ?? {})) if (styleVariableRefs(st).includes(variableId)) styles++;
  return { paints, aliases, numbers, styles };
}

/** Scopes je Typ, wie Figma sie anbietet (Reihenfolge der Auswahl) */
export const SCOPES_BY_TYPE: Record<Variable["type"], { scope: VariableScope; label: string; group?: VariableScope }[]> = {
  color: [
    { scope: "ALL_FILLS", label: "Alle Füllungen" },
    { scope: "FRAME_FILL", label: "Rahmen", group: "ALL_FILLS" }, { scope: "SHAPE_FILL", label: "Formen", group: "ALL_FILLS" }, { scope: "TEXT_FILL", label: "Text", group: "ALL_FILLS" },
    { scope: "STROKE_COLOR", label: "Kontur" }, { scope: "EFFECT_COLOR", label: "Effekte" },
  ],
  number: [
    { scope: "CORNER_RADIUS", label: "Eckenradius" }, { scope: "WIDTH_HEIGHT", label: "Breite und Höhe" }, { scope: "GAP", label: "Abstände" },
    { scope: "STROKE_FLOAT", label: "Konturstärke" }, { scope: "OPACITY", label: "Deckkraft" }, { scope: "EFFECT_FLOAT", label: "Effekte" },
    { scope: "FONT_WEIGHT", label: "Schriftstärke" }, { scope: "FONT_SIZE", label: "Schriftgröße" }, { scope: "LINE_HEIGHT", label: "Zeilenhöhe" },
    { scope: "LETTER_SPACING", label: "Laufweite" }, { scope: "PARAGRAPH_SPACING", label: "Absatzabstand" }, { scope: "PARAGRAPH_INDENT", label: "Einzug" },
  ],
  string: [{ scope: "FONT_FAMILY", label: "Schriftfamilie" }, { scope: "FONT_STYLE", label: "Schriftschnitt" }, { scope: "TEXT_CONTENT", label: "Textinhalt" }],
  boolean: [],
  timing: [],
  easing: [],
};

/** Darf die Variable an dieser Stelle gebunden werden? (fehlende Scopes = überall) */
export function variableInScope(v: Pick<Variable, "scopes">, scope: VariableScope): boolean {
  const s = v.scopes;
  if (!s) return true;
  if (s.includes("ALL_SCOPES") || s.includes(scope)) return true;
  return s.includes("ALL_FILLS") && (scope === "FRAME_FILL" || scope === "SHAPE_FILL" || scope === "TEXT_FILL");
}

/** Scope der Füllung eines Knotens: Text, Rahmen (Frame, Komponente, Instanz, Abschnitt) oder Form */
export function fillScopeOf(node: Pick<Node, "type">): VariableScope {
  return node.type === "text" ? "TEXT_FILL" : ["frame", "component", "component-set", "instance", "section"].includes(node.type) ? "FRAME_FILL" : "SHAPE_FILL";
}

/** Scopes normalisieren: Figma-Altnamen, Gruppen zusammenfassen, „alles“ als undefined */
export function normalizeScopes(list: string[] | undefined): VariableScope[] | undefined {
  if (!list) return undefined;
  const out = new Set(list.map((x) => (x === "STROKE" ? "STROKE_COLOR" : x === "ALL_STROKES" ? "STROKE_COLOR" : x) as VariableScope));
  if (out.has("ALL_SCOPES")) return undefined;
  if (out.has("ALL_FILLS")) { out.delete("FRAME_FILL"); out.delete("SHAPE_FILL"); out.delete("TEXT_FILL"); }
  return [...out];
}

/** Für Bezeichner im Code: Umlaute ausschreiben (ä → ae, ß → ss), andere Akzente entfernen */
export function foldAscii(s: string): string {
  return s.replace(/[ÄÖÜäöüß]/g, (c) => ({ Ä: "Ae", Ö: "Oe", Ü: "Ue", ä: "ae", ö: "oe", ü: "ue", ß: "ss" })[c]!).normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}

const words = (name: string) => foldAscii(name).split(/[^a-zA-Z0-9]+|(?<=[a-z0-9])(?=[A-Z])/).filter(Boolean).map((w) => w.toLowerCase());

/** Vorschlag für die Code-Syntax: CSS-Variable, Android-Ressource, Swift-Eigenschaft (aus dem Namen) */
export function suggestCodeSyntax(v: Variable): Record<string, string> {
  const w = words(v.name);
  if (!w.length) return {};
  const kebab = w.join("-"), snake = w.join("_"), camel = w[0] + w.slice(1).map((x) => x[0]!.toUpperCase() + x.slice(1)).join("");
  const android = v.type === "color" ? `@color/${snake}` : v.type === "number" ? `@dimen/${snake}` : v.type === "boolean" ? `@bool/${snake}` : `@string/${snake}`;
  return { WEB: `var(--${kebab})`, ANDROID: android, iOS: `${v.type === "color" ? "Color" : "Theme"}.${/^\d/.test(camel) ? "_" + camel : camel}` };
}

const naturalName = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

/**
 * Reihenfolge von Variablen bzw. Collections wie in Figma: nach `position` (aus dem Import), sonst nach Name mit
 * Zahlen in natürlicher Folge („Black/5“ vor „Black/10“). Einträge ohne Position folgen den sortierten.
 */
export function compareByPosition(a: { name: string; position?: string }, b: { name: string; position?: string }): number {
  if (a.position !== undefined && b.position !== undefined && a.position !== b.position) return a.position < b.position ? -1 : 1;
  if ((a.position === undefined) !== (b.position === undefined)) return a.position === undefined ? 1 : -1;
  return naturalName.compare(a.name, b.name);
}

/** Variablen einer Collection in Figma-Reihenfolge */
export function sortedVariables(doc: MoqliDocument, collectionId: string): Variable[] {
  return Object.values(doc.variables).filter((v) => v.collectionId === collectionId).sort(compareByPosition);
}

/** Gruppe einer Variable (Pfad ohne letzten Teil, „Colors/Alpha/Black“ für „Colors/Alpha/Black/50“); "" = keine */
export function variableGroup(name: string): string {
  const i = name.lastIndexOf("/");
  return i < 0 ? "" : name.slice(0, i);
}

/** Gruppen einer Variablenliste als Baum (in der Reihenfolge des ersten Vorkommens), mit Anzahl darunter */
export function variableGroups(vars: Pick<Variable, "name">[]): { path: string; name: string; depth: number; count: number }[] {
  const out = new Map<string, { path: string; name: string; depth: number; count: number }>();
  for (const v of vars) {
    const parts = variableGroup(v.name).split("/").filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      const path = parts.slice(0, i + 1).join("/");
      const g = out.get(path) ?? { path, name: parts[i]!, depth: i, count: 0 };
      g.count++;
      out.set(path, g);
    }
  }
  // Kinder direkt unter ihre Eltern (erste Vorkommen bestimmen die Folge auf jeder Ebene)
  const list = [...out.values()];
  const result: typeof list = [];
  const add = (parent: string, depth: number) => {
    for (const g of list) if (g.depth === depth && variableGroup(g.path) === parent) { result.push(g); add(g.path, depth + 1); }
  };
  add("", 0);
  return result;
}

/**
 * Collection ist eine Kopie aus einer Figma-Bibliothek (Import einer Datei, die Variablen einer anderen Bibliothek
 * verwendet): markiert oder alle Variablen sind solche Kopien und noch nicht mit einer Moqli-Bibliothek verknüpft.
 */
export function isFigmaLibraryCopy(doc: MoqliDocument, collectionId: string): boolean {
  const c = doc.variableCollections[collectionId];
  if (!c || c.library) return false;
  if (c.sourceLibrary) return true;
  const vars = Object.values(doc.variables).filter((v) => v.collectionId === collectionId);
  return vars.length > 0 && vars.every((v) => v.sourceLibrary && !v.library);
}

/** Sortierung für Auswahllisten über alle Collections: nach Collection (deren Reihenfolge), darin wie in Figma */
export function byCollectionAndPosition(doc: MoqliDocument): (a: Variable, b: Variable) => number {
  return (a, b) => {
    const ca = doc.variableCollections[a.collectionId], cb = doc.variableCollections[b.collectionId];
    if (a.collectionId !== b.collectionId) return ca && cb ? compareByPosition(ca, cb) || a.collectionId.localeCompare(b.collectionId) : ca ? -1 : 1;
    return compareByPosition(a, b);
  };
}

/**
 * Variablen gruppiert wie in Figmas Tabelle: Variablen ohne Gruppe zuerst, dann je Gruppe (in der Folge des
 * Gruppenbaums) – innerhalb der Gruppe in der gegebenen Reihenfolge. Figma speichert Positionen teils verschachtelt.
 */
export function groupedVariables<T extends Pick<Variable, "name">>(vars: T[]): T[] {
  const order = new Map(variableGroups(vars).map((g, i) => [g.path, i]));
  return vars.map((v, i) => ({ v, i, g: order.get(variableGroup(v.name)) ?? -1 })).sort((a, b) => a.g - b.g || a.i - b.i).map((x) => x.v);
}
