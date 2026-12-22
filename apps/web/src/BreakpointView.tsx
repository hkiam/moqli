/**
 * Breakpoint-Ansicht: einen Frame in mehreren Breiten nebeneinander, mit nachgerechneten Constraints, Auto Layout
 * und neu gesetzten Texten. Überläufe, die es in der Ausgangsbreite nicht gibt, sind markiert und aufgelistet.
 *
 * Mit einer Collection „Breite“ (Breakpoints als Mode) nimmt jede Breite die Werte ihres Breakpoints an. Beim
 * Bearbeiten lassen sich Werte einer gewählten Ebene je Breakpoint ändern (Sichtbarkeit, Schrift, Abstände, Größe);
 * sie landen als Variablen dieser Collection, gebunden an die Ebene.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { CanvasKit } from "canvaskit-wasm";
import { DEVICE_PROFILES, breakpointCollections, breakpointDocument, breakpointList, buildChildIndex, clearBreakpointValue, createBreakpointCollection, fieldValue, resolveTree, responsiveVariable, RESPONSIVE_LABEL, setBreakpointValue, type BreakpointEdit, type BreakpointIssue, type BreakpointTextLayouter, type Color, type MoqliDocument, type Node, type ResolvedNode, type ResponsiveField, type VariableCollection } from "@moqli/model";
import type { RenderContext } from "@moqli/render";
import { layoutText } from "@moqli/text";
import { Button, Checkbox, Input, Select, Spinner } from "@fluentui/react-components";
import { ArrowResetRegular, DismissRegular, PhoneLaptopRegular, WarningRegular } from "@fluentui/react-icons";
import { newId } from "./editing.ts";
import { CanvasView, createViewStore, type CanvasHandle, type Marker, type ViewStore } from "./CanvasView.tsx";
import { buildPageScene, type PageScene } from "./scene.ts";
import type { FontService } from "./fonts.ts";

const STORE_KEY = "moqli.breakpoints";

/** Textgrößen wie die Systemeinstellungen (iOS Dynamic Type bis AX, Android bis 200 %) */
const TEXT_SCALES: [number, string][] = [[1, "Text 100 %"], [1.18, "Text groß (118 %)"], [1.35, "Text sehr groß (135 %)"], [1.65, "Text XXL (165 %)"], [2, "Text 200 %"]];

/** Breitengruppen aus den Geräteprofilen */
const DEVICE_SETS = [
  { name: "Telefone", widths: [...new Set(DEVICE_PROFILES.filter((p) => p.group === "phone").map((p) => p.width))].sort((a, b) => a - b).slice(0, 6) },
  { name: "Tablets hoch und quer", widths: [744, 820, 1032, 1180] },
  { name: "Telefon, Tablet, Laptop", widths: [393, 820, 1280] },
  { name: "Laptops und Desktop", widths: [1280, 1366, 1440, 1920] },
];
const DEFAULT_WIDTHS = "375 768 1280";

export const ISSUE_LABEL: Record<BreakpointIssue["kind"], string> = {
  "overflow-x": "ragt seitlich heraus",
  "overflow-y": "ragt unten heraus",
  "text-clipped": "Text abgeschnitten",
  "missing-glyphs": "Zeichen fehlen in der Schrift",
};

/** „375, 768 1280px“ → [375, 768, 1280]; ungültige Angaben fallen weg, höchstens 8 Breiten */
export function parseWidths(text: string): number[] {
  const out: number[] = [];
  for (const p of text.split(/[\s,;]+/)) {
    const v = Number(p.replace(/px$/i, "").replace(",", "."));
    if (Number.isFinite(v) && v >= 40 && v <= 10000 && !out.includes(Math.round(v))) out.push(Math.round(v));
  }
  return out.slice(0, 8);
}

