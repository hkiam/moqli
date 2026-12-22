/**
 * Teilen wie in Figma: Personen, Teams oder E-Mail-Adressen suchen und einladen, sehen, wer Zugriff hat und woher
 * (Organisation, Projekt, Team, direkt), Zugriff auf eingeladene Personen beschränken und Anfragen bearbeiten.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Combobox, Option, Radio, RadioGroup, Select, Tooltip } from "@fluentui/react-components";
import { BuildingRegular, CheckmarkRegular, DeleteRegular, DismissRegular, LockClosedRegular, PeopleRegular, PersonAddRegular } from "@fluentui/react-icons";
import { api, type AccessExplanation, type FileAccess, type FileGrant, type FileGrantRole, type FileMeta, type Member, type Role, type Team } from "./api.ts";
import { useSession } from "./session.tsx";
import { attempt, Avatar, ErrorNote, fmtDate, notify } from "./ui.tsx";

export const ROLE_LABEL: Record<Role, string> = { viewer: "Ansehen", commenter: "Kommentieren", developer: "Entwickeln", editor: "Bearbeiten", admin: "Verwalten", owner: "Eigentümer" };
const ROLE_HINT: Record<Role, string> = {
  viewer: "Ansehen, Prototypen abspielen",
  commenter: "Ansehen und kommentieren",
  developer: "Dazu Dev Mode: Maße, Code, Assets",
  editor: "Dazu bearbeiten und freigeben",
  admin: "Projekt verwalten",
  owner: "Organisation verwalten",
};
export const FILE_ROLES: FileGrantRole[] = ["viewer", "commenter", "developer", "editor"];
const RANK: Record<Role, number> = { viewer: 1, commenter: 2, developer: 3, editor: 4, admin: 5, owner: 6 };
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Auswahl im Personenfeld */
export type PickedSubject = { kind: "user" | "team"; id: string; name: string } | { kind: "email"; email: string };
export interface PickCandidate { kind: "user" | "team"; id: string; name: string; detail?: string }

/** Kandidaten filtern: Name, E-Mail oder Teamname enthält die Eingabe (Groß-/Kleinschreibung egal) */
export function filterCandidates(list: PickCandidate[], query: string, max = 8): PickCandidate[] {
  const q = query.trim().toLowerCase();
  if (!q) return list.slice(0, max);
  return list.filter((c) => c.name.toLowerCase().includes(q) || (c.detail ?? "").toLowerCase().includes(q)).slice(0, max);
}

