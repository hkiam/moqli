/**
 * Stress-Vorschau: gewählten Frame mit echten Daten und schwierigen Daten nebeneinander (lange Texte, leere Werte,
 * viele Einträge, keine Einträge) – Daten eingesetzt, Texte neu gesetzt, Auto Layout nachgezogen. Meldet, was mit
 * schwierigen Daten überläuft oder abgeschnitten wird. Nur Ansicht – das Dokument bleibt unverändert.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { CanvasKit } from "canvaskit-wasm";
import { buildChildIndex, dataPreviewDocument, STRESS_LABEL, STRESS_PROFILES, type Color, type DataPreviewDocument, type MoqliDocument, type StressProfile } from "@moqli/model";
import type { RenderContext } from "@moqli/render";
import { Button, Checkbox, Spinner } from "@fluentui/react-components";
import { DatabaseRegular, DismissRegular, WarningRegular } from "@fluentui/react-icons";
import { CanvasView, createViewStore, type CanvasHandle, type Marker } from "./CanvasView.tsx";
import { buildPageScene, type PageScene } from "./scene.ts";
import { FrameLabels, ISSUE_LABEL, layouter, useEscapeClose } from "./BreakpointView.tsx";
import type { FontService } from "./fonts.ts";

const STORE_KEY = "moqli.stressProfiles";

export function DataView({ ck, ctx, doc, frameId, background, fonts, onClose, onData }: {
  ck: CanvasKit; ctx: RenderContext; doc: MoqliDocument; frameId: string; background: Color;
  fonts: FontService | undefined; onClose(): void;
  /** Datenquellen öffnen */
  onData?(): void;
}) {
  const [shown, setShown] = useState<StressProfile[]>(() => {
    try { const v = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null") as StressProfile[] | null; return Array.isArray(v) ? v.filter((p) => STRESS_PROFILES.includes(p)) : STRESS_PROFILES; } catch { return STRESS_PROFILES; }
  });
  useEffect(() => { try { localStorage.setItem(STORE_KEY, JSON.stringify(shown)); } catch { /* ohne Speicher */ } }, [shown]);
  const frame = doc.nodes[frameId];
  const children = useMemo(() => buildChildIndex(doc), [doc]);
  const [result, setResult] = useState<{ scene: PageScene; dp: DataPreviewDocument }>();
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let off = false;
    setBusy(true);
    void (async () => {
      const lay = await layouter(fonts, doc, frameId, children);
      if (off) return;
      const t0 = performance.now();
      const dp = dataPreviewDocument(doc, frameId, STRESS_PROFILES.filter((p) => shown.includes(p)), lay, { children });
      if (!dp || off) { setBusy(false); return; }
      const scene = buildPageScene({ ...ctx, doc: dp.doc, children: buildChildIndex(dp.doc) }, dp.pageId);
      console.info(`Stress-Vorschau: ${dp.frames.map((f) => f.profile).join("/")} in ${Math.round(performance.now() - t0)} ms`);
      setResult((old) => { old?.scene.dispose(); return { scene, dp }; });
      setBusy(false);
    })();
    return () => { off = true; };
  }, [doc, frameId, shown, fonts, ctx, children]);
  useEffect(() => () => setResult((old) => { old?.scene.dispose(); return undefined; }), []);

  const store = useMemo(createViewStore, []);
  const canvas = useRef<CanvasHandle>(null);
  const [active, setActive] = useState<string>();
  const markers = useMemo<Marker[]>(() => result ? result.dp.frames.flatMap((f) => f.issues.map((i) => ({ bounds: { x: f.x + i.box.x, y: i.box.y, w: Math.max(1, i.box.w), h: Math.max(1, i.box.h) }, kind: "warning" as const, label: ISSUE_LABEL[i.kind] }))) : [], [result]);
  const issues = result?.dp.frames.reduce((s, f) => s + f.issues.length, 0) ?? 0;
  const hasData = !!Object.keys(doc.dataSources ?? {}).length;

  const rootRef = useRef<HTMLElement>(null);
  useEscapeClose(rootRef, onClose);
  return (
    <section className="breakpoints" ref={rootRef} aria-label="Stress-Vorschau">
      <div className="bp-bar">
        <strong>Stress-Vorschau</strong>
        <span className="muted">{frame?.name}</span>
        <div className="lv-langs" role="group" aria-label="Profile">
          {STRESS_PROFILES.map((p) => (
            <Checkbox key={p} size="medium" label={STRESS_LABEL[p]} checked={shown.includes(p)} onChange={(_, d) => setShown((s) => (d.checked ? STRESS_PROFILES.filter((x) => x === p || s.includes(x)) : s.filter((x) => x !== p)))} />
          ))}
        </div>
        {busy ? <Spinner size="extra-tiny" /> : (
          <span className={issues ? "bp-count warn" : "bp-count"}>{issues ? `${issues} ${issues === 1 ? "Problem" : "Probleme"}` : "Kein Überlauf"}</span>
        )}
        <div className="spacer" />
        {onData && <Button size="small" appearance="subtle" icon={<DatabaseRegular />} onClick={onData}>Daten</Button>}
        <Button size="small" appearance="subtle" icon={<DismissRegular />} onClick={onClose}>Schließen</Button>
      </div>
      <div className="bp-stage">
        {!hasData && <p className="lv-empty">Diese Datei hat noch keine Datenquellen. Lege sie unter „Daten“ an und binde Ebenen daran.</p>}
        {result && (
          <CanvasView ref={canvas} ck={ck} scene={result.scene} background={background} selected={active} onSelect={(a) => setActive(a)} viewStore={store} markers={markers} fitKey={frameId}>
            <FrameLabels store={store} frames={result.dp.frames.map((f) => ({ ...f, label: STRESS_LABEL[f.profile] }))} />
          </CanvasView>
        )}
        {result && issues > 0 && (
          <ul className="bp-issues" aria-label="Probleme je Profil">
            {result.dp.frames.map((f) => f.issues.map((i, k) => (
              <li key={`${f.rootId}-${k}`}>
                <button onClick={() => { const m = 160; setActive(`${f.rootId.split(":")[0]}:${i.address}`); canvas.current?.fit({ x: f.x + i.box.x - m, y: i.box.y - m, w: i.box.w + 2 * m, h: i.box.h + 2 * m }); }}>
                  <WarningRegular /> <b>{STRESS_LABEL[f.profile]}</b> {i.name} – {ISSUE_LABEL[i.kind]}
                </button>
              </li>
            )))}
          </ul>
        )}
      </div>
    </section>
  );
}
