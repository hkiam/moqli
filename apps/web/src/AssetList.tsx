/**
 * Assets im Dev Mode (Welle 14.2, wie Figma „Assets“): alle exportierbaren Assets der Datei bzw. der Auswahl –
 * markierte Exporte und Slices, Icons (reine Vektor-Komponenten, als SVG) und Bilder (PNG 2x) – als Liste mit
 * Vorschau, einzeln herunterladen oder alle als ZIP. Gerendert wird mit der Exportlogik aus Welle 14.3
 * (`runExport`: ab vier Dateien im Worker, mit Fortschritt und „Abbrechen“).
 *
 * Große Dateien (seitenweise, docs/19 Strang Q): Assets nicht geladener Seiten nennt der Server
 * (`GET …/index/devassets`, gespeicherte Version); beim Herunterladen werden diese Seiten nacheinander geladen,
 * gerendert und wieder freigegeben (exportpages.ts), wie bei „Datei exportieren“.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Select, Spinner } from "@fluentui/react-components";
import { ArrowDownloadRegular, ChevronDownRegular, ChevronRightRegular } from "@fluentui/react-icons";
import { collectDevAssets, countDevAssets, DEV_ASSET_LABEL, ICON_MAX, type DevAsset, type DevAssetKind } from "@moqli/io-code";
import { resolveTree, worldTransform, type ExportSetting, type MoqliDocument, type Node } from "@moqli/model";
import type { RenderContext } from "@moqli/render";
import { exportPixelSize, formatSize, previewScale, safeName } from "./exporting.ts";
import { rasterOf } from "./exportcore.ts";
import { saveFiles } from "./exportrender.ts";
import { runExport, type ExportJob } from "./exportjob.ts";
import { exportUnloadedPages, type PageAssetsOf, type PageSource, type UnloadedPick } from "./exportpages.ts";
import { ExportProgressRow, useExportRunner } from "./ExportProgress.tsx";
import { api, type DevAssetIndex } from "./api.ts";
import { useIndexed } from "./fileindex.ts";

export interface PageAsset extends DevAsset { pageId: string; pageName: string }

/** Zeile der Liste: Asset einer geladenen Seite (aufgelöst) bzw. einer nicht geladenen (nur Angaben vom Server) */
export interface AssetRow { kind: DevAssetKind; key: string; pageId: string; pageName: string; address: string; name: string; settings: ExportSetting[]; local?: PageAsset }

const rowOf = (a: PageAsset): AssetRow => ({ kind: a.kind, key: a.key, pageId: a.pageId, pageName: a.pageName, address: a.resolved.address, name: a.resolved.node.name, settings: a.settings, local: a });

/** Assets aller Seiten (bzw. nur unter `rootId`) in Seitenreihenfolge, Icons und Bilder je einmal */
export function pageAssets(doc: MoqliDocument, children: Map<string, Node[]>, pages: { id: string; name: string }[], rootId?: string): PageAsset[] {
  return assetRows(doc, children, pages, undefined, rootId).map((r) => r.local!);
}

/**
 * Zeilen in Seitenreihenfolge: geladene Seiten aus dem Dokument, nicht geladene (`whole.loaded` ohne die Seite) aus
 * der Liste des Servers. Icons und Bilder zählen über alle Seiten je einmal (die Liste des Servers ist schon so
 * gebildet; was auf einer früheren, geladenen Seite vorkommt, fällt hier heraus).
 */
