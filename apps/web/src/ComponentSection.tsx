/**
 * Komponenten-Abschnitt im Inspektor (Bearbeitungsmodus):
 * - an Instanzen: Varianten wählen, Eigenschaften setzen (Boolean, Text, Instance Swap), tauschen, zur
 *   Hauptkomponente, ablösen;
 * - an Komponenten und Sets: Eigenschaften anlegen, umbenennen, Standardwerte, bevorzugte Instanzen; Instanz erstellen;
 * - an Ebenen in Komponenten: Sichtbarkeit, Text bzw. Instanz an eine Eigenschaft binden.
 */
import { useEffect, useMemo, useState } from "react";
import { useCommitOnUnmount } from "./PropertiesEditor.tsx";
import { Button, Combobox, Input, Menu, Textarea, MenuItem, MenuList, MenuPopover, MenuTrigger, Option, Select, Switch, Tooltip } from "@fluentui/react-components";
import { AddRegular, ArrowResetRegular, ArrowSwapRegular, ArrowUploadRegular, CopyAddRegular, CopySelectRegular, DeleteRegular, LinkDismissRegular, OpenRegular, PhoneLaptopRegular, ShieldTaskRegular } from "@fluentui/react-icons";
import { describePattern, patternsFor, type PatternRule } from "@moqli/io-code";
import {
  adaptiveOptions, componentDeprecation, componentLibrary, componentList, resolveTree, type ResolvedNode, booleanVariantValues, componentPropDefs, findVariant, overrideCount, rootOverrideFields, newPropDef, parseVariantName, propHolder, screenOf, sizeClassFor, soleUnboundTexts, SIZE_CLASSES, variantInfo,
  type AdaptiveVariants, type LibraryRef, type SizeClass, type ComponentPropDef, type ComponentPropValue, type MoqliDocument, type Node, type NodeId,
} from "@moqli/model";

export type PropField = "visible" | "characters" | "swap" | "slot";

export type ComponentAction =
  | { kind: "swap"; componentId: NodeId; /** verschachtelte, nach außen gezeigte Instanz (sonst die Auswahl) */ address?: string }
  | { kind: "main"; componentId: NodeId }
  | { kind: "detach" }
  | { kind: "adaptive"; value: AdaptiveVariants | undefined }
  | { kind: "instance" }
  | { kind: "variants" }
  /** Wert an der gewählten Instanz (undefined = Standard) */
  | { kind: "prop-value"; def: ComponentPropDef; value: ComponentPropValue | undefined; address?: string }
  /** Instanz in einer Hauptkomponente: Eigenschaften nach außen zeigen */
  | { kind: "expose"; value: boolean }
  /** Definitionen am Träger ersetzen (anlegen, umbenennen, Standardwert) */
  | { kind: "prop-defs"; holderId: NodeId; defs: ComponentPropDef[]; changed?: ComponentPropDef; bind?: { nodeIds: NodeId[]; field: PropField; propId: string } }
  | { kind: "prop-remove"; holderId: NodeId; propId: string }
  /** Feld der gewählten Ebene binden (`propId` leer = lösen; `create` legt eine neue Eigenschaft an) */
  | { kind: "prop-bind"; field: PropField; propId?: string; create?: ComponentPropDef["type"] }
  /** Slot der gewählten Instanz leeren (zurück zum Standardinhalt) bzw. seinen Inhalt auswählen */
  | { kind: "slot-clear"; propId: string }
  | { kind: "slot-select"; propId: string }
  /** Instanz: Overrides und Wurzeländerungen in die Hauptkomponente übertragen */
  | { kind: "push" }
  /** Tauschen gegen eine Komponente einer aktivierten Bibliothek, die noch nicht in der Datei liegt */
  | { kind: "swap-library"; option: LibraryOption }
  /** Update der Bibliothek prüfen, aus der die Hauptkomponente stammt */
  | { kind: "library-review"; libraryId: string }
  /** Komponente bzw. Set: Beschreibung und Doku-Links */
  | { kind: "docs"; docs: Node["docs"] | undefined }
  /** Komponente bzw. Set als veraltet markieren (undefined = Markierung aufheben) */
  | { kind: "deprecate"; holderId: NodeId; deprecated: Node["deprecated"] | undefined }
  /** Komponentenset: Varianteneigenschaft umbenennen (name) bzw. einen Wert umbenennen (value) */
  | { kind: "variant-prop"; prop: string; name?: string; value?: { from: string; to: string } }
  | { kind: "variant-prop-add"; name: string; value: string }
  /** Variante hinzufügen (Kopie der gewählten bzw. der ersten Variante) */
  | { kind: "variant-add" }
  /** „+“ → „Variante“ bei den Eigenschaften: einzelne Komponente wird zum Set, im Set kommt eine Varianteneigenschaft hinzu */
  | { kind: "variant-menu" };

