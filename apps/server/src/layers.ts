/**
 * Ebenen lesen wie der Renderer sie zeigt (Designset-Agent, Lesen): ein Weg durch den aufgelösten Baum, der zu
 * jeder Ebene – auch in Instanzen – den unaufgelösten Knoten der Komponente, den Instanz-Zustand (Overrides) und
 * die Weltmatrix (Seitenkoordinaten) kennt. Darauf bauen get_node (Felder je Ebene), get_texts, measure und
 * compare_nodes auf.
 *
 * Leistung: Kinder werden erst beim Abstieg aufgelöst; die Suche nach einer Adresse folgt nur dem passenden Zweig
 * (keine Vollscans je Ebene, auch nicht in Dateien mit 100 000 Ebenen).
 */
import {
  componentPropDefs, componentPropValues, expandChildren, multiply, parseVariantName, pathFor, resolveNode, worldTransform,
  ROOT_STATE, type Matrix, type MoqliDocument, type Node, type NodeId, type Paint, type TraversalState,
} from "@moqli/model";

/** Eine Ebene im aufgelösten Baum */
export interface Layer {
  /** unaufgelöster Knoten (in Instanzen: die Ebene der Komponente) */
  raw: Node;
  /** aufgelöster Knoten (Overrides, Eigenschaften, Lage aus dem Layout der Instanz) */
  node: Node;
  /** Adresse wie in get_node: Knoten-ID, in Instanzen „instanz;key/key“ */
  address: string;
  /** Anker, mit dem die Adresse gebildet wurde (äußerste Instanz bzw. die Ebene selbst) */
  anchor: string;
  state: TraversalState;
  /** Pfad aus Override-Schlüsseln (nur in Instanzen nicht leer) */
  path: string[];
  parent?: Layer;
  /** Weltmatrix (Seitenkoordinaten) */
  world: Matrix;
  /** selbst oder über eine Elternebene ausgeblendet */
  hidden: boolean;
}

export interface LayerDoc { document: MoqliDocument; children: Map<NodeId, Node[]> }

export const r2 = (n: number) => Math.round(n * 100) / 100;

/** Ausgangsebene: echter Knoten mit seiner Weltmatrix */
export function rootLayer(d: LayerDoc, id: NodeId): Layer | undefined {
  const raw = d.document.nodes[id];
  if (!raw) return undefined;
  let hidden = !raw.visible;
  for (let p = raw.parentId ? d.document.nodes[raw.parentId] : undefined, i = 0; p && p.type !== "page" && i < 1000; p = p.parentId ? d.document.nodes[p.parentId] : undefined, i++) if (!p.visible) { hidden = true; break; }
  return { raw, node: raw, address: raw.id, anchor: raw.id, state: ROOT_STATE, path: [], world: worldTransform(d.document, raw.id), hidden };
}

/** Kinder einer Ebene (aufgelöst, ausgeblendete eingeschlossen) */
export function childLayers(d: LayerDoc, l: Layer): Layer[] {
  const kids = expandChildren(d.document, d.children, l.node, l.raw, l.state);
  const anchor = l.state.stack.length ? l.anchor : l.node.id;
  return kids.list.map((raw) => {
    const path = pathFor(raw, kids.state);
    const node = resolveNode(raw, path, kids.state.stack, d.document);
    const address = kids.state.stack.length ? `${anchor};${path.join("/")}` : node.id;
    return { raw, node, address, anchor, state: kids.state, path, parent: l, world: multiply(l.world, node.transform), hidden: l.hidden || !node.visible };
  });
}

/** Ebene über ihre Adresse; folgt nur dem Zweig, der zur Adresse führt */
export function findLayer(d: LayerDoc, address: string): Layer | undefined {
  const [anchor, sub] = address.split(";");
  if (!anchor) return undefined;
  const root = rootLayer(d, anchor);
  if (!root || !sub) return root;
  let cur: Layer[] = [root];
  for (let guard = 0; cur.length && guard < 200; guard++) {
    const next: Layer[] = [];
    for (const l of cur) for (const c of childLayers(d, l)) {
      if (c.address === address) return c;
      if (address.startsWith(c.address + "/") || address.startsWith(c.address + ";")) next.push(c);
    }
    cur = next;
  }
  return undefined;
}

