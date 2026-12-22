/**
 * KI-Agenten anlegen und bearbeiten (wie in Figma): Name, Symbol, Beschreibung, Anweisungen, Startaufgaben, ob der
 * Agent ändern darf, und für wen er gilt (nur ich, dieses Projekt, die ganze Organisation).
 */
import { useEffect, useState } from "react";
import { Button, Checkbox, Field, Input, Radio, RadioGroup, Switch, Textarea } from "@fluentui/react-components";
import { DeleteRegular } from "@fluentui/react-icons";
import { api, type Agent, type AgentInput, type AgentRun, type AgentScope, type AgentTrigger } from "./api.ts";
import { attempt, confirmAction, ErrorNote, Modal, notify } from "./ui.tsx";

export const TRIGGER_LABEL: Record<AgentTrigger, string> = {
  "comment.mention": "„@Name“ in einem Kommentar",
  "version.created": "Version gespeichert",
  "review.requested": "Freigabe angefordert",
};
const RUN_LABEL: Record<AgentRun["status"], string> = { ok: "beantwortet", error: "Fehler", skipped: "übersprungen" };

export const SCOPE_LABEL: Record<AgentScope, string> = { private: "Nur ich", project: "Dieses Projekt", org: "Ganze Organisation" };

/** „@Name …“ am Anfang einer Nachricht: passenden Agenten (längster Name zuerst) und den Rest der Nachricht liefern */
export function mentionedAgent<T extends { name: string }>(text: string, agents: T[]): { agent: T; rest: string } | undefined {
  const t = text.trimStart();
  if (!t.startsWith("@")) return undefined;
  const lower = t.slice(1).toLowerCase();
  const hit = [...agents].sort((a, b) => b.name.length - a.name.length).find((a) => {
    const n = a.name.toLowerCase();
    return lower.startsWith(n) && (lower.length === n.length || /[\s,:]/.test(lower[n.length]!));
  });
  return hit ? { agent: hit, rest: t.slice(1 + hit.name.length).replace(/^[\s,:]+/, "") } : undefined;
}

