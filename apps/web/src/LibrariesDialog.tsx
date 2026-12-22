/**
 * Bibliotheken: diese Datei veröffentlichen; Bibliotheken der Organisation aktivieren, durchsuchen, Komponenten
 * einfügen, Stile und Variablen übernehmen, Updates übernehmen.
 */
import { useEffect, useMemo, useState } from "react";
import type { LibrarySnapshot, MoqliDocument } from "@moqli/model";
import { figmaCopies, isPartial, libraryUsage, matchFigmaLibrary, swapLibrary } from "@moqli/model";
import { Badge, Button, Dropdown, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Option, Spinner, Switch, Tab, TabList, Textarea } from "@fluentui/react-components";
import { ArrowSwapRegular, ArrowSyncRegular, LinkRegular, LockClosedRegular } from "@fluentui/react-icons";
import { api, type LibraryUseIndex, type LibraryGrant, type LibraryImpact, type LibraryGraph, type LibraryInfo, type LibraryRights, type LibraryVersion, type Project, type Team } from "./api.ts";
import { useSession } from "./session.tsx";
import { LibraryGraphView } from "./LibraryGraph.tsx";
import { LibraryAnalyticsPanel } from "./LibraryAnalytics.tsx";
import { projectGraph } from "./projectgraph.ts";
import { confirmAction, EditHint, notify, Modal } from "./ui.tsx";

export interface LibraryActions {
  /** Komponente (Schlüssel) aus der Bibliothek einfügen */
  insert(snap: LibrarySnapshot, key: string): void;
  /** alle Stile bzw. Variablen übernehmen */
  adopt(snap: LibrarySnapshot, what: "styles" | "variables"): void;
  /** übernommene Inhalte auf den Stand der Bibliothek bringen */
  update(snap: LibrarySnapshot): void;
  /** Kopien aus Figma-Bibliotheken (importierte Datei) mit dieser Bibliothek verknüpfen */
  link(snap: LibrarySnapshot): void;
  /** alles aus Bibliothek `fromId` gegen die Inhalte von `snap` tauschen */
  swap(fromId: string, snap: LibrarySnapshot): void;
}

/** Figma-Bibliothekskopien: liegt im Modell (der Server zählt damit große Dateien, docs/19) */
export { figmaCopies } from "@moqli/model";

const NO_USAGE: ReturnType<typeof libraryUsage> = new Map();
const NO_COPIES: ReturnType<typeof figmaCopies> = { components: 0, styles: 0, variables: 0, total: 0 };

const fmt = (iso: string) => new Date(iso).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });

type Lib = LibraryInfo & { enabled: boolean; pinned: number | null; access: "read" | "use"; cycle?: true };