/** Schriften aller Texte im Frame laden, dann synchron setzen */
export async function layouter(fonts: FontService | undefined, doc: MoqliDocument, frameId: string, children: Map<string, Node[]>): Promise<BreakpointTextLayouter | undefined> {
  if (!fonts) return undefined;
  const want = new Map<string, [string, string, number | undefined]>();
  const walk = (r: ResolvedNode) => {
    const t = r.node.text;
    if (t) for (const s of [t.style, ...(t.runs ?? []).map((x) => x.style)]) if (s?.fontFamily) want.set(`${s.fontFamily}|${s.fontStyle}|${s.fontWeight ?? ""}`, [s.fontFamily, s.fontStyle ?? "Regular", s.fontWeight]);
    r.children.forEach(walk);
  };
  const tree = resolveTree(doc, frameId, { children });
  if (tree) walk(tree);
  await Promise.all([...want.values()].map(([f, s, w]) => fonts.ensure(f, s, w).catch(() => fonts.ensure(fonts.lib.fallbackFamily, "Regular").catch(() => {}))));
  return (node) => {
    if (!node.text) return undefined;
    try {
      const r = layoutText(fonts.lib, node.text, node.size, doc.paths);
      const contentHeight = node.text.autoResize === "none" ? layoutText(fonts.lib, { ...node.text, autoResize: "height" }, node.size, doc.paths).size.y : r.size.y;
      return { size: r.size, derived: r.derived, paths: r.paths, contentHeight, missing: r.missing };
    } catch { return undefined; }
  };
}

/** Name für einen Breakpoint nach seiner Mindestbreite */
export function breakpointName(minWidth: number): string {
  return minWidth < 600 ? "Mobil" : minWidth < 1024 ? "Tablet" : minWidth < 1600 ? "Desktop" : "Breit";
}

/** Breakpoints aus Breiten: die kleinste gilt ab 0, die anderen ab ihrer Breite; gleiche Namen bekommen die Breite */
export function pointsFromWidths(widths: number[]): { name: string; minWidth: number }[] {
  const sorted = [...new Set(widths)].sort((a, b) => a - b);
  const pts = sorted.map((w, i) => ({ name: breakpointName(w), minWidth: i === 0 ? 0 : w }));
  return pts.map((p, i) => (pts.filter((q) => q.name === p.name).length > 1 ? { ...p, name: `${p.name} ${sorted[i]}` } : p));
}

/** Felder, die an dieser Ebene je Breakpoint gesetzt werden können */
function editableFields(n: Node, root: boolean): ResponsiveField[] {
  const out: ResponsiveField[] = [];
  if (!root) out.push("visible");
  if (n.text) out.push("fontSize", "lineHeight", "letterSpacing");
  if (n.autoLayout) out.push("spacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft");
  if (!root) out.push("width", "height");
  if (n.type !== "text" && n.type !== "group") out.push("radius");
  out.push("opacity");
  return out;
}

