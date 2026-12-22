/**
 * Overrides in Instanzen schreiben: Ebenen innerhalb einer Instanz werden nicht selbst geändert, sondern über
 * Einträge an der äußersten Instanz (Pfad aus Override-Schlüsseln, siehe resolve.ts). Abgeleitete Werte
 * (z. B. neu gesetzter Text) liegen getrennt in `derived.instance`.
 */
import type { AutoLayout, InstanceOverride, MoqliDocument, Node, NodeId, Stroke, TextData } from "./index.ts";
import { resolveTree } from "./resolve.ts";

export type OverrideProps = InstanceOverride["props"];

/** Felder, die sich in Instanzen überschreiben lassen */
export const OVERRIDABLE = ["visible", "locked", "opacity", "blendMode", "fills", "stroke", "effects", "name", "text", "cornerRadius", "cornerSmoothing", "size", "layoutChild", "clipsContent"] as const satisfies readonly (keyof OverrideProps)[];

const STROKE_PROPS = ["weight", "align", "sides", "dashes", "join", "cap"] as const satisfies readonly (keyof Stroke)[];
const TEXT_PROPS = ["autoResize", "truncate", "maxLines", "paragraphSpacing"] as const satisfies readonly (keyof TextData)[];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Änderung an einer Ebene in einer Instanz als Override: einfache Felder direkt, Kontur und Auto Layout nur mit den
 * Feldern, die sich gegenüber dem aufgelösten Stand ändern (so folgen die übrigen weiter der Hauptkomponente).
 * Die Konturfarbe bleibt im Override `stroke`, Stärke, Lage und Seiten gehen nach `strokeProps`.
 */
export function instancePatch(resolved: Node, patch: Partial<Node>, existing: OverrideProps = {}): OverrideProps {
  const out = overridablePatch(patch) as Record<string, unknown>;
  if (patch.stroke && resolved.stroke) {
    const diff: Record<string, unknown> = {};
    for (const k of STROKE_PROPS) {
      // Seiten entfernt („Alle“): als gleiche Stärke ringsum festhalten, damit die der Komponente nicht durchscheinen
      const v = k === "sides" && !patch.stroke.sides && resolved.stroke.sides ? { top: patch.stroke.weight, right: patch.stroke.weight, bottom: patch.stroke.weight, left: patch.stroke.weight } : patch.stroke[k];
      if (!same(v, resolved.stroke[k])) diff[k] = v;
    }
    if (Object.keys(diff).length) out["strokeProps"] = { ...existing.strokeProps, ...diff };
    if (same(patch.stroke.paints, resolved.stroke.paints)) delete out["stroke"];
  }
  if (patch.autoLayout && resolved.autoLayout) {
    const diff: Partial<AutoLayout> = {};
    for (const [k, v] of Object.entries(patch.autoLayout)) if (!same(v, (resolved.autoLayout as unknown as Record<string, unknown>)[k])) (diff as Record<string, unknown>)[k] = v;
    if (Object.keys(diff).length) out["autoLayout"] = { ...existing.autoLayout, ...diff };
  }
  if (patch.text && resolved.text) {
    // Stil und Textfelder nur mit den geänderten Feldern; der Inhalt nur, wenn er sich ändert
    const style: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch.text.style ?? {})) if (!same(v, (resolved.text.style as unknown as Record<string, unknown>)[k])) style[k] = v;
    if (Object.keys(style).length) out["textStyle"] = { ...existing.textStyle, ...style };
    const props: Record<string, unknown> = {};
    for (const k of TEXT_PROPS) if (k in patch.text && !same(patch.text[k], resolved.text[k])) props[k] = patch.text[k];
    if (Object.keys(props).length) out["textProps"] = { ...existing.textProps, ...props };
    if (patch.text.characters === resolved.text.characters && patch.text.key === resolved.text.key) delete out["text"];
  }
  if (patch.layoutChild && same(patch.layoutChild, resolved.layoutChild)) delete out["layoutChild"];
  if ("size" in patch && same(patch.size, resolved.size)) delete out["size"];
  if (out["prototype"] && same((out["prototype"] as { interactions: unknown }).interactions, resolved.prototype?.interactions ?? [])) delete out["prototype"];
  return out as OverrideProps;
}

