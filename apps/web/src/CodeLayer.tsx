/**
 * Code-Ebenen: eine Ebene, an deren Stelle eine React-Komponente läuft (TSX mit `export default`).
 * - CodeFrame: der abgeschottete Rahmen (iframe-srcdoc mit `sandbox="allow-scripts"`, eigene leere Herkunft – der Code
 *   sieht weder Moqli noch Cookies); Quelltext, CSS und Props gehen per postMessage hinein, Fehler kommen zurück.
 * - CodeLayerSection: Abschnitt im Inspektor (umwandeln, bearbeiten, ausprobieren, entfernen).
 * - CodeEditorDialog: Quelltext, CSS und Props mit Live-Vorschau in Ebenengröße.
 * - CodeLayersOverlay: laufende Code-Ebenen über der Zeichenfläche (an Ansicht und Zoom ausgerichtet).
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Tab, TabList, Textarea, Tooltip } from "@fluentui/react-components";
import { AddRegular, CodeRegular, DeleteRegular, DismissRegular, HandRightRegular, LayerDiagonalSparkleRegular } from "@fluentui/react-icons";
import { backdropOf, codeLayerFromDesign, codeLayerOf, colorToCss } from "@moqli/io-code";
import { derivedValue, type CodeChatMessage, type CodeLayer, type Matrix, type MoqliDocument, type Node } from "@moqli/model";
import { CodeChat, CodeRepoForm } from "./CodeChat.tsx";
import type { ViewStore } from "./CanvasView.tsx";
import type { DomBox } from "./codeextract.ts";

export type CodeStatus = { ok: true } | { ok: false; message: string };
type Props = NonNullable<CodeLayer["props"]>;

/** Laufzeit (React + sucrase, von scripts/build-code-runtime.mjs gebaut) – einmal laden, dann in jeden Rahmen einbetten */
let runtime: Promise<string> | undefined;
function frameDocument(): Promise<string> {
  runtime ??= fetch(`${import.meta.env.BASE_URL}code-runtime.js`).then(async (r) => {
    if (!r.ok) throw new Error(`Laufzeit der Code-Ebenen fehlt (${r.status})`);
    const js = (await r.text()).replace(/<\/script/gi, "<\\/script");
    return `<!doctype html><html lang="de"><head><meta charset="utf-8"><style>html, body, #root { margin: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: Inter, system-ui, sans-serif; } *, *::before, *::after { box-sizing: border-box; }</style><style id="user-css"></style></head><body><div id="root"></div><script>${js}</script></body></html>`;
  }).catch((e: unknown) => { runtime = undefined; throw e; });
  return runtime;
}
/** Ebenen, die Code-Ebenen werden können */
export const CODE_LAYER_TYPES = new Set<Node["type"]>(["frame", "component", "rectangle"]);
/** Höchstzahl gleichzeitig laufender Code-Ebenen auf der Zeichenfläche */
const MAX_LIVE = 24;

/** Laufende Rahmen der Zeichenfläche nach Adresse (für „Designs extrahieren“ aus dem aktuellen Zustand) */
const runningFrames = new Map<string, HTMLIFrameElement>();
let snapSeq = 0;

/** Gemessenes DOM eines laufenden Rahmens anfordern */
function askSnapshot(frame: HTMLIFrameElement, timeoutMs = 4000): Promise<DomBox> {
  return new Promise((resolve, reject) => {
    const id = `s${++snapSeq}`;
    const done = (fn: () => void) => { clearTimeout(timer); window.removeEventListener("message", on); fn(); };
    const on = (e: MessageEvent) => {
      const d = e.data as { type?: string; id?: string; tree?: DomBox; error?: string };
      if (e.source !== frame.contentWindow || d?.type !== "moqli-code:snapshot" || d.id !== id) return;
      done(() => (d.tree ? resolve(d.tree) : reject(new Error(d.error ?? "Die Komponente hat nichts gerendert."))));
    };
    const timer = setTimeout(() => done(() => reject(new Error("Die Code-Ebene antwortet nicht."))), timeoutMs);
    window.addEventListener("message", on);
    frame.contentWindow?.postMessage({ type: "moqli-code:snapshot", id }, "*");
  });
}

