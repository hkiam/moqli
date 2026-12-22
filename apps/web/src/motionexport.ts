/**
 * Animation exportieren (Welle 16.5/16.6): ein Frame mit seinen Animationen als Video (WebM, MP4) oder Lottie-JSON.
 *
 * Video: Bild für Bild über `applyMotion` (dieselbe Auswertung wie Player und Zeitleiste) mit dem CanvasKit-Renderer
 * der Export-Pipeline gezeichnet – nicht in Echtzeit –, mit WebCodecs kodiert und selbst verpackt (`videomux.ts`).
 * Ohne WebCodecs nimmt der Export MediaRecorder mit Canvas-Capture; der läuft in Echtzeit. Fortschritt und Abbrechen
 * wie beim Datei-Export (ExportProgress, AbortSignal). Größe gerade (H.264 braucht das), Hintergrund weiß, wo der
 * Frame durchsichtig ist (Videos haben hier keinen Alphakanal).
 */
import { animationLength, exportLottie } from "@moqli/io-code";
import { applyMotion, motionNodes, type MoqliDocument, type NodeId } from "@moqli/model";
import { renderToRgba, type RenderContext } from "@moqli/render";
import type { ExportProgress } from "./exportjob.ts";
import { abortError } from "./exportjob.ts";
import { patchChildren } from "./motiontimeline.ts";
import { pdfFrames } from "./exporting.ts";
import { frameTimes, muxMp4, muxWebm, type VideoSample } from "./videomux.ts";

export type MotionFormat = "webm" | "mp4" | "lottie";
export type MotionFps = 24 | 30 | 60;
export interface MotionExportOptions { format: MotionFormat; fps: MotionFps; scale: 1 | 2 }
export const MOTION_FORMATS: { key: MotionFormat; label: string }[] = [
  { key: "webm", label: "Video (WebM)" }, { key: "mp4", label: "Video (MP4)" }, { key: "lottie", label: "Lottie (JSON)" },
];

export interface MotionFile { name: string; data: Uint8Array; type: string; notes: string[] }

/** Gerade Pixelgröße für eine Ebene und Skalierung (Video-Codecs brauchen gerade Maße), höchstens 4096 px */
export function videoSize(w: number, h: number, scale: number): { width: number; height: number } {
  const even = (v: number) => Math.max(2, 2 * Math.round(v / 2));
  const k = Math.min(scale, 4096 / Math.max(w, h, 1));
  return { width: even(w * k), height: even(h * k) };
}

/** Dokument und Kinderlisten mit allen Animationen der Ebene samt Inhalt zur Zeit `t` (ms ab Start) */
export function animatedAt<T extends { doc: MoqliDocument; children: Map<NodeId, import("@moqli/model").Node[]> }>(view: T, rootId: NodeId, t: number): T {
  const plays = motionNodes(view.doc, rootId, view.children).map((n) => ({ nodeId: n.id, start: 0 }));
  if (!plays.length) return view;
  const doc = applyMotion(view.doc, plays, t);
  return doc === view.doc ? view : { ...view, doc, children: patchChildren(view.children, doc, plays.map((p) => p.nodeId)) };
}

/** Dateiname ohne verbotene Zeichen */
const fileStem = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "-").trim().slice(0, 80) || "Animation";

/** Lottie-Datei */
export function lottieFile(doc: MoqliDocument, nodeId: NodeId, name: string, fps: MotionFps): MotionFile {
  const { json, warnings } = exportLottie(doc, nodeId, { fps });
  return { name: `${fileStem(name)}.json`, data: new TextEncoder().encode(JSON.stringify(json)), type: "application/json", notes: warnings };
}

// ---------- Video ----------

const WEBM_CODECS: [string, "V_VP9" | "V_VP8"][] = [["vp09.00.10.08", "V_VP9"], ["vp8", "V_VP8"]];
const MP4_CODECS = ["avc1.42E01F", "avc1.42E028", "avc1.42E033", "avc1.640033"];

interface Choice { codec: string; mkv?: "V_VP9" | "V_VP8" }

