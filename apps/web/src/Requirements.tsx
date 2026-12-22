/**
 * Anforderungen am Frame (Entwickeln-Übersicht): User Story, Abnahmekriterien zum Abhaken, Status und Tickets in
 * Ticketsystemen als Integrations-Plugins (verknüpfen, anlegen, abgleichen). Dieselben Funktionen über REST und MCP.
 */
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Checkbox, Field, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Select, Textarea, Tooltip } from "@fluentui/react-components";
import { AddRegular, ArrowSyncRegular, BeakerRegular, DeleteRegular, DismissRegular, EditRegular, LinkRegular, TicketDiagonalRegular } from "@fluentui/react-icons";
import { api } from "./api.ts";
import { attempt, confirmAction, ErrorNote, notify, relTime } from "./ui.tsx";

export type RequirementStatus = "open" | "in_progress" | "done";
/** Plugin-ID des Ticketsystems */
type IssueSystem = string;
interface IssueLink { system: IssueSystem; key: string; url: string; title?: string; state?: string; closed?: boolean; syncedAt?: string; error?: string }
type TestResult = "passed" | "failed" | "blocked" | "open";
interface TestLink { system: string; key: string; url: string; title?: string; result?: TestResult; status?: string; executedAt?: string; syncedAt?: string; error?: string }
export interface Requirement {
  id: string; fileId: string; nodeId: string; nodeName: string; title: string; story: string; criteria: { id: string; text: string; done: boolean }[];
  status: RequirementStatus; issues: IssueLink[]; tests?: TestLink[]; updatedBy: { name: string } | null; updatedAt: string; createdVia: string;
}
interface System { system: IssueSystem; label: string; target: string }
const RESULT: Record<TestResult, [string, "success" | "danger" | "warning" | "informative"]> = { passed: ["bestanden", "success"], failed: ["fehlgeschlagen", "danger"], blocked: ["blockiert", "warning"], open: ["offen", "informative"] };

const STATUS_LABEL: Record<RequirementStatus, string> = { open: "Offen", in_progress: "In Arbeit", done: "Erfüllt" };
/** bekannte Namen; sonst der Name aus den Verbindungen des Projekts oder die Plugin-ID */
const SYSTEM_SHORT: Record<string, string> = { github: "GitHub", gitlab: "GitLab", jira: "Jira", "azure-devops": "Azure DevOps", redmine: "Redmine", openproject: "OpenProject" };

export function RequirementsSection({ fileId, nodeId, name, canWrite, canDevelop, refreshKey, setError }: {
  fileId: string; nodeId: string; name: string; canWrite: boolean; canDevelop: boolean; refreshKey: number; setError(e: string | undefined): void;
}) {
  const [items, setItems] = useState<Requirement[]>();
  const [systems, setSystems] = useState<System[]>([]);
  const [testSystems, setTestSystems] = useState<System[]>([]);
  const [adding, setAdding] = useState(false);
  const reload = useCallback(() => {
    api.query<{ requirements: Requirement[]; systems: System[]; testSystems?: System[] }>("list_requirements", { fileId, nodeId })
      .then((r) => { setItems(r.requirements); setSystems(r.systems); setTestSystems(r.testSystems ?? []); }).catch((e: Error) => setError(e.message));
  }, [fileId, nodeId, setError]);
  useEffect(reload, [reload, refreshKey]);

  const open = (items ?? []).filter((r) => r.status !== "done").length;
  return (
    <section className="req-section">
      <h3>Anforderungen {items && items.length > 0 && <small className="muted">{open ? `${open} offen` : "alle erfüllt"}</small>}</h3>
      {items?.length === 0 && !adding && <p className="hint">Keine Anforderungen an „{name}“. User Stories und Abnahmekriterien gehören hierher; Agenten lesen sie mit <code>list_requirements</code>, <code>generate_code</code> schreibt sie als Kommentar in den Code.</p>}
      {items?.map((r) => <RequirementCard key={r.id} r={r} systems={systems} testSystems={testSystems} canWrite={canWrite} canDevelop={canDevelop} onChanged={reload} setError={setError} />)}
      {adding && <RequirementForm fileId={fileId} nodeId={nodeId} onDone={(ok) => { setAdding(false); if (ok) reload(); }} setError={setError} />}
      {canWrite && !adding && <Button size="small" icon={<AddRegular />} onClick={() => setAdding(true)}>Anforderung</Button>}
    </section>
  );
}

