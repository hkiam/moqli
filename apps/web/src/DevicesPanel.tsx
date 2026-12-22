/**
 * Geräte & Breakpoints an einem Ort: Bildschirme der Seite mit Gerät und Ausrichtung (einzeln oder für alle
 * setzen), die Breakpoints der Datei samt der Stufe, in die jeder Bildschirm fällt, und der Sprung in die
 * Mehrbreiten-Ansicht (Breiten, Geräte-Sets, Textgröße).
 */
import { useMemo, useState } from "react";
import { Button, Menu, MenuGroup, MenuGroupHeader, MenuItem, MenuList, MenuPopover, MenuTrigger, Select, ToggleButton, Tooltip } from "@fluentui/react-components";
import { AddRegular, PhoneLaptopRegular, ArrowRotateClockwiseRegular, ZoomFitRegular, LinkRegular, LinkDismissRegular, CopyAddRegular } from "@fluentui/react-icons";
import {
  breakpointCollections, breakpointList, canRotate, DEVICE_GROUP_LABEL, DEVICE_PROFILES, deviceProfile, modeForWidth, screenVersions, SIZE_CLASSES, sizeClassFor,
  type DeviceSetting, type MoqliDocument, type Node,
} from "@moqli/model";
import { breakpointName } from "./BreakpointView.tsx";

const GROUPS = ["phone", "tablet", "desktop"] as const;

function DeviceSelect({ value, onChange, disabled, label }: { value: string | undefined; onChange(id: string | undefined): void; disabled?: boolean; label: string }) {
  return (
    <Select size="small" aria-label={label} value={value ?? ""} disabled={disabled} onChange={(_, d) => onChange(d.value || undefined)}>
      <option value="">Kein Gerät</option>
      {GROUPS.map((g) => (
        <optgroup key={g} label={DEVICE_GROUP_LABEL[g]}>
          {DEVICE_PROFILES.filter((p) => p.group === g).map((p) => <option key={p.id} value={p.id}>{p.name} · {p.width}×{p.height}</option>)}
        </optgroup>
      ))}
    </Select>
  );
}

export interface DevicesPanelProps {
  doc: MoqliDocument;
  /** oberste Rahmen der Seite */
  screens: Node[];
  selectedId: string | undefined;
  editable: boolean;
  onDevice(id: string, device: DeviceSetting | undefined): void;
  onZoom(id: string): void;
  onBreakpoints(id: string): void;
  onCreateBreakpoints(points: { name: string; minWidth: number }[]): void;
  onEditVariables(): void;
  /** Gerätefassung anlegen: Kopie mit verknüpften Inhalten für dieses Gerät */
  onCreateVersion(id: string, profile: string): void;
  /** Bildschirm aus seinen Fassungen lösen */
  onUnlinkVersion(id: string): void;
}