/** Passender Encoder für Format und Größe (WebCodecs), sonst undefined */
async function pickCodec(format: "webm" | "mp4", width: number, height: number, fps: number): Promise<Choice | undefined> {
  if (typeof VideoEncoder === "undefined") return undefined;
  const list: Choice[] = format === "webm" ? WEBM_CODECS.map(([codec, mkv]) => ({ codec, mkv })) : MP4_CODECS.map((codec) => ({ codec }));
  for (const c of list) {
    try {
      const r = await VideoEncoder.isConfigSupported({ codec: c.codec, width, height, framerate: fps, bitrate: bitrateFor(width, height, fps), ...(format === "mp4" ? { avc: { format: "avc" } } : {}) });
      if (r.supported) return c;
    } catch { /* nächster */ }
  }
  return undefined;
}

const bitrateFor = (w: number, h: number, fps: number) => Math.round(Math.min(40e6, Math.max(1e6, w * h * fps * 0.12)));

/** Kann der Browser das Format erzeugen? (WebCodecs oder MediaRecorder) */
export async function canEncode(format: "webm" | "mp4"): Promise<boolean> {
  if (await pickCodec(format, 640, 360, 30)) return true;
  return !!recorderType(format);
}

function recorderType(format: "webm" | "mp4"): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const list = format === "webm" ? ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"] : ["video/mp4;codecs=avc1", "video/mp4"];
  return list.find((t) => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } });
}

const WHITE = { r: 1, g: 1, b: 1, a: 1 };

/**
 * Video einer Ebene mit ihren Animationen. `report` bekommt je Bild den Stand; `signal` bricht ab (AbortError).
 */
export async function exportVideo(ctx: RenderContext, pageId: NodeId, nodeId: NodeId, name: string, opts: { format: "webm" | "mp4"; fps: MotionFps; scale: 1 | 2 }, report?: (p: ExportProgress) => void, signal?: AbortSignal): Promise<MotionFile> {
  const node = ctx.doc.nodes[nodeId];
  if (!node) throw new Error("Ebene nicht gefunden");
  const ms = animationLength(ctx.doc, nodeId);
  const notes: string[] = [];
  if (!ms) notes.push("Keine Animation – Video mit einem Standbild");
  if (motionNodes(ctx.doc, nodeId, ctx.children).some((n) => n.motion?.repeat === "loop" || n.motion?.repeat === "alternate")) notes.push("Wiederholende Animationen: ein Durchlauf");
  const { width, height } = videoSize(node.size.x, node.size.y, opts.scale);
  if (width < Math.round(node.size.x * opts.scale) - 1) notes.push("auf höchstens 4096 px begrenzt");
  // ein Maßstab für beide Achsen; die gerade Rundung verschiebt höchstens ein Pixel
  const sx = width / Math.max(node.size.x, 1e-6);
  const times = frameTimes(ms, opts.fps);
  const canvas = makeCanvas(width, height);
  const g = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!g) throw new Error("Canvas nicht verfügbar");
  const base = { ...ctx, outline: false };
  /** Bild i auf das Canvas zeichnen */
  const draw = (i: number) => {
    const v = animatedAt(base, nodeId, times[i]!);
    // Region so gewählt, dass die Pixelmaße genau der geraden Videogröße entsprechen
    const px = renderToRgba(v, { pageId, nodeId, region: { x: 0, y: 0, width: width / sx, height: height / sx }, scale: sx, background: WHITE });
    g.putImageData(new ImageData(new Uint8ClampedArray(px.data.buffer as ArrayBuffer, px.data.byteOffset, width * height * 4), width, height), 0, 0);
  };
  const choice = await pickCodec(opts.format, width, height, opts.fps);
  const stem = fileStem(name);
  if (!choice) {
    const type = recorderType(opts.format);
    if (!type) throw new Error(opts.format === "mp4" ? "Dieser Browser kann kein MP4 erzeugen – WebM oder Lottie wählen" : "Dieser Browser kann kein Video erzeugen");
    notes.push("Aufnahme in Echtzeit (MediaRecorder)");
    const data = await recordRealtime(canvas as HTMLCanvasElement, type, times.length, opts.fps, draw, report, signal);
    return { name: `${stem}.${opts.format}`, data, type: type.split(";")[0]!, notes };
  }
  const samples: VideoSample[] = [];
  let description: Uint8Array | undefined;
  let failure: Error | undefined;
  const enc = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, timestamp: chunk.timestamp, key: chunk.type === "key" });
      const d = meta?.decoderConfig?.description;
      if (d && !description) description = d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array((d as ArrayBufferView).buffer.slice((d as ArrayBufferView).byteOffset, (d as ArrayBufferView).byteOffset + (d as ArrayBufferView).byteLength));
    },
    error: (e) => { failure = e as Error; },
  });
  try {
    enc.configure({ codec: choice.codec, width, height, framerate: opts.fps, bitrate: bitrateFor(width, height, opts.fps), latencyMode: "quality", ...(opts.format === "mp4" ? { avc: { format: "avc" } } : {}) });
    const frameUs = 1e6 / opts.fps;
    for (let i = 0; i < times.length; i++) {
      if (signal?.aborted) throw abortError();
      if (failure) throw failure;
      draw(i);
      const frame = new VideoFrame(canvas as HTMLCanvasElement, { timestamp: Math.round(i * frameUs), duration: Math.round(frameUs) });
      enc.encode(frame, { keyFrame: i % (opts.fps * 2) === 0 });
      frame.close();
      report?.({ done: i + 1, total: times.length });
      // Luft für die Oberfläche und den Encoder
      while (enc.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 0));
      if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
    }
    await enc.flush();
    if (failure) throw failure;
  } finally {
    if (enc.state !== "closed") enc.close();
  }
  samples.sort((a, b) => a.timestamp - b.timestamp);
  const track = { width, height, fps: opts.fps };
  if (opts.format === "mp4") {
    if (!description) throw new Error("H.264-Encoder lieferte keine Konfiguration");
    return { name: `${stem}.mp4`, data: muxMp4({ ...track, avcC: description }, samples), type: "video/mp4", notes };
  }
  return { name: `${stem}.webm`, data: muxWebm({ ...track, codec: choice.mkv! }, samples), type: "video/webm", notes };
}

