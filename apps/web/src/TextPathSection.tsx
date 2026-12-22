/**
 * Inspektor-Abschnitt „Text auf Pfad“ (Welle 17.4): Startpunkt (Versatz entlang des Pfads), Seite, Spiegeln,
 * Überlauf und „Vom Pfad lösen“. Jede Änderung ist ein Rückgängig-Schritt (über `onChange` → applyText).
 */
import { Button, Select, ToggleButton } from "@fluentui/react-components";
import { ArrowSwapRegular, LinkDismissRegular } from "@fluentui/react-icons";
import { pathFrame, type TextOnPath } from "@moqli/model";
import type { TextChange } from "./textedit.ts";
import { NumField } from "./PropertiesEditor.tsx";

const SIDES: [NonNullable<TextOnPath["side"]>, string][] = [["above", "Darüber"], ["center", "Mittig"], ["below", "Darunter"]];

export function TextPathSection({ tp, onChange }: { tp: TextOnPath; onChange(c: TextChange): void }) {
  const length = pathFrame({ anchors: tp.path.anchors, closed: tp.path.closed }).length;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return (
    <>
      <div className="grid2">
        <NumField label="Start" value={r2(tp.offset)} min={0} max={Math.max(0, r2(length))} suffix="px" onCommit={(v) => onChange({ textPath: { offset: v } })} />
        <Select size="small" aria-label="Seite" title="Seite des Texts am Pfad" style={{ minWidth: 0 }} value={tp.side ?? "above"} onChange={(_, d) => onChange({ textPath: { side: d.value as TextOnPath["side"] } })}>
          {SIDES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        <Select size="small" aria-label="Überlauf" style={{ minWidth: 0 }} title="Glyphen hinter dem Pfadende" value={tp.overflow ?? "clip"} onChange={(_, d) => onChange({ textPath: { overflow: d.value as TextOnPath["overflow"] } })}>
          <option value="clip">Abschneiden</option>
          <option value="visible">Auslaufen</option>
        </Select>
        <ToggleButton size="small" appearance="subtle" icon={<ArrowSwapRegular />} checked={!!tp.flip} title="Spiegeln: Text auf die andere Seite, Laufrichtung umkehren" onClick={() => onChange({ textPath: { flip: !tp.flip } })}>Spiegeln</ToggleButton>
      </div>
      <div className="row">
        <Button size="small" appearance="subtle" icon={<LinkDismissRegular />} onClick={() => onChange({ textPath: null })}>Vom Pfad lösen</Button>
        <span className="muted" style={{ marginLeft: "auto" }}>Pfadlänge {r2(length)} px</span>
      </div>
    </>
  );
}
