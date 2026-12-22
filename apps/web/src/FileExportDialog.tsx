/**
 * Datei exportieren (Figma „Export frames and slices“, ⇧⌘E): alle Ebenen mit Export-Einstellungen auf allen Seiten,
 * nach Seite gruppiert und einzeln abwählbar; alles in einem ZIP (je Seite ein Ordner, wenn es mehrere Seiten sind).
 * Welle 14.3: Slices sind eigene Exportquellen (auch ohne Einstellung, dann 1x PNG); größere Mengen rendert der
 * Export-Worker mit Fortschritt und „Abbrechen“.
 *
 * Große Dateien (seitenweise, docs/19 Strang M): Ebenen nicht geladener Seiten nennt der Server (`wholeFile.index`,
 * gespeicherte Version); beim Export werden diese Seiten nacheinander geladen, gerendert und wieder freigegeben
 * (exportpages.ts).
 */
import { useMemo, useState } from "react";
import { Badge, Button, Checkbox, Spinner } from "@fluentui/react-components";
import { ArrowDownloadRegular } from "@fluentui/react-icons";
import { isPartial, type ExportSetting, type MoqliDocument, type Node } from "@moqli/model";
import type { RenderContext } from "@moqli/render";
import { fileAssets, formatSize, safeName, type FileAsset } from "./exporting.ts";
import { saveFiles } from "./exportrender.ts";
import { runExport, type ExportJob } from "./exportjob.ts";
import { exportUnloadedPages, type PageSource, type UnloadedPick } from "./exportpages.ts";
import { ExportProgressRow, useExportRunner } from "./ExportProgress.tsx";
import type { ExportIndex } from "./api.ts";
import { Modal } from "./ui.tsx";

/** Datei über alle Seiten bei seitenweise geöffneten großen Dateien */
export interface WholeFileExport {
  /** markierte Ebenen aller Seiten vom Server; `undefined` = lädt, `null` = nicht verfügbar (älterer Server) */
  index: ExportIndex | null | undefined;
  /** im Browser geladene Seiten (deren Ebenen kommen aus dem aktuellen Dokument) */
  loaded: string[];
  source: PageSource;
}

interface Props {
  doc: MoqliDocument; ctx: RenderContext; children: Map<string, Node[]>; pages: { id: string; name: string }[]; fileName: string;
  wholeFile?: WholeFileExport | undefined;
  onClose(): void; onSelect?(pageId: string, address: string): void;
}

/** Zeile der Liste: Ebene einer geladenen Seite (aufgelöst) bzw. einer nicht geladenen (nur Angaben vom Server) */
interface Row { key: string; pageId: string; pageName: string; address: string; name: string; slice: boolean; settings: ExportSetting[]; local?: FileAsset }

const fmt = (s: ExportSetting) => `${formatSize(s.constraint)}${s.suffix ? ` ${s.suffix}` : ""} ${s.format.toUpperCase()}`;

