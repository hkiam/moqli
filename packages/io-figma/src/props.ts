/**
 * Komponenten-Eigenschaften (Figma „component properties“) ins Modell übernehmen.
 *
 * Figma speichert
 * - an Komponentensets bzw. einzelnen Komponenten die Definitionen (`componentPropDefs`; Varianten tragen nur
 *   Verweise `parentPropDefId` auf die Definition am Set),
 * - an Ebenen der Komponente die Bezüge (`componentPropRefs`: Property-ID → Feld TEXT_DATA, VISIBLE oder
 *   OVERRIDDEN_SYMBOL_ID),
 * - an Instanzen die Zuweisungen (`componentPropAssignments`), für verschachtelte Instanzen in den
 *   Symbol-Overrides der äußeren Instanz (mit Pfad).
 *
 * Daraus werden `componentProps` (Definitionen), `propRefs` (Bindungen) und `component.props` (Werte) bzw. ein
 * Override `componentProps` für verschachtelte Instanzen. Aufgelöst wird beim Lesen (`resolveNode`), damit die
 * Eigenschaften im Editor bearbeitbar bleiben.
 */
import type { ComponentPropDef, ComponentPropValue, Node, NodeId } from "@moqli/model";

type Raw = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Zuweisungen an einer Instanz, ggf. für eine verschachtelte Instanz unter `path` */
export interface PropAssignment { instanceId: NodeId; path: string[]; assignments: Raw[] }

const gk = (g: Raw | undefined) => (g ? `${g.sessionID}:${g.localID}` : "");

const TYPE: Record<string, ComponentPropDef["type"]> = { BOOL: "boolean", TEXT: "text", INSTANCE_SWAP: "instance-swap", SLOT: "slot" };
const FIELD: Record<string, keyof NonNullable<Node["propRefs"]>> = { VISIBLE: "visible", TEXT_DATA: "characters", OVERRIDDEN_SYMBOL_ID: "swap" };

function valueOf(a: Raw): ComponentPropValue | undefined {
  const v = a.varValue?.value ?? {}, w = a.value ?? a.initialValue ?? {};
  const text = v.textDataValue?.characters ?? w.textValue?.characters ?? (typeof v.textValue === "string" ? v.textValue : undefined);
  if (typeof text === "string") return text;
  const bool = v.boolValue ?? w.boolValue;
  if (typeof bool === "boolean") return bool;
  // Slot (Figma): Inhalt liegt in einem eigenen Rahmen; der Wert ist dessen ID
  const slot = v.slotContentIdValue?.guid;
  if (slot && slot.sessionID !== 4294967295) return gk(slot);
  const swap = v.symbolIdValue?.guid ?? w.guidValue;
  if (swap) return gk(swap);
  return undefined;
}

const drop = (n: Node, keys: string[]) => {
  const f = n.ext?.figma;
  if (!f || !keys.some((k) => k in f)) return;
  const rest = { ...f };
  for (const k of keys) delete rest[k];
  n.ext = { ...n.ext, figma: rest };
};

