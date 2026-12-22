/**
 * Barrierefreiheit im Editor: Sofort-Hinweise zur gewählten Ebene mit Schnellkorrekturen, Fokusreihenfolge per
 * Ziehen, Vorschläge für Rollen und Namen (Regeln, optional KI) und der Abnahmebericht.
 */
import { useEffect, useState } from "react";
import { Badge, Button, Checkbox, Input, Spinner } from "@fluentui/react-components";
import { ArrowDownRegular, ArrowUpRegular, ReOrderDotsVerticalRegular } from "@fluentui/react-icons";
import { suggestFix, type A11yIssue, type ContrastResult, type FocusStop } from "@moqli/io-code";
import type { Node, Paint } from "@moqli/model";
import { api, type A11yAnnotation, type A11yItem, type A11ySuggestion } from "./api.ts";
import { Modal, notify } from "./ui.tsx";

type OnA11y = (item: A11yItem | null, address: string) => void;

const plain = (i: A11yItem | undefined): A11yAnnotation => {
  if (!i) return {};
  const { address: _a, updatedAt: _u, updatedBy: _b, updatedVia: _v, ...rest } = i;
  return rest;
};

/** Annotation ergänzen (vorhandene Felder bleiben, außer sie werden überschrieben) */
export async function mergeA11y(fileId: string, address: string, current: A11yItem | undefined, patch: A11yAnnotation): Promise<A11yItem | null> {
  const next: A11yAnnotation = { ...plain(current), ...patch };
  for (const k of Object.keys(next) as (keyof A11yAnnotation)[]) if (next[k] === undefined) delete next[k];
  return api.setA11y(fileId, address, Object.keys(next).length ? next : null);
}

const RULE: Record<A11yIssue["rule"], string> = {
  contrast: "Kontrast", "non-text-contrast": "Nicht-Text-Kontrast", "target-size": "Zielgröße", "missing-name": "Name fehlt", "missing-alt": "Alternativtext", "heading-order": "Überschriften", "focus-order": "Fokusreihenfolge",
};

/**
 * Sofort-Hinweise beim Bearbeiten: Befunde genau dieser Ebene, neu berechnet bei jeder Änderung, mit
 * Schnellkorrekturen (Namen setzen, dekorativ, Zielfläche vergrößern, Textfarbe anpassen).
 */
export function A11yHints({ fileId, address, node, issues, contrast, item, canAnnotate, onA11yChange, onEdit }: {
  fileId: string; address: string; node: Node; issues: A11yIssue[]; contrast: ContrastResult | undefined; item: A11yItem | undefined;
  canAnnotate: boolean; onA11yChange: OnA11y; onEdit?: ((address: string, patch: Partial<Node>) => void) | undefined;
}) {
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const shown = issues.filter((i) => i.severity !== "info");
  if (!shown.length) return null;
  const save = async (patch: A11yAnnotation, msg: string) => {
    setBusy(true);
    try { onA11yChange(await mergeA11y(fileId, address, item, patch), address); notify(msg, "success"); setLabel(""); }
    catch (e) { notify((e as Error).message, "error"); }
    finally { setBusy(false); }
  };
  const ownNode = onEdit && !address.includes(";");
  const fillIndex = node.fills.findIndex((f) => f.visible && f.type === "solid");
  const fill = fillIndex >= 0 ? (node.fills[fillIndex] as Extract<Paint, { type: "solid" }>) : undefined;
  const fix = contrast && contrast.level === "fail" ? suggestFix({ id: "fg", name: "", color: contrast.foreground }, { id: "bg", name: "", color: contrast.background }, [], contrast.required + 0.05).adjusted : undefined;

  return (
    <section className="a11y-hints" aria-live="polite">
      <h3>Barrierefreiheit – Hinweise</h3>
      {shown.map((i, k) => (
        <div key={`${i.rule}-${k}`} className={`a11y-hint ${i.severity}`}>
          <div><Badge size="small" appearance="tint" color={i.severity === "error" ? "danger" : "warning"}>{RULE[i.rule]}</Badge> <span>{i.message}</span>{i.wcag && <span className="hint"> · WCAG {i.wcag}</span>}</div>
          {(i.rule === "missing-name" || i.rule === "missing-alt") && canAnnotate && (
            <form className="row" onSubmit={(e) => { e.preventDefault(); if (label.trim()) void save({ label: label.trim(), ...(i.rule === "missing-alt" ? { role: "img" as const } : {}) }, "Name gespeichert"); }}>
              <Input size="small" placeholder={i.rule === "missing-alt" ? "Alternativtext" : "Zugänglicher Name, z. B. „Suche öffnen“"} value={label} onChange={(_, d) => setLabel(d.value)} aria-label="Zugänglicher Name" />
              <Button size="small" type="submit" disabled={busy || !label.trim()}>Setzen</Button>
              {i.rule === "missing-alt" && <Button size="small" appearance="subtle" disabled={busy} onClick={() => void save({ decorative: true }, "Als dekorativ markiert")}>Dekorativ</Button>}
            </form>
          )}
          {i.rule === "target-size" && i.severity === "error" && ownNode && (
            <Button size="small" onClick={() => onEdit!(address, { size: { x: Math.max(24, node.size.x), y: Math.max(24, node.size.y) } })}>Auf mindestens 24 × 24 px vergrößern</Button>
          )}
          {i.rule === "contrast" && fix && ownNode && fill && !fill.variable && (
            <Button size="small" onClick={() => onEdit!(address, { fills: node.fills.map((f, j) => (j === fillIndex ? { ...fill, color: { ...fix.color, a: fill.color.a } } : f)) })}>
              <span className="swatch-inline" style={{ background: fix.hex }} /> Textfarbe {fix.hex} ({fix.ratio.toFixed(2).replace(".", ",")} : 1)
            </Button>
          )}
          {i.rule === "contrast" && fill?.variable && <div className="hint">Farbe ist an eine Variable gebunden – im Farbstudio (Kontrastmatrix) korrigieren.</div>}
        </div>
      ))}
    </section>
  );
}

