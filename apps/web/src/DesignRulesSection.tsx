/**
 * Regelwerk für einheitliche Designs bearbeiten (docs/14): an der Organisation (Grundlage) oder am Projekt
 * (verschärft; leere Felder übernehmen die Organisation). Gilt für Prüfmodus, `lint_file` und die Freigabe
 * „Bereit für Entwicklung“.
 */
import { useEffect, useState } from "react";
import { Button, Checkbox, Field, Input, Select, Textarea } from "@fluentui/react-components";
import { AddRegular, DeleteRegular, ShieldTaskRegular } from "@fluentui/react-icons";
import type { DesignRules, LintRule, LocalComponentsGate, PatternRule, ReadyGate, RuleSeverity } from "@moqli/io-code";
import { api, type DesignRulesView, type LibraryInfo } from "./api.ts";
import { attempt, ErrorNote, notify } from "./ui.tsx";

export const RULE_LABEL: Record<LintRule, string> = {
  "missing-component": "Komponente fehlt in der Datei",
  "hardcoded-color": "Farbe ohne Variable (Token)",
  "detached-instance": "Getrennte Instanz (Nachbau)",
  "default-name": "Standardname („Frame 12“)",
  "off-grid": "Abstände außerhalb des Rasters",
  "empty-frame": "Leerer Frame",
  "hidden-layer": "Ausgeblendete Altlast",
  "unlinked-style": "Wert entspricht Stil, nicht verknüpft",
  deprecated: "Veraltete Komponente, Variable oder Stil",
  "font-not-allowed": "Schrift nicht erlaubt",
  "foreign-component": "Komponente außerhalb des Designsets",
  pattern: "Pattern-Regel verletzt",
  "frame-overlap": "Überlappung auf oberster Ebene",
  "stale-binding": "Gebundener Wert veraltet (passt nicht zur Variable)",
};
const SEV_LABEL: Record<RuleSeverity, string> = { off: "aus", error: "Fehler", warning: "Warnung", info: "Hinweis" };
const GATE_LABEL: Record<ReadyGate, string> = { off: "nicht prüfen", warn: "warnen", block: "bei Fehlern sperren" };
const LOCAL_LABEL: Record<LocalComponentsGate, string> = { off: "erlauben", warn: "warnen", justify: "nur mit Begründung", block: "sperren" };

type Scope = { kind: "org"; id: string } | { kind: "project"; id: string };

