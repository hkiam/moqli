/**
 * Bewegtbilder (Video, Lottie) im Browser: Standbild beim Hochladen erzeugen und im Prototyp abspielen.
 *
 * Abspielen: Der Player fragt beim Zeichnen je Bildfüllung mit Bewegtbild das aktuelle Bild ab (`frame`). Videos
 * laufen in einem unsichtbaren <video>-Element und kommen als Textur in die Zeichenfläche; Lottie zeichnet Skottie
 * (CanvasKit) in eine eigene Fläche. Was eine Weile nicht mehr gezeichnet wurde, pausiert.
 */
import type { CanvasKit, Image as SkImage, ManagedSkottieAnimation, Surface } from "canvaskit-wasm";
import { lottieInfo, mediaOptions, sniffVideo, type LottieInfo, type PaintMedia, type VideoCommand } from "@moqli/model";

export const MEDIA_ACCEPT = "video/mp4,video/webm,.json,application/json";

export type MediaFile =
  | { kind: "video"; file: File; poster: Blob; width: number; height: number; duration: number }
  | { kind: "lottie"; file: File; poster: Blob; width: number; height: number; duration: number; info: LottieInfo };

/** Video oder Lottie nach Typ bzw. Endung (ohne Lesen) */
export function isMediaFile(f: File): boolean {
  return /^video\/(mp4|webm)$/.test(f.type) || f.type === "application/json" || /\.(mp4|m4v|webm|json)$/i.test(f.name);
}

/** Ist die Datei ein Video oder eine Lottie-Datei? */
export async function mediaKind(f: File): Promise<"video" | "lottie" | undefined> {
  if (/^video\/(mp4|webm)$/.test(f.type) || /\.(mp4|m4v|webm)$/i.test(f.name)) return "video";
  if (f.type === "application/json" || /\.json$/i.test(f.name)) return "lottie";
  const head = new Uint8Array(await f.slice(0, 16).arrayBuffer());
  return sniffVideo(head) ? "video" : undefined;
}

/** Erstes Bild eines Videos (nach 0,1 s, falls es schwarz einblendet) als PNG */
export async function videoPoster(f: File): Promise<{ poster: Blob; width: number; height: number; duration: number }> {
  const url = URL.createObjectURL(f);
  try {
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
    await new Promise<void>((ok, fail) => {
      v.onloadeddata = () => ok();
      v.onerror = () => fail(new Error("Das Video lässt sich in diesem Browser nicht abspielen"));
      setTimeout(() => fail(new Error("Das Video lädt nicht")), 15_000);
    });
    const t = Math.min(0.1, (v.duration || 0) / 2);
    if (t > 0) await new Promise<void>((ok) => { v.onseeked = () => ok(); v.currentTime = t; setTimeout(ok, 2000); });
    const w = v.videoWidth, h = v.videoHeight;
    if (!w || !h) throw new Error("Das Video hat kein Bild");
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    c.getContext("2d")!.drawImage(v, 0, 0, w, h);
    const poster = await new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("Standbild fehlgeschlagen"))), "image/png"));
    return { poster, width: w, height: h, duration: Number.isFinite(v.duration) ? v.duration : 0 };
  } finally { URL.revokeObjectURL(url); }
}

/** Lottie prüfen und ein Standbild rendern (Bild bei `at` der Dauer, Standard: Mitte – der Anfang ist oft leer) */
export function lottiePoster(ck: CanvasKit, json: string, at = 0.5): { poster: Uint8Array; info: LottieInfo } {
  const { info, error } = lottieInfo(json);
  if (!info) throw new Error(error);
  if (!ck.MakeManagedAnimation) throw new Error("Lottie wird von dieser Zeichenengine nicht unterstützt");
  const anim = ck.MakeManagedAnimation(json);
  if (!anim) throw new Error("Die Lottie-Datei lässt sich nicht lesen");
  const scale = Math.min(2, 2048 / Math.max(info.width, info.height));
  const w = Math.round(info.width * scale), h = Math.round(info.height * scale);
  const surf = ck.MakeSurface(w, h);
  if (!surf) { anim.delete(); throw new Error("Keine Zeichenfläche"); }
  try {
    anim.seekFrame(at * anim.duration() * anim.fps());
    const canvas = surf.getCanvas();
    canvas.clear(ck.TRANSPARENT);
    anim.render(canvas, ck.XYWHRect(0, 0, w, h));
    const img = surf.makeImageSnapshot();
    const png = img.encodeToBytes();
    img.delete();
    if (!png) throw new Error("Standbild fehlgeschlagen");
    return { poster: png, info };
  } finally { surf.delete(); anim.delete(); }
}

