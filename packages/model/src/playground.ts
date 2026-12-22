/**
 * Komponenten-Spielwiese (wie die Component Playground im Dev Mode von Figma): eine gedachte Instanz einer
 * Variante mit frei gewählten Eigenschaften, ohne die Datei zu ändern. Sie liegt nur in einer Kopie des
 * Dokuments (gleiche Knoten, eine zusätzliche Instanz), aus der Vorschau und Code entstehen.
 */
import type { ComponentPropValue, MoqliDocument, Node, NodeId } from "./index.ts";
import { buildChildIndex, childrenOf } from "./index.ts";
import { instanceRootFields, variantInfo } from "./components.ts";
import { layoutInstance } from "./instancelayout.ts";
import { pageOf } from "./resolve.ts";

/** Kennung der gedachten Instanz in der Kopie */
export const PLAYGROUND_ID = "playground";

/** Ausgangspunkt der Spielwiese für eine Ebene: Variante und gesetzte Eigenschaften (Instanz) bzw. Standard (Komponente, Set) */
export function playgroundStart(doc: MoqliDocument, n: Node): { componentId: NodeId; props: Record<string, ComponentPropValue> } | undefined {
  if (n.type === "instance") {
    const id = n.component?.componentId;
    return id && doc.nodes[id]?.type === "component" ? { componentId: id, props: { ...(n.component?.props ?? {}) } } : undefined;
  }
  if (n.type === "component") return { componentId: n.id, props: {} };
  if (n.type === "component-set") {
    const first = childrenOf(doc, n.id).find((c) => c.type === "component");
    return first ? { componentId: first.id, props: {} } : undefined;
  }
  return undefined;
}

/**
 * Kopie des Dokuments mit der gedachten Instanz (`PLAYGROUND_ID`) der Variante `componentId` auf deren Seite,
 * Eigenschaften gesetzt und das Auto Layout der Instanz neu gelegt. `undefined`, wenn es keine Komponente ist.
 */
export function playgroundDoc(doc: MoqliDocument, componentId: NodeId, props: Record<string, ComponentPropValue>, derived?: Node["derived"]): MoqliDocument | undefined {
  const comp = doc.nodes[componentId];
  if (comp?.type !== "component") return undefined;
  const pageId = pageOf(doc, comp.id);
  if (!pageId) return undefined;
  const set = comp.parentId ? doc.nodes[comp.parentId] : undefined;
  const inst: Node = {
    id: PLAYGROUND_ID, type: "instance", name: set?.type === "component-set" && variantInfo(doc, comp.id) ? set.name : comp.name,
    parentId: pageId, position: "~", visible: true, locked: false, opacity: 1, blendMode: "normal",
    transform: [1, 0, 0, 1, 0, 0], size: { ...comp.size }, fills: [], effects: [], clipsContent: false, isMask: false,
    ...instanceRootFields(comp),
    component: { componentId: comp.id, overrides: [], ...(Object.keys(props).length ? { props: { ...props } } : {}) },
    ...(derived ? { derived } : {}),
  };
  const out: MoqliDocument = { ...doc, nodes: { ...doc.nodes, [PLAYGROUND_ID]: inst } };
  const patch = layoutInstance(out, PLAYGROUND_ID, buildChildIndex(out))[PLAYGROUND_ID];
  if (patch) out.nodes[PLAYGROUND_ID] = { ...inst, ...patch };
  return out;
}
