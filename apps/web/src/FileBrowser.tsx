/**
 * Dateikarten der Startseite (Welle 11.3): Raster oder Liste, Sortierung nach Name, Geändert und Erstellt, Filter nach
 * Typ, Mehrfachauswahl (Klick, ⌘-Klick, ⇧-Klick, ⌘A, Esc) und Verschieben per Ziehen auf ein Projekt der Seitenleiste.
 * Wie in Figma: Klick wählt, Doppelklick (oder Enter) öffnet. Leere Vorschauen zeigen den Namen der ersten Seite.
 * Logik in `filebrowser.ts`.
 */
import { useEffect, useMemo, useState } from "react";
import { Button, Field, Input, Menu, MenuDivider, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Select, ToggleButton, Tooltip, type MenuProps } from "@fluentui/react-components";
import {
  ArrowDownloadRegular, ArrowSortRegular, DocumentCopyRegular, DocumentDismissRegular, CopyRegular, DeleteRegular, DismissRegular, EditRegular, FilterRegular, FolderArrowRightRegular, GridRegular,
  LibraryRegular, LinkRegular, LockClosedRegular, LockOpenRegular, MoreHorizontalRegular, OpenRegular, RenameRegular, StarFilled, StarOffRegular, StarRegular,
  TextBulletListLtrRegular, WindowNewRegular,
} from "@fluentui/react-icons";
import { api, ApiError, can, type FileMeta, type Project } from "./api.ts";
import { openContextMenu, type MenuEntry } from "./ContextMenu.tsx";
import {
  clickSelect, defaultDir, DRAG_TYPE, dragIds, filterFiles, knownEmpty, parsePrefs, previewLabel, pruneSelection, SORT_LABEL, sortFiles, TYPE_LABEL,
  type BrowserPrefs, type SortKey, type TypeFilter,
} from "./filebrowser.ts";
import { navigate } from "./router.ts";
import { useSession } from "./session.tsx";
import { attempt, confirmAction, ErrorNote, Modal, notify, relTime } from "./ui.tsx";
import "./browser.css";

const PREFS_KEY = "moqli.browser";
/** Andere Ansichten (z. B. Seitenleiste nach dem Ablegen) melden geänderte Dateien */
export const FILES_CHANGED = "moqli:files-changed";
/** Dateizahlen der Projekte haben sich geändert (Seitenleiste lädt neu) */
export const PROJECTS_CHANGED = "moqli:projects-changed";

function loadPrefs(): BrowserPrefs {
  try { return parsePrefs(localStorage.getItem(PREFS_KEY)); } catch { return parsePrefs(null); }
}

export function download(url: string) {
  const a = document.createElement("a");
  a.href = url; a.download = ""; document.body.append(a); a.click(); a.remove();
}

/** Dateien auf ein Projekt verschieben (Ziehen auf die Seitenleiste, Dialog); meldet Ergebnis und Fehler */
export async function moveFiles(ids: string[], projectId: string, projectName: string): Promise<number> {
  let moved = 0;
  const errors: string[] = [];
  for (const id of ids) {
    try { await api.updateFile(id, { projectId }); moved++; } catch (e) { errors.push((e as Error).message); }
  }
  if (moved) notify(`${moved === 1 ? "1 Datei" : `${moved} Dateien`} nach „${projectName}“ verschoben`);
  if (errors.length) notify(errors[0]!, "error");
  window.dispatchEvent(new Event(FILES_CHANGED));
  return moved;
}

/** Ablegen von Dateikarten auf einem Ziel (Projekt der Seitenleiste) */
export function dropTarget(project: Pick<Project, "id" | "name" | "role">, onDone?: () => void) {
  const ok = can(project.role, "editor");
  return {
    onDragOver: (e: React.DragEvent) => { if (ok && e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; e.currentTarget.classList.add("drop-target"); } },
    onDragLeave: (e: React.DragEvent) => e.currentTarget.classList.remove("drop-target"),
    onDrop: (e: React.DragEvent) => {
      e.currentTarget.classList.remove("drop-target");
      const raw = e.dataTransfer.getData(DRAG_TYPE);
      if (!ok || !raw) return;
      e.preventDefault();
      const ids = (JSON.parse(raw) as { id: string; projectId: string }[]).filter((x) => x.projectId !== project.id).map((x) => x.id);
      if (ids.length) void moveFiles(ids, project.id, project.name).then(() => onDone?.());
    },
  };
}

