/**
 * Bibliotheksanalyse (Welle 9.4): Nutzung von Komponenten, Stilen und Variablen über alle nutzenden Dateien,
 * Abkopplungen (abgelöste Instanzen) und Zeitverlauf je Woche – im Bibliotheken-Dialog für eine Bibliothek und in
 * der Verwaltung über alle Bibliotheken der Organisation.
 */
import { Fragment, useEffect, useRef, useState } from "react";
import { Badge, Button, Spinner, Tab, TabList, Tooltip } from "@fluentui/react-components";
import { ArrowClockwiseRegular, ChevronDownRegular, ChevronRightRegular } from "@fluentui/react-icons";
import { api, type AnalysisFreshness, type LibraryDetachedEntry, type LibraryHistory, type LibraryTotals, type LibraryUsage, type LibraryUseEntry, type OrgLibraryAnalytics } from "./api.ts";
import { freshnessText, pollDelay, shortDate, trend, weekSeries } from "./libstats.ts";
import { notify } from "./ui.tsx";
import "./libraries.css";

/**
 * Lädt eine Analyse (Welle 17.2): Werte kommen aus dem Zwischenspeicher; solange der Server im Hintergrund nachrechnet,
 * wird mit wachsendem Abstand nachgeladen. `refresh()` = „Neu berechnen“.
 */
function useAnalysis<T extends AnalysisFreshness>(load: (refresh: boolean) => Promise<T>, key: string) {
  const [data, setData] = useState<T>();
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const seq = useRef(0);
  const run = (refresh: boolean, attempt = 0) => {
    const my = ++seq.current;
    if (refresh) setBusy(true);
    load(refresh).then((d) => {
      if (my !== seq.current) return;
      setData(d);
      const wait = pollDelay(d, attempt);
      if (wait !== null) setTimeout(() => { if (my === seq.current) run(false, attempt + 1); }, wait);
    }, (e: Error) => notify(e.message, "error")).finally(() => { if (refresh) setBusy(false); });
  };
  useEffect(() => { setData(undefined); run(false); return () => { seq.current++; }; }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // „vor x Min.“ jede Minute auffrischen
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 60_000); return () => clearInterval(t); }, []);
  return { data, busy, refresh: () => run(true) };
}

/** „Stand: vor 5 Min.“, Hinweis auf laufende Neuberechnung und „Neu berechnen“ */
function Freshness({ f, busy, onRefresh }: { f: AnalysisFreshness; busy: boolean; onRefresh(): void }) {
  const t = freshnessText(f);
  return (
    <div className="libstats-fresh">
      <Tooltip relationship="description" content="Nutzungszahlen je Datei werden zwischengespeichert und nach Änderungen an der Datei oder einer neuen Bibliotheksversion automatisch neu berechnet. Angezeigt ist der älteste verwendete Wert.">
        <span className="muted small">{t.stand}</span>
      </Tooltip>
      {t.pending && <span className="muted small libstats-pending"><Spinner size="extra-tiny" /> {t.pending}</span>}
      <Button size="small" appearance="subtle" icon={<ArrowClockwiseRegular />} disabled={busy} onClick={onRefresh}>Neu berechnen</Button>
    </div>
  );
}

/** „1 Datei“ / „2 Dateien“ */
const files = (n: number) => `${n} ${n === 1 ? "Datei" : "Dateien"}`;
const fmt = (iso: string) => new Date(iso).toLocaleDateString("de-DE", { dateStyle: "medium" });

function Kpis({ t, h, outdated }: { t: LibraryTotals; h: LibraryHistory; outdated?: number }) {
  const items: [keyof LibraryTotals, string][] = [["files", "Dateien"], ["instances", "Instanzen"], ["styleUses", "Stil-Verwendungen"], ["variableUses", "Variablen-Verwendungen"], ["detached", "Abkopplungen"]];
  return (
    <div className="libstats-kpis">
      {items.map(([k, label]) => {
        const tr = trend(h, k);
        return (
          <div key={k} className="libstats-kpi">
            <strong>{t[k]}</strong><small>{label}</small>
            {tr && tr.delta !== 0 && <div className="muted small">{tr.delta > 0 ? "+" : ""}{tr.delta} seit {shortDate(tr.since)}</div>}
          </div>
        );
      })}
      {outdated !== undefined && <div className="libstats-kpi"><strong>{outdated}</strong><small>Dateien mit älterer Version</small></div>}
    </div>
  );
}

