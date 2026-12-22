/**
 * Usability-Test durchführen (öffentlicher Testlink /t/<token>, ohne Anmeldung): Einleitung, je Aufgabe den
 * Prototyp ab dem Start-Bildschirm, gelöst sobald ein Ziel-Bildschirm erscheint (oder aufgegeben, oder Zeit
 * abgelaufen), danach die Einschätzung „Wie leicht war das?“ (1–7). Aufgezeichnet werden Bildschirmfolge und Klicks.
 */
import { useEffect, useRef, useState } from "react";
import { Button, Field, Input, Spinner, Textarea } from "@fluentui/react-components";
import { CheckmarkCircleRegular, FlagRegular, InfoRegular } from "@fluentui/react-icons";
import { buildChildIndex } from "@moqli/model";
import { createContext, type RenderContext } from "@moqli/render";
import { api, type PublicUsabilityTest, type UsabilityOutcome, type UsabilityResult } from "./api.ts";
import { loadCanvasKitBrowser } from "./canvaskit.ts";
import { PrototypePlayer, type TrackEvent } from "./PrototypePlayer.tsx";
import { Note } from "./ui.tsx";

type Phase =
  | { kind: "intro" }
  | { kind: "brief"; index: number }
  | { kind: "run"; index: number }
  | { kind: "rate"; index: number; outcome: UsabilityOutcome; durationMs: number }
  | { kind: "done" };

const SEQ = [1, 2, 3, 4, 5, 6, 7];
const OUTCOME_TEXT: Record<UsabilityOutcome, string> = { success: "Geschafft!", "gave-up": "Aufgabe übersprungen", timeout: "Die Zeit ist abgelaufen" };