export function DesignRulesSection({ scope }: { scope: Scope }) {
  const [view, setView] = useState<DesignRulesView>();
  const [libs, setLibs] = useState<LibraryInfo[]>([]);
  /** aktivierte Code-Ziele der Organisation (Plugins mit codeExport) */
  const [targets, setTargets] = useState<{ id: string; name: string }[]>([]);
  const [rules, setRules] = useState<DesignRules>({});
  const [fonts, setFonts] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const isProject = scope.kind === "project";
  /** Vorgabe der Organisation (am Projekt als Hinweis) */
  const base = isProject ? view?.org : undefined;

  useEffect(() => {
    const load = scope.kind === "org" ? api.orgDesignRules(scope.id) : api.projectDesignRules(scope.id);
    load.then((v) => {
      setView(v); const own = (isProject ? v.project : v.org) ?? {}; setRules(own); setFonts((own.fonts ?? []).join(", "));
      api.orgIntegrations(v.orgId).then((list) => setTargets(list.filter((i) => i.enabled && i.capabilities.includes("codeExport")).map((i) => ({ id: i.id, name: i.name }))), () => {});
    }, (e: Error) => setError(e.message));
    api.allLibraries().then(setLibs, () => {});
  }, [scope.kind, scope.id, isProject]);

  if (!view) return error ? <ErrorNote error={error} /> : null;
  const patch = (p: Partial<DesignRules>) => setRules((r) => ({ ...r, ...p }));
  const sev = (rule: LintRule, v: string) => {
    const next = { ...rules.lint?.rules };
    if (v) next[rule] = v as RuleSeverity; else delete next[rule];
    patch({ lint: { ...rules.lint, rules: next } });
  };
  const libsOwn = rules.libraries;
  const libsShown = libsOwn ?? base?.libraries ?? [];
  const toggleLib = (id: string, on: boolean) => patch({ libraries: on ? [...new Set([...libsShown, id])] : libsShown.filter((x) => x !== id) });
  const names = (ids: string[] | undefined) => (ids ?? []).map((id) => view.libraryNames[id] ?? libs.find((l) => l.fileId === id)?.name ?? "(gelöscht)").join(", ");

  const save = async () => {
    setBusy(true);
    const list = fonts.split(/[,\n]/).map((f) => f.trim()).filter(Boolean);
    const body: DesignRules = { ...rules };
    if (list.length) body.fonts = list; else delete body.fonts;
    if (body.patterns?.some((p) => !p.component.trim())) { setBusy(false); const msg = "Jede Pattern-Regel braucht den Namen einer Komponente."; setError(msg); notify(msg, "error"); return; }
    const ok = await attempt(async () => {
      const v = scope.kind === "org" ? await api.setOrgDesignRules(scope.id, body) : await api.setProjectDesignRules(scope.id, body);
      setView(v);
    }, setError);
    setBusy(false);
    if (ok) notify("Regelwerk gespeichert", "success");
  };

  return (
    <div className="form webhooks design-rules">
      <h3><ShieldTaskRegular /> Regelwerk</h3>
      <p className="hint">
        Einheitliche Designs: Diese Regeln gelten im Prüfmodus, für Agenten (<code>get_design_rules</code>, <code>lint_file</code>) und bei „Bereit für Entwicklung“.
        {isProject ? " Leere Felder übernehmen das Regelwerk der Organisation; Angaben hier verschärfen es für dieses Projekt." : " Projekte erben es und können es verschärfen."}
      </p>
      <ErrorNote error={error} />

      <Field label="Unternehmensdesignset (Bibliotheken)" hint={isProject && !libsOwn ? (base?.libraries?.length ? `Von der Organisation: ${names(base.libraries)}` : "Keine Vorgabe – jede Komponente ist erlaubt") : "Instanzen müssen aus diesen Bibliotheken stammen (Regel „Komponente außerhalb des Designsets“)."}>
        <div className="design-rules-libs">
          {libs.length === 0 && <span className="hint">Noch keine veröffentlichten Bibliotheken.</span>}
          {libs.map((l) => <Checkbox key={l.fileId} label={`${l.name} (v${l.version})`} checked={libsShown.includes(l.fileId)} onChange={(_, d) => toggleLib(l.fileId, !!d.checked)} />)}
          {isProject && libsOwn && <Button size="small" appearance="subtle" className="inherit-button" onClick={() => { const { libraries: _l, ...r } = rules; setRules(r); }}>Von der Organisation übernehmen</Button>}
        </div>
      </Field>

      <Field label="Erlaubte Schriften" hint={isProject && !fonts.trim() && base?.fonts?.length ? `Von der Organisation: ${base.fonts.join(", ")}` : "Kommagetrennt, z. B. Segoe UI, Inter. Leer = alle Schriften."}>
        <Input value={fonts} onChange={(_, d) => setFonts(d.value)} placeholder={base?.fonts?.join(", ") ?? "Segoe UI, Inter"} />
      </Field>

      <div className="row-form">
        <Field label="Raster in px" hint={isProject && rules.lint?.grid === undefined && base?.lint?.grid !== undefined ? `Organisation: ${base.lint.grid}` : "Leer = 4"}>
          <Input type="number" min={0} max={64} value={rules.lint?.grid === undefined ? "" : String(rules.lint.grid)}
            onChange={(_, d) => { const n = d.value === "" ? undefined : Number(d.value); const { grid: _g, ...l } = rules.lint ?? {}; patch({ lint: n === undefined || Number.isNaN(n) ? l : { ...l, grid: n } }); }} />
        </Field>
        <Field label="„Bereit für Entwicklung“" hint={isProject && !rules.readyGate && base?.readyGate ? `Organisation: ${GATE_LABEL[base.readyGate]}` : "Prüft Regeln und Abdeckung beim Markieren."}>
          <Select value={rules.readyGate ?? ""} onChange={(_, d) => { const { readyGate: _r, ...r } = rules; setRules(d.value ? { ...r, readyGate: d.value as ReadyGate } : r); }}>
            <option value="">{isProject ? "wie Organisation" : "nicht prüfen"}</option>
            {(Object.keys(GATE_LABEL) as ReadyGate[]).map((g) => <option key={g} value={g}>{GATE_LABEL[g]}</option>)}
          </Select>
        </Field>
        <Field label="Eigene Komponenten anlegen" hint={isProject && !rules.localComponents && base?.localComponents ? `Organisation: ${LOCAL_LABEL[base.localComponents]}` : "Neue lokale Komponenten und Nachbauten von Mustern des Designsets (Agenten über propose_changes)."}>
          <Select value={rules.localComponents ?? ""} onChange={(_, d) => { const { localComponents: _l, ...r } = rules; setRules(d.value ? { ...r, localComponents: d.value as LocalComponentsGate } : r); }}>
            <option value="">{isProject ? "wie Organisation" : "erlauben"}</option>
            {(Object.keys(LOCAL_LABEL) as LocalComponentsGate[]).map((g) => <option key={g} value={g}>{LOCAL_LABEL[g]}</option>)}
          </Select>
        </Field>
        <Field label="Mindestabdeckung in %" hint={isProject && rules.minCoverage === undefined && base?.minCoverage ? `Organisation: ${base.minCoverage} %` : "Komponenten, Farben, Textstile. Leer = keine"}>
          <Input type="number" min={1} max={100} value={rules.minCoverage === undefined ? "" : String(rules.minCoverage)}
            onChange={(_, d) => { const n = d.value === "" ? undefined : Number(d.value); const { minCoverage: _m, ...r } = rules; setRules(n === undefined || Number.isNaN(n) || n <= 0 ? r : { ...r, minCoverage: Math.min(100, Math.round(n)) }); }} />
        </Field>
      </div>

      <Field label="Code-Ziel" hint={isProject && !rules.codeTarget && base?.codeTarget ? `Organisation: ${targets.find((t) => t.id === base.codeTarget)?.name ?? base.codeTarget}` : "Was generate_code und Agenten ohne Angabe erzeugen. Weitere Ziele kommen als Plugins (Verwaltung → Integrationen)."}>
        <Select value={rules.codeTarget ?? ""} onChange={(_, d) => { const { codeTarget: _c, ...r } = rules; setRules(d.value ? { ...r, codeTarget: d.value } : r); }}>
          <option value="">{isProject ? "wie Organisation" : "React (Standard)"}</option>
          <option value="react">React</option>
          {targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          {rules.codeTarget && rules.codeTarget !== "react" && !targets.some((t) => t.id === rules.codeTarget) && <option value={rules.codeTarget}>{rules.codeTarget} (nicht aktiviert)</option>}
        </Select>
      </Field>

      {/* ohne Field: sonst benennt dessen Beschriftung jedes Auswahlfeld als „Prüfregeln“ */}
      <div className="design-rules-rules">
        <span className="design-rules-label" id="design-rules-label">Prüfregeln</span>
        <table className="design-rules-table" aria-labelledby="design-rules-label">
          <tbody>
            {(Object.keys(RULE_LABEL) as LintRule[]).map((rule) => (
              <tr key={rule}>
                <td>{RULE_LABEL[rule]}</td>
                <td>
                  <Select value={rules.lint?.rules?.[rule] ?? ""} onChange={(_, d) => sev(rule, d.value)} aria-label={`Schwere: ${RULE_LABEL[rule]}`}>
                    <option value="">{base?.lint?.rules?.[rule] ? `wie Organisation (${SEV_LABEL[base.lint.rules[rule]!]})` : "Standard"}</option>
                    {(Object.keys(SEV_LABEL) as RuleSeverity[]).map((s) => <option key={s} value={s}>{SEV_LABEL[s]}</option>)}
                  </Select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <PatternRules rules={rules.patterns ?? []} inherited={isProject ? base?.patterns ?? [] : []}
        onChange={(list) => { const { patterns: _p, ...r } = rules; setRules(list.length ? { ...r, patterns: list } : r); }} />

      <Field label="Leitfaden für Menschen und Agenten (Markdown)" hint={isProject ? "Wird an den Leitfaden der Organisation angehängt." : "Gestaltungsregeln, Einsatz der Komponenten, Do/Don't. Agenten lesen ihn vor jedem Entwurf."}>
        <Textarea value={rules.guidelines ?? ""} rows={6} resize="vertical" onChange={(_, d) => { const { guidelines: _g, ...r } = rules; setRules(d.value ? { ...r, guidelines: d.value } : r); }}
          placeholder={"z. B.\n- Nur Komponenten aus dem Designset, keine Nachbauten\n- Farben ausschließlich über Tokens (Variablen)\n- Primäraktion je Bildschirm genau einmal"} />
      </Field>

      <div className="buttons">
        <span className="spacer" />
        <Button appearance="primary" disabled={busy} onClick={() => void save()}>Regelwerk speichern</Button>
      </div>
    </div>
  );
}

const splitList = (s: string) => [...new Set(s.split(",").map((x) => x.trim()).filter(Boolean))];

/**
 * Pattern-Regeln je Komponente: was die Doku-Frames als Do/Don't zeigen, als prüfbare Regel (Regel „Pattern-Regel
 * verletzt“ im Prüfmodus, lint_file und bei der Freigabe). Varianten in eckigen Klammern: Button[Style=Primary].
 */
function PatternRules({ rules, inherited, onChange }: { rules: PatternRule[]; inherited: PatternRule[]; onChange(list: PatternRule[]): void }) {
  // Zeilen mit stabilem Schlüssel, damit Eingaben beim Entfernen anderer Zeilen nicht springen
  const [keys, setKeys] = useState<number[]>(() => rules.map((_, i) => i));
  const [next, setNext] = useState(rules.length);
  const own = new Set(rules.map((r) => r.component.trim().toLowerCase()));
  const shadowed = inherited.filter((r) => !own.has(r.component.trim().toLowerCase()));
  const update = (i: number, r: PatternRule) => onChange(rules.map((x, j) => (j === i ? r : x)));
  const remove = (i: number) => { onChange(rules.filter((_, j) => j !== i)); setKeys((k) => k.filter((_, j) => j !== i)); };
  const add = () => { onChange([...rules, { component: "" }]); setKeys((k) => [...k, next]); setNext((n) => n + 1); };
  return (
    <div className="pattern-rules">
      <span className="design-rules-label">Pattern-Regeln</span>
      <p className="hint">
        Do/Don&apos;t der Komponenten als prüfbare Regeln: erlaubter Inhalt, keine Verschachtelung, Platzierung und Anzahl je Bildschirm.
        Komponenten per Name, Varianten in eckigen Klammern, z. B. <code>Button[Style=Primary]</code>.
        {shadowed.length > 0 && <> Von der Organisation gelten außerdem: {shadowed.map((r) => r.component).join(", ")} (eine Regel hier für dieselbe Komponente ersetzt sie).</>}
      </p>
      {rules.map((r, i) => <PatternRow key={keys[i] ?? i} rule={r} onChange={(x) => update(i, x)} onRemove={() => remove(i)} />)}
      <Button size="small" icon={<AddRegular />} onClick={add}>Regel hinzufügen</Button>
    </div>
  );
}

function PatternRow({ rule, onChange, onRemove }: { rule: PatternRule; onChange(r: PatternRule): void; onRemove(): void }) {
  // Listen als Text halten, damit Kommas beim Tippen stehen bleiben
  const [text, setText] = useState({ allowed: (rule.allowedChildren ?? []).join(", "), inside: (rule.inside ?? []).join(", "), notInside: (rule.notInside ?? []).join(", ") });
  const list = (key: "allowedChildren" | "inside" | "notInside", field: keyof typeof text, v: string) => {
    setText((t) => ({ ...t, [field]: v }));
    const { [key]: _x, ...r } = rule;
    const l = splitList(v);
    onChange(l.length ? { ...r, [key]: l } : r);
  };
  const name = rule.component.trim() || "Neue Regel";
  return (
    <fieldset className="pattern-row">
      <legend>{name}</legend>
      <div className="row-form">
        <Field label="Komponente">
          <Input value={rule.component} placeholder="z. B. Card oder Button[Style=Primary]" onChange={(_, d) => onChange({ ...rule, component: d.value })} />
        </Field>
        <Field label="Höchstens je Bildschirm" hint="Leer = beliebig">
          <Input type="number" min={0} max={100} value={rule.maxPerScreen === undefined ? "" : String(rule.maxPerScreen)}
            onChange={(_, d) => { const n = d.value === "" ? undefined : Number(d.value); const { maxPerScreen: _m, ...r } = rule; onChange(n === undefined || Number.isNaN(n) || n < 0 ? r : { ...r, maxPerScreen: Math.floor(n) }); }} />
        </Field>
      </div>
      <Field label="Erlaubter Inhalt" hint="Komponenten, die im Inhalt (Slots) liegen dürfen, kommagetrennt. Leer = alles">
        <Input value={text.allowed} placeholder="z. B. Button, Text field" onChange={(_, d) => list("allowedChildren", "allowed", d.value)} />
      </Field>
      <div className="row-form">
        <Field label="Nur innerhalb von" hint="Komponenten oder Rahmennamen. Leer = überall">
          <Input value={text.inside} placeholder="z. B. Tab list" onChange={(_, d) => list("inside", "inside", d.value)} />
        </Field>
        <Field label="Nie innerhalb von">
          <Input value={text.notInside} placeholder="z. B. Card, Dialog" onChange={(_, d) => list("notInside", "notInside", d.value)} />
        </Field>
      </div>
      <Checkbox label="Nicht in sich selbst verschachteln" checked={!!rule.noNesting} onChange={(_, d) => { const { noNesting: _n, ...r } = rule; onChange(d.checked ? { ...r, noNesting: true } : r); }} />
      <Field label="Begründung (erscheint im Befund und für Agenten)">
        <Input value={rule.note ?? ""} placeholder="z. B. Eine Primäraktion je Bildschirm – weitere als Secondary" onChange={(_, d) => { const { note: _n, ...r } = rule; onChange(d.value ? { ...r, note: d.value } : r); }} />
      </Field>
      <div className="buttons">
        <span className="spacer" />
        <Button size="small" appearance="subtle" icon={<DeleteRegular />} onClick={onRemove}>Regel entfernen</Button>
      </div>
    </fieldset>
  );
}