/** Wochenbalken einer Kennzahl; Wochen ohne Erfassung bleiben leer, Veröffentlichungen als Punkt */
function History({ h, metric = "instances" }: { h: LibraryHistory; metric?: keyof LibraryTotals }) {
  const [m, setM] = useState<keyof LibraryTotals>(metric);
  const series = weekSeries(h, m);
  const max = Math.max(1, ...series.map((s) => s.value ?? 0));
  const label: Record<keyof LibraryTotals, string> = { files: "Dateien", instances: "Instanzen", styleUses: "Stile", variableUses: "Variablen", detached: "Abkopplungen" };
  return (
    <div className="libstats-history">
      <h4>Zeitverlauf (12 Wochen)</h4>
      <TabList size="small" selectedValue={m} onTabSelect={(_, d) => setM(d.value as keyof LibraryTotals)}>
        {(Object.keys(label) as (keyof LibraryTotals)[]).map((k) => <Tab key={k} value={k}>{label[k]}</Tab>)}
      </TabList>
      <div className="libstats-chart" role="img" aria-label={`${label[m]} je Woche`}>
        {series.map((s) => (
          <div key={s.week} className={`libstats-bar${m === "detached" ? " detached" : ""}`}
            style={{ height: s.value === null ? 0 : `${Math.max(2, (s.value / max) * 100)}%` }}
            title={`Woche ab ${shortDate(s.week)}: ${s.value === null ? "nicht erfasst" : `${s.value} ${label[m]}`}${s.publications ? ` · ${s.publications} Veröffentlichung${s.publications === 1 ? "" : "en"}` : ""}`}>
            {s.publications > 0 && <span className="libstats-pub" aria-hidden>●</span>}
          </div>
        ))}
      </div>
      <div className="libstats-axis"><span>{shortDate(series[0]!.week)}</span><span>diese Woche</span></div>
      <p className="hint">
        {h.trackedSince
          ? `Erfasst seit der Woche ab ${fmt(h.trackedSince)} – für frühere Wochen gibt es keine Nutzungswerte. `
          : "Noch keine Wochenwerte – die Erfassung beginnt mit diesem Aufruf. "}
        Ein Stand je Woche entsteht, wenn jemand die Analyse öffnet. ● = Veröffentlichung (aus dem Versionsverlauf).
      </p>
    </div>
  );
}