/**
 * DOM einer Code-Ebene messen: aus dem laufenden Rahmen auf der Zeichenfläche (aktueller Zustand, z. B. nach
 * „Ausprobieren“), sonst in einem unsichtbaren Rahmen frisch gerendert.
 */
export async function snapshotCodeLayer(address: string, code: CodeLayer, width: number, height: number): Promise<DomBox> {
  const running = runningFrames.get(address);
  if (running?.isConnected) { try { return await askSnapshot(running); } catch { /* frisch rendern */ } }
  const html = await frameDocument();
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = `position:fixed;left:-20000px;top:0;width:${Math.max(1, width)}px;height:${Math.max(1, height)}px;border:0;pointer-events:none;`;
  try {
    const rendered = new Promise<void>((resolve, reject) => {
      const on = (e: MessageEvent) => {
        if (e.source !== frame.contentWindow) return;
        const d = e.data as { type?: string; message?: string };
        if (d?.type === "moqli-code:ready") frame.contentWindow!.postMessage({ type: "moqli-code:render", source: code.source, css: code.css, props: code.props ?? {} }, "*");
        else if (d?.type === "moqli-code:ok") { window.removeEventListener("message", on); resolve(); }
        else if (d?.type === "moqli-code:error") { window.removeEventListener("message", on); reject(new Error(d.message ?? "Fehler in der Komponente")); }
      };
      window.addEventListener("message", on);
      setTimeout(() => { window.removeEventListener("message", on); reject(new Error("Die Code-Ebene startet nicht.")); }, 8000);
    });
    frame.srcdoc = html;
    document.body.appendChild(frame);
    await rendered;
    // Effekte und Schriften ein paar Frames Zeit geben
    await new Promise((r) => setTimeout(r, 120));
    return await askSnapshot(frame);
  } finally { frame.remove(); }
}

export function CodeFrame({ code, width, height, interactive = true, onStatus, title = "Code-Ebene", snapshotKey }: {
  code: CodeLayer; width: number; height: number; interactive?: boolean; onStatus?: (s: CodeStatus) => void; title?: string;
  /** Adresse der Ebene: der Rahmen kann dann für „Designs extrahieren“ gemessen werden */
  snapshotKey?: string;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const ready = useRef(false);
  const latest = useRef(code);
  latest.current = code;
  const status = useRef(onStatus);
  status.current = onStatus;
  const send = () => {
    const c = latest.current;
    ref.current?.contentWindow?.postMessage({ type: "moqli-code:render", source: c.source, css: c.css, props: c.props ?? {} }, "*");
  };
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (!ref.current || e.source !== ref.current.contentWindow) return;
      const d = e.data as { type?: string; message?: unknown };
      if (d?.type === "moqli-code:ready") { ready.current = true; send(); }
      else if (d?.type === "moqli-code:ok") status.current?.({ ok: true });
      else if (d?.type === "moqli-code:error") status.current?.({ ok: false, message: String(d.message) });
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, []);
  const propsKey = JSON.stringify(code.props ?? {});
  useEffect(() => { if (ready.current) send(); }, [code.source, code.css, propsKey]);
  // Rahmen als srcdoc: lädt nichts nach, läuft mit leerer Herkunft (sandbox ohne allow-same-origin)
  const [html, setHtml] = useState<string>();
  useEffect(() => {
    const f = ref.current;
    if (!snapshotKey || !f) return;
    runningFrames.set(snapshotKey, f);
    return () => { if (runningFrames.get(snapshotKey) === f) runningFrames.delete(snapshotKey); };
  }, [snapshotKey, html]);
  useEffect(() => {
    let off = false;
    frameDocument().then((h) => { if (!off) setHtml(h); }, (e: Error) => status.current?.({ ok: false, message: e.message }));
    return () => { off = true; };
  }, []);
  if (!html) return null;
  return (
    <iframe ref={ref} srcDoc={html} sandbox="allow-scripts" title={title} className="code-frame"
      style={{ width, height, pointerEvents: interactive ? "auto" : "none" }} />
  );
}