function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof document !== "undefined") return Object.assign(document.createElement("canvas"), { width: w, height: h });
  return new OffscreenCanvas(w, h);
}

/** Rückfall ohne WebCodecs: Canvas-Capture mit MediaRecorder, Bild für Bild im Takt der Bildrate */
async function recordRealtime(canvas: HTMLCanvasElement, type: string, n: number, fps: number, draw: (i: number) => void, report?: (p: ExportProgress) => void, signal?: AbortSignal): Promise<Uint8Array> {
  const stream = canvas.captureStream(0);
  const track = stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: bitrateFor(canvas.width, canvas.height, fps) });
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  const done = new Promise<void>((r) => { rec.onstop = () => r(); });
  draw(0);
  rec.start();
  try {
    for (let i = 0; i < n; i++) {
      if (signal?.aborted) throw abortError();
      if (i) draw(i);
      track.requestFrame?.();
      report?.({ done: i + 1, total: n });
      await new Promise((r) => setTimeout(r, 1000 / fps));
    }
  } finally {
    rec.stop();
    await done;
    stream.getTracks().forEach((t) => t.stop());
  }
  return new Uint8Array(await new Blob(parts, { type }).arrayBuffer());
}

// ---------- Einstellungen ----------

const KEY = "moqli.motionExport";
export function readMotionExport(): MotionExportOptions {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<MotionExportOptions>;
    return { format: MOTION_FORMATS.some((f) => f.key === o.format) ? o.format! : "webm", fps: o.fps === 24 || o.fps === 60 ? o.fps : 30, scale: o.scale === 2 ? 2 : 1 };
  } catch { return { format: "webm", fps: 30, scale: 1 }; }
}
export function storeMotionExport(o: MotionExportOptions) { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* ohne Speicher */ } }

// ---------- Ziel ----------

/** Frames einer Seite mit Animationen darin (Auswahl im Dialog „Animation exportieren …“) */
export function animatedFrames(doc: MoqliDocument, children: Map<NodeId, import("@moqli/model").Node[]>, pageId: NodeId): import("@moqli/model").Node[] {
  return pdfFrames(children, [pageId]).map((f) => doc.nodes[f.node.id]!).filter((n) => n && motionNodes(doc, n.id, children).length > 0);
}

/** Vorauswahl: oberster Frame der ersten ausgewählten Ebene, wenn er animiert ist, sonst der erste animierte Frame */
export function motionTarget(doc: MoqliDocument, frames: { id: NodeId }[], selection: string[]): NodeId | undefined {
  for (const a of selection) {
    let n = doc.nodes[a.split(";")[0]!];
    for (let i = 0; n && i < 64; i++) {
      if (frames.some((f) => f.id === n!.id)) return n.id;
      n = n.parentId ? doc.nodes[n.parentId] : undefined;
    }
  }
  return frames[0]?.id;
}
