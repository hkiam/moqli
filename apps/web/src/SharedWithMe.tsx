/**
 * Startseite › „Mit mir geteilt“ (Welle 17.2, wie Figma „Shared with me“): Dateien und Projekte, zu denen ich
 * ausdrücklich eingeladen wurde – nicht, was die ganze Organisation sieht. Liste mit Name, geteilt von, geteilt am und
 * Rolle; Sortieren per Spaltenkopf, Filter nach Art, Suche. Klick wählt, Doppelklick (oder Enter) öffnet.
 * Logik in `sharedlist.ts`.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Input, Select, Spinner, Tooltip } from "@fluentui/react-components";
import { DismissRegular, FolderRegular, LinkRegular, MoreHorizontalRegular, OpenRegular, PeopleRegular, SearchRegular, StarFilled, StarOffRegular, StarRegular, WindowNewRegular } from "@fluentui/react-icons";
import { api, ROLE_LABEL, type SharedItem } from "./api.ts";
import { openContextMenu, type MenuEntry } from "./ContextMenu.tsx";
import { knownEmpty, previewLabel } from "./filebrowser.ts";
import { Shell } from "./Home.tsx";
import { navigate } from "./router.ts";
import { parseSharedPrefs, searchShared, SHARED_KIND_LABEL, SHARED_SORT_LABEL, sharedByText, sharedDefaultDir, sortShared, type SharedKind, type SharedPrefs, type SharedSort } from "./sharedlist.ts";
import { ErrorNote, notify, relTime } from "./ui.tsx";
import "./browser.css";
import "./shared.css";

const PREFS_KEY = "moqli.shared";
const urlOf = (i: SharedItem) => (i.kind === "file" ? `/file/${i.id}` : `/project/${i.id}`);

function loadPrefs(): SharedPrefs {
  try { return parseSharedPrefs(localStorage.getItem(PREFS_KEY)); } catch { return parseSharedPrefs(null); }
}

function Thumb({ i }: { i: SharedItem }) {
  const [failed, setFailed] = useState(false);
  const f = i.file;
  if (!f) return <span className="shared-folder" aria-hidden><FolderRegular /></span>;
  if (failed || knownEmpty(f)) return <div className="thumb-empty" aria-hidden><span>{previewLabel(f)}</span></div>;
  return <img src={api.thumbnailUrl(f.id, `${f.version}-${f.cover?.nodeId ?? f.cover?.pageId ?? ""}`)} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} />;
}

export function SharedWithMe() {
  const [items, setItems] = useState<SharedItem[]>();
  const [error, setError] = useState<string>();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string>();
  const [prefs, setPrefsState] = useState<SharedPrefs>(loadPrefs);
  const setPrefs = (p: Partial<SharedPrefs>) => setPrefsState((cur) => {
    const next = { ...cur, ...p };
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* ohne Speicher nur für diese Sitzung */ }
    return next;
  });
  const reload = useCallback(() => api.sharedWithMe().then((r) => setItems(r.items)).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void reload(); }, [reload]);

  const shown = useMemo(() => sortShared(searchShared(items ?? [], q), prefs), [items, q, prefs]);
  const orgs = new Set((items ?? []).map((i) => i.orgId));
  const key = (i: SharedItem) => `${i.kind}:${i.id}`;

  const copyLink = (i: SharedItem) => void navigator.clipboard.writeText(`${location.origin}${urlOf(i)}`).then(() => notify("Link kopiert"));
  const star = async (i: SharedItem) => {
    const f = i.file;
    if (!f) return;
    try {
      await api.setFavorite(f.id, !f.favorite);
      notify(f.favorite ? `„${f.name}“ aus den Favoriten entfernt` : `„${f.name}“ ist ein Favorit`);
      void reload();
    } catch (e) { notify((e as Error).message, "error"); }
  };
  const menu = (i: SharedItem): MenuEntry[] => [
    { header: i.name },
    { label: "Öffnen", icon: <OpenRegular />, onClick: () => navigate(urlOf(i)) },
    { label: "In neuem Tab öffnen", icon: <WindowNewRegular />, onClick: () => window.open(urlOf(i), "_blank", "noopener") },
    { label: "Link kopieren", icon: <LinkRegular />, onClick: () => copyLink(i) },
    i.file && { label: i.file.favorite ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen", icon: i.file.favorite ? <StarOffRegular /> : <StarRegular />, onClick: () => void star(i) },
  ];
  const head = (k: SharedSort) => (
    <button key={k} type="button" className={`shared-col-${k}${prefs.sort === k ? " sorted" : ""}`} aria-sort={prefs.sort === k ? (prefs.dir === "asc" ? "ascending" : "descending") : undefined}
      onClick={() => setPrefs(prefs.sort === k ? { dir: prefs.dir === "asc" ? "desc" : "asc" } : { sort: k, dir: sharedDefaultDir(k) })}>
      {SHARED_SORT_LABEL[k]}{prefs.sort === k ? (prefs.dir === "asc" ? " ↑" : " ↓") : ""}
    </button>
  );

  return (
    <Shell title="Mit mir geteilt">
      <ErrorNote error={error} />
      {!items && !error && <Spinner size="small" />}
      {items?.length === 0 && (
        <div className="empty-state">
          <PeopleRegular className="empty-icon" />
          <strong>Noch nichts mit dir geteilt</strong>
          <span>Hier erscheinen Dateien und Projekte, zu denen dich jemand eingeladen hat – direkt oder über ein Team. Was für die ganze Organisation freigegeben ist, findest du unter „Zuletzt bearbeitet“ und in den Projekten.</span>
        </div>
      )}
      {items && items.length > 0 && (
        <>
          <div className="browser-bar" role="toolbar" aria-label="Ansicht">
            <Input size="small" className="shared-search" value={q} placeholder="In „Mit mir geteilt“ suchen" aria-label="Suchen" contentBefore={<SearchRegular />}
              contentAfter={q ? <Button size="small" appearance="transparent" icon={<DismissRegular />} aria-label="Suche leeren" onClick={() => setQ("")} /> : undefined}
              onChange={(_, d) => setQ(d.value)} onKeyDown={(e) => { if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); } }} />
            <span className="muted small">{shown.length === items.length ? `${items.length} ${items.length === 1 ? "Eintrag" : "Einträge"}` : `${shown.length} von ${items.length}`} · Doppelklick öffnet</span>
            <div className="spacer" />
            <Select size="small" className="browser-filter" value={prefs.kind} aria-label="Art filtern" onChange={(_, d) => setPrefs({ kind: d.value as SharedKind })}>
              {(Object.keys(SHARED_KIND_LABEL) as SharedKind[]).map((k) => <option key={k} value={k}>{SHARED_KIND_LABEL[k]}</option>)}
            </Select>
          </div>
          {shown.length === 0 && <p className="muted">{q ? `Nichts gefunden für „${q}“.` : `Keine ${SHARED_KIND_LABEL[prefs.kind]}.`}</p>}
          <div role="listbox" aria-label="Mit mir geteilt" className="file-list shared-list" onClick={(e) => { if (e.target === e.currentTarget) setSel(undefined); }}>
            {shown.length > 0 && (
              <div className="file-row shared-row file-head" role="presentation">
                <span />{head("name")}{head("sharedBy")}{head("sharedAt")}{head("role")}<span />
              </div>
            )}
            {shown.map((i) => (
              <div key={key(i)} className={`file-row shared-row${sel === key(i) ? " selected" : ""}`} role="option" aria-selected={sel === key(i)} aria-label={`${i.kind === "file" ? "Datei" : "Projekt"} ${i.name}`} tabIndex={0}
                onClick={() => setSel(key(i))} onDoubleClick={() => navigate(urlOf(i))}
                onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === "Enter") { e.preventDefault(); navigate(urlOf(i)); } else if (e.key === " ") { e.preventDefault(); setSel(key(i)); } }}
                onContextMenu={(e) => { setSel(key(i)); openContextMenu(e, menu(i)); }}>
                <span className="file-mini"><Thumb i={i} /></span>
                <span className="shared-col-name">
                  <span className="truncate" title={i.name}>{i.name}</span>
                  <small className="muted truncate">
                    {i.kind === "project" ? `Projekt · ${i.fileCount ?? 0} ${i.fileCount === 1 ? "Datei" : "Dateien"}` : i.project}
                    {orgs.size > 1 ? ` · ${i.orgName}` : ""}
                  </small>
                </span>
                <span className="shared-col-sharedBy muted truncate" title={sharedByText(i)}>{sharedByText(i)}</span>
                <span className="shared-col-sharedAt muted" title={i.sharedAt ? new Date(i.sharedAt).toLocaleString("de-DE") : "Zeitpunkt unbekannt (Freigabe vor dieser Funktion)"}>{i.sharedAt ? relTime(i.sharedAt) : "–"}</span>
                <span className="shared-col-role">{ROLE_LABEL[i.role]}{i.guest && <Badge size="small" appearance="tint" className="ml-s">Gast</Badge>}</span>
                <span className="file-row-actions" onClick={(e) => e.stopPropagation()}>
                  {i.file && (
                    <Tooltip content={i.file.favorite ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen"} relationship="label">
                      <button type="button" className={`card-star${i.file.favorite ? " on" : ""}`} aria-pressed={!!i.file.favorite} onClick={() => void star(i)} onDoubleClick={(e) => e.stopPropagation()}>
                        {i.file.favorite ? <StarFilled /> : <StarRegular />}
                      </button>
                    </Tooltip>
                  )}
                  <Button size="small" icon={<MoreHorizontalRegular />} aria-label={`Aktionen für ${i.name}`} onDoubleClick={(e) => e.stopPropagation()}
                    onClick={(e) => { setSel(key(i)); const r = e.currentTarget.getBoundingClientRect(); openContextMenu({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => e.preventDefault() }, menu(i)); }} />
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </Shell>
  );
}