/** Adresse „instanz;k1/k2“ → äußerste Instanz und Pfad; undefined für Knoten außerhalb von Instanzen */
export function splitAddress(address: string): { instanceId: NodeId; path: string[] } | undefined {
  const i = address.indexOf(";");
  if (i < 0) return undefined;
  return { instanceId: address.slice(0, i), path: address.slice(i + 1).split("/") };
}

const key = (p: string[]) => p.join("/");

/** Zusammengeführte Overrides eines Pfads */
export function overridesAt(list: InstanceOverride[] | undefined, path: string[]): OverrideProps {
  const k = key(path);
  const out: OverrideProps = {};
  for (const o of list ?? []) if (key(o.path) === k) Object.assign(out, o.props);
  return out;
}

/** Liste mit geänderten Props an `path` (Einträge des Pfads werden zu einem zusammengefasst); `undefined` entfernt ein Feld */
export function setOverride(list: InstanceOverride[] | undefined, path: string[], props: { [K in keyof OverrideProps]?: OverrideProps[K] | undefined }): InstanceOverride[] {
  const merged: Record<string, unknown> = { ...overridesAt(list, path) };
  for (const [k, v] of Object.entries(props)) { if (v === undefined) delete merged[k]; else merged[k] = v; }
  const k = key(path);
  const rest = (list ?? []).filter((o) => key(o.path) !== k);
  return Object.keys(merged).length ? [...rest, { path, props: merged as OverrideProps }] : rest;
}

/** Alle Overrides an `path` und darunter entfernen (ohne Pfad: alle) */
export function clearOverrides(list: InstanceOverride[] | undefined, path?: string[]): InstanceOverride[] {
  if (!path) return [];
  const k = key(path);
  return (list ?? []).filter((o) => { const ok = key(o.path); return ok !== k && !ok.startsWith(`${k}/`); });
}

/** Anzahl überschriebener Felder (für Hinweise wie „3 Overrides“) */
export function overrideCount(list: InstanceOverride[] | undefined, path?: string[]): number {
  const k = path ? key(path) : undefined;
  let n = 0;
  for (const o of list ?? []) {
    const ok = key(o.path);
    if (k === undefined || ok === k || ok.startsWith(`${k}/`)) n += Object.keys(o.props).filter((p) => p !== "derived").length;
  }
  return n;
}

/** Felder einer Änderung, die sich in Instanzen überschreiben lassen (der Rest wird verworfen) */
export function overridablePatch(patch: Partial<Node>): OverrideProps {
  const out: Record<string, unknown> = {};
  for (const k of OVERRIDABLE) if (k in patch) out[k] = patch[k];
  // Prototyp: nur die Interaktionen lassen sich in Instanzen überschreiben (leer = keine in dieser Instanz)
  if ("prototype" in patch) out["prototype"] = { interactions: patch.prototype?.interactions ?? [] };
  return out as OverrideProps;
}

/** Aufgelöste Ebene `path` in der Instanz (nur der Weg dorthin wird aufgelöst); `root` = abgewandelte Instanz */
function resolvedIn(doc: MoqliDocument, inst: Node, path: string[], children: Map<NodeId, Node[]> | undefined, root?: Node): Node | undefined {
  let r = resolveTree(doc, inst.id, { includeHidden: true, maxDepth: path.length, ...(children ? { children } : {}), ...(root ? { root } : {}) });
  const want = `${inst.id};`;
  for (let i = 0; r && i < path.length; i++) {
    const address = want + path.slice(0, i + 1).join("/");
    r = r.children.find((c) => c.address === address);
  }
  return r?.node;
}

