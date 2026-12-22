/**
 * Oberfläche der KI-Aktionen (Welle 10.2/10.3): Anzeige eines laufenden Auftrags mit „Abbrechen“ und die Durchsicht
 * vorgeschlagener Prototyp-Verbindungen (Liste mit Häkchen; auf der Fläche gestrichelte Pfeile).
 */
import { Button, Checkbox, Spinner, Tooltip } from "@fluentui/react-components";
import { DismissRegular, SparkleRegular } from "@fluentui/react-icons";
import { groupByScreen, type InteractionSuggestion } from "./aiactions.ts";

/** Laufender KI-Auftrag: Beschriftung, Fortschritt und Abbrechen (Esc) */
export function AiRunBar({ label, onCancel }: { label: string; onCancel(): void }) {
  return (
    <div className="ai-run" role="status" aria-live="polite">
      <Spinner size="tiny" label={label} />
      <Button size="small" onClick={onCancel}>Abbrechen</Button>
    </div>
  );
}

export interface ProtoSuggestState { links: InteractionSuggestion[]; accepted: Set<string>; summary: string }

/** Durchsicht: Verbindungen nach Bildschirm, einzeln abwählbar; Übernehmen = ein Rückgängig-Schritt */
export function InteractionReview({ state, screenName, onToggle, onAll, onFocus, onApply, onDiscard }: {
  state: ProtoSuggestState;
  screenName(id: string): string;
  onToggle(from: string): void;
  onAll(on: boolean): void;
  /** Quelle auf der Fläche zeigen */
  onFocus(from: string): void;
  onApply(): void;
  onDiscard(): void;
}) {
  const n = state.accepted.size, all = state.links.length;
  return (
    <section className="proto-suggest" role="region" aria-label="Vorgeschlagene Interaktionen">
      <header>
        <SparkleRegular className="ai-icon" />
        <strong>Vorgeschlagene Interaktionen</strong>
        <Tooltip content="Verwerfen (Esc)" relationship="label"><Button size="small" appearance="subtle" icon={<DismissRegular />} onClick={onDiscard} /></Tooltip>
      </header>
      <p className="ps-summary">{state.summary}</p>
      <div className="ps-list">
        <Checkbox size="medium" label={`Alle (${n} von ${all})`} checked={n === all ? true : n === 0 ? false : "mixed"} onChange={(_, d) => onAll(d.checked === true)} />
        {groupByScreen(state.links, screenName).map((g) => (
          <div key={g.screen}>
            <h4>{g.name}</h4>
            {g.links.map((l) => (
              <div key={l.from} className="ps-item" onMouseEnter={() => onFocus(l.from)}>
                <Checkbox checked={state.accepted.has(l.from)} onChange={() => onToggle(l.from)}
                  label={<span>{l.label} → <strong>{l.target}</strong>{l.reason && <small>{l.reason}</small>}</span>} />
              </div>
            ))}
          </div>
        ))}
      </div>
      <footer>
        <Button size="small" onClick={onDiscard}>Verwerfen</Button>
        <Button size="small" appearance="primary" disabled={!n} onClick={onApply}>{n === 1 ? "1 Verbindung übernehmen" : `${n} Verbindungen übernehmen`}</Button>
      </footer>
    </section>
  );
}
