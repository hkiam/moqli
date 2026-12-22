/**
 * Farbstudio: Basisfarbe im OKLCH-Farbraum wählen, Harmonien ansehen, Tonleitern 50–950 erzeugen und als
 * Farbvariablen (mit Modes) anlegen, Gamut prüfen (sRGB/P3) – und die Kontrastmatrix aller Farbtoken einer
 * Collection je Mode mit Korrekturvorschlägen (WCAG 2.2, APCA).
 */
import { useMemo, useState } from "react";
import { Badge, Button, Field, Input, Select, Slider, Tab, TabList, Checkbox } from "@fluentui/react-components";
import {
  colorTokens, contrastMatrix, fromOklch, gamutOf, harmony, HARMONY_LABEL, hexOf, oklchCss, parseHex, scaleVariables,
  suggestFix, toOklch, tokenRole, tonalScale, type ColorToken, type ContrastPair, type Harmony, type Oklch,
} from "@moqli/io-code";
import { selectableModes, type Color, type MoqliDocument } from "@moqli/model";
import { Modal, notify } from "./ui.tsx";
import { newId } from "./editing.ts";
import type { VariableWrite } from "./VariablesDialog.tsx";

interface Props { doc: MoqliDocument; editable: boolean; onClose(): void; onWrite(w: VariableWrite): void }

const GAMUT_LABEL = { srgb: "sRGB", p3: "nur P3", outside: "außerhalb P3" } as const;
const LEVEL_COLOR = { AAA: "success", AA: "success", "AA-large": "warning", fail: "danger" } as const;

export function ColorStudio({ doc, editable, onClose, onWrite }: Props) {
  const [tab, setTab] = useState<"create" | "matrix">("create");
  return (
    <Modal title="Farbstudio" onClose={onClose} wide>
      <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as typeof tab)} size="small">
        <Tab value="create">Farben erzeugen</Tab>
        <Tab value="matrix">Kontrastmatrix</Tab>
      </TabList>
      {tab === "create" ? <Create doc={doc} editable={editable} onWrite={onWrite} /> : <Matrix doc={doc} editable={editable} onWrite={onWrite} />}
    </Modal>
  );
}

function Swatch({ color, label, title, onClick }: { color: Color; label?: string; title?: string; onClick?: () => void }) {
  const dark = toOklch(color).l < 0.6;
  return (
    <button type="button" className="cs-swatch" style={{ background: hexOf(color), color: dark ? "#fff" : "#000" }} title={title ?? hexOf(color)} onClick={onClick} disabled={!onClick}>
      {label}
    </button>
  );
}

