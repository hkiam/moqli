/**
 * Prototyp für Agenten lesbar machen (Welle 18): Aktionen mit allen Feldern, Interaktionen mit Herkunft (eigen, vom
 * Master geerbt, in der Instanz überschrieben) und Namenspfade. Gemeinsam für get_prototype, get_prototype_graph,
 * get_node und inspect_node.
 */
import { effectiveInteractions, formatExpr, type Color, type EffectiveInteraction, type MoqliDocument, type Node, type OverlaySettings, type PrototypeAction, type PrototypeInteraction } from "@moqli/model";

const hex = (c: Color) => `#${[c.r, c.g, c.b, ...(c.a < 1 ? [c.a] : [])].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;

/** Overlay-Einstellungen (Frame oder Aktion) für die Ausgabe: Farben als Hex */
export function describeOverlay(o: OverlaySettings): Record<string, unknown> {
  return {
    position: o.position ?? "center",
    ...(o.offset ? { offset: o.offset } : {}),
    background: o.background === null ? "none" : o.background ? hex(o.background) : "#00000066",
    closeOnOutside: o.closeOnOutside !== false,
  };
}

const ref = (doc: MoqliDocument, id: string) => ({ id, name: doc.nodes[id]?.name ?? null });

/** Aktion für die Ausgabe: Ausdrücke als Text, Ziele mit Namen, alle Zusatzfelder */
export function describeAction(doc: MoqliDocument, a: PrototypeAction): Record<string, unknown> {
  const out: Record<string, unknown> = { type: a.type };
  if (a.target) out.target = ref(doc, a.target);
  if (a.url) out.url = a.url;
  if (a.transition) out.transition = a.transition;
  if (a.preserveScroll) out.preserveScroll = true;
  if (a.offset) out.offset = a.offset;
  if (a.overlay) out.overlay = describeOverlay(a.overlay);
  if (a.sheet) out.sheet = a.sheet;
  if (a.sheetOn) out.sheetOn = a.sheetOn;
  if (a.adaptive) out.adaptive = Object.fromEntries(Object.entries(a.adaptive).filter(([, v]) => v).map(([k, v]) => [k, ref(doc, v!)]));
  if (a.keyboard) out.keyboard = a.keyboard;
  if (a.video) out.video = a.video;
  if (a.time !== undefined) out.time = a.time;
  if (a.variableId) out.variable = { id: a.variableId, name: doc.variables[a.variableId]?.name ?? null };
  if (a.value) out.value = formatExpr(a.value, doc);
  if (a.collectionId) {
    const c = doc.variableCollections[a.collectionId];
    out.collection = { id: a.collectionId, name: c?.name ?? null };
    out.mode = { id: a.modeId, name: c?.modes.find((m) => m.id === a.modeId)?.name ?? null };
  }
  if (a.branches) out.branches = a.branches.map((b) => ({ ...(b.condition ? { if: formatExpr(b.condition, doc) } : {}), actions: b.actions.map((x) => describeAction(doc, x)) }));
  return out;
}

/** Ziele (Knoten) einer Aktion samt Zweigen und Varianten je Größenklasse – deren Namen nennt `describeAction` */
export function actionTargets(a: PrototypeAction, out: string[] = []): string[] {
  if (a.target) out.push(a.target);
  for (const v of Object.values(a.adaptive ?? {})) if (v) out.push(v);
  for (const b of a.branches ?? []) for (const x of b.actions) actionTargets(x, out);
  return out;
}

/** Ziele aller Interaktionen in einer Liste (siehe `actionTargets`) */
export function interactionTargets(list: (EffectiveInteraction | EffectiveInteraction["interaction"])[]): string[] {
  const out: string[] = [];
  for (const e of list) for (const a of ("interaction" in e ? e.interaction : e).actions) actionTargets(a, out);
  return out;
}

/** Ziele aller Interaktionen eines Knotens: eigene und – bei Instanzen – die in Overrides von Ebenen darin */
export function nodeInteractionTargets(n: Node): string[] {
  const out = interactionTargets(n.prototype?.interactions ?? []);
  const walk = (v: unknown) => {
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    if (!v || typeof v !== "object") return;
    const o = v as { prototype?: { interactions?: PrototypeInteraction[] } };
    if (o.prototype?.interactions) out.push(...interactionTargets(o.prototype.interactions));
    for (const x of Object.values(v)) walk(x);
  };
  if (n.component?.overrides) walk(n.component.overrides);
  return out;
}

/** Interaktion für die Ausgabe; mit `origin`, wenn bekannt */
export function describeInteraction(doc: MoqliDocument, e: EffectiveInteraction | EffectiveInteraction["interaction"], withOrigin = true): Record<string, unknown> {
  const i = "interaction" in e ? e.interaction : e;
  return {
    trigger: i.trigger, ...(i.delay !== undefined ? { delay: i.delay } : {}), ...(i.key ? { key: i.key } : {}),
    actions: i.actions.map((a) => describeAction(doc, a)),
    ...(withOrigin && "origin" in e ? { origin: e.origin } : {}),
  };
}

/** Herkunft einer Liste: eine gemeinsame oder „mixed“ */
export function originOf(list: EffectiveInteraction[]): string {
  const set = new Set(list.map((x) => x.origin));
  return set.size === 1 ? [...set][0]! : "mixed";
}

/**
 * Feld `interactions` für Knotenbäume (get_node, inspect_node): wirksame Interaktionen der aufgelösten Ebene mit
 * Herkunft; leer = kein Feld.
 */
export function interactionsField(doc: MoqliDocument, r: { node: Node; address: string }): { interactions?: Record<string, unknown>[] } {
  const list = effectiveInteractions(doc, r);
  return list.length ? { interactions: list.map((e) => describeInteraction(doc, e)) } : {};
}

/** Namenspfad eines echten Knotens: Seite > … > Knoten */
export function namePath(doc: MoqliDocument, id: string): string[] {
  const out: string[] = [];
  for (let n = doc.nodes[id], i = 0; n && n.type !== "document" && i < 200; n = n.parentId ? doc.nodes[n.parentId] : undefined, i++) out.unshift(n.name);
  return out;
}
