/**
 * Assets für den Dev Mode (Welle 14.2, wie Figma „Assets“): alles, was sich aus einer Datei bzw. einem Frame
 * herunterladen lässt –
 * - **Exporte**: Ebenen mit Export-Einstellungen und Slices (wie „Datei exportieren“),
 * - **Icons**: Komponenten und Instanzen, die nur aus Vektorformen bestehen (je Komponente einmal, als SVG),
 * - **Bilder**: Ebenen mit Bildfüllung (je Bild einmal, als PNG 2x).
 * Reine Logik ohne DOM; gerendert wird mit der vorhandenen Exportlogik (Web: exportcore/exportjob, Server: Renderer).
 */
import { multiply, resolveTree, type ExportSetting, type Matrix, type MoqliDocument, type Node, type NodeId, type ResolvedNode } from "@moqli/model";

export type DevAssetKind = "export" | "icon" | "image";

export interface DevAsset {
  kind: DevAssetKind;
  /** eindeutig je Asset (Icons je Komponente, Bilder je Bild) */
  key: string;
  resolved: ResolvedNode;
  world: Matrix;
  settings: ExportSetting[];
}

export const DEV_ASSET_LABEL: Record<DevAssetKind, string> = { export: "Export", icon: "Icon", image: "Bild" };

/** Standard für Icons ohne Einstellung: SVG */
export const ICON_EXPORT: ExportSetting = { format: "svg", constraint: { type: "scale", value: 1 }, suffix: "" };
/** Standard für Bilder ohne Einstellung: PNG in doppelter Auflösung */
export const IMAGE_EXPORT: ExportSetting = { format: "png", constraint: { type: "scale", value: 2 }, suffix: "@2x" };
const SLICE_EXPORT: ExportSetting = { format: "png", constraint: { type: "scale", value: 1 }, suffix: "" };

/** größte Kantenlänge, bis zu der eine reine Vektor-Komponente als Icon gilt */
export const ICON_MAX = 128;
const SHAPES = new Set(["vector", "boolean", "ellipse", "rectangle", "star", "polygon", "line"]);

const visibleImage = (r: ResolvedNode) => r.node.fills.some((f) => f.type === "image" && f.visible !== false);

/** Komponente/Instanz (oder als „icon“ benannte Gruppe) bis 128 px, deren sichtbare Inhalte nur Vektorformen sind */
export function isIconLike(r: ResolvedNode): boolean {
  const n = r.node;
  const named = /(^|[\s/_-])icons?($|[\s/_-])/i.test(n.name);
  if (!(n.type === "component" || n.type === "instance" || ((n.type === "frame" || n.type === "group") && named))) return false;
  if (Math.max(n.size.x, n.size.y) > ICON_MAX || n.size.x <= 0 || n.size.y <= 0) return false;
  if (visibleImage(r)) return false;
  let shapes = 0;
  const ok = (x: ResolvedNode): boolean => {
    for (const c of x.children) {
      if (!c.node.visible) continue;
      if (c.node.type === "text" || visibleImage(c)) return false;
      if (SHAPES.has(c.node.type)) { shapes++; if (c.node.type === "boolean") continue; }
      else if (!(c.node.type === "frame" || c.node.type === "group" || c.node.type === "instance" || c.node.type === "component")) return false;
      if (!ok(c)) return false;
    }
    return true;
  };
  return ok(r) && shapes > 0;
}

const iconKey = (r: ResolvedNode) => `icon:${r.node.type === "instance" ? r.node.component?.componentId ?? r.node.id : r.node.id}`;

/**
 * Assets unterhalb (inklusive) eines Knotens. `seen` teilt die Doppel-Erkennung über mehrere Wurzeln (Seiten).
 * Exporte zuerst so, wie sie liegen; ein Icon mit eigener Export-Einstellung zählt als Export.
 */
export function collectDevAssets(root: ResolvedNode, rootWorld: Matrix, seen = new Set<string>()): DevAsset[] {
  const out: DevAsset[] = [];
  const add = (a: DevAsset) => { if (seen.has(a.key)) return; seen.add(a.key); out.push(a); };
  const walk = (r: ResolvedNode, world: Matrix) => {
    const n = r.node;
    if (!n.visible || n.type === "spec") return;
    if (n.exportSettings?.length) add({ kind: "export", key: `export:${r.address}`, resolved: r, world, settings: n.exportSettings });
    else if (n.type === "slice") add({ kind: "export", key: `export:${r.address}`, resolved: r, world, settings: [SLICE_EXPORT] });
    else if (isIconLike(r)) { add({ kind: "icon", key: iconKey(r), resolved: r, world, settings: [ICON_EXPORT] }); return; }
    else if (visibleImage(r)) {
      const hash = n.fills.find((f) => f.type === "image" && f.visible !== false);
      add({ kind: "image", key: `image:${hash && hash.type === "image" ? hash.imageHash : r.address}`, resolved: r, world, settings: [IMAGE_EXPORT] });
    }
    for (const c of r.children) walk(c, multiply(world, c.node.transform));
  };
  walk(root, rootWorld);
  return out;
}

/** Zähler je Art (für Filter und Überschrift) */
export function countDevAssets(list: Pick<DevAsset, "kind">[]): Record<DevAssetKind, number> {
  const c: Record<DevAssetKind, number> = { export: 0, icon: 0, image: 0 };
  for (const a of list) c[a.kind]++;
  return c;
}

/** Asset einer Seite, schmal (Liste im Dev Mode für nicht geladene Seiten; Strang Q) */
export interface DevAssetMark { kind: DevAssetKind; key: string; address: string; name: string; type: Node["type"]; settings: ExportSetting[]; w: number; h: number }

/**
 * Assets einer Seite in Ebenenreihenfolge (oberste unsichtbare Ebenen ausgenommen) – dieselbe Sammlung wie die Liste
 * im Dev Mode. `seen` teilt die Doppel-Erkennung (Icons je Komponente, Bilder je Bild) über die Seiten der Datei.
 */
export function pageDevAssets(doc: MoqliDocument, children: Map<NodeId, Node[]>, pageId: NodeId, seen = new Set<string>()): DevAssetMark[] {
  const out: DevAssetMark[] = [];
  for (const top of children.get(pageId) ?? []) {
    if (top.visible === false) continue;
    const tree = resolveTree(doc, top.id, { children });
    if (!tree) continue;
    for (const a of collectDevAssets(tree, top.transform, seen)) {
      const n = a.resolved.node;
      out.push({ kind: a.kind, key: a.key, address: a.resolved.address, name: n.name, type: n.type, settings: a.settings, w: n.size.x, h: n.size.y });
    }
  }
  return out;
}