/** Übernimmt Definitionen, Bindungen und Werte; liefert die Zahl der übernommenen Werte */
export function applyComponentProps(nodes: Record<NodeId, Node>, nested: PropAssignment[]): number {
  // Verweise der Varianten auf die Definition am Set (IDs sind dateiweit eindeutig)
  const canon = new Map<string, string>();
  const byKey = new Map<string, NodeId>();
  for (const n of Object.values(nodes)) {
    for (const d of (n.ext?.figma?.["componentPropDefs"] as Raw[] | undefined) ?? []) {
      const id = gk(d.id), parent = gk(d.parentPropDefId);
      if (parent) canon.set(id, parent);
    }
    const key = n.ext?.figma?.["componentKey"];
    if (typeof key === "string" && (n.type === "component" || n.type === "component-set")) byKey.set(key, n.id);
  }
  const c = (id: string) => canon.get(id) ?? id;

  // Definitionen an Komponenten und Sets (Kopien an Varianten mit der ID am Set, an die die Ebenen binden)
  for (const n of Object.values(nodes)) {
    const defs = n.ext?.figma?.["componentPropDefs"] as Raw[] | undefined;
    if (!defs || (n.type !== "component" && n.type !== "component-set")) continue;
    const out: ComponentPropDef[] = [];
    for (const d of [...defs].sort((a, b) => String(a.sortPosition ?? "").localeCompare(String(b.sortPosition ?? "")))) {
      const type = TYPE[String(d.type)];
      if (!type) continue;
      const def: ComponentPropDef = { id: c(gk(d.id)), name: String(d.name ?? ""), type, default: type === "slot" ? "" : valueOf(d) ?? (type === "boolean" ? true : "") };
      if (type === "instance-swap") {
        // bevorzugte Werte: Schlüssel von Komponenten bzw. Sets; nur, was in der Datei liegt
        const pref = ((d.preferredValues?.instanceSwapValues as Raw[] | undefined) ?? []).map((p) => byKey.get(String(p.key))).filter((x): x is NodeId => !!x);
        if (pref.length) def.preferred = pref;
      }
      out.push(def);
    }
    if (out.length) n.componentProps = out;
  }

  // Bindungen an Ebenen
  const dangling: { node: Node; field: keyof NonNullable<Node["propRefs"]> }[] = [];
  for (const n of Object.values(nodes)) {
    const refs = n.ext?.figma?.["componentPropRefs"] as Raw[] | undefined;
    if (!refs) continue;
    const pr: NonNullable<Node["propRefs"]> = {};
    for (const r of refs) {
      const f = FIELD[String(r.componentPropNodeField)];
      if (!f) continue;
      pr[f] = c(gk(r.defID));
      dangling.push({ node: n, field: f });
    }
    if (Object.keys(pr).length) n.propRefs = pr;
  }
  repairDanglingRefs(nodes, dangling);

  // Slots: Figma verbindet Eigenschaft und Slot-Rahmen über den Namen (Rahmen in der Komponente, nicht in Instanzen)
  const kids = new Map<NodeId, Node[]>();
  for (const n of Object.values(nodes)) if (n.parentId) { const l = kids.get(n.parentId); if (l) l.push(n); else kids.set(n.parentId, [n]); }
  const findFrame = (id: NodeId, name: string): Node | undefined => {
    for (const k of kids.get(id) ?? []) {
      if ((k.type === "frame" || k.type === "group") && k.name === name) return k;
      if (k.type !== "instance") { const r = findFrame(k.id, name); if (r) return r; }
    }
    return undefined;
  };
  for (const n of Object.values(nodes)) {
    if (n.type !== "component") continue;
    const set = n.parentId ? nodes[n.parentId] : undefined;
    const defs = (n.componentProps ?? (set?.type === "component-set" ? set.componentProps : undefined) ?? []).filter((d) => d.type === "slot");
    for (const d of defs) { const f = findFrame(n.id, d.name); if (f) f.propRefs = { ...f.propRefs, slot: d.id }; }
  }
  const slotMoved = new Set<NodeId>();
  // Slot-Inhalt einer Instanz: eigener Rahmen (meist auf der internen Seite), dessen Kinder in die Instanz wandern
  for (const inst of Object.values(nodes)) {
    const a = inst.ext?.figma?.["componentPropAssignments"] as Raw[] | undefined;
    if (inst.type !== "instance" || !a?.length) continue;
    for (const x of a) {
      const g = x.varValue?.value?.slotContentIdValue?.guid;
      if (x.varValue?.dataType !== "SLOT_CONTENT_ID" || !g) continue;
      const holder = nodes[gk(g)];
      if (!holder || holder.id === inst.id) continue;
      for (const child of kids.get(holder.id) ?? []) {
        if (child.parentId !== holder.id) continue;
        child.parentId = inst.id;
        child.slotOf = c(gk(x.defID));
      }
      delete nodes[holder.id];
      slotMoved.add(holder.id);
    }
  }

  // Werte an Instanzen
  let count = 0;
  const values = (assignments: Raw[]) => {
    const out: Record<string, ComponentPropValue> = {};
    for (const a of assignments) { const v = valueOf(a); if (v !== undefined && !(typeof v === "string" && slotMoved.has(v))) out[c(gk(a.defID))] = v; }
    return out;
  };
  for (const inst of Object.values(nodes)) {
    const a = inst.ext?.figma?.["componentPropAssignments"] as Raw[] | undefined;
    if (inst.type !== "instance" || !inst.component || !a?.length) continue;
    const v = values(a);
    if (!Object.keys(v).length) continue;
    inst.component = { ...inst.component, props: v };
    count += Object.keys(v).length;
  }
  for (const e of nested) {
    const inst = nodes[e.instanceId];
    if (!inst?.component) continue;
    const v = values(e.assignments);
    if (!Object.keys(v).length) continue;
    // vor die ausdrücklichen Overrides, die beim Zusammenführen gewinnen
    inst.component = { ...inst.component, overrides: [{ path: e.path, props: { componentProps: v } }, ...inst.component.overrides] };
    count += Object.keys(v).length;
  }

  for (const n of Object.values(nodes)) drop(n, ["componentPropDefs", "componentPropRefs", "componentPropAssignments"]);
  return count;
}