/** Datei in den Papierkorb; bei verwendeter Bibliothek nachfragen */
export async function trashFile(f: { id: string; name: string }): Promise<boolean> {
  try {
    await api.deleteFile(f.id);
  } catch (e) {
    if (!(e instanceof ApiError && e.code === "library-in-use")) { notify((e as Error).message, "error"); return false; }
    if (!(await confirmAction({ title: "Bibliothek wird verwendet", body: `${e.message} Trotzdem löschen?`, confirm: "Trotzdem löschen", danger: true }))) return false;
    try { await api.deleteFile(f.id, true); } catch (e2) { notify((e2 as Error).message, "error"); return false; }
  }
  notify(`„${f.name}“ liegt im Papierkorb`);
  return true;
}

/** Vorschaubild oder – bei leerer Datei bzw. fehlendem Bild – der Name der ersten Seite */
function Preview({ f }: { f: FileMeta }) {
  const [failed, setFailed] = useState(false);
  if (failed || knownEmpty(f)) return <div className="thumb-empty" aria-hidden><span>{previewLabel(f)}</span></div>;
  return <img src={api.thumbnailUrl(f.id, `${f.version}-${f.cover?.nodeId ?? f.cover?.pageId ?? ""}`)} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} />;
}

export function FileGrid({ files, showProject, canWrite, onChanged }: { files: FileMeta[]; showProject?: boolean; canWrite?: boolean; onChanged(): void }) {
  const [prefs, setPrefsState] = useState<BrowserPrefs>(loadPrefs);
  const setPrefs = (p: Partial<BrowserPrefs>) => setPrefsState((cur) => {
    const next = { ...cur, ...p };
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* ohne Speicher nur für diese Sitzung */ }
    return next;
  });
  const { org } = useSession();
  const orgAdmin = org?.role === "owner" || org?.role === "admin";
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string>();
  const [renaming, setRenaming] = useState<FileMeta>();
  const [moving, setMoving] = useState<FileMeta[]>();

  const shown = useMemo(() => sortFiles(filterFiles(files, prefs.type), prefs.sort, prefs.dir), [files, prefs.type, prefs.sort, prefs.dir]);
  const order = shown.map((f) => f.id);
  const selected = shown.filter((f) => sel.has(f.id));
  useEffect(() => { setSel((s) => (s.size ? pruneSelection(s, order) : s)); }, [order.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  // nach Ablegen auf der Seitenleiste neu laden
  useEffect(() => {
    const on = () => onChanged();
    window.addEventListener(FILES_CHANGED, on);
    return () => window.removeEventListener(FILES_CHANGED, on);
  }, [onChanged]);

  // ⌘A wählt alle, Esc hebt die Auswahl auf (nicht in Eingabefeldern und Dialogen)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [role=dialog], [role=menu]")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a" && shown.length) { e.preventDefault(); setSel(new Set(order)); }
      else if (e.key === "Escape" && sel.size) setSel(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const changed = () => { onChanged(); window.dispatchEvent(new Event(PROJECTS_CHANGED)); };
  const writableOf = (f: FileMeta) => canWrite ?? can(f.role, "editor");
  const remove = async (list: FileMeta[]) => {
    const deletable = list.filter((f) => writableOf(f) && !f.protected);
    if (!deletable.length) { notify("Keine der gewählten Dateien lässt sich löschen (geschützt oder ohne Bearbeitungsrecht).", "error"); return; }
    const one = deletable.length === 1 ? deletable[0]! : undefined;
    const ok = await confirmAction({
      title: one ? `„${one.name}“ löschen?` : `${deletable.length} Dateien löschen?`,
      body: `${one ? "Die Datei kommt" : "Die Dateien kommen"} in den Papierkorb und ${one ? "lässt" : "lassen"} sich dort bis zum Ablauf der Frist wiederherstellen.${deletable.length < list.length ? ` ${list.length - deletable.length} geschützte bzw. nicht bearbeitbare bleiben.` : ""}`,
      confirm: "In den Papierkorb", danger: true,
    });
    if (!ok) return;
    for (const f of deletable) await trashFile(f);
    setSel(new Set());
    changed();
  };
  const duplicate = async (list: FileMeta[]) => {
    const copies: FileMeta[] = [];
    for (const f of list) {
      try { copies.push(await api.duplicateFile(f.id)); } catch (e) { notify(`„${f.name}“: ${(e as Error).message}`, "error"); }
    }
    const c = copies[0];
    if (c) notify(copies.length > 1 ? `${copies.length} Kopien angelegt` : c.projectId === list[0]!.projectId ? `„${c.name}“ angelegt` : `„${c.name}“ liegt in deinen Entwürfen`, "success", copies.length === 1 ? { label: "Öffnen", onClick: () => navigate(`/file/${c.id}`) } : undefined);
    if (copies.length) changed();
  };
  const star = async (f: FileMeta) => {
    const on = !f.favorite;
    if (await attempt(() => api.setFavorite(f.id, on), (e) => e && notify(e, "error"))) { notify(on ? `„${f.name}“ ist ein Favorit` : `„${f.name}“ aus den Favoriten entfernt`); changed(); }
  };
  const copyLink = (list: FileMeta[]) => void navigator.clipboard.writeText(list.map((f) => `${location.origin}/file/${f.id}`).join("\n")).then(() => notify(list.length > 1 ? `${list.length} Links kopiert` : "Link kopiert"));
  /** Eigene Datei als Vorlage anbieten bzw. zurückziehen (Welle 11.4) */
  const template = async (f: FileMeta, scope: "user" | "org" | null) => {
    const ok = await attempt(() => (scope ? api.setTemplate(f.id, scope) : api.removeTemplate(f.id)), (e) => e && notify(e, "error"));
    if (!ok) return;
    notify(scope === "org" ? `„${f.name}“ ist eine Vorlage für die Organisation („Neue Datei“)` : scope ? `„${f.name}“ ist eine Vorlage für dich („Neue Datei“)` : `Vorlage „${f.name}“ zurückgezogen`);
    changed();
  };
  const protect = async (f: FileMeta, on: boolean) => {
    if (await attempt(() => api.updateFile(f.id, { protected: on }), (e) => e && notify(e, "error"))) { notify(on ? `„${f.name}“ ist geschützt` : `Schutz für „${f.name}“ aufgehoben`); changed(); }
  };

  /** Menü einer Datei; bei Mehrfachauswahl (Datei gehört dazu) die Befehle für alle */
  const menu = (f: FileMeta): MenuEntry[] => {
    const multi = sel.has(f.id) && selected.length > 1 ? selected : undefined;
    if (multi) {
      const writable = multi.filter(writableOf);
      return [
        { header: `${multi.length} Dateien` },
        { label: "Links kopieren", icon: <LinkRegular />, onClick: () => copyLink(multi) },
        { label: "Duplizieren", icon: <CopyRegular />, onClick: () => void duplicate(multi) },
        writable.length > 0 && { label: "Verschieben …", icon: <FolderArrowRightRegular />, onClick: () => setMoving(writable) },
        "-",
        writable.length > 0 && { label: "Löschen …", icon: <DeleteRegular />, danger: true, onClick: () => void remove(multi) },
      ];
    }
    const writable = writableOf(f);
    return [
      { header: f.name },
      { label: "Öffnen", icon: <OpenRegular />, onClick: () => navigate(`/file/${f.id}`) },
      writable && { label: "Bearbeiten", icon: <EditRegular />, onClick: () => navigate(`/file/${f.id}?edit=1`) },
      { label: "In neuem Tab öffnen", icon: <WindowNewRegular />, onClick: () => window.open(`/file/${f.id}`, "_blank", "noopener") },
      { label: "Link kopieren", icon: <LinkRegular />, onClick: () => copyLink([f]) },
      { label: f.favorite ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen", icon: f.favorite ? <StarOffRegular /> : <StarRegular />, onClick: () => void star(f) },
      "-",
      { label: "Duplizieren", icon: <CopyRegular />, onClick: () => void duplicate([f]) },
      writable && { label: "Umbenennen …", icon: <RenameRegular />, onClick: () => setRenaming(f) },
      writable && { label: "Verschieben …", icon: <FolderArrowRightRegular />, onClick: () => setMoving([f]) },
      writable && { label: "Exportieren", icon: <ArrowDownloadRegular />, items: [
        { label: "Als .moqli-Datei", onClick: () => download(api.exportUrl(f.id)) },
        { label: "Für Figma (Plugin)", onClick: () => download(api.figmaExportUrl(f.id)) },
      ] },
      writable && (f.template
        ? { label: f.template === "org" ? "Vorlage der Organisation zurückziehen" : "Vorlage zurückziehen", icon: <DocumentDismissRegular />, onClick: () => void template(f, null) }
        : { label: "Als Vorlage anbieten", icon: <DocumentCopyRegular />, items: [
          { label: "Nur für mich", onClick: () => void template(f, "user") },
          { label: "Für die ganze Organisation", disabled: !can(f.role, "admin") && !orgAdmin, onClick: () => void template(f, "org") },
        ] }),
      can(f.role, "admin") && { label: f.protected ? "Schutz aufheben" : "Vor Löschen schützen", icon: f.protected ? <LockOpenRegular /> : <LockClosedRegular />, onClick: () => void protect(f, !f.protected) },
      "-",
      writable && !f.protected && { label: "Löschen …", icon: <DeleteRegular />, danger: true, onClick: () => void remove([f]) },
    ];
  };

  const pick = (f: FileMeta, e: React.MouseEvent) => {
    const r = clickSelect(sel, anchor, f.id, order, { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey });
    setSel(r.sel); setAnchor(r.anchor);
  };
  /** Gemeinsame Eigenschaften von Karte und Listenzeile */
  const itemProps = (f: FileMeta) => ({
    "aria-label": f.name, "aria-selected": sel.has(f.id), role: "option" as const, tabIndex: 0, draggable: true,
    onClick: (e: React.MouseEvent) => pick(f, e),
    onDoubleClick: () => navigate(`/file/${f.id}`),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter") { e.preventDefault(); navigate(`/file/${f.id}`); }
      else if (e.key === " ") { e.preventDefault(); const r = clickSelect(sel, anchor, f.id, order, { meta: true }); setSel(r.sel); setAnchor(r.anchor); }
    },
    onContextMenu: (e: React.MouseEvent) => { if (!sel.has(f.id)) { setSel(new Set([f.id])); setAnchor(f.id); } openContextMenu(e, menu(f)); },
    onDragStart: (e: React.DragEvent) => {
      const ids = dragIds(sel, f.id);
      if (!sel.has(f.id)) { setSel(new Set([f.id])); setAnchor(f.id); }
      const byId = new Map(files.map((x) => [x.id, x]));
      e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids.map((id) => ({ id, projectId: byId.get(id)?.projectId }))));
      e.dataTransfer.setData("text/uri-list", ids.map((id) => `${location.origin}/file/${id}`).join("\n"));
      e.dataTransfer.effectAllowed = "copyMove";
      document.body.classList.add("dragging-files");
    },
    onDragEnd: () => document.body.classList.remove("dragging-files"),
  });
  const starButton = (f: FileMeta) => (
    <Tooltip content={f.favorite ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen"} relationship="label">
      <button type="button" className={`card-star${f.favorite ? " on" : ""}`} aria-pressed={!!f.favorite}
        onClick={(e) => { e.stopPropagation(); void star(f); }} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        {f.favorite ? <StarFilled /> : <StarRegular />}
      </button>
    </Tooltip>
  );
  const moreButton = (f: FileMeta) => (
    <Button size="small" icon={<MoreHorizontalRegular />} aria-label={`Aktionen für ${f.name}`}
      onClick={(e) => { e.stopPropagation(); if (!sel.has(f.id)) { setSel(new Set([f.id])); setAnchor(f.id); } const r = e.currentTarget.getBoundingClientRect(); openContextMenu({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => e.preventDefault() }, menu(f)); }}
      onDoubleClick={(e) => e.stopPropagation()} />
  );
  const sortChecked: MenuProps["checkedValues"] = { sort: [prefs.sort], dir: [prefs.dir] };

  return (
    <>
      {files.length > 0 && (
        <div className="browser-bar" role="toolbar" aria-label="Ansicht">
          {selected.length > 0 ? (
            <div className="browser-selection">
              <strong>{selected.length === 1 ? "1 Datei ausgewählt" : `${selected.length} Dateien ausgewählt`}</strong>
              <Button size="small" icon={<LinkRegular />} onClick={() => copyLink(selected)}>Link{selected.length > 1 ? "s" : ""} kopieren</Button>
              <Button size="small" icon={<CopyRegular />} onClick={() => void duplicate(selected)}>Duplizieren</Button>
              {selected.some(writableOf) && <Button size="small" icon={<FolderArrowRightRegular />} onClick={() => setMoving(selected.filter(writableOf))}>Verschieben …</Button>}
              {selected.some(writableOf) && <Button size="small" icon={<DeleteRegular />} onClick={() => void remove(selected)}>Löschen …</Button>}
              <Tooltip content="Auswahl aufheben (Esc)" relationship="label"><Button size="small" appearance="subtle" icon={<DismissRegular />} onClick={() => setSel(new Set())} /></Tooltip>
            </div>
          ) : <span className="muted small">{shown.length === files.length ? `${files.length} ${files.length === 1 ? "Datei" : "Dateien"}` : `${shown.length} von ${files.length} Dateien`} · Doppelklick öffnet</span>}
          <div className="spacer" />
          <FilterRegular className="muted" aria-hidden />
          <Select size="small" className="browser-filter" value={prefs.type} aria-label="Typ filtern" onChange={(_, d) => setPrefs({ type: d.value as TypeFilter })}>
            {(Object.keys(TYPE_LABEL) as TypeFilter[]).map((k) => <option key={k} value={k}>{TYPE_LABEL[k]}</option>)}
          </Select>
          <Menu checkedValues={sortChecked} onCheckedValueChange={(_, d) => {
            if (d.name === "sort") { const k = d.checkedItems[0] as SortKey; setPrefs({ sort: k, dir: defaultDir(k) }); } else setPrefs({ dir: d.checkedItems[0] as BrowserPrefs["dir"] });
          }}>
            <MenuTrigger disableButtonEnhancement>
              <Button size="small" appearance="subtle" icon={<ArrowSortRegular />}>{SORT_LABEL[prefs.sort]}</Button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => <MenuItemRadio key={k} name="sort" value={k}>{SORT_LABEL[k]}</MenuItemRadio>)}
                <MenuDivider />
                <MenuItemRadio name="dir" value={prefs.sort === "name" ? "asc" : "desc"}>{prefs.sort === "name" ? "A–Z" : "Neueste zuerst"}</MenuItemRadio>
                <MenuItemRadio name="dir" value={prefs.sort === "name" ? "desc" : "asc"}>{prefs.sort === "name" ? "Z–A" : "Älteste zuerst"}</MenuItemRadio>
              </MenuList>
            </MenuPopover>
          </Menu>
          <div className="browser-view" role="radiogroup" aria-label="Darstellung">
            <Tooltip content="Raster" relationship="label"><ToggleButton size="small" appearance="subtle" role="radio" aria-checked={prefs.view === "grid"} checked={prefs.view === "grid"} icon={<GridRegular />} onClick={() => setPrefs({ view: "grid" })} /></Tooltip>
            <Tooltip content="Liste" relationship="label"><ToggleButton size="small" appearance="subtle" role="radio" aria-checked={prefs.view === "list"} checked={prefs.view === "list"} icon={<TextBulletListLtrRegular />} onClick={() => setPrefs({ view: "list" })} /></Tooltip>
          </div>
        </div>
      )}
      {files.length > 0 && !shown.length && <p className="muted">Keine Dateien vom Typ „{TYPE_LABEL[prefs.type]}“.</p>}
      <div role="listbox" aria-multiselectable="true" aria-label="Dateien" className={prefs.view === "list" ? `file-list${showProject ? " with-project" : ""}` : "grid"}
        onClick={(e) => { if (e.target === e.currentTarget) setSel(new Set()); }}>
        {prefs.view === "list" && shown.length > 0 && (
          <div className="file-row file-head" role="presentation">
            <span />
            {(["name", "updated", "created"] as SortKey[]).map((k) => (
              <button key={k} type="button" className={`file-col-${k}${prefs.sort === k ? " sorted" : ""}`}
                onClick={() => setPrefs(prefs.sort === k ? { dir: prefs.dir === "asc" ? "desc" : "asc" } : { sort: k, dir: defaultDir(k) })}>
                {k === "updated" ? "Geändert" : SORT_LABEL[k]}{prefs.sort === k ? (prefs.dir === "asc" ? " ↑" : " ↓") : ""}
              </button>
            ))}
            {showProject && <span className="file-col-project">Projekt</span>}
            <span />
          </div>
        )}
        {shown.map((f) => prefs.view === "list" ? (
          <div key={f.id} className={`file-row${sel.has(f.id) ? " selected" : ""}`} {...itemProps(f)}>
            <span className="file-mini"><Preview f={f} /></span>
            <span className="file-col-name truncate" title={f.name}>
              {f.protected && <LockClosedRegular className="protected-icon" aria-label="Geschützt" />}
              {f.library && <LibraryRegular className="protected-icon" aria-label="Bibliothek" />}
              {f.name}
            </span>
            <span className="file-col-updated muted">{relTime(f.updatedAt)}</span>
            <span className="file-col-created muted">{new Date(f.createdAt).toLocaleDateString("de-DE")}{f.createdBy ? ` · ${f.createdBy.name}` : ""}</span>
            {showProject && <span className="file-col-project muted truncate">{typeof f.project === "string" ? f.project : ""}</span>}
            <span className="file-row-actions" onClick={(e) => e.stopPropagation()}>{starButton(f)}{moreButton(f)}</span>
          </div>
        ) : (
          <article key={f.id} className={`card${sel.has(f.id) ? " selected" : ""}`} {...itemProps(f)}>
            <div className="thumb"><Preview f={f} /></div>
            <div className="meta">
              <strong title={f.name}>{f.protected && <LockClosedRegular className="protected-icon" aria-label="Geschützt" />}{f.library && <LibraryRegular className="protected-icon" aria-label="Bibliothek" />}{f.name}</strong>
              {showProject && typeof f.project === "string" && <small>{f.project}</small>}
              {f.template && <small className="template-badge">{f.template === "org" ? "Vorlage der Organisation" : "Meine Vorlage"}</small>}
              <small>{f.pages.filter((p) => !p.internal).length} Seiten · {f.stats.nodes.toLocaleString("de-DE")} Ebenen{f.version > 1 ? ` · v${f.version}` : ""}</small>
              <small>{f.createdBy ? `${f.createdBy.name} · ` : ""}{relTime(f.updatedAt)}</small>
            </div>
            {starButton(f)}
            <div className="card-actions" onClick={(e) => e.stopPropagation()}>{moreButton(f)}</div>
          </article>
        ))}
      </div>
      {renaming && <RenameDialog file={renaming} onClose={() => setRenaming(undefined)} onSaved={() => { setRenaming(undefined); changed(); }} />}
      {moving && <MoveDialog files={moving} onClose={() => setMoving(undefined)} onSaved={() => { setMoving(undefined); setSel(new Set()); changed(); }} />}
    </>
  );
}