export function assetRows(doc: MoqliDocument, children: Map<string, Node[]>, pages: { id: string; name: string }[], whole?: { loaded: Set<string>; index: DevAssetIndex | null | undefined }, rootId?: string): AssetRow[] {
  const out: AssetRow[] = [];
  const seen = new Set<string>();
  if (rootId) {
    const tree = doc.nodes[rootId] ? resolveTree(doc, rootId, { children }) : undefined;
    const page = pages.find((p) => isOn(doc, rootId, p.id));
    if (tree && page) for (const a of collectDevAssets(tree, worldTransform(doc, rootId), seen)) out.push(rowOf({ ...a, pageId: page.id, pageName: page.name }));
    return out;
  }
  const remote = new Map((whole?.index?.pages ?? []).map((p) => [p.id, p.assets]));
  for (const p of pages) {
    if (whole && !whole.loaded.has(p.id)) {
      for (const m of remote.get(p.id) ?? []) {
        if (seen.has(m.key)) continue;
        seen.add(m.key);
        out.push({ kind: m.kind, key: m.key, pageId: p.id, pageName: p.name, address: m.address, name: m.name, settings: m.settings });
      }
      continue;
    }
    for (const top of children.get(p.id) ?? []) {
      if (top.visible === false) continue;
      const tree = resolveTree(doc, top.id, { children });
      if (tree) for (const a of collectDevAssets(tree, top.transform, seen)) out.push(rowOf({ ...a, pageId: p.id, pageName: p.name }));
    }
  }
  return out;
}

function isOn(doc: MoqliDocument, id: string, pageId: string): boolean {
  for (let n = doc.nodes[id]; n; n = n.parentId ? doc.nodes[n.parentId] : undefined) if (n.id === pageId) return true;
  return false;
}

const FOLDER: Record<DevAssetKind, string> = { export: "Exporte/", icon: "Icons/", image: "Bilder/" };
/** so viele Zeilen zeigt die Liste; der ZIP-Download enthält alle */
const MAX_ROWS = 300;
const KEY_OPEN = "moqli.dev.assets.open";

interface Props {
  doc: MoqliDocument;
  ctx: RenderContext;
  pages: { id: string; name: string }[];
  fileName: string;
  /** ausgewählte Ebene (Adresse): Umfang „Auswahl“ */
  selection?: string | undefined;
  /** seitenweise geöffnete große Datei: Assets nicht geladener Seiten vom Server, beim Herunterladen Seiten nachladen */
  wholeFile?: { fileId: string; version: number | undefined; loaded: string[]; source: PageSource } | undefined;
  onSelect?(pageId: string, address: string): void;
}