/** Fokusreihenfolge eines Frames: per Ziehen (oder Pfeiltasten) sortieren, als Annotationen speichern. */
export function FocusOrderSection({ fileId, stops, a11y, canEdit, onA11yChange, onSelect }: {
  fileId: string; stops: FocusStop[]; a11y: Map<string, A11yItem>; canEdit: boolean; onA11yChange: OnA11y; onSelect(address: string): void;
}) {
  const [list, setList] = useState(stops);
  const [drag, setDrag] = useState<number>();
  const [over, setOver] = useState<number>();
  const [busy, setBusy] = useState(false);
  const key = stops.map((s) => `${s.address}:${s.order}:${s.annotated}`).join("|");
  useEffect(() => setList(stops), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!stops.length) return null;
  const annotated = stops.filter((s) => s.annotated).length;

  const write = async (next: FocusStop[] | null) => {
    setBusy(true);
    try {
      let n = 0;
      for (const [i, s] of (next ?? stops).entries()) {
        const cur = a11y.get(s.address);
        const order = next ? i + 1 : undefined;
        if (cur?.order === order) continue;
        onA11yChange(await mergeA11y(fileId, s.address, cur, { order }), s.address);
        n++;
      }
      notify(next ? `Fokusreihenfolge gespeichert (${n} geändert)` : "Festgelegte Reihenfolge entfernt", "success");
    } catch (e) { notify((e as Error).message, "error"); }
    finally { setBusy(false); }
  };
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= list.length) return;
    const next = [...list];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x!);
    setList(next);
    void write(next);
  };

  return (
    <section className="focus-order">
      <h3>Fokusreihenfolge</h3>
      <p className="hint">{annotated ? `${annotated} von ${stops.length} festgelegt.` : "Noch nicht festgelegt – angenommen wird die Lesereihenfolge."} {canEdit ? "Zum Ändern ziehen oder mit den Pfeilen verschieben." : ""}</p>
      <ol className="focus-list">
        {list.map((s, i) => (
          <li key={s.address} draggable={canEdit && !busy} className={`${drag === i ? "dragging" : ""}${over === i && drag !== i ? " over" : ""}`}
            onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); }}
            onDragOver={(e) => { if (drag === undefined) return; e.preventDefault(); setOver(i); }}
            onDragLeave={() => setOver((o) => (o === i ? undefined : o))}
            onDrop={(e) => { e.preventDefault(); if (drag !== undefined) move(drag, i); setDrag(undefined); setOver(undefined); }}
            onDragEnd={() => { setDrag(undefined); setOver(undefined); }}>
            {canEdit && <ReOrderDotsVerticalRegular className="grip" aria-hidden />}
            <span className={`num${s.annotated ? "" : " auto"}`}>{i + 1}</span>
            <button type="button" className="name" onClick={() => onSelect(s.address)} title={s.annotated ? "festgelegt" : "aus der Lesereihenfolge"}>{s.name}</button>
            {canEdit && <>
              <Button size="small" appearance="transparent" icon={<ArrowUpRegular />} aria-label={`${s.name} nach oben`} disabled={busy || i === 0} onClick={() => move(i, i - 1)} />
              <Button size="small" appearance="transparent" icon={<ArrowDownRegular />} aria-label={`${s.name} nach unten`} disabled={busy || i === list.length - 1} onClick={() => move(i, i + 1)} />
            </>}
          </li>
        ))}
      </ol>
      {canEdit && (
        <div className="row">
          {annotated < stops.length && <Button size="small" disabled={busy} onClick={() => void write(list)}>So festlegen</Button>}
          {annotated > 0 && <Button size="small" appearance="subtle" disabled={busy} onClick={() => void write(null)}>Festlegung entfernen</Button>}
          {busy && <Spinner size="extra-tiny" />}
        </div>
      )}
    </section>
  );
}