function Create({ doc, editable, onWrite }: Omit<Props, "onClose">) {
  const [o, setO] = useState<Oklch>(() => toOklch({ r: 0.2, g: 0.4, b: 0.8, a: 1 }));
  const [hexText, setHexText] = useState("#3366cc");
  const [kind, setKind] = useState<Harmony>("complementary");
  const [name, setName] = useState("primary");
  const cols = Object.values(doc.variableCollections).filter((c) => !c.extends && !c.library).sort((a, b) => a.name.localeCompare(b.name));
  const [target, setTarget] = useState<string>("__new");
  const [newName, setNewName] = useState("Farben");

  const base = fromOklch(o);
  const gamut = gamutOf(o);
  const scale = useMemo(() => tonalScale(base), [base.r, base.g, base.b]); // eslint-disable-line react-hooks/exhaustive-deps
  const setColor = (c: Color) => { setO(toOklch(c)); setHexText(hexOf(c)); };
  const setPart = (p: Partial<Oklch>) => { const n = { ...o, ...p }; setO(n); setHexText(hexOf(fromOklch(n))); };
  const existing = target !== "__new" ? Object.values(doc.variables).filter((v) => v.collectionId === target && v.name.startsWith(`${name.trim()}/`)).length : 0;

  const create = () => {
    const r = scaleVariables(doc, scale, name, target === "__new" ? { newCollection: newName.trim() || "Farben" } : { collectionId: target }, newId);
    onWrite({ ...(r.collection ? { collections: { [r.collection.id]: r.collection } } : {}), variables: r.variables });
    if (r.collection) setTarget(r.collection.id);
    notify(`${Object.keys(r.variables).length} Variablen „${name.trim()}/…“ ${existing ? "aktualisiert" : "angelegt"}`, "success");
  };

  return (
    <div className="cs-create">
      <section className="cs-base">
        <div className="cs-preview" style={{ background: hexOf(base) }} />
        <div className="cs-fields">
          <div className="row-form">
            <Field label="Hex" size="small">
              <Input size="small" value={hexText} onChange={(_, d) => { setHexText(d.value); const c = parseHex(d.value); if (c) setO(toOklch(c)); }} />
            </Field>
            <input type="color" aria-label="Farbe wählen" value={hexOf(base)} onChange={(e) => setColor(parseHex(e.target.value)!)} />
            <Badge appearance="tint" color={gamut === "srgb" ? "success" : gamut === "p3" ? "warning" : "danger"} title="Wunschfarbe im OKLCH-Raum; außerhalb von sRGB wird die Buntheit für die Anzeige verringert">{GAMUT_LABEL[gamut]}</Badge>
          </div>
          <Field label={`Helligkeit L ${(o.l * 100).toFixed(1)} %`} size="small"><Slider size="small" min={0} max={1000} value={Math.round(o.l * 1000)} onChange={(_, d) => setPart({ l: d.value / 1000 })} /></Field>
          <Field label={`Buntheit C ${o.c.toFixed(3)}`} size="small"><Slider size="small" min={0} max={370} value={Math.round(o.c * 1000)} onChange={(_, d) => setPart({ c: d.value / 1000 })} /></Field>
          <Field label={`Farbton H ${o.h.toFixed(0)}°`} size="small"><Slider size="small" min={0} max={360} value={Math.round(o.h)} onChange={(_, d) => setPart({ h: d.value })} className="cs-hue" /></Field>
          <code className="small">{oklchCss(o)}</code>
        </div>
      </section>

      <section>
        <div className="row-form">
          <h4>Harmonien</h4>
          <Select size="small" value={kind} onChange={(_, d) => setKind(d.value as Harmony)} aria-label="Harmonie">
            {(Object.keys(HARMONY_LABEL) as Harmony[]).map((k) => <option key={k} value={k}>{HARMONY_LABEL[k]}</option>)}
          </Select>
        </div>
        <div className="cs-row">
          <Swatch color={base} label="Basis" />
          {harmony(o, kind).map((h, i) => <Swatch key={i} color={fromOklch(h)} label={`${Math.round(h.h)}°`} title={`${hexOf(fromOklch(h))} – als Basis übernehmen`} onClick={() => setColor(fromOklch(h))} />)}
        </div>
      </section>

      <section>
        <h4>Tonleiter</h4>
        <div className="cs-scale">
          {scale.map((s) => (
            <div key={s.step} className={`cs-step${s.base ? " base" : ""}`}>
              <Swatch color={s.color} label={String(s.step)} title={`${s.hex} · ${oklchCss(s.oklch)}${s.mapped ? " · auf sRGB abgebildet" : ""}`} />
              <small>{s.hex}</small>
              <small className={s.onWhite >= 4.5 ? "ok" : "muted"} title="Kontrast auf Weiß">W {s.onWhite.toFixed(1)}</small>
              <small className={s.onBlack >= 4.5 ? "ok" : "muted"} title="Kontrast auf Schwarz">S {s.onBlack.toFixed(1)}</small>
              {s.mapped && <small className="warn" title="Wunschfarbe liegt außerhalb von sRGB">P3</small>}
            </div>
          ))}
        </div>
        {editable && (
          <div className="row-form cs-target">
            <Field label="Name" size="small"><Input size="small" value={name} onChange={(_, d) => setName(d.value)} /></Field>
            <Field label="Collection" size="small">
              <Select size="small" value={target} onChange={(_, d) => setTarget(d.value)}>
                <option value="__new">Neue Collection …</option>
                {cols.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.modes.length} Modes)</option>)}
              </Select>
            </Field>
            {target === "__new" && <Field label="Name der Collection" size="small"><Input size="small" value={newName} onChange={(_, d) => setNewName(d.value)} /></Field>}
            <Button appearance="primary" size="small" disabled={!name.trim()} onClick={create}>{existing ? `${existing} Variablen aktualisieren` : "Als Variablen anlegen"}</Button>
          </div>
        )}
        <p className="hint">Je Stufe eine Farbvariable <code>{name.trim() || "name"}/50 … /950</code>. Modes mit „Dunkel“/„Dark“ im Namen bekommen die gespiegelte Leiter (50 ↔ 950).</p>
      </section>
    </div>
  );
}

