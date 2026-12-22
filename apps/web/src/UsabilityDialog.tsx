/**
 * Usability-Tests einer Datei: Aufgabentests auf dem Prototyp der gespeicherten Version anlegen (Start- und
 * Ziel-Bildschirme, Zeitlimit), Testlink freigeben und kopieren, Ergebnisse auswerten (Erfolg, Zeit, Fehlklicks,
 * Einschätzung, häufigste Klickpfade, Klick-Heatmap je Bildschirm, Kommentare).
 */
import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Input, Select, Spinner, Textarea } from "@fluentui/react-components";
import { AddRegular, ArrowDownloadRegular, ArrowLeftRegular, ArrowSyncRegular, CopyRegular, DeleteRegular, DismissRegular } from "@fluentui/react-icons";
import type { FrameEntry, MoqliDocument } from "@moqli/model";
import { api, type UsabilityResults, type UsabilityStatus, type UsabilityTest } from "./api.ts";
import { confirmAction, Modal, notify } from "./ui.tsx";
import { findFrame, frameGroups, useWholeFileFrames, type FrameGroup } from "./wholefileframes.ts";

const STATUS_LABEL: Record<UsabilityStatus, string> = { draft: "Entwurf", open: "Offen", closed: "Beendet" };
const STATUS_COLOR = { draft: "informative", open: "success", closed: "subtle" } as const;

type Draft = { id?: string; title: string; description: string; start: string; success: string[]; timeLimitSec?: number };
const emptyTask = (start = ""): Draft => ({ title: "", description: "", start, success: [] });

/**
 * Bildschirme (oberste Frames) je Seite. Große Dateien (seitenweise geöffnet, Strang Q): nicht geladene Seiten aus der
 * Liste des Servers – gespeicherte Version, auf der auch die Tests laufen.
 */
function useScreens(doc: MoqliDocument): { groups: FrameGroup[]; partial: boolean; loading: boolean } {
  const whole = useWholeFileFrames({ stored: true });
  const groups = useMemo(() => frameGroups(doc, whole.active ? whole : undefined, true), [doc, whole.index]); // eslint-disable-line react-hooks/exhaustive-deps
  return { groups, partial: whole.active && whole.index === null, loading: whole.active && whole.index === undefined };
}

const pct = (v: number | null) => (v === null ? "–" : `${Math.round(v * 100)} %`);
const secs = (ms: number | null) => (ms === null ? "–" : ms < 60_000 ? `${(ms / 1000).toFixed(1).replace(".", ",")} s` : `${Math.floor(ms / 60_000)}:${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")} min`);

export function UsabilityDialog({ fileId, doc, editable, selectedFrame, onClose }: {
  fileId: string; doc: MoqliDocument; editable: boolean;
  /** oberster Frame der Auswahl (Vorschlag für Start- und Ziel-Bildschirm) */
  selectedFrame: string | undefined;
  onClose(): void;
}) {
  const [tests, setTests] = useState<UsabilityTest[]>();
  const [view, setView] = useState<{ kind: "list" } | { kind: "edit"; test?: UsabilityTest } | { kind: "results"; id: string }>({ kind: "list" });
  const reload = () => api.usabilityTests(fileId).then(setTests).catch((e: Error) => notify(e.message, "error"));
  useEffect(() => { void reload(); }, [fileId]);
  const title = view.kind === "edit" ? (view.test ? "Usability-Test bearbeiten" : "Neuer Usability-Test") : "Usability-Tests";

  return (
    <Modal title={title} onClose={onClose} wide>
      {view.kind === "list" && (
        <TestList tests={tests} editable={editable} onNew={() => setView({ kind: "edit" })} onEdit={(t) => setView({ kind: "edit", test: t })}
          onResults={(t) => setView({ kind: "results", id: t.id })} onChanged={reload} />
      )}
      {view.kind === "edit" && (
        <TestEditor fileId={fileId} doc={doc} test={view.test} selectedFrame={selectedFrame} onDone={() => { void reload(); setView({ kind: "list" }); }} />
      )}
      {view.kind === "results" && <Results id={view.id} doc={doc} fileId={fileId} onBack={() => setView({ kind: "list" })} />}
    </Modal>
  );
}

