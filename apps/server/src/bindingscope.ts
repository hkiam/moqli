/**
 * Knoten, die Bindungs-Folgen brauchen (docs/19 Phase 4, Strang S): Responsive- und Token-Änderungen ziehen gebundene
 * Werte nach (`numberBindingChanges`, `booleanBindingChanges`, `colorBindingChanges`). Diese Funktionen rechnen je
 * Knoten nur mit dem Knoten selbst und den Tabellen (Variablen, Collections) – es genügt also, ihnen statt des ganzen
 * Dokuments Kopf plus genau die gebundenen Knoten zu geben (`changeScoped` mit `read.keep`, gemerkt je Seite und
 * Version). Die Filter dürfen mehr Knoten liefern als nötig, aber nie weniger. Seit Strang Y ziehen die Folgen nur
 * Bindungen an tatsächlich geänderte Variablen nach (`variableChangeFilter`); die Filter bleiben bewusst grob (alle
 * gebundenen Knoten, gemerkt je Seite), der Variablenfilter wirkt in den Folgefunktionen.
 */
import type { Effect, Node, Paint } from "@moqli/model";

/** Knoten mit Zahlen-Bindungen (`bindings`) oder Sichtbarkeitsvariable – Responsive (`planEdit`) */
export const numberOrVisibilityBound = { key: "bound-number-visible", test: (n: Node): boolean => !!n.bindings || !!n.visibleVariable };

const paintBound = (list: Paint[] | undefined) => !!list?.some((p) => (p.type === "solid" ? !!p.variable : "stops" in p && p.stops.some((s) => !!s.variable)));
const effectBound = (list: Effect[] | undefined) => !!list?.some((e) => "bindings" in e && !!e.bindings);

/** Knoten mit Farb- bzw. Effektbindungen (auch in Overrides) – Tokens importieren (`colorBindingChanges`) */
export const colorBound = {
  key: "bound-color",
  test: (n: Node): boolean => paintBound(n.fills) || paintBound(n.stroke?.paints) || effectBound(n.effects)
    || !!n.component?.overrides.some((o) => o.props.fills || o.props.stroke || o.props.effects),
};