const MAX_OPTIONS = 60;
const TYPE_LABEL: Record<ComponentPropDef["type"], string> = { boolean: "Boolean", text: "Text", "instance-swap": "Instance Swap", slot: "Slot" };
const FIELD_TYPE: Record<PropField, ComponentPropDef["type"]> = { visible: "boolean", characters: "text", swap: "instance-swap", slot: "slot" };
const FIELD_LABEL: Record<PropField, string> = { visible: "Sichtbarkeit", characters: "Text", swap: "Instanz", slot: "Slot" };

/** Komponente suchen und wählen (bevorzugte zuerst) */
function ComponentPicker({ doc, value, first, label, placeholder, onPick, library }: { doc: MoqliDocument; value?: NodeId; first?: (c: { id: NodeId; setId?: NodeId }) => boolean; label: string; placeholder?: string; onPick(id: NodeId): void;
  /** zusätzlich Komponenten aktivierter Bibliotheken, die noch nicht in der Datei liegen (beim Öffnen geladen) */
  library?: { load(): Promise<LibraryOption[]>; onPick(o: LibraryOption): void } }) {
  const [query, setQuery] = useState<string>();
  const [libs, setLibs] = useState<LibraryOption[]>();
  const all = useMemo(() => componentList(doc), [doc]);
  // schon übernommene Bibliothekskomponenten stehen als lokale Kopie in der Liste
  const have = useMemo(() => new Set(Object.values(doc.nodes).flatMap((n) => (n.library && (n.type === "component" || n.type === "component-set") ? [n.library.key] : []))), [doc]);
  const matches = useMemo(() => {
    const q = (query ?? "").trim().toLowerCase();
    const list = q ? all.filter((c) => c.name.toLowerCase().includes(q)) : first ? [...all.filter(first), ...all.filter((c) => !first(c))] : all;
    return list.slice(0, MAX_OPTIONS);
  }, [all, query, first]);
  const libMatches = useMemo(() => {
    const q = (query ?? "").trim().toLowerCase();
    return (libs ?? []).filter((o) => !have.has(o.key) && (!q || o.name.toLowerCase().includes(q))).slice(0, Math.max(0, MAX_OPTIONS - matches.length));
  }, [libs, have, query, matches.length]);
  const current = value ? all.find((c) => c.id === value)?.name : undefined;
  return (
    <Combobox size="small" aria-label={label} placeholder={placeholder ?? current ?? "Komponente suchen …"} value={query ?? ""} freeform
      onOpenChange={(_, d) => { if (d.open && library && libs === undefined) { setLibs([]); library.load().then(setLibs).catch(() => setLibs([])); } }}
      onChange={(e) => setQuery((e.target as HTMLInputElement).value)}
      onOptionSelect={(_, d) => {
        setQuery(undefined);
        const v = d.optionValue;
        if (!v || v === value) return;
        if (v.startsWith(LIB_OPTION)) { const o = libMatches.find((x) => libValue(x) === v); if (o) library?.onPick(o); return; }
        onPick(v);
      }}>
      {matches.map((c) => <Option key={c.id} value={c.id} text={c.name}><span>{c.name}{c.page && <span className="muted"> · {c.page}</span>}</span></Option>)}
      {libMatches.map((o) => <Option key={libValue(o)} value={libValue(o)} text={o.name}><span>{o.name}<span className="muted"> · Bibliothek „{o.libraryName}“</span></span></Option>)}
    </Combobox>
  );
}

/** Textfeld, das bei Enter oder Verlassen übernimmt */
function TextField({ value, label, onCommit }: { value: string; label: string; onCommit(v: string): void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const edited = useCommitOnUnmount(() => commit());
  const commit = () => { edited.current = false; if (text !== value) onCommit(text); };
  return <Input size="small" value={text} aria-label={label} onChange={(_, d) => { edited.current = true; setText(d.value); }} onBlur={commit}
    onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { edited.current = false; setText(value); } }} />;
}

const nameOf = (doc: MoqliDocument, id: unknown) => (typeof id === "string" && doc.nodes[id]?.name) || "–";

/** Wert einer Eigenschaft bearbeiten (an Instanz oder als Standard) */
export function ValueEditor({ doc, def, value, label, onChange }: { doc: MoqliDocument; def: ComponentPropDef; value: ComponentPropValue; label: string; onChange(v: ComponentPropValue): void }) {
  const preferred = useMemo(() => new Set(def.preferred ?? []), [def.preferred]);
  const first = useMemo(() => (preferred.size ? (c: { id: NodeId; setId?: NodeId }) => preferred.has(c.id) || (!!c.setId && preferred.has(c.setId)) : undefined), [preferred]);
  if (def.type === "boolean") return <Switch checked={value === true} aria-label={label} onChange={(_, d) => onChange(d.checked)} />;
  if (def.type === "text") return <TextField value={String(value)} label={label} onCommit={onChange} />;
  return <ComponentPicker doc={doc} value={String(value)} first={first} label={label} placeholder={nameOf(doc, value)} onPick={onChange} />;
}