/** Datei für eine Bildfüllung vorbereiten: Art, Standbild und Größe */
export async function prepareMedia(ck: CanvasKit | undefined, f: File): Promise<MediaFile> {
  const kind = await mediaKind(f);
  if (kind === "video") return { kind, file: f, ...(await videoPoster(f)) };
  if (kind === "lottie") {
    if (!ck) throw new Error("Zeichenengine noch nicht geladen");
    const json = await f.text();
    const { poster, info } = lottiePoster(ck, json);
    return { kind, file: new File([json], f.name, { type: "application/json" }), poster: new Blob([poster as BlobPart], { type: "image/png" }), width: info.width, height: info.height, duration: info.duration, info };
  }
  throw new Error("Weder Video (MP4, WebM) noch Lottie (JSON)");
}

// ---------- Abspielen ----------

/** Video-Aktionen im Prototyp (Welle 12.3): abspielen/pausieren und Ton übersteuern die Einstellungen der Füllung */
interface VideoControl { paused?: boolean; muted?: boolean }
interface VideoEntry { kind: "video"; el: HTMLVideoElement; url?: string; ready: boolean; failed?: boolean; ctl?: VideoControl }
interface LottieEntry { kind: "lottie"; anim?: ManagedSkottieAnimation; surface?: Surface; started: number; failed?: boolean; size?: { w: number; h: number } }
type Entry = VideoEntry | LottieEntry;

/** Bewegtbilder eines Players; `load(hash)` liefert die Bytes des Assets */
export class MediaPlayer {
  private entries = new Map<string, Entry>();
  private frameImages: SkImage[] = [];
  private used = false;
  private drawn = new Set<string>();
  private disposed = false;

  constructor(private ck: CanvasKit, private load: (hash: string) => Promise<Blob>, private onReady: () => void, private makeSurface: (w: number, h: number) => Surface | null) {}

  /** Bild für diesen Durchgang (nach `endFrame` ungültig); undefined = Standbild zeigen */
  frame(m: PaintMedia): SkImage | undefined {
    if (this.disposed) return undefined;
    const now = performance.now();
    const key = `${m.kind}:${m.hash}`;
    let e = this.entries.get(key);
    if (!e) { e = this.start(m); this.entries.set(key, e); }
    this.drawn.add(key);
    const o = mediaOptions(m);
    if (e.kind === "video") {
      const v = e.el;
      v.loop = o.loop; v.muted = e.ctl?.muted ?? o.muted; v.playbackRate = o.speed;
      const play = e.ctl?.paused === undefined ? o.autoplay : !e.ctl.paused;
      if (play && v.paused && !v.ended && e.ready) void v.play().catch(() => { if (!v.muted) { v.muted = true; void v.play().catch(() => {}); } });
      else if (!play && !v.paused) v.pause();
      if (!e.ready || e.failed || v.readyState < 2) return undefined;
      this.used = this.used || !v.paused;
      let img: SkImage | null = null;
      try {
        img = this.ck.MakeLazyImageFromTextureSource(v, { width: v.videoWidth, height: v.videoHeight, colorType: this.ck.ColorType.RGBA_8888, alphaType: this.ck.AlphaType.Unpremul, colorSpace: this.ck.ColorSpace.SRGB });
      } catch { e.failed = true; }
      if (!img) return undefined;
      this.frameImages.push(img);
      return img;
    }
    if (!e.anim || e.failed || !e.size) return undefined;
    const dur = e.anim.duration();
    let t = o.autoplay ? ((now - e.started) / 1000) * o.speed : 0;
    if (t >= dur) t = o.loop ? t % dur : dur - 1e-6;
    else this.used = true;
    if (o.loop && o.autoplay) this.used = true;
    try {
      e.surface ??= this.makeSurface(e.size.w, e.size.h) ?? undefined;
      if (!e.surface) return undefined;
      const canvas = e.surface.getCanvas();
      canvas.clear(this.ck.TRANSPARENT);
      e.anim.seekFrame(t * e.anim.fps());
      e.anim.render(canvas, this.ck.XYWHRect(0, 0, e.size.w, e.size.h));
      const img = e.surface.makeImageSnapshot();
      this.frameImages.push(img);
      return img;
    } catch { e.failed = true; return undefined; }
  }