export function BreakpointView({ ck, ctx, doc, frameId, background, fonts, onClose, onWrite }: {
  ck: CanvasKit; ctx: RenderContext; doc: MoqliDocument; frameId: string; background: Color;
  fonts: FontService | undefined; onClose(): void;
  /** Bearbeiten: Variablen/Collections schreiben und die Ebene `nodeId` ändern */
  onWrite?(nodeId: string | undefined, edit: BreakpointEdit): void;
}) {
  const [text, setText] = useState(() => { try { return localStorage.getItem(STORE_KEY) ?? DEFAULT_WIDTHS; } catch { return DEFAULT_WIDTHS; } });
  // Erst nach kurzer Tipp-Pause neu rechnen (große Frames brauchen einige Millisekunden)
  const [applied, setApplied] = useState(text);
  useEffect(() => { const t = setTimeout(() => setApplied(text), 350); return () => clearTimeout(t); }, [text]);
  const frame = doc.nodes[frameId];
  // Ausgangsbreite immer zuerst, dann die gewünschten Breiten aufsteigend
  const widths = useMemo(() => {
    const own = Math.round(frame?.size.x ?? 0);
    return [own, ...parseWidths(applied).filter((w) => w !== own).sort((a, b) => a - b)];
  }, [applied, frame?.size.x]);
  useEffect(() => { try { localStorage.setItem(STORE_KEY, text); } catch { /* ohne Speicher */ } }, [text]);

  const [scale, setScale] = useState(1);
  const [result, setResult] = useState<{ scene: PageScene; bp: NonNullable<ReturnType<typeof breakpointDocument>> }>();
  const [busy, setBusy] = useState(true);
  const children = useMemo(() => buildChildIndex(doc), [doc]);
  useEffect(() => {
    let off = false;
    setBusy(true);
    void (async () => {
      const lay = await layouter(fonts, doc, frameId, children);
      if (off) return;
      const t0 = performance.now();
      const bp = breakpointDocument(doc, frameId, widths, lay, children, { textScale: scale });
      if (!bp || off) { setBusy(false); return; }
      const scene = buildPageScene({ ...ctx, doc: bp.doc, children: buildChildIndex(bp.doc) }, bp.pageId);
      console.info(`Breakpoints: ${widths.join("/")} px in ${Math.round(performance.now() - t0)} ms`);
      setResult((old) => { old?.scene.dispose(); return { scene, bp }; });
      setBusy(false);
    })();
    return () => { off = true; };
  }, [doc, frameId, widths, fonts, ctx, children, scale]);
  useEffect(() => () => setResult((old) => { old?.scene.dispose(); return undefined; }), []);

  const store = useMemo(createViewStore, []);
  const canvas = useRef<CanvasHandle>(null);
  const [active, setActive] = useState<string>();
  const markers = useMemo<Marker[]>(() => {
    if (!result) return [];
    return result.bp.frames.flatMap((f) => f.issues.map((i) => ({ bounds: { x: f.x + i.box.x, y: i.box.y, w: Math.max(1, i.box.w), h: Math.max(1, i.box.h) }, kind: "warning" as const, label: ISSUE_LABEL[i.kind] })));
  }, [result]);
  const total = result?.bp.frames.reduce((s, f) => s + f.issues.length, 0) ?? 0;
  const collection: VariableCollection | undefined = useMemo(() => breakpointCollections(doc)[0], [doc]);
  const createCollection = () => onWrite?.(undefined, { collections: (() => { const c = createBreakpointCollection(pointsFromWidths(widths), () => `vm:${newId()}`, { designWidth: frame?.size.x }); c.id = `vc:${newId()}`; return { [c.id]: c }; })() });
  const useBreakpoints = () => { if (collection) setText(breakpointList(collection).map((b, i, a) => (b.minWidth > 0 ? b.minWidth : Math.min(375, (a[i + 1]?.minWidth ?? 376) - 1))).join(" ")); };

  const rootRef = useRef<HTMLElement>(null);
  // Esc schließt zuerst die Werte der gewählten Ebene, dann die Ansicht
  useEscapeClose(rootRef, () => (active ? setActive(undefined) : onClose()));
  return (
    <section className="breakpoints" ref={rootRef} aria-label="Breakpoints">
      <div className="bp-bar">
        <strong>Breakpoints</strong>
        <span className="muted">{frame?.name}</span>
        <label className="bp-widths">Breiten
          <Input size="small" value={text} onChange={(_, d) => setText(d.value)} aria-label="Breiten in Pixeln" title="Breiten in px, z. B. 375 768 1280" />
        </label>
        <Select size="small" value="" aria-label="Breiten aus Geräten" title="Breiten typischer Geräte übernehmen" onChange={(_, d) => { const g = DEVICE_SETS.find((x) => x.name === d.value); if (g) setText(g.widths.join(" ")); }}>
          <option value="">Geräte …</option>
          {DEVICE_SETS.map((g) => <option key={g.name} value={g.name}>{g.name} ({g.widths.join(", ")})</option>)}
        </Select>
        <Select size="small" value={String(scale)} aria-label="Textgröße" title="Größere Systemschrift (Dynamic Type, Android-Schriftgröße): abgeschnittene Texte und Überläufe finden" onChange={(_, d) => setScale(Number(d.value))}>
          {TEXT_SCALES.map(([v, l]) => <option key={v} value={String(v)}>{l}</option>)}
        </Select>
        {busy ? <Spinner size="extra-tiny" /> : <span className={total ? "bp-count warn" : "bp-count"}>{total ? `${total} ${total === 1 ? "Überlauf" : "Überläufe"}` : "Keine Überläufe"}</span>}
        {collection ? (
          <span className="bp-mode" title={`Mode „${collection.name}“: ${breakpointList(collection).map((b) => `${b.name} ab ${b.minWidth} px`).join(", ")}. Ebene wählen, um Werte je Breakpoint zu ändern.`}>
            <PhoneLaptopRegular /> <span className="bp-mode-list">{breakpointList(collection).map((b) => `${b.name} ${b.minWidth}`).join(" · ")}</span>
            <Button size="small" appearance="subtle" onClick={useBreakpoints} title="Breiten der Breakpoints in die Ansicht übernehmen">Übernehmen</Button>
          </span>
        ) : onWrite && (
          <Button size="small" appearance="subtle" icon={<PhoneLaptopRegular />} onClick={createCollection} title="Collection „Breite“ mit einem Mode je Breite anlegen – danach lassen sich Werte je Breakpoint ändern">Breakpoints als Mode anlegen</Button>
        )}
        <div className="spacer" />
        <Button size="small" appearance="subtle" icon={<DismissRegular />} onClick={onClose}>Schließen</Button>
      </div>
      <div className="bp-stage">
        {result && (
          <CanvasView ref={canvas} ck={ck} scene={result.scene} background={background} selected={active} onSelect={(a) => setActive(a)} viewStore={store} markers={markers} fitKey={frameId}>
            <FrameLabels store={store} frames={result.bp.frames.map((f, i) => ({ ...f, label: `${f.width} × ${Math.round(f.height)}${f.modes?.length ? ` · ${f.modes.map((m) => m.name).join(", ")}` : ""}${i === 0 ? " (Original)" : ""}` }))} />
          </CanvasView>
        )}
        {result && total > 0 && (
          <ul className="bp-issues" aria-label="Überläufe">
            {result.bp.frames.map((f) => f.issues.map((i, k) => (
              <li key={`${f.rootId}-${k}`}>
                <button onClick={() => { const id = `${f.rootId.split(":")[0]}:${i.address}`; setActive(id); const m = 160; canvas.current?.fit({ x: f.x + i.box.x - m, y: i.box.y - m, w: i.box.w + 2 * m, h: i.box.h + 2 * m }); }}>
                  <WarningRegular /> <b>{f.width} px</b> {i.name} – {ISSUE_LABEL[i.kind]}
                </button>
              </li>
            )))}
          </ul>
        )}
        {result && active && collection && (
          <BreakpointFields doc={doc} bp={result.bp} id={active} collection={collection} rootId={frameId} onWrite={onWrite} onClose={() => setActive(undefined)} />
        )}
      </div>
    </section>
  );
}

