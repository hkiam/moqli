/**
 * Versionsverlauf (Welle 13.1) als eigenes Panel rechts, unabhängig vom Arbeitsmodus (wie Figma UI3): Versionen
 * nach Tag gruppiert; ein Klick zeigt die Version schreibgeschützt auf der Fläche (Leiste `VersionBar`). Je Version
 * Umbenennen, Wiederherstellen (als neue Version) und „Als Kopie“ (neue Datei); dazu Änderungen zur vorigen Version
 * mit Bildvergleich, „Zwei Versionen vergleichen“ und eine neue Fassung aus einer .fig hochladen.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Select } from "@fluentui/react-components";
import { ArrowLeftRegular, ArrowUndoRegular, ArrowUploadRegular, ColumnDoubleCompareRegular, CopyRegular, EditRegular, EyeRegular, MoreHorizontalRegular } from "@fluentui/react-icons";
import { api, type ChangeSet, type FileMeta, type UploadProgress, type VersionInfo } from "./api.ts";
import { Changes, CompareDialog, type CompareFrame } from "./DevPanel.tsx";
import { navigate } from "./router.ts";
import { attempt, confirmAction, ErrorNote, notify, relTime } from "./ui.tsx";
import { UploadStatus } from "./UploadStatus.tsx";
import { groupByDay, versionLabel, versionTitle, visibleVersions } from "./versionlist.ts";

/** Wiederherstellen und „Als Kopie“ – gemeinsam für Panel und Leiste auf der Fläche */
export function useVersionActions(meta: FileMeta | undefined, onRestored: (version: number) => void) {
  const restore = useCallback(async (v: VersionInfo) => {
    if (!meta) return;
    const ok = await confirmAction({
      title: `${versionLabel(v)} wiederherstellen?`,
      body: `Der Stand von v${v.number} wird als neue Version v${meta.version + 1} gespeichert; alle bisherigen Versionen bleiben erhalten. Nicht gespeicherte Änderungen im Live-Stand werden verworfen.`,
      confirm: "Wiederherstellen",
    });
    if (!ok) return;
    try {
      const r = await api.restoreVersion(meta.id, v.number);
      onRestored(r.file.version);
      notify(`v${v.number} als Version ${r.file.version} wiederhergestellt`);
    } catch (e) { notify((e as Error).message, "error"); }
  }, [meta, onRestored]);
  const copy = useCallback(async (v: VersionInfo) => {
    if (!meta) return;
    try {
      const f = await api.copyVersion(meta.id, v.number);
      notify(`„${f.name}“ angelegt`, "success", { label: "Öffnen", onClick: () => navigate(`/file/${f.id}`) });
    } catch (e) { notify((e as Error).message, "error"); }
  }, [meta]);
  return { restore, copy };
}

interface Props {
  meta: FileMeta;
  /** Bearbeitungsrecht: Umbenennen, Wiederherstellen, Hochladen */
  canWrite: boolean;
  /** angemeldet: „Als Kopie“ (der Server prüft das Projektrecht) */
  canCopy: boolean;
  /** gerade auf der Fläche gezeigte Version (undefined = aktueller Stand) */
  viewing: number | undefined;
  /** Ändert sich bei Live-Ereignissen → neu laden */
  refreshKey: number;
  onView(v: VersionInfo | undefined): void;
  onRestore(v: VersionInfo): void;
  onCopy(v: VersionInfo): void;
  onZoomTo(id: string): void;
  /** neue Version hochgeladen (`imported`: aus einer .fig, mit neuem Importbericht) */
  onUploaded(imported?: boolean): void;
  /** Umbenannt: Leiste auf der Fläche nachführen */
  onRenamed?(v: VersionInfo): void;
}

