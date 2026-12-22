/**
 * Seitenweises Ansehen im Viewer (docs/19, 2.4–2.6): erstes Laden, Seitenwechsel, Nachladen fehlender Knoten und
 * Prototyp-Ziele, Bilder nach und nach. Die reine Logik liegt in pageloader.ts.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { CanvasKit } from "canvaskit-wasm";
import { hasPage, isMotionMime, isPartial, onMissingNode, pageOf, type MoqliDocument, type Node, type PartialDocument } from "@moqli/model";
import { buildChildIndex } from "@moqli/model";
import type { RenderContext } from "@moqli/render";
import { api, type FileMeta } from "./api.ts";
import { isPageDivider } from "./navigation.ts";
import { watchedBytes } from "./loadwatch.ts";
import { PageCache, ensureProtoTargets, loadErrorMessage, localPackages, missingBatcher, wantPartial, withFallback } from "./pageloader.ts";

interface LoadedLike { meta: FileMeta; doc: MoqliDocument; children: Map<string, Node[]>; ctx: RenderContext; ck: CanvasKit }

/**
 * Dokument zum Ansehen laden: kleine Dateien ganz (wie bisher), große bzw. mit `?partial=1` als Teil-Dokument aus Kopf
 * plus Startseite (Seite aus der Adresse, Seite einer verlinkten Ebene oder erste sichtbare Seite).
 */
export async function openDocument(fileId: string, meta: FileMeta, pref: boolean | undefined, pageParam?: string, nodeParam?: string): Promise<{ doc: MoqliDocument; cache?: PageCache }> {
  if (!wantPartial(meta, pref)) return { doc: await api.document(fileId) };
  const cache = new PageCache(withFallback((r) => api.package(fileId, r), localPackages(() => api.document(fileId))));
  const visible = meta.pages.filter((p) => !p.internal);
  const first = (visible.find((p) => !isPageDivider(p.name)) ?? visible[0])?.id;
  const asked = pageParam && visible.some((p) => p.id === pageParam) ? pageParam : undefined;
  if (asked || !nodeParam) return { doc: await cache.open({ page: asked ?? first }), cache };
  // verlinkte Ebene: Teilbaum samt Vorfahren holen, dann deren Seite
  let doc: MoqliDocument = await cache.open({ nodes: [nodeParam] });
  const np = pageOf(doc, nodeParam);
  const target = np && visible.some((p) => p.id === np) ? np : first;
  if (target) doc = await cache.ensurePage(target);
  return { doc, cache };
}

/** Kontext für ein neues (Teil-)Dokument; Pfad- und Bildcaches werden weiterbenutzt, Verdrängtes freigegeben */
export function contextFor(prev: RenderContext, doc: MoqliDocument): RenderContext {
  for (const [id, p] of prev.pathCache) if (doc.paths[id] === undefined) { p?.delete(); prev.pathCache.delete(id); }
  for (const [h, img] of prev.imageCache) if (!doc.assets[h]) { img?.delete(); prev.imageCache.delete(h); }
  for (const h of [...prev.images.keys()]) if (!doc.assets[h]) prev.images.delete(h);
  return { ...prev, doc, children: buildChildIndex(doc) };
}

/**
 * Bilder eines Dokuments im Hintergrund laden (Phase 1.1): die Seite erscheint sofort, Bilder sobald sie da sind.
 * `images` ist die gemeinsame Bildertabelle des Viewers, `onBatch` zeichnet neu (gedrosselt).
 */
export function useLazyImages(fileId: string, assets: MoqliDocument["assets"] | undefined, ctx: RenderContext | undefined, onBatch: () => void) {
  const fetched = useRef(new Set<string>());
  const batch = useRef(onBatch);
  batch.current = onBatch;
  useEffect(() => {
    if (!assets || !ctx) return;
    // Verdrängte Bilder dürfen wieder geladen werden
    for (const h of fetched.current) if (!ctx.images.has(h) && !assets[h]) fetched.current.delete(h);
    const missing = Object.keys(assets).filter((h) => !ctx.images.has(h) && !fetched.current.has(h) && !isMotionMime(assets[h]?.mime));
    if (!missing.length) return;
    for (const h of missing) fetched.current.add(h);
    // Neu zeichnen, wenn alle Bilder da sind, spätestens aber 4 s nach dem ersten neuen Bild: jede Runde zeichnet die
    // betroffenen Frames und die ganze Fläche neu – auf großen Seiten je ≈ 1 s (docs/19, 1.5)
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => { if (timer === undefined) return; clearTimeout(timer); timer = undefined; batch.current(); };
    const bump = () => { timer ??= setTimeout(flush, 4000); };
    let next = 0;
    const worker = async () => {
      while (next < missing.length) {
        const h = missing[next++]!;
        try {
          // Wartezeitmessung (Strang AH): auch Bilder zählen für den Hinweis „wartet auf eine freie Verbindung“
          const bytes = await watchedBytes(`/api/files/${fileId}/assets/${h}`);
          if (!bytes) { fetched.current.delete(h); continue; }
          ctx.images.set(h, bytes);
          ctx.imageCache.delete(h);
          bump();
        } catch { fetched.current.delete(h); }
      }
    };
    void Promise.all(Array.from({ length: 6 }, worker)).then(flush);
  }, [assets, ctx, fileId]);
}

