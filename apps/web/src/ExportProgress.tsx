/**
 * Fortschritt und Abbrechen für Datei-Exporte (Welle 14.3): `useExportRunner` führt einen Export aus (bei
 * größeren Mengen im Worker), `ExportProgressRow` zeigt Balken, Stand und „Abbrechen“.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, ProgressBar } from "@fluentui/react-components";
import type { ExportProgress } from "./exportjob.ts";
import { isAbort } from "./exportjob.ts";

export interface ExportRunner {
  busy: boolean;
  progress?: ExportProgress;
  note?: string;
  setNote(note?: string): void;
  /** Startet `task`; die Funktion bekommt Fortschrittsmelder und Abbruchsignal und liefert den Hinweistext */
  start(task: (report: (p: ExportProgress) => void, signal: AbortSignal) => Promise<string | undefined>): void;
  cancel(): void;
}

export function useExportRunner(): ExportRunner {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ExportProgress>();
  const [note, setNote] = useState<string>();
  const ctrl = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => ctrl.current?.abort(), []);
  const start = useCallback<ExportRunner["start"]>((task) => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setBusy(true);
    setNote(undefined);
    setProgress(undefined);
    // kurz Luft holen, damit „Exportiert …“ sichtbar wird
    setTimeout(async () => {
      try { const text = await task((p) => { if (ctrl.current === c) setProgress(p); }, c.signal); if (ctrl.current === c) setNote(text); }
      catch (e) { if (ctrl.current === c) setNote(isAbort(e) ? "Export abgebrochen." : (e as Error).message); }
      finally { if (ctrl.current === c) { setBusy(false); setProgress(undefined); ctrl.current = undefined; } }
    }, 0);
  }, []);
  const cancel = useCallback(() => ctrl.current?.abort(), []);
  return { busy, progress, note, setNote, start, cancel };
}

export function ExportProgressRow({ runner, label = "Exportiert" }: { runner: ExportRunner; label?: string }) {
  if (!runner.busy) return null;
  const p = runner.progress;
  const value = p && p.total ? p.done / p.total : undefined;
  return (
    <div className="export-progress" role="status" aria-live="polite">
      <ProgressBar value={value} thickness="medium" aria-label={`${label} …`} />
      <div className="export-progress-row">
        <span className="hint">{p && p.total > 1 ? `${label} ${p.done} von ${p.total}${p.current ? ` · ${p.current}` : ""}` : `${label} …`}</span>
        <Button size="small" appearance="subtle" onClick={runner.cancel}>Abbrechen</Button>
      </div>
    </div>
  );
}