/** Herkunft einer Instanz aus einer Bibliothek: Name, verwendete Version und ein verfügbares Update */
function LibraryOrigin({ lib, info, onReview }: { lib: LibraryRef; info: LibraryInfo | undefined; onReview(): void }) {
  const name = info?.names[lib.id] ?? lib.name;
  const next = info?.updates[lib.id];
  return (
    <div className="prop library-origin">
      <span>Aus Bibliothek{name ? ` „${name}“` : ""} · v{lib.version}</span>
      {next !== undefined && next > lib.version && (
        <Tooltip content={`Version ${next} der Bibliothek ist veröffentlicht – Änderungen prüfen und übernehmen`} relationship="description">
          <Button size="small" appearance="transparent" onClick={onReview}>v{next} verfügbar · Prüfen</Button>
        </Tooltip>
      )}
    </div>
  );
}

/** Komponente einer aktivierten Bibliothek, die noch nicht in der Datei liegt (Tauschen im Inspektor) */
export interface LibraryOption { libraryId: string; libraryName: string; key: string; name: string }
const LIB_OPTION = "lib\u0000";
const libValue = (o: LibraryOption) => `${LIB_OPTION}${o.libraryId}\u0000${o.key}`;

/** Namen der Bibliotheken der Datei und verfügbare Updates (Datei-ID → Name bzw. Version) */
export interface LibraryInfo {
  names: Record<string, string>; updates: Record<string, number>;
  /** Komponenten der aktivierten Bibliotheken (für „Tauschen“) */
  components?(): Promise<LibraryOption[]>;
}

