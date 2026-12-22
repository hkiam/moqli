/**
 * Animation exportieren (Welle 16.5/16.6): Zeile im Export-Abschnitt animierter Ebenen und Dialog für den Befehl
 * „Animation exportieren …“. Format Video (WebM/MP4) oder Lottie, Bildrate 24/30/60, Skalierung 1x/2x (nur Video);
 * Fortschritt und „Abbrechen“ wie beim Datei-Export. Die Wahl merkt sich der Browser (`moqli.motionExport`).
 */
import { useEffect, useMemo, useState } from "react";
import { Button, Select } from "@fluentui/react-components";
import { VideoClipRegular } from "@fluentui/react-icons";
import { animationLength } from "@moqli/io-code";
import type { MoqliDocument, Node, NodeId } from "@moqli/model";
import type { RenderContext } from "@moqli/render";
import { download } from "./exportrender.ts";
import { ExportProgressRow, useExportRunner } from "./ExportProgress.tsx";
import { animatedFrames, canEncode, exportVideo, lottieFile, motionTarget, MOTION_FORMATS, readMotionExport, storeMotionExport, type MotionExportOptions, type MotionFormat } from "./motionexport.ts";
import { Modal } from "./ui.tsx";

const seconds = (ms: number) => `${(Math.round(ms / 100) / 10).toLocaleString("de-DE")} s`;

/** Bedienelemente: Format, Bildrate, Skalierung, Knopf, Fortschritt */
export function MotionExportControls({ ctx, pageId, nodeId, name }: { ctx: RenderContext; pageId: NodeId; nodeId: NodeId; name: string }) {
  const [o, setO] = useState<MotionExportOptions>(readMotionExport);
  const [support, setSupport] = useState<Partial<Record<MotionFormat, boolean>>>({ lottie: true });
  const runner = useExportRunner();
  useEffect(() => {
    let off = false;
    void Promise.all([canEncode("webm"), canEncode("mp4")]).then(([webm, mp4]) => { if (!off) setSupport({ webm, mp4, lottie: true }); });
    return () => { off = true; };
  }, []);
  const set = (p: Partial<MotionExportOptions>) => { const next = { ...o, ...p }; setO(next); storeMotionExport(next); };
  const ms = useMemo(() => animationLength(ctx.doc, nodeId), [ctx.doc, nodeId]);
  const video = o.format !== "lottie";
  const blocked = support[o.format] === false;
  const run = () => runner.start(async (report, signal) => {
    const f = o.format === "lottie" ? lottieFile(ctx.doc, nodeId, name, o.fps) : await exportVideo(ctx, pageId, nodeId, name, { format: o.format, fps: o.fps, scale: o.scale }, report, signal);
    download(f.name, f.data as Uint8Array<ArrayBuffer>, f.type);
    return f.notes.length ? `Hinweise: ${f.notes.join("; ")}.` : undefined;
  });
  return (
    <div className="motion-export">
      <div className="export-row">
        <Select size="small" value={o.format} aria-label="Format der Animation" onChange={(_, d) => set({ format: d.value as MotionFormat })}>
          {MOTION_FORMATS.map((f) => <option key={f.key} value={f.key}>{f.label}{support[f.key] === false ? " – nicht verfügbar" : ""}</option>)}
        </Select>
        <Select size="small" value={String(o.fps)} aria-label="Bilder pro Sekunde" onChange={(_, d) => set({ fps: Number(d.value) as MotionExportOptions["fps"] })}>
          <option value="24">24 fps</option><option value="30">30 fps</option><option value="60">60 fps</option>
        </Select>
        {video && (
          <Select size="small" value={String(o.scale)} aria-label="Skalierung" onChange={(_, d) => set({ scale: Number(d.value) as 1 | 2 })}>
            <option value="1">1x</option><option value="2">2x</option>
          </Select>
        )}
      </div>
      <div className="export-row">
        <Button size="small" icon={<VideoClipRegular />} disabled={runner.busy || blocked} onClick={run}>
          {runner.busy ? "Exportiert …" : "Animation exportieren"}
        </Button>
        <span className="hint">{ms ? seconds(ms) : "ohne Animation"}</span>
      </div>
      {blocked && <p className="hint">{o.format === "mp4" ? "Dieser Browser kann kein MP4 erzeugen – WebM oder Lottie wählen." : "Dieser Browser kann kein Video erzeugen – Lottie wählen."}</p>}
      <ExportProgressRow runner={runner} label="Bild" />
      {runner.note && <p className="hint">{runner.note}</p>}
    </div>
  );
}

/** Dialog zum Befehl „Animation exportieren …“: Frame mit Animationen auf der Seite wählen */
export function MotionExportDialog({ doc, ctx, children, pageId, selection, onClose }: {
  doc: MoqliDocument; ctx: RenderContext; children: Map<string, Node[]>; pageId: NodeId; selection: string[]; onClose(): void;
}) {
  const frames = useMemo(() => animatedFrames(doc, children, pageId), [doc, children, pageId]);
  const [target, setTarget] = useState<NodeId | undefined>(() => motionTarget(doc, frames, selection));
  const node = target ? doc.nodes[target] : undefined;
  return (
    <Modal title="Animation exportieren" onClose={onClose} dockKey="motion-export">
      {!frames.length ? <p className="hint">Auf dieser Seite gibt es keine Frames mit Animationen. Animationen legst du im Prototyp-Modus in der Zeitleiste „Motion“ an.</p> : (
        <>
          <div className="export-row">
            <Select size="small" value={target} aria-label="Frame" onChange={(_, d) => setTarget(d.value)}>
              {frames.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </Select>
          </div>
          {node && <MotionExportControls key={node.id} ctx={ctx} pageId={pageId} nodeId={node.id} name={node.name} />}
          <p className="hint">Video: Bild für Bild gerendert (nicht in Echtzeit), weißer Hintergrund, wiederholende Animationen ein Durchlauf. Lottie: Formen, Füllungen, Konturen, Text als Pfade und alle Keyframes; Bilder, Effekte und Beschnitt fallen mit Hinweis weg.</p>
        </>
      )}
    </Modal>
  );
}