export function VersionsPanel({ meta, canWrite, canCopy, viewing, refreshKey, onView, onRestore, onCopy, onZoomTo, onUploaded, onRenamed }: Props) {
  const [versions, setVersions] = useState<VersionInfo[]>();
  const [error, setError] = useState<string>();
  const [showAuto, setShowAuto] = useState(false);
  const [renaming, setRenaming] = useState<number>();
  /** aufgeklappte Änderungen zur vorigen Version */
  const [openV, setOpenV] = useState<number>();
  const [changes, setChanges] = useState<ChangeSet>();
  const [compare, setCompare] = useState<{ from: number; to: number; frame: CompareFrame }>();
  const reload = useCallback(() => { api.versions(meta.id).then(setVersions).catch((e: Error) => setError(e.message)); }, [meta.id]);
  useEffect(reload, [reload, refreshKey, meta.version]);
  useEffect(() => {
    setChanges(undefined);
    if (openV && openV > 1) api.changes(meta.id, openV - 1, openV).then(setChanges).catch((e: Error) => setError(e.message));
  }, [openV, meta.id]);

  const rename = async (v: VersionInfo, label: string) => {
    setRenaming(undefined);
    const next = label.trim() || null;
    if (next === v.label) return;
    await attempt(async () => {
      const r = await api.renameVersion(meta.id, v.number, next);
      setVersions((l) => l?.map((x) => (x.number === v.number ? { ...x, label: r.label } : x)));
      onRenamed?.({ ...v, label: r.label });
    }, setError);
  };

  if (!versions) return <div className="versions-panel"><ErrorNote error={error} /><p className="hint pad-s">Lade Versionen …</p></div>;
  const shown = visibleVersions(versions, { showAuto, current: meta.version, viewing });
  const autoCount = versions.filter((v) => v.auto).length;
  const current = viewing ?? meta.version;
  return (
    <div className="versions-panel">
      <ErrorNote error={error} />
      <p className="hint">Ein Klick zeigt die Version schreibgeschützt auf der Fläche. Versionen entstehen beim Speichern, automatisch nach einer Pause und beim Zusammenführen von Branches.</p>
      {autoCount > 0 && (
        <label className="row small muted auto-toggle">
          <input type="checkbox" checked={showAuto} onChange={(e) => setShowAuto(e.target.checked)} /> Automatische Stände zeigen ({autoCount})
        </label>
      )}
      {groupByDay(shown).map((g) => (
        <section key={g.title} className="version-group">
          <h3>{g.title}</h3>
          <ul className="version-list">
            {g.items.map((v) => {
              const isCurrent = v.number === meta.version;
              return (
                <li key={v.number} className={current === v.number ? "on" : ""}>
                  {renaming === v.number ? (
                    <RenameField value={v.label ?? ""} onDone={(label) => (label === undefined ? setRenaming(undefined) : void rename(v, label))} />
                  ) : (
                    <div className="version-row">
                      <button className="bare version-pick" aria-current={current === v.number ? "true" : undefined}
                        title={isCurrent ? "Aktuellen Stand zeigen" : `v${v.number} schreibgeschützt ansehen`}
                        onClick={() => onView(isCurrent ? undefined : v)}>
                        <span className="version-name"><strong>{versionTitle(v, meta.version)}</strong>{isCurrent && <Badge appearance="tint" color="brand" size="small">aktuell</Badge>}</span>
                        <small className="muted">v{v.number} · {v.createdBy?.name ?? "Import"} · {relTime(v.createdAt)}</small>
                      </button>
                      <Menu>
                        <MenuTrigger disableButtonEnhancement>
                          <Button size="small" appearance="subtle" icon={<MoreHorizontalRegular />} aria-label={`Aktionen für v${v.number}`} />
                        </MenuTrigger>
                        <MenuPopover>
                          <MenuList>
                            {!isCurrent && viewing !== v.number && <MenuItem icon={<EyeRegular />} onClick={() => onView(v)}>Ansehen</MenuItem>}
                            {viewing === v.number && <MenuItem icon={<ArrowLeftRegular />} onClick={() => onView(undefined)}>Zurück zum aktuellen Stand</MenuItem>}
                            {canWrite && <MenuItem icon={<EditRegular />} onClick={() => setRenaming(v.number)}>{v.label ? "Umbenennen" : "Benennen"}</MenuItem>}
                            {canWrite && !isCurrent && <MenuItem icon={<ArrowUndoRegular />} onClick={() => onRestore(v)}>Diese Version wiederherstellen</MenuItem>}
                            {canCopy && <MenuItem icon={<CopyRegular />} onClick={() => onCopy(v)}>Als Kopie</MenuItem>}
                            {v.number > 1 && <MenuItem icon={<ColumnDoubleCompareRegular />} onClick={() => setOpenV(openV === v.number ? undefined : v.number)}>{openV === v.number ? "Änderungen ausblenden" : "Änderungen zur vorigen Version"}</MenuItem>}
                          </MenuList>
                        </MenuPopover>
                      </Menu>
                    </div>
                  )}
                  {openV === v.number && (changes ? <Changes c={changes} onZoomTo={isCurrent && !viewing ? onZoomTo : undefined} onCompare={(frame) => setCompare({ from: v.number - 1, to: v.number, frame })} /> : <p className="hint">Vergleiche …</p>)}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <ComparePair meta={meta} versions={versions} onZoomTo={onZoomTo} onCompare={setCompare} setError={setError} />
      {canWrite && <UploadVersion meta={meta} onUploaded={(imported) => { reload(); onUploaded(imported); }} setError={setError} />}
      {compare && <CompareDialog fileId={meta.id} {...compare} onClose={() => setCompare(undefined)} />}
    </div>
  );
}

function RenameField({ value, onDone }: { value: string; onDone(label: string | undefined): void }) {
  const [text, setText] = useState(value);
  const done = useRef(false);
  const finish = (v: string | undefined) => { if (done.current) return; done.current = true; onDone(v); };
  return (
    <Input size="small" className="version-rename" autoFocus value={text} maxLength={200} placeholder="Bezeichnung der Version" aria-label="Bezeichnung der Version"
      onChange={(_, d) => setText(d.value)} onBlur={() => finish(text)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.nativeEvent.isComposing) finish(text);
        else if (e.key === "Escape") finish(undefined);
      }} />
  );
}

/** Freier Vergleich zweier beliebiger Versionen */
function ComparePair({ meta, versions, onZoomTo, onCompare, setError }: {
  meta: FileMeta; versions: VersionInfo[]; onZoomTo(id: string): void; onCompare(c: { from: number; to: number; frame: CompareFrame }): void; setError(e: string | undefined): void;
}) {
  const [pair, setPair] = useState<{ from: number; to: number }>();
  const [pairChanges, setPairChanges] = useState<ChangeSet>();
  useEffect(() => {
    setPairChanges(undefined);
    if (pair && pair.from !== pair.to) api.changes(meta.id, Math.min(pair.from, pair.to), Math.max(pair.from, pair.to)).then(setPairChanges).catch((e: Error) => setError(e.message));
  }, [pair, meta.id, setError]);
  if (versions.length < 2) return null;
  if (!pair) return (
    <Button size="small" appearance="subtle" icon={<ColumnDoubleCompareRegular />}
      onClick={() => setPair({ from: versions.find((v) => v.number < meta.version && !v.auto)?.number ?? meta.version - 1, to: meta.version })}>Zwei Versionen vergleichen</Button>
  );
  return (
    <div className="version-pair">
      <div className="row-form">
        <Select size="small" value={String(pair.from)} onChange={(_, d) => setPair({ ...pair, from: Number(d.value) })} aria-label="Ältere Version">
          {versions.map((v) => <option key={v.number} value={v.number}>{versionLabel(v)}</option>)}
        </Select>
        <span>↔</span>
        <Select size="small" value={String(pair.to)} onChange={(_, d) => setPair({ ...pair, to: Number(d.value) })} aria-label="Neuere Version">
          {versions.map((v) => <option key={v.number} value={v.number}>{versionLabel(v)}</option>)}
        </Select>
        <Button size="small" appearance="subtle" onClick={() => setPair(undefined)}>Schließen</Button>
      </div>
      {pair.from === pair.to ? <p className="hint">Zwei verschiedene Versionen wählen.</p>
        : pairChanges ? <Changes c={pairChanges} onZoomTo={pairChanges.to === meta.version ? onZoomTo : undefined} onCompare={(frame) => onCompare({ from: pairChanges.from, to: pairChanges.to, frame })} />
        : <p className="hint">Vergleiche …</p>}
    </div>
  );
}

/** Neue Fassung derselben Figma-Datei hochladen */
function UploadVersion({ meta, onUploaded, setError }: { meta: FileMeta; onUploaded(imported?: boolean): void; setError(e: string | undefined): void }) {
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [upload, setUpload] = useState<{ name: string; bytes: number; progress?: UploadProgress }>();
  const input = useRef<HTMLInputElement>(null);
  const send = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setUpload({ name: f.name, bytes: f.size });
    await attempt(async () => {
      const r = await api.uploadVersion(meta.id, f, label || undefined, (progress) => setUpload((cur) => cur && { ...cur, progress }));
      setLabel(""); onUploaded(true); notify(`Version ${r.file.version} hochgeladen`);
    }, setError);
    setUpload(undefined);
    setBusy(false);
  };
  return (
    <section className="version-upload">
      <h3>Neue Fassung aus Figma</h3>
      <div className="row-form">
        <Input size="small" className="grow" placeholder="Bezeichnung (optional)" aria-label="Bezeichnung der neuen Version" value={label} onChange={(_, d) => setLabel(d.value)} onKeyDown={(e) => e.stopPropagation()} />
        <Button size="small" icon={<ArrowUploadRegular />} disabled={busy} onClick={() => input.current?.click()} title="Neue Fassung derselben Figma-Datei hochladen">{busy ? "Lade …" : "Hochladen"}</Button>
        <input ref={input} type="file" accept=".fig" hidden onChange={(e) => { void send(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      {upload && <UploadStatus label={`„${upload.name}“`} bytes={upload.bytes} progress={upload.progress} />}
    </section>
  );
}

/** Leiste über der Fläche, solange eine frühere Version gezeigt wird (Esc kehrt zurück) */
export function VersionBar({ version, canWrite, canCopy, onBack, onRestore, onCopy }: {
  version: VersionInfo; canWrite: boolean; canCopy: boolean; onBack(): void; onRestore(): void; onCopy(): void;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, [contenteditable=true], [role=dialog], [role=menu]"))) return;
      onBack();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onBack]);
  return (
    <div className="version-bar" role="status">
      <span className="version-bar-title"><strong>v{version.number}</strong>{version.label ? ` – ${version.label}` : version.auto ? " – automatisch gespeichert" : ""}
        <small className="muted"> · {version.createdBy?.name ?? "Import"} · {relTime(version.createdAt)} · schreibgeschützt</small></span>
      <Button size="small" appearance="primary" icon={<ArrowLeftRegular />} onClick={onBack}>Zurück zum aktuellen Stand</Button>
      {canWrite && <Button size="small" icon={<ArrowUndoRegular />} onClick={onRestore}>Wiederherstellen</Button>}
      {canCopy && <Button size="small" icon={<CopyRegular />} onClick={onCopy}>Als Kopie</Button>}
    </div>
  );
}