function TestList({ tests, editable, onNew, onEdit, onResults, onChanged }: {
  tests: UsabilityTest[] | undefined; editable: boolean; onNew(): void; onEdit(t: UsabilityTest): void; onResults(t: UsabilityTest): void; onChanged(): void;
}) {
  const copy = async (t: UsabilityTest) => { await navigator.clipboard.writeText(t.url); notify("Testlink kopiert"); };
  const setStatus = async (t: UsabilityTest, status: UsabilityStatus) => { await api.updateUsabilityTest(t.id, { status }).catch((e: Error) => notify(e.message, "error")); onChanged(); };
  const rotate = async (t: UsabilityTest) => {
    if (!(await confirmAction({ title: "Neuen Testlink erzeugen?", body: "Der bisherige Link funktioniert danach nicht mehr.", confirm: "Neuer Link" }))) return;
    await api.rotateUsabilityToken(t.id);
    onChanged();
  };
  const remove = async (t: UsabilityTest) => {
    if (!(await confirmAction({ title: `„${t.title}“ löschen?`, body: t.sessions ? `${t.sessions} Testläufe und ihre Ergebnisse werden mit gelöscht.` : undefined, confirm: "Löschen", danger: true }))) return;
    await api.deleteUsabilityTest(t.id);
    onChanged();
  };
  if (!tests) return <Spinner />;
  return (
    <div className="ut-list">
      <p className="hint">Aufgabentests auf dem Prototyp der <b>gespeicherten Version</b>. Teilnehmende öffnen den Testlink ohne Anmeldung, lösen Aufgaben und schätzen ein, wie leicht es war. Aufgezeichnet werden Klicks und Klickpfade.</p>
      {!tests.length && <p className="hint">Noch keine Tests.</p>}
      <ul>
        {tests.map((t) => (
          <li key={t.id}>
            <div className="ut-row">
              <strong>{t.title}</strong>
              <Badge appearance="tint" color={STATUS_COLOR[t.status]}>{STATUS_LABEL[t.status]}</Badge>
              <span className="muted">{t.tasks.length} {t.tasks.length === 1 ? "Aufgabe" : "Aufgaben"} · {t.completed}/{t.sessions} Testläufe abgeschlossen</span>
            </div>
            <div className="ut-row">
              {editable && (
                <Select size="small" aria-label="Status" value={t.status} onChange={(_, d) => void setStatus(t, d.value as UsabilityStatus)}>
                  {(Object.keys(STATUS_LABEL) as UsabilityStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                </Select>
              )}
              <Button size="small" icon={<CopyRegular />} disabled={t.status !== "open"} title={t.status !== "open" ? "Erst freigeben (Status „Offen“)" : t.url} onClick={() => void copy(t)}>Link kopieren</Button>
              <Button size="small" appearance="primary" disabled={!t.sessions} onClick={() => onResults(t)}>Ergebnisse</Button>
              {editable && <Button size="small" appearance="subtle" onClick={() => onEdit(t)}>Bearbeiten</Button>}
              {editable && <Button size="small" appearance="subtle" icon={<ArrowSyncRegular />} title="Neuer Testlink" onClick={() => void rotate(t)} />}
              {editable && <Button size="small" appearance="subtle" icon={<DeleteRegular />} title="Löschen" onClick={() => void remove(t)} />}
            </div>
          </li>
        ))}
      </ul>
      {editable ? <Button appearance="primary" icon={<AddRegular />} onClick={onNew}>Neuer Test</Button> : <p className="hint">Tests anlegen und ändern können Personen mit Bearbeitungsrecht.</p>}
    </div>
  );
}

function TestEditor({ fileId, doc, test, selectedFrame, onDone }: { fileId: string; doc: MoqliDocument; test: UsabilityTest | undefined; selectedFrame: string | undefined; onDone(): void }) {
  const { groups, partial, loading } = useScreens(doc);
  const [title, setTitle] = useState(test?.title ?? "");
  const [intro, setIntro] = useState(test?.intro ?? "");
  const [tasks, setTasks] = useState<Draft[]>(() => test?.tasks.map((t) => ({ ...t })) ?? [emptyTask(selectedFrame)]);
  const [busy, setBusy] = useState(false);
  const locked = new Set(test && test.sessions ? test.tasks.map((t) => t.id) : []);
  // gleichnamige Bildschirme unterscheidbar machen (Position)
  const label = useMemo(() => {
    const count = new Map<string, number>();
    for (const g of groups) for (const f of g.frames) count.set(f.name, (count.get(f.name) ?? 0) + 1);
    return (n: Pick<FrameEntry, "name" | "x" | "y">) => ((count.get(n.name) ?? 0) > 1 ? `${n.name} (${Math.round(n.x)}, ${Math.round(n.y)})` : n.name);
  }, [groups]);
  const name = (id: string) => { const f = findFrame(groups, id); const n = doc.nodes[id]; return f ? label(f) : n ? label({ name: n.name, x: n.transform[4], y: n.transform[5] }) : loading ? "…" : id; };
  const set = (i: number, patch: Partial<Draft>) => setTasks((ts) => ts.map((t, k) => (k === i ? { ...t, ...patch } : t)));
  const frameOptions = groups.map((g) => (
    <optgroup key={g.pageId} label={g.loaded ? g.page : `${g.page} (nicht geladen)`}>{g.frames.map((f) => <option key={f.id} value={f.id}>{label(f)}</option>)}</optgroup>
  ));
  const problem = !title.trim() ? "Titel fehlt" : tasks.find((t) => !t.title.trim() || !t.start || !t.success.length) ? "Jede Aufgabe braucht Titel, Start- und mindestens einen Ziel-Bildschirm" : undefined;

  const save = async (status?: UsabilityStatus) => {
    setBusy(true);
    try {
      const body = { title: title.trim(), intro, tasks: tasks.map((t) => ({ ...t, title: t.title.trim() })), ...(status ? { status } : {}) };
      if (test) await api.updateUsabilityTest(test.id, body);
      else await api.createUsabilityTest(fileId, body);
      notify(status === "open" ? "Test freigegeben – Link in der Liste kopieren" : "Gespeichert");
      onDone();
    } catch (e) { notify((e as Error).message, "error"); }
    finally { setBusy(false); }
  };

  return (
    <div className="ut-edit">
      {loading && <div className="hint" data-testid="ut-screens-loading"><Spinner size="extra-tiny" label="Bildschirme aller Seiten werden ermittelt …" labelPosition="after" /></div>}
      {partial && <p className="hint" data-testid="ut-screens-partial">Große Datei: Zur Auswahl stehen nur Bildschirme der geladenen Seiten – die Liste aller Seiten ist gerade nicht verfügbar. Weitere Seiten öffnen, um deren Bildschirme zu wählen.</p>}
      <label>Titel<Input value={title} onChange={(_, d) => setTitle(d.value)} maxLength={200} placeholder="z. B. Navigation im Dashboard" /></label>
      <label>Einleitung für Teilnehmende (freiwillig)<Textarea value={intro} onChange={(_, d) => setIntro(d.value)} maxLength={5000} resize="vertical" /></label>
      {tasks.map((t, i) => {
        const fixed = !!t.id && locked.has(t.id);
        return (
          <fieldset key={t.id ?? `n${i}`} className="ut-task">
            <legend>Aufgabe {i + 1}</legend>
            <label>Aufgabe<Input value={t.title} onChange={(_, d) => set(i, { title: d.value })} maxLength={200} placeholder="z. B. Finde die Urlaubsanträge von Anna" /></label>
            <label>Hinweis (freiwillig)<Textarea value={t.description} onChange={(_, d) => set(i, { description: d.value })} maxLength={2000} resize="vertical" /></label>
            <div className="ut-task-grid">
              <label>Start-Bildschirm
                <Select value={t.start} disabled={fixed} onChange={(_, d) => set(i, { start: d.value })}>
                  <option value="">–</option>
                  {t.start && !findFrame(groups, t.start) && <option value={t.start}>{name(t.start)}</option>}
                  {frameOptions}
                </Select>
              </label>
              <label>Zeitlimit (Sekunden, freiwillig)
                <Input type="number" min={10} max={3600} value={t.timeLimitSec ? String(t.timeLimitSec) : ""} onChange={(_, d) => { const v = Number(d.value); set(i, { timeLimitSec: v >= 10 ? Math.min(3600, Math.round(v)) : undefined }); }} />
              </label>
            </div>
            <div>
              <span className="ut-label">Ziel-Bildschirme (gelöst, sobald einer erscheint)</span>
              <div className="ut-chips">
                {t.success.map((id) => (
                  <span key={id} className="ut-chip">{name(id)}{!fixed && <button aria-label={`${name(id)} entfernen`} onClick={() => set(i, { success: t.success.filter((x) => x !== id) })}><DismissRegular /></button>}</span>
                ))}
                {!fixed && (
                  <Select size="small" aria-label="Ziel-Bildschirm hinzufügen" value="" onChange={(_, d) => { if (d.value && !t.success.includes(d.value)) set(i, { success: [...t.success, d.value] }); }}>
                    <option value="">+ Ziel hinzufügen</option>{frameOptions}
                  </Select>
                )}
                {!fixed && selectedFrame && !t.success.includes(selectedFrame) && selectedFrame !== t.start && (
                  <Button size="small" appearance="subtle" onClick={() => set(i, { success: [...t.success, selectedFrame] })}>Auswahl ({name(selectedFrame)})</Button>
                )}
              </div>
            </div>
            {fixed ? <p className="hint">Hat schon Testläufe: Start und Ziele sind fest. Für andere Ziele eine neue Aufgabe anlegen.</p>
              : tasks.length > 1 && <Button size="small" appearance="subtle" icon={<DeleteRegular />} onClick={() => setTasks((ts) => ts.filter((_, k) => k !== i))}>Aufgabe entfernen</Button>}
          </fieldset>
        );
      })}
      <div className="ut-row">
        <Button icon={<AddRegular />} disabled={tasks.length >= 20} onClick={() => setTasks((ts) => [...ts, emptyTask(ts[ts.length - 1]?.start ?? selectedFrame)])}>Aufgabe hinzufügen</Button>
        <div className="spacer" />
        {problem && <span className="muted">{problem}</span>}
        <Button onClick={onDone}>Abbrechen</Button>
        <Button disabled={busy || !!problem} onClick={() => void save()}>Speichern</Button>
        {(!test || test.status === "draft") && <Button appearance="primary" disabled={busy || !!problem} onClick={() => void save("open")}>Speichern und freigeben</Button>}
      </div>
    </div>
  );
}

function Results({ id, doc, fileId, onBack }: { id: string; doc: MoqliDocument; fileId: string; onBack(): void }) {
  const { groups } = useScreens(doc);
  const [r, setR] = useState<UsabilityResults>();
  const [task, setTask] = useState(0);
  const [screen, setScreen] = useState<string>();
  useEffect(() => { api.usabilityResults(id).then(setR).catch((e: Error) => notify(e.message, "error")); }, [id]);
  if (!r) return <Spinner />;
  const s = r.tasks[task];
  const def = r.test.tasks[task];
  const name = (sid: string) => doc.nodes[sid]?.name ?? findFrame(groups, sid)?.name ?? "(nicht mehr vorhanden)";
  const clickScreens = s ? Object.entries(s.clicks).sort((a, b) => b[1].length - a[1].length) : [];
  const shown = screen && s?.clicks[screen] ? screen : clickScreens[0]?.[0];
  // Größe für die Heatmap: Bildschirm im Dokument bzw. (nicht geladene Seite) aus der Liste
  const shownNode = shown ? doc.nodes[shown] : undefined;
  const shownEntry = shown && !shownNode ? findFrame(groups, shown) : undefined;
  const node = shownNode ? { name: shownNode.name, size: shownNode.size } : shownEntry ? { name: shownEntry.name, size: { x: shownEntry.w, y: shownEntry.h } } : undefined;
  const dots = shown && s ? s.clicks[shown] ?? [] : [];

  return (
    <div className="ut-results">
      <div className="ut-row">
        <Button size="small" appearance="subtle" icon={<ArrowLeftRegular />} onClick={onBack}>Zurück</Button>
        <strong>{r.test.title}</strong>
        <span className="muted">{r.sessions.length} Testläufe, {r.sessions.filter((x) => x.finishedAt).length} abgeschlossen</span>
        <div className="spacer" />
        <Button size="small" icon={<ArrowDownloadRegular />} as="a" href={`/api/usability-tests/${id}/results.csv`} download>CSV</Button>
      </div>
      <div className="ut-tabs" role="tablist" aria-label="Aufgaben">
        {r.tasks.map((t, i) => <button key={t.taskId} role="tab" aria-selected={i === task} className={i === task ? "on" : ""} onClick={() => { setTask(i); setScreen(undefined); }}>{i + 1}. {t.title}</button>)}
      </div>
      {s && def && (
        <>
          <dl className="ut-stats">
            <div><dt>Erfolg</dt><dd>{pct(s.successRate)}</dd><span className="muted">{s.success} von {s.attempts}{s.gaveUp ? `, ${s.gaveUp} aufgegeben` : ""}{s.timeout ? `, ${s.timeout} Zeit abgelaufen` : ""}</span></div>
            <div><dt>Direkt gelöst</dt><dd>{pct(s.directRate)}</dd><span className="muted">auf dem kürzesten Weg</span></div>
            <div><dt>Zeit (Median)</dt><dd>{secs(s.medianMs)}</dd><span className="muted">erfolgreiche Läufe</span></div>
            <div><dt>Fehlklicks</dt><dd>{s.misclicksPerAttempt ?? "–"}</dd><span className="muted">je Versuch</span></div>
            <div><dt>Einschätzung</dt><dd>{s.rating ?? "–"}</dd><span className="muted">1 schwer … 7 leicht</span></div>
          </dl>
          <h4>Häufigste Klickpfade</h4>
          <ol className="ut-paths">
            {s.paths.map((p, i) => (
              <li key={i}>
                <span className="ut-path">{p.screens.map((x, k) => <span key={k} className={def.success.includes(x) ? "goal" : ""}>{name(x)}</span>)}</span>
                <span className="muted">{p.count}× {p.success === p.count ? "gelöst" : p.success ? `${p.success} gelöst` : "nicht gelöst"}</span>
              </li>
            ))}
          </ol>
          {clickScreens.length > 0 && (
            <>
              <h4>Klicks <span className="muted">(grün: Treffer auf eine Interaktion, rot: Fehlklick)</span></h4>
              <Select size="small" aria-label="Bildschirm" value={shown ?? ""} onChange={(_, d) => setScreen(d.value)}>
                {clickScreens.map(([sid, list]) => <option key={sid} value={sid}>{name(sid)} ({list.length})</option>)}
              </Select>
              {node && shown && (
                <div className="ut-heat" style={{ aspectRatio: `${node.size.x} / ${node.size.y}` }}>
                  <img src={api.nodeImageUrl(fileId, shown, node.size.x > 1200 ? 1 : 2)} alt={node.name} />
                  {dots.map((c, i) => (
                    <span key={i} className={c.hit ? "hit" : "miss"} style={{ left: `${(c.x / node.size.x) * 100}%`, top: `${(c.y / node.size.y) * 100}%` }} />
                  ))}
                </div>
              )}
            </>
          )}
          {s.comments.length > 0 && (
            <>
              <h4>Kommentare</h4>
              <ul className="ut-comments">{s.comments.map((c, i) => <li key={i}>{c}</li>)}</ul>
            </>
          )}
        </>
      )}
    </div>
  );
}

