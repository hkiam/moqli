/**
 * Frame-Vorlagen für das Frame-Werkzeug (wie Figma: F zeigt rechts eine Liste, ein Klick legt den Frame an).
 * Geräte kommen aus DEVICE_PROFILES (der Frame bekommt dann `device` gesetzt), dazu reine Formate ohne Gerät:
 * Uhr, Präsentation, Papier und Social Media. Hier liegt nur die Logik (Liste, Suche, Hoch/Quer, Platzfindung, Name).
 */
import { canRotate, DEVICE_PROFILES, deviceSize, type DeviceSetting, type Matrix, type Node, type NodeId } from "@moqli/model";

export type PresetGroup = "phone" | "tablet" | "desktop" | "watch" | "presentation" | "paper" | "social";
export type Orientation = "portrait" | "landscape";

export const PRESET_GROUPS: PresetGroup[] = ["phone", "tablet", "desktop", "watch", "presentation", "paper", "social"];
export const PRESET_GROUP_LABEL: Record<PresetGroup, string> = {
  phone: "Smartphone", tablet: "Tablet", desktop: "Desktop", watch: "Uhr", presentation: "Präsentation", paper: "Papier", social: "Social Media",
};

export interface FramePreset {
  id: string;
  name: string;
  group: PresetGroup;
  /** Grundmaß (Geräte: Hochformat, Desktop: Querformat; Papier: Hochformat) */
  w: number;
  h: number;
  /** Geräteprofil aus DEVICE_PROFILES */
  device?: string;
  /** folgt dem Umschalter Hoch/Quer */
  rotatable: boolean;
}

const plain = (group: PresetGroup, rotatable: boolean, list: [string, string, number, number][]): FramePreset[] =>
  list.map(([id, name, w, h]) => ({ id, name, group, w, h, rotatable }));

/** Maße in Punkten (Apple Watch: Punkte bei @2x), Papier in pt (1/72 Zoll) wie in Figma, Social Media in px */
const EXTRA: FramePreset[] = [
  ...plain("watch", false, [
    ["watch-s10-42", "Apple Watch Series 10/11 42 mm", 187, 223],
    ["watch-s10-46", "Apple Watch Series 10/11 46 mm", 208, 248],
    ["watch-ultra-3", "Apple Watch Ultra 3", 211, 257],
    ["watch-ultra-2", "Apple Watch Ultra 2", 205, 251],
    ["watch-se-40", "Apple Watch SE 40 mm", 162, 197],
    ["watch-se-44", "Apple Watch SE 44 mm", 184, 224],
  ]),
  ...plain("presentation", false, [
    ["slide-16-9", "Präsentation 16:9", 1920, 1080],
    ["slide-4-3", "Präsentation 4:3", 1024, 768],
  ]),
  ...plain("paper", true, [
    ["paper-a4", "A4", 595, 842],
    ["paper-a5", "A5", 420, 595],
    ["paper-a3", "A3", 842, 1191],
    ["paper-letter", "Letter", 612, 792],
    ["paper-legal", "Legal", 612, 1008],
  ]),
  ...plain("social", false, [
    ["ig-post", "Instagram-Beitrag", 1080, 1080],
    ["ig-portrait", "Instagram-Beitrag hoch", 1080, 1350],
    ["ig-story", "Instagram Story", 1080, 1920],
    ["fb-post", "Facebook-Beitrag", 1200, 630],
    ["fb-cover", "Facebook-Titelbild", 820, 312],
    ["x-post", "X-Beitrag", 1600, 900],
    ["x-header", "X-Titelbild", 1500, 500],
    ["li-post", "LinkedIn-Beitrag", 1200, 627],
    ["li-cover", "LinkedIn-Titelbild", 1584, 396],
    ["yt-thumb", "YouTube-Vorschaubild", 1280, 720],
    ["dribbble", "Dribbble-Shot", 400, 300],
  ]),
];

/** Alle Vorlagen: Geräte aus DEVICE_PROFILES, dann die reinen Formate */
export const FRAME_PRESET_LIST: FramePreset[] = [
  ...DEVICE_PROFILES.map((p): FramePreset => ({ id: p.id, name: p.name, group: p.group, w: p.width, h: p.height, device: p.id, rotatable: canRotate(p) })),
  ...EXTRA,
];