/** Props-Wert aus dem Eingabefeld: true/false und Zahlen werden zu ihrem Typ */
export function parsePropValue(s: string): string | number | boolean {
  const t = s.trim();
  if (t === "true") return true;
  if (t === "false") return false;
  if (t !== "" && /^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return s;
}

export function CodeEditorDialog({ node, code, onSave, onClose }: { node: Node; code: CodeLayer; onSave(c: CodeLayer): void; onClose(): void }) {
  const [source, setSource] = useState(code.source);
  const [css, setCss] = useState(code.css ?? "");
  const [props, setProps] = useState<[string, string][]>(Object.entries(code.props ?? {}).map(([k, v]) => [k, String(v)]));
  const [tab, setTab] = useState<"tsx" | "css" | "props">("tsx");
  const [preview, setPreview] = useState<CodeLayer>(code);
  const [status, setStatus] = useState<CodeStatus>();
  const current = useMemo((): CodeLayer => {
    const p: Props = {};
    for (const [k, v] of props) if (/^[A-Za-z_$][\w$]*$/.test(k)) p[k] = parsePropValue(v);
    return { source, ...(css.trim() || code.css !== undefined ? { css } : {}), ...(Object.keys(p).length ? { props: p } : {}), ...(code.repo ? { repo: code.repo } : {}) };
  }, [source, css, props, code.css, code.repo]);
  // Vorschau verzögert nachziehen, damit nicht jeder Tastendruck neu übersetzt
  useEffect(() => { const t = setTimeout(() => setPreview(current), 350); return () => clearTimeout(t); }, [current]);
  const w = Math.max(1, node.size.x), h = Math.max(1, node.size.y);
  const scale = Math.min(1, 380 / w, 420 / h);
  const badProp = props.some(([k]) => k && !/^[A-Za-z_$][\w$]*$/.test(k));

  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface className="modal code-dialog" onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}>
        <DialogBody>
          <DialogTitle action={<Button appearance="subtle" aria-label="Schließen" icon={<DismissRegular />} onClick={onClose} />}>Code-Ebene „{node.name}“</DialogTitle>
          <DialogContent className="code-editor">
            <div className="code-edit">
              <TabList size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as typeof tab)}>
                <Tab value="tsx">Komponente (TSX)</Tab><Tab value="css">CSS-Modul</Tab><Tab value="props">Props{props.length ? ` (${props.length})` : ""}</Tab>
              </TabList>
              {tab === "tsx" && <Textarea className="code-src" aria-label="Quelltext" value={source} spellCheck={false} onChange={(_, d) => setSource(d.value)}
                onKeyDown={(e) => { if (e.key === "Tab") { e.preventDefault(); const t = e.currentTarget, s = t.selectionStart; setSource(source.slice(0, s) + "  " + source.slice(t.selectionEnd)); requestAnimationFrame(() => t.setSelectionRange(s + 2, s + 2)); } }} />}
              {tab === "css" && <Textarea className="code-src" aria-label="CSS" value={css} spellCheck={false} onChange={(_, d) => setCss(d.value)} />}
              {tab === "props" && (
                <div className="code-props">
                  {props.map(([k, v], i) => (
                    <div key={i} className="code-prop-row">
                      <Input size="small" aria-label="Name" placeholder="name" value={k} onChange={(_, d) => setProps(props.map((p, j) => (j === i ? [d.value, p[1]] : p)))} />
                      <Input size="small" aria-label="Wert" placeholder="Wert" value={v} onChange={(_, d) => setProps(props.map((p, j) => (j === i ? [p[0], d.value] : p)))} />
                      <Button size="small" appearance="subtle" aria-label="Entfernen" icon={<DeleteRegular />} onClick={() => setProps(props.filter((_, j) => j !== i))} />
                    </div>
                  ))}
                  <Button size="small" icon={<AddRegular />} onClick={() => setProps([...props, ["", ""]])}>Prop</Button>
                  <p className="hint">Werte „true“, „false“ und Zahlen werden als solche übergeben.{badProp ? " Namen müssen gültige JavaScript-Bezeichner sein." : ""}</p>
                </div>
              )}
              <p className="hint">Erlaubte Importe: react, react-dom und ein CSS-Modul (Inhalt im Reiter CSS). Der Code läuft abgeschottet ohne Zugriff auf Moqli.</p>
            </div>
            <div className="code-preview">
              <div className="code-preview-head">Vorschau {Math.round(w)} × {Math.round(h)}{scale < 1 ? ` · ${Math.round(scale * 100)} %` : ""}
                {status && <Badge size="small" appearance="tint" color={status.ok ? "success" : "danger"}>{status.ok ? "läuft" : "Fehler"}</Badge>}</div>
              <div className="code-preview-box" style={{ width: w * scale, height: h * scale }}>
                <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0", width: w, height: h }}>
                  <CodeFrame code={preview} width={w} height={h} onStatus={setStatus} title="Vorschau der Code-Ebene" />
                </div>
              </div>
              {status && !status.ok && <pre className="code-error" role="alert">{status.message}</pre>}
            </div>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Abbrechen</Button>
            <Button appearance="primary" disabled={!source.trim()} onClick={() => { onSave(current); onClose(); }}>Übernehmen</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** Abschnitt im Inspektor (Bearbeitungsmodus) */
