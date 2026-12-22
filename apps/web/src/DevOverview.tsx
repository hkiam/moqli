/**
 * „Für Entwicklung“: alle Frames und Komponenten mit Dev-Status über alle sichtbaren Dateien (Ready-for-dev-Ansicht).
 * Filter nach Status, „geändert seit Status“ mit den betroffenen Aspekten, Code-Link, Status direkt setzen.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Tab, TabList } from "@fluentui/react-components";
import { CodeRegular, OpenRegular } from "@fluentui/react-icons";
import { api, ASPECT_LABEL, DEV_STATUS_LABEL, type Aspect, type DevItem, type DevStatus } from "./api.ts";
import { Shell } from "./Home.tsx";
import { navigate } from "./router.ts";
import { ErrorNote, relTime } from "./ui.tsx";

type Item = DevItem & { fileName: string; projectId: string; project?: string };
type Filter = "ready" | "changed" | "in_progress" | "done" | "all";
const FILTERS: [Filter, string][] = [["ready", "Bereit"], ["changed", "Geändert seit Status"], ["in_progress", "In Arbeit"], ["done", "Umgesetzt"], ["all", "Alle"]];
const STATUS: DevStatus[] = ["ready", "in_progress", "done"];

export function DevOverview() {
  const [items, setItems] = useState<Item[]>();
  const [filter, setFilter] = useState<Filter>("ready");
  const [error, setError] = useState<string>();
  const reload = useCallback(() => api.query<Item[]>("list_dev_items", {}).then(setItems).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void reload(); }, [reload]);

  const count = (f: Filter) => (items ?? []).filter((i) => match(i, f)).length;
  const shown = useMemo(() => (items ?? []).filter((i) => match(i, filter)), [items, filter]);
  const groups = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const i of shown) m.set(i.fileId, [...(m.get(i.fileId) ?? []), i]);
    return [...m.values()];
  }, [shown]);

  const setStatus = async (i: Item, status: DevStatus | null) => {
    try { await api.setDev(i.fileId, i.nodeId, { status }); await reload(); } catch (e) { setError((e as Error).message); }
  };

  return (
    <Shell title="Für Entwicklung">
      <ErrorNote error={error} />
      <TabList size="small" selectedValue={filter} onTabSelect={(_, d) => setFilter(d.value as Filter)} className="dev-filter">
        {FILTERS.map(([f, label]) => <Tab key={f} value={f}>{label} <span className="muted small">{items ? count(f) : ""}</span></Tab>)}
      </TabList>
      {items && shown.length === 0 && (
        <div className="empty-state">
          <CodeRegular className="empty-icon" />
          <strong>{filter === "ready" ? "Nichts bereit für die Entwicklung" : "Keine Einträge"}</strong>
          <span>Frames und Komponenten markierst du im Viewer im Modus „Entwickeln“ – oder ein Agent über MCP mit <code>set_dev_status</code>.</span>
        </div>
      )}
      {groups.map((g) => (
        <section key={g[0]!.fileId} className="dev-group">
          <h2 className="subtitle">
            <a href={`/file/${g[0]!.fileId}`} onClick={(e) => { e.preventDefault(); navigate(`/file/${g[0]!.fileId}`); }}>{g[0]!.fileName}</a>
            {g[0]!.project && <small className="muted"> · {g[0]!.project}</small>}
          </h2>
          <ul className="dev-cards">
            {g.map((i) => <Card key={i.nodeId} item={i} onStatus={(s) => void setStatus(i, s)} />)}
          </ul>
        </section>
      ))}
    </Shell>
  );
}

function match(i: Item, f: Filter): boolean {
  if (f === "all") return !!i.status;
  if (f === "changed") return !!i.status && i.changedSince;
  return i.status === f;
}

function Card({ item: i, onStatus }: { item: Item; onStatus(s: DevStatus | null): void }) {
  const [aspects, setAspects] = useState<Aspect[]>();
  useEffect(() => {
    if (!i.changedSince || !i.statusVersion) return;
    api.changes(i.fileId, i.statusVersion).then((c) => {
      const hit = [...c.frames, ...c.components].find((f) => f.id === i.nodeId);
      setAspects(hit?.aspects ?? []);
    }).catch(() => setAspects([]));
  }, [i.fileId, i.nodeId, i.changedSince, i.statusVersion]);
  // Öffnen in der Fokusansicht (nur diese Ebene, mit Vor/Zurück durch die markierten Ebenen der Datei)
  const open = () => navigate(`/file/${i.fileId}?${i.pageId ? `page=${encodeURIComponent(i.pageId)}&` : ""}node=${encodeURIComponent(i.nodeId)}&focus=${encodeURIComponent(i.nodeId)}&panel=dev`);
  const codeHref = i.code?.url ?? i.code?.storybook;
  return (
    <li className="dev-card">
      <button type="button" className="dev-thumb" onClick={open} title="Im Viewer öffnen">
        <img src={`/api/files/${i.fileId}/render.png?node=${encodeURIComponent(i.nodeId)}&scale=0.5`} alt="" loading="lazy" />
      </button>
      <div className="dev-info">
        <div className="dev-title">
          <span className={`status-dot ${i.status}`} />
          <strong className="truncate" title={i.name}>{i.name}</strong>
          {i.changedSince && <Badge appearance="tint" color="warning" size="small" title={`Seit Version ${i.statusVersion} geändert`}>geändert</Badge>}
        </div>
        <div className="muted small">
          {i.pageName ?? ""}{i.pageName ? " · " : ""}{i.status ? DEV_STATUS_LABEL[i.status] : ""} seit v{i.statusVersion ?? "?"}
          {i.updatedBy && <> · {i.updatedBy.name}</>} · {relTime(i.updatedAt)}
        </div>
        {i.changedSince && aspects && aspects.length > 0 && <div className="small">Geändert: {aspects.map((a) => ASPECT_LABEL[a]).join(", ")}</div>}
        {i.code?.component && (
          <div className="small"><code>{i.code.component}</code>{i.code.path && <span className="muted"> · {i.code.path}</span>}
            {codeHref && <> · <a href={codeHref} target="_blank" rel="noreferrer">Link</a></>}</div>
        )}
        {i.note && <div className="small dev-note">{i.note}</div>}
        <div className="dev-actions">
          <Button size="small" icon={<OpenRegular />} onClick={open}>Öffnen</Button>
          <Menu>
            <MenuTrigger disableButtonEnhancement><Button size="small">Status</Button></MenuTrigger>
            <MenuPopover>
              <MenuList>
                {STATUS.map((s) => <MenuItem key={s} disabled={s === i.status && !i.changedSince} onClick={() => onStatus(s)}>{DEV_STATUS_LABEL[s]}{s === i.status && i.changedSince ? " (bestätigen)" : ""}</MenuItem>)}
                <MenuItem onClick={() => onStatus(null)}>Status entfernen</MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>
        </div>
      </div>
    </li>
  );
}
