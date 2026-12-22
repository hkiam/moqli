/** Verwaltung der Organisation: Mitglieder, Teams, Einstellungen, Protokoll – und für die Instanz-Administration die Sicherungen. */
import { useCallback, useEffect, useState } from "react";
import { api, ORG_ROLE_LABEL, ROLE_LABEL, type AccessOverview, type AuditEntry, type AuditFilter, type OrgPolicy, type FontEntry, type Member, type OrgRole, type Team } from "./api.ts";
import { Shell } from "./Home.tsx";
import { navigate } from "./router.ts";
import { useSession } from "./session.tsx";
import { Badge, Button, Checkbox, Field, Input, SearchBox, Select, Tab, TabList } from "@fluentui/react-components";
import { disableText, filterMembers, roleChangeText } from "./admin15.ts";
import { ArrowDownloadRegular } from "@fluentui/react-icons";
import { attempt, Avatar, confirmAction, ErrorNote, fmtDate, Modal, Note } from "./ui.tsx";
import { KIND_LABEL, STATUS_COLOR, STATUS_LABEL } from "./FeedbackDialog.tsx";
import type { FeedbackItem, FeedbackKind, FeedbackStatus, FeedbackSummary } from "./api.ts";
import { Textarea } from "@fluentui/react-components";
import { AiAdmin, Provisioning, Seats, Storage } from "./AdminManage.tsx";
import { Backups } from "./AdminBackups.tsx";
import { DesignRulesSection } from "./DesignRulesSection.tsx";
import { IntegrationsAdmin } from "./Integrations.tsx";
import { LibraryAnalyticsAdmin } from "./LibraryAnalytics.tsx";
import { mfaApi } from "./twofactor.ts";
import { adminGroups, resolveAdminTab } from "./admintabs.ts";
import { AuthConfigView } from "./AdminAuthConfig.tsx";
import "./admin.css";