export function CodeLayerSection({ doc, node, address, interactive, onInteract, onChange, fileId, onChat, onExtract }: {
  doc: MoqliDocument; node: Node; address: string; interactive: boolean; onInteract(on: boolean): void; onChange?: (code: CodeLayer | undefined) => void;
  /** Chat je Code-Ebene (Welle 10.4): Datei und Speichern des Verlaufs an der Ebene (ohne Rückgängig) */
  fileId?: string; onChat?: (msgs: CodeChatMessage[]) => void;
  /** „Designs extrahieren“: bearbeitbare Ebenen aus der laufenden Komponente neben die Code-Ebene legen */
  onExtract?: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const inInstance = address.includes(";");
  const cl = codeLayerOf(doc, node);
  if (!cl && (inInstance || !CODE_LAYER_TYPES.has(node.type) || !onChange)) return null;
  const own = !!onChange && cl?.holder.id === node.id;
  return (
    <section className="code-layer-section">
      <h3>Code-Ebene</h3>
      {!cl && (
        <>
          <p className="hint">Ebene durch eine interaktive React-Komponente ersetzen. Der Quelltext entsteht aus dem Design; das Design bleibt als Vorschau.</p>
          <Button size="small" icon={<CodeRegular />} onClick={() => { onChange!(codeLayerFromDesign(doc, node.id)); setEditing(true); }}>In Code-Ebene umwandeln</Button>
        </>
      )}
      {cl && (
        <>
          {cl.holder.id !== node.id && <p className="hint">Code der Hauptkomponente „{cl.holder.name}“.</p>}
          <div className="code-actions">
            {own && <Button size="small" icon={<CodeRegular />} onClick={() => setEditing(true)}>Code bearbeiten</Button>}
            <Tooltip content={interactive ? "Zurück zum Auswählen und Verschieben (Esc)" : "Mit der laufenden Komponente auf der Zeichenfläche interagieren"} relationship="description">
              <Button size="small" appearance={interactive ? "primary" : "secondary"} icon={<HandRightRegular />} onClick={() => onInteract(!interactive)}>{interactive ? "Fertig" : "Ausprobieren"}</Button>
            </Tooltip>
            {onExtract && (
              <Tooltip content="Macht aus der laufenden Komponente bearbeitbare Ebenen (Frames, Texte, Rechtecke, Auto Layout) neben der Code-Ebene" relationship="description">
                <Button size="small" icon={<LayerDiagonalSparkleRegular />} disabled={extracting} onClick={() => { setExtracting(true); void onExtract().finally(() => setExtracting(false)); }}>{extracting ? "Extrahiere …" : "Designs extrahieren"}</Button>
              </Tooltip>
            )}
            {own && <Button size="small" appearance="subtle" icon={<DeleteRegular />} onClick={() => { onInteract(false); onChange!(undefined); }}>Entfernen</Button>}
          </div>
          {Object.keys(cl.code.props ?? {}).length > 0 && <div className="hint">Props: {Object.entries(cl.code.props!).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(", ")}</div>}
        </>
      )}
      {cl && own && fileId && onChat && (
        <>
          <CodeRepoForm fileId={fileId} code={cl.code} onSave={(c) => onChange!(c)} />
          <CodeChat fileId={fileId} node={node} code={cl.code} onChat={onChat} onApply={(c) => onChange!(c)} />
        </>
      )}
      {editing && cl && own && <CodeEditorDialog node={node} code={cl.code} onSave={(c) => onChange!(c)} onClose={() => setEditing(false)} />}
    </section>
  );
}

export interface LiveCodeLayer {
  address: string; world: Matrix; size: { x: number; y: number }; code: CodeLayer; cover: string; name: string;
  /** Flächen darüber gezeichneter Ebenen in Ebenenkoordinaten (werden aus dem Overlay ausgeschnitten) */
  holes?: { x0: number; y0: number; x1: number; y1: number }[];
}
type LayerHit = { address: string; node: Node; world: Matrix; bounds?: { x: number; y: number; w: number; h: number }; depth?: number };

/** Weltrechteck → achsenparalleles Rechteck in Ebenenkoordinaten */
export function toLocal(world: Matrix, b: { x: number; y: number; w: number; h: number }) {
  const [a, bb, c, d, e, f] = world;
  const det = a * d - bb * c || 1;
  const pts = [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => {
    const dx = x! - e, dy = y! - f;
    return [(d * dx - c * dy) / det, (-bb * dx + a * dy) / det] as const;
  });
  return { x0: Math.min(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])), x1: Math.max(...pts.map((p) => p[0])), y1: Math.max(...pts.map((p) => p[1])) };
}