/** Namen der Elternebenen bis (ausschließlich) `stop` */
export function namePath(l: Layer, stop?: Layer): string[] {
  const out: string[] = [];
  for (let p = l.parent; p && p !== stop; p = p.parent) out.unshift(p.node.name);
  if (stop) out.unshift(stop.node.name);
  return out;
}

/** Rechteck in Seitenkoordinaten (achsenparallele Hülle, wie Figmas absoluteBoundingBox) */
export function pageBox(l: Layer): { x: number; y: number; width: number; height: number } {
  const m = l.world, w = l.node.size.x, h = l.node.size.y;
  const xs = [m[4], m[0] * w + m[4], m[2] * h + m[4], m[0] * w + m[2] * h + m[4]];
  const ys = [m[5], m[1] * w + m[5], m[3] * h + m[5], m[1] * w + m[3] * h + m[5]];
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** bounds: Lage zum Elternteil (x/y), auf der Seite (pageX/pageY, Hülle) und Größe; rotation in Grad, falls gedreht */
export function boundsOf(l: Layer) {
  const t = l.node.transform, b = pageBox(l);
  const rot = Math.atan2(t[1], t[0]) * 180 / Math.PI;
  return {
    x: r2(t[4]), y: r2(t[5]), width: r2(l.node.size.x), height: r2(l.node.size.y), pageX: r2(b.x), pageY: r2(b.y),
    ...(Math.abs(rot) > 0.01 ? { rotation: r2(-rot) } : {}),
  };
}

// ---------- Layout als Rohwerte ----------

const CONTAINERS = new Set<Node["type"]>(["frame", "component", "component-set", "instance", "section"]);
type Sizing = "fixed" | "hug" | "fill";

/** Größenverhalten je Achse wie in Figma: fest, Inhalt umschließen (hug) oder füllen (fill) */
export function sizingOf(n: Node, parent: Node | undefined): { horizontal: Sizing; vertical: Sizing } {
  const s: { horizontal: Sizing; vertical: Sizing } = { horizontal: "fixed", vertical: "fixed" };
  const al = n.autoLayout;
  if (al) {
    const main = al.direction === "horizontal" ? "horizontal" : "vertical", counter = main === "horizontal" ? "vertical" : "horizontal";
    s[main] = al.primarySizing === "hug" ? "hug" : "fixed";
    s[counter] = al.counterSizing === "hug" ? "hug" : "fixed";
  }
  if (n.text) {
    if (n.text.autoResize === "width-and-height") { s.horizontal = "hug"; s.vertical = "hug"; }
    else if (n.text.autoResize === "height") s.vertical = "hug";
  }
  if (parent?.autoLayout && !n.layoutChild?.absolute) {
    const pMain = parent.autoLayout.direction === "horizontal" ? "horizontal" : "vertical", pCounter = pMain === "horizontal" ? "vertical" : "horizontal";
    if ((n.layoutChild?.grow ?? 0) > 0) s[pMain] = "fill";
    if (n.layoutChild?.alignSelf === "stretch") s[pCounter] = "fill";
  }
  return s;
}

/**
 * Auto Layout als Rohwerte (statt nur CSS): mode none/horizontal/vertical/grid, wrap, padding, gap (Zahl oder „auto“
 * bei space-between), counterGap, Ausrichtung, sizing je Achse, absolute Lage im Auto Layout, min/max, clip.
 * `undefined` für Ebenen ohne Layoutbezug (z. B. Vektor in einem Rahmen ohne Auto Layout).
 */
export function layoutOf(n: Node, parent: Node | undefined): Record<string, unknown> | undefined {
  const al = n.autoLayout, g = n.grid;
  const container = !!al || !!g || CONTAINERS.has(n.type);
  const parentFlow = !!parent?.autoLayout || !!parent?.grid;
  if (!container && !parentFlow && !n.sizeLimits) return undefined;
  const out: Record<string, unknown> = {};
  if (container) {
    out["mode"] = al ? al.direction : g ? "grid" : "none";
    if (al) {
      out["wrap"] = al.wrap;
      out["padding"] = { ...al.padding };
      out["gap"] = al.primaryAlign === "space-between" ? "auto" : al.spacing;
      if (al.wrap) out["counterGap"] = al.counterSpacing ?? al.spacing;
      out["primaryAlign"] = al.primaryAlign;
      out["counterAlign"] = al.counterAlign;
      if (al.reverseZIndex) out["reverseZIndex"] = true;
      if (al.strokesIncluded) out["strokesIncluded"] = true;
    }
    if (g) {
      out["padding"] = { ...g.padding };
      out["rows"] = g.rows; out["columns"] = g.columns; out["rowGap"] = g.rowGap; out["columnGap"] = g.columnGap;
    }
    out["clip"] = n.clipsContent;
  }
  out["sizing"] = sizingOf(n, parent);
  if (parentFlow && n.layoutChild?.absolute) out["absolute"] = true;
  if (parent?.grid && n.gridChild) out["gridCell"] = n.gridChild;
  if (n.sizeLimits && Object.keys(n.sizeLimits).length) { const { minWidth, maxWidth, minHeight, maxHeight } = n.sizeLimits; Object.assign(out, Object.fromEntries(Object.entries({ minWidth, maxWidth, minHeight, maxHeight }).filter(([, v]) => v !== undefined))); }
  if (n.constraints && (!parentFlow || n.layoutChild?.absolute)) out["constraints"] = n.constraints;
  return out;
}

// ---------- Farben, Stile, Variablenbindungen ----------

const hex2 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");
/** Farbe als #rrggbb bzw. #rrggbbaa (Deckkraft der Füllung eingerechnet) */
export function colorHex(c: { r: number; g: number; b: number; a: number }, opacity = 1): string {
  const a = c.a * opacity;
  return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}${a >= 0.999 ? "" : hex2(a)}`;
}

/** Füllung knapp: Farbe als Hex, Verlauf mit Stopps, Bild, Muster; ausgeblendete Füllungen mit „(aus)“ */
export function paintText(p: Paint): string {
  const off = p.visible ? "" : " (aus)";
  if (p.type === "solid") return colorHex(p.color, p.opacity) + off;
  if (p.type === "image") return `image${p.media ? `/${p.media.kind}` : ""}` + off;
  if (p.type === "pattern") return `pattern(${p.sourceId})` + off;
  return `${p.type}(${p.stops.map((s) => colorHex(s.color)).join(", ")})` + off;
}

/** Namen der verknüpften Stile (styleRefs) je Art: fill, stroke, text, effect, grid */
export function styleNames(doc: MoqliDocument, n: Node): Record<string, string> | undefined {
  if (!n.styleRefs) return undefined;
  const out = Object.fromEntries(Object.entries(n.styleRefs).filter(([, id]) => !!id).map(([k, id]) => [k, doc.styles?.[id!]?.name ?? `${id} (fehlt)`]));
  return Object.keys(out).length ? out : undefined;
}

/**
 * Variablenbindungen im Klartext: Eigenschaft → Variablenname, z. B. { fill: "color/primary", paddingLeft: "space/4",
 * visible: "show-details", text: "label/title", "effect[0].color": "shadow/color" }. Mehrere Füllungen ab der zweiten
 * als „fill[1]“, Verlaufsstopps als „fill[i].stop[j]“.
 */
export function bindingNames(doc: MoqliDocument, n: Node): Record<string, string> | undefined {
  const name = (id: string) => doc.variables[id]?.name ?? `${id} (fehlt)`;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(n.bindings ?? {})) if (v) out[k] = name(v);
  const paints = (list: Paint[] | undefined, key: string) => list?.forEach((p, i) => {
    const k = i ? `${key}[${i}]` : key;
    if (p.type === "solid" && p.variable) out[k] = name(p.variable.variableId);
    else if (p.type !== "solid" && p.type !== "image" && p.type !== "pattern") p.stops.forEach((s, j) => { if (s.variable) out[`${key}[${i}].stop[${j}]`] = name(s.variable.variableId); });
  });
  paints(n.fills, "fill");
  paints(n.stroke?.paints, "stroke");
  n.effects.forEach((e, i) => { for (const [f, v] of Object.entries((e as { bindings?: Record<string, string> }).bindings ?? {})) if (v) out[`effect[${i}].${f}`] = name(v); });
  if (n.visibleVariable) out["visible"] = name(n.visibleVariable);
  if (n.textVariable) out["text"] = name(n.textVariable);
  return Object.keys(out).length ? out : undefined;
}

// ---------- Text ----------

/** Zeilenhöhe als px-Zahl, „auto“ oder Prozent („150%“) */
export function lineHeightOf(s: { fontSize: number; lineHeight: { value: number; unit: string } }): number | string {
  if (s.lineHeight.unit === "px") return r2(s.lineHeight.value);
  if (s.lineHeight.unit === "percent") return `${r2(s.lineHeight.value)}%`;
  return "auto";
}
export const letterSpacingOf = (ls: { value: number; unit: string }): number | string => (ls.unit === "px" ? r2(ls.value) : `${r2(ls.value)}%`);

/** Schriftwerte eines Textes (Grundstil) */
export function fontOf(n: Node) {
  const s = n.text!.style;
  return {
    fontFamily: s.fontFamily, fontStyle: s.fontStyle, fontWeight: s.fontWeight ?? 400, fontSize: s.fontSize,
    lineHeight: lineHeightOf(s), letterSpacing: letterSpacingOf(s.letterSpacing),
    ...(s.lineHeight.unit === "percent" ? { lineHeightPx: r2(s.fontSize * s.lineHeight.value / 100) } : {}),
  };
}

/** Gemischte Abschnitte (Style Runs): Zeichenbereich [start, end), Ausschnitt und abweichende Werte */
export function textRuns(n: Node): Record<string, unknown>[] | undefined {
  const t = n.text;
  if (!t?.runs?.length) return undefined;
  return t.runs.map((r) => {
    const s = r.style ?? {};
    const diff: Record<string, unknown> = {};
    for (const k of ["fontFamily", "fontStyle", "fontWeight", "fontSize", "textCase", "textDecoration", "link"] as const) if (s[k] !== undefined) diff[k] = s[k];
    if (s.lineHeight) diff["lineHeight"] = lineHeightOf({ fontSize: s.fontSize ?? t.style.fontSize, lineHeight: s.lineHeight });
    if (s.letterSpacing) diff["letterSpacing"] = letterSpacingOf(s.letterSpacing);
    if (r.fills?.length) diff["fill"] = r.fills.map(paintText).join(", ");
    const chars = t.characters.slice(r.start, r.end);
    return { start: r.start, end: r.end, text: chars.length > 80 ? chars.slice(0, 79) + "…" : chars, ...diff };
  });
}

// ---------- Instanzen ----------

const OVERRIDE_FIELD: Record<string, string> = { swapComponentId: "swap", componentProps: "properties", strokeProps: "stroke", textProps: "text", sizing: "autoLayout" };

/**
 * Was die Instanz an dieser Ebene gegenüber der Komponente ändert (Feldnamen), leer = Master-Standard.
 * Zählt Overrides aller umschließenden Instanzen und an Eigenschaften gebundene Werte, die vom Standard abweichen.
 */
export function overriddenFields(l: Layer): string[] {
  const st = l.state.stack;
  if (!st.length) return [];
  const out = new Set<string>();
  for (const f of st) {
    const ov = f.overrides.get(l.path.slice(f.base.length).join("/"));
    if (ov) for (const k of Object.keys(ov)) if (k !== "derived" && k !== "transform") out.add(OVERRIDE_FIELD[k] ?? k);
  }
  const refs = l.raw.propRefs;
  if (refs?.visible !== undefined && l.node.visible !== l.raw.visible) out.add("visible");
  if (refs?.characters !== undefined && l.node.text && l.raw.text && l.node.text.characters !== l.raw.text.characters) out.add("text");
  if (refs?.swap !== undefined && l.node.component?.componentId !== l.raw.component?.componentId) out.add("swap");
  return [...out];
}

/** Hauptkomponente: Name (Set), Variante, Beschreibung, Bibliothek – Identität z. B. eines Symbols */
export function mainComponent(doc: MoqliDocument, componentId: NodeId, libraryNames: Map<string, string>) {
  const comp = doc.nodes[componentId];
  if (!comp) return { id: componentId, missing: true };
  const set = comp.parentId ? doc.nodes[comp.parentId] : undefined;
  const isVariant = set?.type === "component-set";
  const owner = isVariant ? set! : comp;
  const desc = (n: Node) => { const d = n.docs?.description ?? n.ext?.figma?.["description"]; return typeof d === "string" && d.trim() ? d.trim() : undefined; };
  const description = desc(owner) ?? (isVariant ? desc(comp) : undefined);
  const lib = owner.library ?? comp.library;
  return {
    id: comp.id, name: owner.name, ...(isVariant ? { setId: owner.id, variantName: comp.name } : {}),
    ...(description ? { description } : {}),
    ...(lib ? { library: libraryNames.get(lib.id) ?? lib.name ?? lib.id } : {}),
    ...(comp.deprecated || owner.deprecated ? { deprecated: true } : {}),
  };
}

/**
 * Zusatzangaben einer Instanz: gewählte Variante (Rohnamen), wirksame Eigenschaftswerte (Name → Wert), davon vom
 * Standard abweichende, Hauptkomponente und – an echten Instanzen – die Liste der Overrides mit Adresse und Feldern.
 */
export function instanceDetails(d: LayerDoc, l: Layer, libraryNames: Map<string, string>) {
  const doc = d.document, n = l.node;
  if (!n.component) return undefined;
  const compId = n.component.componentId;
  const comp = doc.nodes[compId];
  const set = comp?.parentId ? doc.nodes[comp.parentId] : undefined;
  const variant = comp && set?.type === "component-set" ? parseVariantName(comp.name) : undefined;
  const defs = comp ? componentPropDefs(doc, compId) : [];
  const values = componentPropValues(doc, compId, n.component.props);
  const compName = (id: string) => { const c = doc.nodes[id]; if (!c) return `${id} (fehlt)`; const s = c.parentId ? doc.nodes[c.parentId] : undefined; return s?.type === "component-set" ? `${s.name} (${c.name})` : c.name; };
  const properties: Record<string, unknown> = {};
  const changed: string[] = [];
  for (const def of defs) {
    if (def.type === "slot") continue;
    const v = values.get(def.id) ?? def.default;
    properties[def.name] = def.type === "instance-swap" && typeof v === "string" ? compName(v) : v;
    if (v !== def.default) changed.push(def.name);
  }
  const overrides = !l.address.includes(";") ? (l.raw.component?.overrides ?? []).map((o) => ({
    address: `${l.raw.id};${o.path.join("/")}`,
    fields: [...new Set(Object.keys(o.props).filter((k) => k !== "derived" && k !== "transform").map((k) => OVERRIDE_FIELD[k] ?? k))],
  })).filter((o) => o.fields.length) : undefined;
  return {
    ...(variant && Object.keys(variant).length ? { variant } : {}),
    ...(Object.keys(properties).length ? { properties } : {}),
    ...(changed.length ? { changedProperties: changed } : {}),
    main: mainComponent(doc, compId, libraryNames),
    ...(overrides?.length ? { overrides } : {}),
  };
}

// ---------- Einhängepunkt ----------

/**
 * Weitere Felder je Ebene in get_node (z. B. `interactions` des Prototyps): Funktionen hier eintragen; ihr Ergebnis
 * wird in die Ebene übernommen. Bewusst leer – Prototyp-Angaben ergänzt ein eigener Schritt.
 */
export const layerFieldHooks: ((d: LayerDoc, l: Layer) => Record<string, unknown> | undefined)[] = [];

/**
 * An der Ebene ausdrücklich gesetzte Variablen-Modes (Figma „explicitVariableModes“) als Collection-Name → Mode-Name –
 * dieselbe Form, die propose_changes in props.modes nimmt. Geerbte Modes (vom Elternteil, der Seite) fehlen.
 */
export function explicitModes(doc: MoqliDocument, n: Node): Record<string, string> | undefined {
  const entries = Object.entries(n.variableModes ?? {});
  if (!entries.length) return undefined;
  const out: Record<string, string> = {};
  for (const [cid, mid] of entries) {
    const c = doc.variableCollections[cid];
    out[c?.name ?? cid] = c?.modes.find((m) => m.id === mid)?.name ?? mid;
  }
  return out;
}

/** Neue Felder je Ebene für get_node (additiv zu address, name, type, css …) */
export function layerFields(d: LayerDoc, l: Layer, libraryNames: Map<string, string>): Record<string, unknown> {
  const doc = d.document, n = l.node;
  const parent = l.parent?.node ?? (n.parentId ? doc.nodes[n.parentId] : undefined);
  const layout = n.type === "page" ? undefined : layoutOf(n, parent?.type === "page" ? undefined : parent);
  const styles = styleNames(doc, n), bindings = bindingNames(doc, n);
  const over = overriddenFields(l);
  const runs = textRuns(n);
  const modes = explicitModes(doc, n);
  const extra: Record<string, unknown> = {};
  for (const h of layerFieldHooks) Object.assign(extra, h(d, l) ?? {});
  return {
    ...(n.visible ? {} : { visible: false }),
    ...(n.type !== "page" ? { bounds: boundsOf(l) } : {}),
    ...(layout ? { layout } : {}),
    ...(styles ? { styles } : {}),
    ...(bindings ? { bindings } : {}),
    ...(runs ? { textRuns: runs } : {}),
    ...(n.text?.key ? { stringKey: n.text.key } : {}),
    ...(modes ? { modes } : {}),
    ...(over.length ? { overridden: over } : {}),
    ...extra,
  };
}

// ---------- Komponenten im Detail (list_components detail: true) ----------

const BOOL_LIKE = new Set(["true", "false", "yes", "no", "on", "off", "ja", "nein", "an", "aus"]);
const cap = <T>(list: T[], max: number) => (max === 0 ? list : list.slice(0, max));

const pageNodeOf = (doc: MoqliDocument, n: Node | undefined): Node | undefined => {
  let p = n;
  for (let i = 0; p && p.type !== "page" && i < 1000; i++) p = p.parentId ? doc.nodes[p.parentId] : undefined;
  return p;
};

/** Lose Varianten einer Datei: Komponenten mit Namen „A=x, B=y“ außerhalb eines Sets, mit ihrer Seite */
export function looseVariants(doc: MoqliDocument): { node: Node; values: Record<string, string>; page?: NodeId }[] {
  const out: { node: Node; values: Record<string, string>; page?: NodeId }[] = [];
  for (const n of Object.values(doc.nodes)) {
    if (n.type !== "component" || doc.nodes[n.parentId ?? ""]?.type === "component-set") continue;
    const values = parseVariantName(n.name);
    if (!Object.keys(values).length) continue;
    const page = pageNodeOf(doc, n);
    out.push({ node: n, values, ...(page ? { page: page.id } : {}) });
  }
  return out;
}

/**
 * Komponente bzw. Set im Detail (F-05): Achsen mit Typ (variant, boolean, text, instance-swap), Standardwert und
 * Werten; Varianten mit ID, Werten und Größe; modellierte gegen mögliche Kombinationen (vollstaendig); Breiten und
 * Höhen; lose Varianten außerhalb des Sets (gleiche Achsen, gleiche Seite); Slots; volle Beschreibung.
 */
export function componentDetail(doc: MoqliDocument, children: Map<NodeId, Node[]>, id: NodeId, maxValues: number, loose: ReturnType<typeof looseVariants>) {
  const n = doc.nodes[id];
  if (!n) return undefined;
  const compName = (cid: unknown) => { const c = typeof cid === "string" ? doc.nodes[cid] : undefined; if (!c) return typeof cid === "string" ? `${cid} (fehlt)` : ""; const s = c.parentId ? doc.nodes[c.parentId] : undefined; return s?.type === "component-set" ? s.name : c.name; };
  const isSet = n.type === "component-set";
  const defs = isSet ? (n.componentProps ?? []) : componentPropDefs(doc, id);
  const descRaw = n.docs?.description ?? n.ext?.figma?.["description"];
  const description = typeof descRaw === "string" && descRaw.trim() ? descRaw.trim() : undefined;
  const axes: Record<string, unknown>[] = [];
  const out: Record<string, unknown> = {};
  if (isSet) {
    const kids = (children.get(id) ?? []).filter((c) => c.type === "component");
    const variants: { id: string; name: string; values: Record<string, string>; width?: number; height?: number; notLoaded?: true }[] =
      kids.map((c) => ({ id: c.id, name: c.name, values: parseVariantName(c.name), width: r2(c.size.x), height: r2(c.size.y) }));
    const all = [...variants, ...(n.library?.variants ?? []).filter((v) => !doc.nodes[v.id]).map((v) => ({ id: v.id, name: v.name, values: parseVariantName(v.name), notLoaded: true as const }))];
    const names: string[] = [], valuesOf = new Map<string, string[]>();
    for (const v of all) for (const [k, val] of Object.entries(v.values)) {
      if (!valuesOf.has(k)) { names.push(k); valuesOf.set(k, []); }
      const l = valuesOf.get(k)!;
      if (!l.includes(val)) l.push(val);
    }
    // Standardvariante wie in Figma: oben links auf der Fläche
    let def: Node | undefined;
    for (const c of kids) { const dy = def ? c.transform[5] - def.transform[5] : -1; if (!def || dy < -0.5 || (Math.abs(dy) <= 0.5 && c.transform[4] < def.transform[4])) def = c; }
    const defValues = def ? parseVariantName(def.name) : {};
    for (const k of names) {
      const values = valuesOf.get(k)!;
      axes.push({
        name: k, type: "variant", default: defValues[k] ?? values[0], values: cap(values, maxValues),
        ...(maxValues && values.length > maxValues ? { valueCount: values.length } : {}),
        ...(values.length <= 2 && values.every((x) => BOOL_LIKE.has(x.toLowerCase())) ? { booleanLike: true } : {}),
      });
    }
    const combos = new Map<string, string[]>();
    for (const v of all) { const key = names.map((k) => v.values[k] ?? "").join("\u0000"); combos.set(key, [...(combos.get(key) ?? []), v.id]); }
    const possible = names.reduce((p, k) => p * (valuesOf.get(k)!.length || 1), names.length ? 1 : 0);
    const modelled = [...combos.keys()].filter((k) => !k.split("\u0000").includes("")).length;
    const missingCombos: Record<string, string>[] = [];
    if (possible > modelled && possible <= 5000) {
      const rec = (i: number, acc: Record<string, string>) => {
        if (missingCombos.length >= 20) return;
        if (i === names.length) { if (!combos.has(names.map((k) => acc[k]).join("\u0000"))) missingCombos.push({ ...acc }); return; }
        for (const val of valuesOf.get(names[i]!)!) rec(i + 1, { ...acc, [names[i]!]: val });
      };
      rec(0, {});
    }
    const duplicates = [...combos.values()].filter((ids) => ids.length > 1);
    const incomplete = all.filter((v) => Object.keys(v.values).length && names.some((k) => v.values[k] === undefined)).map((v) => v.id);
    const unparsed = variants.filter((v) => !Object.keys(v.values).length).map((v) => v.id);
    out["variants"] = all;
    out["combinations"] = {
      modelled, possible, vollstaendig: modelled >= possible,
      ...(missingCombos.length ? { missing: missingCombos } : {}),
      ...(duplicates.length ? { duplicates } : {}),
      ...(incomplete.length ? { incomplete } : {}),
      ...(unparsed.length ? { unparsed } : {}),
    };
    out["sizes"] = { widths: [...new Set(variants.map((v) => v.width!))].sort((a, b) => a - b), heights: [...new Set(variants.map((v) => v.height!))].sort((a, b) => a - b) };
    const page = pageNodeOf(doc, n);
    const looseHere = loose.filter((x) => x.page === page?.id && Object.keys(x.values).every((k) => valuesOf.has(k)))
      .map((x) => ({ id: x.node.id, name: x.node.name, values: x.values, width: r2(x.node.size.x), height: r2(x.node.size.y) }));
    if (looseHere.length) out["looseVariants"] = looseHere;
  } else {
    out["sizes"] = { widths: [r2(n.size.x)], heights: [r2(n.size.y)] };
  }
  for (const d of defs) {
    if (d.type === "slot") continue;
    axes.push({
      name: d.name, type: d.type, default: d.type === "instance-swap" ? compName(d.default) : d.default,
      ...(d.type === "instance-swap" && d.preferred?.length ? { preferred: cap([...new Set(d.preferred.map(compName))], maxValues) } : {}),
      ...(d.type === "boolean" ? { values: [true, false] } : {}),
      ...(d.description ? { description: d.description } : {}),
    });
  }
  const slots = defs.filter((d) => d.type === "slot").map((d) => ({ name: d.name, id: d.id, ...(d.description ? { description: d.description } : {}) }));
  return {
    ...(axes.length ? { axes } : {}),
    ...out,
    ...(slots.length ? { slots } : {}),
    ...(description ? { description } : {}),
    ...(n.deprecated ? { deprecated: n.deprecated } : {}),
  };
}
