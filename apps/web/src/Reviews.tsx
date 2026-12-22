/**
 * Freigaben im Viewer: anfordern (ab Rolle „Bearbeiten“), entscheiden (eingetragene prüfende Personen),
 * zurückziehen. Dieselben Daten gibt es über REST, MCP (`list_reviews`) und Webhooks.
 */
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Checkbox, Field, Input, Textarea } from "@fluentui/react-components";
import { CheckmarkCircleRegular, ArrowUndoRegular, EditRegular } from "@fluentui/react-icons";
import { api, REVIEW_STATUS_LABEL, type FileMeta, type Review, type ReviewStatus } from "./api.ts";
import { useSession } from "./session.tsx";
import { attempt, clickable, confirmAction, fmtDate, Modal, notify, relTime } from "./ui.tsx";

const COLOR: Record<ReviewStatus, "warning" | "success" | "danger" | "subtle"> = { open: "warning", approved: "success", changes_requested: "danger", cancelled: "subtle" };

export function ReviewsSection({ meta, selected, canWrite, refreshKey, onZoomTo, setError }: {
  meta: FileMeta; selected: { nodeId: string; name: string } | undefined; canWrite: boolean; refreshKey: number;
  onZoomTo(nodeId: string): void; setError(e: string | undefined): void;
}) {
  const { me } = useSession();
  const [list, setList] = useState<Review[]>([]);
  const [asking, setAsking] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const reload = useCallback(() => { api.reviews(meta.id).then(setList).catch((e: Error) => setError(e.message)); }, [meta.id, setError]);
  useEffect(reload, [reload, refreshKey, meta.version]);

  const shown = list.filter((r) => showClosed || r.status === "open" || r.status === "changes_requested");
  const closed = list.length - list.filter((r) => r.status === "open" || r.status === "changes_requested").length;
  const userId = me.user?.id;

  return (
    <section className="reviews">
      <h3>Freigaben</h3>
      {shown.length === 0 && <p className="hint">Keine offenen Freigaben.{canWrite ? " Frame wählen und Freigabe anfordern – prüfende Personen sehen sie unter „Erwähnungen“." : ""}</p>}
      <ul className="review-list">
        {shown.map((r) => {
          const mine = r.reviewers.find((x) => x.id === userId);
          return (
            <li key={r.id}>
              <div className="review-head">
                <strong {...(r.node ? clickable(() => onZoomTo(r.node!.id)) : {})} className={r.node ? "link" : ""}>{r.title}</strong>
                <Badge size="small" appearance="tint" color={COLOR[r.status]}>{REVIEW_STATUS_LABEL[r.status]}</Badge>
                {r.outdated && r.status !== "cancelled" && <Badge size="small" appearance="tint" color="warning" title={`Angefragt für Version ${r.version}, seitdem geändert`}>geändert</Badge>}
                {r.overdue && <Badge size="small" appearance="tint" color="danger">überfällig</Badge>}
              </div>
              <div className="hint">
                {r.node ? r.node.name : `ganze Datei`} · v{r.version} · {r.requestedBy?.name ?? "unbekannt"} {relTime(r.createdAt)}{r.dueAt ? ` · bis ${fmtDate(r.dueAt)}` : ""}
              </div>
              {r.description && <p className="review-desc">{r.description}</p>}
              {!!r.issues?.length && (
                <div className="review-issues">
                  {r.issues.map((i) => (
                    <a key={`${i.system}-${i.key}`} href={i.url} target="_blank" rel="noreferrer" title={i.system === "jira" ? "Vorgang in Jira" : "Work Item in Azure DevOps"}>
                      {i.system === "jira" ? "Jira" : "Azure DevOps"} {i.system === "jira" ? i.key : `#${i.key}`}
                    </a>
                  ))}
                </div>
              )}
              <ul className="reviewers">
                {r.reviewers.map((x) => (
                  <li key={x.id}>
                    <span className={`status-dot ${x.decision === "approved" ? "done" : x.decision === "changes_requested" ? "changed" : "ready"}`} />
                    {x.name}{x.decision ? `: ${x.decision === "approved" ? "freigegeben" : "Änderungen gewünscht"}` : ""}
                    {x.comment && <span className="hint"> – „{x.comment}“</span>}
                  </li>
                ))}
              </ul>
              {mine && r.status !== "cancelled" && <Decide review={r} decided={mine.decision} onDone={reload} setError={setError} />}
              {r.status !== "cancelled" && r.status !== "approved" && (r.requestedBy?.id === userId || canWrite) && (
                <Button size="small" appearance="subtle" icon={<ArrowUndoRegular />} onClick={() => void attempt(async () => {
                  if (!(await confirmAction({ title: "Freigabe zurückziehen?", body: "Die prüfenden Personen sehen sie dann nicht mehr als Aufgabe.", confirm: "Zurückziehen" }))) return;
                  await api.cancelReview(r.id); reload(); notify("Freigabe zurückgezogen");
                }, setError)}>Zurückziehen</Button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="row">
        {canWrite && <Button size="small" icon={<CheckmarkCircleRegular />} onClick={() => setAsking(true)}>{selected ? "Freigabe für Auswahl anfordern" : "Freigabe für Version anfordern"}</Button>}
        {closed > 0 && <Button size="small" appearance="transparent" onClick={() => setShowClosed(!showClosed)}>{showClosed ? "Abgeschlossene ausblenden" : `${closed} abgeschlossene zeigen`}</Button>}
      </div>
      {asking && <RequestDialog meta={meta} selected={selected} onClose={() => setAsking(false)} onDone={() => { setAsking(false); reload(); }} />}
    </section>
  );
}

function Decide({ review, decided, onDone, setError }: { review: Review; decided: string | null; onDone(): void; setError(e: string | undefined): void }) {
  const [comment, setComment] = useState("");
  const [open, setOpen] = useState(!decided);
  const go = (d: "approved" | "changes_requested") => void attempt(async () => {
    await api.decideReview(review.id, d, comment || undefined);
    setComment(""); setOpen(false); onDone();
    notify(d === "approved" ? "Freigegeben" : "Änderungswunsch gesendet");
  }, setError);
  if (!open) return <Button size="small" appearance="subtle" icon={<EditRegular />} onClick={() => setOpen(true)}>Entscheidung ändern</Button>;
  return (
    <div className="decide">
      <Textarea size="small" placeholder="Kommentar (optional)" value={comment} onChange={(_, d) => setComment(d.value)} aria-label="Kommentar zur Entscheidung" />
      <div className="row">
        <Button size="small" appearance="primary" onClick={() => go("approved")}>Freigeben</Button>
        <Button size="small" onClick={() => go("changes_requested")}>Änderungen wünschen</Button>
      </div>
    </div>
  );
}

function RequestDialog({ meta, selected, onClose, onDone }: { meta: FileMeta; selected: { nodeId: string; name: string } | undefined; onClose(): void; onDone(): void }) {
  const { me } = useSession();
  const [people, setPeople] = useState<{ id: string; name: string; email: string }[]>();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState(selected ? `${selected.name} freigeben` : `Version ${meta.version} freigeben`);
  const [description, setDescription] = useState("");
  const [due, setDue] = useState("");
  const [error, setError] = useState<string>();
  useEffect(() => { api.people(meta.id).then((p) => setPeople(p.filter((x) => x.id !== me.user?.id))).catch((e: Error) => setError(e.message)); }, [meta.id, me.user?.id]);
  const submit = () => void attempt(async () => {
    await api.requestReview(meta.id, {
      title, reviewers: [...chosen], ...(selected ? { nodeId: selected.nodeId } : {}),
      ...(description ? { description } : {}), ...(due ? { dueAt: new Date(`${due}T17:00:00`).toISOString() } : {}),
    });
    notify("Freigabe angefordert"); onDone();
  }, setError);
  return (
    <Modal title="Freigabe anfordern" onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="hint">{selected ? `Für „${selected.name}“ in Version ${meta.version}.` : `Für die ganze Datei in Version ${meta.version}.`} Ändert sich das Design danach, wird die Freigabe als „geändert“ markiert.</p>
        <Field label="Titel" required><Input value={title} onChange={(_, d) => setTitle(d.value)} /></Field>
        <Field label="Worauf achten?"><Textarea value={description} onChange={(_, d) => setDescription(d.value)} /></Field>
        <Field label="Frist"><Input type="date" value={due} onChange={(_, d) => setDue(d.value)} /></Field>
        {/* Gruppe statt Field: Field würde „required“ und seine ID an jedes Kästchen weitergeben (dann wäre jedes einzelne Pflicht) */}
        <div role="group" aria-labelledby="review-people-label" className="field-group">
          <span id="review-people-label" className="field-label">Prüfende Personen <span aria-hidden>*</span></span>
          <div className="people-pick">
            {people?.length === 0 && <span className="hint">Niemand sonst hat Zugriff auf diese Datei.</span>}
            {people?.map((p) => (
              <Checkbox key={p.id} label={`${p.name} (${p.email})`} checked={chosen.has(p.id)}
                onChange={(_, d) => setChosen((s) => { const n = new Set(s); if (d.checked) n.add(p.id); else n.delete(p.id); return n; })} />
            ))}
          </div>
          {error && <span className="error" role="alert">{error}</span>}
        </div>
        <div className="row">
          <Button appearance="primary" type="submit" disabled={!title.trim() || chosen.size === 0}>Anfordern</Button>
          <Button onClick={onClose}>Abbrechen</Button>
        </div>
      </form>
    </Modal>
  );
}
