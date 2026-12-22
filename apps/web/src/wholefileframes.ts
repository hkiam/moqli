/**
 * Bildschirme aller Seiten bei seitenweise geöffneten großen Dateien (docs/19, Strang Q): Ziele im Prototyp-Editor
 * (Navigieren, Overlays) und Start-/Ziel-Bildschirme von Usability-Tests. Der Browser kennt dann nur die geladenen
 * Seiten; die obersten Frames der übrigen nennt der Server (`GET …/index/frames`) – in der Ansicht und für
 * Usability-Tests aus der gespeicherten Version, beim seitenweisen Bearbeiten aus dem Live-Stand (`?live=1`).
 * Ein Ziel auf einer nicht geladenen Seite ist nur eine Knoten-ID in der Interaktion; der Prototyp-Player lädt
 * Zielseiten beim Abspielen nach (Strang D).
 */
import { createContext, useContext, useEffect, useState } from "react";
import { NAV_SCREEN_TYPES, type FrameEntry, type MoqliDocument, type Node } from "@moqli/model";
import { api, type FrameIndex } from "./api.ts";
import { useIndexed } from "./fileindex.ts";

/** Seitenweise geöffnete Datei: woher die Liste kommt und welche Seiten geladen sind */
export interface WholeFileFramesSource { fileId: string; version: number | undefined; live: boolean; loaded: string[] }
export const WholeFileFrames = createContext<WholeFileFramesSource | undefined>(undefined);

/** Bildschirme einer Seite für Auswahllisten; `loaded` = aus dem aktuellen Dokument */
export interface FrameGroup { pageId: string; page: string; loaded: boolean; frames: FrameEntry[] }

/** Live-Liste kurz merken (mehrere Auswahllisten bzw. Neuzeichnen fragen nicht jedes Mal) */
const liveCache = new Map<string, { at: number; p: Promise<FrameIndex> }>();
const LIVE_MS = 5000;
function liveFrames(fileId: string): Promise<FrameIndex> {
  const hit = liveCache.get(fileId);
  if (hit && Date.now() - hit.at < LIVE_MS) return hit.p;
  const p = api.fileIndex.frames(fileId, true);
  liveCache.set(fileId, { at: Date.now(), p });
  p.catch(() => { if (liveCache.get(fileId)?.p === p) liveCache.delete(fileId); });
  return p;
}

/**
 * Liste vom Server, solange eine Datei seitenweise geöffnet ist: `active` = Kontext gesetzt; `index` undefined = lädt,
 * null = nicht verfügbar (älterer Server). `stored` erzwingt die gespeicherte Version (Usability-Tests).
 */
export function useWholeFileFrames(opts: { stored?: boolean; enabled?: boolean } = {}): { active: boolean; index: FrameIndex | null | undefined; loaded: Set<string> } {
  const src = useContext(WholeFileFrames);
  const enabled = !!src && opts.enabled !== false;
  const live = enabled && src!.live && !opts.stored;
  const stored = useIndexed(enabled && !live, src?.fileId ?? "", src?.version, "frames", () => api.fileIndex.frames(src!.fileId));
  const [fresh, setFresh] = useState<{ fileId: string; value: FrameIndex | null }>();
  useEffect(() => {
    if (!live) return;
    let off = false;
    liveFrames(src!.fileId).then((value) => { if (!off) setFresh({ fileId: src!.fileId, value }); }, () => { if (!off) setFresh({ fileId: src!.fileId, value: null }); });
    return () => { off = true; };
  }, [live, src?.fileId]); // eslint-disable-line react-hooks/exhaustive-deps
  const index = !enabled ? undefined : live ? (fresh?.fileId === src!.fileId ? fresh.value : undefined) : stored;
  return { active: enabled, index, loaded: new Set(src?.loaded ?? []) };
}

/** Bildschirme der Seiten im Dokument (oberste Frames); `screensOnly`: ohne interne Seiten und Hilfsseiten („__…“) */
function localGroups(doc: MoqliDocument, screensOnly: boolean): FrameGroup[] {
  const pages = Object.values(doc.nodes).filter((n) => n.type === "page" && !(screensOnly && (n.internal || n.name.startsWith("__")))).sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
  const byParent = new Map<string, Node[]>();
  for (const n of Object.values(doc.nodes)) if (n.parentId && NAV_SCREEN_TYPES.includes(n.type)) byParent.set(n.parentId, [...(byParent.get(n.parentId) ?? []), n]);
  return pages.map((p) => ({
    pageId: p.id, page: p.name, loaded: true,
    frames: (byParent.get(p.id) ?? []).sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0))
      .map((n) => ({ id: n.id, name: n.name, type: n.type, x: n.transform[4], y: n.transform[5], w: n.size.x, h: n.size.y, ...(n.prototype?.overlay ? { overlay: n.prototype.overlay } : {}) })),
  }));
}

/**
 * Auswahlgruppen je Seite: geladene Seiten aus dem Dokument, die übrigen aus der Liste des Servers (in dessen
 * Seitenreihenfolge). Ohne Liste nur das Dokument (kleine Dateien bzw. älterer Server).
 */
export function frameGroups(doc: MoqliDocument, whole?: { index: FrameIndex | null | undefined; loaded: Set<string> }, screensOnly = false): FrameGroup[] {
  const local = localGroups(doc, screensOnly);
  if (!whole?.index) return local.filter((g) => g.frames.length);
  const byId = new Map(local.map((g) => [g.pageId, g]));
  const out: FrameGroup[] = [];
  for (const p of whole.index.pages) {
    const mine = byId.get(p.id);
    if (mine && whole.loaded.has(p.id)) { out.push(mine); byId.delete(p.id); continue; }
    byId.delete(p.id);
    out.push({ pageId: p.id, page: p.name, loaded: false, frames: p.frames });
  }
  // Seiten, die die Liste nicht nennt: gerade angelegte (geladen) bzw. interne Seiten im Dokument
  for (const g of byId.values()) out.push(g);
  return out.filter((g) => g.frames.length);
}

/** Bildschirm nach ID (Dokument oder Liste) */
export function findFrame(groups: FrameGroup[], id: string | undefined): (FrameEntry & { page: string; loaded: boolean }) | undefined {
  if (!id) return undefined;
  for (const g of groups) { const f = g.frames.find((x) => x.id === id); if (f) return { ...f, page: g.page, loaded: g.loaded }; }
  return undefined;
}