export function LibrariesDialog({ fileId, projectId, doc, editable, open, onClose, actions, rev, onStartEdit, onChanged, wholeFile }: {
  fileId: string; doc: MoqliDocument;
  /**
   * Große Datei seitenweise (docs/19, 2.5): Nutzung, Figma-Kopien und veraltete Inhalte aller Seiten vom Server;
   * `undefined` = lädt, `null` = nicht verfügbar (dann nur geladene Seiten mit Hinweis).
   */
  wholeFile?: LibraryUseIndex | null | undefined;
  /** Projekt der Datei: Reiter „Abhängigkeiten“ zeigt den Graphen dieses Projekts */
  projectId?: string; editable: boolean; open: boolean; onClose(): void; actions: LibraryActions; rev: number;
  /** Einbindung oder Festhalten geändert (Editor lädt Pins und Update-Hinweise neu) */
  onChanged?(): void;
  /** Bearbeiten einschalten (nur wer bearbeiten darf) – Veröffentlichen braucht den Live-Stand */
  onStartEdit?(): void;
}) {
  const [tab, setTab] = useState<"use" | "publish" | "graph">("use");
  const [libs, setLibs] = useState<Lib[]>();
  const [rights, setRights] = useState<LibraryRights>();
  const [reload, setReload] = useState(0);
  const [browse, setBrowse] = useState<string>();
  useEffect(() => {
    if (!open) return;
    api.libraries(fileId).then(setLibs).catch((e: Error) => notify(e.message, "error"));
    api.libraryInfo(fileId).then(setRights).catch((e: Error) => notify(e.message, "error"));
  }, [open, fileId, reload, rev]);
  // durchsuchen alle Knoten: nur bei offenem Dialog (sonst bei großen Dateien je Änderung zig Millisekunden umsonst)
  const partial = isPartial(doc);
  const server = partial && wholeFile ? wholeFile : undefined;
  const usage = useMemo(() => (!open ? NO_USAGE : server ? new Map(server.libraries.map((l) => [l.id, l])) : libraryUsage(doc)), [doc, open, server]);
  const copies = useMemo(() => (!open ? NO_COPIES : server ? server.figmaCopies : figmaCopies(doc)), [doc, open, server]);
  const deprecatedLayers = server ? server.deprecated.reduce((n, d) => n + d.count, 0) : 0;

  const toggle = async (l: LibraryInfo, on: boolean) => {
    if (!on && usage.has(l.fileId) && !(await confirmAction({ title: `„${l.name}“ deaktivieren?`, body: "Übernommene Komponenten, Stile und Variablen bleiben als Kopien in der Datei, bekommen aber keine Updates mehr.", confirm: "Deaktivieren" }))) return;
    try { await api.enableLibrary(fileId, l.fileId, on); setReload((r) => r + 1); onChanged?.(); if (!on && browse === l.fileId) setBrowse(undefined); }
    catch (e) { notify((e as Error).message, "error"); }
  };
  const pin = async (l: Lib, version: number | null) => {
    try { await api.pinLibrary(fileId, l.fileId, version); setReload((r) => r + 1); onChanged?.(); }
    catch (e) { notify((e as Error).message, "error"); }
  };

  const others = (libs ?? []).filter((l) => l.fileId !== fileId);
  return (
    open ? <Modal title="Bibliotheken" onClose={onClose} wide bodyClassName="libraries">
            {partial && wholeFile === null && <p className="hint" data-testid="libs-partial">Große Datei: Nutzung und Figma-Kopien werden nur für die geladenen Seiten gezählt. Für den vollständigen Stand „Bearbeiten“ einschalten.</p>}
            {partial && wholeFile === undefined && <Spinner size="tiny" label="Nutzung aller Seiten wird ermittelt …" />}
            {deprecatedLayers > 0 && <p className="hint" data-testid="libs-deprecated">{deprecatedLayers.toLocaleString("de-DE")} {deprecatedLayers === 1 ? "Ebene verwendet" : "Ebenen verwenden"} veraltete Komponenten, Stile oder Variablen. Umstellen auf den Ersatz beim Bearbeiten („Veraltete ersetzen“).</p>}
            <TabList size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as "use")}>
              <Tab value="use">Verwenden</Tab>
              <Tab value="publish">Diese Datei veröffentlichen</Tab>
              {projectId && <Tab value="graph">Abhängigkeiten</Tab>}
            </TabList>
            {tab === "use" && (
              !libs ? <Spinner size="small" /> :
              !others.length ? <p className="hint">Noch keine Bibliotheken. Eine Datei mit Komponenten, Stilen oder Variablen wird über „Diese Datei veröffentlichen“ zur Bibliothek.</p> :
              <>
              {!editable && <EditHint onStartEdit={onStartEdit} />}
              {copies.total > 0 && <p className="hint">Aus Figma importiert: {copies.components} Komponenten, {copies.styles} Stile und {copies.variables} Variablen stammen aus Figma-Bibliotheken. Ist eine davon hier als Bibliothek veröffentlicht, aktivieren und „Figma-Kopien verknüpfen“ – dann bekommen sie Updates.</p>}
              <ul className="lib-list">
                {others.map((l) => {
                  const u = usage.get(l.fileId);
                  const target = l.pinned ?? l.version;
                  const outdated = u && u.version !== target && (l.pinned !== null || u.version < l.version);
                  const upstream = l.upstream.filter((x) => x.id !== fileId);
                  return (
                    <li key={l.fileId}>
                      <div className="lib-head">
                        <Switch checked={l.enabled} disabled={!editable || (l.cycle && !l.enabled)} aria-label={`${l.name} aktivieren`} title={l.cycle && !l.enabled ? "Diese Bibliothek verwendet die aktuelle Datei schon – einbinden ergäbe einen Kreis" : undefined} onChange={(_, d) => void toggle(l, d.checked)} />
                        <div className="lib-title">
                          <strong>{l.name}</strong>{l.access === "use" && <Badge size="small" appearance="outline" className="ml-s">nur verwenden</Badge>} <small className="muted">v{l.version} · {fmt(l.publishedAt)}{l.publishedBy ? ` · ${l.publishedBy.name}` : ""}</small>
                          <div className="muted small">{l.counts.components} Komponenten · {l.counts.styles} Stile · {l.counts.variables} Variablen{l.description ? ` – ${l.description}` : ""}</div>
                          {l.cycle && !l.enabled && <div className="muted small">Verwendet diese Datei schon – nicht einbindbar (ergäbe einen Kreis).</div>}
                        </div>
                        {(l.pinned !== null || outdated || l.enabled) && (
                          <div className="lib-actions">
                            {l.pinned !== null && <Badge appearance="tint" icon={<LockClosedRegular />}>festgehalten auf v{l.pinned}</Badge>}
                            {outdated && <Badge color="warning" appearance="tint">{l.pinned !== null ? `auf v${l.pinned} bringen` : `Update auf v${l.version}`}</Badge>}
                            {l.enabled && <Button size="small" onClick={() => setBrowse(browse === l.fileId ? undefined : l.fileId)}>{browse === l.fileId ? "Schließen" : "Durchsuchen"}</Button>}
                          </div>
                        )}
                      </div>
                      {upstream.length > 0 && <div className="muted small">Baut auf: {upstream.map((x) => `${x.name} v${x.version}`).join(", ")}</div>}
                      {u && <div className="muted small">In dieser Datei: {u.components.length} Komponenten, {u.styles.length} Stile, {u.variables.length} Variablen aus v{u.version}.</div>}
                      {l.enabled && <PinControl lib={l} editable={editable} onPin={(v) => void pin(l, v)} />}
                      {outdated && editable && <UpdateButton lib={l} version={target} onUpdate={actions.update} />}
                      {l.enabled && editable && copies.total > 0 && <LinkButton lib={l} doc={doc} onLink={actions.link} />}
                      {u && editable && others.some((o) => o.enabled && o.fileId !== l.fileId) && <SwapButton from={l} targets={others.filter((o) => o.enabled && o.fileId !== l.fileId)} doc={doc} onSwap={actions.swap} />}
                      {browse === l.fileId && <LibraryBrowser lib={l} editable={editable} actions={actions} />}
                    </li>
                  );
                })}
              </ul>
              </>
            )}
            {tab === "graph" && projectId && <ProjectGraph projectId={projectId} rev={reload + rev} />}
            {tab === "publish" && <PublishPanel fileId={fileId} rights={rights} editable={editable} {...(onStartEdit ? { onStartEdit } : {})} onChanged={() => setReload((r) => r + 1)} />}
    </Modal> : null
  );
}

