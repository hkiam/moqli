/**
 * Dev Mode (Welle 14.1): Box-Modell wie in Figma – verschachtelte Rahmen für Abstand zum Elternrahmen,
 * Kontur, Innenabstand und Inhalt mit Werten – und die Einheitenwahl (px, rem, pt, dp; rem-Basis).
 */
import type { ReactNode } from "react";
import { Select, SpinButton } from "@fluentui/react-components";
import { DEV_UNITS, DEV_UNIT_LABEL, cleanRemBase, toUnit, type DevUnit, type UnitPrefs } from "@moqli/io-code";
import type { BoxModel, Sides } from "./boxmodel.ts";
import { setUnitPrefs } from "./devunits.ts";
import "./devmode.css";

/** Einheitenwahl (gilt für Inspektor und erzeugten Code, gemerkt je Nutzer) */
export function UnitSwitch({ prefs }: { prefs: UnitPrefs }) {
  return (
    <div className="unit-switch" onKeyDown={(e) => e.stopPropagation()}>
      <Select size="small" value={prefs.unit} aria-label="Einheit" title="Einheit für Maße, Abstände und Schriftgrößen – auch im Code"
        onChange={(_, d) => setUnitPrefs({ unit: d.value as DevUnit })}>
        {DEV_UNITS.map((u) => <option key={u} value={u}>{DEV_UNIT_LABEL[u]}</option>)}
      </Select>
      {prefs.unit === "rem" && (
        <label className="rem-base">1rem =
          <SpinButton size="small" value={prefs.remBase} min={1} max={100} aria-label="rem-Basis in px"
            onChange={(_, d) => { const v = d.value ?? (d.displayValue !== undefined ? Number(d.displayValue.replace(",", ".")) : NaN); setUnitPrefs({ remBase: cleanRemBase(v) }); }} />
          px
        </label>
      )}
    </div>
  );
}

function Ring({ kind, label, sides, fmt, children }: { kind: string; label: string; sides: Sides | undefined; fmt: (v: number) => string; children: ReactNode }) {
  const v = (s: keyof Sides) => (sides ? fmt(sides[s]) : "–");
  return (
    <div className={`box-ring ${kind}${sides ? "" : " empty"}`}>
      <span className="box-label">{label}</span>
      <span className="box-v top">{v("top")}</span>
      <div className="box-mid">
        <span className="box-v left">{v("left")}</span>
        {children}
        <span className="box-v right">{v("right")}</span>
      </div>
      <span className="box-v bottom">{v("bottom")}</span>
    </div>
  );
}

export function BoxModelView({ box, prefs }: { box: BoxModel; prefs: UnitPrefs }) {
  // im Kasten nur Zahlen (die Einheit steht darunter), damit auch rem-Werte hineinpassen
  const fmt = (v: number) => String(toUnit(v, prefs));
  const borderLabel = box.border ? `Kontur · ${box.border.align === "inside" ? "innen" : box.border.align === "outside" ? "außen" : "mittig"}` : "Kontur";
  return (
    <section className="box-model" aria-label="Box-Modell">
      <Ring kind="parent" label={box.parent ? `Abstand zu „${box.parent.name}“` : "Abstand zum Elternrahmen"} sides={box.parent} fmt={fmt}>
        <Ring kind="border" label={borderLabel} sides={box.border} fmt={fmt}>
          <Ring kind="padding" label="Innenabstand" sides={box.padding} fmt={fmt}>
            <div className="box-content" title={`Inhalt ${fmt(box.content.w)} × ${fmt(box.content.h)} ${prefs.unit} · Ebene ${fmt(box.size.w)} × ${fmt(box.size.h)} ${prefs.unit}`}><span>{fmt(box.content.w)}</span> <span>× {fmt(box.content.h)}</span></div>
          </Ring>
        </Ring>
      </Ring>
      <div className="hint">Werte in {prefs.unit}{prefs.unit === "rem" ? ` (1rem = ${prefs.remBase}px)` : prefs.unit === "px" ? "" : " – 1:1 zu px bei 1x"}</div>
    </section>
  );
}
