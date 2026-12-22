/**
 * Bibliotheks-Updates prüfen (Welle 9.3, wie Figma „Review updates“): je geänderter Komponente, Stil und Variable
 * Vorher/Nachher mit Häkchen; „Alle übernehmen“ bzw. „Ausgewählte übernehmen“ ist ein Rückgängig-Schritt. Lesende
 * sehen dasselbe Review, können aber nicht übernehmen. „Später“ stellt diese Version zurück.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { CanvasKit } from "canvaskit-wasm";
import { libraryUsage, pageOf, refreshFromLibrary, withLibraryImport, type LibraryRefreshSkip, type LibrarySnapshot, type MoqliDocument, type Style } from "@moqli/model";
import { createContext, disposeContext, renderToPng, type RenderContext } from "@moqli/render";
import { Badge, Button, Checkbox, Spinner } from "@fluentui/react-components";
import { api } from "./api.ts";
import { cssColor, forcedEntries, withBoundValues, skipFor, updateEntries, variableValues, type UpdateEntry, type UpdateKind } from "./libupdates.ts";
import { Modal } from "./ui.tsx";
import "./libraries.css";

export interface UpdateTarget { id: string; name: string; version: number }

const KIND_LABEL: Record<UpdateKind, string> = { component: "Komponenten", style: "Stile", variable: "Variablen" };

export function LibraryUpdatesDialog({ lib, doc, ck, images, pinned, editable, onStartEdit, onApply, onLater, onClose }: {
  lib: UpdateTarget; doc: MoqliDocument; ck: CanvasKit; images: Map<string, Uint8Array>;
  /** festgehaltene Versionen anderer Bibliotheken (Ketten) */
  pinned: Record<string, number>;
  /** Übernehmen möglich (Bearbeiten an) */
  editable: boolean;
  /** Bearbeiten einschalten (wer darf, aber gerade nur ansieht) */
  onStartEdit?: (() => void) | undefined;
  /** Übernahme schreiben – ein Rückgängig-Schritt */
  onApply(snap: LibrarySnapshot, skip: LibraryRefreshSkip, info: { all: boolean; count: number }): void;
  onLater(): void;
  onClose(): void;
}) {
  const [data, setData] = useState<{ next: LibrarySnapshot; prev?: LibrarySnapshot }>();
  const [error, setError] = useState<string>();
  const from = useMemo(() => libraryUsage(doc).get(lib.id)?.version, [doc, lib.id]);
  useEffect(() => {
    let off = false;
    void (async () => {
      try {
        const next = await api.librarySnapshot(lib.id, lib.version);
        const prev = from ? await api.librarySnapshot(lib.id, from).catch(() => undefined) : undefined;
        if (!off) setData({ next, ...(prev ? { prev } : {}) });
      } catch (e) { if (!off) setError((e as Error).message); }
    })();
    return () => { off = true; };
  }, [lib.id, lib.version, from]);

  const entries = useMemo(() => (data ? updateEntries(doc, data.next, data.prev) : []), [doc, data]);
  const [checked, setChecked] = useState<Set<string>>();
  useEffect(() => { if (data) setChecked(new Set(entries.filter((e) => e.change === "changed").map((e) => e.id))); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Stand nach vollständiger Übernahme – für die Nachher-Ansicht */
  const after = useMemo(() => (data ? withBoundValues(withLibraryImport(doc, refreshFromLibrary(doc, data.next, { pinned }))) : undefined), [doc, data, pinned]);
  const ctxs = useRenderContexts(ck, doc, after, images);

  const sel = checked ?? new Set<string>();
  const changeable = entries.filter((e) => e.change === "changed");
  const skip = skipFor(entries, sel);
  const forced = useMemo(() => {
    if (!data || !checked) return [];
    return forcedEntries(entries, skip, refreshFromLibrary(doc, data.next, { pinned, skip }));
  }, [data, checked]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = (all: boolean) => {
    if (!data) return;
    onApply(data.next, all ? {} : skip, { all, count: all ? changeable.length : sel.size });
  };
  const toggle = (id: string, on: boolean) => setChecked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const toggleKind = (k: UpdateKind, on: boolean) => setChecked((s) => {
    const n = new Set(s);
    for (const e of changeable) if (e.kind === k) { if (on) n.add(e.id); else n.delete(e.id); }
    return n;
  });

  const groups = (["component", "style", "variable"] as const).map((k) => [k, entries.filter((e) => e.kind === k)] as const).filter(([, l]) => l.length);
  return (
    <Modal title={`Updates aus „${lib.name}“`} onClose={onClose} wide bodyClassName="libupd">
      {error ? <p className="error">{error}</p> : !data || !checked ? <Spinner size="small" /> : <>
        <p className="muted small">
          Version {from ?? "?"} → {data.next.version}{data.next.description ? ` – ${data.next.description}` : ""}
          {!data.prev && from ? " · Die bisher übernommene Version ist nicht mehr abrufbar; alle älteren Einträge werden angeboten." : ""}
        </p>
        {!editable && (
          <p className="hint libupd-readonly">
            Nur Ansicht: Sie sehen, was sich ändert, können die Updates aber nicht übernehmen.{" "}
            {onStartEdit ? <>Zum Übernehmen <button type="button" className="link" onClick={onStartEdit}>Bearbeiten einschalten</button>.</> : "Übernehmen kann, wer diese Datei bearbeiten darf."}
          </p>
        )}
        {!entries.length && <p className="hint">Die neue Version ändert nichts, was diese Datei verwendet. Übernehmen hebt nur die Versionsangabe an.</p>}
        {groups.map(([k, list]) => {
          const can = list.filter((e) => e.change === "changed");
          const on = can.filter((e) => sel.has(e.id)).length;
          return (
            <section key={k} className="libupd-group">
              <h4>
                <Checkbox size="medium" disabled={!editable || !can.length} checked={on === 0 ? false : on === can.length ? true : "mixed"}
                  onChange={(_, d) => toggleKind(k, d.checked === true)} label={`${KIND_LABEL[k]} (${list.length})`} />
              </h4>
              <ul className="libupd-list">
                {list.map((e) => (
                  <li key={e.id} className={e.change === "removed" ? "removed" : ""}>
                    <Checkbox disabled={!editable || e.change === "removed"} checked={e.change === "changed" && sel.has(e.id)}
                      onChange={(_, d) => toggle(e.id, d.checked === true)} aria-label={`${e.name} übernehmen`} />
                    <div className="libupd-name">
                      <strong>{e.name}</strong>
                      <small className="muted">
                        {e.change === "removed" ? "in der neuen Version entfernt – bleibt als Kopie, bekommt keine Updates mehr" : `v${e.from} → v${data.next.version}`}
                      </small>
                      {e.breaking && e.change !== "removed" && <Badge size="small" color="danger" appearance="tint">{e.breaking}</Badge>}
                      {e.deprecated !== undefined && <Badge size="small" color="warning" appearance="tint">veraltet{e.deprecated ? `: ${e.deprecated}` : ""}</Badge>}
                    </div>
                    <div className="libupd-compare">
                      <Preview entry={e} doc={doc} ctx={ctxs.before} label="Vorher" />
                      <span className="libupd-arrow" aria-hidden>→</span>
                      {e.change === "removed" ? <span className="libupd-pane muted small">—</span> : after && <Preview entry={e} doc={after} ctx={ctxs.after} label="Nachher" />}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {forced.length > 0 && (
          <p className="hint">Kommt trotzdem mit, weil eine übernommene Komponente es braucht: {forced.map((e) => `„${e.name}“`).join(", ")}.</p>
        )}
        <div className="row-actions libupd-actions">
          <Button appearance="primary" disabled={!editable} onClick={() => apply(true)}>Alle übernehmen</Button>
          <Button disabled={!editable || !changeable.length || sel.size === changeable.length || !sel.size} onClick={() => apply(false)}>
            Ausgewählte übernehmen{sel.size && sel.size < changeable.length ? ` (${sel.size})` : ""}
          </Button>
          <Button appearance="subtle" onClick={onLater} title={`Hinweis erst wieder bei einer Version nach v${data.next.version}`}>Später</Button>
        </div>
        {editable && <p className="hint">Übernehmen ist ein Schritt – ⌘Z macht ihn rückgängig. Nicht gewählte Einträge bleiben auf ihrer Version; der Hinweis bleibt, bis alles übernommen ist.</p>}
      </>}
    </Modal>
  );
}

/** Zeichenkontexte für Vorher (aktueller Stand) und Nachher (Stand nach Übernahme) */
function useRenderContexts(ck: CanvasKit, before: MoqliDocument, after: MoqliDocument | undefined, images: Map<string, Uint8Array>) {
  const b = useMemo(() => createContext(ck, before, images), [ck, before, images]);
  const a = useMemo(() => (after ? createContext(ck, after, images) : undefined), [ck, after, images]);
  useEffect(() => () => disposeContext(b), [b]);
  useEffect(() => () => { if (a) disposeContext(a); }, [a]);
  return { before: b, after: a };
}

function Preview({ entry, doc, ctx, label }: { entry: UpdateEntry; doc: MoqliDocument; ctx: RenderContext | undefined; label: string }) {
  if (entry.kind === "component") return <span className="libupd-pane" title={label}>{ctx ? <Thumb ctx={ctx} id={entry.localId} /> : null}</span>;
  if (entry.kind === "style") { const s = doc.styles?.[entry.localId]; return <span className="libupd-pane" title={label}>{s ? <StyleSample style={s} /> : <span className="muted small">—</span>}</span>; }
  const v = doc.variables[entry.localId];
  return (
    <span className="libupd-pane libupd-values" title={label}>
      {v ? variableValues(doc, v).map((m) => (
        <span key={m.mode} className="libupd-value"><small className="muted">{m.mode}</small>{m.color && <i className="libupd-swatch" style={{ background: m.color }} />}<span>{m.text}</span></span>
      )) : <span className="muted small">—</span>}
    </span>
  );
}

const TW = 96, TH = 56;

/** Miniatur einer Komponente (bei Sets: das Set mit allen Varianten) */
function Thumb({ ctx, id }: { ctx: RenderContext; id: string }) {
  const [url, setUrl] = useState<string>();
  const urlRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const node = ctx.doc.nodes[id];
    const pageId = node ? pageOf(ctx.doc, id) : undefined;
    if (!node || !pageId) { setUrl(undefined); return; }
    let cancelled = false;
    const t = setTimeout(() => {
      if (cancelled) return;
      try {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const scale = Math.min((TW * dpr) / Math.max(1, node.size.x), (TH * dpr) / Math.max(1, node.size.y), 2 * dpr);
        const png = renderToPng(ctx, { pageId, nodeId: id, region: { x: 0, y: 0, width: node.size.x, height: node.size.y }, scale, background: null });
        const next = URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" }));
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = next;
        setUrl(next);
      } catch { /* ohne Vorschau */ }
    }, 0);
    return () => { cancelled = true; clearTimeout(t); };
  }, [ctx, id]);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);
  return url ? <img className="libupd-thumb" src={url} alt="" draggable={false} /> : <span className="libupd-thumb" />;
}

/** Stil als Farbfeld, Schriftprobe oder kurze Beschreibung */
function StyleSample({ style }: { style: Style }) {
  if (style.type === "paint") {
    const ps = (style.paints ?? []).filter((p) => p.visible !== false);
    return (
      <span className="libupd-paints">
        {ps.map((p, i) => p.type === "solid"
          ? <i key={i} className="libupd-swatch big" style={{ background: cssColor({ ...p.color, a: (p.color.a ?? 1) * (p.opacity ?? 1) }) }} title={cssColor(p.color).toUpperCase()} />
          : <i key={i} className="libupd-swatch big gradient" title={p.type} />)}
        <small>{ps.length === 1 && ps[0]!.type === "solid" ? cssColor(ps[0]!.color).toUpperCase() : `${ps.length} Füllungen`}</small>
      </span>
    );
  }
  if (style.type === "text" && style.text) {
    const t = style.text;
    const lh = t.lineHeight.unit === "auto" ? "auto" : t.lineHeight.unit === "percent" ? `${t.lineHeight.value}%` : `${t.lineHeight.value}`;
    return (
      <span className="libupd-text">
        <span style={{ fontFamily: `"${t.fontFamily}"`, fontWeight: t.fontWeight ?? 400, fontSize: Math.min(28, Math.max(10, t.fontSize)) }}>Ag</span>
        <small className="muted">{t.fontFamily} {t.fontStyle} · {t.fontSize}/{lh}</small>
      </span>
    );
  }
  if (style.type === "effect") {
    return <small>{(style.effects ?? []).map((e) => (e.type === "drop-shadow" || e.type === "inner-shadow" ? `${e.type === "drop-shadow" ? "Schatten" : "Innenschatten"} ${e.offset.x}/${e.offset.y} · ${e.radius}` : e.type === "layer-blur" || e.type === "background-blur" ? `${e.type === "layer-blur" ? "Unschärfe" : "Hintergrundunschärfe"} ${e.radius}` : "Rauschen")).join(", ") || "keine Effekte"}</small>;
  }
  return <small>{style.grids?.length ?? 0} Raster</small>;
}
