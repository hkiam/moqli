/**
 * Werkzeugleiste am linken Rand (wie in Figma): oben die Bereiche der linken Seitenleiste (Datei, KI), darunter die
 * Werkzeuge des aktuellen Arbeitsmodus (Variablen, Stile, Ablaufkarte, Prüfungen …), unten Plugins und Feedback.
 * Hält die Kopfleiste frei; Werkzeuge öffnen wie bisher ihr Seitenpanel im Andockbereich.
 */
import type { ReactElement, ReactNode } from "react";
import { Menu, MenuPopover, MenuTrigger, Tooltip } from "@fluentui/react-components";

export interface RailItem {
  id: string;
  /** kurze Beschriftung unter dem Symbol */
  label: string;
  /** ausführlicher Text für den Tooltip (sonst die Beschriftung); für Screenreader die Beschreibung */
  hint?: string;
  /** zugänglicher Name, wenn er mehr sagen soll als die Beschriftung – muss sie enthalten (WCAG 2.5.3) */
  name?: string;
  icon: ReactElement;
  /** gewählt bzw. Panel offen */
  active?: boolean;
  disabled?: boolean;
  onClick?(): void;
  /** statt eines Klicks ein Menü (Inhalt einer MenuList) */
  menu?: ReactNode;
  /** kleine Zahl am Symbol */
  badge?: number;
}

function RailButton({ item }: { item: RailItem }) {
  const button = (
    <button type="button" className={`rail-item${item.active ? " on" : ""}`} aria-pressed={!!item.active} disabled={item.disabled}
      aria-label={item.name ?? item.label} onClick={item.menu ? undefined : item.onClick}>
      <span className="rail-icon">{item.icon}{item.badge ? <span className="rail-badge">{item.badge > 99 ? "99+" : item.badge}</span> : null}</span>
      <span className="rail-label">{item.label}</span>
    </button>
  );
  // Name = sichtbare Beschriftung (Sprachsteuerung „Klicke Sehen“), der Tooltip ist die Beschreibung; aria-pressed
  // auch bei Menüknöpfen (z. B. „Sehen“ mit aktiver Simulation), damit der Zustand nicht nur an der Farbe hängt
  const tip = <Tooltip content={item.hint ?? item.label} relationship="description" positioning="after">{button}</Tooltip>;
  if (!item.menu) return tip;
  return (
    <Menu positioning="after-top">
      <MenuTrigger disableButtonEnhancement>{tip}</MenuTrigger>
      <MenuPopover>{item.menu}</MenuPopover>
    </Menu>
  );
}

export function ToolRail({ top, tools, bottom, toolsLabel }: { top: RailItem[]; tools: RailItem[]; bottom: RailItem[]; toolsLabel?: string }) {
  return (
    <nav className="tool-rail" aria-label="Werkzeugleiste">
      {top.map((i) => <RailButton key={i.id} item={i} />)}
      {tools.length > 0 && <div className="rail-sep" role="separator" aria-label={toolsLabel} />}
      <div className="rail-tools">{tools.map((i) => <RailButton key={i.id} item={i} />)}</div>
      <div className="rail-bottom">{bottom.map((i) => <RailButton key={i.id} item={i} />)}</div>
    </nav>
  );
}
