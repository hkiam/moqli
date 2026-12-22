/**
 * Hinweis im Editor, wenn das Laden auf eine freie Verbindung wartet (docs/19, Phase 6, Strang AB; Logik in
 * loadwatch.ts) – statt endlos ohne Meldung zu laden.
 *
 * Review 28.11.2026: vorsichtiger Text (ausgelasteter Server oder viele Tabs), Zahl offener Moqli-Tabs aus der Umfrage
 * über den `BroadcastChannel` (tabcensus.ts). Mit ungespeicherten Änderungen lädt „Erneut …“ nicht neu (sie gingen
 * verloren), sondern sendet erneut.
 */
import { useEffect, useState } from "react";
import { Button, MessageBar, MessageBarActions, MessageBarBody, MessageBarTitle } from "@fluentui/react-components";
import { connectionHintText, createStallWatch, healthProbe, loads, retryChoice } from "./loadwatch.ts";
import { countTabs, type TabCount } from "./tabcensus.ts";

/** Ausschnitt der Live-Sitzung: ausstehende eigene Änderungen und erneutes Senden */
export interface UnsavedSource { readonly pending: boolean; flush(): Promise<void> }

export function ConnectionHint({ session }: { session?: UnsavedSource | undefined }) {
  const [stalled, setStalled] = useState(false);
  const [tabs, setTabs] = useState<TabCount>();
  const [, setTick] = useState(0);
  useEffect(() => {
    const w = createStallWatch({ loads, probe: healthProbe, onChange: setStalled });
    const timer = window.setInterval(() => w.tick(), 1000);
    return () => { window.clearInterval(timer); w.dispose(); };
  }, []);
  // beim Erscheinen offene Tabs zählen; solange der Hinweis steht, Stand der eigenen Änderungen nachführen
  useEffect(() => {
    if (!stalled) return;
    let alive = true;
    void countTabs().then((c) => { if (alive) setTabs(c); });
    const timer = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [stalled]);
  if (!stalled) return null;
  const unsaved = !!session?.pending;
  const t = connectionHintText(tabs, unsaved);
  const retry = () => {
    if (retryChoice(!!session?.pending) === "send") void session?.flush().catch(() => {});
    else window.location.reload();
  };
  return (
    <div className="connection-hint" role="alert">
      <MessageBar intent="warning" layout="multiline">
        <MessageBarBody>
          <MessageBarTitle>{t.title}</MessageBarTitle>
          {t.body}
          {t.tabs && <> {t.tabs}</>}
          {t.unsaved && <div className="connection-hint-unsaved"><strong>{t.unsaved}</strong></div>}
        </MessageBarBody>
        <MessageBarActions>
          <Button size="small" onClick={retry}>{t.button}</Button>
        </MessageBarActions>
      </MessageBar>
    </div>
  );
}
