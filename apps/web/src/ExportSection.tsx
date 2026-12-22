/**
 * Abschnitt „Export“ wie in Figma: unten im Bereich Design (und im Bereich Code), für alle mit Exportrecht.
 * Startet leer mit „+“ (fügt 1x PNG hinzu); beim Bearbeiten werden die Einstellungen an der Ebene gespeichert
 * (`exportSettings`), beim Ansehen gelten sie nur für diesen Export. Dazu der Export markierter Assets darin.
 *
 * Welle 14.3: SVG-Optionen je Zeile („…“: Text als Pfade, id-Attribute, Konturen vereinfachen), aufklappbare
 * Vorschau der ersten Zeile, mehrere ausgewählte Ebenen auf einmal (ZIP), Fortschritt mit „Abbrechen“.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox, Input, Popover, PopoverSurface, PopoverTrigger, Select } from "@fluentui/react-components";
import { AddRegular, ArrowDownloadRegular, ChevronDownRegular, ChevronRightRegular, MoreHorizontalRegular, SubtractRegular } from "@fluentui/react-icons";
import { exportSvg } from "@moqli/io-code";
import type { RenderContext } from "@moqli/render";
import { motionNodes, type ExportSetting, type MoqliDocument, type SvgExportSettings } from "@moqli/model";
import { Fold } from "./Fold.tsx";
import { addExportRow, exportPixelSize, formatBytes, formatSize, markedAssets, parseSize, previewScale, safeName, type MarkedAsset } from "./exporting.ts";
import { localRegion, rasterOf, svgOptionsOf, svgTransformOf } from "./exportcore.ts";
import { saveFiles } from "./exportrender.ts";
import { runExport, type ExportJob } from "./exportjob.ts";
import { ExportProgressRow, useExportRunner } from "./ExportProgress.tsx";
import { MotionExportControls } from "./MotionExport.tsx";
import type { Hit } from "./scene.ts";

const PREVIEW_KEY = "moqli.exportPreview";
const readPreview = () => { try { return localStorage.getItem(PREVIEW_KEY) === "1"; } catch { return false; } };

/** Hinweistext nach einem Export */
export function exportNote(count: number, notes: string[], extra: string[] = []): string | undefined {
  const all = [...new Set([...notes, ...extra])];
  if (all.length) return `Hinweise: ${all.join("; ")}.`;
  return count > 1 ? `${count} Dateien als ZIP exportiert.` : undefined;
}