/** Abhängigkeiten des Projekts der Datei: Ausschnitt des Graphen der Organisation */
function ProjectGraph({ projectId, rev }: { projectId: string; rev: number }) {
  const { org } = useSession();
  const [g, setG] = useState<LibraryGraph>();
  useEffect(() => { if (org) api.libraryGraph(org.id).then(setG).catch((e: Error) => notify(e.message, "error")); }, [org, rev]);
  const part = useMemo(() => g && projectGraph(g, projectId), [g, projectId]);
  if (!part) return <Spinner size="small" />;
  if (!part.nodes.length) return <p className="hint">Dieses Projekt verwendet und veröffentlicht keine Bibliotheken.</p>;
  return <LibraryGraphView graph={part} highlight={projectId} scope="project" vertical />;
}

function UpdateButton({ lib, version, onUpdate }: { lib: LibraryInfo; version: number; onUpdate(s: LibrarySnapshot): void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button size="small" appearance="primary" icon={<ArrowSyncRegular />} disabled={busy} onClick={() => {
      setBusy(true);
      api.librarySnapshot(lib.fileId, version === lib.version ? undefined : version).then(onUpdate).catch((e: Error) => notify(e.message, "error")).finally(() => setBusy(false));
    }}>{version === lib.version ? "Updates übernehmen" : `Auf v${version} bringen`}</Button>
  );
}

