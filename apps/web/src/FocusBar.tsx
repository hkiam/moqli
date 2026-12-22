/**
 * Fokusansicht im Dev Mode (Figma „Focus view“): eine Ebene allein auf der Fläche, darüber eine Leiste mit Status,
 * „geändert seit Status“ samt Vergleich, Status setzen und Vor/Zurück durch alle markierten Ebenen der Datei.
 */
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger } from "@fluentui/react-components";
import { ArrowLeftRegular, ChevronLeftRegular, ChevronRightRegular, ColumnDoubleCompareRegular } from "@fluentui/react-icons";
import { api, ASPECT_LABEL, DEV_STATUS_LABEL, type Aspect, type DevItem, type DevStatus } from "./api.ts";
import { CompareDialog } from "./DevPanel.tsx";

const STATUS: DevStatus[] = ["ready", "in_progress", "done"];

/** Reihenfolge für Vor/Zurück: markierte Ebenen nach Seite und Name; die fokussierte bleibt drin, auch ohne Status */
export function focusOrder(items: DevItem[], current: string): DevItem[] {
  return items.filter((i) => i.status || i.nodeId === current)
    .sort((a, b) => (a.pageName ?? "").localeCompare(b.pageName ?? "") || a.name.localeCompare(b.name));
}

interface Props {
  fileId: string;
  nodeId: string;
  /** Name aus dem Dokument (falls die Ebene keinen Dev-Eintrag hat) */
  name: string;
  canDevelop: boolean;
  refreshKey: number;
  onGo(item: DevItem): void;
  onLeave(): void;
}

export function FocusBar({ fileId, nodeId, name, canDevelop, refreshKey, onGo, onLeave }: Props) {
  const [items, setItems] = useState<DevItem[]>([]);
  const [aspects, setAspects] = useState<Aspect[]>();
  const [compare, setCompare] = useState(false);
  const [error, setError] = useState<string>();
  const reload = useCallback(() => { api.devItems(fileId).then(setItems).catch((e: Error) => setError(e.message)); }, [fileId]);
  useEffect(reload, [reload, refreshKey]);

  const item = items.find((i) => i.nodeId === nodeId);
  const order = focusOrder(items, nodeId);
  const at = order.findIndex((i) => i.nodeId === nodeId);
  const prev = at > 0 ? order[at - 1] : undefined, next = at >= 0 && at < order.length - 1 ? order[at + 1] : undefined;

  useEffect(() => {
    setAspects(undefined);
    if (!item?.changedSince || !item.statusVersion) return;
    let off = false;
    api.changes(fileId, item.statusVersion).then((c) => {
      if (!off) setAspects([...c.frames, ...c.components].find((f) => f.id === nodeId)?.aspects ?? []);
    }).catch(() => {});
    return () => { off = true; };
  }, [fileId, nodeId, item?.changedSince, item?.statusVersion]);

  const setStatus = async (status: DevStatus | null) => {
    try { await api.setDev(fileId, nodeId, { status }); reload(); } catch (e) { setError((e as Error).message); }
  };

  return (
    <div className="focus-bar" role="toolbar" aria-label="Fokusansicht">
      <Button size="small" appearance="subtle" icon={<ArrowLeftRegular />} onClick={onLeave} title="Fokusansicht verlassen (Esc)">Datei</Button>
      <span className="focus-title">
        {item?.status && <span className={`status-dot ${item.status}`} />}
        <strong className="truncate" title={item?.name ?? name}>{item?.name ?? name}</strong>
        {item?.status && <span className="muted small">{DEV_STATUS_LABEL[item.status]} seit v{item.statusVersion ?? "?"}</span>}
        {item?.changedSince && <Badge appearance="tint" color="warning" size="small">geändert{aspects?.length ? `: ${aspects.map((a) => ASPECT_LABEL[a]).join(", ")}` : ""}</Badge>}
      </span>
      {item?.changedSince && item.statusVersion && (
        <Button size="small" appearance="subtle" icon={<ColumnDoubleCompareRegular />} onClick={() => setCompare(true)} title={`Stand v${item.statusVersion} mit v${item.currentVersion} vergleichen`}>Vergleichen</Button>
      )}
      {canDevelop && (
        <Menu>
          <MenuTrigger disableButtonEnhancement><Button size="small">Status</Button></MenuTrigger>
          <MenuPopover>
            <MenuList>
              {STATUS.map((s) => <MenuItem key={s} disabled={s === item?.status && !item?.changedSince} onClick={() => void setStatus(s)}>{DEV_STATUS_LABEL[s]}{s === item?.status && item?.changedSince ? " (bestätigen)" : ""}</MenuItem>)}
              {item?.status && <MenuItem onClick={() => void setStatus(null)}>Status entfernen</MenuItem>}
            </MenuList>
          </MenuPopover>
        </Menu>
      )}
      {order.length > 1 && (
        <span className="focus-nav">
          <Button size="small" appearance="subtle" icon={<ChevronLeftRegular />} disabled={!prev} onClick={() => prev && onGo(prev)} aria-label="Vorherige Ebene" title={prev ? `Zurück: ${prev.name}` : undefined} />
          <span className="small muted">{at + 1} / {order.length}</span>
          <Button size="small" appearance="subtle" icon={<ChevronRightRegular />} disabled={!next} onClick={() => next && onGo(next)} aria-label="Nächste Ebene" title={next ? `Weiter: ${next.name}` : undefined} />
        </span>
      )}
      {error && <span className="small error-text">{error}</span>}
      {compare && item?.statusVersion && (
        <CompareDialog fileId={fileId} from={item.statusVersion} to={item.currentVersion} frame={{ id: nodeId, name: item.name, status: "changed" }} onClose={() => setCompare(false)} />
      )}
    </div>
  );
}
