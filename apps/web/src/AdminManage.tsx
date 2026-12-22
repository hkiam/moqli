/** Verwaltung: Plätze, KI (Anbieter, Budgets, Verbrauch) und Speicher der Organisation. */
import { useCallback, useEffect, useState } from "react";
import { Button, Field, Input, Radio, RadioGroup, Select, Switch } from "@fluentui/react-components";
import { ArrowClockwiseRegular, CopyRegular, DeleteRegular } from "@fluentui/react-icons";
import { api, ORG_ROLE_LABEL, type AiUsageReport, type OrgAiSettings, type ScimInfo, type SeatReport, type StorageReport } from "./api.ts";
import { navigate } from "./router.ts";
import { attempt, confirmAction, ErrorNote, fmtDate, Note, notify } from "./ui.tsx";

const num = (n: number) => n.toLocaleString("de-DE");
export const bytes = (n: number) => {
  if (n < 1e3) return `${n} B`;
  const [v, u] = n < 1e6 ? [n / 1e3, "KB"] : n < 1e9 ? [n / 1e6, "MB"] : [n / 1e9, "GB"];
  return `${v.toLocaleString("de-DE", { maximumFractionDigits: 1 })} ${u}`;
};
const optNum = (s: string) => (s.trim() === "" ? null : Math.max(1, Math.round(Number(s.replace(/\./g, "").replace(",", ".")))));