function RenameDialog({ file, onClose, onSaved }: { file: FileMeta; onClose(): void; onSaved(): void }) {
  const [name, setName] = useState(file.name);
  const [error, setError] = useState<string>();
  return (
    <Modal title="Datei umbenennen" onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await attempt(() => api.updateFile(file.id, { name }), setError)) onSaved(); }}>
        <ErrorNote error={error} />
        <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
        <div className="buttons"><Button onClick={onClose}>Abbrechen</Button><Button appearance="primary" type="submit">Speichern</Button></div>
      </form>
    </Modal>
  );
}

function MoveDialog({ files, onClose, onSaved }: { files: FileMeta[]; onClose(): void; onSaved(): void }) {
  const { org } = useSession();
  const [projects, setProjects] = useState<Project[]>([]);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const from = new Set(files.map((f) => f.projectId));
  useEffect(() => { if (org) api.projects(org.id).then((p) => setProjects(p.filter((x) => can(x.role, "editor") && !(from.size === 1 && from.has(x.id))))).catch(() => {}); }, [org]); // eslint-disable-line react-hooks/exhaustive-deps
  const title = files.length === 1 ? `„${files[0]!.name}“ verschieben` : `${files.length} Dateien verschieben`;
  return (
    <Modal title={title} onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        const p = projects.find((x) => x.id === target);
        if (!p) return;
        setBusy(true);
        const moved = await moveFiles(files.filter((f) => f.projectId !== p.id).map((f) => f.id), p.id, p.draft ? "Entwürfe" : p.name);
        setBusy(false);
        if (moved) onSaved();
      }}>
        {projects.length === 0 ? <p className="muted">Kein anderes Projekt, in dem du Dateien ablegen darfst.</p> : (
          <Field label="Ziel-Projekt" required>
            <Select value={target} onChange={(_, d) => setTarget(d.value)}>
              <option value="">Bitte wählen</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.draft ? "Entwürfe" : p.name}</option>)}
            </Select>
          </Field>
        )}
        <p className="muted small">Tipp: Dateien lassen sich auch auf ein Projekt in der Seitenleiste ziehen.</p>
        <div className="buttons"><Button onClick={onClose}>Abbrechen</Button><Button appearance="primary" type="submit" disabled={!target || busy}>Verschieben</Button></div>
      </form>
    </Modal>
  );
}