function UseTable({ list, names, empty, link }: { list: LibraryUseEntry[]; names: Map<string, string>; empty: string; /** Dateinamen öffnen die Datei mit den Instanzen ausgewählt (Komponenten) */ link?: boolean }) {
  const [all, setAll] = useState(false);
  if (!list.length) return <p className="hint">{empty}</p>;
  const shown = all ? list : list.slice(0, 30);
  return (
    <>
      <table className="libstats-table">
        <thead><tr><th>Name</th><th className="num">Verwendungen</th><th className="num">Dateien</th><th>In</th></tr></thead>
        <tbody>
          {shown.map((e) => (
            <tr key={e.key}>
              <td>{e.name}{!e.uses && <Badge size="small" appearance="outline" className="ml-s">ungenutzt</Badge>}</td>
              <td className="num">{e.uses}</td><td className="num">{e.files}</td>
              <td className="libstats-files">{link
                ? e.fileIds.slice(0, 3).map((id, i) => <span key={id}>{i ? ", " : ""}<a href={`/file/${id}?usage=${encodeURIComponent(e.key)}`} target="_blank" rel="noreferrer" title={`„${names.get(id) ?? "Datei"}“ öffnen und die Instanzen von „${e.name}“ auswählen`}>{names.get(id) ?? "?"}</a></span>)
                : e.fileIds.slice(0, 3).map((id) => names.get(id) ?? "?").join(", ")}{e.files > 3 ? ` +${e.files - 3}` : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.length > shown.length && <Button size="small" appearance="subtle" onClick={() => setAll(true)}>Alle {list.length} zeigen</Button>}
    </>
  );
}

function DetachedList({ list }: { list: LibraryDetachedEntry[] }) {
  if (!list.length) return <p className="hint">Keine abgelösten Instanzen. Gezählt werden Instanzen von Bibliothekskomponenten, die mit „Instanz ablösen“ (⌥⌘B) zu Rahmen wurden – ab Einführung dieser Analyse; früher abgelöste sind nicht erkennbar.</p>;
  return (
    <table className="libstats-table">
      <thead><tr><th>Komponente</th><th>Ebene</th><th>Datei</th><th>Abgelöst</th></tr></thead>
      <tbody>
        {list.map((d) => (
          <tr key={`${d.fileId}:${d.nodeId}`}>
            <td>{d.component}</td>
            <td><a href={`/file/${d.fileId}?node=${encodeURIComponent(d.nodeId)}`} target="_blank" rel="noreferrer">{d.name}</a></td>
            <td>{d.file}</td><td>{fmt(d.at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Analyse einer Bibliothek (Bibliotheken-Dialog › Diese Datei veröffentlichen) */
export function LibraryAnalyticsPanel({ fileId, version }: { fileId: string; version: number }) {
  const { data: u, busy, refresh } = useAnalysis<LibraryUsage>((r) => api.libraryUsage(fileId, r), `${fileId}@${version}`);
  const [tab, setTab] = useState<"components" | "styles" | "variables" | "detached" | "files">("components");
  if (!u) return <Spinner size="small" />;
  const names = new Map(u.files.map((f) => [f.fileId, f.name]));
  const comps: LibraryUseEntry[] = u.components.map((c) => ({ key: c.key, name: c.name, uses: c.instances, files: c.files, fileIds: c.fileIds ?? [] }));
  const outdated = u.files.filter((f) => f.version !== null && f.version < version).length;
  return (
    <div className="lib-usage libstats">
      <h4>Analyse</h4>
      <Freshness f={u} busy={busy} onRefresh={refresh} />
      {!u.files.length
        ? <p className="hint">Noch keine Datei verwendet diese Bibliothek.{u.hiddenFiles ? ` (${u.hiddenFiles} Dateien ohne Leserecht)` : ""}</p>
        : <p className="muted small">{files(u.files.length)}{u.hiddenFiles ? ` · ${u.hiddenFiles} weitere ohne Leserecht (nicht mitgezählt)` : ""}</p>}
      <Kpis t={u.totals} h={u} outdated={outdated} />
      <History h={u} />
      <TabList size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as "components")}>
        <Tab value="components">Komponenten ({comps.length})</Tab>
        <Tab value="styles">Stile ({u.styles.length})</Tab>
        <Tab value="variables">Variablen ({u.variables.length})</Tab>
        <Tab value="detached">Abkopplungen ({u.detached.length})</Tab>
        <Tab value="files">Dateien ({u.files.length})</Tab>
      </TabList>
      {tab === "components" && <UseTable list={comps} names={names} link empty="Keine übernommenen Komponenten." />}
      {tab === "styles" && <UseTable list={u.styles} names={names} empty="Keine Datei hat Stile dieser Bibliothek übernommen." />}
      {tab === "variables" && <UseTable list={u.variables} names={names} empty="Keine Datei hat Variablen dieser Bibliothek übernommen." />}
      {tab === "detached" && <DetachedList list={u.detached} />}
      {tab === "files" && (
        <table className="libstats-table">
          <thead><tr><th>Datei</th><th>Version</th><th className="num">Instanzen</th><th className="num">Stile</th><th className="num">Variablen</th><th className="num">Abgelöst</th></tr></thead>
          <tbody>
            {u.files.map((f) => (
              <tr key={f.fileId}>
                <td><a href={`/file/${f.fileId}`} target="_blank" rel="noreferrer">{f.name}</a></td>
                <td>{f.version !== null ? `v${f.version}` : "–"}{f.version !== null && f.version < version && <Badge size="small" color="warning" appearance="tint" className="ml-s">veraltet</Badge>}</td>
                <td className="num">{f.instances}</td><td className="num">{f.styles ?? 0}</td><td className="num">{f.variables ?? 0}</td><td className="num">{f.detached ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Verwaltung › Bibliotheken: alle Bibliotheken der Organisation im Überblick, je Zeile aufklappbar */
export function LibraryAnalyticsAdmin({ orgId }: { orgId: string }) {
  const { data, busy, refresh } = useAnalysis<OrgLibraryAnalytics>((r) => api.orgLibraryAnalytics(orgId, r), orgId);
  const [open, setOpen] = useState<string>();
  if (!data) return <Spinner size="small" label="Analysiere Bibliotheken …" />;
  if (!data.libraries.length) return <p className="hint">In dieser Organisation ist noch keine Datei als Bibliothek veröffentlicht.</p>;
  const sum = data.libraries.reduce((a, l) => ({ files: a.files + l.totals.files, instances: a.instances + l.totals.instances, styleUses: a.styleUses + l.totals.styleUses, variableUses: a.variableUses + l.totals.variableUses, detached: a.detached + l.totals.detached }), { files: 0, instances: 0, styleUses: 0, variableUses: 0, detached: 0 });
  return (
    <div className="libstats">
      <p className="hint">Nutzung aller veröffentlichten Bibliotheken über alle Dateien der Organisation (Live-Stand). Der Aufruf hält zugleich den Wochenstand für den Zeitverlauf fest.</p>
      <Freshness f={data} busy={busy} onRefresh={refresh} />
      <Kpis t={sum} h={{ history: [], publications: [], trackedSince: null }} />
      <table className="libstats-table">
        <thead><tr><th /><th>Bibliothek</th><th>Version</th><th className="num">Dateien</th><th className="num">Veraltet</th><th className="num">Instanzen</th><th className="num">Stile</th><th className="num">Variablen</th><th className="num">Abgelöst</th><th className="num">Ungenutzte Komp.</th></tr></thead>
        <tbody>
          {data.libraries.map((l) => (
            <Fragment key={l.fileId}>
              <tr>
                <td><Button size="small" appearance="subtle" aria-label={open === l.fileId ? "Zuklappen" : "Aufklappen"} icon={open === l.fileId ? <ChevronDownRegular /> : <ChevronRightRegular />} onClick={() => setOpen(open === l.fileId ? undefined : l.fileId)} /></td>
                <td><a href={`/file/${l.fileId}`} target="_blank" rel="noreferrer">{l.name}</a></td>
                <td>v{l.version} <small className="muted">{fmt(l.publishedAt)}</small></td>
                <td className="num">{l.totals.files}{l.hiddenFiles ? <small className="muted"> +{l.hiddenFiles}</small> : null}{l.pendingFiles ? <Tooltip relationship="label" content={`${l.pendingFiles} Datei(en) werden gerade neu berechnet`}><small className="muted"> ↻{l.pendingFiles}</small></Tooltip> : null}</td>
                <td className="num">{l.outdatedFiles}</td>
                <td className="num">{l.totals.instances}</td><td className="num">{l.totals.styleUses}</td><td className="num">{l.totals.variableUses}</td>
                <td className="num">{l.totals.detached}</td><td className="num">{l.unusedComponents}</td>
              </tr>
              {open === l.fileId && (
                <tr><td /><td colSpan={9}>
                  <History h={l} />
                  <div className="libstats-top">
                    <div><h4>Meistgenutzte Komponenten</h4><TopList list={l.topComponents} /></div>
                    <div><h4>Meistgenutzte Stile</h4><TopList list={l.topStyles} /></div>
                    <div><h4>Meistgenutzte Variablen</h4><TopList list={l.topVariables} /></div>
                  </div>
                  <h4>Neueste Abkopplungen</h4>
                  <DetachedList list={l.detached} />
                </td></tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
      <p className="hint">„+n“ bei Dateien: nutzende Dateien ohne Leserecht, nicht mitgezählt. Die Details je Datei stehen im Editor unter „Bibliotheken › Diese Datei veröffentlichen“.</p>
    </div>
  );
}

function TopList({ list }: { list: LibraryUseEntry[] }) {
  if (!list.length) return <p className="muted small">–</p>;
  return <ul className="lib-comps">{list.map((e) => <li key={e.key}><span>{e.name}</span><small className="muted">{e.uses}× in {files(e.files)}</small></li>)}</ul>;
}