const FIELD_TYPE: Record<string, ComponentPropDef["type"]> = { visible: "boolean", characters: "text", swap: "instance-swap" };
// Wörter vergleichbar machen (deutsch/englisch: „Aktionen“ ~ „action“)
const tokens = (s: string) => s.toLowerCase().replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ß/g, "ss").replace(/k/g, "c")
  .split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
const similar = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b.slice(0, 4)) || b.startsWith(a.slice(0, 4))));

/**
 * Verwaiste Bindungen (Figma-Komponenten, deren Eigenschaften nach dem Kopieren aus einer Bibliothek neue IDs
 * bekommen haben) der passenden Eigenschaft zuordnen: gleicher Typ, noch ungebunden; zuerst über den Standardtext,
 * dann über Namen der Ebene und ihres Inhalts, zuletzt per Ausschluss.
 */
function repairDanglingRefs(nodes: Record<NodeId, Node>, dangling: { node: Node; field: keyof NonNullable<Node["propRefs"]> }[]) {
  const kids = new Map<NodeId, Node[]>();
  for (const n of Object.values(nodes)) if (n.parentId) { const l = kids.get(n.parentId); if (l) l.push(n); else kids.set(n.parentId, [n]); }
  const owner = (n: Node): Node | undefined => {
    let cur: Node | undefined = n;
    for (let i = 0; cur && i < 200; i++) { if (cur.type === "component") return cur; cur = cur.parentId ? nodes[cur.parentId] : undefined; }
    return undefined;
  };
  const words = (n: Node): string[] => {
    const out = [...tokens(n.name), ...tokens(n.text?.characters ?? "")];
    const walk = (id: NodeId, d: number) => { for (const k of kids.get(id) ?? []) { out.push(...tokens(k.name), ...tokens(k.text?.characters ?? "")); if (d < 4 && k.type !== "instance") walk(k.id, d + 1); } };
    walk(n.id, 0);
    return out;
  };
  const byComp = new Map<NodeId, typeof dangling>();
  // Verweise je Komponente sammeln (nur Ebenen in Komponenten)
  for (const d of dangling) { const comp = owner(d.node); if (!comp) continue; const l = byComp.get(comp.id); if (l) l.push(d); else byComp.set(comp.id, [d]); }
  for (const [compId, all] of byComp) {
    const comp = nodes[compId]!;
    const set = comp.parentId ? nodes[comp.parentId] : undefined;
    const defs = comp.componentProps ?? (set?.type === "component-set" ? set.componentProps : undefined) ?? [];
    // verwaist: Verweis auf eine Eigenschaft, die die eigene Komponente nicht hat
    const ids = new Set(defs.map((d) => d.id));
    const list = all.filter((d) => !ids.has(d.node.propRefs![d.field]!));
    if (!list.length || !defs.length) continue;
    // schon gebundene Eigenschaften (gültige Verweise im Teilbaum der Komponente) scheiden aus
    const used = new Set<string>();
    const walk = (id: NodeId) => { for (const k of kids.get(id) ?? []) { for (const v of Object.values(k.propRefs ?? {})) used.add(v); if (k.type !== "instance") walk(k.id); } };
    walk(compId);
    for (const type of ["boolean", "text", "instance-swap"] as const) {
      const open = list.filter((d) => FIELD_TYPE[d.field] === type);
      let free = defs.filter((d) => d.type === type && !used.has(d.id));
      if (!open.length || !free.length) continue;
      const pairs: { d: (typeof open)[number]; def: ComponentPropDef; score: number }[] = [];
      for (const d of open) {
        const w = words(d.node);
        for (const def of free) {
          let score = 0;
          if (type === "text" && typeof def.default === "string" && d.node.text?.characters === def.default) score += 10;
          for (const t of tokens(def.name)) if (w.some((x) => similar(x, t))) score += 1;
          pairs.push({ d, def, score });
        }
      }
      pairs.sort((a, b) => b.score - a.score);
      const done = new Set<(typeof open)[number]>();
      for (const p of pairs) {
        if (p.score <= 0 || done.has(p.d) || !free.includes(p.def)) continue;
        p.d.node.propRefs = { ...p.d.node.propRefs, [p.d.field]: p.def.id };
        done.add(p.d); free = free.filter((x) => x !== p.def);
      }
      const rest = open.filter((d) => !done.has(d));
      if (rest.length === 1 && free.length === 1) rest[0]!.node.propRefs = { ...rest[0]!.node.propRefs, [rest[0]!.field]: free[0]!.id };
    }
  }
}
