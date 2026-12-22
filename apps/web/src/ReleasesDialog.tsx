/**
 * Projekt-Releases: benannte Stände über alle Dateien des Projekts (Version je Datei, bei Bibliotheken die
 * veröffentlichte Version) als Bezug für Entwicklung und Abnahme – mit Stand seither und Git-Tag.
 */
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Field, Input, Spinner, Switch, Textarea } from "@fluentui/react-components";
import { AddRegular, DeleteRegular, TagRegular } from "@fluentui/react-icons";
import { api, can, type Project, type Release, type ReleaseStatus } from "./api.ts";
import { navigate } from "./router.ts";
import { askText, attempt, confirmAction, ErrorNote, Modal, notify, relTime } from "./ui.tsx";

export function ReleasesDialog({ project, onClose }: { project: Project; onClose(): void }) {
  const [list, setList] = useState<Release[]>();
  const [open, setOpen] = useState<ReleaseStatus>();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string>();
  const canWrite = can(project.role, "editor");
  const canManage = can(project.role, "admin");

  const reload = useCallback(async () => { await attempt(async () => setList(await api.releases(project.id)), setError); }, [project.id]);
  useEffect(() => { void reload(); }, [reload]);
  const show = (id: string) => void attempt(async () => setOpen(await api.release(id)), setError);

  const remove = async (r: Release) => {
    if (!(await confirmAction({ title: `Release „${r.name}“ löschen?`, body: "Die Versionen der Dateien bleiben erhalten; nur der benannte Stand entfällt.", confirm: "Löschen", danger: true }))) return;
    if (await attempt(() => api.deleteRelease(r.id), setError)) { setOpen(undefined); notify(`Release „${r.name}“ gelöscht`); void reload(); }
  };
  const pushTag = async (r: Release) => {
    try { const t = await api.releaseTag(r.id); notify(`Tag ${t.tag} im Repository angelegt`, "success"); }
    catch (e) { setError((e as Error).message); }
  };
  const setTag = async (r: Release) => {
    const tag = await askText({ title: "Git-Tag", label: "Tag im Repository (leer = keiner)", value: r.gitTag ?? "" });
    if (tag === undefined) return;
    if (await attempt(() => api.updateRelease(r.id, { gitTag: tag.trim() || null }), setError)) { void reload(); show(r.id); }
  };

  return (
    <Modal title={`Releases · ${project.name}`} onClose={onClose} wide>
      <ErrorNote error={error} />
      <p className="muted small">Ein Release hält fest, welche Version jeder Datei zusammengehört (z. B. „Baukasten 2026.4“). Entwicklung und Abnahme beziehen sich darauf; was sich seither geändert hat, steht beim Release.</p>
      {creating
        ? <CreateRelease project={project} onDone={(r) => { setCreating(false); if (r) { void reload(); show(r.id); } }} />
        : canWrite && <Button icon={<AddRegular />} onClick={() => setCreating(true)}>Release anlegen</Button>}
      {!list ? <Spinner size="tiny" /> : list.length === 0 ? <p className="muted">Noch keine Releases.</p> : (
        <ul className="release-list" role="list">
          {list.map((r) => (
            <li key={r.id} className={open?.id === r.id ? "active" : ""}>
              <button type="button" className="release-head" onClick={() => (open?.id === r.id ? setOpen(undefined) : show(r.id))} aria-expanded={open?.id === r.id}>
                <strong>{r.name}</strong>
                {r.gitTag && <Badge size="small" appearance="outline" icon={<TagRegular />}>{r.gitTag}</Badge>}
                <small className="muted">{r.files.length} Dateien · {relTime(r.createdAt)}{r.createdBy ? ` · ${r.createdBy.name}` : ""}</small>
              </button>
              {open?.id === r.id && (
                <div className="release-body">
                  {open.description && <p className="pre-wrap">{open.description}</p>}
                  <table className="release-files">
                    <thead><tr><th>Datei</th><th>Im Release</th><th>Heute</th></tr></thead>
                    <tbody>
                      {open.current.map((c) => {
                        const f = open.files.find((x) => x.fileId === c.fileId)!;
                        return (
                          <tr key={c.fileId} className={c.changed ? "changed" : ""}>
                            <td>{c.deleted ? <span className="muted">{c.name} (gelöscht)</span> : <a href={`/file/${c.fileId}`} onClick={(e) => { e.preventDefault(); navigate(`/file/${c.fileId}`); }}>{c.name}</a>}</td>
                            <td>v{f.version}{f.library ? ` · Bibliothek v${f.library}` : ""}</td>
                            <td>{c.deleted ? "–" : <>v{c.version}{c.library ? ` · Bibliothek v${c.library}` : ""}</>}{c.changed && !c.deleted && <Badge size="small" color="warning" appearance="tint" className="ml-s">geändert</Badge>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <p className="muted small">{open.current.some((c) => c.changed) ? `${open.current.filter((c) => c.changed).length} Dateien seither geändert.` : "Seither unverändert."}</p>
                  <div className="row">
                    {canWrite && <Button size="small" icon={<TagRegular />} onClick={() => void setTag(open)}>Git-Tag …</Button>}
                    {canWrite && open.gitTag && <Button size="small" onClick={() => void pushTag(open)}>Tag im Repository anlegen</Button>}
                    {canManage && <Button size="small" appearance="subtle" icon={<DeleteRegular />} onClick={() => void remove(open)}>Löschen</Button>}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function CreateRelease({ project, onDone }: { project: Project; onDone(r?: Release): void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [gitTag, setGitTag] = useState("");
  const [saveLive, setSaveLive] = useState(true);
  const [createTag, setCreateTag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const submit = async () => {
    setBusy(true);
    let r: Release | undefined;
    await attempt(async () => { r = await api.createRelease(project.id, { name: name.trim(), ...(description.trim() ? { description: description.trim() } : {}), ...(gitTag.trim() ? { gitTag: gitTag.trim() } : {}), saveLive, ...(createTag && gitTag.trim() ? { createTag: true } : {}) }); }, setError);
    setBusy(false);
    if (r) {
      const t = (r as Release & { tag?: { tag: string }; tagError?: string });
      notify(t.tagError ? `Release „${r.name}“ angelegt – Tag fehlgeschlagen: ${t.tagError}` : `Release „${r.name}“ angelegt${t.tag ? ` · Tag ${t.tag.tag} im Repository` : ""}`, t.tagError ? "error" : "success");
      onDone(r);
    }
  };
  return (
    <form className="release-create" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void submit(); }}>
      <ErrorNote error={error} />
      <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} placeholder="z. B. 2026.4" autoFocus /></Field>
      <Field label="Beschreibung"><Textarea value={description} onChange={(_, d) => setDescription(d.value)} resize="vertical" placeholder="Was gehört dazu, was ist neu?" /></Field>
      <Field label="Git-Tag (optional)"><Input value={gitTag} onChange={(_, d) => setGitTag(d.value)} placeholder="v2026.4.0" /></Field>
      <Switch checked={saveLive} onChange={(_, d) => setSaveLive(d.checked)} label="Ungespeicherte Änderungen vorher als Version sichern" />
      {gitTag.trim() && <Switch checked={createTag} onChange={(_, d) => setCreateTag(d.checked)} label="Tag im verbundenen Repository anlegen (Standard-Branch)" />}
      <div className="row">
        <Button appearance="primary" type="submit" disabled={!name.trim() || busy}>{busy ? "Lege an …" : "Anlegen"}</Button>
        <Button onClick={() => onDone()} disabled={busy}>Abbrechen</Button>
      </div>
    </form>
  );
}
