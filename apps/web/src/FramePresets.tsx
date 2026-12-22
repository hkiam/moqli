/**
 * Rechte Leiste beim Frame-Werkzeug (wie Figma): Vorlagen nach Gruppen mit Suche und Umschalter Hoch/Quer.
 * Ein Klick legt einen Frame dieser Größe an; das Aufziehen auf der Fläche bleibt daneben möglich.
 */
import { useMemo, useState } from "react";
import { Input, ToggleButton } from "@fluentui/react-components";
import { SearchRegular } from "@fluentui/react-icons";
import { groupPresets, presetSize, type FramePreset, type Orientation } from "./framePresets.ts";

const KEY = "moqli.framePresets.orientation";
const loadOrientation = (): Orientation => { try { return localStorage.getItem(KEY) === "landscape" ? "landscape" : "portrait"; } catch { return "portrait"; } };

export function FramePresets({ onPick }: { onPick(p: FramePreset, o: Orientation): void }) {
  const [query, setQuery] = useState("");
  const [orientation, setOrientation] = useState<Orientation>(loadOrientation);
  const groups = useMemo(() => groupPresets(query, orientation), [query, orientation]);
  const orient = (o: Orientation) => { setOrientation(o); try { localStorage.setItem(KEY, o); } catch { /* privat */ } };

  return (
    <div className="inspect frame-presets">
      <header className="inspect-head">
        <div className="inspect-title">
          <div className="type">Frame-Werkzeug</div>
          <h2>Frame-Vorlagen</h2>
          <div className="hint">Vorlage wählen oder auf der Fläche einen Frame aufziehen</div>
        </div>
      </header>
      <div className="frame-presets-tools">
        <Input size="small" type="search" aria-label="Vorlagen durchsuchen" placeholder="Suchen (z. B. iPhone, A4, 1080×1920)" contentBefore={<SearchRegular />}
          value={query} onChange={(_, d) => setQuery(d.value)} />
        <div className="frame-presets-orient" role="group" aria-label="Ausrichtung">
          {(["portrait", "landscape"] as const).map((o) => (
            <ToggleButton key={o} size="small" appearance="subtle" checked={orientation === o} aria-pressed={orientation === o} onClick={() => orient(o)}>{o === "portrait" ? "Hoch" : "Quer"}</ToggleButton>
          ))}
        </div>
      </div>
      <div className="inspect-body" role="region" aria-label="Frame-Vorlagen">
        {!groups.length && <p className="frame-presets-empty">Keine Vorlage zu „{query}“.</p>}
        {groups.map((g) => (
          <section key={g.group} className="frame-presets-group">
            <h3>{g.label}</h3>
            <ul>
              {g.items.map((p) => {
                const s = presetSize(p, orientation);
                return (
                  <li key={p.id}>
                    <button type="button" onClick={() => onPick(p, orientation)} title={`Frame „${p.name}“ mit ${s.x} × ${s.y} anlegen`}>
                      <span className="name">{p.name}</span><span className="size">{s.x} × {s.y}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