/** Werte der gewählten Ebene im Breakpoint ihrer Kopie */
function BreakpointFields({ doc, bp, id, collection, rootId, onWrite, onClose }: {
  doc: MoqliDocument; bp: NonNullable<ReturnType<typeof breakpointDocument>>; id: string; collection: VariableCollection; rootId: string;
  onWrite?(nodeId: string | undefined, edit: BreakpointEdit): void; onClose(): void;
}) {
  const idx = Number(/^bp(\d+):/.exec(id)?.[1] ?? 0) - 1;
  const frame = bp.frames[idx];
  const copy = bp.doc.nodes[id];
  const address = bp.original(id);
  const mode = frame?.modes?.find((m) => m.collectionId === collection.id);
  if (!frame || !copy || !mode) return null;
  const inInstance = address.includes(";");
  const orig = doc.nodes[address];
  const fields = editableFields(copy, address === rootId);
  const write = (field: ResponsiveField, value: number | boolean) => {
    if (!onWrite || !orig) return;
    const e = setBreakpointValue(doc, address, field, collection.id, mode.modeId, value, () => `v:${newId()}`);
    if (typeof e !== "string") onWrite(address, e);
  };
  const reset = (field: ResponsiveField) => {
    if (!onWrite) return;
    const e = clearBreakpointValue(doc, address, field, collection.id);
    if (typeof e !== "string") onWrite(address, e);
  };
  return (
    <aside className="bp-edit" aria-label="Werte je Breakpoint">
      <header>
        <strong>{copy.name}</strong>
        <span className="muted">{mode.name} · {frame.width} px</span>
        <Button size="small" appearance="subtle" icon={<DismissRegular />} aria-label="Schließen" onClick={onClose} />
      </header>
      {inInstance ? <p className="muted">Ebene in einer Instanz – Werte je Breakpoint in der Komponente festlegen.</p>
        : !onWrite ? <p className="muted">Zum Ändern „Bearbeiten“ wählen.</p> : null}
      <table>
        <tbody>
          {fields.map((f) => {
            const bound = orig ? !!responsiveVariable(doc, orig, f, collection.id) : false;
            const v = fieldValue(copy, f);
            if (v === undefined) return null;
            const ro = !onWrite || inInstance || !orig;
            return (
              <tr key={f} className={bound ? "bound" : ""}>
                <th>{RESPONSIVE_LABEL[f]}</th>
                <td>
                  {f === "visible"
                    ? <Checkbox checked={!!v} disabled={ro} onChange={(_, d) => write(f, !!d.checked)} aria-label={`${RESPONSIVE_LABEL[f]} bei ${mode.name}`} />
                    : <NumberCell value={v as number} disabled={ro} label={`${RESPONSIVE_LABEL[f]} bei ${mode.name}`} onCommit={(x) => write(f, x)} />}
                </td>
                <td>{bound && <Button size="small" appearance="subtle" icon={<ArrowResetRegular />} disabled={ro} title="Für alle Breakpoints gleich (Bindung lösen)" aria-label={`${RESPONSIVE_LABEL[f]} für alle Breakpoints gleich`} onClick={() => reset(f)} />}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted small">Markierte Werte unterscheiden sich je Breakpoint ({collection.name}).</p>
    </aside>
  );
}

function NumberCell({ value, disabled, label, onCommit }: { value: number; disabled: boolean; label: string; onCommit(v: number): void }) {
  const shown = String(Math.round(value * 100) / 100);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => { const v = Number(text.replace(",", ".")); if (Number.isFinite(v) && String(v) !== shown) onCommit(v); else setText(shown); };
  return <Input size="small" value={text} disabled={disabled} aria-label={label} style={{ width: 72 }} onChange={(_, d) => setText(d.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />;
}

/** Beschriftung über jeder Kopie */
/**
 * Esc beendet eine Vorschau-Ansicht (Breakpoints, Sprachvorschau, Stress-Vorschau), solange kein Dialog, Menü oder
 * Eingabefeld außerhalb der Ansicht die Taste braucht.
 */
export function useEscapeClose(root: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target instanceof Element ? e.target : undefined;
      if (t?.closest("[role=dialog], [role=menu], [role=listbox], [role=alertdialog]")) return;
      const editable = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);
      if (editable && !root.current?.contains(t)) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [root]);
}

export function FrameLabels({ store, frames }: { store: ViewStore; frames: { label: string; x: number; width?: number; issues: unknown[] }[] }) {
  const v = useSyncExternalStore(store.subscribe, store.get);
  return (
    <div className="pins" aria-hidden>
      {frames.map((f, i) => (
        <div key={i} className="bp-label" style={{ transform: `translate(${(f.x - v.x) * v.zoom}px, ${(0 - v.y) * v.zoom - 22}px)`, ...(f.width ? { maxWidth: Math.max(24, f.width * v.zoom) } : {}) }} title={f.label}>
          {f.label}{f.issues.length ? ` · ${f.issues.length} ⚠` : ""}
        </div>
      ))}
    </div>
  );
}