/** Gibt es im Dokument überhaupt Code-Ebenen? (je Stand gemerkt, neu nur nach Änderungen an Code-Ebenen) */
const codeCache = new WeakMap<MoqliDocument, boolean>();
export const docHasCode = (doc: MoqliDocument): boolean =>
  derivedValue(codeCache, doc, (d) => Object.values(d.nodes).some((n) => !!n.code), { relevant: (a, b) => !!a?.code || !!b?.code });

/**
 * Code-Ebenen der Seite (sichtbare Treffer in Zeichenreihenfolge), höchstens MAX_LIVE. Mit `depth` und `bounds`
 * (Szene der Zeichenfläche) werden Nachfahren übersprungen und später gezeichnete, überlappende Ebenen als Löcher vermerkt.
 */
export function liveCodeLayers(doc: MoqliDocument, hits: Iterable<LayerHit>): LiveCodeLayer[] {
  // ohne Code-Ebenen in der Datei nicht alle Treffer der Seite durchgehen (große Seiten: je Änderung zig ms)
  if (!docHasCode(doc)) return [];
  const list = Array.isArray(hits) ? hits as LayerHit[] : [...hits];
  const out: LiveCodeLayer[] = [];
  for (let i = 0; i < list.length && out.length < MAX_LIVE; i++) {
    const h = list[i]!;
    const cl = h.node.code || h.node.type === "instance" ? codeLayerOf(doc, h.node) : undefined;
    if (!cl || !h.node.visible) continue;
    // Code-Ebenen in Code-Ebenen laufen im äußeren Code mit
    if (out.some((o) => h.address.startsWith(`${o.address};`))) continue;
    const layer: LiveCodeLayer = { address: h.address, world: h.world, size: h.node.size, code: cl.code, cover: colorToCss(backdropOf(doc, h.address.split(";")[0]!)), name: h.node.name };
    if (h.depth !== undefined && h.bounds) {
      let k = i + 1;
      while (k < list.length && (list[k]!.depth ?? 0) > h.depth) k++; // Nachfahren
      const next = k;
      const b = h.bounds, holes: NonNullable<LiveCodeLayer["holes"]> = [];
      for (; k < list.length && holes.length < 64; k++) {
        const o = list[k]!;
        if (!o.bounds || !o.node.visible || o.depth === undefined) continue;
        // nur Blätter und Ebenen mit eigener Füllung verdecken; Rahmen ohne Füllung lassen durchscheinen
        if (o.node.type === "page" || (o.node.type === "frame" || o.node.type === "group" || o.node.type === "section") && !o.node.fills.some((f) => f.visible)) continue;
        const ob = o.bounds;
        if (ob.x >= b.x + b.w || ob.x + ob.w <= b.x || ob.y >= b.y + b.h || ob.y + ob.h <= b.y) continue;
        holes.push(toLocal(h.world, ob));
      }
      if (holes.length) layer.holes = holes;
      i = next - 1;
    }
    out.push(layer);
  }
  return out;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
/** clip-path mit ausgeschnittenen Flächen (gerade-ungerade-Regel) */
export function holesClip(l: LiveCodeLayer): string | undefined {
  if (!l.holes?.length) return undefined;
  const rect = (x0: number, y0: number, x1: number, y1: number) => `M${r1(x0)} ${r1(y0)}H${r1(x1)}V${r1(y1)}H${r1(x0)}Z`;
  return `path(evenodd, "${[rect(-1, -1, l.size.x + 1, l.size.y + 1), ...l.holes.map((h) => rect(h.x0, h.y0, h.x1, h.y1))].join(" ")}")`;
}

/** Laufende Code-Ebene an einer Bildschirmposition (CSS-Transformation von Ebenen- in Seitenkoordinaten) */
export function CodeLayerBox({ layer, transform, interactive }: { layer: LiveCodeLayer; transform: string; interactive: boolean }) {
  const [status, setStatus] = useState<CodeStatus>();
  return (
    <div className={`code-layer${interactive ? " interactive" : ""}`} data-address={layer.address} title={status && !status.ok ? `Code-Ebene: ${status.message}` : undefined}
      style={{ transform, width: layer.size.x, height: layer.size.y, clipPath: holesClip(layer),
        // erst wenn die Komponente läuft, das gezeichnete Design abdecken (bei Fehlern bleibt es sichtbar)
        background: status?.ok ? layer.cover : "transparent", visibility: status?.ok === false ? "hidden" : "visible" }}>
      <CodeFrame code={layer.code} width={layer.size.x} height={layer.size.y} interactive={interactive} onStatus={setStatus} title={`Code-Ebene ${layer.name}`} snapshotKey={layer.address} />
    </div>
  );
}

const matrixCss = (m: Matrix, z: number, dx: number, dy: number) => `matrix(${m[0] * z}, ${m[1] * z}, ${m[2] * z}, ${m[3] * z}, ${m[4] * z + dx}, ${m[5] * z + dy})`;
export { matrixCss };

export function CodeLayersOverlay({ store, layers, interactive }: { store: ViewStore; layers: LiveCodeLayer[]; interactive?: string }) {
  const v = useSyncExternalStore(store.subscribe, store.get);
  if (!layers.length) return null;
  return (
    <div className="pins code-layers">
      {layers.map((l) => <CodeLayerBox key={l.address} layer={l} transform={matrixCss(l.world, v.zoom, -v.x * v.zoom, -v.y * v.zoom)} interactive={interactive === l.address} />)}
    </div>
  );
}