export function ComponentSection({ doc, node, address, multiple, onAction, patterns, libraryInfo }: { doc: MoqliDocument; node: Node; address: string; multiple?: number; onAction(a: ComponentAction): void; /** Pattern-Regeln des Regelwerks */ patterns?: PatternRule[]; libraryInfo?: LibraryInfo }) {
  const nested = address.includes(";");
  const compId = node.type === "instance" ? node.component?.componentId : undefined;
  const comp = compId ? doc.nodes[compId] : undefined;
  const info = useMemo(() => (compId ? variantInfo(doc, compId) : node.type === "component" || node.type === "component-set" ? variantInfo(doc, node.id) : undefined), [doc, compId, node]);
  const sameSet = useMemo(() => (info ? (c: { setId?: NodeId }) => c.setId === info.setId : undefined), [info]);
  const lib = componentLibrary(doc, comp);

  if (node.type === "instance") {
    const inMain = !nested && !!propHolder(doc, node.id);
    const label = comp ? (info ? `${info.setName} / ${comp.name}` : comp.name) : "Komponente fehlt";
    return (
      <section className="component-edit">
        <h3>Instanz</h3>
        <div className="prop"><code title={label}>{label}</code></div>
        {lib && <LibraryOrigin lib={lib} info={libraryInfo} onReview={() => onAction({ kind: "library-review", libraryId: lib.id })} />}
        <InstancePropRows doc={doc} node={node} nested={nested} onAction={onAction} />
        {!nested && info && comp && <AdaptiveRows doc={doc} node={node} onAction={onAction} />}
        {!nested && <ExposedRows doc={doc} node={node} address={address} onAction={onAction} />}
        {inMain && (
          <Switch label="Eigenschaften nach außen zeigen" checked={!!node.exposed} onChange={(_, d) => onAction({ kind: "expose", value: d.checked })}
            title="Die Eigenschaften dieser Instanz erscheinen an jeder Instanz der umgebenden Komponente (Figma „Expose nested instances“)" />
        )}
        <label className="variant-prop">
          <span><ArrowSwapRegular /> Tauschen</span>
          <ComponentPicker doc={doc} value={compId} first={sameSet} label="Instanz tauschen" placeholder="Komponente suchen …" onPick={(id) => onAction({ kind: "swap", componentId: id })}
            {...(libraryInfo?.components ? { library: { load: libraryInfo.components, onPick: (o: LibraryOption) => onAction({ kind: "swap-library", option: o }) } } : {})} />
        </label>
        <div className="row">
          {comp && <Tooltip content="Hauptkomponente zeigen" relationship="label"><Button size="small" icon={<OpenRegular />} onClick={() => onAction({ kind: "main", componentId: comp.id })}>Hauptkomponente</Button></Tooltip>}
          {!nested && <Tooltip content="Instanz ablösen · ⌥⌘B" relationship="label"><Button size="small" icon={<LinkDismissRegular />} onClick={() => onAction({ kind: "detach" })}>Ablösen</Button></Tooltip>}
          {!nested && comp && !lib && (overrideCount(node.component?.overrides) > 0 || rootOverrideFields(doc, node).length > 0) && (
            <Tooltip content="Änderungen dieser Instanz in die Hauptkomponente übernehmen (alle Instanzen folgen)" relationship="label">
              <Button size="small" icon={<ArrowUploadRegular />} onClick={() => onAction({ kind: "push" })}>Übertragen</Button>
            </Tooltip>
          )}
        </div>
        {comp && <DeprecationView doc={doc} node={node} nested={!!nested} onAction={onAction} />}
        {comp && patterns?.length ? <PatternHints name={info ? info.setName : comp.name} patterns={patterns} /> : null}
        {comp && <DocsView docs={comp.docs ?? (info ? doc.nodes[info.setId]?.docs : undefined)} />}
        {!nested && <Bindings doc={doc} node={node} onAction={onAction} />}
      </section>
    );
  }
  if (nested) return null;
  // Mehrfachauswahl (wie Figma): nur, was für mehrere Komponenten gilt – keine Eigenschaften und keine Beschreibung der Hauptebene
  if ((node.type === "component" || node.type === "component-set") && (multiple ?? 1) > 1) {
    return (
      <section className="component-edit">
        <h3>{multiple} Komponenten</h3>
        {info
          ? <p className="hint">Als Varianten kombinieren lassen sich nur einzelne Komponenten, keine Sets oder Varianten.</p>
          : <div className="row"><Button size="small" icon={<CopySelectRegular />} onClick={() => onAction({ kind: "variants" })}>Als Varianten kombinieren</Button></div>}
      </section>
    );
  }
  if (node.type === "component" || node.type === "component-set") {
    const holder = node.type === "component" && doc.nodes[node.parentId ?? ""]?.type === "component-set" ? doc.nodes[node.parentId!]! : node;
    return (
      <section className="component-edit">
        <h3>{node.type === "component-set" ? "Komponentenset" : info ? "Variante" : "Komponente"}</h3>
        {info && node.type === "component-set" && <VariantPropsEditor info={info} onAction={onAction} />}
        {info && node.type === "component" && Object.entries(parseVariantName(node.name)).map(([k, v]) => <div key={k} className="prop">{k} <code>{v}</code></div>)}
        <PropDefs doc={doc} holder={holder} onAction={onAction} />
        <div className="row">
          <Button size="small" icon={<CopyAddRegular />} onClick={() => onAction({ kind: "instance" })}>Instanz erstellen</Button>
          {info && <Button size="small" icon={<AddRegular />} onClick={() => onAction({ kind: "variant-add" })}>Variante</Button>}
        </div>
        {patterns?.length ? <PatternHints name={holder.name} patterns={patterns} /> : null}
        <DocsEditor docs={node.docs} onChange={(docs) => onAction({ kind: "docs", docs })} />
        {!holder.library && <DeprecationEditor doc={doc} holder={holder} onAction={onAction} />}
      </section>
    );
  }
  // Ebene in einer Komponente: Bindungen
  if (!propHolder(doc, node.id)) return null;
  return (
    <section className="component-edit">
      <h3>Eigenschaften der Komponente</h3>
      <Bindings doc={doc} node={node} onAction={onAction} />
    </section>
  );
}

