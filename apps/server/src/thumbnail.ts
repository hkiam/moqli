/**
 * Vorschaubild einer Datei aus dem Dokument rendern (docs/19, Phase 4): gerendert wird nur ein Seitenpaket – die
 * Cover-Ebene bzw. Seite samt Abhängigkeitshülle (pagePackage) – statt eines Render-Kontexts über das ganze Dokument
 * (Kinderindex, Pfad- und Bildcaches). Gleiches Bild wie zuvor.
 */
import { buildChildIndex, pagePackage } from "@moqli/model";
import { createContext, disposeContext, pageBounds, renderToPng } from "@moqli/render";
import { loadCanvasKit } from "@moqli/render/node";
import { httpError } from "./access.ts";
import type { LoadedDocument } from "./documents.ts";
import { renderNodePng } from "./queries.ts";
import type { FileCover } from "./storage.ts";
import { imagesOf } from "./fileindex.ts";
import { v2SourceFor } from "./pagepackage.ts";
import type { Services } from "./services.ts";

/** Gewählter Frame, sonst gewählte Seite, sonst erste Seite mit Inhalt */
export async function renderThumbnail(d: Pick<LoadedDocument, "meta" | "document" | "children" | "images">, cover: FileCover | undefined): Promise<Uint8Array> {
  if (cover?.nodeId && d.document.nodes[cover.nodeId]) {
    const pkg = pagePackage(d.document, d.children, [], [cover.nodeId]);
    return (await renderNodePng({ document: pkg, images: d.images, children: buildChildIndex(pkg) }, cover.nodeId, 1, 960)).png;
  }
  const pages = d.meta.pages.filter((p) => !p.internal);
  const page = pages.find((p) => p.id === cover?.pageId && p.nodeCount > 0) ?? pages.find((p) => p.nodeCount > 0);
  if (!page) throw httpError(404, "Keine Seite");
  const rctx = createContext(await loadCanvasKit(), pagePackage(d.document, d.children, [page.id]), d.images);
  try {
    const region = pageBounds(rctx, page.id);
    return renderToPng(rctx, { pageId: page.id, region, scale: Math.min(1, 480 / Math.max(region.width, region.height)) });
  } finally { disposeContext(rctx); }
}

/**
 * Vorschaubild aus der Ablage (Lastbefund 29.11.2026: das ganze Dokument zu laden blockierte den Server bei großen
 * Dateien bis zu 25 s): v2 liest nur die Cover-Ebene bzw. Seite samt Hülle, sonst wie bisher das ganze Dokument.
 */
export async function renderStoredThumbnail(s: Services, id: string): Promise<{ png: Uint8Array; version: number }> {
  const meta = await s.files.get(id);
  if (!meta) throw httpError(404, "Datei nicht gefunden");
  const cover = meta.cover ?? undefined;
  const pages = meta.pages.filter((p) => !p.internal);
  const page = pages.find((p) => p.id === cover?.pageId && p.nodeCount > 0) ?? pages.find((p) => p.nodeCount > 0);
  const req = cover?.nodeId ? { pages: [], nodes: [cover.nodeId] } : { pages: page ? [page.id] : [], nodes: [] };
  const src = await v2SourceFor(s.files, id, meta.version, req);
  if (src && (!cover?.nodeId || src.doc.nodes[cover.nodeId])) {
    const images = await imagesOf(s, id, src.doc);
    return { png: await renderThumbnail({ meta: { pages: meta.pages } as LoadedDocument["meta"], document: src.doc, children: src.children, images }, cover), version: meta.version };
  }
  const d = cover ? await s.docs.loadCurrent(id, s.live) : await s.docs.load(id);
  return { png: await renderThumbnail(d, cover), version: meta.version };
}

/** Laufende Renderings je Datei (gleichzeitige Abrufe teilen eines) und eine Warteschlange: immer nur eines zugleich */
const rendering = new Map<string, Promise<Uint8Array>>();
let queue: Promise<unknown> = Promise.resolve();

/** Rendern und mit der gerenderten Version ablegen; danach gilt das Bild für diese Version als aktuell */
export function refreshThumbnail(s: Services, id: string): Promise<Uint8Array> {
  let p = rendering.get(id);
  if (p) return p;
  p = queue.then(async () => {
    const { png, version } = await renderStoredThumbnail(s, id);
    await s.files.writeThumbnail(id, png, version);
    return png;
  });
  queue = p.catch(() => {});
  rendering.set(id, p);
  void p.finally(() => { if (rendering.get(id) === p) rendering.delete(id); }).catch(() => {});
  return p;
}
