/**
 * Importbericht: was beim Import aus Figma (bzw. Sketch, Penpot) übersprungen, verworfen oder angenähert wurde –
 * gruppiert nach Bereichen, mit Beispielebenen (anklickbar, wenn es sie in der Datei gibt) und nächsten Schritten.
 * Schriften und Bibliotheken verweisen auf die vorhandenen Dialoge.
 */
import { useMemo } from "react";
import { Badge, Button } from "@fluentui/react-components";
import { LibraryRegular, PlayRegular, TextFontRegular } from "@fluentui/react-icons";
import type { MoqliDocument } from "@moqli/model";
import { Modal } from "./ui.tsx";
import { groupImportReport, type LibraryCopies, type MissingFont, type ReportSection, type StoredImportReport } from "./importreport.ts";

/** Seite einer Ebene im Dokument (für Sprünge zu Beispielebenen) */
function pageOf(doc: MoqliDocument, id: string): string | undefined {
  let cur = doc.nodes[id];
  for (let i = 0; cur && i < 500; i++) {
    if (cur.type === "page") return cur.id;
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
  }
  return undefined;
}

export function ImportReportDialog({ report, doc, fonts, copies, onClose, onSelect, onOpenFonts, onOpenLibraries, onOpenPrototype }: {
  report: StoredImportReport; doc: MoqliDocument;
  /** fehlende Schriften laut Schriftenbericht (undefined, solange er lädt) */
  fonts?: MissingFont[] | undefined;
  copies?: LibraryCopies | undefined;
  onClose(): void;
  /** zu einer Beispielebene springen (Seite, Ebene) */
  onSelect(pageId: string, nodeId: string): void;
  onOpenFonts(): void;
  onOpenLibraries(): void;
  onOpenPrototype?(): void;
}) {
  const g = useMemo(() => groupImportReport(report, { fonts, copies }), [report, fonts, copies]);
  const file = report.source?.fileName;
  const action = (s: ReportSection) => {
    if (s.id === "fonts") return <Button size="small" icon={<TextFontRegular />} onClick={onOpenFonts}>Schriften verwalten …</Button>;
    if (s.id === "libraries") return <Button size="small" icon={<LibraryRegular />} onClick={onOpenLibraries}>Bibliotheken öffnen …</Button>;
    if (s.id === "prototype" && onOpenPrototype && s.items.some((i) => i.severity === "warning")) return <Button size="small" icon={<PlayRegular />} onClick={onOpenPrototype}>Zum Modus „Prototyp“</Button>;
    return null;
  };
  return (
    <Modal title="Importbericht" onClose={onClose} wide bodyClassName="import-report">
      <p className="hint">
        {g.sections.length
          ? <>Import aus {g.sourceLabel}{file ? <> („{file}“)</> : null}: {g.warnings
              ? <><strong>{g.warnings} {g.warnings === 1 ? "Hinweis" : "Hinweise"}</strong> zu Inhalten, die fehlen oder anders wirken{g.infos ? `, dazu ${g.infos} ${g.infos === 1 ? "Annäherung" : "Annäherungen"} ohne sichtbaren Unterschied` : ""}.</>
              : <>nichts Wichtiges fehlt{g.infos ? ` (${g.infos} ${g.infos === 1 ? "Annäherung" : "Annäherungen"})` : ""}.</>}</>
          : <>Import aus {g.sourceLabel}{file ? <> („{file}“)</> : null}: alles übernommen, keine Hinweise.</>}
      </p>
      {g.sections.map((s) => (
        <section key={s.id} className="import-report-section">
          <h3>{s.title}</h3>
          <ul>
            {s.items.map((it) => (
              <li key={it.key} className={it.severity}>
                <div className="import-report-line">
                  <Badge size="small" appearance="tint" color={it.severity === "warning" ? "warning" : "informative"}>{it.severity === "warning" ? "fehlt/anders" : "angenähert"}</Badge>
                  <span>{it.message}</span>
                  {it.count > 1 && <span className="muted num">{it.count.toLocaleString("de-DE")}×</span>}
                </div>
                {it.examples.length > 0 && (
                  <div className="import-report-examples">
                    {it.examples.map((ex) => {
                      const page = doc.nodes[ex.nodeId] ? pageOf(doc, ex.nodeId) : undefined;
                      const label = `${ex.name || ex.nodeId}${ex.page ? ` (Seite „${ex.page}“)` : ""}`;
                      return page
                        ? <button key={ex.nodeId} type="button" className="link-button" title="Ebene auswählen" onClick={() => onSelect(page, ex.nodeId)}>{label}</button>
                        : <span key={ex.nodeId} className="muted" title="Diese Ebene gibt es in Moqli nicht">{label}</span>;
                    })}
                    {it.count > it.examples.length && <span className="muted">… {it.count - it.examples.length} weitere</span>}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <div className="import-report-next"><p className="hint">{s.next}</p>{action(s)}</div>
        </section>
      ))}
      {fonts === undefined && <p className="hint">Schriften werden noch geprüft …</p>}
      <p className="hint">Der Bericht gehört zum letzten Import dieser Datei; nach „Neue Version“ aus Figma wird er ersetzt. Für Agenten: <code>GET /api/files/…/report</code>.</p>
    </Modal>
  );
}
