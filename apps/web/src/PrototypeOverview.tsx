/**
 * Inspektor ohne Auswahl im Modus „Prototyp“ (Welle 12.1, wie Figma UI3): Gerät und Hintergrund fürs Präsentieren
 * (im Dokument an der Seite gespeichert) und die Abläufe der Seite mit „▶ ab hier“ und Beschreibung.
 */
import { useEffect, useState } from "react";
import { Button, Select, Textarea } from "@fluentui/react-components";
import { PlayRegular } from "@fluentui/react-icons";
import type { MoqliDocument, Node } from "@moqli/model";
import { colorToHex } from "./editing.ts";
import { Fold } from "./Fold.tsx";
import { ColorField } from "./PropertiesEditor.tsx";
import { pageFlows, pagePrototype, PRESENT_BACKGROUND, PRESENT_DEVICES, type PresentDevice } from "./protosettings.ts";

export function PrototypeOverview({ doc, pageId, onEdit, onSelect, onPresent }: {
  doc: MoqliDocument; pageId: string;
  /** Bearbeiten: Felder von Seite bzw. Bildschirm ändern (ohne: nur lesen) */
  onEdit?: ((id: string, patch: Partial<Node>) => void) | undefined;
  onSelect(address: string): void;
  /** Präsentieren ab einem Bildschirm (ohne: ab dem ersten Ablauf) */
  onPresent?: ((start?: string) => void) | undefined;
}) {
  const page = doc.nodes[pageId];
  if (!page) return null;
  const device = page.prototype?.device ?? "auto";
  const bg = page.prototype?.background ?? PRESENT_BACKGROUND;
  const flows = pageFlows(doc, pageId);
  const setPage = (patch: Parameters<typeof pagePrototype>[1]) => onEdit?.(pageId, pagePrototype(page, patch));
  const deviceLabel = PRESENT_DEVICES.find(([k]) => k === device)?.[1] ?? device;

  return (
    <div className="page-inspector proto-overview">
      <header><div className="type">Prototyp</div><h2 title={page.name}>{page.name}</h2></header>
      <Fold id="proto-present" title="Präsentieren" summary={deviceLabel}>
        <section>
          <label className="numfield wide"><span>Gerät</span>
            <Select size="small" aria-label="Gerät beim Präsentieren" value={device} disabled={!onEdit}
              onChange={(_, d) => setPage({ device: d.value === "auto" ? undefined : d.value as PresentDevice })}>
              {PRESENT_DEVICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
          </label>
          {onEdit
            ? <div className="page-bg"><span>Hintergrund</span><ColorField label="Hintergrund beim Präsentieren" paint={{ type: "solid", color: bg, opacity: 1, visible: true, blendMode: "normal" }}
                onChange={(p) => { if (p.type === "solid") setPage({ background: { ...p.color, a: 1 } }); }} /></div>
            : <div className="prop"><span className="swatch" style={{ background: colorToHex(bg) }} aria-hidden /> Hintergrund <code>{colorToHex(bg)}</code></div>}
          <p className="hint">Gilt für alle, die diese Seite präsentieren; im Player lässt sich das Gerät nur für die eigene Sitzung umstellen.</p>
        </section>
      </Fold>
      <Fold id="proto-flows" title="Abläufe" summary={flows.length ? String(flows.length) : undefined}
        action={onPresent && <Button size="small" appearance="subtle" icon={<PlayRegular />} aria-label="Präsentieren" title="Präsentieren (erster Ablauf)" onClick={() => onPresent()} />}>
        <section>
          {flows.length ? (
            <ul className="proto-flow-list">
              {flows.map((f) => (
                <li key={f.id} className="proto-flow">
                  <div className="proto-flow-head">
                    <button type="button" className="page-list-item" title={`Bildschirm „${f.frame}“ wählen`} onClick={() => onSelect(f.id)}>
                      <span className="proto-flag-icon" aria-hidden>⚑</span><span className="grow">{f.name}</span><small className="muted">{f.frame}</small>
                    </button>
                    {onPresent && <Button size="small" appearance="subtle" icon={<PlayRegular />} title={`„${f.name}“ präsentieren`} onClick={() => onPresent(f.id)}>ab hier</Button>}
                  </div>
                  {onEdit
                    ? <FlowDescription value={f.description ?? ""} onCommit={(description) => {
                        const n = doc.nodes[f.id];
                        if (n?.prototype?.start) onEdit(f.id, { prototype: { ...n.prototype, start: { name: n.prototype.start.name, ...(description.trim() ? { description: description.trim() } : {}) } } });
                      }} />
                    : f.description && <p className="proto-flow-desc">{f.description}</p>}
                </li>
              ))}
            </ul>
          ) : <p className="hint">Noch keine Abläufe. Bildschirm wählen und unter „Ablauf“ einen Startpunkt benennen.</p>}
        </section>
      </Fold>
      <section className="proto-overview-hints">
        <p className="hint">{onEdit ? "Am blauen Griff einer gewählten Ebene ziehen und auf einem Bildschirm loslassen verbindet beide. Ein Klick auf einen Pfeil wählt die Verbindung; ihre Spitze lässt sich auf einen anderen Bildschirm ziehen, Entf löscht sie. " : ""}▶ oben rechts spielt den Prototyp ab, ab dem gewählten Bildschirm.</p>
      </section>
    </div>
  );
}

/** Beschreibung eines Ablaufs: übernimmt beim Verlassen des Felds (ein Rückgängig-Schritt) */
function FlowDescription({ value, onCommit }: { value: string; onCommit(v: string): void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Textarea size="small" className="proto-flow-desc-input" aria-label="Beschreibung des Ablaufs" placeholder="Beschreibung hinzufügen …" value={text} resize="vertical"
      onChange={(_, d) => setText(d.value)} onBlur={() => { if (text !== value) onCommit(text); }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") { setText(value); (e.target as HTMLElement).blur(); } }} />
  );
}