export function UsabilityRunner({ token }: { token: string }) {
  const [test, setTest] = useState<PublicUsabilityTest>();
  const [error, setError] = useState<string>();
  const [ctx, setCtx] = useState<RenderContext>();
  const [progress, setProgress] = useState("Lade Prototyp …");
  const [phase, setPhase] = useState<Phase>({ kind: "intro" });
  const [participant, setParticipant] = useState("");
  const [session, setSession] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [showTask, setShowTask] = useState(false);
  const [rating, setRating] = useState<number>();
  const [comment, setComment] = useState("");
  const rec = useRef<{ t0: number; path: UsabilityResult["path"]; clicks: UsabilityResult["clicks"] }>({ t0: 0, path: [], clicks: [] });

  // Test und Prototyp laden (gleich beim Öffnen, damit es nach der Einleitung sofort losgeht)
  useEffect(() => {
    let off = false;
    document.title = "Usability-Test – Moqli";
    (async () => {
      const t = await api.publicTest(token);
      if (off) return;
      setTest(t);
      document.title = `${t.title} – Usability-Test`;
      const [doc, ck] = await Promise.all([api.publicTestDocument(token), loadCanvasKitBrowser()]);
      if (off) return;
      const images = await api.imagesFrom(`/api/ut/${token}`, doc, (d, n) => !off && setProgress(`Lade Bilder … ${d}/${n}`));
      if (off) return;
      setCtx({ ...createContext(ck, doc, images), children: buildChildIndex(doc) });
    })().catch((e: Error) => setError(e.message));
    return () => { off = true; };
  }, [token]);

  const task = test && "index" in phase ? test.tasks[phase.index] : undefined;

  const finishing = useRef(false);
  const finishTask = (outcome: UsabilityOutcome) => {
    if (phase.kind !== "run" || finishing.current) return;
    finishing.current = true;
    const durationMs = Math.round(performance.now() - rec.current.t0);
    const index = phase.index;
    // Ziel kurz zeigen, bevor die Einschätzung kommt
    window.setTimeout(() => {
      finishing.current = false;
      setRating(undefined);
      setComment("");
      setShowTask(false);
      setPhase({ kind: "rate", index, outcome, durationMs });
    }, outcome === "success" ? 700 : 0);
  };
  const finishRef = useRef(finishTask);
  finishRef.current = finishTask;

  // Zeitlimit
  useEffect(() => {
    if (phase.kind !== "run" || !task?.timeLimitSec) return;
    const id = window.setTimeout(() => finishRef.current("timeout"), task.timeLimitSec * 1000);
    return () => window.clearTimeout(id);
  }, [phase, task]);

  const startTask = (index: number) => {
    rec.current = { t0: performance.now(), path: [], clicks: [] };
    setShowTask(false);
    setPhase({ kind: "run", index });
  };

  const onTrack = (e: TrackEvent) => {
    if (phase.kind !== "run" || !task || finishing.current) return;
    const r = rec.current;
    const t = Math.round(performance.now() - r.t0);
    if (e.type === "screen") {
      if (r.path.length < 500) r.path.push({ screen: e.screen, t });
      if (task.success.includes(e.screen)) finishRef.current("success");
    } else if (r.clicks.length < 1000) r.clicks.push({ screen: e.screen, x: Math.round(e.x * 10) / 10, y: Math.round(e.y * 10) / 10, t, hit: e.hit });
  };

  const begin = async () => {
    setBusy(true);
    try {
      const s = await api.startTestSession(token, { ...(participant.trim() ? { participant: participant.trim() } : {}), viewport: { w: window.innerWidth, h: window.innerHeight } });
      setSession(s.id);
      setPhase(test!.tasks.length ? { kind: "brief", index: 0 } : { kind: "done" });
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };

  const submit = async () => {
    if (phase.kind !== "rate" || !task || !session) return;
    setBusy(true);
    try {
      await api.submitTestResult(token, session, {
        taskId: task.id, outcome: phase.outcome, durationMs: phase.durationMs, path: rec.current.path, clicks: rec.current.clicks,
        ...(rating ? { rating } : {}), ...(comment.trim() ? { comment: comment.trim() } : {}),
      });
      const next = phase.index + 1;
      if (next < test!.tasks.length) setPhase({ kind: "brief", index: next });
      else { await api.finishTestSession(token, session); setPhase({ kind: "done" }); }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };

  if (error) return <div className="center ut-page"><Note intent="error">{error}</Note></div>;
  if (!test) return <div className="center"><Spinner /></div>;
  const total = test.tasks.length;

  return (
    <div className="ut-page">
      {phase.kind === "run" && task && ctx && (
        <PrototypePlayer key={`${task.id}-${phase.index}`} ctx={ctx} assetBase={`/api/ut/${token}`} pageId={task.pageId ?? ""} start={task.start} onClose={() => {}} onTrack={onTrack}
          bar={(
            <>
              <span className="ut-step">Aufgabe {phase.index + 1} von {total}</span>
              <span className="proto-title">{task.title}</span>
              <Button size="small" appearance="subtle" icon={<InfoRegular />} onClick={() => setShowTask((v) => !v)} aria-expanded={showTask}>Aufgabe</Button>
              <Button size="small" appearance="subtle" icon={<FlagRegular />} onClick={() => finishTask("gave-up")}>Aufgeben</Button>
            </>
          )} />
      )}
      {phase.kind === "run" && task && showTask && (
        <div className="ut-hint" role="note"><strong>{task.title}</strong>{task.description && <p>{task.description}</p>}</div>
      )}
      {phase.kind !== "run" && (
        <div className="ut-card" role="dialog" aria-modal="true" aria-labelledby="ut-head">
          {phase.kind === "intro" && (
            <>
              <h1 id="ut-head">{test.title}</h1>
              {test.intro ? <p className="ut-intro">{test.intro}</p> : <p className="ut-intro">Du bekommst {total} {total === 1 ? "Aufgabe" : "Aufgaben"} und löst sie in einem klickbaren Prototyp. Es gibt kein Richtig oder Falsch – getestet wird das Design, nicht du.</p>}
              <p className="muted">Aufgezeichnet werden nur Klicks und die Abfolge der Bildschirme im Prototyp.</p>
              <Field label="Name (freiwillig)"><Input value={participant} onChange={(_, d) => setParticipant(d.value)} maxLength={100} /></Field>
              <div className="ut-actions">
                {!ctx && <span className="muted"><Spinner size="extra-tiny" /> {progress}</span>}
                <Button appearance="primary" disabled={busy || !ctx} onClick={() => void begin()}>Test starten</Button>
              </div>
            </>
          )}
          {phase.kind === "brief" && task && (
            <>
              <p className="ut-step">Aufgabe {phase.index + 1} von {total}</p>
              <h1 id="ut-head">{task.title}</h1>
              {task.description && <p className="ut-intro">{task.description}</p>}
              {task.timeLimitSec && <p className="muted">Zeit: höchstens {task.timeLimitSec >= 120 ? `${Math.round(task.timeLimitSec / 60)} Minuten` : `${task.timeLimitSec} Sekunden`}</p>}
              <p className="muted">Wenn du nicht weiterkommst, kannst du die Aufgabe jederzeit aufgeben.</p>
              <div className="ut-actions"><Button appearance="primary" onClick={() => startTask(phase.index)}>Aufgabe starten</Button></div>
            </>
          )}
          {phase.kind === "rate" && task && (
            <>
              <p className="ut-step">Aufgabe {phase.index + 1} von {total}</p>
              <h1 id="ut-head">{phase.outcome === "success" && <CheckmarkCircleRegular className="ut-ok" />} {OUTCOME_TEXT[phase.outcome]}</h1>
              <fieldset className="ut-seq">
                <legend>Wie leicht oder schwer war diese Aufgabe?</legend>
                <div role="radiogroup" aria-label="Einschätzung von 1 (sehr schwer) bis 7 (sehr leicht)">
                  {SEQ.map((v) => <button key={v} role="radio" aria-checked={rating === v} className={rating === v ? "on" : ""} onClick={() => setRating(v)}>{v}</button>)}
                </div>
                <div className="ut-scale"><span>sehr schwer</span><span>sehr leicht</span></div>
              </fieldset>
              <Field label="Möchtest du etwas anmerken? (freiwillig)"><Textarea value={comment} onChange={(_, d) => setComment(d.value)} maxLength={2000} resize="vertical" /></Field>
              <div className="ut-actions"><Button appearance="primary" disabled={busy} onClick={() => void submit()}>{phase.index + 1 < total ? "Weiter" : "Abschließen"}</Button></div>
            </>
          )}
          {phase.kind === "done" && (
            <>
              <h1 id="ut-head"><CheckmarkCircleRegular className="ut-ok" /> Vielen Dank!</h1>
              <p className="ut-intro">Deine Antworten sind gespeichert. Du kannst dieses Fenster jetzt schließen.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
