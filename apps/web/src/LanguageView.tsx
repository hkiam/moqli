/**
 * Sprachvorschau: gewählten Frame in mehreren Sprachen nebeneinander – Texte übersetzt und neu gesetzt, Auto Layout
 * nachgezogen, in RTL-Sprachen gespiegelt. Überlaufbericht je Sprache: was überläuft, abgeschnitten wird, in der
 * Schrift fehlt oder noch nicht übersetzt ist. Nur Ansicht – das Dokument bleibt unverändert.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { CanvasKit } from "canvaskit-wasm";
import { buildChildIndex, documentLanguages, languageDisplayName, languageDocument, type Color, type LanguageDocument, type MoqliDocument } from "@moqli/model";
import type { RenderContext } from "@moqli/render";
import { Button, Checkbox, Input, Spinner } from "@fluentui/react-components";
import { DismissRegular, TranslateRegular, WarningRegular } from "@fluentui/react-icons";
import { CanvasView, createViewStore, type CanvasHandle, type Marker } from "./CanvasView.tsx";
import { buildPageScene, type PageScene } from "./scene.ts";
import { FrameLabels, ISSUE_LABEL, layouter, useEscapeClose } from "./BreakpointView.tsx";
import type { FontService } from "./fonts.ts";

const STORE_KEY = "moqli.languages";

export function LanguageView({ ck, ctx, doc, frameId, background, fonts, onClose, onTranslate }: {
  ck: CanvasKit; ctx: RenderContext; doc: MoqliDocument; frameId: string; background: Color;
  fonts: FontService | undefined; onClose(): void;
  /** Übersetzungen bearbeiten (mit Schlüssel und Sprache vorausgewählt) */
  onTranslate?(key?: string, lang?: string): void;
}) {
  const langs = useMemo(() => documentLanguages(doc), [doc]);
  const [hidden, setHidden] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]") as string[]; } catch { return []; } });
  useEffect(() => { try { localStorage.setItem(STORE_KEY, JSON.stringify(hidden)); } catch { /* ohne Speicher */ } }, [hidden]);
  const shown = useMemo(() => langs.filter((l) => !hidden.includes(l.code)).map((l) => l.code), [langs, hidden]);
  const [count, setCount] = useState("2");
  const [applied, setApplied] = useState(count);
  useEffect(() => { const t = setTimeout(() => setApplied(count), 350); return () => clearTimeout(t); }, [count]);
  const frame = doc.nodes[frameId];

  const [result, setResult] = useState<{ scene: PageScene; ld: LanguageDocument }>();
  const [busy, setBusy] = useState(true);
  const children = useMemo(() => buildChildIndex(doc), [doc]);
  useEffect(() => {
    let off = false;
    setBusy(true);
    void (async () => {
      const lay = await layouter(fonts, doc, frameId, children);
      if (off) return;
      const t0 = performance.now();
      // alle Zahlen-Platzhalter mit dem Beispielwert (Pluralformen prüfen)
      const n = Number(applied.replace(",", "."));
      const ld = languageDocument(doc, frameId, shown, lay, { children, ...(Number.isFinite(n) ? { sampleNumber: n } : {}) });
      if (!ld || off) { setBusy(false); return; }
      const scene = buildPageScene({ ...ctx, doc: ld.doc, children: buildChildIndex(ld.doc) }, ld.pageId);
      console.info(`Sprachvorschau: ${shown.join("/")} in ${Math.round(performance.now() - t0)} ms`);
      setResult((old) => { old?.scene.dispose(); return { scene, ld }; });
      setBusy(false);
    })();
    return () => { off = true; };
  }, [doc, frameId, shown, applied, fonts, ctx, children]);
  useEffect(() => () => setResult((old) => { old?.scene.dispose(); return undefined; }), []);

  const store = useMemo(createViewStore, []);
  const canvas = useRef<CanvasHandle>(null);
  const [active, setActive] = useState<string>();
  const markers = useMemo<Marker[]>(() => {
    if (!result) return [];
    return result.ld.frames.flatMap((f) => f.issues.map((i) => ({ bounds: { x: f.x + i.box.x, y: i.box.y, w: Math.max(1, i.box.w), h: Math.max(1, i.box.h) }, kind: "warning" as const, label: ISSUE_LABEL[i.kind] })));
  }, [result]);
  const issues = result?.ld.frames.reduce((s, f) => s + f.issues.length, 0) ?? 0;
  const missing = result?.ld.frames.reduce((s, f) => s + f.missing.length, 0) ?? 0;
  const name = (code: string) => doc.languages?.[code]?.name ?? languageDisplayName(code);
  const focus = (f: LanguageDocument["frames"][number], address: string, box?: { x: number; y: number; w: number; h: number }) => {
    const id = `${f.rootId.split(":")[0]}:${address}`;
    setActive(id);
    let b = box ? { ...box, x: f.x + box.x } : undefined;
    if (!b && result) {
      // Lage aus den Verschiebungen der Vorfahren (Kopien sind ungedreht genug für den Ausschnitt)
      const nodes = result.ld.doc.nodes;
      const n = nodes[id];
      let x = 0, y = 0;
      for (let cur = n; cur && cur.type !== "page"; cur = cur.parentId ? nodes[cur.parentId] : undefined) { x += cur.transform[4]; y += cur.transform[5]; }
      if (n) b = { x, y, w: n.size.x, h: n.size.y };
    }
    if (b) { const m = 160; canvas.current?.fit({ x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m }); }
  };

  const rootRef = useRef<HTMLElement>(null);
  useEscapeClose(rootRef, onClose);
  return (
    <section className="breakpoints" ref={rootRef} aria-label="Sprachvorschau">
      <div className="bp-bar">
        <strong>Sprachvorschau</strong>
        <span className="muted">{frame?.name}</span>
        <div className="lv-langs" role="group" aria-label="Sprachen">
          {langs.map((l) => (
            <Checkbox key={l.code} size="medium" label={`${l.code}${l.source ? " (Quelle)" : ""}`} title={l.name} checked={!hidden.includes(l.code)}
              onChange={(_, d) => setHidden((h) => (d.checked ? h.filter((c) => c !== l.code) : [...h, l.code]))} />
          ))}
        </div>
        <label className="bp-widths" title="Wert für Zahlen-Platzhalter wie {count, plural, …}">Zahl
          <Input size="small" value={count} onChange={(_, d) => setCount(d.value)} aria-label="Zahl für Platzhalter" style={{ width: 64 }} />
        </label>
        {busy ? <Spinner size="extra-tiny" /> : (
          <span className={issues ? "bp-count warn" : "bp-count"}>
            {issues ? `${issues} ${issues === 1 ? "Problem" : "Probleme"}` : "Kein Überlauf"}{missing ? ` · ${missing} nicht übersetzt` : ""}
          </span>
        )}
        <div className="spacer" />
        {onTranslate && <Button size="small" appearance="subtle" icon={<TranslateRegular />} onClick={() => onTranslate()}>Übersetzungen</Button>}
        <Button size="small" appearance="subtle" icon={<DismissRegular />} onClick={onClose}>Schließen</Button>
      </div>
      <div className="bp-stage">
        {!langs.length && <p className="lv-empty">Diese Datei hat noch keine Sprachen. Lege sie unter „Übersetzungen“ an.</p>}
        {result && (
          <CanvasView ref={canvas} ck={ck} scene={result.scene} background={background} selected={active} onSelect={(a) => setActive(a)} viewStore={store} markers={markers} fitKey={frameId}>
            <FrameLabels store={store} frames={result.ld.frames.map((f) => ({ ...f, label: `${name(f.lang)}${f.rtl ? " · RTL" : ""}${f.missing.length ? ` · ${f.missing.length} fehlen` : ""}` }))} />
          </CanvasView>
        )}
        {result && (issues > 0 || missing > 0) && (
          <ul className="bp-issues" aria-label="Probleme je Sprache">
            {result.ld.frames.map((f) => f.issues.map((i, k) => (
              <li key={`${f.rootId}-i${k}`}>
                <button onClick={() => focus(f, i.address, i.box)}>
                  <WarningRegular /> <b>{f.lang}</b> {i.key ?? i.name} – {ISSUE_LABEL[i.kind]}
                </button>
              </li>
            )))}
            {result.ld.frames.map((f) => [
              ...f.missing.slice(0, 50).map((m) => (
                <li key={`${f.rootId}-m${m.address}`}>
                  <button onClick={() => { focus(f, m.address); onTranslate?.(m.key, f.lang); }} title="Übersetzung fehlt – öffnet die Übersetzungen">
                    <TranslateRegular /> <b>{f.lang}</b> {m.key} – nicht übersetzt
                  </button>
                </li>
              )),
            ])}
          </ul>
        )}
      </div>
    </section>
  );
}
