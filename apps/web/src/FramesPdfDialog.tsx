/**
 * „Frames als PDF exportieren“ (Figma „Export frames to PDF“, Welle 14.3): ein PDF mit einer Seite je Frame in
 * Frame-Größe (1 px = 1 pt). Vektor, wo der SVG-Weg nichts verliert, sonst das gerenderte Bild in doppelter
 * Auflösung. Umfang: aktuelle Seite, alle Seiten oder die ausgewählten Frames; mit Fortschritt und „Abbrechen“.
 *
 * Große Dateien (seitenweise, docs/19 Strang M): „Alle Seiten“ lädt nicht geladene Seiten nacheinander (gespeicherte
 * Version), nimmt deren Frames auf und gibt die Seite danach wieder frei (exportpages.ts).
 */
import { useMemo, useState } from "react";
import { Button, Radio, RadioGroup } from "@fluentui/react-components";
import { DocumentPdfRegular } from "@fluentui/react-icons";
import { resolveTree, type MoqliDocument, type Node } from "@moqli/model";
import type { RenderContext } from "@moqli/render";
import { pdfFrames, safeName } from "./exporting.ts";
import { pdfPageOf, type PdfPage } from "./exportcore.ts";
import { download } from "./exportrender.ts";
import { abortError } from "./exportjob.ts";
import { withUnloadedPage, type PageSource } from "./exportpages.ts";
import { toPdfPages } from "./pdf.ts";
import { ExportProgressRow, useExportRunner } from "./ExportProgress.tsx";
import { Modal } from "./ui.tsx";

type Scope = "page" | "all" | "selection";

interface Props {
  doc: MoqliDocument; ctx: RenderContext; children: Map<string, Node[]>; pages: { id: string; name: string }[];
  pageId: string; selection: string[]; fileName: string; onClose(): void;
  /** seitenweise geöffnet: geladene Seiten und Quelle für die übrigen */
  wholeFile?: { loaded: string[]; source: PageSource } | undefined;
}

export function FramesPdfDialog({ doc, ctx, children, pages, pageId, selection, fileName, onClose, wholeFile }: Props) {
  const selected = useMemo(() => new Set(selection.filter((a) => !a.includes(";"))), [selection]);
  const ofSelection = useMemo(() => pdfFrames(children, [pageId], selected), [children, pageId, selected]);
  const [scope, setScope] = useState<Scope>(ofSelection.length ? "selection" : "page");
  const loadedKey = wholeFile?.loaded.join(",");
  const away = useMemo(() => (wholeFile ? pages.filter((p) => !wholeFile.loaded.includes(p.id)) : []), [pages, loadedKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const frames = useMemo(() => scope === "selection" ? ofSelection : pdfFrames(children, scope === "all" ? pages.filter((p) => !away.includes(p)).map((p) => p.id) : [pageId]),
    [scope, ofSelection, children, pages, pageId, away]);
  const withAway = scope === "all" && away.length > 0;
  const runner = useExportRunner();
  const pageName = pages.find((p) => p.id === pageId)?.name ?? "Seite";

  const run = () => runner.start(async (report, signal) => {
    const c: RenderContext = { ...ctx, outline: false };
    const out: PdfPage[] = [];
    const limits = new Set<string>();
    let total = frames.length * 2;
    let done = 0;
    const add = async (list: typeof frames, rc: RenderContext, d: MoqliDocument, ch: Map<string, Node[]>) => {
      for (const f of list) {
        if (signal.aborted) throw abortError();
        report({ done: done++, total, current: f.node.name });
        await new Promise((r) => setTimeout(r, 0));
        const r = resolveTree(d, f.node.id, { children: ch });
        if (!r) continue;
        const { page, limit } = pdfPageOf({ ...rc, outline: false }, d, f.pageId, r, f.node.transform);
        if (limit) limits.add(`${f.node.name} (${limit})`);
        out.push(page);
      }
    };
    if (!withAway || !wholeFile) await add(frames, c, doc, children);
    else {
      // Seitenreihenfolge: geladene Seiten aus dem Dokument, die übrigen nacheinander laden und wieder freigeben
      for (const p of pages) {
        if (!away.includes(p)) { await add(frames.filter((f) => f.pageId === p.id), c, doc, children); continue; }
        if (signal.aborted) throw abortError();
        report({ done, total, current: `Seite „${p.name}“ wird geladen …` });
        await withUnloadedPage(ctx, wholeFile.source, p.id, signal, async (pc, d, ch) => {
          const list = pdfFrames(ch, [p.id]);
          total += list.length * 2;
          await add(list, pc, d, ch);
        });
      }
      total = done + out.length;
    }
    if (!out.length) return "Keine Frames gefunden – es wurde kein PDF erstellt.";
    const title = scope === "all" ? fileName : `${fileName} – ${pageName}`;
    const pdf = await toPdfPages(out, title, { signal, onPage: (n) => report({ done: done + n, total: Math.max(total, done + out.length), current: "PDF wird geschrieben" }) });
    download(`${safeName(title)}.pdf`, pdf as Uint8Array<ArrayBuffer>, "application/pdf");
    const list = [...limits];
    return `${out.length} ${out.length === 1 ? "Seite" : "Seiten"} exportiert.${list.length ? ` Als Bild (keine Vektoren möglich): ${list.slice(0, 5).join(", ")}${list.length > 5 ? ` und ${list.length - 5} weitere` : ""}.` : ""}`;
  });

  return (
    <Modal title="Frames als PDF exportieren" onClose={onClose} dockKey="frames-pdf">
      <RadioGroup value={scope} onChange={(_, d) => setScope(d.value as Scope)} aria-label="Umfang">
        <Radio value="selection" label={`Ausgewählte Frames (${ofSelection.length})`} disabled={!ofSelection.length} />
        <Radio value="page" label={`Aktuelle Seite „${pageName}“`} />
        <Radio value="all" label={`Alle Seiten (${pages.length})`} />
      </RadioGroup>
      {withAway && <p className="hint" data-testid="pdf-whole">Große Datei: {away.length} {away.length === 1 ? "Seite ist" : "Seiten sind"} nicht geladen. Moqli lädt sie beim Export nacheinander (gespeicherte Version) und gibt sie danach wieder frei.</p>}
      <p className="hint">Je Frame eine PDF-Seite in Frame-Größe, in Leserichtung (Zeilen von oben, darin von links). Formen, Verläufe und Text werden zu Vektoren; mit Schatten, Unschärfen oder Mischmodi kommt der Frame als Bild hinein.</p>
      <div className="export-row">
        <Button appearance="primary" icon={<DocumentPdfRegular />} disabled={(!frames.length && !withAway) || runner.busy} onClick={run}>
          {runner.busy ? "Exportiert …" : withAway ? "Alle Seiten als PDF exportieren" : frames.length ? `${frames.length} ${frames.length === 1 ? "Frame" : "Frames"} als PDF exportieren` : "Keine Frames"}
        </Button>
      </div>
      <ExportProgressRow runner={runner} />
      {runner.note && <p className="hint">{runner.note}</p>}
    </Modal>
  );
}
