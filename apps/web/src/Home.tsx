/** Startseite: Seitenleiste mit Projekten, Dateien eines Projekts, zuletzt geänderte Dateien, Erwähnungen. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Badge, Button, Field, Input, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, ProgressBar, Select,
  Spinner, Switch, Table, TableBody, TableCell, TableRow, Textarea, Tooltip,
  MessageBar, MessageBarBody,
} from "@fluentui/react-components";
import {
  Add16Regular, DataBarVerticalRegular, DocumentAddRegular, ArrowExportRegular, ArrowUploadRegular, DeleteRegular, SendRegular,
  FolderRegular, HistoryRegular, MentionRegular, MoreHorizontalRegular, PeopleRegular, PersonAddRegular, ArrowUndoRegular, LibraryRegular, DraftsRegular, StarRegular,
  CheckmarkCircleRegular, CodeRegular, PersonFeedbackRegular, SettingsRegular, DarkThemeRegular, ShieldPersonRegular, SignOutRegular, TagRegular, BranchForkRegular,
} from "@fluentui/react-icons";
import { api, ApiError, can, ROLE_LABEL, type TrashInfo, type RepoConfig, type Derivation, type LibraryGraph, type LibraryPublishMode, type PublishRequest, type FileMeta, type Grant, type Member, type Mention, type MyReview, type Project, type Role, type Team, type Integration, type TrackerConfig, type Webhook, type WebhookFormat, type UploadProgress } from "./api.ts";
import { groupImportReport, hasImportReport, importNotice } from "./importreport.ts";
import { UploadStatus } from "./UploadStatus.tsx";
import { navigate, useLocation } from "./router.ts";
import { useSession } from "./session.tsx";
import { FeedbackDialog } from "./FeedbackDialog.tsx";
import { VersionInfo } from "./VersionInfo.tsx";
import { setThemePref, THEME_LABEL, useThemePref, type ThemePref } from "./theme.ts";
import { DevOverview } from "./DevOverview.tsx";
import { DesignRulesSection } from "./DesignRulesSection.tsx";
import { LibraryGraphView } from "./LibraryGraph.tsx";
import { projectGraph } from "./projectgraph.ts";
import { ReleasesDialog } from "./ReleasesDialog.tsx";
import { ProjectCoverageDialog } from "./Coverage.tsx";
import { NewFileDialog } from "./TemplatesDialog.tsx";
import { SearchBox } from "./SearchBox.tsx";
import { NotificationBell } from "./NotificationBell.tsx";
import { dropTarget, FileGrid, FILES_CHANGED, PROJECTS_CHANGED } from "./FileBrowser.tsx";
import { ExplainAccess, PeoplePicker, RoleSelect, type PickCandidate, type PickedSubject } from "./AccessPanel.tsx";
import { sendWebhookTest, WebhookDeliveries } from "./WebhookDeliveries.tsx";
import { SharedWithMe } from "./SharedWithMe.tsx";
import { askText, attempt, Avatar, clickable, confirmAction, ErrorNote, Modal, Note, notify, relTime } from "./ui.tsx";

// ---------- Rahmen mit Seitenleiste (auch für Konto und Verwaltung) ----------


/** Dateien, die sich importieren lassen */
const IMPORTABLE = /\.(fig|sketch|penpot|moqli)$/i;
const IMPORT_ACCEPT = ".fig,.sketch,.penpot,.moqli";
export function Shell({ title, actions, children }: { title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const { me, org, reload } = useSession();
  const path = useLocation().pathname;
  const [projects, setProjects] = useState<Project[]>([]);
  const [creating, setCreating] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const loadProjects = useCallback(() => { if (org) api.projects(org.id).then(setProjects).catch(() => {}); }, [org]);
  useEffect(loadProjects, [loadProjects, path]);
  // Dateien angelegt, verschoben, gelöscht: Dateizahlen nachziehen
  useEffect(() => {
    for (const e of [FILES_CHANGED, PROJECTS_CHANGED]) window.addEventListener(e, loadProjects);
    return () => { for (const e of [FILES_CHANGED, PROJECTS_CHANGED]) window.removeEventListener(e, loadProjects); };
  }, [loadProjects]);
  const isAdmin = org?.role === "owner" || org?.role === "admin";
  // eigene Entwürfe stehen oben unter „Entwürfe“, nicht in der Projektliste
  const draft = projects.find((p) => p.draft);
  const shared = projects.filter((p) => !p.draft);
  const theme = useThemePref();
  const NEXT_THEME: Record<ThemePref, ThemePref> = { system: "light", light: "dark", dark: "system" };

  const link = (to: string, icon: ReactNode, label: ReactNode, extra?: ReactNode, drop?: object) => (
    <a key={to} href={to} {...drop} className={path === to || (to !== "/" && path.startsWith(`${to}/`)) ? "active" : ""} aria-current={path === to ? "page" : undefined}
      onClick={(e) => { e.preventDefault(); navigate(to); }}>
      <span className="nav-icon">{icon}</span><span className="truncate">{label}</span>{extra}
    </a>
  );

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="org"><img className="logo-img" src="/icon-64.png" alt="" /><strong title={org?.name}>{org?.name ?? "Moqli"}</strong></div>
        <nav aria-label="Übersicht">
          {link("/", <HistoryRegular />, "Zuletzt bearbeitet")}
          {link("/favorites", <StarRegular />, "Favoriten")}
          {link("/shared", <PeopleRegular />, "Mit mir geteilt")}
          {org && org.role !== "guest" && (
            <a href={draft ? `/project/${draft.id}` : "#entwuerfe"} {...(draft ? dropTarget({ ...draft, name: "Entwürfe" }, loadProjects) : {})} className={draft && path.startsWith(`/project/${draft.id}`) ? "active" : ""}
              onClick={(e) => { e.preventDefault(); if (draft) navigate(`/project/${draft.id}`); else void api.drafts(org.id).then((r) => { loadProjects(); navigate(`/project/${r.id}`); }, (err: Error) => notify(err.message, "error")); }}>
              <span className="nav-icon"><DraftsRegular /></span><span className="truncate">Entwürfe</span>{draft && <small>{draft.fileCount}</small>}
            </a>
          )}
          {link("/mentions", <MentionRegular />, "Erwähnungen")}
          {link("/dev", <CodeRegular />, "Für Entwicklung")}
          {link("/libraries", <LibraryRegular />, "Bibliotheken")}
          {link("/trash", <DeleteRegular />, "Papierkorb")}
        </nav>
        <div className="nav-head">
          <span>Projekte</span>
          {org?.role !== "guest" && (
            <Tooltip content="Neues Projekt" relationship="label">
              <Button appearance="subtle" size="small" icon={<Add16Regular />} onClick={() => setCreating(true)} />
            </Tooltip>
          )}
        </div>
        <nav className="projects" aria-label="Projekte">
          {shared.map((p) => link(`/project/${p.id}`, <FolderRegular />, p.name, <small>{p.fileCount}</small>, dropTarget(p, loadProjects)))}
          {shared.length === 0 && <p className="muted small pad-x">Noch keine Projekte</p>}
        </nav>
        <div className="spacer" />
        <nav aria-label="Konto">
          <a href="#feedback" onClick={(e) => { e.preventDefault(); setFeedback(true); }}>
            <span className="nav-icon"><PersonFeedbackRegular /></span><span className="truncate">Feedback senden</span>
          </a>
          <a href="#darstellung" title="Darstellung wechseln: Wie System → Hell → Dunkel" onClick={(e) => { e.preventDefault(); const n = NEXT_THEME[theme]; setThemePref(n); notify(`Darstellung: ${THEME_LABEL[n]}`); }}>
            <span className="nav-icon"><DarkThemeRegular /></span><span className="truncate">Darstellung: {THEME_LABEL[theme]}</span>
          </a>
          {isAdmin && link("/admin", <ShieldPersonRegular />, "Verwaltung")}
          {link("/settings", <Avatar name={me.user!.name} id={me.user!.id} size={20} />, me.user!.name)}
          <a href="/logout" onClick={async (e) => { e.preventDefault(); const r = await api.logout(); if (r.redirect) { location.assign(r.redirect); return; } await reload(); navigate("/login"); }}>
            <span className="nav-icon"><SignOutRegular /></span><span className="truncate">Abmelden</span>
          </a>
        </nav>
        {isAdmin && <VersionInfo />}
      </aside>
      <main className="content">
        <header className="content-head">
          <h1 className="title">{title}</h1>
          <div className="spacer" />
          <SearchBox />
          <NotificationBell />
          {actions}
        </header>
        <div className="content-body">{children}</div>
      </main>
      {feedback && <FeedbackDialog onClose={() => setFeedback(false)} />}
      {creating && org && <ProjectDialog orgId={org.id} onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); loadProjects(); navigate(`/project/${id}`); }} />}
    </div>
  );
}

