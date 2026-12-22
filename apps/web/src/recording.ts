/**
 * Prototyp aufnehmen: Der Player meldet jedes gezeichnete Bild (`capture`, direkt nach dem Zeichnen, solange der
 * WebGL-Puffer gilt). Daraus entsteht ein beschnittenes Zwischenbild (Gerät samt Rahmen), das als Video
 * (MediaRecorder, MP4 oder WebM) oder als GIF (10 Bilder je Sekunde, höchstens 480 px breit) aufgezeichnet wird.
 * Code-Ebenen (echte HTML-Elemente) erscheinen nicht in der Aufnahme.
 */
import { GifWriter } from "./gif.ts";

export type RecordKind = "video" | "gif";
export interface CropRect { x: number; y: number; w: number; h: number }

/** Aufnahmebereich in Gerätepixeln: Rechteck (CSS-Pixel) mit Rand, an der Zeichenfläche beschnitten, gerade Maße */
export function cropRect(r: CropRect, margin: number, dpr: number, canvas: { width: number; height: number }): CropRect {
  const x0 = Math.max(0, Math.floor((r.x - margin) * dpr)), y0 = Math.max(0, Math.floor((r.y - margin) * dpr));
  const x1 = Math.min(canvas.width, Math.ceil((r.x + r.w + margin) * dpr)), y1 = Math.min(canvas.height, Math.ceil((r.y + r.h + margin) * dpr));
  const w = Math.max(2, (x1 - x0) & ~1), h = Math.max(2, (y1 - y0) & ~1);
  return { x: x0, y: y0, w, h };
}

/** Größe der GIF-Bilder: höchstens `max` breit/hoch, Seitenverhältnis bleibt */
export function gifSize(w: number, h: number, max = 480): { w: number; h: number } {
  const s = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

export function videoMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m));
}

export class PrototypeRecorder {
  readonly started = performance.now();
  private comp = document.createElement("canvas");
  private g: CanvasRenderingContext2D;
  private media?: MediaRecorder;
  /** Videospur mit Bildern auf Anforderung; Standbilder werden alle 200 ms wiederholt, damit die Zeitachse stimmt */
  private track?: CanvasCaptureMediaStreamTrack;
  private keepAlive = 0;
  private chunks: Blob[] = [];
  private gif?: { writer: GifWriter; canvas: HTMLCanvasElement; g: CanvasRenderingContext2D; timer: number; last: number };
  private stopped = false;

  constructor(readonly kind: RecordKind, readonly crop: CropRect, private sources: () => (HTMLCanvasElement | null)[], background = "#1f1f21") {
    this.comp.width = crop.w; this.comp.height = crop.h;
    this.g = this.comp.getContext("2d")!;
    this.g.fillStyle = background;
    this.g.fillRect(0, 0, crop.w, crop.h);
    if (kind === "video") {
      const mime = videoMime();
      if (!mime) throw new Error("Dieser Browser kann keine Videos aufnehmen.");
      const stream = this.comp.captureStream(0);
      this.track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
      this.media = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
      this.media.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
      this.media.start(500);
      this.track?.requestFrame();
      this.keepAlive = window.setInterval(() => this.repeat(), 200);
    } else {
      const size = gifSize(crop.w, crop.h);
      const canvas = document.createElement("canvas");
      canvas.width = size.w; canvas.height = size.h;
      const g = canvas.getContext("2d", { willReadFrequently: true })!;
      const writer = new GifWriter(size.w, size.h);
      const last = performance.now();
      this.gif = { writer, canvas, g, last, timer: window.setInterval(() => this.sample(), 100) };
    }
  }

  /** Nach jedem Zeichnen des Players: Zwischenbild aktualisieren */
  capture(): void {
    if (this.stopped) return;
    const { x, y, w, h } = this.crop;
    for (const src of this.sources()) if (src && src.width && src.height) this.g.drawImage(src, x, y, w, h, 0, 0, w, h);
    this.track?.requestFrame();
  }

  /** Standbild wiederholen: Chrome liefert nur nach einem echten Zeichenvorgang ein neues Bild */
  private repeat() {
    this.g.drawImage(this.comp, 0, 0);
    this.track?.requestFrame();
  }

  private sample() {
    const gif = this.gif!;
    const now = performance.now();
    gif.g.drawImage(this.comp, 0, 0, gif.canvas.width, gif.canvas.height);
    const data = gif.g.getImageData(0, 0, gif.canvas.width, gif.canvas.height).data;
    gif.writer.add({ data, width: gif.canvas.width, height: gif.canvas.height, delay: now - gif.last });
    gif.last = now;
  }

  /** Aufnahme beenden; liefert Datei und Endung */
  async stop(): Promise<{ blob: Blob; ext: string }> {
    this.stopped = true;
    if (this.gif) {
      window.clearInterval(this.gif.timer);
      this.sample();
      return { blob: new Blob([this.gif.writer.finish() as BlobPart], { type: "image/gif" }), ext: "gif" };
    }
    const media = this.media!;
    // letztes Bild zum Ende der Aufnahme, damit ein Standbild bis zum Schluss reicht
    this.repeat();
    window.clearInterval(this.keepAlive);
    await new Promise((r) => setTimeout(r, 60));
    const done = new Promise<void>((resolve) => { media.onstop = () => resolve(); });
    media.stop();
    await done;
    const type = media.mimeType.split(";")[0] || "video/webm";
    return { blob: new Blob(this.chunks, { type }), ext: type.includes("mp4") ? "mp4" : "webm" };
  }

  /** Abbrechen ohne Datei */
  cancel(): void {
    this.stopped = true;
    if (this.gif) window.clearInterval(this.gif.timer);
    window.clearInterval(this.keepAlive);
    if (this.media && this.media.state !== "inactive") this.media.stop();
  }
}
