/**
 * Leiste der Punktbearbeitung (Welle 8.4, wie Figma UI3): ersetzt beim Bearbeiten eines Pfads die Zeichenwerkzeuge
 * unten und bietet Verbinden, Löschen und heilen, Vereinfachen, Versatz und „Fertig“.
 */
import { Toolbar, ToolbarButton, ToolbarDivider, Tooltip } from "@fluentui/react-components";
import { ArrowExpandRegular, CheckmarkRegular, EraserRegular, LinkRegular, WandRegular } from "@fluentui/react-icons";

export type VectorOp = "join" | "heal" | "simplify" | "offset";

export const VECTOR_OPS: { op: VectorOp; label: string; hint: string }[] = [
  { op: "join", label: "Verbinden", hint: "Zwei gewählte Endpunkte verbinden (schließt einen offenen Pfad bzw. fügt zwei Pfade zusammen)" },
  { op: "heal", label: "Löschen und heilen", hint: "Gewählte Punkte löschen, die Kurve bleibt erhalten (⇧⌫)" },
  { op: "simplify", label: "Vereinfachen", hint: "Überflüssige Punkte entfernen, die Form bleibt" },
  { op: "offset", label: "Versatz …", hint: "Pfad um einen Abstand nach außen (positiv) oder innen (negativ) versetzen" },
];

const ICON: Record<VectorOp, React.ReactElement> = {
  join: <LinkRegular />, heal: <EraserRegular />, simplify: <WandRegular />, offset: <ArrowExpandRegular />,
};

export function VectorBar({ onOp, onDone }: { onOp(op: VectorOp): void; onDone(): void }) {
  return (
    <Toolbar size="medium" aria-label="Punktbearbeitung" className="float-tools vector-tools" onPointerDown={(e) => e.stopPropagation()}>
      <span className="vector-tools-title">Punkte bearbeiten</span>
      <ToolbarDivider />
      {VECTOR_OPS.map((o) => (
        <Tooltip key={o.op} content={o.hint} relationship="description">
          <ToolbarButton appearance="subtle" icon={ICON[o.op]} onClick={() => onOp(o.op)}>{o.label}</ToolbarButton>
        </Tooltip>
      ))}
      <ToolbarDivider />
      <Tooltip content="Punktbearbeitung beenden (Esc oder ↩)" relationship="description">
        <ToolbarButton appearance="primary" icon={<CheckmarkRegular />} onClick={onDone}>Fertig</ToolbarButton>
      </Tooltip>
    </Toolbar>
  );
}