/** Durchsuchbares Feld für Personen und Teams; mit `allowEmail` auch neue Adressen */
export function PeoplePicker({ candidates, allowEmail, value, onChange, disabled }: {
  candidates: PickCandidate[]; allowEmail: boolean; value: PickedSubject | undefined; onChange(v: PickedSubject | undefined): void; disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const shown = filterCandidates(candidates, query);
  // Vorschläge sind auf 8 begrenzt – sagen, dass es mehr gibt und wie man sie findet
  const more = filterCandidates(candidates, query, Infinity).length - shown.length;
  const q = query.trim();
  const known = candidates.some((c) => c.detail?.toLowerCase() === q.toLowerCase());
  const offerEmail = allowEmail && EMAIL.test(q) && !known;
  const label = value ? (value.kind === "email" ? value.email : value.name) : undefined;
  return (
    <Combobox className="grow people-picker" freeform disabled={disabled} aria-label="Person, Team oder E-Mail"
      placeholder={allowEmail ? "Name, Team oder E-Mail-Adresse …" : "Name oder Team suchen …"}
      value={value ? label ?? "" : query}
      onChange={(e) => { setQuery(e.target.value); if (value) onChange(undefined); }}
      onBlur={() => { if (!value && offerEmail) onChange({ kind: "email", email: q }); }}
      onOptionSelect={(_, d) => {
        const key = d.optionValue ?? "";
        if (key.startsWith("email:")) { onChange({ kind: "email", email: key.slice(6) }); return; }
        const c = candidates.find((x) => `${x.kind}:${x.id}` === key);
        if (c) { onChange({ kind: c.kind, id: c.id, name: c.name }); setQuery(""); }
      }}>
      {offerEmail && <Option key="email" value={`email:${q}`} text={q}>{`„${q}“ per E-Mail einladen`}</Option>}
      {shown.map((c) => (
        <Option key={`${c.kind}:${c.id}`} value={`${c.kind}:${c.id}`} text={c.name}>
          <span className="pick-option">{c.kind === "team" ? <PeopleRegular /> : <Avatar name={c.name} size={20} />}<span>{c.name}{c.detail ? <small className="muted"> {c.detail}</small> : null}</span></span>
        </Option>
      ))}
      {more > 0 && <Option key="more" value="" disabled text="">{`… und ${more} weitere – zum Eingrenzen weitertippen`}</Option>}
      {!shown.length && !offerEmail && <Option key="none" value="" disabled text="">{allowEmail ? "Niemand gefunden – vollständige E-Mail-Adresse eingeben" : "Niemand gefunden"}</Option>}
    </Combobox>
  );
}

/** Rollenauswahl mit Erklärung; Rollen über `max` sind gesperrt und sagen warum */
export function RoleSelect({ value, roles, max, onChange, label, size }: { value: Role; roles: Role[]; max?: Role | null | undefined; onChange(r: Role): void; label: string; size?: "small" | "medium" }) {
  return (
    <Select value={value} aria-label={label} size={size ?? "medium"} onChange={(_, d) => onChange(d.value as Role)}>
      {roles.map((r) => {
        const locked = !!max && RANK[r] > RANK[max];
        return <option key={r} value={r} disabled={locked} title={locked ? `Höchstens deine eigene Rolle (${ROLE_LABEL[max!]})` : ROLE_HINT[r]}>{ROLE_LABEL[r]}{locked ? " – nicht erlaubt" : ""}</option>;
      })}
    </Select>
  );
}

const SOURCE: Record<FileAccess["inherited"][number]["source"], string> = { org: "über die Organisation", project: "über das Projekt", default: "Standard des Projekts" };
type Inherited = FileAccess["inherited"][number];

/** Jede Person bzw. jedes Team nur einmal: wirksames (höchstes geltendes) Recht, alle Herkünfte in der Zeile */
export function mergeInherited(list: Inherited[]): (Inherited & { sources: Inherited[] })[] {
  const by = new Map<string, Inherited[]>();
  for (const x of list) { const k = `${x.kind}:${x.id}`; by.set(k, [...(by.get(k) ?? []), x]); }
  return [...by.values()].map((xs) => {
    const best = [...xs].sort((a, b) => Number(b.active) - Number(a.active) || RANK[b.role] - RANK[a.role])[0]!;
    return { ...best, active: xs.some((x) => x.active), sources: xs };
  });
}

/** Teilen-Bereich einer Datei */
export function FileAccessSection({ file, onFileChange }: { file: FileMeta; onFileChange?: ((meta: FileMeta) => void) | undefined }) {
  const { org } = useSession();
  const [state, setState] = useState<FileAccess>();
  const [people, setPeople] = useState<Member[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [pick, setPick] = useState<PickedSubject>();
  const [role, setRole] = useState<FileGrantRole>("viewer");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const reload = useCallback(() => api.fileGrants(file.id).then(setState).catch((e: Error) => setError(e.message)), [file.id]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (!org || !state?.canEdit) return;
    api.members(org.id).then(setPeople).catch(() => {});
    api.teams(org.id).then(setTeams).catch(() => {});
  }, [org, state?.canEdit]);

  const candidates = useMemo<PickCandidate[]>(() => {
    if (!state) return [];
    const has = new Set(state.grants.map((g) => `${g.subjectType}:${g.subjectId}`));
    return [
      ...people.filter((p) => !p.disabled && !has.has(`user:${p.id}`) && (state.guests || p.role !== "guest"))
        .map((p) => ({ kind: "user" as const, id: p.id, name: p.name, detail: `${p.email}${p.role === "guest" ? " · Gast" : ""}` })),
      ...teams.filter((t) => !has.has(`team:${t.id}`)).map((t) => ({ kind: "team" as const, id: t.id, name: `Team ${t.name}`, detail: `${t.members.length} Personen` })),
    ];
  }, [people, teams, state]);

  if (!state) return <ErrorNote error={error} />;
  const save = (list: FileGrant[]) => attempt(async () => { await api.setFileGrants(file.id, list.map(({ subjectType, subjectId, role }) => ({ subjectType, subjectId, role }))); await reload(); }, setError);

  const invite = async () => {
    if (!pick) return;
    setBusy(true);
    const ok = await attempt(async () => {
      if (pick.kind === "email") {
        const r = await api.inviteToFile(file.id, pick.email, role);
        notify(r.invited ? `${pick.email} ist als Gast eingeladen` : `Für ${pick.email} freigegeben`, "success");
      } else {
        await api.setFileGrants(file.id, [...state.grants.map(({ subjectType, subjectId, role }) => ({ subjectType, subjectId, role })), { subjectType: pick.kind, subjectId: pick.id, role }]);
        notify(`Für ${pick.name} freigegeben`, "success");
      }
      await reload();
    }, setError);
    setBusy(false);
    if (ok) setPick(undefined);
  };

  /** Allgemeiner Zugriff: Projekt, Organisation (mit Rolle, Welle 13.4) oder nur eingeladene Personen */
  const setGeneral = (v: "project" | "org" | "restricted", orgRole?: FileGrantRole) => void attempt(async () => {
    const meta = await api.updateFile(file.id, v === "restricted" ? { restricted: true } : v === "org" ? { orgRole: orgRole ?? state.orgRole ?? "viewer" } : { restricted: false, orgRole: null });
    onFileChange?.(meta);
    await reload();
    notify(v === "restricted" ? "Nur noch eingeladene Personen haben Zugriff"
      : v === "org" ? `Alle in ${state.orgName || "der Organisation"} können ${ROLE_LABEL[meta.orgRole ?? "viewer"].toLowerCase()}`
      : "Alle mit Zugriff auf das Projekt haben Zugriff");
  }, setError);
  const general = state.restricted ? "restricted" : state.orgRole ? "org" : "project";

  const decide = (id: string, decision: "approve" | "decline", r?: FileGrantRole) => void attempt(async () => {
    await api.decideAccessRequest(file.id, id, decision, r);
    await reload();
    notify(decision === "approve" ? "Zugriff gewährt" : "Anfrage abgelehnt");
  }, setError);

  return (
    <>
      <ErrorNote error={error} />
      {state.canEdit && (
        <>
          <div className="row-form invite-row">
            <PeoplePicker candidates={candidates} allowEmail={state.canInvite} value={pick} onChange={setPick} disabled={busy} />
            <RoleSelect value={role} roles={FILE_ROLES} max={state.maxRole} label="Recht für die Einladung" onChange={(r) => setRole(r as FileGrantRole)} />
            <Button appearance="primary" icon={<PersonAddRegular />} disabled={!pick || busy} onClick={() => void invite()}>Einladen</Button>
          </div>
          <p className="hint">
            {state.canInvite ? "Personen außerhalb der Organisation werden als Gast eingeladen und sehen nur, was für sie freigegeben ist. " : "Neue Personen außerhalb der Organisation lädt die Administration ein. "}
            {state.maxRole && state.maxRole !== "editor" ? `Du kannst höchstens „${ROLE_LABEL[state.maxRole]}“ vergeben.` : ""}
          </p>
        </>
      )}

      {state.requests.length > 0 && (
        <section className="access-requests" aria-label="Zugriffsanfragen">
          <h3>Zugriffsanfragen ({state.requests.length})</h3>
          {state.requests.map((r) => <AccessRequestRow key={r.id} r={r} max={state.maxRole} onDecide={decide} />)}
        </section>
      )}

      <h3>Allgemeiner Zugriff</h3>
      <RadioGroup value={general} disabled={!state.canEdit} onChange={(_, d) => setGeneral(d.value as "project" | "org" | "restricted")} aria-label="Allgemeiner Zugriff">
        <Radio value="project" label={<span><strong>Alle mit Zugriff auf das Projekt</strong> „{state.projectName}“ <small className="muted">– plus die Personen unten</small></span>} />
        <div className="general-org">
          <Radio value="org" label={<span><BuildingRegular className="inline-icon" /> <strong>Alle in {state.orgName || "der Organisation"}</strong> <small className="muted">– alle Mitglieder, keine Gäste</small></span>} />
          {general === "org" && (state.canEdit
            ? <RoleSelect size="small" value={state.orgRole ?? "viewer"} roles={FILE_ROLES} max={state.maxRole} label="Recht für alle in der Organisation" onChange={(r) => setGeneral("org", r as FileGrantRole)} />
            : <span className="role">{ROLE_LABEL[state.orgRole ?? "viewer"]}</span>)}
        </div>
        <Radio value="restricted" label={<span><LockClosedRegular className="inline-icon" /> <strong>Nur eingeladene Personen</strong> <small className="muted">– dazu Admins des Projekts und der Organisation</small></span>} />
      </RadioGroup>

      <h3>Wer hat Zugriff</h3>
      <ul className="access-list" aria-label="Personen und Teams mit Zugriff">
        {state.grants.map((g) => (
          <li key={`${g.subjectType}:${g.subjectId}`}>
            {g.subjectType === "team" ? <PeopleRegular className="who-icon" /> : <Avatar name={g.name} size={24} />}
            <span className="who">
              <span>{g.subjectType === "team" ? `Team ${g.name}` : g.name}</span>
              <small className="muted">{[g.email, g.orgRole === "guest" ? `Gast${g.expiresAt ? ` bis ${fmtDate(g.expiresAt)}` : ""}` : null, "direkt eingeladen"].filter(Boolean).join(" · ")}</small>
            </span>
            {state.canEdit ? (
              <>
                <RoleSelect size="small" value={g.role} roles={FILE_ROLES} max={state.maxRole} label={`Recht von ${g.name}`} onChange={(r) => void save(state.grants.map((x) => (x === g ? { ...x, role: r as FileGrantRole } : x)))} />
                <Tooltip content="Zugriff entfernen" relationship="label">
                  <Button appearance="subtle" icon={<DeleteRegular />} onClick={() => void save(state.grants.filter((x) => x !== g))} />
                </Tooltip>
              </>
            ) : <span className="role">{ROLE_LABEL[g.role]}</span>}
          </li>
        ))}
        {mergeInherited(state.inherited).map((x) => (
          <li key={`${x.kind}:${x.id}`} className={x.active ? undefined : "inactive"}>
            {x.kind === "user" ? <Avatar name={x.name} size={24} /> : <PeopleRegular className="who-icon" />}
            <span className="who">
              <span>{x.kind === "team" ? `Team ${x.name}` : x.name}</span>
              <small className="muted">{[x.email, x.kind === "team" ? `${x.members ?? 0} Personen` : null, x.sources.map((y) => (x.sources.length > 1 ? `${SOURCE[y.source]} (${ROLE_LABEL[y.role]})` : SOURCE[y.source])).join(", "), x.active ? null : "gilt nicht – nur eingeladene Personen"].filter(Boolean).join(" · ")}</small>
            </span>
            <span className="role">{ROLE_LABEL[x.role]}</span>
          </li>
        ))}
        {state.links > 0 && (
          <li>
            <PeopleRegular className="who-icon" />
            <span className="who"><span>Alle mit einem Freigabelink</span><small className="muted">{state.links} {state.links === 1 ? "aktiver Link" : "aktive Links"} – unten verwalten</small></span>
            <span className="role">Ansehen</span>
          </li>
        )}
      </ul>
      <p className="hint">Rechte aus Organisation und Projekt änderst du in der Verwaltung bzw. in den Projekteinstellungen. Es gilt immer das höchste Recht.</p>
      <ExplainAccess people={state.canEdit ? people : []} load={(u) => api.explainFileAccess(file.id, u)} />
    </>
  );
}

const ORG_ROLE_TEXT = { owner: "Eigentümer", admin: "Administration", member: "Mitglied", guest: "Gast" } as const;

/**
 * „Warum hat X Zugriff?“: wirksame Rolle mit allen Quellen. Mit `people` (Projekt-Admins) für jede Person,
 * sonst nur für sich selbst.
 */
export function ExplainAccess({ people, load }: { people: Member[]; load(user?: string): Promise<AccessExplanation> }) {
  const [who, setWho] = useState<string>("");
  const [r, setR] = useState<AccessExplanation>();
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    setR(undefined); setError(undefined);
    load(who || undefined).then(setR).catch((e: Error) => setError(e.message));
  }, [open, who]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return <Button size="small" appearance="subtle" onClick={() => setOpen(true)}>{people.length ? "Warum hat jemand Zugriff?" : "Woher kommt mein Zugriff?"}</Button>;
  return (
    <section className="explain-access" aria-label="Zugriff erklären">
      <h3>Warum hat jemand Zugriff?</h3>
      {people.length > 0 && (
        <Select value={who} onChange={(_, d) => setWho(d.value)} aria-label="Person">
          <option value="">Ich selbst</option>
          {people.filter((p) => !p.disabled).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.email})</option>)}
        </Select>
      )}
      <ErrorNote error={error} />
      {r && (
        <>
          <p><strong>{r.user.name}</strong>{r.orgRole ? ` · ${ORG_ROLE_TEXT[r.orgRole]} der Organisation` : ""}: {r.role ? <>wirksam <strong>{ROLE_LABEL[r.role]}</strong></> : <strong>kein Zugriff</strong>}</p>
          {r.sources.length > 0 && (
            <ul className="explain-sources">
              {r.sources.map((x, i) => <li key={i} className={x.counted ? undefined : "inactive"}><span>{x.label}</span><span className="role">{ROLE_LABEL[x.role]}{x.counted ? "" : " (zählt nicht)"}</span></li>)}
            </ul>
          )}
          {r.notes.map((n) => <p key={n} className="hint">{n}</p>)}
        </>
      )}
    </section>
  );
}

function AccessRequestRow({ r, max, onDecide }: { r: FileAccess["requests"][number]; max: Role | null; onDecide(id: string, d: "approve" | "decline", role?: FileGrantRole): void }) {
  const [role, setRole] = useState<FileGrantRole>(max && RANK[r.role] > RANK[max] ? (max as FileGrantRole) : r.role);
  return (
    <div className="access-request">
      <Avatar name={r.name} size={24} />
      <span className="who">
        <span>{r.name} <small className="muted">{r.email} · {fmtDate(r.createdAt)}</small></span>
        {r.message && <small>„{r.message}“</small>}
      </span>
      <RoleSelect size="small" value={role} roles={FILE_ROLES} max={max} label={`Recht für ${r.name}`} onChange={(x) => setRole(x as FileGrantRole)} />
      <Button size="small" appearance="primary" icon={<CheckmarkRegular />} onClick={() => onDecide(r.id, "approve", role)}>Annehmen</Button>
      <Tooltip content="Ablehnen" relationship="label"><Button size="small" appearance="subtle" icon={<DismissRegular />} onClick={() => onDecide(r.id, "decline")} /></Tooltip>
    </div>
  );
}