export function ExportSection({ hit, doc, ctx, pageId, fileName, onSave, selection }: {
  hit: Hit; doc: MoqliDocument; ctx: RenderContext; pageId: string; fileName: string; onSave?: (list: ExportSetting[]) => void;
  /** alle ausgewählten Ebenen (bei Mehrfachauswahl: „N Ebenen exportieren“) */
  selection?: Hit[];
}) {
  const stored = hit.node.exportSettings;
  const [rows, setRows] = useState<ExportSetting[]>(stored?.length ? stored : []);
  const runner = useExportRunner();
  const marked = useMemo(() => markedAssets(hit.resolved, hit.world), [hit]);
  const inner = marked.filter((m) => m.resolved !== hit.resolved);
  const many = (selection?.length ?? 0) > 1 ? selection! : undefined;
  const update = (next: ExportSetting[]) => { setRows(next); onSave?.(next); };
  const setSvg = (i: number, patch: Partial<SvgExportSettings>) => update(rows.map((x, k) => {
    if (k !== i) return x;
    const svg = { ...x.svg, ...patch };
    // Standardwerte nicht speichern (Text als Pfade an, Rest aus)
    if (svg.outlineText !== false) delete svg.outlineText;
    if (!svg.includeIds) delete svg.includeIds;
    if (!svg.simplifyStroke) delete svg.simplifyStroke;
    const { svg: _, ...rest } = x;
    return Object.keys(svg).length ? { ...rest, svg } : rest;
  }));

  const run = (list: MarkedAsset[], zipName: string) => {
    runner.start(async (report, signal) => {
      const jobs: ExportJob[] = list.flatMap((a) => a.settings.map((setting) => ({ pageId, resolved: a.resolved, world: a.world, setting })));
      const { files, notes } = await runExport(ctx, doc, jobs, { onProgress: report, signal });
      saveFiles(files, zipName);
      const extra = hit.address.includes(";") && list.length === 1 ? ["In einer Instanz: überlappende Nachbarn sind enthalten"] : [];
      return exportNote(files.length, notes, extra);
    });
  };
  // Animation (Welle 16.5/16.6): nur echte Ebenen (nicht in Instanzen) mit Animation darin
  const animated = useMemo(() => !many && !hit.address.includes(";") && !!ctx.doc.nodes[hit.node.id] && motionNodes(ctx.doc, hit.node.id, ctx.children).length > 0, [many, hit, ctx.doc, ctx.children]);
  const label = many ? `${many.length} Ebenen exportieren` : `${safeName(hit.node.name).slice(0, 24)} exportieren`;

  return (
    <Fold id="export" title="Export" summary={stored?.length ? `${stored.length} an der Ebene` : undefined}
      action={<Button size="small" appearance="subtle" icon={<AddRegular />} aria-label="Export-Einstellung hinzufügen" title="Export-Einstellung hinzufügen" onClick={() => update(addExportRow(rows))} />}>
      <section>
        <h3>Export</h3>
        {rows.map((r, i) => (
          <div key={i} className="export-row">
            <Input size="small" className="export-size" defaultValue={formatSize(r.constraint)} key={`${i}-${formatSize(r.constraint)}`} aria-label="Größe (z. B. 2x, 512w, 320h)"
              onBlur={(e) => { const c = parseSize(e.target.value); if (c) update(rows.map((x, k) => (k === i ? { ...x, constraint: c } : x))); else e.target.value = formatSize(r.constraint); }}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
            <Input size="small" className="export-suffix" placeholder="Suffix" defaultValue={r.suffix} key={`s${i}-${r.suffix}`} aria-label="Suffix"
              onBlur={(e) => { if (e.target.value !== r.suffix) update(rows.map((x, k) => (k === i ? { ...x, suffix: e.target.value.slice(0, 60) } : x))); }} />
            <Select size="small" value={r.format} aria-label="Format" onChange={(_, d) => update(rows.map((x, k) => (k === i ? { ...x, format: d.value as ExportSetting["format"] } : x)))}>
              <option value="png">PNG</option><option value="jpg">JPG</option><option value="webp">WebP</option><option value="svg">SVG</option><option value="pdf">PDF</option>
            </Select>
            {r.format === "svg" && <SvgOptions value={r.svg} onChange={(p) => setSvg(i, p)} />}
            <Button size="small" appearance="subtle" icon={<SubtractRegular />} aria-label="Einstellung entfernen" title="Einstellung entfernen"
              onClick={() => update(rows.filter((_, k) => k !== i))} />
          </div>
        ))}
        {rows.length > 0 && (
          <div className="export-row">
            <Button size="small" icon={<ArrowDownloadRegular />} disabled={runner.busy}
              onClick={() => run((many ?? [hit]).map((h) => ({ resolved: h.resolved, world: h.world, settings: rows })),
                many ? `${safeName(fileName)} – ${many.length} Ebenen.zip` : `${safeName(fileName)} – ${safeName(hit.node.name)}.zip`)}>
              {runner.busy ? "Exportiert …" : label}
            </Button>
          </div>
        )}
        {inner.length > 0 && !many && (
          <div className="export-row">
            <Button size="small" icon={<ArrowDownloadRegular />} disabled={runner.busy}
              onClick={() => run(inner, `${safeName(fileName)} – ${safeName(hit.node.name)} – Assets.zip`)}>
              Markierte Assets darin ({inner.length})
            </Button>
          </div>
        )}
        <ExportProgressRow runner={runner} />
        {rows.length > 0 && <ExportPreview hit={hit} doc={doc} ctx={ctx} pageId={pageId} setting={rows[0]!} />}
        {!rows.length && !inner.length && <p className="hint">Mit „+“ eine Export-Einstellung hinzufügen.</p>}
        {!onSave && rows.length > 0 && !stored?.length && <p className="hint">Beim Bearbeiten werden die Einstellungen an der Ebene gespeichert.</p>}
        {runner.note && <p className="hint">{runner.note}</p>}
        {animated && <><h4 className="export-subhead">Animation</h4><MotionExportControls ctx={ctx} pageId={pageId} nodeId={hit.node.id} name={hit.node.name} /></>}
      </section>
    </Fold>
  );
}