/** Version festhalten: Updates und Ketten überschreiben sie nicht; Verlauf mit Hinweisen zur Auswahl */
function PinControl({ lib, editable, onPin }: { lib: Lib; editable: boolean; onPin(v: number | null): void }) {
  const [versions, setVersions] = useState<LibraryVersion[]>();
  const [show, setShow] = useState(false);
  useEffect(() => { if (show) api.libraryVersions(lib.fileId).then(setVersions).catch((e: Error) => notify(e.message, "error")); }, [show, lib.fileId, lib.version]);
  const label = (v: number | null) => (v === null ? "Immer neueste Version" : `v${v} festhalten`);
  return (
    <div className="lib-pin">
      <Dropdown size="small" disabled={!editable} aria-label={`Version von ${lib.name}`} value={label(lib.pinned)} selectedOptions={[String(lib.pinned ?? "")]}
        onOptionSelect={(_, d) => onPin(d.optionValue ? Number(d.optionValue) : null)}>
        <Option value="" text={label(null)}>{label(null)}</Option>
        {Array.from({ length: lib.version }, (_, i) => lib.version - i).map((v) => <Option key={v} value={String(v)} text={label(v)}>{label(v)}</Option>)}
      </Dropdown>
      <Button size="small" appearance="subtle" onClick={() => setShow((s) => !s)}>{show ? "Verlauf schließen" : "Versionshinweise"}</Button>
      {show && (!versions ? <Spinner size="small" /> : <VersionList versions={versions} />)}
    </div>
  );
}

function VersionList({ versions }: { versions: LibraryVersion[] }) {
  if (!versions.length) return <p className="hint">Keine Versionshinweise (vor Einführung des Verlaufs veröffentlicht).</p>;
  return (
    <ul className="lib-versions">
      {versions.map((v) => (
        <li key={v.version}>
          <div><strong>v{v.version}</strong> <small className="muted">{fmt(v.publishedAt)}{v.publishedBy ? ` · ${v.publishedBy.name}` : ""}</small>{v.breaking && <Badge size="small" color="danger" appearance="tint">nicht kompatibel</Badge>}</div>
          {v.description && <div>{v.description}</div>}
          <div className="muted small">{v.summary}</div>
          {v.changes.some((c) => c.breaking) && <ul className="small">{v.changes.filter((c) => c.breaking).map((c) => <li key={c.key}>{c.name}: {c.breaking}</li>)}</ul>}
          {v.changes.some((c) => c.deprecated !== undefined) && <ul className="small">{v.changes.filter((c) => c.deprecated !== undefined).map((c) => <li key={`d:${c.key}`}><span className="badge-deprecated">veraltet</span> {c.name}{c.deprecated ? `: ${c.deprecated}` : ""}</li>)}</ul>}
        </li>
      ))}
    </ul>
  );
}