const describe = (a: A11yAnnotation) => [
  a.decorative ? "dekorativ" : undefined,
  a.role ? (a.role === "heading" && a.level ? `Überschrift h${a.level}` : `Rolle ${a.role}`) : undefined,
  a.label ? `„${a.label}“` : undefined,
].filter(Boolean).join(" · ");

/** Vorschläge für Rollen, Namen, Alternativtexte und Überschriften eines Frames prüfen und übernehmen */
export function SuggestDialog({ fileId, nodeId, frameName, a11y, onA11yChange, onSelect, onClose }: {
  fileId: string; nodeId: string; frameName: string; a11y: Map<string, A11yItem>; onA11yChange: OnA11y; onSelect(address: string): void; onClose(): void;
}) {
  const [list, setList] = useState<A11ySuggestion[]>();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<"load" | "ai" | "apply" | undefined>("load");
  const [ai, setAi] = useState<{ enabled: boolean; model: string | null }>();
  const [model, setModel] = useState<string | null>(null);

  const load = async (withAi: boolean) => {
    setBusy(withAi ? "ai" : "load");
    try {
      const r = await api.a11ySuggest(fileId, nodeId, withAi);
      setList(r.suggestions);
      setModel(r.model);
      setChosen(new Set(r.suggestions.map((s) => s.address)));
    } catch (e) { notify((e as Error).message, "error"); }
    finally { setBusy(undefined); }
  };
  useEffect(() => { void load(false); api.aiStatus(fileId).then(setAi).catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async () => {
    if (!list) return;
    setBusy("apply");
    let n = 0;
    try {
      for (const s of list) {
        if (!chosen.has(s.address)) continue;
        onA11yChange(await mergeA11y(fileId, s.address, a11y.get(s.address), s.annotation), s.address);
        n++;
      }
      notify(`${n} Annotationen übernommen`, "success");
      onClose();
    } catch (e) { notify((e as Error).message, "error"); }
    finally { setBusy(undefined); }
  };

  return (
    <Modal title={`Barrierefreiheit vorschlagen – ${frameName}`} onClose={onClose} wide>
      <p className="hint">Rollen aus Komponentennamen, Namen für Icon-Schaltflächen, Alternativtexte oder „dekorativ“ für Bilder und Überschriften nach Schriftgröße. Vorhandene Annotationen werden nur ergänzt.{model ? ` Verfeinert mit ${model}.` : ""}</p>
      {busy === "load" && <Spinner size="small" label="Suche Vorschläge …" />}
      {list && !list.length && <p>Keine Vorschläge – alles Erkannte ist bereits annotiert.</p>}
      {list && list.length > 0 && (
        <ul className="a11y-suggest">
          {list.map((s) => (
            <li key={s.address}>
              <Checkbox checked={chosen.has(s.address)} onChange={(_, d) => setChosen((c) => { const n = new Set(c); if (d.checked) n.add(s.address); else n.delete(s.address); return n; })} aria-label={`${s.name} übernehmen`} />
              <button type="button" className="name" onClick={() => onSelect(s.address)}>{s.name}</button>
              <span className="what">{describe(s.annotation)}</span>
              <Badge size="small" appearance="tint" color={s.source === "ai" ? "brand" : "informative"}>{s.source === "ai" ? "KI" : "Regel"}</Badge>
              <div className="hint why">{s.reason}</div>
            </li>
          ))}
        </ul>
      )}
      <div className="row dialog-actions">
        <Button appearance="primary" disabled={!!busy || !chosen.size} onClick={() => void apply()}>{busy === "apply" ? "Übernehme …" : `${chosen.size} übernehmen`}</Button>
        {ai?.enabled && <Button disabled={!!busy} onClick={() => void load(true)}>{busy === "ai" ? "KI arbeitet …" : "Mit KI verfeinern"}</Button>}
        <Button appearance="subtle" onClick={onClose}>Schließen</Button>
      </div>
    </Modal>
  );
}
