/**
 * „Designs extrahieren“ im Editor (Welle 10.4): Code-Ebene messen, Befehle bauen, einplanen (Schriften, Textsatz,
 * Auto Layout) und als einen Rückgängig-Schritt rechts neben die Code-Ebene schreiben.
 */
import { codeLayerOf } from "@moqli/io-code";
import { pageOf } from "@moqli/model";
import { planLocal, writePlan } from "./ai.ts";
import { snapshotCodeLayer } from "./CodeLayer.tsx";
import { domToOps } from "./codeextract.ts";
import type { FontService } from "./fonts.ts";
import type { LiveSession } from "./livesync.ts";

/** Abstand der extrahierten Ebenen rechts neben der Code-Ebene */
export const EXTRACT_GAP = 80;

export async function extractCodeDesign(a: {
  session: LiveSession; fonts: FontService; address: string;
  /** Lage der Code-Ebene auf der Seite (Szene der Zeichenfläche) */
  bounds: { x: number; y: number; w: number; h: number };
}): Promise<{ rootId: string; count: number; truncated: boolean }> {
  const doc = a.session.mirror.doc;
  const id = a.address.split(";").pop()!;
  const node = doc.nodes[id];
  const outer = doc.nodes[a.address.split(";")[0]!];
  if (!node || !outer) throw new Error("Ebene nicht gefunden.");
  const cl = codeLayerOf(doc, node);
  if (!cl) throw new Error("Die Ebene ist keine Code-Ebene.");
  const pageId = pageOf(doc, outer.id);
  if (!pageId) throw new Error("Seite der Ebene nicht gefunden.");
  const tree = await snapshotCodeLayer(a.address, cl.code, node.size.x, node.size.y);
  const { ops, count, truncated } = domToOps(tree, { parent: pageId, x: a.bounds.x + a.bounds.w + EXTRACT_GAP, y: a.bounds.y, name: `${node.name} (Design)` });
  const plan = await planLocal(a.fonts, a.session.mirror.doc, ops);
  writePlan(a.session, plan);
  return { rootId: plan.refs["extract"]!, count, truncated };
}