function Matrix({ doc, editable, onWrite }: Omit<Props, "onClose">) {
  const cols = Object.values(doc.variableCollections).filter((c) => !c.extends && Object.values(doc.variables).some((v) => v.collectionId === c.id && v.type === "color")).sort((a, b) => a.name.localeCompare(b.name));
  const [colId, setColId] = useState(cols[0]?.id ?? "");
  const modes = colId ? selectableModes(doc, colId) : [];
  const [modeId, setModeId] = useState("");
  const mode = modes.find((m) => m.id === modeId) ?? modes[0];
  const [filter, setFilter] = useState("");
  const [roles, setRoles] = useState(true);
  const [onlyFail, setOnlyFail] = useState(false);
  const [pick, setPick] = useState<ContrastPair>();

  const tokens = useMemo(() => (colId && mode ? colorTokens(doc, colId, mode.id) : []), [doc, colId, mode?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = tokens.filter((t) => t.name.toLowerCase().includes(filter.toLowerCase()));
  const fgs = (roles ? shown.filter((t) => tokenRole(t.name) !== "bg") : shown).slice(0, 40);
  const bgs = (roles ? shown.filter((t) => tokenRole(t.name) !== "fg") : shown).slice(0, 40);
  const pairs = useMemo(() => new Map(contrastMatrix(fgs, bgs).map((p) => [`${p.fg}|${p.bg}`, p])), [fgs.map((t) => t.id).join(), bgs.map((t) => t.id).join(), tokens]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = [...pairs.values()];
  const fails = all.filter((p) => p.ratio < 4.5).length;
  const byId = new Map(tokens.map((t) => [t.id, t]));
  const rows = onlyFail ? fgs.filter((f) => bgs.some((b) => (pairs.get(`${f.id}|${b.id}`)?.ratio ?? 99) < 4.5)) : fgs;

  if (!cols.length) return <p className="hint">Die Datei hat keine Farbvariablen. Im Reiter „Farben erzeugen“ eine Tonleiter anlegen.</p>;

  const fix = pick ? suggestFix(byId.get(pick.fg)!, byId.get(pick.bg)!, tokens) : undefined;
  const isAlias = (id: string) => { const v = doc.variables[id]?.valuesByMode[mode!.id]; return !!v && typeof v === "object" && "alias" in v; };
  const applyColor = (t: ColorToken, c: Color) => {
    const v = doc.variables[t.id]!;
    onWrite({ variables: { [v.id]: { ...v, valuesByMode: { ...v.valuesByMode, [mode!.id]: { ...c } } } } });
    notify(`${v.name} in „${mode!.name}“ angepasst`, "success");
    setPick(undefined);
  };

  return (
    <div className="cs-matrix">
      <div className="row-form">
        <Select size="small" value={colId} onChange={(_, d) => { setColId(d.value); setModeId(""); setPick(undefined); }} aria-label="Collection">
          {cols.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <Select size="small" value={mode?.id ?? ""} onChange={(_, d) => { setModeId(d.value); setPick(undefined); }} aria-label="Mode">
          {modes.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </Select>
        <Input size="small" placeholder="Filter …" value={filter} onChange={(_, d) => setFilter(d.value)} />
        <Checkbox label="Rollen aus Namen (Text × Fläche)" checked={roles} onChange={(_, d) => setRoles(!!d.checked)} />
        <Checkbox label="Nur Probleme" checked={onlyFail} onChange={(_, d) => setOnlyFail(!!d.checked)} />
      </div>
      <p className="hint">{fgs.length} Vordergründe × {bgs.length} Hintergründe: {fails} Paare unter 4,5:1 (AA für normalen Text). Zelle anklicken für Details und Korrektur.{tokens.length > 40 && " Mit dem Filter weiter eingrenzen."}</p>
      <div className="cs-grid-wrap">
        <table className="cs-grid">
          <thead><tr><th />{bgs.map((b) => <th key={b.id} title={b.name}><span className="cs-dot" style={{ background: hexOf(b.color) }} /><span className="cs-vert">{b.name}</span></th>)}</tr></thead>
          <tbody>
            {rows.map((f) => (
              <tr key={f.id}>
                <th title={f.name}><span className="cs-dot" style={{ background: hexOf(f.color) }} />{f.name}</th>
                {bgs.map((b) => {
                  const p = pairs.get(`${f.id}|${b.id}`);
                  if (!p) return <td key={b.id} className="cs-same" />;
                  return (
                    <td key={b.id} className={`cs-cell ${p.level}${pick === p ? " on" : ""}`} style={{ background: hexOf(b.color), color: hexOf(f.color) }} title={`${f.name} auf ${b.name}: ${p.ratio.toFixed(2)}:1 · APCA Lc ${p.apca.toFixed(0)}`} onClick={() => setPick(p)}>
                      {p.ratio.toFixed(1)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pick && (
        <div className="cs-detail">
          <div className="cs-sample" style={{ background: hexOf(byId.get(pick.bg)!.color), color: hexOf(byId.get(pick.fg)!.color) }}>
            <span style={{ fontSize: 16 }}>Beispieltext 16 px</span> <b style={{ fontSize: 24 }}>Groß 24 px</b>
          </div>
          <div>
            <b>{byId.get(pick.fg)!.name}</b> auf <b>{byId.get(pick.bg)!.name}</b>: {pick.ratio.toFixed(2)}:1{" "}
            <Badge appearance="tint" color={LEVEL_COLOR[pick.level]}>{pick.level === "AA-large" ? "nur großer Text" : pick.level === "fail" ? "zu wenig" : pick.level}</Badge>{" "}
            <span className="muted">APCA Lc {pick.apca.toFixed(0)}</span>
          </div>
          {pick.ratio < 4.5 && fix && (
            <div className="cs-fix">
              {fix.adjusted && (
                <div className="row-form">
                  <Swatch color={fix.adjusted.color} />
                  <span>Gleicher Farbton, andere Helligkeit: <code>{fix.adjusted.hex}</code> → {fix.adjusted.ratio.toFixed(2)}:1</span>
                  {editable && <Button size="small" title={isAlias(pick.fg) ? "Der Wert ist ein Alias; er wird in diesem Mode durch die Farbe ersetzt" : undefined} onClick={() => applyColor(byId.get(pick.fg)!, fix.adjusted!.color)}>{isAlias(pick.fg) ? "Vordergrund anpassen (Alias lösen)" : "Vordergrund anpassen"}</Button>}
                </div>
              )}
              {fix.alternatives.length > 0 && <div className="small">Stattdessen verwenden: {fix.alternatives.map((a) => `${a.name} (${a.ratio.toFixed(1)}:1)`).join(", ")}</div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