/** Wirkungsanalyse vor dem Veröffentlichen */
function ImpactPanel({ fileId, rev, onImpact }: { fileId: string; rev: number; /** meldet, ob es seit der letzten Version Änderungen gibt */ onImpact?(changed: boolean): void }) {
  const [r, setR] = useState<LibraryImpact>();
  useEffect(() => { api.libraryImpact(fileId).then((x) => { setR(x); onImpact?.(x.from === null || x.diff.changes.length > 0); }).catch((e: Error) => notify(e.message, "error")); }, [fileId, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!r) return <Spinner size="small" />;
  if (r.from === null) return null;
  if (!r.diff.changes.length) return <p className="hint">Keine Änderungen seit v{r.from}.</p>;
  const hit = r.files.filter((f) => f.instances > 0);
  return (
    <div className="lib-impact">
      <h4>Was sich gegenüber v{r.from} ändert</h4>
      <p className={r.diff.breaking ? "error small" : "muted small"}>{r.diff.summary}{r.diff.breaking ? " – nicht kompatibel: Nutzer müssen Instanzen anpassen." : ""}</p>
      <ul className="lib-comps">
        {r.diff.changes.slice(0, 30).map((c) => <li key={`${c.kind}:${c.key}`}><span>{c.name}</span><small className="muted">{{ added: "neu", changed: "geändert", removed: "entfernt" }[c.change]}{c.breaking ? ` · ${c.breaking}` : ""}{c.deprecated !== undefined ? ` · veraltet${c.deprecated ? `: ${c.deprecated}` : ""}` : ""}</small></li>)}
        {r.diff.changes.length > 30 && <li className="muted">… {r.diff.changes.length - 30} weitere</li>}
      </ul>
      <h4>Betroffen</h4>
      {!hit.length ? <p className="muted small">Keine verwendende Datei enthält geänderte oder entfernte Komponenten.{r.hiddenFiles ? ` (${r.hiddenFiles} Dateien ohne Leserecht)` : ""}</p> : (
        <ul className="lib-comps">
          {hit.map((f) => <li key={f.fileId}><a href={`/file/${f.fileId}`} target="_blank" rel="noreferrer">{f.project} / {f.name}</a><small className="muted">{f.instances} Instanzen{f.pinned !== null ? ` · festgehalten auf v${f.pinned}` : ""}</small></li>)}
          {r.hiddenFiles > 0 && <li className="muted">… {r.hiddenFiles} Dateien ohne Leserecht</li>}
        </ul>
      )}
    </div>
  );
}

function LinkButton({ lib, doc, onLink }: { lib: LibraryInfo; doc: MoqliDocument; onLink(s: LibrarySnapshot): void }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const snap = await api.librarySnapshot(lib.fileId);
      const m = matchFigmaLibrary(doc, snap);
      const total = m.components.size + m.styles.size + m.variables.size;
      if (!total) { notify(`In „${lib.name}“ wurde nichts gefunden, was zu den Figma-Kopien dieser Datei passt.`, "info"); return; }
      if (await confirmAction({
        title: `Mit „${lib.name}“ verknüpfen?`,
        body: `${m.components.size} Komponenten, ${m.styles.size} Stile und ${m.variables.size} Variablen passen. Instanzen und Verweise zeigen danach auf die Bibliothek (v${snap.version}), die Figma-Kopien werden entfernt. Hat die Bibliothek einen anderen Stand als die Figma-Datei, ändern sich betroffene Instanzen entsprechend.`,
        confirm: "Verknüpfen",
      })) onLink(snap);
    } catch (e) { notify((e as Error).message, "error"); }
    finally { setBusy(false); }
  };
  return <Button size="small" icon={<LinkRegular />} disabled={busy} onClick={() => void run()}>Figma-Kopien verknüpfen</Button>;
}

function SwapButton({ from, targets, doc, onSwap }: { from: LibraryInfo; targets: LibraryInfo[]; doc: MoqliDocument; onSwap(fromId: string, s: LibrarySnapshot): void }) {
  const [busy, setBusy] = useState(false);
  const run = async (to: LibraryInfo) => {
    setBusy(true);
    try {
      const snap = await api.librarySnapshot(to.fileId);
      const r = swapLibrary(doc, from.fileId, snap);
      const { components, styles, variables } = r.stats;
      const used = libraryUsage(doc).get(from.fileId);
      if (!components && !styles && !variables) { notify(`In „${to.name}“ gibt es keine Komponenten, Stile oder Variablen mit denselben Namen.`, "info"); return; }
      const missing = used ? (used.components.length - components) + (used.styles.length - styles) + (used.variables.length - variables) : 0;
      if (await confirmAction({
        title: `„${from.name}“ gegen „${to.name}“ tauschen?`,
        body: `${components} Komponenten, ${styles} Stile und ${variables} Variablen haben in „${to.name}“ eine Entsprechung gleichen Namens; Instanzen und Verweise zeigen danach dorthin.${missing > 0 ? ` ${missing} Einträge ohne Entsprechung bleiben bei „${from.name}“.` : ""}`,
        confirm: "Tauschen",
      })) onSwap(from.fileId, snap);
    } catch (e) { notify((e as Error).message, "error"); }
    finally { setBusy(false); }
  };
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement><Button size="small" icon={<ArrowSwapRegular />} disabled={busy}>Tauschen gegen …</Button></MenuTrigger>
      <MenuPopover><MenuList>{targets.map((t) => <MenuItem key={t.fileId} onClick={() => void run(t)}>{t.name}</MenuItem>)}</MenuList></MenuPopover>
    </Menu>
  );
}

