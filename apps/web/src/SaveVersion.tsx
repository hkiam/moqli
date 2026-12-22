/**
 * „Version speichern“: hält den gemeinsamen Live-Stand als neue Version fest (optional mit Bezeichnung).
 */
import { useState } from "react";
import { Button, Field, Input, Popover, PopoverSurface, PopoverTrigger, ToolbarButton } from "@fluentui/react-components";
import { SaveRegular } from "@fluentui/react-icons";

export function SaveVersionButton({ changed, onSave }: { changed: boolean; onSave(label: string | undefined): Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await onSave(label.trim() || undefined); setOpen(false); setLabel(""); }
    finally { setBusy(false); }
  };
  return (
    <Popover open={open && changed} onOpenChange={(_, d) => setOpen(d.open)} positioning="below-end" trapFocus>
      <PopoverTrigger disableButtonEnhancement>
        <ToolbarButton appearance="subtle" name="save-version" icon={<SaveRegular />} disabledFocusable={!changed}
          aria-label="Version speichern" title={changed ? "Version speichern" : "Keine Änderungen seit der letzten Version"} />
      </PopoverTrigger>
      <PopoverSurface className="save-version" onKeyDown={(e) => e.stopPropagation()}>
        <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Field label="Version speichern" hint="Alle sehen danach diese Version; die Änderungen erscheinen im Änderungsverlauf.">
            <Input value={label} onChange={(_, d) => setLabel(d.value)} placeholder="Bezeichnung (optional)" maxLength={200} autoFocus />
          </Field>
          <div className="actions">
            <Button type="button" onClick={() => setOpen(false)}>Abbrechen</Button>
            <Button type="submit" appearance="primary" disabled={busy}>{busy ? "Speichert …" : "Speichern"}</Button>
          </div>
        </form>
      </PopoverSurface>
    </Popover>
  );
}
