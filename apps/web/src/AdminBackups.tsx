/** Instanz-Verwaltung: Sicherungen – Zeitplan, Wiederherstellungstest, einzelne Dateien und Projekte zurückholen. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Checkbox, Field, Input, Select, Spinner } from "@fluentui/react-components";
import { ArrowDownloadRegular, ArrowUndoRegular, CheckmarkCircleRegular, DismissCircleRegular, ShieldTaskRegular } from "@fluentui/react-icons";
import { api, type BackupContents, type BackupInfo, type BackupStatus, type Project, type RestoreResult } from "./api.ts";
import { bytes } from "./AdminManage.tsx";
import { navigate } from "./router.ts";
import { useSession } from "./session.tsx";
import { attempt, confirmAction, ErrorNote, fmtDate, Modal, Note } from "./ui.tsx";

export function Backups() {
  const [data, setData] = useState<{ status: BackupStatus; backups: BackupInfo[] }>();
  const [error, setError] = useState<string>();
  const [msg, setMsg] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ on: false, at: "03:00", keep: "7", verify: true });
  const [restoreFrom, setRestoreFrom] = useState<BackupInfo>();
  const reload = useCallback(() => api.backups().then((d) => {
    setData(d);
    return d;
  }).catch((e: Error) => { setError(e.message); return undefined; }), []);
  useEffect(() => {
    void reload().then((d) => d && setF({ on: !!d.status.at, at: d.status.at ?? "03:00", keep: String(d.status.keep), verify: d.status.verify }));
  }, [reload]);
  const st = data?.status;
  // solange gesichert oder geprüft wird, nachladen
  useEffect(() => {
    if (!st?.running && !st?.checking) return;
    const t = setInterval(() => void reload(), 2000);
    return () => clearInterval(t);
  }, [st?.running, st?.checking, reload]);

  return (
    <div className="manage">
      <form className="backup-plan" onSubmit={async (e) => {
        e.preventDefault(); setMsg(undefined);
        if (await attempt(() => api.backupSettings({ at: f.on ? f.at : null, keep: Math.max(1, Number(f.keep) || 1), verify: f.verify }), setError)) { setMsg("Zeitplan gespeichert."); await reload(); }
      }}>
        <Checkbox checked={f.on} onChange={(e) => setF({ ...f, on: e.target.checked })} label="Täglich sichern um" />
        <Input type="time" value={f.at} disabled={!f.on} onChange={(e) => setF({ ...f, at: e.target.value })} aria-label="Uhrzeit" />
        <Field label="Aufbewahren" orientation="horizontal"><Input type="number" min={1} max={365} value={f.keep} onChange={(e) => setF({ ...f, keep: e.target.value })} contentAfter="Stück" /></Field>
        <Checkbox checked={f.verify} onChange={(e) => setF({ ...f, verify: e.target.checked })} label="Danach Wiederherstellungstest" />
        <Button type="submit">Speichern</Button>
      </form>
      <div className="section-head">
        <p className="muted">
          {st?.at ? <>Täglich um {st.at} Uhr (Serverzeit), die neuesten {st.keep} bleiben{st.nextRun ? ` – nächste: ${fmtDate(st.nextRun)}` : ""}.</> : "Keine zeitgesteuerte Sicherung."}
          {st && !st.fromSettings && " Werte aus MOQLI_BACKUP_AT/MOQLI_BACKUP_KEEP, bis hier gespeichert wird."}
          {st && <> Ziel: <code>{st.dir}</code></>}
        </p>
        <Button appearance="primary" className="nowrap" disabled={busy || st?.running} onClick={async () => { setBusy(true); await attempt(api.runBackup, setError); setBusy(false); await reload(); }}>
          {busy || st?.running ? "Sichert …" : "Jetzt sichern"}
        </Button>
      </div>
      <ErrorNote error={error} />
      {msg && <Note intent="success">{msg}</Note>}
      {st?.last && !st.last.ok && <Note intent="error">Letzte Sicherung fehlgeschlagen ({fmtDate(st.last.at)}): {st.last.error}</Note>}
      <table className="table">
        <thead><tr><th>Sicherung</th><th>Erstellt</th><th className="ta-right">Größe</th><th>Wiederherstellungstest</th><th /></tr></thead>
        <tbody>
          {data?.backups.map((b) => (
            <tr key={b.name}>
              <td><code>{b.name}</code></td>
              <td className="nowrap">{fmtDate(b.createdAt)}</td>
              <td className="ta-right nowrap">{bytes(b.bytes)}</td>
              <td><CheckCell b={b} checking={st?.checking === b.name} /></td>
              <td className="ta-right nowrap">
                <Button size="small" appearance="subtle" icon={<ShieldTaskRegular />} disabled={!!st?.checking} onClick={async () => { await attempt(() => api.verifyBackup(b.name), setError); await reload(); }}>Prüfen</Button>
                <Button size="small" appearance="subtle" icon={<ArrowUndoRegular />} onClick={() => setRestoreFrom(b)}>Wiederherstellen …</Button>
                <Button as="a" size="small" appearance="subtle" icon={<ArrowDownloadRegular />} href={api.backupUrl(b.name)} download>Herunterladen</Button>
              </td>
            </tr>
          ))}
          {data?.backups.length === 0 && <tr><td colSpan={5} className="muted">Noch keine Sicherungen.</td></tr>}
        </tbody>
      </table>
      <p className="hint">
        Eine Sicherung enthält Datenbank und alle Dateien (ohne Sitzungen). Der Wiederherstellungstest spielt sie in eine leere, flüchtige
        Datenbank ein und prüft jede Datei – die Instanz bleibt unberührt. Einzelne Dateien und Projekte holt „Wiederherstellen …“ zurück;
        die ganze Instanz bei gestopptem Server mit <code>npm run moqli -- restore &lt;datei&gt; --force</code> bzw. im Container
        <code> docker compose run --rm moqli moqli restore /data/backups/&lt;datei&gt; --force</code>. Sicherungen gehören zusätzlich an einen anderen Ort.
      </p>
      {restoreFrom && <RestoreDialog backup={restoreFrom} onClose={() => setRestoreFrom(undefined)} />}
    </div>
  );
}

function CheckCell({ b, checking }: { b: BackupInfo; checking: boolean }) {
  if (checking) return <span className="check-cell"><Spinner size="extra-tiny" /> läuft …</span>;
  const c = b.check;
  if (!c) return <span className="muted">–</span>;
  const detail = c.ok ? `${c.files ?? 0} Dateien, ${c.blobs ?? 0} Objekte, ${(c.durationMs / 1000).toLocaleString("de-DE", { maximumFractionDigits: 1 })} s` : c.error;
  return (
    <span className={`check-cell ${c.ok ? "ok" : "bad"}`} title={`${fmtDate(c.at)}${c.incomplete?.length ? ` – ohne Inhalt: ${c.incomplete.join(", ")}` : ""}`}>
      {c.ok ? <CheckmarkCircleRegular /> : <DismissCircleRegular />} {c.ok ? "bestanden" : "fehlgeschlagen"} <small className="muted">{detail}</small>
    </span>
  );
}

function RestoreDialog({ backup, onClose }: { backup: BackupInfo; onClose(): void }) {
  const { org } = useSession();
  const [c, setC] = useState<BackupContents>();
  const [error, setError] = useState<string>();
  const [q, setQ] = useState("");
  const [onlyDeleted, setOnlyDeleted] = useState(false);
  const [chosen, setChosen] = useState(new Set<string>());
  const [target, setTarget] = useState("");
  const [projects, setProjects] = useState<Project[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<RestoreResult>();
  useEffect(() => {
    api.backupContents(backup.name).then(setC).catch((e: Error) => setError(e.message));
    if (org) api.projects(org.id).then(setProjects).catch(() => {});
  }, [backup.name, org]);
  const groups = useMemo(() => {
    if (!c) return [];
    const needle = q.trim().toLowerCase();
    return c.projects.map((p) => ({
      project: p, org: c.orgs.find((o) => o.id === p.orgId)?.name ?? "",
      files: c.files.filter((x) => x.projectId === p.id && (!onlyDeleted || !x.exists) && (!needle || x.name.toLowerCase().includes(needle) || p.name.toLowerCase().includes(needle))),
    })).filter((g) => g.files.length || (!needle && (!onlyDeleted || !g.project.exists)));
  }, [c, q, onlyDeleted]);
  const toggle = (id: string) => setChosen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const run = async (body: { fileIds?: string[]; projectId?: string; targetProjectId?: string }, what: string) => {
    if (!(await confirmAction({ title: `${what} wiederherstellen?`, body: "Gelöschtes kommt mit alter ID zurück, Vorhandenes als Kopie „(Sicherung …)“. Sonst ändert sich nichts.", confirm: "Wiederherstellen" }))) return;
    setBusy(true);
    await attempt(async () => setDone(await api.restoreBackup(backup.name, body)), setError);
    setBusy(false);
  };

  return (
    <Modal title={`Wiederherstellen aus der Sicherung vom ${fmtDate(backup.createdAt)}`} onClose={onClose} wide>
      <ErrorNote error={error} />
      {done ? (
        <div className="restore-done">
          <Note intent="success">
            {done.project ? <>Projekt „{done.project.name}“ {done.project.recreated ? "wiederhergestellt" : "als Kopie angelegt"}. </> : null}
            {done.files.length} Datei(en) zurückgeholt, {done.rows["comments"] ?? 0} Kommentare, {done.rows["file_versions"] ?? 0} Versionen.
          </Note>
          <ul className="restore-list">
            {done.files.map((x) => <li key={x.id}><a href={`/file/${x.id}`} onClick={(e) => { e.preventDefault(); onClose(); navigate(`/file/${x.id}`); }}>{x.name}</a> {x.copy ? <Badge size="small" appearance="tint">Kopie</Badge> : <Badge size="small" appearance="tint" color="success">alte ID</Badge>}</li>)}
          </ul>
          <div className="buttons"><Button appearance="primary" onClick={onClose}>Fertig</Button></div>
        </div>
      ) : !c ? <Spinner label="Sicherung wird gelesen …" /> : (
        <>
          <div className="restore-filter">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Datei oder Projekt suchen" aria-label="Suchen" />
            <Checkbox checked={onlyDeleted} onChange={(e) => setOnlyDeleted(e.target.checked)} label="Nur gelöschte" />
          </div>
          <div className="restore-tree">
            {groups.map((g) => (
              <section key={g.project.id}>
                <header>
                  <strong>{g.project.name}</strong> <small className="muted">{g.org}</small>
                  {!g.project.exists && <Badge size="small" color="danger" appearance="tint">gelöscht</Badge>}
                  <Button size="small" appearance="subtle" disabled={busy} onClick={() => void run({ projectId: g.project.id }, `Projekt „${g.project.name}“`)}>
                    {g.project.exists ? "Ganzes Projekt als Kopie" : "Ganzes Projekt"}
                  </Button>
                </header>
                {g.files.map((x) => (
                  <Checkbox key={x.id} checked={chosen.has(x.id)} onChange={() => toggle(x.id)}
                    label={<span>{x.name} <small className="muted">Version {x.version}, {fmtDate(x.updatedAt)}</small> {!x.exists && <Badge size="small" color="danger" appearance="tint">gelöscht</Badge>}</span>} />
                ))}
              </section>
            ))}
            {!groups.length && <p className="muted">Nichts gefunden.</p>}
          </div>
          <div className="restore-actions">
            <Field label="Ziel" orientation="horizontal">
              <Select value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">bisheriges Projekt der Datei</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
            <Button appearance="primary" disabled={!chosen.size || busy} onClick={() => void run({ fileIds: [...chosen], ...(target ? { targetProjectId: target } : {}) }, `${chosen.size} Datei(en)`)}>
              {busy ? "Stellt wieder her …" : `${chosen.size || ""} Datei${chosen.size === 1 ? "" : "en"} wiederherstellen`}
            </Button>
          </div>
        </>
      )}
    </Modal>
  );
}
