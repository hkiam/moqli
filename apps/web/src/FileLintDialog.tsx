/**
 * Prüfmodus großer Dateien (docs/19, Phase 2.5): Prüfregeln des Regelwerks über alle Seiten – gerechnet auf dem
 * Server (gespeicherte Version, blockweise), weil der Browser nur die geladenen Seiten kennt. Die Markierungen auf der
 * Fläche bleiben seitenlokal; hier die Liste je Seite mit Sprung zur Ebene (lädt deren Seite).
 */
import { useMemo, useState } from "react";
import { Badge, Select, Spinner } from "@fluentui/react-components";
import { api } from "./api.ts";
import { useIndexed } from "./fileindex.ts";
import { Modal } from "./ui.tsx";

const SHOWN = 300;

export function FileLintDialog({ fileId, version, pageNames, currentPage, onJump, onClose }: {
  fileId: string; version: number | undefined; pageNames: Map<string, string>; currentPage: string | undefined;
  onJump(address: string, pageId: string | undefined): void; onClose(): void;
}) {
  const r = useIndexed(true, fileId, version, "lint", () => api.fileIndex.lint(fileId));
  const [page, setPage] = useState("");
  const [level, setLevel] = useState<"problems" | "all">("problems");
  const byName = useMemo(() => new Map([...pageNames].map(([id, name]) => [name, id])), [pageNames]);
  const list = useMemo(() => (r ? r.issues.filter((i) => (level === "all" || i.severity !== "info") && (!page || byName.get(i.page ?? "") === page)) : []), [r, level, page, byName]);
  return (
    <Modal title="Ganze Datei prüfen" onClose={onClose} wide>
      <div className="file-lint" data-testid="file-lint">
        {r === undefined && <Spinner size="small" label="Alle Seiten werden geprüft …" />}
        {r === null && <p className="hint error">Die Prüfung der ganzen Datei ist gerade nicht möglich. Die Markierungen auf der Fläche gelten für die geladene Seite.</p>}
        {r && <>
          <p className="hint">Regelwerk der Datei, gespeicherte Version {r.version}. Markierungen auf der Fläche zeigen die geöffnete Seite; ein Klick auf einen Befund öffnet dessen Seite.</p>
          <div className="find-opts">
            <Badge appearance="tint" color="danger">{r.summary.errors} Fehler</Badge>
            <Badge appearance="tint" color="warning">{r.summary.warnings} Warnungen</Badge>
            <Badge appearance="tint">{r.summary.infos} Hinweise</Badge>
            <Select size="small" aria-label="Seite" value={page} onChange={(_, d) => setPage(d.value)}>
              <option value="">Alle Seiten</option>
              {r.pages.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.issues})</option>)}
            </Select>
            <Select size="small" aria-label="Schwere" value={level} onChange={(_, d) => setLevel(d.value as "all")}>
              <option value="problems">Fehler und Warnungen</option>
              <option value="all">Auch Hinweise</option>
            </Select>
          </div>
          {!list.length && <p className="hint">Keine Befunde{page ? " auf dieser Seite" : ""}.</p>}
          <ul className="find-hits">
            {list.slice(0, SHOWN).map((i, k) => {
              const pid = byName.get(i.page ?? "");
              return (
                <li key={`${i.address}:${i.rule}:${k}`}><button type="button" onClick={() => onJump(i.address, pid)} title={i.message} data-lint-rule={i.rule}>
                  <small>{i.page}{pid === currentPage ? " (geöffnet)" : ""} · {i.name}</small>
                  <span>{i.severity === "error" ? "Fehler: " : i.severity === "warning" ? "" : "Hinweis: "}{i.message}</span>
                </button></li>
              );
            })}
            {(list.length > SHOWN || r.truncated) && <li className="hint">Weitere Befunde nicht angezeigt – Seite wählen oder einzeln prüfen (lint_file).</li>}
          </ul>
        </>}
      </div>
    </Modal>
  );
}