/**
 * Seitenwechsel, fehlende Knoten und Prototyp-Ziele für ein Teil-Dokument. `active` = das Teil-Dokument wird gerade
 * angezeigt (nicht beim Bearbeiten oder in der Versionsansicht).
 */
export function usePagedDocument<L extends LoadedLike>(o: {
  cache: PageCache | undefined; loaded: L | undefined; setLoaded: (f: (l: L | undefined) => L | undefined) => void;
  pageId: string | undefined; active: boolean; playing: boolean; onError: (message: string) => void;
  /** ausgewählte Ebene: bei einer Instanz aus einem Variantenset das ganze Set nachladen (Varianten im Inspektor) */
  selected?: string | undefined;
}) {
  const { cache, loaded, setLoaded, pageId, active, playing, selected } = o;
  const [pageLoading, setPageLoading] = useState<string>();
  const [protoLoading, setProtoLoading] = useState(false);
  const onError = useRef(o.onError);
  onError.current = o.onError;
  const isActive = useRef(active);
  isActive.current = active;
  const adopt = useCallback((doc: PartialDocument) => {
    // beim Bearbeiten und in der Versionsansicht nicht umschalten (deren Bilder teilen sich die Tabelle); das Paket
    // bleibt im Cache und wird beim Zurückwechseln übernommen
    if (!isActive.current) return;
    setLoaded((l) => (l && l.doc !== doc && isPartial(l.doc) ? (() => { const ctx = contextFor(l.ctx, doc); return { ...l, doc, children: ctx.children, ctx }; })() : l));
  }, [setLoaded]);

  // Seitenwechsel: Paket der Seite nachladen (die Fläche zeigt so lange eine Ladeanzeige)
  const partialDoc = loaded && isPartial(loaded.doc) ? loaded.doc : undefined;
  useEffect(() => {
    if (!cache || !partialDoc || !pageId || !active) return;
    if (hasPage(partialDoc, pageId)) {
      // schon geladen: nur als zuletzt benutzt merken; Nachgeladenes aus der Zeit beim Bearbeiten übernehmen
      void cache.ensurePage(pageId).then((d) => { if (d !== partialDoc) adopt(d); });
      return;
    }
    let off = false;
    setPageLoading(pageId);
    cache.ensurePage(pageId).then((d) => { if (!off) adopt(d); }, (e) => { if (!off) onError.current(loadErrorMessage(e, true)); })
      .finally(() => { if (!off) setPageLoading(undefined); });
    return () => { off = true; };
  }, [cache, partialDoc, pageId, active, adopt]);

  // Fehlende Knoten beim Zeichnen (Komponente nicht in der Hülle, z. B. Variantenwechsel): nachladen statt leer zeichnen
  useEffect(() => {
    if (!cache) return;
    const load = missingBatcher((ids) => {
      cache.ensureNodes(ids).then((d) => { if (d) adopt(d); }, (e) => onError.current(loadErrorMessage(e, true)));
    });
    // nur für das angezeigte Teil-Dokument (die Versionsansicht lädt aus ihrer eigenen Version nach)
    return onMissingNode((_doc, id) => { if (isActive.current && !cache.absent.has(id)) load(id); });
  }, [cache, adopt]);

  // Variantenwahl im Inspektor: Pakete enthalten nur benutzte Varianten, das Set kommt bei Auswahl ganz nach
  const selectedSet = (() => {
    if (!partialDoc || !selected) return undefined;
    const n = partialDoc.nodes[selected.split(";")[0]!];
    const comp = n?.component ? partialDoc.nodes[n.component.componentId] : undefined;
    const set = comp?.parentId ? partialDoc.nodes[comp.parentId] : undefined;
    return set?.type === "component-set" ? set.id : undefined;
  })();
  useEffect(() => {
    if (!cache || !active || !selectedSet) return;
    cache.ensureNodes([selectedSet], { subtree: true }).then((d) => { if (d) adopt(d); }, (e) => onError.current(loadErrorMessage(e, true)));
  }, [cache, active, selectedSet, adopt]);

  // Prototyp: Ziele auf noch nicht geladenen Seiten vor dem Start nachladen (transitiv)
  useEffect(() => {
    if (!cache || !playing || !active) return;
    let off = false;
    setProtoLoading(true);
    ensureProtoTargets(cache).then((d) => { if (!off && d) adopt(d); }, (e) => { if (!off) onError.current(loadErrorMessage(e, true)); })
      .finally(() => { if (!off) setProtoLoading(false); });
    return () => { off = true; };
  }, [cache, playing, active, adopt]);

  /** Knoten samt Hülle nachladen und übernehmen (z. B. Bibliothekskopien vor dem Update-Review, Ziel einer Suche) */
  const ensureNodes = useCallback(async (ids: string[]) => {
    if (!cache || !ids.length) return;
    const d = await cache.ensureNodes(ids);
    if (d) adopt(d);
  }, [cache, adopt]);

  return { pageLoading, protoLoading, ensureNodes };
}

