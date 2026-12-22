/**
 * Bewegtbilder in Bildfüllungen: Videos (MP4, WebM) und Lottie-Animationen (JSON). Das Standbild liegt als normales
 * Bild in der Füllung; Video bzw. Animation sind eigene Assets.
 */
import type { MoqliDocument, Node, Paint, PaintMedia } from "./index.ts";

export const VIDEO_MIMES = ["video/mp4", "video/webm"] as const;
export const LOTTIE_MIME = "application/json";

/** Asset, das kein Rasterbild ist (wird nicht als Bild geladen) */
export const isMotionMime = (mime: string | undefined) => !!mime && (mime.startsWith("video/") || mime === LOTTIE_MIME);

/** Video am Dateianfang erkennen */
export function sniffVideo(b: Uint8Array): "video/mp4" | "video/webm" | undefined {
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return "video/mp4"; // „ftyp“
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "video/webm"; // EBML
  return undefined;
}

export interface LottieInfo { width: number; height: number; fps: number; frames: number; duration: number; name?: string }

/** Lottie-JSON prüfen; liefert Größe und Dauer oder einen Fehler */
export function lottieInfo(json: unknown): { info?: LottieInfo; error?: string } {
  let data = json;
  if (typeof json === "string") { try { data = JSON.parse(json); } catch { return { error: "Kein gültiges JSON" }; } }
  const d = data as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || Array.isArray(d)) return { error: "Keine Lottie-Datei" };
  const num = (k: string) => (typeof d[k] === "number" && Number.isFinite(d[k]) ? d[k] as number : undefined);
  const w = num("w"), h = num("h"), fr = num("fr"), ip = num("ip"), op = num("op");
  if (!Array.isArray(d["layers"]) || w === undefined || h === undefined || !fr || ip === undefined || op === undefined || typeof d["v"] !== "string") {
    return { error: "Keine Lottie-Datei (es fehlen v, fr, ip, op, w, h oder layers)" };
  }
  if (w <= 0 || h <= 0 || w > 8192 || h > 8192) return { error: `Ungültige Größe ${w} × ${h}` };
  if (op <= ip) return { error: "Die Animation hat keine Dauer" };
  const frames = op - ip;
  return { info: { width: w, height: h, fps: fr, frames, duration: frames / fr, ...(typeof d["nm"] === "string" && d["nm"] ? { name: d["nm"] } : {}) } };
}

type ImagePaint = Extract<Paint, { type: "image" }>;

/** Bildfüllungen mit Bewegtbild eines Knotens */
export function mediaPaints(n: Node): (ImagePaint & { media: PaintMedia })[] {
  return (n.fills ?? []).filter((p): p is ImagePaint & { media: PaintMedia } => p.type === "image" && !!p.media && p.visible);
}

/** Alle Bewegtbild-Assets eines Dokuments */
export function mediaHashes(doc: MoqliDocument): Set<string> {
  const out = new Set<string>();
  for (const n of Object.values(doc.nodes)) for (const p of n.fills ?? []) if (p.type === "image" && p.media) out.add(p.media.hash);
  return out;
}

/** Standardwerte ergänzt */
export function mediaOptions(m: PaintMedia): Required<Omit<PaintMedia, "kind" | "hash">> {
  return { autoplay: m.autoplay ?? true, loop: m.loop ?? true, muted: m.muted ?? true, speed: m.speed && m.speed > 0 ? m.speed : 1 };
}

/** Dateiendung eines Assets nach MIME-Typ (Export) */
export function assetExt(mime: string | undefined): string {
  switch (mime) {
    case "image/jpeg": return "jpg";
    case "image/gif": return "gif";
    case "image/webp": return "webp";
    case "image/svg+xml": return "svg";
    case "video/mp4": return "mp4";
    case "video/webm": return "webm";
    case "application/json": return "json";
    default: return "png";
  }
}