export function DevicesPanel({ doc, screens, selectedId, editable, onDevice, onZoom, onBreakpoints, onCreateBreakpoints, onEditVariables, onCreateVersion, onUnlinkVersion }: DevicesPanelProps) {
  const [all, setAll] = useState("");
  const collections = useMemo(() => breakpointCollections(doc), [doc]);
  const frames = screens.filter((n) => ["frame", "component", "instance", "section"].includes(n.type) && n.type !== "section");
  const setProfile = (n: Node, id: string | undefined) => {
    if (!id) { onDevice(n.id, undefined); return; }
    const p = deviceProfile(id)!;
    const next: DeviceSetting = { ...(n.device ?? {}), profile: id };
    if (!canRotate(p)) delete next.landscape;
    onDevice(n.id, next);
  };

  return (
    <div className="devices-panel">
      <section>
        <h3>Bildschirme dieser Seite <small className="muted">{frames.length}</small></h3>
        {!frames.length && <p className="hint">Keine Rahmen auf dieser Seite.</p>}
        {editable && frames.length > 1 && (
          <div className="devices-all">
            <DeviceSelect label="Gerät für alle Bildschirme" value={all || undefined} onChange={(v) => setAll(v ?? "")} />
            <Button size="small" disabled={!all} onClick={() => { for (const n of frames) setProfile(n, all); }}>Für alle setzen</Button>
          </div>
        )}
        <ul className="devices-list">
          {frames.map((n) => {
            const p = deviceProfile(n.device?.profile);
            const bp = collections[0];
            const mode = bp ? modeForWidth(bp, n.size.x) : undefined;
            return (
              <li key={n.id} className={n.id === selectedId ? "on" : undefined}>
                <button type="button" className="devices-name" onClick={() => onZoom(n.id)} title="Zeigen und wählen">
                  <strong>{n.name}</strong>
                  <small className="muted">{Math.round(n.size.x)} × {Math.round(n.size.y)} · {SIZE_CLASSES.find((c) => c.id === sizeClassFor(n.size.x))!.name}{mode ? ` · ${bp!.modes.find((m) => m.id === mode)?.name}` : ""}</small>
                </button>
                <div className="devices-row">
                  <DeviceSelect label={`Gerät für ${n.name}`} value={n.device?.profile} disabled={!editable} onChange={(id) => setProfile(n, id)} />
                  {p && canRotate(p) && (
                    <ToggleButton size="small" appearance="subtle" checked={!!n.device?.landscape} disabled={!editable} icon={<ArrowRotateClockwiseRegular />}
                      title={n.device?.landscape ? "Querformat – zurück ins Hochformat" : "Ins Querformat drehen"} aria-label="Querformat"
                      onClick={() => onDevice(n.id, { ...n.device!, landscape: n.device?.landscape ? undefined : true })} />
                  )}
                  <Button size="small" appearance="subtle" icon={<PhoneLaptopRegular />} title="In mehreren Breiten und Textgrößen zeigen" aria-label="Breakpoints zeigen" onClick={() => onBreakpoints(n.id)} />
                  <Button size="small" appearance="subtle" icon={<ZoomFitRegular />} title="Zeigen" aria-label="Zeigen" onClick={() => onZoom(n.id)} />
                  {editable && (
                    <Menu>
                      <MenuTrigger disableButtonEnhancement>
                        <Button size="small" appearance="subtle" icon={<CopyAddRegular />} title="Gerätefassung anlegen – Texte und Bilder bleiben verknüpft, das Layout gilt je Fassung" aria-label="Gerätefassung anlegen" />
                      </MenuTrigger>
                      <MenuPopover>
                        <MenuList>
                          {GROUPS.map((g) => (
                            <MenuGroup key={g}>
                              <MenuGroupHeader>{DEVICE_GROUP_LABEL[g]}</MenuGroupHeader>
                              {DEVICE_PROFILES.filter((p) => p.group === g).map((p) => <MenuItem key={p.id} secondaryContent={`${p.width}×${p.height}`} onClick={() => onCreateVersion(n.id, p.id)}>{p.name}</MenuItem>)}
                            </MenuGroup>
                          ))}
                        </MenuList>
                      </MenuPopover>
                    </Menu>
                  )}
                </div>
                {(() => {
                  const versions = screenVersions(doc, n.id);
                  if (!versions.length) return null;
                  return (
                    <div className="devices-versions">
                      <LinkRegular aria-label="Verknüpfte Fassungen" />
                      {versions.map((v) => <button type="button" key={v.id} className="chip" title={`${Math.round(v.size.x)} × ${Math.round(v.size.y)} · ${SIZE_CLASSES.find((c) => c.id === sizeClassFor(v.size.x))!.name}`} onClick={() => onZoom(v.id)}>{v.name}</button>)}
                      {editable && <Tooltip content="Aus den Fassungen lösen (Inhalte nicht mehr teilen)" relationship="label"><Button size="small" appearance="subtle" icon={<LinkDismissRegular />} aria-label="Verknüpfung lösen" onClick={() => onUnlinkVersion(n.id)} /></Tooltip>}
                    </div>
                  );
                })()}
              </li>
            );
          })}
        </ul>
      </section>

      <section>
        <h3>Breakpoints</h3>
        {collections.length ? collections.map((c) => (
          <div key={c.id} className="devices-bp">
            <div className="devices-bp-head"><strong>{c.name}</strong>{editable && <Button size="small" appearance="subtle" onClick={onEditVariables}>In Variablen bearbeiten</Button>}</div>
            <ol className="devices-scale">
              {breakpointList(c).map((b, i, list) => (
                <li key={b.modeId}>
                  <span>{b.name}</span>
                  <small className="muted">{b.minWidth}{list[i + 1] ? `–${list[i + 1]!.minWidth - 1}` : "+"} px</small>
                  <small className="muted">{frames.filter((f) => modeForWidth(c, f.size.x) === b.modeId).length} Bildschirme</small>
                </li>
              ))}
            </ol>
          </div>
        )) : (
          <>
            <p className="hint">Breakpoints sind eine Variablen-Collection „Breite“: je Stufe ein Mode. Werte wie Schriftgröße, Abstände oder Sichtbarkeit können dann je Breite abweichen – im Prototyp, in der Mehrbreiten-Ansicht und im React-Export (Media Queries).</p>
            {editable && (
              <div className="buttons start">
                <Button size="small" icon={<AddRegular />} onClick={() => onCreateBreakpoints([0, 768, 1280].map((w) => ({ name: breakpointName(w), minWidth: w })))}>Mobil · Tablet · Desktop anlegen</Button>
              </div>
            )}
          </>
        )}
      </section>

      <section>
        <h3>Prüfen</h3>
        <p className="hint">Mehrbreiten-Ansicht zeigt den gewählten Bildschirm nebeneinander in Breiten oder Geräte-Sets, mit Textgröße bis 200 % und markierten Überläufen.</p>
        <div className="buttons start">
          <Button size="small" icon={<PhoneLaptopRegular />} disabled={!selectedId && !frames.length} onClick={() => onBreakpoints(selectedId ?? frames[0]!.id)}>Mehrbreiten-Ansicht öffnen</Button>
        </div>
      </section>
    </div>
  );
}
