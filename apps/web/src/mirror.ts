/**
 * Telefon-Spiegelung: Das Telefon öffnet die Datei mit `?mirror=1` und zeigt als Prototyp den Bildschirm, an dem
 * dieselbe Person gerade im Editor arbeitet (Auswahl, sonst Mitte der Ansicht). Änderungen kommen live an.
 */
import type { MoqliDocument, NodeId } from "@moqli/model";
import type { Presence, RemoteView } from "./live.ts";
import { topFrameOf } from "./prototype.ts";

export interface Rect { x: number; y: number; w: number; h: number }

/** Verbindung, der das Telefon folgt: die zuletzt aktive derselben Person, die selbst nicht spiegelt */
export function mirrorTarget(presence: Presence[], me: { clientId: string; userId: string | undefined }): Presence | undefined {
  if (!me.userId) return undefined;
  let best: Presence | undefined;
  for (const p of presence) {
    if (p.clientId === me.clientId || p.mirror || p.user?.id !== me.userId) continue;
    if (!best || (p.at ?? 0) > (best.at ?? 0)) best = p;
  }
  return best;
}

/**
 * Bildschirm für die Spiegelung: der oberste Frame der Auswahl, sonst der Bildschirm unter der Mitte der Ansicht
 * (bei mehreren der zuoberst gezeichnete), sonst keiner (dann bleibt der bisherige stehen).
 */
export function mirrorScreen(doc: MoqliDocument, screens: { id: NodeId; bounds: Rect }[], selection: string | undefined, view: Pick<RemoteView, "x" | "y" | "w" | "h"> | undefined): NodeId | undefined {
  const ids = new Set(screens.map((s) => s.id));
  const first = selection?.split(",")[0]?.split(";")[0];
  if (first) {
    const top = ids.has(first) ? first : topFrameOf(doc, first);
    if (top && ids.has(top)) return top;
  }
  if (view) {
    const cx = view.x + view.w / 2, cy = view.y + view.h / 2;
    for (let i = screens.length - 1; i >= 0; i--) {
      const b = screens[i]!.bounds;
      if (cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h) return screens[i]!.id;
    }
  }
  return undefined;
}

/** Link für das Telefon: dieselbe Datei im Spiegelmodus */
export function mirrorLink(fileId: string): string {
  const u = new URL(location.href);
  u.pathname = `/file/${fileId}`;
  u.search = "";
  u.hash = "";
  u.searchParams.set("mirror", "1");
  return u.toString();
}