/** Größe einer Vorlage in der gewählten Ausrichtung (nicht drehbare behalten ihr Grundmaß) */
export function presetSize(p: FramePreset, o: Orientation): { x: number; y: number } {
  if (!p.rotatable) return { x: p.w, y: p.h };
  const a = Math.min(p.w, p.h), b = Math.max(p.w, p.h);
  return o === "landscape" ? { x: b, y: a } : { x: a, y: b };
}

/** Geräteeinstellung für den neuen Frame (nur Gerätevorlagen) */
export function presetDevice(p: FramePreset, o: Orientation): DeviceSetting | undefined {
  if (!p.device) return undefined;
  return p.rotatable && o === "landscape" ? { profile: p.device, landscape: true } : { profile: p.device };
}

/** Größe und Gerät zusammen; bei Geräten wie die vorhandene Gerätewahl über `deviceSize` */
export function presetFrame(p: FramePreset, o: Orientation): { size: { x: number; y: number }; device?: DeviceSetting } {
  const device = presetDevice(p, o);
  const size = (device && deviceSize(device)) ?? presetSize(p, o);
  return device ? { size, device } : { size };
}

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[×*]/g, "x");

/**
 * Vorlagen nach Gruppen (feste Reihenfolge, leere Gruppen fallen weg). Die Suche verlangt alle Wörter in Name,
 * Gruppe oder Maß („iphone pro“, „tablet“, „1080x1920“, „1080 × 1920“).
 */
export function groupPresets(query: string, o: Orientation, list: FramePreset[] = FRAME_PRESET_LIST): { group: PresetGroup; label: string; items: FramePreset[] }[] {
  const words = norm(query.replace(/(\d)\s*[×x*]\s*(\d)/gi, "$1x$2")).split(/\s+/).filter(Boolean);
  const hay = (p: FramePreset) => { const s = presetSize(p, o); return norm(`${p.name} ${PRESET_GROUP_LABEL[p.group]} ${p.group} ${s.x}x${s.y}`); };
  const hits = words.length ? list.filter((p) => { const h = hay(p); return words.every((w) => h.includes(w)); }) : list;
  return PRESET_GROUPS.map((g) => ({ group: g, label: PRESET_GROUP_LABEL[g], items: hits.filter((p) => p.group === g) })).filter((g) => g.items.length);
}

/** Umrandung eines Knotens auf der Seite (mit Drehung) */
function box(n: Pick<Node, "transform" | "size">) {
  const m: Matrix = n.transform, xs = [0, m[0] * n.size.x, m[2] * n.size.y, m[0] * n.size.x + m[2] * n.size.y], ys = [0, m[1] * n.size.x, m[3] * n.size.y, m[1] * n.size.x + m[3] * n.size.y];
  return { x: m[4] + Math.min(...xs), y: m[5] + Math.min(...ys), r: m[4] + Math.max(...xs), b: m[5] + Math.max(...ys) };
}

/** Abstand neuer Vorlagen-Frames zum vorhandenen Inhalt */
export const PRESET_GAP = 100;

/**
 * Freie Stelle für einen neuen Frame (wie Figma): rechts neben dem am weitesten rechts reichenden sichtbaren
 * obersten Element, oben bündig mit diesem, mit `gap` Abstand. Rechts davon liegt nichts, der Frame überdeckt also
 * nie vorhandenen Inhalt. Leere Seite: Ursprung.
 */
export function presetPlacement(children: Map<NodeId, Node[]>, pageId: NodeId, gap = PRESET_GAP): { x: number; y: number } {
  const top = (children.get(pageId) ?? []).filter((n) => n.visible).map(box);
  if (!top.length) return { x: 0, y: 0 };
  const right = top.reduce((a, b) => (b.r > a.r || (b.r === a.r && b.y < a.y) ? b : a));
  return { x: Math.round(right.r + gap), y: Math.round(right.y) };
}

/** Name des neuen Frames: Vorlagenname, bei Wiederholung mit Zähler („iPhone 17 2“) */
export function presetName(p: FramePreset, existing: Iterable<string>): string {
  const names = new Set(existing);
  if (!names.has(p.name)) return p.name;
  for (let i = 2; ; i++) if (!names.has(`${p.name} ${i}`)) return `${p.name} ${i}`;
}
