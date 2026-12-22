/**
 * Zoom-Menü an der Prozentanzeige (Welle 8.5, wie Figma UI3): oben ein Eingabefeld („150“, „150 %“, „1,5x“ + ↩),
 * darunter Vergrößern/Verkleinern, Alles zeigen, Auswahl, feste Stufen und das Springen durch die Frames.
 */
import { useState } from "react";
import { Input, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, ToolbarButton, Tooltip } from "@fluentui/react-components";
import { parseZoomInput } from "./navigation.ts";
import { shortcutLabel } from "./shortcuts.ts";

export interface ZoomMenuProps {
  zoom: number;
  setZoom(z: number): void;
  /** Befehl aus dem Verzeichnis ausführen (Alles zeigen, Auswahl, Frames …); undefined = gerade nicht möglich */
  command(id: string): (() => void) | undefined;
}

export function ZoomMenu({ zoom, setZoom, command }: ZoomMenuProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const pct = `${Math.round(zoom * 100)} %`;
  const entry = (id: string, label: string, run?: () => void) => {
    const f = run ?? command(id);
    return <MenuItem key={id} disabled={!f} secondaryContent={shortcutLabel(id)} onClick={() => f?.()}>{label}</MenuItem>;
  };
  const apply = () => {
    const z = parseZoomInput(text);
    if (z === undefined) { setBad(true); return; }
    setZoom(z);
    setOpen(false);
  };
  return (
    <Menu open={open} onOpenChange={(_, d) => { setOpen(d.open); if (d.open) { setText(String(Math.round(zoom * 100))); setBad(false); } }} positioning="below-end">
      <Tooltip content="Zoom und Ansicht" relationship="description">
        <MenuTrigger disableButtonEnhancement>
          <ToolbarButton appearance="subtle" className="pct" aria-label={`Zoom ${pct}`}>{pct}</ToolbarButton>
        </MenuTrigger>
      </Tooltip>
      <MenuPopover className="zoom-menu">
        <Input className="zoom-input" size="small" autoFocus aria-label="Zoom in Prozent" value={text} contentAfter={<span className="muted">%</span>}
          aria-invalid={bad || undefined} onFocus={(e) => e.currentTarget.select()}
          onChange={(_, d) => { setText(d.value); setBad(false); }}
          onKeyDown={(e) => {
            // Tasten bleiben im Feld (das Menü springt sonst per Buchstabe zu Einträgen)
            e.stopPropagation();
            if (e.key === "Enter") { e.preventDefault(); apply(); }
            else if (e.key === "Escape") setOpen(false);
          }} />
        <MenuList>
          {entry("view.zoomIn", "Vergrößern", () => setZoom(zoom * 1.5))}
          {entry("view.zoomOut", "Verkleinern", () => setZoom(zoom / 1.5))}
          {entry("view.fitAll", "Alles zeigen")}
          {entry("view.fitSelection", "Auf Auswahl zoomen")}
          <MenuDivider />
          <MenuItem onClick={() => setZoom(0.5)}>Zoom 50 %</MenuItem>
          {entry("view.zoom100", "Zoom 100 %", () => setZoom(1))}
          <MenuItem onClick={() => setZoom(2)}>Zoom 200 %</MenuItem>
          <MenuDivider />
          {entry("view.nextFrame", "Nächster Frame")}
          {entry("view.prevFrame", "Voriger Frame")}
          {entry("view.prevPage", "Vorige Seite")}
          {entry("view.nextPage", "Nächste Seite")}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}