export function AgentEditor({ fileId, agent, onSaved, onDeleted, onClose }: { fileId: string; agent?: Agent | undefined; onSaved(a: Agent): void; onDeleted?(id: string): void; onClose(): void }) {
  const [v, setV] = useState<AgentInput>(() => agent
    ? { scope: agent.scope, name: agent.name, icon: agent.icon, description: agent.description, instructions: agent.instructions, starters: agent.starters, canEdit: agent.canEdit, triggers: agent.triggers, autoPrompt: agent.autoPrompt }
    : { scope: "private", name: "", icon: "", description: "", instructions: "", starters: [], canEdit: true, triggers: [], autoPrompt: "" });
  const [runs, setRuns] = useState<AgentRun[]>();
  useEffect(() => { if (agent?.canManage) api.agentRuns(agent.id).then(setRuns).catch(() => {}); }, [agent]);
  const toggle = (t: AgentTrigger, on: boolean) => set("triggers", on ? [...v.triggers.filter((x) => x !== t), t] : v.triggers.filter((x) => x !== t));
  const needsTask = v.triggers.some((t) => t !== "comment.mention");
  const [starters, setStarters] = useState(v.starters.join("\n"));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof AgentInput>(k: K, value: AgentInput[K]) => setV((cur) => ({ ...cur, [k]: value }));

  const save = async () => {
    setBusy(true);
    await attempt(async () => {
      const body = { ...v, starters: starters.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 6) };
      const saved = agent ? await api.updateAgent(agent.id, body) : await api.createAgent(fileId, body);
      notify(agent ? "Agent gespeichert" : `Agent „${saved.name}“ angelegt`);
      onSaved(saved);
    }, setError);
    setBusy(false);
  };
  const remove = async () => {
    if (!agent || !(await confirmAction({ title: `Agent „${agent.name}“ löschen?`, body: agent.scope === "private" ? "Nur du nutzt ihn." : "Er verschwindet für alle, mit denen er geteilt ist.", confirm: "Löschen", danger: true }))) return;
    await attempt(async () => { await api.deleteAgent(agent.id); notify("Agent gelöscht"); onDeleted?.(agent.id); }, setError);
  };

  return (
    <Modal title={agent ? `Agent „${agent.name}“ bearbeiten` : "Neuer Agent"} onClose={onClose} dockKey="agent-editor">
      <form className="form agent-editor" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="row-form">
          <Field label="Symbol" className="agent-icon-field"><Input value={v.icon} maxLength={8} placeholder="✨" onChange={(_, d) => set("icon", d.value)} /></Field>
          <Field label="Name" required className="grow"><Input value={v.name} maxLength={60} placeholder="z. B. Barrierefreiheit prüfen" onChange={(_, d) => set("name", d.value)} /></Field>
        </div>
        <Field label="Beschreibung" hint="Wofür der Agent da ist – erscheint in der Auswahl.">
          <Input value={v.description} maxLength={300} onChange={(_, d) => set("description", d.value)} />
        </Field>
        <Field label="Anweisungen" hint="Gilt zusätzlich zu den allgemeinen Regeln des Assistenten: Rolle, Vorgehen, Stil, Begriffe, was zu beachten ist.">
          <Textarea value={v.instructions} maxLength={8000} rows={8} resize="vertical"
            placeholder={"z. B. Du prüfst Bildschirme auf Barrierefreiheit nach WCAG 2.2 AA.\nNenne je Befund Ebene, Kriterium und Vorschlag.\nNutze für Namen von Ebenen das Schema „Bereich / Element“."}
            onChange={(_, d) => set("instructions", d.value)} />
        </Field>
        <Field label="Startaufgaben" hint="Eine je Zeile, höchstens sechs – erscheinen als Knöpfe im Chat.">
          <Textarea value={starters} rows={3} resize="vertical" placeholder={"Prüf die Auswahl\nBenenne die Ebenen der Seite"} onChange={(_, d) => setStarters(d.value)} />
        </Field>
        <Switch checked={v.canEdit} label="Darf das Design ändern (Vorschläge zum Anwenden)" onChange={(_, d) => set("canEdit", d.checked)} />
        <section className="agent-auto">
          <h3>Automatisch starten</h3>
          <small className="muted">Läuft ohne Chat im Hintergrund. Die Antwort erscheint als Kommentar des Agenten; Änderungen kommen nie direkt in die Datei, sondern als Vorschlag zur Prüfung.</small>
          {(Object.keys(TRIGGER_LABEL) as AgentTrigger[]).map((t) => (
            <Checkbox key={t} checked={v.triggers.includes(t)} onChange={(_, d) => toggle(t, !!d.checked)}
              label={t === "comment.mention" ? `${TRIGGER_LABEL[t]} (antwortet im Faden, mit den Rechten der fragenden Person)` : `${TRIGGER_LABEL[t]} (mit deinen Rechten)`} />
          ))}
          {needsTask && (
            <Field label="Aufgabe beim automatischen Start" hint={v.triggers.includes("version.created") ? "Bei einer Version sind die geänderten Bildschirme ausgewählt; bei einer Freigabe der Frame der Freigabe." : "Bei einer Freigabe ist ihr Frame ausgewählt."}
              validationState={v.autoPrompt.trim() ? "none" : "warning"} validationMessage={v.autoPrompt.trim() ? undefined : "Ohne Aufgabe startet der Agent nur bei „@Name“."}>
              <Textarea value={v.autoPrompt} maxLength={4000} rows={3} resize="vertical" placeholder="z. B. Prüfe die geänderten Bildschirme auf Kontraste und fehlende Beschriftungen."
                onChange={(_, d) => set("autoPrompt", d.value)} />
            </Field>
          )}
          {runs && runs.length > 0 && (
            <>
              <h3>Letzte Läufe</h3>
              <ul className="agent-runs">
                {runs.slice(0, 8).map((r) => (
                  <li key={r.id} className={r.status === "error" ? "error" : ""}>
                    <span>{new Date(r.at).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })}</span>
                    <span>{r.fileName} · {TRIGGER_LABEL[r.trigger]} · {RUN_LABEL[r.status]}{r.changeSetId ? " · mit Vorschlag" : ""}</span>
                    {r.message && <small className="muted" title={r.message}>{r.message.length > 60 ? `${r.message.slice(0, 60)} …` : r.message}</small>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
        <Field label="Verfügbar für">
          <RadioGroup value={v.scope} onChange={(_, d) => set("scope", d.value as AgentScope)}>
            <Radio value="private" label="Nur mich" />
            <Radio value="project" label="Alle im Projekt dieser Datei" />
            <Radio value="org" label="Die ganze Organisation (Administration)" />
          </RadioGroup>
        </Field>
        <ErrorNote error={error} />
        <div className="buttons">
          {agent?.canManage && <Button appearance="subtle" icon={<DeleteRegular />} onClick={() => void remove()}>Löschen</Button>}
          <span className="spacer" />
          <Button onClick={onClose}>Abbrechen</Button>
          <Button appearance="primary" type="submit" disabled={busy || !v.name.trim()}>{agent ? "Speichern" : "Anlegen"}</Button>
        </div>
      </form>
    </Modal>
  );
}