export function AssetList({ doc, ctx, pages, fileName, selection, wholeFile, onSelect }: Props) {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(KEY_OPEN) === "1"; } catch { return false; } });
  const toggle = () => setOpen((v) => { try { localStorage.setItem(KEY_OPEN, v ? "0" : "1"); } catch { /* ohne Speicher */ } return !v; });
  const selId = selection?.split(";")[0];
  const [scope, setScope] = useState<"file" | "selection">("file");
  const useSel = scope === "selection" && !!selId && !!doc.nodes[selId] && doc.nodes[selId]!.type !== "page";
  const [kind, setKind] = useState<DevAssetKind | "all">("all");
  const whole = !!wholeFile && !useSel;
  // große Datei: Liste aller Seiten vom Server (erst beim Aufklappen, nur für „Ganze Datei“)
  const index = useIndexed(open && whole, wholeFile?.fileId ?? "", wholeFile?.version, "devassets", () => api.fileIndex.devAssets(wholeFile!.fileId));
  const loadedKey = wholeFile?.loaded.join(",");
  const loaded = useMemo(() => (wholeFile ? new Set(wholeFile.loaded) : undefined), [loadedKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // erst beim Aufklappen sammeln (große Dateien)
  const all = useMemo(() => (open ? assetRows(doc, ctx.children, pages, loaded && !useSel ? { loaded, index } : undefined, useSel ? selId : undefined) : []),
    [open, doc, ctx.children, pages, useSel, selId, loaded, index]);
  const counts = countDevAssets(all);
  const list = kind === "all" ? all : all.filter((a) => a.kind === kind);
  const runner = useExportRunner();
  const multiPage = new Set(list.map((a) => a.pageId)).size > 1;
  const awayPages = new Set(list.filter((a) => !a.local).map((a) => a.pageId)).size;

  const download = (items: AssetRow[], zip: string) => runner.start(async (report, signal) => {
    const kinds = new Set(items.map((a) => a.kind)).size > 1;
    const many = items.length > 1;
    const pagesToo = many && new Set(items.map((a) => a.pageId)).size > 1;
    const kindFolder = (k: DevAssetKind) => (many && kinds ? FOLDER[k] : "");
    const total = items.reduce((n, a) => n + a.settings.length, 0);
    const jobs: ExportJob[] = items.filter((a) => a.local).flatMap((a) => a.settings.map((setting) => ({
      pageId: a.pageId, resolved: a.local!.resolved, world: a.local!.world, setting,
      folder: `${pagesToo ? `${safeName(a.pageName)}/` : ""}${kindFolder(a.kind)}`,
    })));
    const { files, notes } = await runExport(ctx, doc, jobs, { onProgress: (p) => report({ ...p, total }), signal });
    let missing = 0;
    const rest = items.filter((a) => !a.local);
    if (rest.length && wholeFile) {
      // nicht geladene Seiten: nacheinander laden, rendern, freigeben (in Seitenreihenfolge)
      const picks: UnloadedPick[] = [];
      for (const p of pages) {
        const on = rest.filter((a) => a.pageId === p.id);
        if (on.length) picks.push({ pageId: p.id, pageName: p.name, addresses: on.map((a) => a.address), files: on.reduce((n, a) => n + a.settings.length, 0) });
      }
      // Assets der geladenen Seite wie in der Liste sammeln; Unterordner je Art (die Seite setzt exportUnloadedPages davor)
      const assetsOf: PageAssetsOf = (d, ch, pick) => assetRows(d, ch, [{ id: pick.pageId, name: pick.pageName }])
        .map((r) => ({ resolved: r.local!.resolved, world: r.local!.world, settings: r.settings, folder: kindFolder(r.kind) }));
      const more = await exportUnloadedPages(ctx, picks, wholeFile.source, { folders: pagesToo, offset: jobs.length, total, onProgress: report, signal, assetsOf });
      files.push(...more.files);
      notes.push(...more.notes);
      missing = more.missing;
    }
    saveFiles(files, zip);
    const extra = missing ? ` ${missing} Asset(s) gibt es auf ihrer Seite nicht mehr (die Liste stammt aus der gespeicherten Version).` : "";
    if (notes.length) return `Hinweise: ${[...new Set(notes)].join("; ")}.${extra}`;
    return many ? `${files.length} Dateien heruntergeladen.${extra}` : extra.trim() || undefined;
  });

  return (
    <section className="asset-list">
      <h3>
        <button type="button" className="asset-head" aria-expanded={open} onClick={toggle}>{open ? <ChevronDownRegular /> : <ChevronRightRegular />} Assets</button>
        {open && all.length > 0 && <Badge size="small" appearance="tint">{all.length}</Badge>}
      </h3>
      {open && <>
        <div className="row-form">
          <Select size="small" value={useSel ? "selection" : "file"} aria-label="Umfang" onChange={(_, d) => setScope(d.value as "file" | "selection")}>
            <option value="file">Ganze Datei</option>
            <option value="selection" disabled={!selId}>Auswahl{selId && doc.nodes[selId] ? ` („${doc.nodes[selId]!.name}“)` : ""}</option>
          </Select>
          <Select size="small" value={kind} aria-label="Art" onChange={(_, d) => setKind(d.value as DevAssetKind | "all")}>
            <option value="all">Alle ({all.length})</option>
            <option value="export">Exporte ({counts.export})</option>
            <option value="icon">Icons ({counts.icon})</option>
            <option value="image">Bilder ({counts.image})</option>
          </Select>
          <Button size="small" appearance="primary" icon={<ArrowDownloadRegular />} disabled={!list.length || runner.busy}
            title="Alle gezeigten Assets als ZIP" onClick={() => download(list, `${safeName(fileName)} – Assets.zip`)}>
            {list.length > 1 ? "Alle (ZIP)" : "Herunterladen"}
          </Button>
        </div>
        {whole && index === undefined && <div className="hint" data-testid="dev-assets-loading"><Spinner size="extra-tiny" label="Assets aller Seiten werden ermittelt …" labelPosition="after" /></div>}
        {whole && index === null && <p className="hint" data-testid="dev-assets-partial">Große Datei: Die Liste zeigt nur Assets der geladenen Seiten – die Liste aller Seiten ist gerade nicht verfügbar. Weitere Seiten öffnen, um deren Assets zu sehen; „Datei exportieren“ (⇧⌘E) umfasst markierte Ebenen aller Seiten.</p>}
        {awayPages > 0 && <p className="hint" data-testid="dev-assets-whole">Große Datei: Assets von {awayPages === 1 ? "einer Seite, die nicht geladen ist" : `${awayPages} Seiten, die nicht geladen sind`}, stammen aus der gespeicherten Version. Beim Herunterladen lädt Moqli diese Seiten nacheinander und gibt sie danach wieder frei.</p>}
        {whole && index?.truncated && <p className="hint">Die Liste zeigt die ersten {index.pages.reduce((n, p) => n + p.assets.length, 0).toLocaleString("de-DE")} von {index.total.toLocaleString("de-DE")} Assets aller Seiten.</p>}
        <ExportProgressRow runner={runner} label="Lädt" />
        {runner.note && <p className="hint" data-testid="dev-assets-note">{runner.note}</p>}
        {!list.length && !(whole && index === undefined) && <p className="hint">Keine Assets{useSel ? " in der Auswahl" : ""}. Assets sind Ebenen mit Export-Einstellung, Slices, Icons (Komponenten nur aus Vektorformen, bis {ICON_MAX} px) und Bilder.</p>}
        <ul className="asset-rows">
          {list.slice(0, MAX_ROWS).map((a) => (
            <li key={`${a.pageId}/${a.key}`} data-asset-page={a.pageId}>
              {a.local ? <Thumb ctx={ctx} asset={a.local} /> : <span className="asset-thumb away" title="Seite nicht geladen – Vorschau nach dem Öffnen der Seite" />}
              <button type="button" className="link name" title={a.local ? `Auf der Fläche zeigen (${a.pageName})` : `Seite „${a.pageName}“ öffnen und zeigen`} onClick={() => onSelect?.(a.pageId, a.address)}>{a.name}</button>
              <Badge size="small" appearance="tint" color={a.kind === "icon" ? "brand" : a.kind === "image" ? "informative" : "subtle"}>{DEV_ASSET_LABEL[a.kind]}</Badge>
              <span className="hint">{a.local ? a.settings.map((s) => `${s.format === "svg" || s.format === "pdf" ? "" : `${formatSize(s.constraint)} `}${s.format.toUpperCase()}`).join(", ") : a.pageName}</span>
              <Button size="small" appearance="subtle" icon={<ArrowDownloadRegular />} disabled={runner.busy} aria-label={`${a.name} herunterladen`}
                title={a.local ? "Herunterladen" : "Herunterladen (lädt die Seite kurz)"} onClick={() => download([a], `${safeName(a.name)}.zip`)} />
            </li>
          ))}
        </ul>
        {list.length > MAX_ROWS && <p className="hint">… und {list.length - MAX_ROWS} weitere (im ZIP enthalten).</p>}
      </>}
    </section>
  );
}

/** Vorschaubilder nacheinander rendern, damit die Liste nicht stockt */
let queue: Promise<void> = Promise.resolve();
const later = (fn: () => void) => { queue = queue.then(() => new Promise<void>((r) => setTimeout(() => { try { fn(); } finally { r(); } }, 0))); };

function Thumb({ ctx, asset }: { ctx: RenderContext; asset: PageAsset }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let made: string | undefined, off = false;
    const render = () => later(() => {
      if (off) return;
      const n = asset.resolved.node;
      const s = asset.settings[0]!;
      const size = exportPixelSize(s, n.size.x, n.size.y);
      const sc = previewScale(Math.max(size.w, n.size.x), Math.max(size.h, n.size.y), n.size.x, n.size.y, 32, 32, 2);
      try {
        const png = rasterOf({ ...ctx, outline: false }, asset.pageId, asset.resolved, asset.world, sc, "png");
        made = URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" }));
        setUrl(made);
      } catch { /* ohne Vorschau */ }
    });
    if (typeof IntersectionObserver === "undefined") { render(); return () => { off = true; if (made) URL.revokeObjectURL(made); }; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); render(); } });
    io.observe(el);
    return () => { off = true; io.disconnect(); if (made) URL.revokeObjectURL(made); };
  }, [ctx, asset]);
  return <span ref={ref} className="asset-thumb">{url && <img src={url} alt="" />}</span>;
}
