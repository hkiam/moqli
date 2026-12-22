/**
 * Native Exporte (Expo/React Native, SwiftUI, Jetpack Compose) als ZIP oder JSON: der Generator liefert Textdateien,
 * Bilder und zu rendernde Ebenen; hier werden Formen (auch innerhalb von Instanzen) in den verlangten Maßstäben
 * gerendert, Bilder beigelegt und das App-Icon in allen Größen erzeugt.
 */
import { buildChildIndex, findByAddress, type MoqliDocument, type Node, type ResolvedNode } from "@moqli/model";
import { createContext, renderToPng } from "@moqli/render";
import { loadCanvasKit } from "@moqli/render/node";
import { findAppIcon, type NativeProject } from "@moqli/io-code";
import type { LoadedDocument } from "./documents.ts";

const RASTER_PAGE = "__moqli_raster";

/**
 * Dokument mit einer Hilfsseite, auf der jede gewünschte Ebene als eigenständige Kopie liegt – so lassen sich auch
 * Ebenen in Instanzen (Adresse „instanz;pfad“) samt Overrides rendern. Liefert Adresse → Knoten-ID der Kopie.
 */
export function rasterDocument(doc: MoqliDocument, addresses: string[], children?: Map<string, Node[]>): { doc: MoqliDocument; ids: Map<string, string> } {
  const nodes: Record<string, Node> = { ...doc.nodes };
  const page: Node = {
    id: RASTER_PAGE, type: "page", name: RASTER_PAGE, parentId: doc.rootId, position: "~", visible: true, locked: false, opacity: 1, blendMode: "normal",
    transform: [1, 0, 0, 1, 0, 0], size: { x: 0, y: 0 }, fills: [], effects: [], clipsContent: false, isMask: false, internal: true,
  };
  nodes[page.id] = page;
  const ids = new Map<string, string>();
  let seq = 0;
  let x = 0;
  for (const address of addresses) {
    const r = findByAddress(doc, address, children);
    if (!r) continue;
    const copy = (t: ResolvedNode, parentId: string, root: boolean): string => {
      const id = `rz${++seq}`;
      const { component: _c, componentProps: _p, ...rest } = t.node;
      nodes[id] = {
        ...rest, id, parentId, position: String(seq).padStart(6, "0"),
        type: t.node.type === "instance" || t.node.type === "component" || t.node.type === "component-set" ? "frame" : t.node.type,
        ...(root ? { transform: [1, 0, 0, 1, x, 0] as Node["transform"], visible: true, opacity: 1, layoutChild: undefined } : {}),
      } as Node;
      for (const c of t.children) copy(c, id, false);
      return id;
    };
    ids.set(address, copy(r, page.id, true));
    x += r.node.size.x + 10;
  }
  return { doc: { ...doc, nodes }, ids };
}

/** Dateien des Projekts als Pfad → Bytes (Text, Bilder, gerenderte Formen, Icon) */
export async function nativeProjectFiles(loaded: Pick<LoadedDocument, "document" | "images" | "children">, project: NativeProject, bytesOf: (hash: string) => Promise<Uint8Array | undefined>): Promise<Record<string, Uint8Array>> {
  const enc = new TextEncoder();
  const out: Record<string, Uint8Array> = {};
  for (const [p, text] of Object.entries(project.files)) out[p] = enc.encode(text);
  for (const img of project.images) { const b = await bytesOf(img.hash); if (b) out[img.path] = b; }
  const iconNode = project.icon.length ? findAppIcon(loaded.document) : undefined;
  const wanted = [...project.renders.map((r) => r.nodeId), ...(iconNode ? [iconNode.id] : [])];
  if (!wanted.length) return out;
  const { doc, ids } = rasterDocument(loaded.document, wanted, loaded.children);
  const rctx = createContext(await loadCanvasKit(), doc, loaded.images);
  rctx.children = buildChildIndex(doc);
  const render = (id: string, scale: number) => {
    const n = doc.nodes[id]!;
    return renderToPng(rctx, { pageId: RASTER_PAGE, nodeId: id, region: { x: 0, y: 0, width: n.size.x, height: n.size.y }, scale, background: null });
  };
  for (const r of project.renders) {
    const id = ids.get(r.nodeId);
    if (!id) continue;
    for (const o of r.outputs) { try { out[o.path] = render(id, o.scale); } catch { /* Form fehlt dann */ } }
  }
  if (iconNode) {
    const id = ids.get(iconNode.id)!;
    const side = Math.max(iconNode.size.x, iconNode.size.y, 1);
    for (const i of project.icon) { try { out[i.path] = render(id, i.size / side); } catch { /* ohne Icon */ } }
  }
  return out;
}
