/**
 * Export über nicht geladene Seiten großer Dateien (docs/19, Strang M). Seitenweise geöffnet kennt der Browser nur
 * die geladenen Seiten; welche Ebenen auf den übrigen Seiten Export-Einstellungen haben, nennt der Server
 * (`GET …/index/exports`, gespeicherter Stand). Beim Export lädt der Browser die gewählten Seiten **nacheinander**
 * als Seitenpaket samt Bildern, rendert deren Dateien mit derselben Exportlogik (`runExport`) und gibt Paket, Pfade
 * und Bilder danach wieder frei – es liegt also höchstens eine zusätzliche Seite im Speicher, die Ansicht und ihr
 * Seiten-Cache bleiben unberührt.
 */
import { applyModes, buildChildIndex, isMotionMime, type ExportSetting, type Matrix, type MoqliDocument, type Node, type NodeId, type PartialDocument, type ResolvedNode } from "@moqli/model";
import type { RenderContext } from "@moqli/render";
import type { ExportFile } from "./exportcore.ts";
import { fileAssets, safeName } from "./exporting.ts";
import { abortError, runExport, type ExportJob, type ExportProgress } from "./exportjob.ts";

/** Seite samt Hülle laden (Seitenpaket) und fehlende Bilder holen */
export interface PageSource {
  pkg(pageId: NodeId): Promise<PartialDocument>;
  image(hash: string): Promise<Uint8Array | undefined>;
}

/** Gewählte Ebenen einer nicht geladenen Seite (Adressen aus der Export-Liste des Servers) */
export interface UnloadedPick { pageId: NodeId; pageName: string; addresses: string[]; files: number }

/** Bilder eines Pakets: vorhandene aus der Bildertabelle der Ansicht mitbenutzen, fehlende laden (6 parallel) */
export async function packageImages(doc: MoqliDocument, have: Map<string, Uint8Array>, load: (h: string) => Promise<Uint8Array | undefined>, signal?: AbortSignal): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  const missing: string[] = [];
  for (const [h, a] of Object.entries(doc.assets)) {
    if (isMotionMime(a?.mime)) continue;
    const b = have.get(h);
    if (b) out.set(h, b); else missing.push(h);
  }
  let next = 0;
  const worker = async () => {
    while (next < missing.length) {
      if (signal?.aborted) return;
      const h = missing[next++]!;
      const b = await load(h).catch(() => undefined);
      if (b) out.set(h, b);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return out;
}

/**
 * Eine nicht geladene Seite für die Dauer von `fn` bereitstellen: Seitenpaket samt Bildern laden, eigenen
 * Render-Kontext bauen (Modes wie in der Ansicht, Sprachansicht gilt hier nicht) und danach Pfade und Bilder freigeben.
 */
export async function withUnloadedPage<T>(ctx: RenderContext, src: PageSource, pageId: NodeId, signal: AbortSignal | undefined,
  fn: (pageCtx: RenderContext, doc: MoqliDocument, children: Map<NodeId, Node[]>) => Promise<T>): Promise<T> {
  const pkg = await src.pkg(pageId);
  if (signal?.aborted) throw abortError();
  const images = await packageImages(pkg, ctx.images, src.image, signal);
  if (signal?.aborted) throw abortError();
  const doc = ctx.modes ? applyModes(pkg, ctx.modes) : pkg;
  const children = buildChildIndex(doc);
  const pageCtx: RenderContext = { ck: ctx.ck, doc, images, children, pathCache: new Map(), imageCache: new Map(), stats: { nodes: 0, unsupported: {} }, ...(ctx.modes ? { modes: ctx.modes } : {}) };
  try { return await fn(pageCtx, doc, children); } finally {
    for (const p of pageCtx.pathCache.values()) p?.delete();
    for (const img of pageCtx.imageCache.values()) img?.delete();
  }
}

/**
 * Ebenen nicht geladener Seiten exportieren: Seite für Seite laden, rendern, freigeben. `offset`/`total` zählen die
 * Dateien des ganzen Exports (Fortschritt über geladene und nicht geladene Seiten hinweg). `folders`: je Seite ein
 * Ordner im ZIP.
 */
/** Ebenen einer geladenen Seite, die zu den gewählten Adressen passen (Standard: markierte Ebenen wie „Datei exportieren“) */
export type PageAssetsOf = (doc: MoqliDocument, children: Map<NodeId, Node[]>, pick: UnloadedPick) => { resolved: ResolvedNode; world: Matrix; settings: ExportSetting[]; folder?: string }[];
const markedOf: PageAssetsOf = (doc, children, pick) => fileAssets(doc, children, [{ id: pick.pageId, name: pick.pageName }]);

export async function exportUnloadedPages(ctx: RenderContext, picks: UnloadedPick[], src: PageSource, opts: {
  folders: boolean; offset: number; total: number; onProgress?(p: ExportProgress): void; signal?: AbortSignal;
  /** andere Sammlung (z. B. Assets im Dev Mode mit Icons und Bildern, Unterordner je Art) */
  assetsOf?: PageAssetsOf;
}): Promise<{ files: ExportFile[]; notes: string[]; missing: number }> {
  const files: ExportFile[] = [];
  const notes: string[] = [];
  let done = opts.offset, missing = 0;
  for (const pick of picks) {
    if (opts.signal?.aborted) throw abortError();
    opts.onProgress?.({ done, total: opts.total, current: `Seite „${pick.pageName}“ wird geladen …` });
    await withUnloadedPage(ctx, src, pick.pageId, opts.signal, async (pageCtx, doc, children) => {
      const want = new Set(pick.addresses);
      const assets = (opts.assetsOf ?? markedOf)(doc, children, pick).filter((a) => want.has(a.resolved.address));
      // Ebene inzwischen entfernt bzw. verschoben (Liste kommt aus der gespeicherten Version)
      missing += want.size - new Set(assets.map((a) => a.resolved.address)).size;
      const jobs: ExportJob[] = assets.flatMap((a) => a.settings.map((setting) => ({ pageId: pick.pageId, resolved: a.resolved, world: a.world, setting, folder: `${opts.folders ? `${safeName(pick.pageName)}/` : ""}${a.folder ?? ""}` })));
      const base = done;
      const r = await runExport(pageCtx, doc, jobs, { ...(opts.signal ? { signal: opts.signal } : {}), onProgress: (p) => opts.onProgress?.({ done: base + p.done, total: opts.total, ...(p.current ? { current: `${pick.pageName} · ${p.current}` } : {}) }) });
      files.push(...r.files);
      notes.push(...r.notes);
    });
    // nicht gefundene Ebenen zählen trotzdem als erledigt (der Fortschritt erreicht das Ende)
    done += pick.files;
  }
  return { files, notes: [...new Set(notes)], missing };
}