  /** Nach dem Zeichnen: Bilder freigeben; true, wenn weiter gezeichnet werden soll (etwas läuft) */
  endFrame(): boolean {
    for (const i of this.frameImages) i.delete();
    this.frameImages = [];
    const running = this.used;
    this.used = false;
    // in diesem Bild nicht gezeichnet (anderer Bildschirm): anhalten und beim Wiedererscheinen von vorn beginnen
    for (const [key, e] of this.entries) {
      if (this.drawn.has(key)) continue;
      if (e.kind === "video") { delete e.ctl; if (!e.el.paused || e.el.currentTime > 0) { e.el.pause(); e.el.currentTime = 0; } }
      if (e.kind === "lottie") e.started = performance.now();
    }
    this.drawn.clear();
    return running;
  }

  /**
   * Video einer Füllung steuern (Prototyp-Aktion „Video steuern“): abspielen, pausieren, umschalten, Ton, springen.
   * Gilt, bis das Video vom Bildschirm verschwindet; danach wieder die Einstellungen der Füllung.
   */
  control(m: PaintMedia, cmd: VideoCommand, time = 0) {
    if (this.disposed || m.kind !== "video") return;
    const key = `${m.kind}:${m.hash}`;
    let e = this.entries.get(key);
    if (!e) { e = this.start(m); this.entries.set(key, e); }
    if (e.kind !== "video") return;
    const v = e.el, o = mediaOptions(m);
    const playing = e.ctl?.paused === undefined ? o.autoplay && !v.ended : !e.ctl.paused;
    const muted = e.ctl?.muted ?? o.muted;
    const clamp = (t: number) => Math.max(0, Number.isFinite(v.duration) ? Math.min(v.duration, t) : t);
    const ctl = { ...e.ctl };
    switch (cmd) {
      case "play": ctl.paused = false; break;
      case "pause": ctl.paused = true; break;
      case "toggle": ctl.paused = playing; break;
      case "mute": ctl.muted = true; break;
      case "unmute": ctl.muted = false; break;
      case "toggle-mute": ctl.muted = !muted; break;
      case "forward": v.currentTime = clamp(v.currentTime + time); break;
      case "backward": v.currentTime = clamp(v.currentTime - time); break;
      case "seek": v.currentTime = clamp(time); break;
    }
    e.ctl = ctl;
    // zu Ende gelaufen: „Abspielen“ beginnt von vorn
    if (ctl.paused === false && v.ended) v.currentTime = 0;
    // Ton an: Browser erlauben ihn nur nach einer Berührung – die Aktion ist eine
    if (ctl.muted === false) v.muted = false;
    this.onReady();
  }

  private start(m: PaintMedia): Entry {
    const now = performance.now();
    if (m.kind === "video") {
      const el = document.createElement("video");
      el.playsInline = true; el.muted = true; el.preload = "auto"; el.crossOrigin = "anonymous";
      const e: VideoEntry = { kind: "video", el, ready: false };
      void this.load(m.hash).then((b) => {
        if (this.disposed) return;
        e.url = URL.createObjectURL(b);
        el.src = e.url;
        el.onloadeddata = () => { e.ready = true; this.onReady(); };
        el.onerror = () => { e.failed = true; };
      }, () => { e.failed = true; });
      return e;
    }
    const e: LottieEntry = { kind: "lottie", started: now };
    void this.load(m.hash).then((b) => b.text()).then((json) => {
      if (this.disposed) return;
      const { info } = lottieInfo(json);
      const anim = info ? this.ck.MakeManagedAnimation?.(json) : undefined;
      if (!anim || !info) { e.failed = true; return; }
      const scale = Math.min(2, 2048 / Math.max(info.width, info.height)); // wie das Standbild (Kacheln gleich groß)
      e.anim = anim; e.size = { w: Math.round(info.width * scale), h: Math.round(info.height * scale) };
      e.started = performance.now();
      this.onReady();
    }, () => { e.failed = true; });
    return e;
  }

  dispose() {
    this.disposed = true;
    for (const i of this.frameImages) i.delete();
    this.frameImages = [];
    for (const e of this.entries.values()) {
      if (e.kind === "video") { e.el.pause(); e.el.removeAttribute("src"); e.el.load(); if (e.url) URL.revokeObjectURL(e.url); }
      else { e.anim?.delete(); e.surface?.delete(); }
    }
    this.entries.clear();
  }
}
