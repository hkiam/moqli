/**
 * Abdeckung des Designsets (docs/14): wie weit Entwürfe auf dem Unternehmensdesignset aufbauen.
 * Karte für die aktuelle Seite (Prüfen-Tab, live gerechnet) und Übersicht je Projekt.
 */
import { useEffect, useMemo, useState } from "react";
import { Spinner } from "@fluentui/react-components";
import { designCoverage, type CoverageMetric, type DesignCoverage, type TokenHygiene } from "@moqli/io-code";
import type { MoqliDocument } from "@moqli/model";
import { api, type Project, type ProjectCoverage } from "./api.ts";
import { navigate } from "./router.ts";
import { attempt, ErrorNote, Modal } from "./ui.tsx";

const level = (p: number | null) => (p === null ? "none" : p >= 80 ? "good" : p >= 50 ? "mid" : "low");
const pct = (p: number | null) => (p === null ? "–" : `${Math.round(p)} %`);

function Bar({ label, m, hint }: { label: string; m: CoverageMetric; hint: string }) {
  return (
    <div className="coverage-row" title={hint}>
      <span className="coverage-label">{label}</span>
      <span className={`coverage-bar ${level(m.percent)}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={m.percent ?? 0}>
        <span style={{ width: `${m.percent ?? 0}%` }} />
      </span>
      <span className="coverage-value">{m.total ? `${m.ok} von ${m.total}` : "keine"}</span>
    </div>
  );
}

export function CoverageBars({ c }: { c: DesignCoverage }) {
  return (
    <div className="coverage-bars">
      <Bar label="Komponenten" m={c.components} hint="Instanzen aus dem Designset im Verhältnis zu allen Instanzen" />
      <Bar label="Farben" m={c.colors} hint="Volltonfarben, die an Variablen oder Farbstile gebunden sind" />
      <Bar label="Typografie" m={c.typography} hint="Texte mit Textstil" />
    </div>
  );
}

/** Karte im Prüfen-Tab ohne Auswahl: Abdeckung der aktuellen Seite */
export function PageCoverage({ doc, pageId, libraries }: { doc: MoqliDocument; pageId: string; libraries?: string[] }) {
  const c = useMemo(() => designCoverage(doc, { pages: [pageId], ...(libraries ? { libraries } : {}) }), [doc, pageId, libraries]);
  const t = c.tokens;
  if (c.score === null && !t.collisionCount && !t.collectionNames.length) return null;
  const foreign = c.components.topForeign;
  return (
    <section className="coverage-card">
      <header>
        <strong>Designset auf dieser Seite</strong>
        {c.score !== null && <span className={`coverage-score ${level(c.score)}`}>{c.score} %</span>}
      </header>
      {c.score !== null && <CoverageBars c={c} />}
      <TokenHints t={t} />
      {foreign.length > 0 && (
        <p className="hint">Außerhalb des {libraries?.length ? "Designsets" : "Bibliotheken"}: {foreign.map((f) => `„${f.name}“ ${f.count}×`).join(", ")}.
          {" "}Die Prüfregeln im Prüfmodus zeigen die einzelnen Stellen{libraries?.length ? " und bieten den Tausch auf die Designset-Komponente an" : ""}.</p>
      )}
      {!libraries?.length && <p className="hint">Kein Designset im Regelwerk festgelegt; gezählt wird jede Bibliothek.</p>}
    </section>
  );
}

/** Token-Hygiene der Datei: doppelte CSS-Namen und unklare Collection-Namen (betrifft den Token-Export) */
export function TokenHints({ t }: { t: TokenHygiene }) {
  if (!t.collisionCount && !t.collectionNames.length) return null;
  const wrong = t.collisions.filter((x) => !x.sameValue);
  const first = wrong[0] ?? t.collisions[0];
  const ws = t.collectionNames.filter((x) => x.problem === "whitespace").map((x) => `„${x.name}“`);
  const dup = [...new Set(t.collectionNames.filter((x) => x.problem === "duplicate").map((x) => x.name.trim()))].map((n) => `„${n}“`);
  return (
    <div className="hint" role="note">
      {t.collisionCount > 0 && first && (
        <p>Tokens: {t.collisionCount === 1 ? "ein CSS-Name" : `${t.collisionCount} CSS-Namen`} mehrfach vergeben{wrong.length ? `, ${wrong.length}${t.collisionCount > t.collisions.length ? "+" : ""} davon mit verschiedenen Werten` : " (gleiche Werte)"} – z. B. <code>{first.cssVar}</code> für {first.names.slice(0, 3).join(", ")}{first.names.length > 3 ? " …" : ""}.
          {" "}Im Token-Export überschreiben sie sich; Code-Syntax (WEB) der Variablen prüfen.</p>
      )}
      {(ws.length > 0 || dup.length > 0) && <p>Collections: {[ws.length ? `Leerzeichen am Rand bei ${ws.join(", ")}` : "", dup.length ? `Name mehrfach: ${dup.join(", ")}` : ""].filter(Boolean).join("; ")}.</p>}
    </div>
  );
}

/** Übersicht je Projekt: Gesamtwert und Tabelle der Dateien */
export function ProjectCoverageDialog({ project, onClose }: { project: Project; onClose(): void }) {
  const [data, setData] = useState<ProjectCoverage>();
  const [error, setError] = useState<string>();
  useEffect(() => { void attempt(async () => setData(await api.projectCoverage(project.id)), setError); }, [project.id]);
  const files = useMemo(() => (data?.files ?? []).filter((f) => !f.isLibrary).sort((a, b) => (a.score ?? 101) - (b.score ?? 101)), [data]);
  const libs = data?.libraries.map((id) => data.libraryNames[id] ?? "unbekannte Bibliothek") ?? [];
  return (
    <Modal title={`Designset-Abdeckung · ${project.name}`} onClose={onClose} wide>
      <ErrorNote error={error} />
      {!data && !error && <Spinner size="small" label="Rechne …" />}
      {data && (
        <>
          <p className="muted small">
            {libs.length ? <>Designset laut Regelwerk: {libs.map((l) => `„${l}“`).join(", ")}. </> : <>Im Regelwerk ist kein Designset festgelegt; gezählt wird jede Bibliothek. </>}
            Gezählt wird der aktuelle Stand auf sichtbaren Seiten; Komponenten-Definitionen und das Innenleben von Instanzen zählen nicht. Oben stehen die Dateien mit dem größten Nachholbedarf.
          </p>
          {data.score !== null && <div className="coverage-total"><span className={`coverage-score big ${level(data.score)}`}>{data.score} %</span><span className="muted">Mittel über {files.filter((f) => f.score !== null).length} Datei(en)</span></div>}
          {files.length === 0 ? <p className="muted">Keine Dateien mit Inhalt.</p> : (
            <table className="coverage-table">
              <thead><tr><th>Datei</th><th>Gesamt</th><th>Komponenten</th><th>Farben</th><th>Typografie</th><th>Häufigste fremde Komponenten</th></tr></thead>
              <tbody>
                {files.map((f) => (
                  <tr key={f.fileId}>
                    <td><a href={`/file/${f.fileId}`} onClick={(e) => { e.preventDefault(); onClose(); navigate(`/file/${f.fileId}`); }}>{f.name}</a></td>
                    {f.score === null ? <td colSpan={5} className="muted small">Noch nichts gestaltet</td> : <>
                      <td><span className={`coverage-score ${level(f.score)}`}>{pct(f.score)}</span></td>
                      <td>{pct(f.components.percent)}</td>
                      <td>{pct(f.colors.percent)}</td>
                      <td>{pct(f.typography.percent)}</td>
                      <td className="muted small">{f.components.topForeign.slice(0, 3).map((x) => `${x.name} ${x.count}×`).join(", ") || "–"}</td>
                    </>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {(() => {
            const bad = (data.files ?? []).filter((f) => f.tokens?.collisionCount || f.tokens?.collectionNames.length);
            return bad.length > 0 && (
              <p className="muted small">Token-Befunde (doppelte CSS-Namen bzw. Collection-Namen, wirken auf den Token-Export): {bad.map((f) => `„${f.name}“${f.tokens.collisionCount ? ` ${f.tokens.collisionCount}× CSS-Name` : ""}${f.tokens.collectionNames.length ? ` ${f.tokens.collectionNames.length}× Collection` : ""}`).join(", ")}. Einzelheiten im Prüfen-Tab der Datei.</p>
            );
          })()}
          {data.truncated && <p className="muted small">Gezeigt werden die ersten 60 Dateien.</p>}
        </>
      )}
    </Modal>
  );
}