/**
 * Auge bzw. Schloss an einer Ebene in einer Instanz (Ebenenliste): neue Overrides der äußersten Instanz.
 * Gesetzt wird das Gegenteil des aufgelösten Werts. Entspricht das dem Wert ohne diesen Override (also dem der
 * Komponente), entfällt der Override wieder – wie in Figma, wo zweimal Klicken keine Änderung zurücklässt.
 * undefined: keine Ebene in einer Instanz bzw. nicht gefunden.
 */
export function toggleInstanceFlag(doc: MoqliDocument, address: string, field: "visible" | "locked", children?: Map<NodeId, Node[]>): { instanceId: NodeId; overrides: InstanceOverride[] } | undefined {
  const sp = splitAddress(address);
  const inst = sp ? doc.nodes[sp.instanceId] : undefined;
  if (!sp || !inst?.component) return undefined;
  const current = resolvedIn(doc, inst, sp.path, children);
  if (!current) return undefined;
  const next = !current[field];
  const list = inst.component.overrides;
  const without = setOverride(list, sp.path, { [field]: undefined });
  const base = overridesAt(list, sp.path)[field] === undefined ? current : resolvedIn(doc, inst, sp.path, children, { ...inst, component: { ...inst.component, overrides: without } });
  return { instanceId: inst.id, overrides: base && base[field] === next ? without : setOverride(list, sp.path, { [field]: next }) };
}

/**
 * Overrides nach Eigenschaft gruppiert (wie Figmas „Zurücksetzen“ je Eigenschaft im Kontextmenü einer Instanz-Ebene):
 * eine Gruppe nennt die Override-Felder, die zusammen zurückgesetzt werden (Kontur mit Stärke und Lage, Text mit Stil …).
 */
export const OVERRIDE_GROUPS = [
  { id: "name", label: "Name", keys: ["name"] },
  { id: "visible", label: "Sichtbarkeit", keys: ["visible", "visibleVariable"] },
  { id: "text", label: "Textinhalt", keys: ["text"] },
  { id: "textStyle", label: "Textstil", keys: ["textStyle", "textProps"] },
  { id: "opacity", label: "Deckkraft", keys: ["opacity"] },
  { id: "blendMode", label: "Mischmodus", keys: ["blendMode"] },
  { id: "cornerRadius", label: "Eckenradius", keys: ["cornerRadius", "cornerSmoothing"] },
  { id: "fills", label: "Füllung", keys: ["fills"] },
  { id: "stroke", label: "Kontur", keys: ["stroke", "strokeProps"] },
  { id: "effects", label: "Effekte", keys: ["effects"] },
  { id: "layout", label: "Größe und Layout", keys: ["size", "layoutChild", "autoLayout", "sizing", "clipsContent"] },
  { id: "bindings", label: "Variablenbindungen", keys: ["bindings"] },
  { id: "swap", label: "Getauschte Instanz", keys: ["swapComponentId", "componentProps"] },
  { id: "prototype", label: "Interaktionen (Prototyp)", keys: ["prototype"] },
] as const satisfies readonly { id: string; label: string; keys: readonly (keyof OverrideProps)[] }[];

export type OverrideGroupId = (typeof OVERRIDE_GROUPS)[number]["id"];

/** Gruppen, die an genau diesem Pfad überschrieben sind (Sperre und abgeleitete Werte zählen nicht) */
export function overriddenGroups(list: InstanceOverride[] | undefined, path: string[]): { id: OverrideGroupId; label: string }[] {
  const own = overridesAt(list, path) as Record<string, unknown>;
  return OVERRIDE_GROUPS.filter((g) => g.keys.some((k) => own[k] !== undefined)).map((g) => ({ id: g.id, label: g.label }));
}

/** Override-Liste ohne die Felder einer Gruppe an `path` (die Ebene folgt dort wieder der Hauptkomponente) */
export function resetOverrideGroup(list: InstanceOverride[] | undefined, path: string[], group: OverrideGroupId): InstanceOverride[] {
  const g = OVERRIDE_GROUPS.find((x) => x.id === group);
  if (!g) return list ?? [];
  return setOverride(list, path, Object.fromEntries(g.keys.map((k) => [k, undefined])));
}