function RequirementCard({ r, systems, testSystems, canWrite, canDevelop, onChanged, setError }: {
  r: Requirement; systems: System[]; testSystems: System[]; canWrite: boolean; canDevelop: boolean; onChanged(): void; setError(e: string | undefined): void;
}) {
  const [editing, setEditing] = useState(false);
  /** Verknüpfen: Ticket oder Testfall */
  const [linking, setLinking] = useState<false | "issue" | "test">(false);
  const tests = r.tests ?? [];
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  /** Fehler direkt an der Karte zeigen (die Meldung oben im Panel liegt beim Scrollen außer Sicht) */
  const [cardError, setCardError] = useState<string>();
  const run = async (name: string, input: Record<string, unknown>, msg?: string) => {
    setBusy(true);
    const ok = await attempt(async () => { await api.query(name, { fileId: r.fileId, requirementId: r.id, ...input }); onChanged(); if (msg) notify(msg); }, setCardError);
    setBusy(false);
    return ok;
  };
  const tick = (id: string, done: boolean) => {
    const criteria = r.criteria.map((c) => ({ id: c.id, text: c.text, done: c.id === id ? done : c.done }));
    // Alle Kriterien erfüllt → Anforderung erfüllt (und umgekehrt zurück auf „In Arbeit“)
    const all = criteria.every((c) => c.done);
    const status = all ? "done" : r.status === "done" ? "in_progress" : r.status === "open" && done ? "in_progress" : r.status;
    void run("save_requirement", { criteria, status });
  };

  if (editing) return <RequirementForm fileId={r.fileId} nodeId={r.nodeId} r={r} onDone={(ok) => { setEditing(false); if (ok) onChanged(); }} setError={setError} />;
  const done = r.criteria.filter((c) => c.done).length;
  return (
    <div className={`req-card ${r.status}`}>
      <div className="req-head">
        <strong className="req-title">{r.title}</strong>
        {canDevelop
          ? <Select size="small" value={r.status} disabled={busy} aria-label="Status der Anforderung" onChange={(_, d) => void run("save_requirement", { status: d.value })}>
              {(Object.keys(STATUS_LABEL) as RequirementStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </Select>
          : <Badge appearance="tint" color={r.status === "done" ? "success" : r.status === "in_progress" ? "warning" : "informative"}>{STATUS_LABEL[r.status]}</Badge>}
        {canWrite && <Tooltip content="Bearbeiten" relationship="label"><Button size="small" appearance="subtle" icon={<EditRegular />} onClick={() => setEditing(true)} /></Tooltip>}
        {canWrite && <Tooltip content="Löschen" relationship="label"><Button size="small" appearance="subtle" icon={<DeleteRegular />} onClick={async () => {
          if (await confirmAction({ title: `„${r.title}“ löschen?`, body: "Verknüpfte Tickets bleiben im Ticketsystem bestehen.", confirm: "Löschen" })) void run("delete_requirement", {}, "Anforderung gelöscht");
        }} /></Tooltip>}
      </div>
      {r.story && <p className="req-story">{r.story}</p>}
      {r.criteria.length > 0 && (
        <div className="req-criteria">
          <div className="muted small">Abnahmekriterien · {done}/{r.criteria.length}</div>
          {r.criteria.map((c) => (
            <Checkbox key={c.id} size="medium" checked={c.done} disabled={!canDevelop || busy} label={c.text} onChange={(_, d) => tick(c.id, !!d.checked)} />
          ))}
        </div>
      )}
      {r.issues.length > 0 && (
        <ul className="req-issues">
          {r.issues.map((i) => (
            <li key={`${i.system}:${i.key}`}>
              <Badge appearance="outline" size="small">{systems.find((x) => x.system === i.system)?.label ?? SYSTEM_SHORT[i.system] ?? i.system}</Badge>
              <a href={i.url} target="_blank" rel="noreferrer noopener" title={i.title ?? i.url}>{i.key}</a>
              {i.title && <span className="truncate muted small">{i.title}</span>}
              {i.error
                ? <Tooltip content={i.error} relationship="description"><Badge appearance="tint" color="danger" size="small">Fehler</Badge></Tooltip>
                : i.state && <Badge appearance="tint" size="small" color={i.closed ? "success" : "informative"}>{i.state}</Badge>}
              {canDevelop && <Tooltip content="Verknüpfung lösen" relationship="label"><Button size="small" appearance="subtle" icon={<DismissRegular />} onClick={() => void run("link_issue", { url: i.key, remove: true })} /></Tooltip>}
            </li>
          ))}
        </ul>
      )}
      {tests.length > 0 && (
        <ul className="req-issues req-tests" aria-label="Testfälle">
          {tests.map((x) => (
            <li key={`${x.system}:${x.key}`}>
              <Tooltip content={`Testfall in ${testSystems.find((s) => s.system === x.system)?.label ?? x.system}`} relationship="label"><BeakerRegular className="req-test-icon" /></Tooltip>
              <a href={x.url} target="_blank" rel="noreferrer noopener" title={x.title ?? x.url}>{x.key}</a>
              {x.title && <span className="truncate muted small">{x.title}</span>}
              {x.error
                ? <Tooltip content={x.error} relationship="description"><Badge appearance="tint" color="danger" size="small">Fehler</Badge></Tooltip>
                : <Tooltip content={`${x.status ?? "nicht ausgeführt"}${x.executedAt ? ` · ${relTime(x.executedAt)}` : ""}`} relationship="description"><Badge appearance="tint" size="small" color={RESULT[x.result ?? "open"][1]}>{RESULT[x.result ?? "open"][0]}</Badge></Tooltip>}
              {canDevelop && <Tooltip content="Verknüpfung lösen" relationship="label"><Button size="small" appearance="subtle" icon={<DismissRegular />} onClick={() => void run("link_test", { url: x.key, remove: true })} /></Tooltip>}
            </li>
          ))}
        </ul>
      )}
      {linking && (
        <form className="row-form req-link" onSubmit={(e) => { e.preventDefault(); void run(linking === "test" ? "link_test" : "link_issue", { url }, linking === "test" ? "Testfall verknüpft" : "Ticket verknüpft").then((ok) => { if (ok) { setUrl(""); setLinking(false); } }); }}>
          <Input size="small" className="grow" type="url" required autoFocus placeholder={linking === "test" ? "Adresse des Testfalls, z. B. …/go/testfall/PROJ-T12" : "Adresse des Issues, Vorgangs oder Work Items"} value={url} onChange={(_, d) => setUrl(d.value)} aria-label={linking === "test" ? "Adresse des Testfalls" : "Ticketadresse"} />
          <Button size="small" type="submit" appearance="primary" disabled={busy}>Verknüpfen</Button>
          <Button size="small" onClick={() => { setLinking(false); setCardError(undefined); }}>Abbrechen</Button>
        </form>
      )}
      <ErrorNote error={cardError} />
      {canDevelop && !linking && (
        <div className="req-actions">
          <Button size="small" icon={<LinkRegular />} onClick={() => setLinking("issue")}>Ticket verknüpfen</Button>
          {systems.length === 1 && <Button size="small" icon={<TicketDiagonalRegular />} disabled={busy} onClick={() => void run("create_issue", { system: systems[0]!.system }, `Ticket in ${systems[0]!.label} angelegt`)}>In {systems[0]!.label} anlegen</Button>}
          {systems.length > 1 && (
            <Menu>
              <MenuTrigger disableButtonEnhancement><Button size="small" icon={<TicketDiagonalRegular />} disabled={busy}>Ticket anlegen</Button></MenuTrigger>
              <MenuPopover><MenuList>
                {systems.map((s) => <MenuItem key={`${s.system}:${s.target}`} onClick={() => void run("create_issue", { system: s.system }, `Ticket in ${s.label} angelegt`)}>{s.label} <small className="muted">· {s.target}</small></MenuItem>)}
              </MenuList></MenuPopover>
            </Menu>
          )}
          {testSystems.length > 0 && (
            <Menu>
              <MenuTrigger disableButtonEnhancement><Button size="small" icon={<BeakerRegular />} disabled={busy}>Testfall</Button></MenuTrigger>
              <MenuPopover><MenuList>
                {testSystems.map((s) => <MenuItem key={`${s.system}:${s.target}`} onClick={() => void run("create_test", { system: s.system }, `Testfall in ${s.label} angelegt`)}>In {s.label} anlegen <small className="muted">· {s.target}</small></MenuItem>)}
                <MenuItem icon={<LinkRegular />} onClick={() => setLinking("test")}>Vorhandenen verknüpfen</MenuItem>
              </MenuList></MenuPopover>
            </Menu>
          )}
          {(r.issues.length > 0 || tests.length > 0) && <Tooltip content={tests.length ? "Stand der Tickets und Ergebnisse der Testfälle abfragen" : "Titel und Stand der Tickets abfragen"} relationship="label"><Button size="small" appearance="subtle" icon={<ArrowSyncRegular />} disabled={busy} onClick={() => void run("sync_issues", {}, "Abgeglichen")} /></Tooltip>}
        </div>
      )}
      {systems.length === 0 && canDevelop && r.issues.length === 0 && <p className="hint">Tickets anlegen: im Projekt eine Verbindung zu einem Ticketsystem einrichten (Projekt → Webhooks).</p>}
      <p className="hint">{r.updatedBy?.name ?? (r.createdVia === "token" ? "Agent" : "")} · {relTime(r.updatedAt)}</p>
    </div>
  );
}

function RequirementForm({ fileId, nodeId, r, onDone, setError }: { fileId: string; nodeId: string; r?: Requirement; onDone(ok: boolean): void; setError(e: string | undefined): void }) {
  const [title, setTitle] = useState(r?.title ?? "");
  const [story, setStory] = useState(r?.story ?? "");
  const [criteria, setCriteria] = useState((r?.criteria ?? []).map((c) => c.text).join("\n"));
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    // Zeilen den bestehenden Kriterien zuordnen (gleicher Text behält den Haken)
    const old = new Map((r?.criteria ?? []).map((c) => [c.text, c]));
    const list = criteria.split("\n").map((t) => t.replace(/^\s*[-*•]\s*(\[[ xX]\]\s*)?/, "").trim()).filter(Boolean)
      .map((text) => (old.has(text) ? { id: old.get(text)!.id, text, done: old.get(text)!.done } : { text }));
    await attempt(async () => {
      await api.query("save_requirement", { fileId, ...(r ? { requirementId: r.id } : { nodeId }), title, story, criteria: list });
      notify(r ? "Anforderung gespeichert" : "Anforderung angelegt");
      onDone(true);
    }, setError);
    setBusy(false);
  };
  return (
    <form className="form compact req-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Field label="Titel" size="small" required><Input size="small" autoFocus value={title} onChange={(_, d) => setTitle(d.value)} placeholder="z. B. Anmeldung mit E-Mail" /></Field>
      <Field label="User Story" size="small"><Textarea size="small" rows={3} value={story} onChange={(_, d) => setStory(d.value)} placeholder="Als … möchte ich …, damit …" /></Field>
      <Field label="Abnahmekriterien" size="small" hint="Eines je Zeile"><Textarea size="small" rows={4} value={criteria} onChange={(_, d) => setCriteria(d.value)} placeholder={"Fehlermeldung bei falschem Passwort\nLink „Passwort vergessen“"} /></Field>
      <div className="buttons"><Button size="small" onClick={() => onDone(false)}>Abbrechen</Button><Button size="small" appearance="primary" type="submit" disabled={busy || !title.trim()}>Speichern</Button></div>
    </form>
  );
}
