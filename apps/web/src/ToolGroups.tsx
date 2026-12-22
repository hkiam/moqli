/**
 * Werkzeuggruppen der schwebenden Leiste (wie Figma UI3): eine Schaltfläche zeigt das zuletzt gewählte Werkzeug
 * der Gruppe, der Pfeil daneben öffnet die Gruppe als Menü (Verschieben/Hand/Skalieren, Frame/Section/Slice,
 * Formen, Stift/Bleistift).
 */
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { Menu, MenuDivider, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, ToolbarButton, ToolbarToggleButton, Tooltip } from "@fluentui/react-components";
import { ChevronDownRegular } from "@fluentui/react-icons";
import { shortcutLabel, withShortcut } from "./shortcuts.ts";

export interface ToolChoice<T extends string> { id: T; label: string; icon: ReactElement }

export function ToolSplit<T extends string>({ name, label, items, current, onPick, extra }: {
  /** Name der Gruppe (Bedienhilfe des Pfeils) */
  name: string;
  /** Wert der Toolbar-Gruppe (checkedValues) */
  label?: string;
  items: ToolChoice<T>[];
  /** aktives Werkzeug der ganzen Leiste */
  current: string;
  onPick(id: T): void;
  /** weitere Menüeinträge unter einem Trenner (z. B. Bild einfügen) */
  extra?: ReactNode;
}) {
  // zuletzt gewähltes Werkzeug der Gruppe bleibt auf der Schaltfläche (auch wenn es per Kürzel gewählt wurde)
  const [last, setLast] = useState<T>(items[0]!.id);
  useEffect(() => { if (items.some((i) => i.id === current)) setLast(current as T); }, [current, items]);
  const shown = items.find((i) => i.id === current) ?? items.find((i) => i.id === last) ?? items[0]!;
  const on = items.some((i) => i.id === current);
  return (
    <span className="tool-split">
      <Tooltip content={withShortcut(shown.label, `tool.${shown.id}`)} relationship="label">
        <ToolbarToggleButton appearance="subtle" name="draw" value={shown.id} icon={shown.icon} aria-pressed={on} className={on ? "on" : ""} onClick={() => onPick(shown.id)} />
      </Tooltip>
      <Menu checkedValues={{ [label ?? name]: on ? [current] : [] }}>
        <MenuTrigger disableButtonEnhancement>
          <ToolbarButton appearance="subtle" className="tool-more" aria-label={name} icon={<ChevronDownRegular />} />
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {items.map((i) => (
              <MenuItemRadio key={i.id} name={label ?? name} value={i.id} icon={i.icon} secondaryContent={shortcutLabel(`tool.${i.id}`)} onClick={() => onPick(i.id)}>{i.label}</MenuItemRadio>
            ))}
            {extra && <MenuDivider />}
            {extra}
          </MenuList>
        </MenuPopover>
      </Menu>
    </span>
  );
}