export function FileExportDialog({ doc, ctx, children, pages, fileName, wholeFile, onClose, onSelect }: Props) {
  const loadedKey = wholeFile?.loaded.join(",");
  const loaded = useMemo(() => (wholeFile ? new Set(wholeFile.loaded) : undefined), [loadedKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const localPages = useMemo(() => (loaded ? pages.filter((p) => loaded.has(p.id)) : pages), [pages, loaded]);
  const assets = useMemo(() => fileAssets(doc, children, localPages), [doc, children, localPages]);
  const index = wholeFile?.index;
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = assets.map((a) => ({ key: `${a.pageId}/${a.resolved.address}`, pageId: a.pageId, pageName: a.pageName, address: a.resolved.address, name: a.resolved.node.name, slice: a.resolved.node.type === "slice", settings: a.settings, local: a }));
    if (loaded && index) {
      const names = new Map(pages.map((p) => [p.id, p.name]));
      for (const p of index.pages) {
        if (loaded.has(p.id) || !names.has(p.id)) continue;
        for (const m of p.marks) out.push({ key: `${p.id}/${m.address}`, pageId: p.id, pageName: names.get(p.id)!, address: m.address, name: m.name, slice: m.type === "slice", settings: m.settings });
      }
    }
    return out;
  }, [assets, index, pages, loaded]);
  const [off, setOff] = useState<Set<string>>(new Set());
  const runner = useExportRunner();
  const chosen = rows.filter((r) => !off.has(r.key));
  const count = chosen.reduce((n, a) => n + a.settings.length, 0);
  const away = chosen.filter((r) => !r.local);
  const awayPages = new Set(away.map((r) => r.pageId)).size;
  const multiPage = new Set(chosen.map((a) => a.pageId)).size > 1;
  const toggle = (k: string, on: boolean) => setOff((s) => { const n = new Set(s); if (on) n.delete(k); else n.add(k); return n; });

  const run = () => {
    runner.start(async (report, signal) => {
      const jobs: ExportJob[] = chosen.filter((r) => r.local).flatMap((r) => r.settings.map((setting) => ({ pageId: r.pageId, resolved: r.local!.resolved, world: r.local!.world, setting, folder: multiPage ? `${safeName(r.pageName)}/` : "" })));
      const { files, notes } = await runExport(ctx, doc, jobs, { onProgress: (p) => report({ ...p, total: count }), signal });
      let missing = 0;
      if (away.length && wholeFile) {
        // nicht geladene Seiten: nacheinander laden, rendern, freigeben (in Seitenreihenfolge)
        const picks: UnloadedPick[] = [];
        for (const p of pages) {
          const list = away.filter((r) => r.pageId === p.id);
          if (list.length) picks.push({ pageId: p.id, pageName: p.name, addresses: list.map((r) => r.address), files: list.reduce((n, r) => n + r.settings.length, 0) });
        }
        const more = await exportUnloadedPages(ctx, picks, wholeFile.source, { folders: multiPage, offset: jobs.length, total: count, onProgress: report, signal });
        files.push(...more.files);
        notes.push(...more.notes);
        missing = more.missing;
      }
      saveFiles(files, `${safeName(fileName)}.zip`);
      const extra = missing ? ` ${missing} Ebene(n) gibt es auf ihrer Seite nicht mehr (die Liste stammt aus der gespeicherten Version).` : "";
      return notes.length ? `Hinweise: ${[...new Set(notes)].join("; ")}.${extra}` : `${files.length} ${files.length === 1 ? "Datei" : "Dateien"} exportiert.${extra}`;
    });
  };

  const listed = index ? index.pages.reduce((n, p) => n + p.marks.length, 0) : 0;
  return (
    <Modal title="Datei exportieren" onClose={onClose} dockKey="file-export">
      {isPartial(doc) && !wholeFile && <p className="hint" data-testid="export-partial">Große Datei: Es werden nur Ebenen der geladenen Seiten exportiert. Für weitere Seiten diese vorher öffnen.</p>}
      {wholeFile && index === null && <p className="hint" data-testid="export-partial">Große Datei: Es werden nur Ebenen der geladenen Seiten exportiert – die Liste aller Seiten ist gerade nicht verfügbar. Für weitere Seiten diese vorher öffnen.</p>}
      {wholeFile && index === undefined && <div className="hint" data-testid="export-index-loading"><Spinner size="extra-tiny" label="Ebenen aller Seiten werden ermittelt …" labelPosition="after" /></div>}
      {rows.some((r) => !r.local) && <p className="hint" data-testid="export-whole">Große Datei: Ebenen von Seiten, die nicht geladen sind, stammen aus der gespeicherten Version. Beim Export lädt Moqli diese Seiten nacheinander und gibt sie danach wieder frei.</p>}
      {index?.truncated && <p className="hint">Die Liste zeigt die ersten {listed.toLocaleString("de-DE")} von {index.total.toLocaleString("de-DE")} markierten Ebenen.</p>}
      {!rows.length
        ? (wholeFile && index === undefined ? null : <p className="hint">Keine Ebene hat Export-Einstellungen und es gibt keine Slices. Im Inspektor unter „Export“ eine Einstellung hinzufügen – dann erscheint die Ebene hier.</p>)
        : <>
          <div className="file-export-list">
            {pages.filter((p) => rows.some((a) => a.pageId === p.id)).map((p) => {
              const list = rows.filter((a) => a.pageId === p.id);
              const onCount = list.filter((a) => !off.has(a.key)).length;
              const notLoaded = !!loaded && !loaded.has(p.id);
              return (
                <section key={p.id} data-export-page={p.id}>
                  <div className="file-export-page">
                    <Checkbox label={<strong>{p.name}</strong>} checked={onCount === list.length ? true : onCount ? "mixed" : false}
                      onChange={(_, d) => setOff((s) => { const n = new Set(s); for (const a of list) { if (d.checked) n.delete(a.key); else n.add(a.key); } return n; })} />
                    {notLoaded && <Badge size="small" appearance="outline" color="subtle" title="Wird beim Export geladen und danach wieder freigegeben">nicht geladen</Badge>}
                  </div>
                  {list.map((a) => (
                    <div key={a.key} className="file-export-row">
                      <Checkbox checked={!off.has(a.key)} onChange={(_, d) => toggle(a.key, !!d.checked)} aria-label={a.name} />
                      <button type="button" className="link" title={notLoaded ? "Seite öffnen und Ebene zeigen" : "Auf der Fläche zeigen"} onClick={() => onSelect?.(a.pageId, a.address)}>{a.name}</button>
                      {a.slice && <Badge size="small" appearance="tint" color="informative">Slice</Badge>}
                      <span className="hint">{a.settings.map(fmt).join(", ")}</span>
                    </div>
                  ))}
                </section>
              );
            })}
          </div>
          <div className="export-row">
            <Button appearance="primary" icon={<ArrowDownloadRegular />} disabled={!count || runner.busy} onClick={run}>
              {runner.busy ? "Exportiert …" : `${count} ${count === 1 ? "Datei" : "Dateien"} exportieren`}
            </Button>
            {awayPages > 0 && !runner.busy && <span className="hint" data-testid="export-unloaded-count">davon {awayPages} {awayPages === 1 ? "Seite" : "Seiten"} nicht geladen</span>}
          </div>
          <ExportProgressRow runner={runner} />
        </>}
      {runner.note && <p className="hint" data-testid="export-note">{runner.note}</p>}
    </Modal>
  );
}
