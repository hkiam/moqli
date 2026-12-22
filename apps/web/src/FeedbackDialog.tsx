/**
 * „Feedback senden“: Fehler, Funktionswunsch oder Frage mit Kontext der aktuellen Ansicht, Bildschirmfoto und
 * Protokoll. Alles Angehängte ist vor dem Senden einsehbar und abwählbar.
 */
import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Checkbox, Field, Input, Tab, TabList, Textarea, Tooltip, ToolbarButton } from "@fluentui/react-components";
import { PersonFeedbackRegular } from "@fluentui/react-icons";
import { api, type FeedbackKind, type FeedbackStatus, type FeedbackSummary } from "./api.ts";
import { baseContext, captureTab, feedbackSource, recentLog, shrink } from "./feedback.ts";
import { attempt, ErrorNote, fmtDate, Modal, notify } from "./ui.tsx";

export const KIND_LABEL: Record<FeedbackKind, string> = { bug: "Fehler", feature: "Funktion", question: "Frage" };
export const STATUS_LABEL: Record<FeedbackStatus, string> = { new: "Neu", in_progress: "In Arbeit", done: "Erledigt", rejected: "Abgelehnt" };
export const STATUS_COLOR: Record<FeedbackStatus, "informative" | "warning" | "success" | "subtle"> = { new: "informative", in_progress: "warning", done: "success", rejected: "subtle" };
const PLACEHOLDER: Record<FeedbackKind, [string, string]> = {
  bug: ["Ein kurzer Titel für das Problem", "Was hast du gemacht, was ist passiert, was hättest du erwartet?"],
  feature: ["Was soll Moqli können?", "Wofür brauchst du es? Wie stellst du es dir vor?"],
  question: ["Deine Frage in einem Satz", "Worum geht es genau?"],
};

/** Schaltfläche für Werkzeugleisten (Editor) */
export function FeedbackToolbarButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip content="Feedback senden" relationship="label">
        <ToolbarButton appearance="subtle" icon={<PersonFeedbackRegular />} onClick={() => setOpen(true)} aria-label="Feedback senden" />
      </Tooltip>
      {open && <FeedbackDialog onClose={() => setOpen(false)} />}
    </>
  );
}