/** Schreibgeschützt gezeigte Version, bei großen Dateien seitenweise (`cache` aus den Seitenpaketen der Version) */
export interface VersionViewState<I> { info: I; doc: MoqliDocument; children: Map<string, Node[]>; cache?: PageCache }

/**
 * Seitenweise Versionsansicht (docs/19, 2.5): Version als Teil-Dokument aus `GET/POST …/versions/:n/package` öffnen,
 * Seitenwechsel und fehlende Knoten aus derselben Version nachladen, Bilder der Version dazu.
 */
export async function openVersionPaged(fileId: string, version: number, pageId: string | undefined, images: Map<string, Uint8Array>): Promise<{ doc: PartialDocument; cache: PageCache }> {
  const cache = new PageCache(withFallback((r) => api.versionPackage(fileId, version, r), localPackages(() => api.versionDocument(fileId, version))));
  const doc = await cache.open(pageId ? { page: pageId } : {});
  await versionImages(fileId, version, doc, images);
  return { doc, cache };
}

/** fehlende Bilder eines (Teil-)Dokuments aus der Version in die gemeinsame Bildertabelle laden */
async function versionImages(fileId: string, version: number, doc: MoqliDocument, images: Map<string, Uint8Array>) {
  const missing = Object.fromEntries(Object.entries(doc.assets).filter(([h, a]) => !images.has(h) && !isMotionMime(a?.mime)));
  if (Object.keys(missing).length) for (const [h, b] of await api.versionImages(fileId, version, missing)) images.set(h, b);
}

export function usePagedVersion<I extends { number: number }>(o: {
  fileId: string; view: VersionViewState<I> | undefined; setView: (f: (v: VersionViewState<I> | undefined) => VersionViewState<I> | undefined) => void;
  pageId: string | undefined; images: Map<string, Uint8Array>; onError: (message: string) => void;
}) {
  const { fileId, view, setView, pageId, images } = o;
  const onError = useRef(o.onError);
  onError.current = o.onError;
  const [pageLoading, setPageLoading] = useState<string>();
  const cache = view?.cache;
  const number = view?.info.number;
  const adopt = useCallback(async (doc: PartialDocument) => {
    if (number === undefined) return;
    await versionImages(fileId, number, doc, images);
    setView((v) => (v && v.cache === cache && v.doc !== doc ? { ...v, doc, children: buildChildIndex(doc) } : v));
  }, [fileId, number, images, cache, setView]);
  const partialDoc = view && cache && isPartial(view.doc) ? view.doc : undefined;
  useEffect(() => {
    if (!cache || !partialDoc || !pageId) return;
    if (hasPage(partialDoc, pageId)) { void cache.ensurePage(pageId); return; }
    let off = false;
    setPageLoading(pageId);
    cache.ensurePage(pageId).then((d) => (off ? undefined : adopt(d)), (e) => { if (!off) onError.current(loadErrorMessage(e, true)); })
      .finally(() => { if (!off) setPageLoading(undefined); });
    return () => { off = true; };
  }, [cache, partialDoc, pageId, adopt]);
  useEffect(() => {
    if (!cache) return;
    const load = missingBatcher((ids) => {
      cache.ensureNodes(ids).then((d) => (d ? adopt(d) : undefined), (e) => onError.current(loadErrorMessage(e, true)));
    });
    return onMissingNode((_doc, id) => { if (!cache.absent.has(id)) load(id); });
  }, [cache, adopt]);
  return { pageLoading };
}