/** Varianten und Eigenschaften einer Instanz (auch für nach außen gezeigte verschachtelte Instanzen) */
function InstancePropRows({ doc, node, nested, onAction }: { doc: MoqliDocument; node: Node; nested: boolean; onAction(a: ComponentAction): void }) {
  const compId = node.type === "instance" ? node.component?.componentId : undefined;
  const comp = compId ? doc.nodes[compId] : undefined;
  const info = compId ? variantInfo(doc, compId, undefined, { withMissing: true }) : undefined;
  const current = comp ? parseVariantName(comp.name) : {};
  const defs = compId ? componentPropDefs(doc, compId) : [];
  return (
    <>
        {info && comp && info.props.map((p) => {
          // Varianten mit genau true/false (Ja/Nein, An/Aus) als Schalter wie in Figma
          const bool = booleanVariantValues(p.values);
          const pick = (value: string) => { const id = findVariant(info, current, p.name, value); if (id && id !== comp.id) onAction({ kind: "swap", componentId: id }); };
          if (bool) return (
            <label key={p.name} className="variant-prop">
              <span title={p.name}>{p.name}</span>
              <Switch checked={current[p.name] === bool.on} aria-label={p.name} onChange={(_, d) => pick(d.checked ? bool.on : bool.off)} />
            </label>
          );
          return (
          <label key={p.name} className="variant-prop">
            <span title={p.name}>{p.name}</span>
            <Select size="small" value={current[p.name] ?? ""} aria-label={p.name}
              onChange={(_, d) => pick(d.value)}>
              {current[p.name] === undefined && <option value="">–</option>}
              {p.values.map((v) => <option key={v} value={v}>{v}</option>)}
            </Select>
          </label>
          );
        })}
        {defs.map((d) => {
          if (d.type === "slot") {
            const n = nested ? 0 : Object.values(doc.nodes).filter((k) => k.parentId === node.id && k.slotOf === d.id).length;
            return (
              <div key={d.id} className="variant-prop">
                <span title={`${d.name} (Slot)`}>{d.name}</span>
                <span className="prop-value">
                  <span className="muted" title="Ebenen kopieren, Instanz oder Slot-Rahmen wählen, ⌘V fügt sie in den Slot ein">{n ? `${n} Ebene${n === 1 ? "" : "n"}` : "Standardinhalt"}</span>
                  {n > 0 && <Button size="small" appearance="subtle" onClick={() => onAction({ kind: "slot-select", propId: d.id })}>Auswählen</Button>}
                  {n > 0 && <Tooltip content="Slot leeren (Standardinhalt)" relationship="label"><Button size="small" appearance="subtle" icon={<ArrowResetRegular />} onClick={() => onAction({ kind: "slot-clear", propId: d.id })} /></Tooltip>}
                </span>
              </div>
            );
          }
          const set = node.component?.props?.[d.id];
          return (
            <label key={d.id} className="variant-prop">
              <span title={`${d.name} (${TYPE_LABEL[d.type]})`}>{d.name}</span>
              <span className="prop-value">
                <ValueEditor doc={doc} def={d} value={set ?? d.default} label={d.name} onChange={(v) => onAction({ kind: "prop-value", def: d, value: v })} />
                {set !== undefined && set !== d.default && (
                  <Tooltip content="Auf Standard zurücksetzen" relationship="label">
                    <Button size="small" appearance="subtle" icon={<ArrowResetRegular />} onClick={(e) => { e.preventDefault(); onAction({ kind: "prop-value", def: d, value: undefined }); }} />
                  </Tooltip>
                )}
              </span>
            </label>
          );
        })}
    </>
  );
}