export function Admin({ tab: requested }: { tab: string }) {
  const { org, me } = useSession();
  const { group, tab } = resolveAdminTab(requested, !!me.user?.isAdmin);
  // Bei schmalem Fenster scrollt die Reiterleiste; der gewählte Reiter soll sichtbar sein
  useEffect(() => { document.querySelector(".content-head [role=tab][aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [tab]);
  if (!org || (org.role !== "owner" && org.role !== "admin")) return <Shell title="Verwaltung"><p className="muted">Nur für Administratoren.</p></Shell>;
  return (
    <Shell title="Verwaltung" actions={
      <TabList selectedValue={group.id} onTabSelect={(_, d) => navigate(`/admin/${adminGroups(!!me.user?.isAdmin).find((g) => g.id === d.value)!.tabs[0]!.id}`)} aria-label="Bereiche">
        {adminGroups(!!me.user?.isAdmin).map((g) => <Tab key={g.id} value={g.id}>{g.label}</Tab>)}
      </TabList>
    }>
      {group.tabs.length > 1 && (
        <TabList className="admin-subtabs" size="small" selectedValue={tab} onTabSelect={(_, d) => navigate(`/admin/${String(d.value)}`)} aria-label={group.label}>
          {group.tabs.map((t) => <Tab key={t.id} value={t.id}>{t.label}</Tab>)}
        </TabList>
      )}
      {tab === "feedback" ? <FeedbackAdmin /> : tab === "backup" ? <Backups /> : tab === "login" ? <AuthConfigView orgId={org.id} /> : tab === "teams" ? <Teams orgId={org.id} /> : tab === "fonts" ? <Fonts orgId={org.id} /> : tab === "org" ? <OrgSettings orgId={org.id} /> : tab === "policy" ? <Policies orgId={org.id} /> : tab === "rules" ? <DesignRulesSection scope={{ kind: "org", id: org.id }} /> : tab === "libraries" ? <LibraryAnalyticsAdmin orgId={org.id} /> : tab === "integrations" ? <IntegrationsAdmin orgId={org.id} /> : tab === "audit" ? <Audit orgId={org.id} /> : tab === "seats" ? <Seats orgId={org.id} /> : tab === "ai" ? <AiAdmin orgId={org.id} /> : tab === "storage" ? <Storage orgId={org.id} /> : tab === "provisioning" ? <Provisioning orgId={org.id} /> : <Members orgId={org.id} myRole={org.role} />}
    </Shell>
  );
}

function Members({ orgId, myRole }: { orgId: string; myRole: OrgRole }) {
  const { me } = useSession();
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [pwFor, setPwFor] = useState<Member>();
  const [expiryFor, setExpiryFor] = useState<Member>();
  const [accessFor, setAccessFor] = useState<Member>();
  const [query, setQuery] = useState("");
  const shown = filterMembers(members, query);
  const reload = useCallback(() => api.members(orgId).then(setMembers).catch((e: Error) => setError(e.message)), [orgId]);
  useEffect(() => { void reload(); }, [reload]);
  const act = async (fn: () => Promise<unknown>) => { await attempt(fn, setError); await reload(); };
  const roles = (Object.keys(ORG_ROLE_LABEL) as OrgRole[]).filter((r) => r !== "owner" || myRole === "owner");

  return (
    <>
      <div className="section-head">
        <SearchBox className="member-search" value={query} onChange={(_, d) => setQuery(d.value)} placeholder="Name, E-Mail oder Rolle suchen" aria-label="Mitglieder suchen" />
        <p className="muted grow">{query ? `${shown.length} von ${members.length}` : members.length} {members.length === 1 ? "Mitglied" : "Mitglieder"}</p>
        <Button appearance="primary" onClick={() => setAdding(true)}>Person hinzufügen</Button>
      </div>
      <ErrorNote error={error} />
      <table className="table">
        <thead><tr><th>Name</th><th>Rolle</th><th>Anmeldung</th><th>Zuletzt angemeldet</th><th /></tr></thead>
        <tbody>
          {shown.map((m) => (
            <tr key={m.id} className={m.disabled ? "disabled" : ""}>
              <td><span className="person"><Avatar name={m.name} id={m.id} /> <span><strong>{m.name}</strong><br /><small className="muted">{m.email}</small></span></span></td>
              <td>
                <Select value={m.role} disabled={m.role === "owner" && myRole !== "owner"} onChange={async (e) => { const role = e.target.value as OrgRole; if (await confirmAction({ ...roleChangeText(m.name, m.role, role), danger: role === "owner" || m.role === "owner" })) void act(() => api.updateMember(orgId, m.id, { role })); else setMembers((l) => [...l]); }}>
                  {(m.role === "owner" && myRole !== "owner" ? ["owner" as OrgRole] : roles).map((r) => <option key={r} value={r}>{ORG_ROLE_LABEL[r]}</option>)}
                </Select>
                {m.expiresAt && <div><small className="muted">befristet bis {fmtDate(m.expiresAt)}</small></div>}
              </td>
              <td><small>{[m.hasPassword && (m.mfa ? "Passwort + 2FA" : "Passwort"), !m.hasPassword && m.mfa && !m.identities?.length && "Nur Passkey", ...(m.identities ?? [])].filter(Boolean).join(", ") || "–"}</small></td>
              <td><small>{m.disabled ? "deaktiviert" : fmtDate(m.lastLoginAt)}</small></td>
              <td className="ta-right nowrap">
                <Button size="small" appearance="subtle" onClick={() => setAccessFor(m)} title="Projekte und Dateien, auf die die Person zugreifen kann, mit Herkunft der Rechte">Zugriff</Button>
                <Button size="small" appearance="subtle" onClick={() => setPwFor(m)}>Passwort</Button>
                {m.mfa && (m.role !== "owner" || myRole === "owner") && <Button size="small" appearance="subtle" title="Wenn das Telefon bzw. der Passkey verloren ist" onClick={async () => { if (await confirmAction({ title: `2FA von ${m.name} zurücksetzen?`, body: "Authenticator-App, Passkeys und Wiederherstellungscodes werden entfernt. Danach meldet sich die Person nur mit Passwort an – verlangt die Organisation 2FA, richtet sie es beim nächsten Schritt neu ein.", confirm: "Zurücksetzen", danger: true })) void act(() => mfaApi.reset(orgId, m.id)); }}>2FA zurücksetzen</Button>}
                {m.role !== "owner" && <Button size="small" appearance="subtle" onClick={() => setExpiryFor(m)}>Befristung</Button>}
                {m.id !== me.user?.id && <Button size="small" appearance="subtle" onClick={async () => { if (m.disabled || await confirmAction({ ...disableText(m.name), danger: true })) void act(() => api.updateMember(orgId, m.id, { disabled: !m.disabled })); }}>{m.disabled ? "Aktivieren" : "Deaktivieren"}</Button>}
                {m.id !== me.user?.id && <Button size="small" appearance="subtle" onClick={async () => { if (await confirmAction({ title: `${m.name} entfernen?`, body: "Die Person verliert den Zugang zur Organisation; Projektfreigaben und Team-Mitgliedschaften entfallen.", confirm: "Entfernen", danger: true })) void act(() => api.removeMember(orgId, m.id)); }}>Entfernen</Button>}
              </td>
            </tr>
          ))}
          {query && !shown.length && <tr><td colSpan={5} className="muted">Niemand passt zu „{query}“.</td></tr>}
        </tbody>
      </table>
      <p className="hint">Gäste sehen nur Projekte und Dateien, die ihnen ausdrücklich freigegeben sind; befristete Zugänge enden automatisch. Mitglieder sehen alle Projekte mit Standardrolle. Personen, die sich über SSO anmelden, werden automatisch als Mitglied angelegt.</p>
      {adding && <AddMember orgId={orgId} roles={roles} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void reload(); }} />}
      {accessFor && <MemberAccess orgId={orgId} member={accessFor} onClose={() => setAccessFor(undefined)} />}
      {pwFor && <SetPassword orgId={orgId} member={pwFor} onClose={() => setPwFor(undefined)} />}
      {expiryFor && <SetExpiry orgId={orgId} member={expiryFor} onClose={() => setExpiryFor(undefined)} onSaved={() => { setExpiryFor(undefined); void reload(); }} />}
    </>
  );
}

/** Übersicht je Person: Projekte mit wirksamer Rolle und Herkunft, einzelne Dateifreigaben, Teams */
function MemberAccess({ orgId, member, onClose }: { orgId: string; member: Member; onClose(): void }) {
  const [data, setData] = useState<AccessOverview>();
  const [error, setError] = useState<string>();
  useEffect(() => { api.memberAccess(orgId, member.id).then(setData).catch((e: Error) => setError(e.message)); }, [orgId, member.id]);
  const go = (path: string) => (e: React.MouseEvent) => { e.preventDefault(); onClose(); navigate(path); };
  const allProjects = data?.orgRole === "owner" || data?.orgRole === "admin";
  return (
    <Modal title={`Zugriff von ${member.name}`} onClose={onClose} wide>
      <ErrorNote error={error} />
      {!data && !error && <p className="muted">Lädt …</p>}
      {data && (
        <div className="form">
          <p>
            {data.orgRole ? <>Rolle in der Organisation: <strong>{ORG_ROLE_LABEL[data.orgRole]}</strong></> : "Kein Zugang zur Organisation"}
            {data.teams.length > 0 && <> · Teams: {data.teams.join(", ")}</>}
          </p>
          {data.notes.map((n) => <Note key={n}>{n}</Note>)}
          {allProjects && <p className="muted">Als {ORG_ROLE_LABEL[data.orgRole!]} hat die Person Zugriff auf alle Projekte und Dateien der Organisation.</p>}
          {!allProjects && (
            <>
              <h3>Projekte ({data.projects.filter((p) => p.role).length})</h3>
              {data.projects.length ? (
                <table className="table">
                  <thead><tr><th>Projekt</th><th>Rolle</th><th>Herkunft</th></tr></thead>
                  <tbody>
                    {data.projects.map((p) => (
                      <tr key={p.id}>
                        <td><a href={`/project/${p.id}`} onClick={go(`/project/${p.id}`)}><strong>{p.name}</strong></a></td>
                        <td>{p.role ? ROLE_LABEL[p.role] : <span className="muted">kein Zugriff</span>}</td>
                        <td><small>{p.sources.map((x, k) => <div key={k} className={x.counted ? "" : "muted"}>{x.label}: {ROLE_LABEL[x.role]}{x.counted ? "" : " (zählt nicht)"}</div>)}</small></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="muted">Keine Projekte – weder Standardrolle noch Freigaben.</p>}
              <h3>Einzelne Dateien ({data.files.length})</h3>
              {data.files.length ? (
                <table className="table">
                  <thead><tr><th>Datei</th><th>Rolle</th><th>Herkunft</th></tr></thead>
                  <tbody>
                    {data.files.map((f, k) => (
                      <tr key={`${f.id}-${k}`}>
                        <td><a href={`/file/${f.id}`} onClick={go(`/file/${f.id}`)}><strong>{f.name}</strong></a><br /><small className="muted">{f.project}{f.restricted ? " · nur eingeladene Personen" : ""}</small></td>
                        <td>{ROLE_LABEL[f.role]}</td>
                        <td><small>{f.label}</small></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="muted">Keine Freigaben einzelner Dateien.</p>}
            </>
          )}
          <p className="hint">Freigaben ändern: im Projekt bzw. in der Datei über „Teilen“. Freigabelinks gelten für alle mit dem Link und erscheinen hier nicht.</p>
        </div>
      )}
    </Modal>
  );
}

function AddMember({ orgId, roles, onClose, onSaved }: { orgId: string; roles: OrgRole[]; onClose(): void; onSaved(): void }) {
  const [f, setF] = useState({ email: "", name: "", role: "member" as OrgRole, password: "", days: "" });
  const [error, setError] = useState<string>();
  const [policy, setPolicy] = useState<OrgPolicy>();
  useEffect(() => { api.policy(orgId).then(setPolicy).catch(() => {}); }, [orgId]);
  const domains = f.role === "guest" ? policy?.guestDomains : policy?.memberDomains;
  return (
    <Modal title="Person hinzufügen" onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        const { days, password, ...rest } = f;
        if (await attempt(() => api.addMember(orgId, { ...rest, ...(password ? { password } : {}), ...(days ? { expiresDays: Number(days) } : {}) }), setError)) onSaved();
      }}>
        <ErrorNote error={error} />
        <Field label="E-Mail-Adresse"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required autoFocus /></Field>
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Rolle" hint={domains?.length ? `erlaubte Domains: ${domains.join(", ")}` : undefined}><Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as OrgRole })}>{roles.map((r) => <option key={r} value={r}>{ORG_ROLE_LABEL[r]}</option>)}</Select></Field>
        {f.role !== "owner" && (
          <Field label="Zugang befristen (Tage)" hint={f.role === "guest" && policy?.guestExpiryDays ? `leer = ${policy.guestExpiryDays} Tage laut Richtlinie (höchstens)` : "leer = unbefristet"}>
            <Input type="number" min={1} max={f.role === "guest" && policy?.guestExpiryDays ? policy.guestExpiryDays : 3650} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} />
          </Field>
        )}
        <Field label="Start-Passwort" hint="leer lassen, wenn die Person sich per SSO anmeldet"><Input type="text" minLength={10} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="off" /></Field>
        <div className="buttons"><Button onClick={onClose}>Abbrechen</Button><Button appearance="primary" type="submit">Hinzufügen</Button></div>
      </form>
    </Modal>
  );
}

function SetPassword({ orgId, member, onClose }: { orgId: string; member: Member; onClose(): void }) {
  const [pw, setPw] = useState("");
  const [error, setError] = useState<string>();
  return (
    <Modal title={`Passwort für ${member.name}`} onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await attempt(() => api.updateMember(orgId, member.id, { password: pw }), setError)) onClose(); }}>
        <ErrorNote error={error} />
        <p className="muted">Das neue Passwort gilt sofort; alle Sitzungen der Person werden beendet.</p>
        <Field label="Neues Passwort"><Input type="text" minLength={10} value={pw} onChange={(e) => setPw(e.target.value)} required autoComplete="off" autoFocus /></Field>
        <div className="buttons"><Button onClick={onClose}>Abbrechen</Button><Button appearance="primary" type="submit">Setzen</Button></div>
      </form>
    </Modal>
  );
}

function SetExpiry({ orgId, member, onClose, onSaved }: { orgId: string; member: Member; onClose(): void; onSaved(): void }) {
  const [days, setDays] = useState("");
  const [error, setError] = useState<string>();
  return (
    <Modal title={`Zugang von ${member.name} befristen`} onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await attempt(() => api.updateMember(orgId, member.id, { expiresDays: days ? Number(days) : null }), setError)) onSaved(); }}>
        <ErrorNote error={error} />
        <p className="muted">{member.expiresAt ? `Derzeit befristet bis ${fmtDate(member.expiresAt)}.` : "Derzeit unbefristet."} Nach Ablauf verliert die Person den Zugang; ihre Freigaben entfallen.</p>
        <Field label="Gültig ab jetzt für (Tage)" hint={member.role === "guest" ? "leer = Höchstdauer für Gäste laut Richtlinie bzw. unbefristet" : "leer = unbefristet"}>
          <Input type="number" min={1} max={3650} value={days} onChange={(e) => setDays(e.target.value)} autoFocus />
        </Field>
        <div className="buttons"><Button onClick={onClose}>Abbrechen</Button><Button appearance="primary" type="submit">Speichern</Button></div>
      </form>
    </Modal>
  );
}

