/**
 * Inspektor ohne Auswahl im Modus „Entwerfen“ (wie Figma UI3): Seite (Hintergrund), lokale Variablen, lokale Stile und
 * Export der ganzen Seite.
 */
import { useMemo, useState } from "react";
import { Button, Input, Select } from "@fluentui/react-components";
import { AddRegular, ArrowDownloadRegular, BracesVariableRegular, PaintBrushRegular, SubtractRegular } from "@fluentui/react-icons";
import { renderToPng, type RenderContext } from "@moqli/render";
import type { Color, ExportSetting, MoqliDocument, Node } from "@moqli/model";
import { colorToHex } from "./editing.ts";
import { Fold } from "./Fold.tsx";
import { ColorField, StyleSwatch } from "./PropertiesEditor.tsx";
import { addExportRow, formatSize, parseSize, safeName, scaleFor } from "./exporting.ts";
import { pngToWebp, toPdf } from "./pdf.ts";
import { saveFiles, type ExportFile } from "./exportrender.ts";
import { localCollections, localStyleGroups, pageBounds } from "./pagepanel.ts";

/** Standard-Hintergrund der Fläche, wenn die Seite keinen eigenen hat (wie im Viewer) */
export const PAGE_BACKGROUND: Color = { r: 0.96, g: 0.96, b: 0.96, a: 1 };
const MAX_LIST = 8;

export function PageInspector({ doc, pageId, ctx, fileName, canExport, onEdit, onOpenVariables, onOpenStyles }: {
  doc: MoqliDocument; pageId: string; ctx: RenderContext; fileName: string; canExport: boolean;
  /** Bearbeiten: Felder der Seite ändern */
  onEdit?: ((id: string, patch: Partial<Node>) => void) | undefined;
  onOpenVariables?(): void; onOpenStyles?(focus?: string): void;
}) {
  const page = doc.nodes[pageId];
  const collections = useMemo(() => localCollections(doc), [doc.variables, doc.variableCollections]); // eslint-disable-line react-hooks/exhaustive-deps
  const styleGroups = useMemo(() => localStyleGroups(doc), [doc.styles]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!page) return null;
  const bg = page.background ?? PAGE_BACKGROUND;
  const varCount = collections.reduce((s, c) => s + c.count, 0);
  const styleCount = styleGroups.reduce((s, g) => s + g.styles.length, 0);

  return (
    <div className="page-inspector">
      <header><div className="type">Seite</div><h2 title={page.name}>{page.name}</h2></header>
      <Fold id="page" title="Seite" summary={colorToHex(bg)}>
        <section>
          {onEdit
            ? <div className="page-bg"><span>Hintergrund</span><ColorField label="Hintergrund" paint={{ type: "solid", color: bg, opacity: 1, visible: true, blendMode: "normal" }} onChange={(p) => { if (p.type === "solid") onEdit(pageId, { background: { ...p.color, a: 1 } }); }} /></div>
            : <div className="prop"><span className="swatch" style={{ background: colorToHex(bg) }} aria-hidden /> Hintergrund <code>{colorToHex(bg)}</code></div>}
        </section>
      </Fold>
      <Fold id="local-variables" title="Lokale Variablen" summary={varCount ? String(varCount) : undefined}
        action={onOpenVariables && <Button size="small" appearance="subtle" icon={<BracesVariableRegular />} aria-label="Variablen öffnen" title="Variablen öffnen" onClick={onOpenVariables} />}>
        <section>
          {collections.length
            ? <ul className="page-list">{collections.map((c) => (
                <li key={c.id}><button type="button" className="page-list-item" onClick={onOpenVariables} disabled={!onOpenVariables}>
                  <span className="grow">{c.name}</span><small className="muted">{c.count}{c.modes > 1 ? ` · ${c.modes} Modes` : ""}</small>
                </button></li>
              ))}</ul>
            : <p className="hint">Noch keine Variablen in dieser Datei.</p>}
          {onOpenVariables && <Button size="small" onClick={onOpenVariables}>{collections.length ? "Variablen öffnen" : "Variable anlegen …"}</Button>}
        </section>
      </Fold>
      <Fold id="local-styles" title="Lokale Stile" summary={styleCount ? String(styleCount) : undefined}
        action={onOpenStyles && <Button size="small" appearance="subtle" icon={<PaintBrushRegular />} aria-label="Stile öffnen" title="Stile öffnen" onClick={() => onOpenStyles()} />}>
        <section>
          {styleGroups.length ? styleGroups.map((g) => (
            <div key={g.type} className="page-style-group">
              <h3>{g.label} <small className="muted">{g.styles.length}</small></h3>
              <ul className="page-list">{g.styles.slice(0, MAX_LIST).map((s) => (
                <li key={s.id}><button type="button" className="page-list-item" onClick={() => onOpenStyles?.(s.id)} disabled={!onOpenStyles} title={s.description || s.name}>
                  <StyleSwatch style={s} /><span className="grow">{s.name}</span>
                </button></li>
              ))}</ul>
              {g.styles.length > MAX_LIST && onOpenStyles && <button type="button" className="link" onClick={() => onOpenStyles()}>{g.styles.length - MAX_LIST} weitere …</button>}
            </div>
          )) : <p className="hint">Noch keine Stile in dieser Datei.</p>}
        </section>
      </Fold>
      {canExport && <PageExport doc={doc} pageId={pageId} ctx={ctx} fileName={fileName} name={page.name} />}
    </div>
  );
}