export function FeedbackDialog({ onClose }: { onClose(): void }) {
  // Kontext und Bild beim Öffnen festhalten (so, wie die Ansicht gerade aussieht)
  const initial = useMemo(() => {
    const src = feedbackSource();
    let view: Record<string, unknown> = {};
    let shot: string | undefined;
    try { view = src?.context() ?? {}; } catch { /* Kontext fehlt dann */ }
    try { shot = src?.snapshot?.(); } catch { /* kein Bild */ }
    return { context: { ...baseContext(), ...view }, shot, log: recentLog() };
  }, []);
  const [kind, setKind] = useState<FeedbackKind>("bug");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [withContext, setWithContext] = useState(true);
  const [withShot, setWithShot] = useState(!!initial.shot);
  const [withLog, setWithLog] = useState(initial.log.length > 0);
  const [shot, setShot] = useState<string>();
  const [showContext, setShowContext] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [mine, setMine] = useState<FeedbackSummary[]>();

  useEffect(() => { if (initial.shot) void shrink(initial.shot).then(setShot, () => setShot(initial.shot)); }, [initial.shot]);

  const retake = async () => {
    setHidden(true); // Dialog nicht mit aufnehmen
    try {
      await new Promise((r) => setTimeout(r, 150));
      const url = await captureTab();
      if (url) { setShot(url); setWithShot(true); }
    } catch (e) {
      if ((e as Error).name !== "NotAllowedError") setError(`Bildschirmfoto nicht möglich: ${(e as Error).message}`);
    } finally { setHidden(false); }
  };

  const send = () => attempt(async () => {
    setBusy(true);
    try {
      await api.sendFeedback({
        kind, title: title.trim(), description: description.trim(),
        context: withContext ? initial.context : { url: initial.context["url"] },
        ...(withLog && initial.log.length ? { log: initial.log } : {}),
        ...(withShot && shot ? { screenshot: shot } : {}),
      });
      notify("Danke! Deine Rückmeldung ist angekommen.");
      onClose();
    } finally { setBusy(false); }
  }, setError);

  if (hidden) return null;
  const [ph1, ph2] = PLACEHOLDER[kind];
  const ctxSummary = [initial.context["file"] && `Datei „${String((initial.context["file"] as { name?: string }).name ?? "")}“`, initial.context["page"] && `Seite „${String((initial.context["page"] as { name?: string }).name ?? "")}“`, Array.isArray(initial.context["selection"]) && (initial.context["selection"] as unknown[]).length && `${(initial.context["selection"] as unknown[]).length} gewählte Ebene(n)`].filter(Boolean).join(", ");

  return (
    <Modal title="Feedback senden" onClose={onClose}>
      <div className="feedback">
        <Field label="Art">
          <TabList className="fb-kind" selectedValue={kind} onTabSelect={(_, d) => setKind(d.value as FeedbackKind)} appearance="subtle-circular" size="small">
            {(Object.keys(KIND_LABEL) as FeedbackKind[]).map((k) => <Tab key={k} value={k}>{KIND_LABEL[k]}</Tab>)}
          </TabList>
        </Field>
        <Field label="Titel" required>
          <Input value={title} onChange={(_, d) => setTitle(d.value)} placeholder={ph1} maxLength={200} autoFocus />
        </Field>
        <Field label="Beschreibung">
          <Textarea value={description} onChange={(_, d) => setDescription(d.value)} placeholder={ph2} rows={6} resize="vertical" />
        </Field>

        <div className="fb-attach">
          <strong>Anhängen</strong>
          <Checkbox checked={withContext} onChange={(_, d) => setWithContext(!!d.checked)} label="Kontext der Ansicht" />
          <p className="muted small fb-indent">
            {ctxSummary || "Adresse, Browser und Fenstergröße"}{ctxSummary ? ", Zoom, Modus, Browser" : ""}.{" "}
            <Button size="small" appearance="transparent" onClick={() => setShowContext(!showContext)}>{showContext ? "Ausblenden" : "Anzeigen"}</Button>
          </p>
          {showContext && <pre className="fb-json">{JSON.stringify(initial.context, null, 2)}</pre>}

          <Checkbox checked={withShot && !!shot} disabled={!shot} onChange={(_, d) => setWithShot(!!d.checked)} label={initial.shot ? "Bildschirmfoto der Zeichenfläche" : "Bildschirmfoto"} />
          {shot && <img className="fb-shot" src={shot} alt="Vorschau des Bildschirmfotos" />}
          <div className="fb-indent">
            <Button size="small" onClick={() => void retake()}>{shot ? "Ganzes Fenster aufnehmen …" : "Bildschirmfoto aufnehmen …"}</Button>
          </div>

          <Checkbox checked={withLog} disabled={!initial.log.length} onChange={(_, d) => setWithLog(!!d.checked)}
            label={initial.log.length ? `Protokoll (${initial.log.length} Einträge: Fehler, Warnungen, fehlgeschlagene Anfragen)` : "Protokoll (keine Fehler aufgezeichnet)"} />
        </div>

        <ErrorNote error={error} />
        <MyFeedback mine={mine} onLoad={() => void api.myFeedback().then(setMine, () => setMine([]))} />
        <div className="dialog-actions">
          <Button onClick={onClose}>Schließen</Button>
          <Button appearance="primary" disabled={!title.trim() || busy} onClick={() => void send()}>{busy ? "Sende …" : "Senden"}</Button>
        </div>
      </div>
    </Modal>
  );
}

function MyFeedback({ mine, onLoad }: { mine: FeedbackSummary[] | undefined; onLoad(): void }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="fb-mine" open={open} onToggle={(e) => { const o = (e.target as HTMLDetailsElement).open; setOpen(o); if (o && !mine) onLoad(); }}>
      <summary>Meine bisherigen Rückmeldungen</summary>
      {!mine ? <p className="muted small">Lade …</p> : !mine.length ? <p className="muted small">Noch keine.</p> : (
        <ul>
          {mine.map((f) => (
            <li key={f.id}>
              <Badge appearance="tint" color={STATUS_COLOR[f.status]} size="small">{STATUS_LABEL[f.status]}</Badge>{" "}
              <span>{f.title}</span> <small className="muted">{KIND_LABEL[f.kind]} · {fmtDate(f.createdAt)}</small>
              {f.resolution && <div className="muted small fb-resolution">{f.resolution}</div>}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