function Teams({ orgId }: { orgId: string }) {
  const [teams, setTeams] = useState<Team[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [edit, setEdit] = useState<Team | "new">();
  const [error, setError] = useState<string>();
  const reload = useCallback(async () => {
    await attempt(async () => { const [t, m] = await Promise.all([api.teams(orgId), api.members(orgId)]); setTeams(t); setMembers(m); }, setError);
  }, [orgId]);
  useEffect(() => { void reload(); }, [reload]);
  return (
    <>
      <div className="section-head"><p className="muted">Teams bündeln Personen für Projektfreigaben. Mit einer Gruppen-ID aus Entra ID wird die Mitgliedschaft bei jeder Anmeldung abgeglichen.</p><Button appearance="primary" onClick={() => setEdit("new")}>Team anlegen</Button></div>
      <ErrorNote error={error} />
      <table className="table">
        <thead><tr><th>Team</th><th>Mitglieder</th><th>IdP-Gruppe</th><th /></tr></thead>
        <tbody>
          {teams.map((t) => (
            <tr key={t.id}>
              <td><strong>{t.name}</strong></td>
              <td><span className="avatars">{t.members.slice(0, 8).map((m) => <Avatar key={m.id} name={m.name} id={m.id} size={22} />)}</span> <small className="muted">{t.members.length}</small></td>
              <td><small><code>{t.idpGroup ?? "–"}</code></small></td>
              <td className="ta-right nowrap">
                <Button size="small" appearance="subtle" onClick={() => setEdit(t)}>Bearbeiten</Button>
                <Button size="small" appearance="subtle" onClick={async () => { if (await confirmAction({ title: `Team „${t.name}“ löschen?`, body: "Projektfreigaben für dieses Team entfallen.", confirm: "Löschen", danger: true })) { await attempt(() => api.deleteTeam(t.id), setError); await reload(); } }}>Löschen</Button>
              </td>
            </tr>
          ))}
          {teams.length === 0 && <tr><td colSpan={4} className="muted">Noch keine Teams.</td></tr>}
        </tbody>
      </table>
      {edit && <TeamDialog orgId={orgId} team={edit === "new" ? undefined : edit} members={members} onClose={() => setEdit(undefined)} onSaved={() => { setEdit(undefined); void reload(); }} />}
    </>
  );
}

/** Schriften der Organisation: hochgeladene (z. B. Hausschrift, Segoe UI) und mitgelieferte freie Schriften */
function Fonts({ orgId }: { orgId: string }) {
  const [fonts, setFonts] = useState<FontEntry[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const reload = useCallback(async () => { await attempt(async () => setFonts(await api.fonts(orgId)), setError); }, [orgId]);
  useEffect(() => { void reload(); }, [reload]);
  const families = [...new Set(fonts.map((f) => f.family))];
  return (
    <>
      <div className="section-head">
        <p className="muted">Die Textengine setzt Texte mit diesen Schriften. Fehlt eine Schrift aus einer Figma-Datei, wird mit Inter gesetzt, bis sie hier hochgeladen ist (TTF, OTF oder WOFF; gleicher Schnitt wird ersetzt).</p>
        <label className="fui-Button-like">
          <Button appearance="primary" disabled={busy} onClick={(e) => (e.currentTarget.nextElementSibling as HTMLInputElement).click()}>{busy ? "Lädt hoch …" : "Schriften hochladen"}</Button>
          <input type="file" accept=".ttf,.otf,.woff" multiple hidden onChange={async (e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            if (!files.length) return;
            setBusy(true);
            await attempt(() => api.uploadFonts(orgId, files), setError);
            setBusy(false);
            await reload();
          }} />
        </label>
      </div>
      <ErrorNote error={error} />
      <table className="table">
        <thead><tr><th>Familie</th><th>Schnitte</th><th /></tr></thead>
        <tbody>
          {families.map((fam) => {
            const list = fonts.filter((f) => f.family === fam);
            return (
              <tr key={fam}>
                <td><strong>{fam}</strong> {list[0]!.builtin ? <Badge appearance="tint" size="small">mitgeliefert</Badge> : <Badge appearance="tint" size="small" color="brand">hochgeladen</Badge>}</td>
                <td>
                  {list.map((f) => (
                    <span key={f.id} className="font-style" title={f.fileName ?? undefined}>
                      {f.style}
                      {!f.builtin && <Button size="small" appearance="transparent" aria-label={`${f.family} ${f.style} entfernen`} onClick={async () => {
                        if (await confirmAction({ title: `${f.family} ${f.style} entfernen?`, body: "Texte in dieser Schrift werden beim nächsten Bearbeiten mit einer Ersatzschrift gesetzt.", confirm: "Entfernen", danger: true })) { await attempt(() => api.deleteFont(orgId, f.id), setError); await reload(); }
                      }}>×</Button>}
                    </span>
                  ))}
                </td>
                <td />
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

function TeamDialog({ orgId, team, members, onClose, onSaved }: { orgId: string; team: Team | undefined; members: Member[]; onClose(): void; onSaved(): void }) {
  const [name, setName] = useState(team?.name ?? "");
  const [idpGroup, setIdpGroup] = useState(team?.idpGroup ?? "");
  const [selected, setSelected] = useState(new Set(team?.members.map((m) => m.id) ?? []));
  const [error, setError] = useState<string>();
  const toggle = (id: string) => { const s = new Set(selected); if (s.has(id)) s.delete(id); else s.add(id); setSelected(s); };
  return (
    <Modal title={team ? `Team „${team.name}“` : "Neues Team"} onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        const b = { name, idpGroup: idpGroup.trim() || null, members: [...selected] };
        if (await attempt(() => (team ? api.updateTeam(team.id, b) : api.createTeam(orgId, b)), setError)) onSaved();
      }}>
        <ErrorNote error={error} />
        <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></Field>
        <Field label="Gruppen-ID im Identitätsanbieter" hint="optional, z. B. Objekt-ID der Entra-ID-Gruppe"><Input value={idpGroup} onChange={(e) => setIdpGroup(e.target.value)} /></Field>
        <fieldset className="checklist">
          <legend>Mitglieder</legend>
          {members.map((m) => (
            <Checkbox key={m.id} checked={selected.has(m.id)} onChange={() => toggle(m.id)} label={<>{m.name} <small className="muted">{m.email}</small></>} />
          ))}
        </fieldset>
        <div className="buttons"><Button onClick={onClose}>Abbrechen</Button><Button appearance="primary" type="submit">Speichern</Button></div>
      </form>
    </Modal>
  );
}

function OrgSettings({ orgId }: { orgId: string }) {
  const { reload: reloadSession } = useSession();
  const [name, setName] = useState("");
  const [links, setLinks] = useState(true);
  const [error, setError] = useState<string>();
  const [msg, setMsg] = useState<string>();
  useEffect(() => { api.org(orgId).then((o) => { setName(o.name); setLinks(o.allowPublicLinks); }).catch((e: Error) => setError(e.message)); }, [orgId]);
  return (
    <form className="form narrow" onSubmit={async (e) => {
      e.preventDefault();
      if (await attempt(() => api.updateOrg(orgId, { name, allowPublicLinks: links }), setError)) { setMsg("Gespeichert."); await reloadSession(); }
    }}>
      <ErrorNote error={error} />
      {msg && <Note intent="success">{msg}</Note>}
      <Field label="Name der Organisation"><Input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
      <p className="hint">Freigaben, Gäste und Aufbewahrung des Protokolls stehen unter „Richtlinien“.</p>
      <div className="buttons"><Button appearance="primary" type="submit">Speichern</Button></div>
    </form>
  );
}

const netList = (s: string) => s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
const domainList = (s: string) => s.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
const numOrNull = (s: string) => (s.trim() ? Number(s) : null);

function Policies({ orgId }: { orgId: string }) {
  const { reload: reloadSession } = useSession();
  const [p, setP] = useState<OrgPolicy>();
  const [f, setF] = useState({ memberDomains: "", guestDomains: "", guestExpiryDays: "", linkMaxDays: "", auditRetentionDays: "", idleTimeoutMinutes: "", trashDays: "30", ipAllowlist: "" });
  const [error, setError] = useState<string>();
  const [msg, setMsg] = useState<string>();
  const load = useCallback(() => api.policy(orgId).then((x) => {
    setP(x);
    setF({ memberDomains: x.memberDomains.join(", "), guestDomains: x.guestDomains.join(", "), guestExpiryDays: x.guestExpiryDays?.toString() ?? "", linkMaxDays: x.linkMaxDays?.toString() ?? "", auditRetentionDays: x.auditRetentionDays?.toString() ?? "", idleTimeoutMinutes: x.idleTimeoutMinutes?.toString() ?? "", trashDays: String(x.trashDays ?? 30), ipAllowlist: (x.ipAllowlist ?? []).join("\n") });
  }).catch((e: Error) => setError(e.message)), [orgId]);
  useEffect(() => { void load(); }, [load]);
  if (!p) return <ErrorNote error={error} />;
  return (
    <form className="form narrow policies" onSubmit={async (e) => {
      e.preventDefault(); setMsg(undefined);
      const ok = await attempt(() => api.updatePolicy(orgId, {
        allowPublicLinks: p.allowPublicLinks, require2fa: !!p.require2fa, fileSharing: p.fileSharing, guestFileSharing: p.guestFileSharing, guestInvites: p.guestInvites,
        memberDomains: domainList(f.memberDomains), guestDomains: domainList(f.guestDomains),
        guestExpiryDays: numOrNull(f.guestExpiryDays), linkMaxDays: numOrNull(f.linkMaxDays), auditRetentionDays: numOrNull(f.auditRetentionDays), idleTimeoutMinutes: numOrNull(f.idleTimeoutMinutes), trashDays: numOrNull(f.trashDays) ?? 30,
        ...(p.ipAllowlist !== undefined ? { ipAllowlist: netList(f.ipAllowlist) } : {}),
      }), setError);
      if (ok) { setMsg("Richtlinien gespeichert."); await load(); await reloadSession(); }
    }}>
      <ErrorNote error={error} />
      {msg && <Note intent="success">{msg}</Note>}
      <h3>Freigaben</h3>
      <Field label="Einzelne Dateien an Personen und Teams freigeben dürfen">
        <Select value={p.fileSharing} onChange={(e) => setP({ ...p, fileSharing: e.target.value as OrgPolicy["fileSharing"] })}>
          <option value="editors">alle mit Bearbeitungsrecht an der Datei</option>
          <option value="admins">nur Projekt-Verwaltung und Administration</option>
          <option value="off">niemand (nur Projektfreigaben)</option>
        </Select>
      </Field>
      <Checkbox checked={p.guestFileSharing} onChange={(e) => setP({ ...p, guestFileSharing: e.target.checked })} label="Dateien dürfen auch an Gäste freigegeben werden" />
      <Checkbox checked={p.guestInvites} disabled={!p.guestFileSharing || p.fileSharing === "off"} onChange={(e) => setP({ ...p, guestInvites: e.target.checked })}
        label="Wer Dateien teilen darf, darf neue Personen per E-Mail als Gast einladen (sonst nur Owner und Admins)" />
      <Checkbox checked={p.allowPublicLinks} onChange={(e) => setP({ ...p, allowPublicLinks: e.target.checked })} label="Freigabelinks erlauben (Ansehen ohne Konto)" />
      <Field label="Freigabelinks gelten höchstens (Tage)" hint="leer = keine Grenze; neue Links ohne Angabe bekommen diese Dauer">
        <Input type="number" min={1} max={365} value={f.linkMaxDays} onChange={(e) => setF({ ...f, linkMaxDays: e.target.value })} disabled={!p.allowPublicLinks} />
      </Field>
      <h3>Mitglieder und Gäste</h3>
      <Field label="E-Mail-Domains für Mitglieder" hint="durch Komma getrennt, Subdomains eingeschlossen; leer = alle (gilt auch für die automatische Anlage per SSO)">
        <Input value={f.memberDomains} onChange={(e) => setF({ ...f, memberDomains: e.target.value })} placeholder="firma.de" />
      </Field>
      <Field label="E-Mail-Domains für Gäste" hint="leer = alle">
        <Input value={f.guestDomains} onChange={(e) => setF({ ...f, guestDomains: e.target.value })} placeholder="partner.de, agentur.de" />
      </Field>
      <Field label="Gastzugänge enden nach (Tagen)" hint="leer = unbefristet; gilt für neue Gäste und als Höchstdauer">
        <Input type="number" min={1} max={3650} value={f.guestExpiryDays} onChange={(e) => setF({ ...f, guestExpiryDays: e.target.value })} />
      </Field>
      <h3>Anmeldung</h3>
      <Field label="Abmelden nach Inaktivität (Minuten)" hint="leer = nie; 5 bis 43 200 (30 Tage). Ohne Maus- und Tastatureingabe in Moqli endet die Sitzung; eine Minute vorher kommt ein Hinweis. Gehört eine Person mehreren Organisationen an, gilt die kürzeste Zeit. Zugriffstokens (REST, MCP) sind nicht betroffen.">
        <Input type="number" min={5} max={43200} value={f.idleTimeoutMinutes} onChange={(e) => setF({ ...f, idleTimeoutMinutes: e.target.value })} />
      </Field>
      <Checkbox checked={!!p.require2fa} onChange={(e) => setP({ ...p, require2fa: e.target.checked })} label="Zwei-Faktor-Anmeldung für Konten mit Passwort verlangen" />
      <p className="hint">Wer sich mit Passwort anmeldet und noch keine Authenticator-App bzw. keinen Passkey hat, wird nach der Anmeldung zur Einrichtung geführt und kann vorher nichts anderes tun. Anmeldungen über SSO sind ausgenommen – dort übernimmt der Anmeldedienst die MFA. Zugriffstokens (REST, MCP) sind nicht betroffen. Richte 2FA vorher für dein eigenes Konto ein.</p>
      {p.ipAllowlist !== undefined && <>
        <h3>Netzwerk</h3>
        <Field label="Zugriff nur aus diesen Netzen" hint={`Eine IP-Adresse oder ein Bereich je Zeile (z. B. 10.0.0.0/8 oder 2001:db8::/32); leer = von überall. Gilt für Mitglieder und Gäste, im Browser wie über Zugriffstokens (REST, MCP). Von außerhalb sehen sie nur einen Hinweis und können sich abmelden. Freigabelinks ohne Konto sind nicht betroffen.${p.currentIp ? ` Deine aktuelle Adresse: ${p.currentIp}.` : ""}`}>
          <textarea className="ip-allowlist" aria-label="Zugriff nur aus diesen Netzen" rows={4} value={f.ipAllowlist} onChange={(e) => setF({ ...f, ipAllowlist: e.target.value })} placeholder={"10.0.0.0/8\n192.168.0.0/16"} spellCheck={false} />
        </Field>
        {p.currentIp && netList(f.ipAllowlist).length > 0 && !netList(f.ipAllowlist).includes(p.currentIp) && (
          <p className="hint">Liegt deine Adresse {p.currentIp} in keinem der Bereiche, lehnt Moqli das Speichern ab, damit du dich nicht aussperrst.{" "}
            <button type="button" className="link-button" onClick={() => setF({ ...f, ipAllowlist: [...netList(f.ipAllowlist), p.currentIp!].join("\n") })}>Meine Adresse hinzufügen</button></p>
        )}
      </>}
      <h3>Papierkorb</h3>
      <Field label="Gelöschtes aufbewahren (Tage)" hint="1 bis 365, Standard 30. Gelöschte Projekte und Dateien lassen sich so lange wiederherstellen; danach löscht Moqli sie endgültig (stündliche Wartung).">
        <Input type="number" min={1} max={365} value={f.trashDays} onChange={(e) => setF({ ...f, trashDays: e.target.value })} />
      </Field>
      <h3>Protokoll</h3>
      <Field label="Einträge aufbewahren (Tage)" hint="leer = unbegrenzt; mindestens 30 Tage. Ältere Einträge werden stündlich gelöscht – vorher exportieren, wenn sie archiviert werden müssen.">
        <Input type="number" min={30} max={3650} value={f.auditRetentionDays} onChange={(e) => setF({ ...f, auditRetentionDays: e.target.value })} />
      </Field>
      <div className="buttons"><Button appearance="primary" type="submit">Speichern</Button></div>
    </form>
  );
}

const ACTION_LABEL: Record<string, string> = {
  "member.expired": "Zugang abgelaufen", "ai.settings_updated": "KI-Einstellungen geändert", "backup.settings_updated": "Sicherungsplan geändert", "file.restored": "Datei wiederhergestellt", "project.restored": "Projekt wiederhergestellt", "org.policy_updated": "Richtlinien geändert", "file.grants_updated": "Dateifreigabe geändert", "audit.exported": "Protokoll exportiert", "library.publish": "Bibliothek veröffentlicht", "library.unpublish": "Bibliothek zurückgezogen", "library.pin": "Bibliotheksversion festgehalten", "library.update": "Bibliothek aktualisiert", "library.publish_requested": "Veröffentlichung beantragt", "library.publish_approved": "Veröffentlichung freigegeben", "library.publish_rejected": "Veröffentlichung abgelehnt", "library.grants_updated": "Bibliotheksfreigabe geändert", "project.repo_connected": "Repository verbunden", "project.repo_removed": "Repository getrennt",
  "scim.token_created": "SCIM-Token erstellt", "scim.token_revoked": "SCIM-Token widerrufen", "scim.user_created": "Bereitgestellt: Person angelegt", "scim.user_linked": "Bereitgestellt: Person übernommen",
  "scim.user_updated": "Bereitgestellt: Person geändert", "scim.user_removed": "Bereitgestellt: Person entfernt", "scim.group_created": "Bereitgestellt: Team angelegt", "scim.group_linked": "Bereitgestellt: Team übernommen",
  "scim.group_updated": "Bereitgestellt: Team geändert", "scim.group_removed": "Bereitgestellt: Team gelöscht",
  "file.exported": "Datei exportiert", "backup.created": "Sicherung erstellt", "backup.downloaded": "Sicherung heruntergeladen", "ai.run": "KI-Aufgabe",
  "instance.setup": "Moqli eingerichtet", "auth.login": "Angemeldet", "auth.backchannel_logout": "Vom Anmeldedienst abgemeldet", "auth.mfa_enabled": "2FA eingerichtet", "auth.mfa_disabled": "2FA abgeschaltet", "auth.mfa_reset": "2FA zurückgesetzt", "auth.recovery_regenerated": "Neue Wiederherstellungscodes", "member.added": "Person hinzugefügt", "member.updated": "Mitglied geändert",
  "member.removed": "Mitglied entfernt", "team.created": "Team angelegt", "team.updated": "Team geändert", "team.deleted": "Team gelöscht",
  "project.created": "Projekt angelegt", "project.updated": "Projekt geändert", "project.deleted": "Projekt gelöscht", "project.trashed": "Projekt in den Papierkorb", "project.purged": "Projekt endgültig gelöscht", "project.protected": "Projekt geschützt", "project.unprotected": "Projektschutz aufgehoben", "project.grants_updated": "Projektfreigabe geändert",
  "file.imported": "Datei importiert", "file.updated": "Datei geändert", "file.deleted": "Datei gelöscht", "file.trashed": "Datei in den Papierkorb", "file.purged": "Datei endgültig gelöscht", "file.protected": "Datei geschützt", "file.unprotected": "Dateischutz aufgehoben", "link.created": "Freigabelink erstellt",
  "link.revoked": "Freigabelink widerrufen", "comment.created": "Kommentar", "comment.deleted": "Kommentar gelöscht", "token.created": "Token erstellt",
  "token.revoked": "Token widerrufen", "font.uploaded": "Schrift hochgeladen", "font.deleted": "Schrift entfernt", "user.password_changed": "Passwort geändert", "org.updated": "Organisation geändert",
};

const ACTION_GROUPS: [string, string][] = [
  ["", "Alle Aktionen"], ["auth.", "Anmeldungen"], ["member.", "Mitglieder"], ["team.", "Teams"], ["project.", "Projekte"], ["file.", "Dateien"],
  ["link.", "Freigabelinks"], ["token.", "Tokens"], ["org.", "Organisation"], ["comment.", "Kommentare"], ["ai.", "KI"], ["backup.", "Sicherungen"], ["audit.", "Protokoll-Exporte"],
];

function Audit({ orgId }: { orgId: string }) {
  const [rows, setRows] = useState<AuditEntry[]>([]);
  const [more, setMore] = useState(false);
  const [people, setPeople] = useState<Member[]>([]);
  const [f, setF] = useState<AuditFilter>({});
  const [error, setError] = useState<string>();
  useEffect(() => { api.members(orgId).then(setPeople).catch(() => {}); }, [orgId]);
  useEffect(() => {
    const t = setTimeout(() => { api.audit(orgId, f).then((r) => { setRows(r); setMore(r.length === 200); }).catch((e: Error) => setError(e.message)); }, 250);
    return () => clearTimeout(t);
  }, [orgId, f]);
  const loadMore = () => void attempt(async () => { const r = await api.audit(orgId, { ...f, before: rows[rows.length - 1]!.id }); setRows([...rows, ...r]); setMore(r.length === 200); }, setError);
  const set = (k: keyof AuditFilter, v: string) => setF((x) => ({ ...x, [k]: v || undefined }));
  return (
    <>
      <div className="audit-filter">
        <Select value={f.action ?? ""} onChange={(e) => set("action", e.target.value)} aria-label="Aktion">{ACTION_GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Select value={f.actor ?? ""} onChange={(e) => set("actor", e.target.value)} aria-label="Person"><option value="">Alle Personen</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
        <Input type="date" value={f.from ?? ""} onChange={(e) => set("from", e.target.value)} aria-label="Von" />
        <Input type="date" value={f.to ?? ""} onChange={(e) => set("to", e.target.value)} aria-label="Bis" />
        <Input value={f.q ?? ""} onChange={(e) => set("q", e.target.value)} placeholder="Suchen (Ziel, Daten) …" aria-label="Suchen" />
        <span className="spacer" />
        <Button as="a" size="small" icon={<ArrowDownloadRegular />} href={api.auditExportUrl(orgId, "csv", f)} download>CSV</Button>
        <Button as="a" size="small" icon={<ArrowDownloadRegular />} href={api.auditExportUrl(orgId, "jsonl", f)} download>JSON Lines</Button>
      </div>
      <ErrorNote error={error} />
      <table className="table audit">
        <thead><tr><th>Zeit</th><th>Wer</th><th>Aktion</th><th>Details</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="nowrap"><small>{fmtDate(r.at)}</small></td>
              <td>{r.actor?.name ?? (r.via === "system" ? "System" : "–")} {r.via === "token" && <Badge appearance="tint" size="small">Token</Badge>}</td>
              <td>{ACTION_LABEL[r.action] ?? r.action}</td>
              <td><small className="muted" title={r.data ? JSON.stringify(r.data, null, 2) : undefined}>{r.targetId ? `${r.targetType ?? ""} ${r.targetId.slice(0, 12)} ` : ""}{r.data ? JSON.stringify(r.data).slice(0, 160) : ""}</small></td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={4} className="muted">Keine Einträge für diese Auswahl.</td></tr>}
        </tbody>
      </table>
      {more && <div className="buttons"><Button onClick={loadMore}>Ältere laden</Button></div>}
      <p className="hint">Export: bis 100 000 Einträge mit den gewählten Filtern; der Export selbst wird protokolliert. Aufbewahrungsfrist unter „Richtlinien“.</p>
    </>
  );
}


// ---------- Rückmeldungen ----------

function FeedbackAdmin() {
  const [status, setStatus] = useState("open");
  const [kind, setKind] = useState("");
  const [list, setList] = useState<FeedbackSummary[]>();
  const [open, setOpen] = useState<string>();
  const [error, setError] = useState<string>();
  const reload = useCallback(() => api.feedbackList({ status: status === "all" ? "" : status, kind }).then(setList).catch((e: Error) => setError(e.message)), [status, kind]);
  useEffect(() => { void reload(); }, [reload]);
  return (
    <>
      <div className="section-head">
        <p className="muted">Rückmeldungen aus „Feedback senden“. Ein KI-Agent holt sie per MCP ab (<code>list_feedback</code>, <code>get_feedback</code>, <code>update_feedback</code>) oder per <code>moqli feedback</code>.</p>
        <div className="fb-filter">
          <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Stand">
            <option value="open">Offen</option>
            {(Object.keys(STATUS_LABEL) as FeedbackStatus[]).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
            <option value="all">Alle</option>
          </Select>
          <Select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Art">
            <option value="">Alle Arten</option>
            {(Object.keys(KIND_LABEL) as FeedbackKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </Select>
        </div>
      </div>
      <ErrorNote error={error} />
      {list && !list.length && <p className="muted">Keine Rückmeldungen.</p>}
      {!!list?.length && (
        <table className="table">
          <thead><tr><th>Titel</th><th>Art</th><th>Stand</th><th>Von</th><th>Datei</th><th>Eingang</th></tr></thead>
          <tbody>
            {list.map((f) => (
              <tr key={f.id} className="fb-row" onClick={() => setOpen(f.id)}>
                <td><strong>{f.title}</strong>{f.hasScreenshot && <small className="muted"> · Bild</small>}</td>
                <td>{KIND_LABEL[f.kind]}</td>
                <td><Badge appearance="tint" color={STATUS_COLOR[f.status]}>{STATUS_LABEL[f.status]}</Badge></td>
                <td><small>{f.author?.name ?? "–"}</small></td>
                <td><small>{f.file?.name ?? "–"}</small></td>
                <td><small>{fmtDate(f.createdAt)}</small></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && <FeedbackDetail id={open} onClose={() => setOpen(undefined)} onChanged={() => void reload()} />}
    </>
  );
}

function FeedbackDetail({ id, onClose, onChanged }: { id: string; onClose(): void; onChanged(): void }) {
  const [item, setItem] = useState<FeedbackItem>();
  const [status, setStatus] = useState<FeedbackStatus>("new");
  const [resolution, setResolution] = useState("");
  const [error, setError] = useState<string>();
  useEffect(() => { void api.feedbackItem(id).then((i) => { setItem(i); setStatus(i.status); setResolution(i.resolution ?? ""); }, (e: Error) => setError(e.message)); }, [id]);
  const save = () => attempt(async () => {
    const i = await api.updateFeedback(id, { status, resolution: resolution.trim() || null });
    setItem(i); onChanged(); onClose();
  }, setError);
  const ctx = item?.context ?? {};
  const fileId = typeof ctx["fileId"] === "string" ? ctx["fileId"] : undefined;
  const page = (ctx["page"] as { id?: string } | undefined)?.id;
  const sel = (ctx["selection"] as { address: string }[] | undefined)?.[0]?.address;
  return (
    <Modal title={item ? `${KIND_LABEL[item.kind]}: ${item.title}` : "Rückmeldung"} onClose={onClose} wide>
      <ErrorNote error={error} />
      {item && (
        <div className="fb-detail">
          <p className="muted small">{item.author?.name ?? "Unbekannt"} · {fmtDate(item.createdAt)}{item.file && <> · Datei <a href={`/file/${item.file.id}${page ? `?page=${page}` : ""}${sel ? `${page ? "&" : "?"}node=${encodeURIComponent(sel)}` : ""}`}>{item.file.name}</a></>}{!item.file && fileId && <> · Datei {fileId}</>}</p>
          {item.description ? <p style={{ whiteSpace: "pre-wrap" }}>{item.description}</p> : <p className="muted">Ohne Beschreibung.</p>}
          {item.hasScreenshot && <a href={`/api/feedback/${id}/screenshot`} target="_blank" rel="noreferrer"><img src={`/api/feedback/${id}/screenshot`} alt="Bildschirmfoto" /></a>}
          <details><summary>Kontext</summary><pre>{JSON.stringify(item.context, null, 2)}</pre></details>
          {!!item.log?.length && <details><summary>Protokoll ({item.log.length})</summary><pre>{item.log.map((l) => `${l.at.slice(11, 19)} ${l.level.toUpperCase()} ${l.message}`).join("\n")}</pre></details>}
          <Field label="Stand">
            <Select value={status} onChange={(e) => setStatus(e.target.value as FeedbackStatus)}>
              {(Object.keys(STATUS_LABEL) as FeedbackStatus[]).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
            </Select>
          </Field>
          <Field label="Antwort / Lösung" hint="Sieht die meldende Person unter „Meine bisherigen Rückmeldungen“.">
            <Textarea value={resolution} onChange={(_, d) => setResolution(d.value)} rows={3} />
          </Field>
          {item.handledBy && <p className="muted small">Zuletzt bearbeitet von {item.handledBy.name} · {fmtDate(item.updatedAt)}</p>}
          <div className="dialog-actions">
            <Button appearance="subtle" onClick={async () => { if (await confirmAction({ title: "Rückmeldung löschen?", body: "Samt Bildschirmfoto; lässt sich nicht rückgängig machen.", confirm: "Löschen", danger: true })) void attempt(async () => { await api.deleteFeedback(id); onChanged(); onClose(); }, setError); }}>Löschen</Button>
            <span className="spacer" />
            <Button onClick={onClose}>Schließen</Button><Button appearance="primary" onClick={() => void save()}>Speichern</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