/** Balken mit Anteil (0…1); ab 90 % warnend, darüber voll */
function Meter({ value, max, label, share }: { value: number; max: number; label: string; share?: boolean }) {
  const f = max > 0 ? Math.min(1, value / max) : 0;
  return (
    <div className={`meter${share ? "" : f >= 1 ? " full" : f >= 0.9 ? " warn" : ""}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <span style={{ width: `${f * 100}%` }} />
    </div>
  );
}

export function Seats({ orgId }: { orgId: string }) {
  const [r, setR] = useState<SeatReport>();
  const [days, setDays] = useState(90);
  const [limit, setLimit] = useState("");
  const [error, setError] = useState<string>();
  const [msg, setMsg] = useState<string>();
  const load = useCallback(() => api.seats(orgId, days).then((x) => { setR(x); setLimit(x.limit?.toString() ?? ""); }).catch((e: Error) => setError(e.message)), [orgId, days]);
  useEffect(() => { void load(); }, [load]);
  if (!r) return <ErrorNote error={error} />;
  return (
    <div className="manage">
      <ErrorNote error={error} />
      {msg && <Note intent="success">{msg}</Note>}
      <div className="tiles">
        <div className="tile"><small>Belegte Plätze</small><strong>{num(r.used)}{r.limit != null && <span className="muted"> / {num(r.limit)}</span>}</strong>{r.limit != null && <Meter value={r.used} max={r.limit} label="Belegte Plätze" />}</div>
        {(["owner", "admin", "member", "guest"] as const).map((k) => <div key={k} className="tile"><small>{ORG_ROLE_LABEL[k]}</small><strong>{num(r.byRole[k])}</strong></div>)}
        <div className="tile"><small>Deaktiviert</small><strong>{num(r.disabled)}</strong></div>
      </div>
      <p className="muted">Ein Platz ist jede aktive Mitgliedschaft außer Gästen. Deaktivierte und abgelaufene Zugänge zählen nicht.</p>

      <form className="inline-form" onSubmit={async (e) => {
        e.preventDefault(); setMsg(undefined);
        if (await attempt(() => api.updatePolicy(orgId, { seatLimit: optNum(limit) }), setError)) { setMsg("Platzgrenze gespeichert."); await load(); }
      }}>
        <Field label="Höchstzahl der Plätze" hint="leer = unbegrenzt; neue Mitglieder, Hochstufen von Gästen und SSO-Anlage werden darüber abgelehnt">
          <Input type="number" min={1} value={limit} onChange={(e) => setLimit(e.target.value)} />
        </Field>
        <Button type="submit" appearance="primary">Speichern</Button>
      </form>

      <div className="section-head">
        <h3>Inaktive Konten ({r.inactive.length})</h3>
        <Select value={String(days)} onChange={(e) => setDays(Number(e.target.value))} aria-label="Inaktiv seit">
          {[30, 60, 90, 180, 365].map((d) => <option key={d} value={d}>seit {d} Tagen nicht aktiv</option>)}
        </Select>
      </div>
      {r.inactive.length ? (
        <table className="table">
          <thead><tr><th>Name</th><th>Rolle</th><th>Zuletzt aktiv</th><th /></tr></thead>
          <tbody>
            {r.inactive.map((u) => (
              <tr key={u.id}>
                <td><strong>{u.name}</strong><br /><small className="muted">{u.email}</small></td>
                <td>{ORG_ROLE_LABEL[u.role]}</td>
                <td><small>{u.lastActiveAt ? fmtDate(u.lastActiveAt) : `nie (angelegt ${fmtDate(u.createdAt)})`}</small></td>
                <td className="ta-right">{u.role !== "owner" && <Button size="small" onClick={async () => {
                  if (await confirmAction({ title: `${u.name} deaktivieren?`, body: "Die Person wird abgemeldet und kann sich nicht mehr anmelden; der Platz wird frei. Freigaben und Inhalte bleiben erhalten.", confirm: "Deaktivieren", danger: true })) {
                    await attempt(() => api.updateMember(orgId, u.id, { disabled: true }), setError); await load();
                  }
                }}>Deaktivieren</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted">Keine – alle Konten waren in diesem Zeitraum aktiv (Anmeldung oder Token).</p>}
    </div>
  );
}

const TASK_LABEL: Record<string, string> = { rename: "Ebenen benennen", rewrite: "Texte umschreiben", translate: "Übersetzen", prompt: "Freie Anweisung", generate: "Oberfläche erzeugen", variants: "Varianten", chat: "KI-Chat", a11y: "Barrierefreiheit", interactions: "Interaktionen vorschlagen" };

export function AiAdmin({ orgId }: { orgId: string }) {
  const [s, setS] = useState<OrgAiSettings & { serverModel: string | null; orgProviders: boolean; keyEncrypted: boolean }>();
  const [f, setF] = useState({ own: false, baseUrl: "", model: "", apiKey: "", monthly: "", user: "" });
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [usage, setUsage] = useState<AiUsageReport>();
  const [error, setError] = useState<string>();
  const [msg, setMsg] = useState<string>();
  const load = useCallback(() => api.orgAi(orgId).then((x) => {
    setS(x);
    setF({ own: !!x.provider, baseUrl: x.provider?.baseUrl ?? "", model: x.provider?.model ?? "", apiKey: "", monthly: x.monthlyTokens?.toString() ?? "", user: x.userMonthlyTokens?.toString() ?? "" });
  }).catch((e: Error) => setError(e.message)), [orgId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api.aiUsage(orgId, month).then(setUsage).catch((e: Error) => setError(e.message)); }, [orgId, month, s]);
  if (!s) return <ErrorNote error={error} />;
  const cur = month === new Date().toISOString().slice(0, 7);
  return (
    <div className="manage">
      <form className="form narrow" onSubmit={async (e) => {
        e.preventDefault(); setMsg(undefined);
        const ok = await attempt(() => api.updateOrgAi(orgId, {
          provider: f.own ? { baseUrl: f.baseUrl.trim(), model: f.model.trim(), ...(f.apiKey ? { apiKey: f.apiKey } : {}) } : null,
          monthlyTokens: optNum(f.monthly), userMonthlyTokens: optNum(f.user),
        }), setError);
        if (ok) { setMsg("KI-Einstellungen gespeichert."); await load(); }
      }}>
        <ErrorNote error={error} />
        {msg && <Note intent="success">{msg}</Note>}
        {/* Welle 10.2: organisationsweit aus – der Server verweigert dann alle KI-Aufrufe, der Editor blendet KI aus */}
        <Switch checked={!s.disabled} label={s.disabled ? "KI aus – in dieser Organisation abgeschaltet" : "KI in dieser Organisation erlaubt"}
          onChange={async (_, d) => {
            setMsg(undefined);
            const ok = await attempt(() => api.updateOrgAi(orgId, { disabled: !d.checked }), setError);
            if (ok) { setMsg(d.checked ? "KI ist wieder erlaubt." : "KI ist abgeschaltet – Editor und Agenten verwenden keine KI mehr."); await load(); }
          }} />
        <small className="muted">Abgeschaltet lehnt der Server alle KI-Aufgaben ab (Chat, Agenten, KI-Aktionen, Barrierefreiheit); Anbieter und Budget bleiben gespeichert.</small>
        <h3>Anbieter</h3>
        <RadioGroup value={f.own ? "own" : "server"} onChange={(_, d) => setF({ ...f, own: d.value === "own" })}>
          <Radio value="server" label={s.serverModel ? `Anbieter des Servers (${s.serverModel})` : "Anbieter des Servers (nicht eingerichtet – KI aus)"} />
          <Radio value="own" disabled={!s.orgProviders} label="Eigener Anbieter dieser Organisation (OpenAI-kompatibel: OpenAI, Azure OpenAI, Ollama, vLLM …)" />
        </RadioGroup>
        {!s.orgProviders && <small className="muted">Eigene Anbieter sind auf diesem Server abgeschaltet (MOQLI_AI_ORG_PROVIDERS).</small>}
        {f.own && <>
          <Field label="Adresse der API" required hint="z. B. https://api.openai.com/v1 oder https://<name>.openai.azure.com/openai/v1; interne Adressen nur durch die Instanz-Administration">
            <Input value={f.baseUrl} onChange={(e) => setF({ ...f, baseUrl: e.target.value })} placeholder="https://api.openai.com/v1" />
          </Field>
          <Field label="Modell bzw. Deployment" required><Input value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} /></Field>
          <Field label="API-Schlüssel" hint={`${s.provider?.hasKey ? "Ein Schlüssel ist hinterlegt – leer lassen, um ihn zu behalten. " : ""}Wird nie wieder angezeigt${s.keyEncrypted ? " und verschlüsselt gespeichert" : "; mit MOQLI_SECRET_KEY auf dem Server wird er verschlüsselt gespeichert"}.`}>
            <Input type="password" autoComplete="off" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} placeholder={s.provider?.hasKey ? "•••••••• (unverändert)" : ""} />
          </Field>
        </>}
        <h3>Budget je Kalendermonat</h3>
        <Field label="Tokens für die ganze Organisation" hint="leer = unbegrenzt; danach lehnt Moqli KI-Aufgaben bis Monatsende ab">
          <Input type="number" min={1} value={f.monthly} onChange={(e) => setF({ ...f, monthly: e.target.value })} />
        </Field>
        <Field label="Tokens je Person" hint="leer = unbegrenzt">
          <Input type="number" min={1} value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })} />
        </Field>
        <div className="buttons"><Button appearance="primary" type="submit">Speichern</Button></div>
      </form>

      <div className="section-head">
        <h3>Verbrauch</h3>
        <Input type="month" value={month} max={new Date().toISOString().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Monat" />
      </div>
      {usage && <>
        <div className="tiles">
          <div className="tile"><small>Tokens</small><strong>{num(usage.total.tokens)}{cur && usage.budget.monthlyTokens != null && <span className="muted"> / {num(usage.budget.monthlyTokens)}</span>}</strong>
            {cur && usage.budget.monthlyTokens != null && <Meter value={usage.total.tokens} max={usage.budget.monthlyTokens} label="Budget der Organisation" />}</div>
          <div className="tile"><small>Aufgaben</small><strong>{num(usage.total.runs)}</strong></div>
          <div className="tile"><small>Personen</small><strong>{num(usage.users.length)}</strong></div>
        </div>
        {usage.users.length ? <>
          <table className="table">
            <thead><tr><th>Person</th><th className="ta-right">Aufgaben</th><th className="ta-right">Tokens</th>{cur && usage.budget.userMonthlyTokens != null && <th>Budget</th>}</tr></thead>
            <tbody>
              {usage.users.map((u) => (
                <tr key={u.userId ?? "x"}>
                  <td><strong>{u.name}</strong>{u.email && <><br /><small className="muted">{u.email}</small></>}</td>
                  <td className="ta-right">{num(u.runs)}</td>
                  <td className="ta-right">{num(u.tokens)}</td>
                  {cur && usage.budget.userMonthlyTokens != null && <td><Meter value={u.tokens} max={usage.budget.userMonthlyTokens} label={`Budget von ${u.name}`} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
          <table className="table">
            <thead><tr><th>Aufgabe</th><th className="ta-right">Anzahl</th><th className="ta-right">Tokens</th></tr></thead>
            <tbody>{usage.tasks.map((x) => <tr key={x.task}><td>{TASK_LABEL[x.task] ?? x.task}</td><td className="ta-right">{num(x.runs)}</td><td className="ta-right">{num(x.tokens)}</td></tr>)}</tbody>
          </table>
        </> : <p className="muted">In diesem Monat keine KI-Aufgaben.</p>}
      </>}
    </div>
  );
}

export function Storage({ orgId }: { orgId: string }) {
  const [r, setR] = useState<StorageReport>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const load = useCallback(async (fresh = false) => {
    setBusy(true);
    await attempt(async () => setR(await api.storage(orgId, fresh)), setError);
    setBusy(false);
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);
  const max = r?.projects[0]?.total ?? 0;
  return (
    <div className="manage">
      <div className="section-head">
        <p className="muted">{r ? `Stand ${fmtDate(r.at)}` : "Wird berechnet …"}</p>
        <Button icon={<ArrowClockwiseRegular />} disabled={busy} onClick={() => void load(true)}>{busy ? "Rechnet …" : "Neu berechnen"}</Button>
      </div>
      <ErrorNote error={error} />
      {r && <>
        <div className="tiles">
          <div className="tile"><small>Gesamt</small><strong>{bytes(r.total)}</strong></div>
          <div className="tile"><small>Dateien</small><strong>{num(r.files)}</strong></div>
          <div className="tile"><small>Projekte</small><strong>{num(r.projects.length)}</strong></div>
          <div className="tile"><small>Schriften</small><strong>{bytes(r.fonts)}</strong></div>
        </div>
        <h3>Projekte</h3>
        <table className="table">
          <thead><tr><th>Projekt</th><th className="ta-right">Dateien</th><th className="ta-right">Größe</th><th className="meter-col" /></tr></thead>
          <tbody>{r.projects.map((p) => <tr key={p.id}><td>{p.name}</td><td className="ta-right">{num(p.files)}</td><td className="ta-right nowrap">{bytes(p.total)}</td><td className="meter-col"><Meter share value={p.total} max={max} label={`Anteil von ${p.name}`} /></td></tr>)}</tbody>
        </table>
        <h3>Größte Dateien</h3>
        <table className="table">
          <thead><tr><th>Datei</th><th className="ta-right">Aktuell</th><th className="ta-right">Versionen</th><th className="ta-right">Bilder</th><th className="ta-right">Ungesichert</th><th className="ta-right">Gesamt</th></tr></thead>
          <tbody>
            {r.largest.map((x) => (
              <tr key={x.id}>
                <td><a href={`/file/${x.id}`} onClick={(e) => { e.preventDefault(); navigate(`/file/${x.id}`); }}><strong>{x.name}</strong></a><br /><small className="muted">{x.projectName}</small></td>
                <td className="ta-right nowrap">{bytes(x.current)}</td>
                <td className="ta-right nowrap">{bytes(x.versions)}</td>
                <td className="ta-right nowrap">{bytes(x.assets)}</td>
                <td className="ta-right nowrap" title="Änderungen seit der letzten Version (Datenbank)">{bytes(x.live)}</td>
                <td className="ta-right nowrap"><strong>{bytes(x.total)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      </>}
    </div>
  );
}

/** Bereitstellung über SCIM 2.0 (Entra ID, Okta, Keycloak …): Endpunkt, Tokens, Zahl bereitgestellter Personen und Teams */
export function Provisioning({ orgId }: { orgId: string }) {
  const [info, setInfo] = useState<ScimInfo>();
  const [name, setName] = useState("Entra ID");
  const [created, setCreated] = useState<string>();
  const [error, setError] = useState<string>();
  const load = useCallback(() => attempt(async () => setInfo(await api.scim(orgId)), setError), [orgId]);
  useEffect(() => { void load(); }, [load]);
  const copy = (text: string, what: string) => void navigator.clipboard.writeText(text).then(() => notify(`${what} kopiert`));
  return (
    <div className="manage">
      <p className="muted">Ein Identitätsanbieter legt Personen und Teams über SCIM 2.0 selbst an, ändert und entfernt sie. Neue Personen kommen als „Mitglied“; Platzgrenze und erlaubte Domains gelten weiter. Gruppen werden zu Teams, ihre externe ID verbindet sie mit der Gruppen-Zuordnung der Anmeldung.</p>
      <ErrorNote error={error} />
      {info && <>
        <div className="tiles">
          <div className="tile"><small>Bereitgestellte Personen</small><strong>{info.users}</strong></div>
          <div className="tile"><small>Bereitgestellte Teams</small><strong>{info.groups}</strong></div>
          <div className="tile"><small>Aktive Tokens</small><strong>{info.tokens.length}</strong></div>
        </div>
        <h3>Endpunkt</h3>
        <div className="row-form">
          <Input readOnly value={info.endpoint} className="grow" aria-label="SCIM-Endpunkt" />
          <Button icon={<CopyRegular />} onClick={() => copy(info.endpoint, "Adresse")}>Kopieren</Button>
        </div>
        <Note>
          <strong>Microsoft Entra ID:</strong> Unternehmensanwendung → Bereitstellung → „Automatisch“. Mandanten-URL ist der Endpunkt oben, „Geheimes Token“ ein Token von unten. Für Okta und Keycloak gilt dasselbe: SCIM 2.0, Bearer-Token.
        </Note>
      </>}
      <h3>Tokens</h3>
      {created && (
        <Note intent="success" actions={<Button size="small" icon={<CopyRegular />} onClick={() => copy(created, "Token")}>Token kopieren</Button>}>
          <div className="token-created">
            <strong>Token erstellt – jetzt kopieren, es wird nur einmal angezeigt.</strong>
            <pre>{created}</pre>
          </div>
        </Note>
      )}
      <form className="row-form" onSubmit={async (e) => {
        e.preventDefault();
        await attempt(async () => { const t = await api.createScimToken(orgId, name); setCreated(t.token); await load(); }, setError);
      }}>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, z. B. Entra ID" required />
        <Button appearance="primary" type="submit">Token erstellen</Button>
      </form>
      {info && (info.tokens.length ? (
        <table className="table">
          <thead><tr><th>Name</th><th>Token</th><th>Erstellt</th><th>Zuletzt genutzt</th><th /></tr></thead>
          <tbody>{info.tokens.map((t) => (
            <tr key={t.id}>
              <td>{t.name}</td>
              <td><code>{t.prefix}…</code></td>
              <td className="nowrap">{fmtDate(t.createdAt)}</td>
              <td className="nowrap">{t.lastUsedAt ? fmtDate(t.lastUsedAt) : "nie"}</td>
              <td className="ta-right">
                <Button size="small" appearance="subtle" icon={<DeleteRegular />} aria-label={`${t.name} widerrufen`} onClick={async () => {
                  if (!await confirmAction({ title: "Token widerrufen?", body: `„${t.name}“ kann danach nichts mehr bereitstellen. Bereits angelegte Personen und Teams bleiben.`, confirm: "Widerrufen", danger: true })) return;
                  await attempt(async () => { await api.revokeScimToken(orgId, t.id); await load(); }, setError);
                }} />
              </td>
            </tr>
          ))}</tbody>
        </table>
      ) : <p className="muted">Noch kein Token – ohne Token ist die Bereitstellung aus.</p>)}
    </div>
  );
}
