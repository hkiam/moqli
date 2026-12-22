/**
 * Minimap und Lesezeichen: Rechenteil ohne DOM (Lage der Seite in der Minimap, sichtbarer Ausschnitt) und die
 * Lesezeichen je Datei im Browserspeicher.
 */
export interface Rect { x: number; y: number; w: number; h: number }

/** Abbildung Seite → Minimap: Punkt p ↦ (p − origin) · scale + offset */
export interface MinimapLayout { scale: number; ox: number; oy: number; originX: number; originY: number; width: number; height: number }

/**
 * Größe und Abbildung der Minimap für den Inhalt der Seite (`content`) und den sichtbaren Ausschnitt (`visible`):
 * beide passen hinein, mit Rand, höchstens `maxW` × `maxH` Pixel. Das Seitenverhältnis folgt dem Inhalt.
 */
export function minimapLayout(content: Rect | undefined, visible: Rect, maxW = 200, maxH = 140, pad = 6): MinimapLayout {
  const b = content && content.w > 0 && content.h > 0 ? union(content, visible) : visible;
  // etwas Luft um den Inhalt
  const m = Math.max(b.w, b.h) * 0.04;
  const r = { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m };
  const scale = Math.min((maxW - 2 * pad) / r.w, (maxH - 2 * pad) / r.h);
  const width = Math.max(48, Math.round(r.w * scale + 2 * pad)), height = Math.max(36, Math.round(r.h * scale + 2 * pad));
  return { scale, originX: r.x, originY: r.y, ox: (width - r.w * scale) / 2, oy: (height - r.h * scale) / 2, width, height };
}

export const toMinimap = (l: MinimapLayout, r: Rect): Rect => ({ x: (r.x - l.originX) * l.scale + l.ox, y: (r.y - l.originY) * l.scale + l.oy, w: r.w * l.scale, h: r.h * l.scale });
export const fromMinimap = (l: MinimapLayout, mx: number, my: number) => ({ x: (mx - l.ox) / l.scale + l.originX, y: (my - l.oy) / l.scale + l.originY });

function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

// ---------- Lesezeichen ----------

/** Gemerkter Ausschnitt einer Seite (Seitenkoordinaten) */
export interface Bookmark { id: string; name: string; pageId: string; rect: Rect }

const KEY = (fileId: string) => `moqli.bookmarks.${fileId}`;
const LIMIT = 50;

export function loadBookmarks(fileId: string, storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): Bookmark[] {
  try {
    const v = JSON.parse(storage?.getItem(KEY(fileId)) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((b): b is Bookmark => !!b && typeof b === "object" && typeof (b as Bookmark).name === "string" && typeof (b as Bookmark).pageId === "string" && !!(b as Bookmark).rect) : [];
  } catch { return []; }
}

export function saveBookmarks(fileId: string, list: Bookmark[], storage: Pick<Storage, "setItem" | "removeItem"> | undefined = globalThis.localStorage) {
  try {
    if (list.length) storage?.setItem(KEY(fileId), JSON.stringify(list.slice(-LIMIT)));
    else storage?.removeItem(KEY(fileId));
  } catch { /* ohne Speicher */ }
}

/** Lesezeichen hinzufügen; gleicher Name auf derselben Seite ersetzt das alte */
export function addBookmark(list: Bookmark[], b: Omit<Bookmark, "id">, id = crypto.randomUUID()): Bookmark[] {
  const rest = list.filter((x) => !(x.pageId === b.pageId && x.name === b.name));
  return [...rest, { ...b, id, rect: roundRect(b.rect) }].slice(-LIMIT);
}

/** Vorschlag für den Namen: „Ausschnitt n“ mit der nächsten freien Nummer */
export function nextBookmarkName(list: Bookmark[]): string {
  let n = list.length + 1;
  while (list.some((b) => b.name === `Ausschnitt ${n}`)) n++;
  return `Ausschnitt ${n}`;
}

const roundRect = (r: Rect): Rect => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) });