/** „…“ an einer SVG-Zeile: die drei Optionen wie in Figma */
function SvgOptions({ value, onChange }: { value?: SvgExportSettings; onChange(p: Partial<SvgExportSettings>): void }) {
  const on = !!(value && (value.outlineText === false || value.includeIds || value.simplifyStroke));
  return (
    <Popover positioning="below-end" withArrow>
      <PopoverTrigger disableButtonEnhancement>
        <Button size="small" appearance={on ? "secondary" : "subtle"} icon={<MoreHorizontalRegular />} aria-label="SVG-Optionen" title="SVG-Optionen" />
      </PopoverTrigger>
      <PopoverSurface className="svg-options" aria-label="SVG-Optionen">
        <Checkbox label="Text als Pfade" checked={value?.outlineText !== false} onChange={(_, d) => onChange({ outlineText: !!d.checked })} />
        <p className="hint">Aus: Text bleibt Text (auswählbar, braucht die Schrift beim Betrachter).</p>
        <Checkbox label="id-Attribute aus Ebenennamen" checked={!!value?.includeIds} onChange={(_, d) => onChange({ includeIds: !!d.checked })} />
        <Checkbox label="Konturen vereinfachen" checked={!!value?.simplifyStroke} onChange={(_, d) => onChange({ simplifyStroke: !!d.checked })} />
        <p className="hint">Konturen als stroke-Attribut statt als Flächen, Zahlen auf zwei Nachkommastellen.</p>
      </PopoverSurface>
    </Popover>
  );
}

/** Aufklappbare Vorschau der ersten Export-Zeile (wie Figma „Preview“): Bild, Maße und bei SVG die Dateigröße */
function ExportPreview({ hit, doc, ctx, pageId, setting }: { hit: Hit; doc: MoqliDocument; ctx: RenderContext; pageId: string; setting: ExportSetting }) {
  const [open, setOpen] = useState(readPreview);
  const [shot, setShot] = useState<{ url: string; bytes?: number; error?: string }>();
  const urlRef = useRef<string | undefined>(undefined);
  const n = hit.node;
  // gedrehte Ebenen: Maße des gedrehten Umrisses (so wird exportiert)
  const box = localRegion(hit.world, n.size.x, n.size.y).region;
  const size = exportPixelSize(setting, box.width, box.height);
  const settingKey = JSON.stringify(setting);
  useEffect(() => {
    if (!open) return;
    // kurz warten: beim Ziehen oder Tippen nicht bei jedem Schritt neu rendern
    const t = setTimeout(() => {
      let url: string | undefined, bytes: number | undefined;
      try {
        if (setting.format === "svg" && n.type !== "slice") {
          const svg = exportSvg(doc, hit.resolved, { images: ctx.images, ...svgOptionsOf(setting), ...svgTransformOf(hit.world, n.size.x, n.size.y) }).svg;
          bytes = new TextEncoder().encode(svg).length;
          url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        } else {
          const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
          const sc = previewScale(size.w, size.h, box.width, box.height, 232, 160, dpr);
          const png = rasterOf({ ...ctx, outline: false }, pageId, hit.resolved, hit.world, sc, setting.format === "jpg" ? "jpg" : "png");
          url = URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: setting.format === "jpg" ? "image/jpeg" : "image/png" }));
        }
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = url;
        setShot({ url, ...(bytes !== undefined ? { bytes } : {}) });
      } catch (e) { setShot({ url: "", error: (e as Error).message }); }
    }, 150);
    return () => clearTimeout(t);
  }, [open, hit, doc, ctx, pageId, settingKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);
  const toggle = () => { const v = !open; setOpen(v); try { localStorage.setItem(PREVIEW_KEY, v ? "1" : "0"); } catch { /* ohne Speicher */ } };
  return (
    <div className="export-preview">
      <button type="button" className="export-preview-toggle" aria-expanded={open} onClick={toggle}>
        {open ? <ChevronDownRegular /> : <ChevronRightRegular />} Vorschau
      </button>
      {open && (
        <div className="export-preview-body">
          {shot?.error ? <p className="hint">Vorschau nicht möglich: {shot.error}</p>
            : shot?.url ? <img src={shot.url} alt={`Vorschau von ${n.name}`} /> : <p className="hint">Wird erzeugt …</p>}
          <p className="hint">
            {setting.format.toUpperCase()} · {size.w} × {size.h} px{size.capped ? " (auf 8192 px begrenzt)" : ""}
            {shot?.bytes !== undefined ? ` · ${formatBytes(shot.bytes)}` : ""}
            {setting.format === "svg" && n.type === "slice" ? " · Slices als PNG" : ""}
          </p>
        </div>
      )}
    </div>
  );
}