function LibraryBrowser({ lib, editable, actions }: { lib: LibraryInfo; editable: boolean; actions: LibraryActions }) {
  const [snap, setSnap] = useState<LibrarySnapshot>();
  const [q, setQ] = useState("");
  useEffect(() => { api.librarySnapshot(lib.fileId).then(setSnap).catch((e: Error) => notify(e.message, "error")); }, [lib.fileId, lib.version]);
  if (!snap) return <Spinner size="small" />;
  const comps = snap.components.filter((c) => !c.hidden && `${c.page} ${c.name}`.toLowerCase().includes(q.toLowerCase()));
  const byPage = new Map<string, typeof comps>();
  for (const c of comps) { const l = byPage.get(c.page) ?? []; l.push(c); byPage.set(c.page, l); }
  const vars = snap.variables.filter((v) => !v.hiddenFromPublishing).length;
  return (
    <div className="lib-browser">
      <div className="row">
        <Input size="small" placeholder="Komponenten suchen …" value={q} onChange={(_, d) => setQ(d.value)} aria-label="Komponenten suchen" />
        {editable && snap.styles.length > 0 && <Button size="small" onClick={() => actions.adopt(snap, "styles")}>{snap.styles.length} Stile übernehmen</Button>}
        {editable && vars > 0 && <Button size="small" onClick={() => actions.adopt(snap, "variables")}>{vars} Variablen übernehmen</Button>}
      </div>
      {[...byPage].map(([page, list]) => (
        <section key={page}>
          <h4>{page || "Ohne Seite"}</h4>
          <ul className="lib-comps">
            {list.slice(0, 200).map((c) => (
              <li key={c.key}>
                <span title={c.description}>{c.name}{c.type === "component-set" ? <small className="muted"> · {c.nodes.filter((n) => n.type === "component" && n.parentId === c.id).length} Varianten</small> : null}</span>
                {editable && <Button size="small" appearance="subtle" onClick={() => actions.insert(snap, c.key)}>Einfügen</Button>}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!comps.length && <p className="hint">Keine Komponenten gefunden.</p>}
    </div>
  );
}

const MODE_HINT: Record<LibraryRights["mode"], string> = {
  editors: "",
  admins: "In diesem Projekt veröffentlichen nur Projekt-Admins Bibliotheken.",
  review: "In diesem Projekt brauchen neue Versionen eine Freigabe durch Projekt-Admins.",
};

function PublishPanel({ fileId, rights, editable, onChanged, onStartEdit }: { fileId: string; rights: LibraryRights | undefined; editable: boolean; onChanged(): void; onStartEdit?(): void }) {
  const user = useSession().me.user;
  const [desc, setDesc] = useState("");
  /** keine Änderungen seit der letzten Version (aus der Wirkungsanalyse): Veröffentlichen ist dann nur zweitrangig */
  const [unchanged, setUnchanged] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (!rights) return <Spinner size="small" />;
  const mine = rights.published;
  const run = async (f: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await f(); setDesc(""); setNote(""); onChanged(); notify(ok, "success"); }
    catch (e) { notify((e as Error).message, "error"); }
    finally { setBusy(false); }
  };
  const unpublish = async () => {
    if (!(await confirmAction({ title: "Veröffentlichung zurückziehen?", body: "Dateien, die die Bibliothek verwenden, behalten ihre Kopien, bekommen aber keine Updates mehr.", confirm: "Zurückziehen", danger: true }))) return;
    try { await api.unpublishLibrary(fileId); onChanged(); } catch (e) { notify((e as Error).message, "error"); }
  };
  const req = rights.openRequest;
  const next = (mine?.version ?? 0) + 1;
  return (
    <div className="lib-publish">
      {mine
        ? <p>Veröffentlicht als <strong>v{mine.version}</strong> am {fmt(mine.publishedAt)}{mine.publishedBy ? ` von ${mine.publishedBy.name}` : ""}: {mine.counts.components} Komponenten, {mine.counts.styles} Stile, {mine.counts.variables} Variablen.</p>
        : <p className="hint">Diese Datei ist keine Bibliothek. Veröffentlicht werden Komponenten und Sets (außer Namen mit „_“ oder „.“ – die kommen nur als Abhängigkeit mit), alle Stile und die Variablen, die nicht ausgeblendet sind.</p>}
      {MODE_HINT[rights.mode] && <p className="hint">{MODE_HINT[rights.mode]}</p>}
      {req && (
        <div className="lib-request">
          <strong>Antrag auf v{next}</strong> <small className="muted">von {req.requestedBy?.name ?? "unbekannt"} · {fmt(req.requestedAt)}</small>{req.breaking && <Badge size="small" color="danger" appearance="tint" className="ml-s">nicht kompatibel</Badge>}
          {req.description && <div>{req.description}</div>}
          <div className="muted small">{req.summary || "Keine Änderungen an Komponenten, Stilen oder Variablen"}</div>
          {rights.canApprove && req.requestedBy?.id !== user?.id && <>
            <Textarea size="small" placeholder="Anmerkung (optional)" value={note} onChange={(_, d) => setNote(d.value)} aria-label="Anmerkung zur Entscheidung" />
            <div className="row">
              <Button size="small" appearance="primary" disabled={busy} onClick={() => void run(() => api.decideLibraryRequest(req.id, true, note.trim() || undefined), `v${next} veröffentlicht`)}>Freigeben und veröffentlichen</Button>
              <Button size="small" disabled={busy} onClick={() => void run(() => api.decideLibraryRequest(req.id, false, note.trim() || undefined), "Antrag abgelehnt")}>Ablehnen</Button>
            </div>
          </>}
          {req.requestedBy?.id === user?.id && <div className="row"><Button size="small" appearance="subtle" disabled={busy} onClick={() => void run(() => api.withdrawLibraryRequest(req.id), "Antrag zurückgezogen")}>Zurückziehen</Button></div>}
        </div>
      )}
      {editable && (rights.canPublish || rights.canRequest) && <>
        <Textarea size="small" placeholder="Was hat sich geändert? (optional)" value={desc} onChange={(_, d) => setDesc(d.value)} aria-label="Beschreibung der Veröffentlichung" />
        <div className="row">
          {rights.canPublish
            ? <Button appearance={unchanged ? "secondary" : "primary"} disabled={busy} title={unchanged ? `Keine Änderungen seit v${mine!.version} – die neue Version wäre gleich` : undefined} onClick={() => void run(() => api.publishLibrary(fileId, desc.trim() || undefined), mine ? `v${next} veröffentlicht` : "Als Bibliothek veröffentlicht")}>{mine ? `Neue Version v${next} veröffentlichen` : "Veröffentlichen"}</Button>
            : <Button appearance="primary" disabled={busy} onClick={() => void run(() => api.requestLibraryPublish(fileId, desc.trim() || undefined), "Zur Freigabe eingereicht")}>{req ? "Antrag mit aktuellem Stand ersetzen" : `v${next} zur Freigabe einreichen`}</Button>}
          {mine && rights.canPublish && <Button appearance="subtle" onClick={() => void unpublish()}>Zurückziehen</Button>}
        </div>
        <p className="hint">{rights.canPublish ? "Veröffentlicht wird der aktuelle Live-Stand." : "Eingereicht wird der aktuelle Live-Stand; genau dieser wird nach der Freigabe veröffentlicht."}</p>
      </>}
      {mine && editable && <ImpactPanel fileId={fileId} rev={mine.version} onImpact={(c) => setUnchanged(!c)} />}
      {mine && rights.canManageAccess && <LibraryAccess fileId={fileId} />}
      {mine && <LibraryAnalyticsPanel fileId={fileId} version={mine.version} />}
      {mine && <VersionHistory fileId={fileId} version={mine.version} />}
      {!editable && (onStartEdit
        ? <p className="hint">Veröffentlicht wird der Live-Stand. <Button size="small" appearance="primary" onClick={onStartEdit}>Bearbeiten einschalten</Button></p>
        : <p className="hint">Zum Veröffentlichen braucht es Bearbeitungsrechte an dieser Datei.</p>)}
    </div>
  );
}

/** Wer die Bibliothek verwenden darf, ohne die Arbeitsdatei zu sehen */
function LibraryAccess({ fileId }: { fileId: string }) {
  const { org } = useSession();
  const [grants, setGrants] = useState<LibraryGrant[]>();
  const [teams, setTeams] = useState<Team[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  useEffect(() => {
    api.libraryGrants(fileId).then(setGrants).catch((e: Error) => notify(e.message, "error"));
    if (org) { api.teams(org.id).then(setTeams).catch(() => {}); api.projects(org.id).then(setProjects).catch(() => {}); }
  }, [fileId, org]);
  if (!grants || !org) return null;
  const save = async (list: Omit<LibraryGrant, "name">[]) => {
    try { setGrants(await api.setLibraryGrants(fileId, list)); } catch (e) { notify((e as Error).message, "error"); }
  };
  const plain = grants.map(({ subjectType, subjectId }) => ({ subjectType, subjectId }));
  const has = (t: LibraryGrant["subjectType"], id: string) => grants.some((g) => g.subjectType === t && g.subjectId === id);
  const options = [
    ...teams.filter((t) => !has("team", t.id)).map((t) => ({ value: `team:${t.id}`, text: `Team ${t.name}` })),
    ...projects.filter((p) => !has("project", p.id)).map((p) => ({ value: `project:${p.id}`, text: `Projekt ${p.name}` })),
  ];
  return (
    <div className="lib-usage">
      <h4>Wer darf verwenden</h4>
      <p className="hint">Alle mit Leserecht an dieser Datei. Zusätzlich dürfen hier Freigegebene die veröffentlichten Versionen einbinden, ohne die Arbeitsdatei zu sehen.</p>
      <Switch checked={has("org", org.id)} label={`Alle Mitglieder von ${org.name} (ohne Gäste)`}
        onChange={(_, d) => void save(d.checked ? [...plain, { subjectType: "org", subjectId: org.id }] : plain.filter((g) => g.subjectType !== "org"))} />
      <ul className="lib-comps">
        {grants.filter((g) => g.subjectType !== "org").map((g) => (
          <li key={`${g.subjectType}:${g.subjectId}`}><span>{g.subjectType === "team" ? "Team" : "Projekt"} {g.name}</span>
            <Button size="small" appearance="subtle" onClick={() => void save(plain.filter((x) => !(x.subjectType === g.subjectType && x.subjectId === g.subjectId)))}>Entfernen</Button></li>
        ))}
      </ul>
      {options.length > 0 && (
        <Dropdown size="small" placeholder="Team oder Projekt hinzufügen …" aria-label="Team oder Projekt hinzufügen" selectedOptions={[]} value=""
          onOptionSelect={(_, d) => { const [t, id] = (d.optionValue ?? "").split(":"); if (t && id) void save([...plain, { subjectType: t as "team" | "project", subjectId: id }]); }}>
          {options.map((o) => <Option key={o.value} value={o.value} text={o.text}>{o.text}</Option>)}
        </Dropdown>
      )}
    </div>
  );
}

function VersionHistory({ fileId, version }: { fileId: string; version: number }) {
  const [v, setV] = useState<LibraryVersion[]>();
  useEffect(() => { api.libraryVersions(fileId).then(setV).catch(() => setV([])); }, [fileId, version]);
  return <div className="lib-usage"><h4>Versionen</h4>{v ? <VersionList versions={v} /> : <Spinner size="small" />}</div>;
}
