/**
 * Kontextmenüs (rechte Maustaste, ⇧F10 bzw. Menütaste) für die ganze Anwendung: ein Host am Wurzelelement,
 * Menüs als Daten mit Untermenüs, Häkchen, Kürzeln aus dem Befehlsverzeichnis und deaktivierten Einträgen.
 */
import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { Menu, MenuDivider, MenuGroup, MenuGroupHeader, MenuItem, MenuList, MenuPopover, MenuTrigger } from "@fluentui/react-components";
import { CheckmarkRegular } from "@fluentui/react-icons";
import { shortcutLabel, useShortcutVersion } from "./shortcuts.ts";

export type MenuEntry =
  | {
    label: string;
    icon?: ReactNode;
    /** Befehl aus dem Verzeichnis (zeigt sein Kürzel) */
    command?: string;
    /** freies Kürzel, wenn es keinen Befehl gibt */
    hint?: string;
    disabled?: boolean;
    checked?: boolean;
    danger?: boolean;
    onClick?: () => void;
    /** Untermenü */
    items?: MenuEntry[];
  }
  | "-"
  | { header: string }
  | false | null | undefined;

type Item = Exclude<MenuEntry, "-" | { header: string } | false | null | undefined>;

interface Open { x: number; y: number; items: MenuEntry[]; key: number }

let show: ((o: Omit<Open, "key">) => void) | undefined;
let seq = 0;

/** Menü an der Mausposition öffnen; Rückgabe true, wenn etwas gezeigt wird */
export function openContextMenu(e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation?(): void }, items: MenuEntry[]): boolean {
  const list = tidy(items);
  if (!list.length || !show) return false;
  e.preventDefault();
  e.stopPropagation?.();
  // Tastatur (⇧F10/Menütaste) liefert 0/0: am fokussierten Element öffnen
  let { clientX: x, clientY: y } = e;
  if (!x && !y && document.activeElement instanceof HTMLElement) { const r = document.activeElement.getBoundingClientRect(); x = r.left + 8; y = r.bottom; }
  show({ x, y, items: list });
  return true;
}

/** Trennstriche am Rand und doppelte entfernen, leere Untermenüs weglassen */
function tidy(items: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const it of items) {
    if (!it) continue;
    if (it === "-") { if (out.length && out[out.length - 1] !== "-") out.push(it); continue; }
    if (typeof it === "object" && "items" in it && it.items) {
      const sub = tidy(it.items);
      if (!sub.length) continue;
      out.push({ ...it, items: sub });
      continue;
    }
    out.push(it);
  }
  while (out[out.length - 1] === "-") out.pop();
  return out;
}

function Entries({ items, close }: { items: MenuEntry[]; close(): void }) {
  useShortcutVersion();
  return (
    <>
      {items.map((it, i) => {
        if (!it) return null;
        if (it === "-") return <MenuDivider key={i} />;
        if ("header" in it) return <MenuGroup key={i}><MenuGroupHeader>{it.header}</MenuGroupHeader></MenuGroup>;
        const item = it as Item;
        const key = item.command ? shortcutLabel(item.command) : item.hint;
        const icon = item.checked ? <CheckmarkRegular /> : item.icon;
        if (item.items) {
          return (
            <Menu key={i} positioning={{ position: "after", align: "top", offset: { mainAxis: 0, crossAxis: -4 } }}>
              <MenuTrigger disableButtonEnhancement>
                <MenuItem icon={icon as ReactElement | undefined} disabled={item.disabled}>{item.label}</MenuItem>
              </MenuTrigger>
              <MenuPopover className="context-menu"><MenuList><Entries items={item.items} close={close} /></MenuList></MenuPopover>
            </Menu>
          );
        }
        return (
          <MenuItem key={i} icon={icon as ReactElement | undefined} disabled={item.disabled} secondaryContent={key}
            // Häkchen-Einträge auch für Screenreader als an/aus kennzeichnen (nicht nur über das Symbol)
            {...(typeof item.checked === "boolean" ? { role: "menuitemcheckbox", "aria-checked": item.checked } : {})}
            className={item.danger ? "danger" : undefined}
            onClick={() => { close(); item.onClick?.(); }}>{item.label}</MenuItem>
        );
      })}
    </>
  );
}

/** Einmal im Wurzelelement der Anwendung */
export function ContextMenuHost() {
  const [open, setOpen] = useState<Open>();
  useEffect(() => {
    show = (o) => setOpen({ ...o, key: ++seq });
    return () => { show = undefined; };
  }, []);
  // virtuelles Ziel an der Mausposition
  const target = useMemo(() => open && ({ getBoundingClientRect: () => new DOMRect(open.x, open.y, 0, 0) }), [open]);
  if (!open || !target) return null;
  const close = () => setOpen(undefined);
  return (
    <Menu key={open.key} open onOpenChange={(_, d) => { if (!d.open) close(); }} positioning={{ target, position: "below", align: "start", autoSize: true }}>
      <MenuPopover className="context-menu" onContextMenu={(e) => e.preventDefault()}>
        <MenuList><Entries items={open.items} close={close} /></MenuList>
      </MenuPopover>
    </Menu>
  );
}
