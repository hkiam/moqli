/**
 * Vorschläge von Agenten (Änderungssätze aus MCP `propose_changes`): Liste in der Entwickeln-Übersicht, Vorschau auf der
 * Zeichenfläche (Live-Stand + Plan, ohne etwas zu ändern), Annehmen (schreibt ins Live-Dokument) oder Verwerfen.
 */
import { useState } from "react";
import { Badge, Button, CounterBadge } from "@fluentui/react-components";
import { BotRegular, CheckmarkCircleRegular, CheckmarkRegular, DismissRegular, EyeRegular, EyeOffRegular, WarningRegular } from "@fluentui/react-icons";
import { withLibraryImport, type MoqliDocument, type Node } from "@moqli/model";
import type { Proposal, ProposalPlan } from "./api.ts";
import { relTime } from "./ui.tsx";

/** Vorschau-Dokument: Plan auf ein Dokument legen (null in Änderungen entfernt das Feld) */
export function applyProposalPlan(doc0: MoqliDocument, plan: ProposalPlan): MoqliDocument {
  // Komponenten, die der Satz erst aus einer Bibliothek übernimmt (beim Annehmen geschieht das wirklich)
  const doc = plan.library ? withLibraryImport(doc0, plan.library) : doc0;
  const nodes = { ...doc.nodes };
  for (const id of plan.deleted) delete nodes[id];
  for (const [id, p] of Object.entries(plan.updated)) {
    const cur = nodes[id];
    if (!cur) continue;
    const next = { ...cur } as Record<string, unknown>;
    for (const [k, v] of Object.entries(p)) { if (v === null) delete next[k]; else next[k] = v; }
    nodes[id] = next as unknown as Node;
  }
  for (const n of plan.created) nodes[n.id] = n;
  return { ...doc, nodes, paths: { ...doc.paths, ...plan.paths } };
}

/** Oberste betroffene Ebenen eines Plans (neue ohne neuen Elternknoten, direkt geänderte) – zum Hervorheben und Hinzoomen */
export function proposalTargets(plan: ProposalPlan): string[] {
  const created = new Set(plan.created.map((n) => n.id));
  return [...plan.created.filter((n) => !n.parentId || !created.has(n.parentId)).map((n) => n.id), ...plan.direct];
}

const STATUS: Record<Proposal["status"], { label: string; color: "warning" | "success" | "subtle" }> = {
  open: { label: "offen", color: "warning" }, applied: { label: "angenommen", color: "success" }, discarded: { label: "verworfen", color: "subtle" },
};

function counts(s: Proposal["summary"]) {
  return [s.created && `${s.created} neu`, s.updated && `${s.updated} geändert`, s.deleted && `${s.deleted} gelöscht`].filter(Boolean).join(" · ") || "keine Änderungen";
}

/** Befund des Regelwerks an einer Ebene, die ein Vorschlag anlegt oder ändert */
export interface ProposalFinding { address: string; name: string; message: string; severity: "error" | "warning" | "info" }

export function ProposalsSection({ list, previewId, previewError, findings, onFinding, canApply, busy, onPreview, onApply, onDiscard }: {
  list: Proposal[]; previewId: string | undefined; previewError: string | undefined; canApply: boolean; busy: string | undefined;
  /** Befunde des Regelwerks in der gerade gezeigten Vorschau */
  findings?: ProposalFinding[]; onFinding?(address: string): void;
  onPreview(id: string | undefined): void; onApply(p: Proposal): void; onDiscard(p: Proposal): void;
}) {
  const [showClosed, setShowClosed] = useState(false);
  const open = list.filter((p) => p.status === "open");
  const closed = list.filter((p) => p.status !== "open").slice(0, 10);
  if (!list.length) return null;
  const shown = showClosed ? [...open, ...closed] : open;

  return (
    <section className="proposals">
      <h3><BotRegular /> Vorschläge {open.length > 0 && <CounterBadge count={open.length} size="small" />}</h3>
      {!open.length && <p className="hint">Keine offenen Vorschläge. Agenten schlagen Änderungen über MCP vor (<code>propose_changes</code>).</p>}
      <ul className="proposal-list">
        {shown.map((p) => {
          const on = previewId === p.id;
          return (
            <li key={p.id} className={on ? "on" : ""}>
              <div className="head">
                <strong title={p.title}>{p.title}</strong>
                {p.status !== "open" && <Badge appearance="tint" size="small" color={STATUS[p.status].color}>{STATUS[p.status].label}</Badge>}
              </div>
              {p.description && <p className="desc">{p.description}</p>}
              <small className="muted">{counts(p.summary)} · {p.createdBy?.name ?? "Agent"}{p.createdVia === "token" ? " über MCP/API" : ""} · {relTime(p.createdAt)}
                {p.decidedBy && p.status !== "open" ? ` · ${STATUS[p.status].label} von ${p.decidedBy.name}` : ""}</small>
              {p.status === "discarded" && p.error && <small className="muted">Grund: {p.error}</small>}
              {on && previewError && <p className="error-text">{previewError}</p>}
              {on && !previewError && findings && <RuleFindings findings={findings} onFinding={onFinding} />}
              {p.status === "open" && (
                <div className="actions">
                  <Button size="small" appearance={on ? "primary" : "secondary"} icon={on ? <EyeOffRegular /> : <EyeRegular />} onClick={() => onPreview(on ? undefined : p.id)}>
                    {on ? "Vorschau beenden" : "Vorschau"}
                  </Button>
                  {canApply && <Button size="small" icon={<CheckmarkRegular />} disabled={!!busy || (on && !!previewError)} onClick={() => onApply(p)}>Annehmen</Button>}
                  <Button size="small" appearance="subtle" icon={<DismissRegular />} disabled={!!busy} onClick={() => onDiscard(p)}>Verwerfen</Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {closed.length > 0 && <Button size="small" appearance="transparent" onClick={() => setShowClosed((v) => !v)}>{showClosed ? "Erledigte ausblenden" : `Erledigte zeigen (${closed.length})`}</Button>}
    </section>
  );
}

/** Befunde des Regelwerks zur Vorschau: wer annimmt, sieht vorher, was nicht zu den Regeln passt */
function RuleFindings({ findings, onFinding }: { findings: ProposalFinding[]; onFinding?(address: string): void }) {
  const [open, setOpen] = useState(false);
  if (!findings.length) return <p className="proposal-rules ok"><CheckmarkCircleRegular /> Passt zum Regelwerk</p>;
  const errors = findings.filter((f) => f.severity === "error").length, warnings = findings.length - errors;
  const shown = open ? findings : findings.slice(0, 3);
  return (
    <div className={`proposal-rules ${errors ? "error" : "warning"}`}>
      <p><WarningRegular /> Regelwerk: {[errors && `${errors} Fehler`, warnings && `${warnings} ${warnings === 1 ? "Warnung" : "Warnungen"}`].filter(Boolean).join(", ")}</p>
      <ul>
        {shown.map((f, i) => (
          <li key={i}><button type="button" className="link-button" title={`„${f.name}“ auswählen`} onClick={() => onFinding?.(f.address)}><strong>{f.name}</strong></button> {f.message}</li>
        ))}
      </ul>
      {findings.length > 3 && <Button size="small" appearance="transparent" onClick={() => setOpen((v) => !v)}>{open ? "Weniger" : `Alle ${findings.length} zeigen`}</Button>}
    </div>
  );
}