/** Export der ganzen Seite (Umriss aller obersten Ebenen); die Einstellungen gelten für diesen Export */
function PageExport({ doc, pageId, ctx, fileName, name }: { doc: MoqliDocument; pageId: string; ctx: RenderContext; fileName: string; name: string }) {
  const [rows, setRows] = useState<ExportSetting[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();
  const box = useMemo(() => pageBounds(doc, pageId, ctx.children), [doc, pageId, ctx.children]);

  const run = () => {
    if (!box) return;
    setBusy(true); setNote(undefined);
    setTimeout(async () => {
      try {
        const files: ExportFile[] = [];
        const notes: string[] = [];
        for (const s of rows) {
          const want = s.format === "pdf" ? 2 : scaleFor(s.constraint, box.w, box.h);
          const sc = Math.min(want, 8192 / Math.max(box.w, box.h, 1));
          if (sc < want) notes.push("auf höchstens 8192 px begrenzt");
          const png = (fmt: "png" | "jpg") => new Uint8Array(renderToPng(ctx, { pageId, region: { x: box.x, y: box.y, width: box.w, height: box.h }, scale: sc, format: fmt }));
          const base = `${safeName(name)}${s.suffix ?? ""}`;
          if (s.format === "pdf") files.push({ name: `${base}.pdf`, data: await toPdf({ width: box.w, height: box.h, title: name, png: png("png") }), type: "application/pdf" });
          else if (s.format === "webp") {
            const w = await pngToWebp(png("png"));
            files.push(w ? { name: `${base}.webp`, data: w, type: "image/webp" } : { name: `${base}.png`, data: png("png"), type: "image/png" });
            if (!w) notes.push("Dieser Browser kann kein WebP erzeugen – stattdessen PNG");
          } else files.push({ name: `${base}.${s.format === "jpg" ? "jpg" : "png"}`, data: png(s.format === "jpg" ? "jpg" : "png"), type: s.format === "jpg" ? "image/jpeg" : "image/png" });
        }
        saveFiles(files, `${safeName(fileName)} – ${safeName(name)}.zip`);
        setNote(notes.length ? `Hinweise: ${[...new Set(notes)].join("; ")}.` : files.length > 1 ? `${files.length} Dateien als ZIP exportiert.` : undefined);
      } catch (e) { setNote((e as Error).message); } finally { setBusy(false); }
    }, 0);
  };

  return (
    <Fold id="page-export" title="Export"
      action={<Button size="small" appearance="subtle" icon={<AddRegular />} aria-label="Export-Einstellung hinzufügen" title="Export-Einstellung hinzufügen" onClick={() => setRows(addExportRow(rows))} />}>
      <section>
        {rows.map((r, i) => (
          <div key={i} className="export-row">
            <Input size="small" className="export-size" defaultValue={formatSize(r.constraint)} key={`${i}-${formatSize(r.constraint)}`} aria-label="Größe (z. B. 2x, 512w, 320h)" disabled={r.format === "pdf"}
              onBlur={(e) => { const c = parseSize(e.target.value); if (c) setRows(rows.map((x, k) => (k === i ? { ...x, constraint: c } : x))); else e.target.value = formatSize(r.constraint); }}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
            <Input size="small" className="export-suffix" placeholder="Suffix" defaultValue={r.suffix} key={`s${i}-${r.suffix}`} aria-label="Suffix"
              onBlur={(e) => { if (e.target.value !== r.suffix) setRows(rows.map((x, k) => (k === i ? { ...x, suffix: e.target.value.slice(0, 60) } : x))); }} />
            <Select size="small" value={r.format} aria-label="Format" onChange={(_, d) => setRows(rows.map((x, k) => (k === i ? { ...x, format: d.value as ExportSetting["format"] } : x)))}>
              <option value="png">PNG</option><option value="jpg">JPG</option><option value="webp">WebP</option><option value="pdf">PDF</option>
            </Select>
            <Button size="small" appearance="subtle" icon={<SubtractRegular />} aria-label="Einstellung entfernen" title="Einstellung entfernen" onClick={() => setRows(rows.filter((_, k) => k !== i))} />
          </div>
        ))}
        {rows.length > 0 && box && <div className="export-row"><Button size="small" icon={<ArrowDownloadRegular />} disabled={busy} onClick={run}>{busy ? "Exportiert …" : "Seite exportieren"}</Button></div>}
        {!rows.length && <p className="hint">{box ? "Mit „+“ die ganze Seite als Bild oder PDF exportieren." : "Die Seite ist leer."}</p>}
        {note && <p className="hint">{note}</p>}
      </section>
    </Fold>
  );
}