// ---------- Startseite ----------

export function Home({ projectId, view }: { projectId: string | undefined; view: "recent" | "project" | "mentions" | "dev" | "trash" | "libraries" | "favorites" | "shared" }) {
  if (view === "mentions") return <Mentions />;
  if (view === "shared") return <SharedWithMe />;
  if (view === "favorites") return <Favorites />;
  if (view === "trash") return <TrashView />;
  if (view === "libraries") return <LibrariesView />;
  if (view === "dev") return <DevOverview />;
  if (view === "project" && projectId) return <ProjectView key={projectId} projectId={projectId} />;
  return <Recent />;
}

function Recent() {
  const { org } = useSession();
  const [files, setFiles] = useState<FileMeta[]>();
  const [error, setError] = useState<string>();
  const reload = useCallback(() => api.listFiles().then(setFiles).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void reload(); }, [reload]);
  const [projects, setProjects] = useState<Project[]>();
  useEffect(() => { if (org) api.projects(org.id).then(setProjects).catch(() => {}); }, [org]);
  const writable = (projects ?? []).filter((p) => can(p.role, "editor"));
  const [newFile, setNewFile] = useState(false);
  // Suche › Person: Dateien, die diese Person angelegt hat
  const params = useLocation().searchParams;
  const person = params.get("person");
  const shown = person ? (files ?? []).filter((f) => f.createdBy?.id === person) : files;
  const newButton = writable.length > 0 && <Button appearance="primary" icon={<DocumentAddRegular />} onClick={() => setNewFile(true)}>Neue Datei</Button>;
  return (
    <Shell title={person ? `Dateien von ${params.get("name") ?? "…"}` : "Zuletzt bearbeitet"} actions={newButton || undefined}>
      <ErrorNote error={error} />
      {person && (
        <div className="person-filter">
          <Badge appearance="tint" size="large">{shown?.length ?? 0} Datei(en), die {params.get("name") ?? "diese Person"} angelegt hat</Badge>
          <Button size="small" appearance="subtle" onClick={() => navigate("/")}>Filter aufheben</Button>
        </div>
      )}
      {files && files.length === 0 && !person && (
        <div className="empty-state">
          <FolderRegular className="empty-icon" />
          <strong>Noch keine Dateien</strong>
          <span>Lege eine neue Datei an oder importiere eine aus Figma (.fig), Sketch (.sketch), Penpot (.penpot) oder Moqli (.moqli) in ein Projekt.</span>
          {projects?.[0] && <Button appearance="primary" icon={<ArrowUploadRegular />} onClick={() => navigate(`/project/${projects[0]!.id}`)}>Zu „{projects[0].name}“</Button>}
        </div>
      )}
      <FileGrid files={shown ?? []} showProject onChanged={reload} />
      {newFile && <NewFileDialog projects={writable} onClose={() => setNewFile(false)} />}
    </Shell>
  );
}

/** Favoriten (Stern) der angemeldeten Person, Welle 11.2 */
function Favorites() {
  const [files, setFiles] = useState<FileMeta[]>();
  const [error, setError] = useState<string>();
  const reload = useCallback(() => api.favoriteFiles().then(setFiles).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void reload(); }, [reload]);
  return (
    <Shell title="Favoriten">
      <ErrorNote error={error} />
      {files?.length === 0 && (
        <div className="empty-state"><StarRegular className="empty-icon" /><strong>Noch keine Favoriten</strong><span>Mit dem Stern an einer Datei (oder im Kontextmenü „Zu Favoriten hinzufügen“) landet sie hier.</span></div>
      )}
      <FileGrid files={files ?? []} showProject onChanged={reload} />
    </Shell>
  );
}