/** Nach außen gezeigte verschachtelte Instanzen (in der Hauptkomponente markiert) mit ihren Eigenschaften */
function ExposedRows({ doc, node, address, onAction }: { doc: MoqliDocument; node: Node; address: string; onAction(a: ComponentAction): void }) {
  const list = useMemo(() => {
    const tree = resolveTree(doc, address.split(";")[0]!);
    const out: { address: string; node: Node }[] = [];
    const walk = (r: ResolvedNode, depth: number) => {
      for (const c of r.children) {
        if (c.node.type === "instance" && c.node.exposed) out.push({ address: c.address, node: c.node });
        if (depth < 6) walk(c, depth + 1);
      }
    };
    if (tree) walk(tree, 0);
    return out;
  }, [doc, address, node]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return null;
  return (
    <>
      {list.map((x) => (
        <div key={x.address} className="exposed-instance">
          <h4>↳ {x.node.name}</h4>
          <InstancePropRows doc={doc} node={x.node} nested onAction={(a) => onAction(a.kind === "swap" || a.kind === "prop-value" ? { ...a, address: x.address } : a)} />
        </div>
      ))}
    </>
  );
}

/** Varianteneigenschaften eines Sets: Namen und Werte umbenennen, Eigenschaft hinzufügen (wirkt auf alle Variantennamen) */
function VariantPropsEditor({ info, onAction }: { info: NonNullable<ReturnType<typeof variantInfo>>; onAction(a: ComponentAction): void }) {
  const [adding, setAdding] = useState<{ name: string; value: string }>();
  return (
    <div className="variant-props-edit">
      {info.props.map((p) => (
        <div key={p.name} className="variant-prop-edit">
          <TextField value={p.name} label={`Eigenschaft ${p.name} umbenennen`} onCommit={(name) => name.trim() && onAction({ kind: "variant-prop", prop: p.name, name: name.trim() })} />
          <div className="variant-values">
            {p.values.map((v) => <TextField key={v} value={v} label={`Wert ${v} umbenennen`} onCommit={(to) => to.trim() && onAction({ kind: "variant-prop", prop: p.name, value: { from: v, to: to.trim() } })} />)}
          </div>
          <Tooltip content="Eigenschaft aus allen Varianten entfernen" relationship="label">
            <Button size="small" appearance="subtle" icon={<DeleteRegular />} onClick={() => onAction({ kind: "variant-prop", prop: p.name, name: "" })} />
          </Tooltip>
        </div>
      ))}
      {adding ? (
        <div className="variant-prop-edit">
          <Input size="small" autoFocus placeholder="Eigenschaft" aria-label="Neue Eigenschaft" value={adding.name} onChange={(_, d) => setAdding({ ...adding, name: d.value })} />
          <Input size="small" placeholder="Wert für alle" aria-label="Wert für alle Varianten" value={adding.value} onChange={(_, d) => setAdding({ ...adding, value: d.value })}
            onKeyDown={(e) => { if (e.key === "Enter" && adding.name.trim() && adding.value.trim()) { onAction({ kind: "variant-prop-add", ...adding }); setAdding(undefined); } if (e.key === "Escape") setAdding(undefined); }} />
          <Button size="small" disabled={!adding.name.trim() || !adding.value.trim()} onClick={() => { onAction({ kind: "variant-prop-add", ...adding }); setAdding(undefined); }}>OK</Button>
        </div>
      ) : <Button size="small" appearance="subtle" icon={<AddRegular />} onClick={() => setAdding({ name: "", value: "" })}>Varianteneigenschaft</Button>}
    </div>
  );
}

/** Beschreibung und Doku-Link einer Komponente bearbeiten */
function DocsEditor({ docs, onChange }: { docs: Node["docs"]; onChange(d: Node["docs"] | undefined): void }) {
  const [text, setText] = useState(docs?.description ?? "");
  useEffect(() => setText(docs?.description ?? ""), [docs?.description]);
  const put = (p: Partial<NonNullable<Node["docs"]>>) => {
    const next = { ...docs, ...p };
    if (!next.description) delete next.description;
    if (!next.links?.length) delete next.links;
    onChange(Object.keys(next).length ? next : undefined);
  };
  return (
    <div className="component-docs">
      <label className="numfield wide"><span>Beschreibung</span>
        <Textarea size="small" resize="vertical" value={text} placeholder="Wofür ist die Komponente da? Wann nicht?" aria-label="Beschreibung der Komponente"
          onChange={(_, d) => setText(d.value)} onBlur={() => { if (text.trim() !== (docs?.description ?? "")) put({ description: text.trim() }); }} />
      </label>
      <label className="numfield wide"><span>Doku-Link</span>
        <TextField value={docs?.links?.[0] ?? ""} label="Doku-Link" onCommit={(v) => { const u = v.trim(); if (!u || /^https?:\/\//.test(u)) put({ links: u ? [u, ...(docs?.links?.slice(1) ?? [])] : docs?.links?.slice(1) ?? [] }); }} />
      </label>
    </div>
  );
}

/** Komponente (bzw. ihr Set) als veraltet markieren: Hinweis und Ersatz */
function DeprecationEditor({ doc, holder, onAction }: { doc: MoqliDocument; holder: Node; onAction(a: ComponentAction): void }) {
  const d = holder.deprecated;
  const [note, setNote] = useState(d?.note ?? "");
  useEffect(() => setNote(d?.note ?? ""), [d?.note]);
  const put = (next: Node["deprecated"] | undefined) => onAction({ kind: "deprecate", holderId: holder.id, deprecated: next });
  const clean = (x: NonNullable<Node["deprecated"]>) => { const o = { ...x }; if (!o.note) delete o.note; if (!o.replacement) delete o.replacement; return o; };
  return (
    <div className="component-deprecation">
      <Switch checked={!!d} label="Veraltet" onChange={(_, e) => put(e.checked ? { since: new Date().toISOString().slice(0, 10) } : undefined)} />
      {d && <>
        <label className="numfield wide"><span>Hinweis</span>
          <Textarea size="small" resize="vertical" value={note} placeholder="Warum veraltet, was stattdessen?" aria-label="Hinweis zur Veraltung"
            onChange={(_, e) => setNote(e.value)} onBlur={() => { if (note.trim() !== (d.note ?? "")) put(clean({ ...d, note: note.trim() })); }} />
        </label>
        <ComponentPicker doc={doc} value={d.replacement} label="Ersatz" placeholder="Ersatzkomponente wählen"
          first={(c) => c.id !== holder.id && c.setId !== holder.id}
          onPick={(id) => { const p = doc.nodes[id]?.parentId; const target = p && doc.nodes[p]?.type === "component-set" ? p : id; if (target !== holder.id) put(clean({ ...d, replacement: target })); }} />
        <p className="hint">Instanzen zeigen eine Warnung; mit „Ersetzen“ wechseln sie auf den Ersatz. In Bibliotheken erscheint die Markierung in den Versionshinweisen.</p>
      </>}
    </div>
  );
}

/** Warnung an Instanzen veralteter Komponenten, mit Umstellen auf den Ersatz */
function DeprecationView({ doc, node, nested, onAction }: { doc: MoqliDocument; node: Node; nested: boolean; onAction(a: ComponentAction): void }) {
  const dep = node.component ? componentDeprecation(doc, node.component.componentId) : undefined;
  if (!dep) return null;
  const rep = dep.deprecated.replacement ? doc.nodes[dep.deprecated.replacement] : undefined;
  const target = (() => {
    if (!rep) return undefined;
    if (rep.type === "component") return rep.id;
    const want = parseVariantName(doc.nodes[node.component!.componentId]?.name ?? "");
    const vs = Object.values(doc.nodes).filter((n) => n.parentId === rep.id && n.type === "component");
    return vs.map((v) => ({ id: v.id, score: Object.entries(parseVariantName(v.name)).filter(([k, x]) => want[k] === x).length })).sort((a, b) => b.score - a.score)[0]?.id;
  })();
  return (
    <div className="component-deprecated" role="status">
      <strong>Veraltet</strong>{dep.deprecated.note ? `: ${dep.deprecated.note}` : ""}
      {rep && <span className="muted"> · Ersatz: „{rep.name}“</span>}
      {!rep && dep.deprecated.replacementKey && <span className="muted"> · Ersatz noch nicht in der Datei – über „Veraltete ersetzen“ nachladen</span>}
      {target && !nested && <Button size="small" icon={<ArrowSwapRegular />} onClick={() => onAction({ kind: "swap", componentId: target })}>Ersetzen</Button>}
    </div>
  );
}

/** Beschreibung und Doku-Links der Hauptkomponente an einer Instanz */
function DocsView({ docs }: { docs: Node["docs"] }) {
  if (!docs?.description && !docs?.links?.length) return null;
  return (
    <div className="component-docs view">
      {docs.description && <p>{docs.description}</p>}
      {docs.links?.map((l) => <a key={l} href={l} target="_blank" rel="noreferrer noopener">{l.replace(/^https?:\/\//, "")}</a>)}
    </div>
  );
}

/** Variante je Größenklasse: die Instanz folgt der Breite ihres Bildschirms (Tab-Leiste → Seitenleiste → Rail) */
function AdaptiveRows({ doc, node, onAction }: { doc: MoqliDocument; node: Node; onAction(a: ComponentAction): void }) {
  const options = adaptiveOptions(doc, node.id);
  const screen = screenOf(doc, node.id);
  const now = screen ? sizeClassFor(screen.size.x) : undefined;
  const a = node.adaptive;
  const [open, setOpen] = useState(!!a);
  if (options.length < 2) return null;
  const set = (cls: SizeClass, id: string) => {
    const next: AdaptiveVariants = { ...(a ?? {}) };
    if (id) next[cls] = id; else delete next[cls];
    onAction({ kind: "adaptive", value: Object.keys(next).length ? next : undefined });
  };
  return (
    <div className="adaptive">
      <button type="button" className="adaptive-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <PhoneLaptopRegular /> Je Größenklasse {a ? <small className="muted">aktiv</small> : <small className="muted">aus</small>}
      </button>
      {open && <>
        {SIZE_CLASSES.map((c) => (
          <label key={c.id} className={`variant-prop${c.id === now ? " now" : ""}`} title={`${c.hint} · ab ${c.minWidth} px${c.id === now ? " – dieser Bildschirm" : ""}`}>
            <span>{c.name}{c.id === now ? " ●" : ""}</span>
            <Select size="small" value={a?.[c.id] ?? ""} aria-label={`Variante ${c.name}`} onChange={(_, d) => set(c.id, d.value)}>
              <option value="">{a ? "wie benachbarte Klasse" : "–"}</option>
              {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
          </label>
        ))}
        <p className="hint">Die Variante wechselt mit der Breite des Bildschirms – auch in der Mehrbreiten-Ansicht und im React-Export.</p>
      </>}
    </div>
  );
}

/** Eigenschaften einer Komponente bzw. eines Sets bearbeiten */
function PropDefs({ doc, holder, onAction }: { doc: MoqliDocument; holder: Node; onAction(a: ComponentAction): void }) {
  const defs = holder.componentProps ?? [];
  const write = (next: ComponentPropDef[], changed?: ComponentPropDef) => onAction({ kind: "prop-defs", holderId: holder.id, defs: next, ...(changed ? { changed } : {}) });
  const patch = (d: ComponentPropDef, p: Partial<ComponentPropDef>) => { const nd = { ...d, ...p }; write(defs.map((x) => (x.id === d.id ? nd : x)), nd); };
  return (
    <div className="prop-defs">
      <div className="prop-defs-head">
        <strong>Eigenschaften</strong>
        <Menu>
          <MenuTrigger disableButtonEnhancement>
            <Tooltip content="Eigenschaft hinzufügen" relationship="label"><Button size="small" appearance="subtle" icon={<AddRegular />} /></Tooltip>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem onClick={() => onAction({ kind: "variant-menu" })}>Variante</MenuItem>
              {(["boolean", "text", "instance-swap", "slot"] as const).map((t) => (
                <MenuItem key={t} onClick={() => {
                  const id = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
                  // Text: hat die Komponente (im Set jede Variante) genau einen ungebundenen Text, gleich damit verknüpfen (Name und Standard von dort)
                  const only = t === "text" ? soleUnboundTexts(doc, holder) : [];
                  if (only.length) {
                    const def = newPropDef(holder, "text", id, only[0]);
                    onAction({ kind: "prop-defs", holderId: holder.id, defs: [...defs, def], bind: { nodeIds: only.map((n) => n.id), field: "characters", propId: id } });
                    return;
                  }
                  const used = new Set(defs.map((d) => d.name));
                  let name = TYPE_LABEL[t];
                  for (let i = 2; used.has(name); i++) name = `${TYPE_LABEL[t]} ${i}`;
                  write([...defs, { id, name, type: t, default: t === "boolean" ? true : t === "text" ? "Text" : "" }]);
                }}>{TYPE_LABEL[t]}</MenuItem>
              ))}
            </MenuList>
          </MenuPopover>
        </Menu>
      </div>
      {!defs.length && <div className="hint">Boolean schaltet Ebenen ein und aus, Text setzt Inhalte, Instance Swap tauscht verschachtelte Instanzen, Slot macht einen Rahmen frei befüllbar. Binden an der Ebene in der Komponente.</div>}
      {defs.map((d) => (
        <div key={d.id} className="prop-def">
          <div className="prop-def-row">
            <TextField value={d.name} label="Name der Eigenschaft" onCommit={(v) => v.trim() && patch(d, { name: v.trim() })} />
            <span className="muted">{TYPE_LABEL[d.type]}</span>
            <Tooltip content="Eigenschaft entfernen" relationship="label">
              <Button size="small" appearance="subtle" icon={<DeleteRegular />} onClick={() => onAction({ kind: "prop-remove", holderId: holder.id, propId: d.id })} />
            </Tooltip>
          </div>
          {d.type !== "slot" && (
            <label className="variant-prop">
              <span>Standard</span>
              <ValueEditor doc={doc} def={d} value={d.default} label={`Standard für ${d.name}`} onChange={(v) => patch(d, { default: v })} />
            </label>
          )}
          {d.type === "slot" && <div className="hint">Standard ist der Inhalt des gebundenen Rahmens.</div>}
          {d.type === "instance-swap" && (
            <label className="variant-prop">
              <span>Bevorzugt</span>
              <span className="prop-value">
                <ComponentPicker doc={doc} label={`Bevorzugte Instanz für ${d.name}`} placeholder={d.preferred?.length ? d.preferred.map((p) => nameOf(doc, p)).join(", ") : "hinzufügen …"}
                  onPick={(id) => patch(d, { preferred: [...new Set([...(d.preferred ?? []), id])] })} />
                {!!d.preferred?.length && <Tooltip content="Bevorzugte leeren" relationship="label"><Button size="small" appearance="subtle" icon={<DeleteRegular />} onClick={() => patch(d, { preferred: undefined })} /></Tooltip>}
              </span>
            </label>
          )}
        </div>
      ))}
    </div>
  );
}

/** Felder einer Ebene in einer Komponente an Eigenschaften binden */
function Bindings({ doc, node, onAction }: { doc: MoqliDocument; node: Node; onAction(a: ComponentAction): void }) {
  const h = propHolder(doc, node.id);
  if (!h || h.component.id === node.id) return null;
  const defs = h.holder.componentProps ?? [];
  const fields: PropField[] = ["visible", ...(node.text ? ["characters" as const] : []), ...(node.type === "instance" ? ["swap" as const] : []), ...(node.type === "frame" ? ["slot" as const] : [])];
  return (
    <div className="prop-bind">
      {fields.map((f) => {
        const cur = node.propRefs?.[f] ?? "";
        const options = defs.filter((d) => d.type === FIELD_TYPE[f]);
        return (
          <label key={f} className="variant-prop">
            <span>{FIELD_LABEL[f]}</span>
            <Select size="small" value={cur} aria-label={`${FIELD_LABEL[f]} an Eigenschaft binden`}
              onChange={(_, d) => (d.value === "__new" ? onAction({ kind: "prop-bind", field: f, create: FIELD_TYPE[f] }) : onAction({ kind: "prop-bind", field: f, ...(d.value ? { propId: d.value } : {}) }))}>
              <option value="">nicht gebunden</option>
              {options.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              {cur && !options.some((d) => d.id === cur) && <option value={cur}>(unbekannt)</option>}
              <option value="__new">Neue Eigenschaft …</option>
            </Select>
          </label>
        );
      })}
    </div>
  );
}


/** Pattern-Regeln des Regelwerks, die für diese Komponente gelten (erlaubter Inhalt, Platzierung, Anzahl) */
function PatternHints({ name, patterns }: { name: string; patterns: PatternRule[] }) {
  const list = patternsFor(name, patterns);
  if (!list.length) return null;
  return (
    <div className="pattern-hints">
      <span className="pattern-hints-title"><ShieldTaskRegular /> Regeln aus dem Regelwerk</span>
      <ul>{list.map((r, i) => <li key={i}>{describePattern(r)}</li>)}</ul>
    </div>
  );
}