function Mentions() {
  const [items, setItems] = useState<Mention[]>();
  const [reviews, setReviews] = useState<MyReview[]>([]);
  useEffect(() => { api.mentions().then(setItems).catch(() => setItems([])); api.myReviews().then(setReviews).catch(() => setReviews([])); }, []);
  return (
    <Shell title="Erwähnungen">
      {reviews.length > 0 && (
        <section className="my-reviews">
          <h2 className="subtitle">Freigaben, die auf dich warten</h2>
          <ul className="mentions">
            {reviews.map((r) => (
              <li key={r.id} {...clickable(() => navigate(`/file/${r.fileId}${r.nodeId ? `?node=${encodeURIComponent(r.nodeId)}` : ""}`))}>
                <CheckmarkCircleRegular className="review-icon" />
                <div>
                  <div><strong>{r.title}</strong> in <strong>{r.fileName}</strong> <small className="muted">· {r.requestedBy ?? "unbekannt"} {relTime(r.createdAt)}</small>
                    {r.dueAt && <Badge appearance="tint" color={new Date(r.dueAt) < new Date() ? "danger" : "informative"} size="small" className="ml">bis {new Date(r.dueAt).toLocaleDateString("de-DE")}</Badge>}</div>
                  <p className="muted">Im Viewer im Modus „Entwickeln“ unter „Freigaben“ entscheiden.</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {items?.length === 0 && (
        <div className="empty-state"><MentionRegular className="empty-icon" /><strong>Keine Erwähnungen</strong><span>Wenn dich jemand in einem Kommentar mit @ erwähnt, erscheint das hier.</span></div>
      )}
      <ul className="mentions">
        {items?.map((m) => (
          <li key={m.id} {...clickable(() => navigate(`/file/${m.fileId}?comment=${m.threadId}`))} className={m.resolved ? "resolved" : ""}>
            <Avatar name={m.author ?? "?"} size={32} />
            <div>
              <div><strong>{m.author ?? "Unbekannt"}</strong> in <strong>{m.fileName}</strong> <small className="muted">· {relTime(m.createdAt)}</small>{m.resolved && <Badge appearance="tint" color="success" size="small" className="ml">erledigt</Badge>}</div>
              <p>{m.body}</p>
            </div>
          </li>
        ))}
      </ul>
    </Shell>
  );
}

/** true, solange das Fenster schmaler als `px` ist */
function useNarrow(px: number): boolean {
  const query = `(max-width: ${px}px)`;
  const [narrow, setNarrow] = useState(() => typeof matchMedia === "function" && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia(query);
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on); on();
    return () => m.removeEventListener("change", on);
  }, [query]);
  return narrow;
}

function ProjectView({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<Project>();
  const [files, setFiles] = useState<FileMeta[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  // laufender Import: Dateien, Gesamtgröße und Fortschritt
  const [importing, setImporting] = useState<{ label: string; bytes: number; progress?: UploadProgress }>();
  const [drag, setDrag] = useState(false);
  const [dialog, setDialog] = useState<"access" | "settings" | "releases" | "coverage">();
  const [newFile, setNewFile] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const [derived, setDerived] = useState<Derivation[]>([]);
  const { org } = useSession();
  const reload = useCallback(async () => {
    try {
      const [p, f, d] = await Promise.all([api.project(projectId), api.listFiles(projectId), api.projectDerived(projectId).catch(() => [])]);
      setProject(p); setFiles(f); setDerived(d);
    } catch (e) { setError((e as Error).message); }
  }, [projectId]);
  const derive = async () => {
    if (!project) return;
    const name = await askText({ title: `„${project.name}“ ableiten`, label: "Name des abgeleiteten Projekts. Rechte und Regeln werden übernommen, jede Datei wird als Ableitung angelegt und kann Änderungen der Basis später übernehmen.", value: `${project.name} – Ableitung`, confirm: "Ableiten" });
    if (!name?.trim()) return;
    setBusy("Leite ab …");
    await attempt(async () => {
      const r = await api.deriveProject(project.id, { name: name.trim(), ...(can(project.role, "admin") ? { inheritRepo: true } : {}) });
      notify(`„${name.trim()}“ mit ${r.files.length} Datei(en) angelegt`, "success");
      navigate(`/project/${r.id}`);
    }, setError);
    setBusy(undefined);
  };
  const behind = derived.filter((d) => d.baseChanged);
  useEffect(() => { void reload(); }, [reload]);

  const canWrite = can(project?.role, "editor");
  const canManage = can(project?.role, "admin");
  // schmale Fenster: Freigabe, Einstellungen und Import wandern ins Menü „Mehr“, damit der Projektname lesbar bleibt
  const narrow = useNarrow(1100);

  const upload = async (list: File[]) => {
    if (!canWrite) return;
    const figs = list.filter((f) => IMPORTABLE.test(f.name));
    if (!figs.length) { setError("Bitte .fig-, .sketch-, .penpot- oder .moqli-Dateien wählen (in Figma: Hauptmenü → Datei → „Lokale Kopie speichern …“)."); return; }
    const label = figs.length === 1 ? `„${figs[0]!.name}“` : `${figs.length} Dateien`;
    setImporting({ label, bytes: figs.reduce((a, f) => a + f.size, 0) });
    setBusy(`Importiere ${label} …`);
    await attempt(async () => {
      const created = await api.upload(projectId, figs, (progress) => setImporting((cur) => cur && { ...cur, progress }));
      await reload();
      // die Datei zeigt nach dem Öffnen einen ruhigen Hinweis, wenn der Importbericht etwas meldet
      if (created.length === 1) navigate(`/file/${created[0]!.id}?imported=1`);
      else {
        const reports = await Promise.all(created.map((f) => api.importReport(f.id).catch(() => undefined)));
        const withNotes = reports.filter((r) => hasImportReport(r) && importNotice(groupImportReport(r))).length;
        notify(`${created.length} Dateien importiert${withNotes ? ` – ${withNotes} davon mit Hinweisen (in der Datei: Hauptmenü › Datei › Importbericht)` : ""}`, withNotes ? "info" : "success");
      }
    }, setError);
    setImporting(undefined);
    setBusy(undefined);
  };

  return (
    <Shell
      title={<><span className="truncate" title={project?.name}>{project?.name ?? "…"}</span>{project && <Badge appearance="outline" color="informative" className="ml no-shrink">{ROLE_LABEL[project.role]}</Badge>}</>}
      actions={<>
        {project && (
          <Menu positioning="below-end">
            <MenuTrigger disableButtonEnhancement>
              <Button icon={<MoreHorizontalRegular />}>Mehr</Button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem icon={<TagRegular />} onClick={() => setDialog("releases")}>Releases</MenuItem>
                <MenuItem icon={<DataBarVerticalRegular />} disabled={!files?.length} onClick={() => setDialog("coverage")}>Designset-Abdeckung</MenuItem>
                <MenuItem icon={<DeleteRegular />} onClick={() => navigate(`/trash?project=${projectId}`)}>Papierkorb des Projekts</MenuItem>
                {org?.role !== "guest" && <MenuItem icon={<BranchForkRegular />} disabled={!!busy} onClick={() => void derive()}>Ableiten …</MenuItem>}
                {narrow && (canManage || canWrite) && <MenuDivider />}
                {narrow && canManage && <MenuItem icon={<PeopleRegular />} onClick={() => setDialog("access")}>Freigabe</MenuItem>}
                {narrow && canManage && <MenuItem icon={<SettingsRegular />} onClick={() => setDialog("settings")}>Einstellungen</MenuItem>}
                {narrow && canWrite && <MenuItem icon={<ArrowUploadRegular />} disabled={!!busy} onClick={() => input.current?.click()}>Importieren</MenuItem>}
              </MenuList>
            </MenuPopover>
          </Menu>
        )}
        {!narrow && canManage && <Button icon={<PeopleRegular />} onClick={() => setDialog("access")}>Freigabe</Button>}
        {!narrow && canManage && <Button icon={<SettingsRegular />} onClick={() => setDialog("settings")}>Einstellungen</Button>}
        {!narrow && canWrite && <Button icon={<ArrowUploadRegular />} onClick={() => input.current?.click()} disabled={!!busy}>Importieren</Button>}
        {canWrite && <Button appearance="primary" icon={<DocumentAddRegular />} onClick={() => setNewFile(true)} disabled={!!busy}>Neue Datei</Button>}
        <input ref={input} type="file" accept={IMPORT_ACCEPT} multiple hidden onChange={(e) => { void upload([...(e.target.files ?? [])]); e.target.value = ""; }} />
      </>}>
      <div className={`drop-area${drag ? " dragging" : ""}`}
        onDragOver={(e) => { if (canWrite) { e.preventDefault(); setDrag(true); } }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); void upload([...e.dataTransfer.files]); }}>
        {project?.description && <p className="muted lead">{project.description}</p>}
        {project?.parentId && <p className="muted small">Abgeleitet von {project.parentName ? <a href={`/project/${project.parentId}`} onClick={(e) => { e.preventDefault(); navigate(`/project/${project.parentId}`); }}>„{project.parentName}“</a> : "einem anderen Projekt"}.</p>}
        {behind.length > 0 && <Note>Bei {behind.length} abgeleiteten Datei(en) hat die Basis neue Änderungen: {behind.slice(0, 4).map((d) => `„${d.name}“`).join(", ")}{behind.length > 4 ? " …" : ""}. Abgleichen in der Datei über „Ableitung“.</Note>}
        {importing
          ? <UploadStatus label={importing.label} bytes={importing.bytes} progress={importing.progress} {...(importing.label.startsWith("„") ? { after: "Die Datei öffnet sich danach von selbst." } : {})} />
          : busy && <div className="busy"><span>{busy}</span><ProgressBar /></div>}
        <ErrorNote error={error} />
        {files && files.length === 0 && !busy && (canWrite
          ? <button type="button" className="dropzone" onClick={() => input.current?.click()}>
              <ArrowUploadRegular className="empty-icon" />
              <strong>.fig-, .sketch-, .penpot- oder .moqli-Datei hierher ziehen</strong>
              <span>oder klicken zum Auswählen. In Figma: Hauptmenü → Datei → „Lokale Kopie speichern …“</span>
            </button>
          : <div className="empty-state"><FolderRegular className="empty-icon" /><strong>Noch keine Dateien</strong><span>Dieses Projekt enthält noch keine Dateien.</span></div>)}
        <FileGrid files={files ?? []} canWrite={canWrite} onChanged={reload} />
      </div>
      {newFile && project && <NewFileDialog projects={[project]} onClose={() => setNewFile(false)} />}
      {dialog === "coverage" && project && <ProjectCoverageDialog project={project} onClose={() => setDialog(undefined)} />}
      {dialog === "releases" && project && <ReleasesDialog project={project} onClose={() => { setDialog(undefined); void reload(); }} />}
      {dialog === "access" && project && <ProjectAccessDialog project={project} onClose={() => { setDialog(undefined); void reload(); }} />}
      {dialog === "settings" && project && <ProjectDialog orgId="" project={project} onClose={() => setDialog(undefined)} onSaved={() => { setDialog(undefined); void reload(); }} />}
    </Shell>
  );
}

// ---------- Papierkorb ----------

function LibrariesView() {
  const { org } = useSession();
  const [g, setG] = useState<LibraryGraph>();
  const [error, setError] = useState<string>();
  const [requests, setRequests] = useState<(PublishRequest & { fileName: string; project: string })[]>([]);
  const [project, setProject] = useState("");
  const projects = g ? [...new Map(g.nodes.map((n) => [n.projectId, n.project])).entries()].sort((a, b) => a[1].localeCompare(b[1])) : [];
  const shown = g && project ? projectGraph(g, project) : g;
  useEffect(() => {
    if (!org) return;
    api.libraryGraph(org.id).then(setG).catch((e: Error) => setError(e.message));
    api.openLibraryRequests(org.id).then(setRequests).catch(() => {});
  }, [org]);
  return (
    <Shell title="Bibliotheken">
      <ErrorNote error={error} />
      {requests.length > 0 && (
        <section className="trash-list">
          <h3>Warten auf Freigabe ({requests.length})</h3>
          <ul>
            {requests.map((r) => (
              <li key={r.id}>
                <span className="grow"><strong>{r.project} / {r.fileName}</strong><small className="muted">{r.summary || "ohne Änderungen"} · von {r.requestedBy?.name ?? "unbekannt"} {relTime(r.requestedAt)}{r.breaking ? " · nicht kompatibel" : ""}</small></span>
                <Button size="small" onClick={() => navigate(`/file/${r.fileId}`)}>Prüfen</Button>
              </li>
            ))}
          </ul>
          <p className="hint">Im Editor unter „Bibliotheken › Diese Datei veröffentlichen“ freigeben oder ablehnen.</p>
        </section>
      )}
      {g && projects.length > 1 && (
        <Field label="Projekt" orientation="horizontal" className="lib-graph-project">
          <Select value={project} onChange={(_, d) => setProject(d.value)}>
            <option value="">Alle Projekte</option>
            {projects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </Field>
      )}
      {shown ? <LibraryGraphView graph={shown} {...(project ? { highlight: project, scope: "project" as const } : {})} /> : !error && <Spinner size="small" />}
    </Shell>
  );
}

function TrashView() {
  const { org } = useSession();
  const [t, setT] = useState<TrashInfo>();
  // ?project=<ID>: Papierkorb eines Projekts (Welle 11.2)
  const projectFilter = useLocation().searchParams.get("project");
  const [projectName, setProjectName] = useState<string>();
  useEffect(() => { if (projectFilter) api.project(projectFilter).then((p) => setProjectName(p.name)).catch(() => {}); else setProjectName(undefined); }, [projectFilter]);
  const [error, setError] = useState<string>();
  const load = useCallback(() => {
    if (projectFilter) api.projectTrash(projectFilter).then(setT).catch((e: Error) => setError(e.message));
    else if (org) api.trash(org.id).then(setT).catch((e: Error) => setError(e.message));
  }, [org, projectFilter]);
  useEffect(load, [load]);
  const date = (iso: string) => new Date(iso).toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" });
  const restoreFile = async (id: string, name: string) => { if (await attempt(() => api.restoreFile(id), setError)) { notify(`„${name}“ wiederhergestellt`); load(); } };
  const restoreProject = async (id: string, name: string) => { if (await attempt(() => api.restoreProject(id), setError)) { notify(`Projekt „${name}“ wiederhergestellt`); load(); } };
  const purgeFile = async (id: string, name: string) => {
    if (!(await confirmAction({ title: `„${name}“ endgültig löschen?`, body: "Datei, Versionen, Kommentare und Freigabelinks werden sofort gelöscht. Das lässt sich nicht rückgängig machen.", confirm: "Endgültig löschen", danger: true }))) return;
    if (await attempt(() => api.purgeFile(id), setError)) { notify(`„${name}“ endgültig gelöscht`); load(); }
  };
  const purgeProject = async (id: string, name: string, files: number) => {
    if (!(await confirmAction({ title: `Projekt „${name}“ endgültig löschen?`, body: `Das Projekt${files ? ` und ${files} Datei(en)` : ""} werden sofort gelöscht. Das lässt sich nicht rückgängig machen.`, confirm: "Endgültig löschen", danger: true }))) return;
    if (await attempt(() => api.purgeProject(id), setError)) { notify(`Projekt „${name}“ endgültig gelöscht`); load(); }
  };
  const by = (d: { deletedBy: { name: string } | null; deletedAt: string }) => `gelöscht ${relTime(d.deletedAt)}${d.deletedBy ? ` von ${d.deletedBy.name}` : ""}`;
  return (
    <Shell title={projectFilter ? `Papierkorb – ${projectName ?? "Projekt"}` : "Papierkorb"}>
      <ErrorNote error={error} />
      {projectFilter && (
        <div className="person-filter">
          <Badge appearance="tint" size="large">Nur Dateien aus „{projectName ?? "…"}“</Badge>
          <Button size="small" appearance="subtle" onClick={() => navigate("/trash")}>Ganzer Papierkorb</Button>
          <Button size="small" appearance="subtle" onClick={() => navigate(`/project/${projectFilter}`)}>Zum Projekt</Button>
        </div>
      )}
      {t && <p className="muted">Gelöschte Projekte und Dateien bleiben {t.days} Tage hier und werden danach endgültig gelöscht. Du siehst, was du selbst gelöscht oder angelegt hast, und alles aus Projekten, die du verwaltest.</p>}
      {t && !t.files.length && !t.projects.length && (
        <div className="empty-state"><DeleteRegular className="empty-icon" /><strong>Der Papierkorb ist leer</strong><span>Gelöschte Dateien und Projekte lassen sich hier wiederherstellen.</span></div>
      )}
      {!!t?.projects.length && (
        <section className="trash-list">
          <h2 className="subtitle">Projekte</h2>
          <ul>
            {t.projects.map((p) => (
              <li key={p.id}>
                <FolderRegular className="trash-icon" />
                <div className="grow"><strong>{p.name}</strong><small className="muted">{p.files} Datei(en) · {by(p)} · endgültig am {date(p.purgeAt)}</small></div>
                <Button icon={<ArrowUndoRegular />} onClick={() => void restoreProject(p.id, p.name)}>Wiederherstellen</Button>
                <Button appearance="subtle" className="text-danger" onClick={() => void purgeProject(p.id, p.name, p.files)}>Endgültig löschen</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!!t?.files.length && (
        <section className="trash-list">
          <h2 className="subtitle">Dateien</h2>
          <ul>
            {t.files.map((f) => (
              <li key={f.id}>
                <img className="trash-thumb" src={api.thumbnailUrl(f.id)} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
                <div className="grow"><strong>{f.name}</strong><small className="muted">in {f.projectName} · {by(f)} · endgültig am {date(f.purgeAt)}</small></div>
                <Button icon={<ArrowUndoRegular />} onClick={() => void restoreFile(f.id, f.name)}>Wiederherstellen</Button>
                {f.canPurge && <Button appearance="subtle" className="text-danger" onClick={() => void purgeFile(f.id, f.name)}>Endgültig löschen</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </Shell>
  );
}

// ---------- Projekte ----------

const DEFAULT_ROLES: (Role | "")[] = ["", "viewer", "commenter", "developer", "editor"];
const GRANT_ROLES: Role[] = ["viewer", "commenter", "developer", "editor", "admin"];

function ProjectDialog({ orgId, project, onClose, onSaved }: { orgId: string; project?: Project; onClose(): void; onSaved(id: string): void }) {
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [defaultRole, setDefaultRole] = useState<Role | "">(project ? project.defaultRole ?? "" : "viewer");
  const [libraryPublish, setLibraryPublish] = useState<LibraryPublishMode>(project?.libraryPublish ?? "editors");
  const [protectMain, setProtectMain] = useState(!!project?.protectMain);
  const [error, setError] = useState<string>();

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    let id = project?.id ?? "";
    const ok = await attempt(async () => {
      if (project) await api.updateProject(project.id, { name, description, defaultRole: defaultRole || null, ...(can(project.role, "admin") ? { libraryPublish, protectMain } : {}) });
      else id = (await api.createProject(orgId, { name, description, defaultRole: defaultRole || null })).id;
    }, setError);
    if (ok) { notify(project ? "Gespeichert" : `Projekt „${name}“ angelegt`); onSaved(id); }
  };

  const [prot, setProt] = useState(!!project?.protected);
  const remove = async () => {
    if (!project) return;
    const typed = await askText({
      title: `Projekt „${project.name}“ löschen?`,
      label: `Das Projekt${project.fileCount ? ` und seine ${project.fileCount} Datei(en)` : ""} kommen in den Papierkorb. Zur Bestätigung den Namen des Projekts eingeben:`,
      value: "", confirm: "In den Papierkorb",
    });
    if (typed === undefined) return;
    if (typed.trim() !== project.name) { setError("Der eingegebene Name passt nicht zum Projekt."); return; }
    try {
      await api.deleteProject(project.id, typed.trim());
    } catch (e) {
      if (!(e instanceof ApiError && e.code === "library-in-use")) { setError((e as Error).message); return; }
      if (!(await confirmAction({ title: "Verwendete Bibliotheken", body: `${e.message} Trotzdem löschen?`, confirm: "Trotzdem löschen", danger: true }))) return;
      if (!(await attempt(() => api.deleteProject(project.id, typed.trim(), true), setError))) return;
    }
    notify(`„${project.name}“ liegt im Papierkorb`);
    navigate("/");
  };
  const toggleProtect = async (on: boolean) => {
    if (!project) return;
    if (await attempt(() => api.updateProject(project.id, { protected: on }), setError)) { setProt(on); notify(on ? "Projekt ist geschützt" : "Schutz aufgehoben"); }
  };

  return (
    <Modal title={project ? "Projekt-Einstellungen" : "Neues Projekt"} onClose={onClose} wide={!!project}>
      <form className="form" onSubmit={save}>
        <ErrorNote error={error} />
        <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
        <Field label="Beschreibung"><Textarea value={description} onChange={(_, d) => setDescription(d.value)} rows={3} resize="vertical" /></Field>
        <DefaultRoleSelect value={defaultRole} onChange={setDefaultRole} />
        {project && can(project.role, "admin") && (
          <Field label="Bibliotheken veröffentlichen" hint="Gilt für alle Dateien des Projekts, die als Bibliothek veröffentlicht werden.">
            <Select value={libraryPublish} onChange={(_, d) => setLibraryPublish(d.value as LibraryPublishMode)}>
              <option value="editors">Alle mit Bearbeitungsrecht</option>
              <option value="admins">Nur Projekt-Admins</option>
              <option value="review">Nach Freigabe durch Projekt-Admins</option>
            </Select>
          </Field>
        )}
        {project && can(project.role, "admin") && (
          <Switch checked={protectMain} onChange={(_, d) => setProtectMain(d.checked)}
            label="Hauptstand schützen – Bearbeitende ändern Dateien nur in Branches; Zusammenführen nach Freigabe im Review (Projekt-Admins weiter direkt)" />
        )}
        {project && can(project.role, "admin") && (
          <Switch checked={prot} onChange={(_, d) => void toggleProtect(d.checked)}
            label="Vor Löschen schützen – das Projekt lässt sich nicht löschen, bis jemand mit Verwaltungsrecht den Schutz aufhebt" />
        )}
        <div className="buttons">
          {project && <Button appearance="subtle" className="text-danger" icon={<DeleteRegular />} disabled={prot} onClick={() => void remove()}>Projekt löschen</Button>}
          <span className="spacer" />
          <Button onClick={onClose}>Abbrechen</Button>
          <Button appearance="primary" type="submit">{project ? "Speichern" : "Anlegen"}</Button>
        </div>
      </form>
      {project && can(project.role, "admin") && <DesignRulesSection scope={{ kind: "project", id: project.id }} />}
      {project && can(project.role, "admin") && <RepoSettings projectId={project.id} />}
      {project && can(project.role, "admin") && <Webhooks projectId={project.id} />}
    </Modal>
  );
}

function DefaultRoleSelect({ value, onChange, disabled }: { value: Role | ""; onChange(r: Role | ""): void; disabled?: boolean }) {
  return (
    <Field label="Alle Mitglieder der Organisation dürfen">
      <Select value={value} disabled={disabled} onChange={(_, d) => onChange(d.value as Role | "")}>
        {DEFAULT_ROLES.map((r) => <option key={r} value={r}>{r ? ROLE_LABEL[r] : "nichts (nur freigegebene Personen und Teams)"}</option>)}
      </Select>
    </Field>
  );
}

function ProjectAccessDialog({ project, onClose }: { project: Project; onClose(): void }) {
  const { org } = useSession();
  const [grants, setGrants] = useState<Grant[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [defaultRole, setDefaultRole] = useState<Role | "">(project.defaultRole ?? "");
  const [pick, setPick] = useState<PickedSubject>();
  const [pickRole, setPickRole] = useState<Role>("editor");
  const [error, setError] = useState<string>();
  const editable = can(project.role, "admin");

  useEffect(() => {
    if (!org) return;
    void attempt(async () => {
      const [g, m, t] = await Promise.all([api.grants(project.id), api.members(org.id), api.teams(org.id).catch(() => [])]);
      setGrants(g); setMembers(m); setTeams(t);
    }, setError);
  }, [org, project.id]);

  const candidates: PickCandidate[] = [
    ...members.filter((m) => !m.disabled && !grants.some((g) => g.subjectId === m.id)).map((m) => ({ kind: "user" as const, id: m.id, name: m.name, detail: `${m.email}${m.role === "guest" ? " · Gast" : ""}` })),
    ...teams.filter((t) => !grants.some((g) => g.subjectId === t.id)).map((t) => ({ kind: "team" as const, id: t.id, name: `Team ${t.name}`, detail: `${t.members.length} Personen` })),
  ];
  const admins = members.filter((m) => !m.disabled && (m.role === "owner" || m.role === "admin"));

  // jede Änderung gilt sofort (wie im Teilen-Dialog einer Datei)
  const saveGrants = async (list: Grant[]) => {
    const ok = await attempt(() => api.setGrants(project.id, list.map((g) => ({ subjectType: g.subjectType, subjectId: g.subjectId, role: g.role }))), setError);
    if (ok) setGrants(await api.grants(project.id));
    return ok;
  };
  const saveDefault = async (r: Role | "") => {
    setDefaultRole(r);
    if (await attempt(() => api.updateProject(project.id, { defaultRole: r || null }), setError)) notify(r ? `Alle Mitglieder dürfen jetzt: ${ROLE_LABEL[r]}` : "Nur noch freigegebene Personen und Teams");
  };
  const add = async () => {
    if (!pick || pick.kind === "email") return;
    if (await saveGrants([...grants, { subjectType: pick.kind, subjectId: pick.id, role: pickRole, name: pick.name }])) { notify(`${pick.name} freigegeben`, "success"); setPick(undefined); }
  };

  return (
    <Modal title={`„${project.name}“ teilen`} onClose={onClose} wide>
      <div className="form">
        <ErrorNote error={error} />
        {editable && (
          <>
            <div className="row-form invite-row">
              <PeoplePicker candidates={candidates} allowEmail={false} value={pick} onChange={setPick} />
              <RoleSelect value={pickRole} roles={GRANT_ROLES} label="Rolle" onChange={setPickRole} />
              <Button appearance="primary" icon={<PersonAddRegular />} onClick={() => void add()} disabled={!pick}>Freigeben</Button>
            </div>
            <p className="hint">Neue Personen lädt die Administration unter Verwaltung › Mitglieder ein. Einzelne Dateien teilst du im Teilen-Dialog der Datei.</p>
          </>
        )}
        <h3>Allgemeiner Zugriff</h3>
        <DefaultRoleSelect value={defaultRole} disabled={!editable} onChange={(r) => void saveDefault(r)} />
        <h3>Wer hat Zugriff</h3>
        <ul className="access-list" aria-label="Personen und Teams mit Zugriff auf das Projekt">
          {grants.map((g) => (
            <li key={`${g.subjectType}:${g.subjectId}`}>
              {g.subjectType === "team" ? <PeopleRegular className="who-icon" /> : <Avatar name={g.name} id={g.subjectId} size={24} />}
              <span className="who"><span>{g.subjectType === "team" ? `Team ${g.name}` : g.name}</span><small className="muted">{g.email ?? (g.subjectType === "team" ? "Team" : "")}</small></span>
              {editable ? (
                <>
                  <RoleSelect size="small" value={g.role} roles={GRANT_ROLES} label={`Rolle von ${g.name}`} onChange={(r) => void saveGrants(grants.map((x) => (x === g ? { ...x, role: r } : x)))} />
                  <Tooltip content="Zugriff entfernen" relationship="label"><Button appearance="subtle" icon={<DeleteRegular />} onClick={() => void saveGrants(grants.filter((x) => x !== g))} /></Tooltip>
                </>
              ) : <span className="role">{ROLE_LABEL[g.role]}</span>}
            </li>
          ))}
          {defaultRole && (
            <li><PeopleRegular className="who-icon" /><span className="who"><span>Alle Mitglieder von {org?.name ?? "der Organisation"}</span><small className="muted">Standard des Projekts · ohne Gäste</small></span><span className="role">{ROLE_LABEL[defaultRole]}</span></li>
          )}
          {admins.map((a) => (
            <li key={`org:${a.id}`}><Avatar name={a.name} id={a.id} size={24} /><span className="who"><span>{a.name}</span><small className="muted">{a.email} · über die Organisation</small></span><span className="role">{ROLE_LABEL[a.role as Role]}</span></li>
          ))}
        </ul>
        <p className="hint">Es gilt immer das höchste Recht. „Entwickeln“ erlaubt Dev Mode, Code-Erzeugung und Entwicklungsstatus, „Admin“ zusätzlich Freigaben, Einstellungen und Webhooks des Projekts. Dateien mit „Nur eingeladene Personen“ sehen nur dort Eingeladene und Admins.</p>
        <ExplainAccess people={editable ? members : []} load={(u) => api.explainProjectAccess(project.id, u)} />
        <div className="buttons"><span className="spacer" /><Button appearance="primary" onClick={onClose}>Fertig</Button></div>
      </div>
    </Modal>
  );
}


const EVENT_LABEL: Record<string, string> = { "version.created": "Neue Version", "dev_status.changed": "Dev-Status", "code.linked": "Code-Link", "comment.created": "Kommentar", "review.requested": "Freigabe angefordert", "review.decided": "Freigabe entschieden", "review.cancelled": "Freigabe zurückgezogen" };

/**
 * Repository-Verbindung des Projekts (lesend): Code-Links prüfen, Quelltext für Agenten, MRs am Frame.
 * Anbieter sind Integrations-Plugins mit der Fähigkeit „repository“, die die Organisation aktiviert hat.
 * Das Token wird nie wieder angezeigt; leer lassen behält das gespeicherte.
 */
function RepoSettings({ projectId }: { projectId: string }) {
  const [cfg, setCfg] = useState<RepoConfig | null>();
  const [providers, setProviders] = useState<Integration[]>();
  const [form, setForm] = useState({ provider: "", url: "", repo: "", branch: "", root: "", token: "" });
  const { org } = useSession();
  const orgAdmin = org?.role === "owner" || org?.role === "admin";
  useEffect(() => { api.projectIntegrations(projectId).then((l) => setProviders(l.filter((p) => p.repository))).catch(() => setProviders([])); }, [projectId]);
  const provider = providers?.find((p) => p.id === form.provider);
  const chosen = form.provider || providers?.[0]?.id || "";
  useEffect(() => { if (!form.provider && providers?.[0] && !cfg) setForm((f) => ({ ...f, provider: providers[0]!.id })); }, [providers, cfg, form.provider]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const load = useCallback(() => api.projectRepo(projectId).then((r) => {
    setCfg(r.repo);
    if (r.repo) setForm({ provider: r.repo.provider, url: r.repo.url, repo: r.repo.repo, branch: r.repo.branch, root: r.repo.root, token: "" });
  }).catch((e: Error) => setError(e.message)), [projectId]);
  useEffect(() => { void load(); }, [load]);
  const set = (k: keyof typeof form) => (_: unknown, d: { value: string }) => setForm((f) => ({ ...f, [k]: d.value }));
  const save = async () => {
    setBusy(true);
    const ok = await attempt(async () => {
      const r = await api.setProjectRepo(projectId, { provider: chosen, url: form.url, repo: form.repo, branch: form.branch || undefined, root: form.root, ...(form.token ? { token: form.token } : {}) } as Parameters<typeof api.setProjectRepo>[1]);
      setCfg(r.repo); setForm((f) => ({ ...f, branch: r.repo.branch, token: "" }));
    }, setError);
    setBusy(false);
    if (ok) notify("Repository verbunden", "success");
  };
  const remove = async () => {
    if (!(await confirmAction({ title: "Repository trennen?", body: "Gespeichertes Token und Webhook-Geheimnis werden gelöscht. Bereits erfasste Merge Requests bleiben an den Frames.", confirm: "Trennen", danger: true }))) return;
    if (await attempt(() => api.removeProjectRepo(projectId), setError)) { setCfg(null); setForm({ provider: providers?.[0]?.id ?? "", url: "", repo: "", branch: "", root: "", token: "" }); }
  };
  const sync = async () => {
    setBusy(true);
    await attempt(async () => { const r = await api.syncProjectRepo(projectId); notify(`${r.files} Dateien abgeglichen: ${r.mentions} Verweise, ${r.done} Frames auf „umgesetzt“`, "success"); }, setError);
    setBusy(false);
  };
  if (cfg === undefined || providers === undefined) return null;
  // verbundener Anbieter, der nicht (mehr) aktiv ist
  const inactive = cfg && !providers.some((p) => p.id === cfg.provider);
  const go = (e: { preventDefault(): void }) => { e.preventDefault(); navigate("/admin/integrations"); };
  return (
    <div className="form webhooks">
      <h3><CodeRegular /> Repository</h3>
      <p className="hint">Optional und nur lesend: Moqli prüft Code-Links, öffnet sie direkt im Repository, zeigt Merge Requests am Frame und gibt Agenten den Quelltext (<code>get_code</code>). Ein Token mit Leserecht genügt (GitLab: <code>read_api</code>, GitHub: Contents und Pull Requests lesen).</p>
      <ErrorNote error={error} />
      {inactive && <MessageBar intent="warning"><MessageBarBody>Der Anbieter „{cfg.provider}“ ist in der Organisation deaktiviert. Code-Links, Quelltext und Abgleich ruhen, bis {orgAdmin ? <a href="/admin/integrations" onClick={go}>die Verwaltung ihn aktiviert</a> : "die Verwaltung ihn wieder aktiviert"}.</MessageBarBody></MessageBar>}
      {providers.length === 0 && !cfg && <p className="hint">{orgAdmin
        ? <>Zuerst einen Repository-Anbieter (GitLab, GitHub …) unter <a href="/admin/integrations" onClick={go}>Verwaltung → Integrationen</a> aktivieren.</>
        : "Die Verwaltung der Organisation hat noch keinen Repository-Anbieter (GitLab, GitHub …) aktiviert."}</p>}
      {(providers.length > 0 || cfg) && <>
      <div className="row-form">
        <Select value={chosen} onChange={(_, d) => setForm((f) => ({ ...f, provider: d.value }))} aria-label="Anbieter">
          {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          {inactive && <option value={cfg.provider} disabled>{cfg.provider} (deaktiviert)</option>}
        </Select>
        <Input placeholder={provider?.repository?.urlPlaceholder ?? "https://…"} value={form.url} onChange={set("url")} aria-label="Adresse des Servers" />
        <Input placeholder={provider?.repository?.repoPlaceholder ?? "gruppe/projekt"} value={form.repo} onChange={set("repo")} aria-label="Repository" />
      </div>
      <div className="row-form">
        <Input placeholder="Branch (Standard)" value={form.branch} onChange={set("branch")} aria-label="Branch" />
        <Input placeholder="Wurzelpfad, z. B. apps/web" value={form.root} onChange={set("root")} aria-label="Wurzelpfad" />
        <Input type="password" placeholder={cfg?.hasToken ? "Token gespeichert – leer lassen" : provider?.repository?.tokenPlaceholder ?? "Zugriffstoken (lesend)"} value={form.token} onChange={set("token")} aria-label="Zugriffstoken" autoComplete="off" />
      </div>
      <div className="buttons">
        {cfg && <Button appearance="subtle" className="text-danger" onClick={() => void remove()}>Trennen</Button>}
        <span className="spacer" />
        {cfg && <Button disabled={busy} onClick={() => void sync()}>Merge Requests abgleichen</Button>}
        <Button appearance="primary" disabled={busy || !form.url || !form.repo || !provider} onClick={() => void save()}>{cfg ? "Speichern und prüfen" : "Verbinden"}</Button>
      </div>
      </>}
      {cfg?.webhookSecret && (
        <p className="hint">
          Eingehender Webhook: <code>{cfg.webhookUrl}</code>{" "}
          <Button size="small" appearance="subtle" onClick={() => void navigator.clipboard.writeText(cfg.webhookSecret!).then(() => notify("Geheimnis kopiert"))}>Geheimnis kopieren</Button>
          {providers.find((p) => p.id === cfg.provider)?.repository?.hint && <><br />{providers.find((p) => p.id === cfg.provider)!.repository!.hint}</>}
        </p>
      )}
    </div>
  );
}

/** Webhooks eines Projekts: Design-Ereignisse an CI oder Agenten (z. B. GitHub repository_dispatch). */
function Webhooks({ projectId }: { projectId: string }) {
  const [hooks, setHooks] = useState<Webhook[]>([]);
  const [plugins, setPlugins] = useState<Integration[]>([]);
  const [url, setUrl] = useState("");
  const [format, setFormat] = useState<WebhookFormat>("moqli");
  const [token, setToken] = useState("");
  const [cfg, setCfg] = useState<TrackerConfig>({});
  const plugin = plugins.filter((p): p is Integration & { connection: NonNullable<Integration["connection"]> } => !!p.connection).find((p) => p.id === format);
  const setC = (k: string) => (_: unknown, d: { value: string }) => setCfg((c) => ({ ...c, [k]: d.value || undefined }));
  const [secret, setSecret] = useState<string>();
  const [error, setError] = useState<string>();
  const [logFor, setLogFor] = useState<Webhook>();
  // Test senden: eigene Dienste und Chats; Ticketsysteme nicht (ein Test würde ein Ticket anlegen)
  const canTest = (h: Webhook) => h.format === "moqli" || !!plugins.find((p) => p.id === h.format)?.capabilities.includes("notify");
  const { org } = useSession();
  const orgAdmin = org?.role === "owner" || org?.role === "admin";
  const reload = useCallback(() => api.webhooks(projectId).then(setHooks).catch((e: Error) => setError(e.message)), [projectId]);
  useEffect(() => { void reload(); api.projectIntegrations(projectId).then(setPlugins).catch(() => setPlugins([])); }, [reload, projectId]);
  const label = (f: string) => (f === "moqli" ? "" : `${plugins.find((p) => p.id === f)?.name ?? f} · `);
  const inactive = (f: string) => f !== "moqli" && !plugins.some((p) => p.id === f);
  const groups: [Integration["category"], string][] = [["tickets", "Ticketsysteme"], ["tests", "Testmanagement"], ["chat", "Chat"], ["automation", "Automation"]];

  return (
    <div className="form webhooks">
      <h3><ArrowExportRegular /> Webhooks und Anbindungen</h3>
      <p className="hint">Neue Versionen, Dev-Status, Code-Links, Kommentare und Freigaben gehen an diese Ziele: signiert an eigene Dienste (etwa einen Coding-Agenten), als Nachricht in einen Chat oder als Ticket in ein Ticketsystem. Ticketsysteme legen außerdem Tickets zu Anforderungen an Frames an und gleichen ihren Stand ab, ein Testmanagement Testfälle samt Ergebnis.</p>
      <ErrorNote error={error} />
      {secret && <Note intent="success" actions={<Button size="small" onClick={() => void navigator.clipboard.writeText(secret).then(() => notify("Kopiert"))}>Kopieren</Button>}>Signaturgeheimnis (nur jetzt sichtbar): <code>{secret}</code></Note>}
      <form className="row-form" onSubmit={async (e) => {
        e.preventDefault();
        await attempt(async () => {
          const config = Object.fromEntries(Object.entries(cfg).filter((x): x is [string, string] => !!x[1]));
          const r = await api.createWebhook(projectId, { url, format, ...(plugin?.connection.token ? { token } : {}), ...(plugin ? { config } : {}) });
          setSecret(r.secret); setUrl(""); setToken(""); setCfg({}); await reload();
          if (plugin) notify(`${plugin.name} verbunden`, "success");
        }, setError);
      }}>
        <Select value={format} onChange={(_, d) => { setFormat(d.value); setCfg({}); setToken(""); }} aria-label="Format">
          <option value="moqli">Moqli (signiert)</option>
          {groups.map(([k, l]) => {
            const list = plugins.filter((p) => p.category === k && p.connection);
            return list.length ? <optgroup key={k} label={l}>{list.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup> : null;
          })}
        </Select>
        <Input className="grow" required type="url" value={url} onChange={(_, d) => setUrl(d.value)} aria-label={plugin?.connection.url.label ?? "Adresse"}
          placeholder={plugin?.connection.url.placeholder ?? "https://ci.example.org/hooks/moqli"} />
        {plugin?.connection.token && <Input required={plugin.connection.token.required ?? false} type="password" value={token} onChange={(_, d) => setToken(d.value)} autoComplete="off"
          placeholder={plugin.connection.token.placeholder} aria-label={plugin.connection.token.label ?? "Token"} />}
        {!!plugin?.connection.fields?.length && (
          <div className="row-form tracker-config">
            {plugin.connection.fields.map((f) => (
              <Input key={f.key} required={f.required ?? false} type={f.type === "email" ? "email" : f.type === "secret" ? "password" : "text"} autoComplete={f.type === "secret" ? "off" : undefined} value={cfg[f.key] ?? ""} onChange={setC(f.key)}
                placeholder={f.placeholder ?? f.label} aria-label={f.label} title={f.hint ?? f.label} />
            ))}
          </div>
        )}
        {plugin?.connection.hint && <p className="hint full">{plugin.connection.hint}</p>}
        <Button appearance="primary" type="submit">{plugin ? "Verbindung hinzufügen" : "Webhook hinzufügen"}</Button>
      </form>
      {plugins.length === 0 && <p className="hint">{orgAdmin
        ? <>Für Ticketsysteme (Jira, OpenProject, Azure DevOps …) und Chats (Teams, Slack …) zuerst die Anbindung unter <a href="/admin/integrations" onClick={(e) => { e.preventDefault(); navigate("/admin/integrations"); }}>Verwaltung → Integrationen</a> aktivieren.</>
        : "Ticketsysteme und Chats stehen zur Auswahl, sobald die Verwaltung der Organisation sie unter Integrationen aktiviert."}</p>}
      {hooks.length > 0 && (
        <Table size="small" aria-label="Webhooks">
          <TableBody>
            {hooks.map((h) => (
              <TableRow key={h.id} className={h.active ? "" : "disabled"}>
                <TableCell><code className="small">{h.url}</code><br /><small className="muted">{label(h.format)}{h.config.projectKey ? `${h.config.projectKey} · ` : ""}{h.config.project ? `${h.config.project} · ` : ""}{h.events.length ? h.events.map((e) => EVENT_LABEL[e] ?? e).join(", ") : "Testfälle"}</small>
                  {h.incoming && <HookSecret hook={h} onSaved={reload} setError={setError} />}{inactive(h.format) && <> <Badge appearance="outline" size="small" color="warning">{h.format} deaktiviert</Badge></>}</TableCell>
                <TableCell>
                  {h.lastAt
                    ? <Badge appearance="tint" size="small" color={h.lastError ? "danger" : "success"}>{h.lastError ?? h.lastStatus} · {relTime(h.lastAt)}</Badge>
                    : h.events.length ? <small className="muted">noch nicht ausgelöst</small> : null}
                </TableCell>
                <TableCell className="ta-right cell-actions">
                  {canTest(h) && <Button size="small" appearance="subtle" icon={<SendRegular />} aria-label="Test senden" title="Test senden" onClick={() => void attempt(() => sendWebhookTest(h, () => void reload()), setError)} />}
                  <Button size="small" appearance="subtle" icon={<HistoryRegular />} aria-label="Zustellungen" title="Zustellungen: letzte 20, erneut senden" onClick={() => setLogFor(h)} />
                  <Button size="small" appearance="subtle" onClick={() => void attempt(async () => { await api.updateWebhook(h.id, { active: !h.active }); await reload(); }, setError)}>{h.active ? "Pausieren" : "Aktivieren"}</Button>
                  <Button size="small" appearance="subtle" icon={<DeleteRegular />} aria-label="Webhook löschen" onClick={() => void attempt(async () => {
                    if (await confirmAction({ title: "Webhook löschen?", body: h.url, confirm: "Löschen", danger: true })) { await api.deleteWebhook(h.id); await reload(); }
                  }, setError)} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {logFor && <WebhookDeliveries hook={logFor} canTest={canTest(logFor)} onClose={() => setLogFor(undefined)} onChanged={() => void reload()} />}
    </div>
  );
}

/** Eingehender Webhook eines Testmanagements: Adresse kopieren, Geheimnis aus dem Fremdsystem nachtragen */
function HookSecret({ hook, onSaved, setError }: { hook: Webhook; onSaved(): void; setError(e: string | undefined): void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const has = !!hook.config.hookSecret;
  return (
    <div className="hook-incoming small">
      <span className="muted">Ergebnisse empfangen:</span> <code className="small">{hook.incoming}</code>{" "}
      <Button size="small" appearance="transparent" onClick={() => void navigator.clipboard.writeText(hook.incoming!).then(() => notify("Adresse kopiert"))}>Kopieren</Button>
      {editing
        ? <form className="row-form" onSubmit={(e) => { e.preventDefault(); void attempt(async () => { await api.updateWebhook(hook.id, { config: { hookSecret: value } }); setEditing(false); setValue(""); notify("Geheimnis gespeichert", "success"); onSaved(); }, setError); }}>
            <Input size="small" className="grow" type="password" autoComplete="off" required autoFocus value={value} onChange={(_, d) => setValue(d.value)} placeholder="Geheimnis des Webhooks im Fremdsystem" aria-label="Webhook-Geheimnis" />
            <Button size="small" appearance="primary" type="submit">Speichern</Button>
            <Button size="small" onClick={() => setEditing(false)}>Abbrechen</Button>
          </form>
        : <>
            {has ? <Badge appearance="tint" size="small" color="success">Geheimnis hinterlegt</Badge> : <Badge appearance="tint" size="small" color="warning">Geheimnis fehlt</Badge>}{" "}
            <Button size="small" appearance="transparent" onClick={() => setEditing(true)}>{has ? "Ändern" : "Eintragen"}</Button>
          </>}
    </div>
  );
}
