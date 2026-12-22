/**
 * Daten im Design: Datenquellen der Datei (Datei hochladen: CSV, JSON, Excel; REST-Adresse; SharePoint/OneDrive über
 * Microsoft Graph), Vorschau der Datensätze, Bindung der gewählten Ebene (Text, Bild, Sichtbarkeit,
 * Instanz-Eigenschaften, Liste) und „Daten einsetzen“. Quellen legt der Server an (er lädt Adressen und Bilder);
 * Bindungen und das Einsetzen laufen lokal (rückgängig machbar).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Checkbox, Input, Select, Spinner } from "@fluentui/react-components";
import { ArrowClockwiseRegular, ArrowUploadRegular, DeleteRegular, GlobeRegular, LinkRegular, PlayRegular, TopSpeedRegular } from "@fluentui/react-icons";
import { parseDataFile } from "@moqli/io-code";
import {
  checkDataBindings, componentPropDefs, dataSources, findDataSource, formatDataValue, sourceFor,
  type DataBinding, type DataFormat, type DataSource, type MoqliDocument, type Node,
} from "@moqli/model";
import { api } from "./api.ts";
import { confirmAction, Modal, notify } from "./ui.tsx";

const KIND_LABEL: Record<DataSource["kind"], string> = { json: "JSON", csv: "CSV", excel: "Excel", rest: "REST", graph: "Microsoft 365", manual: "Von Hand" };
const TYPE_LABEL = { text: "Text", number: "Zahl", boolean: "Ja/Nein", date: "Datum", image: "Bild" } as const;
const FORMAT_LABEL: Record<DataFormat, string> = { number: "Zahl", integer: "Ganzzahl", currency: "Euro", percent: "Prozent", date: "Datum", datetime: "Datum und Uhrzeit", upper: "GROSS", lower: "klein" };
const PREVIEW_ROWS = 50;

interface SourceInfo { id: string; name: string; kind: DataSource["kind"]; records: number; bindings: number }
type Adding = { kind: "file"; name: string; fileName: string; bytes: Uint8Array; sheets?: string[]; sheet?: string; records: number } | { kind: "url"; name: string; url: string; auth: string } | { kind: "graph"; name: string; link: string; site: string; list: string };

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function DataDialog({ fileId, doc, editable, selected, onBind, onApply, onStress, onClose }: {
  fileId: string; doc: MoqliDocument; editable: boolean;
  /** gewählte Ebene (nicht in einer Instanz) */
  selected: Node | undefined;
  onBind(nodeId: string, binding: DataBinding | null): void;
  onApply(): Promise<void>;
  onStress?(): void;
  onClose(): void;
}) {
  const sources = dataSources(doc);
  const [current, setCurrent] = useState<string | undefined>(sources[0]?.id);
  const src = current ? doc.dataSources?.[current] : undefined;
  const [graph, setGraph] = useState(false);
  const [info, setInfo] = useState<SourceInfo[]>([]);
  const [busy, setBusy] = useState<string>();
  const [adding, setAdding] = useState<Adding>();
  const fileInput = useRef<HTMLInputElement>(null);
  const issues = useMemo(() => checkDataBindings(doc), [doc]);

  useEffect(() => {
    api.query<{ sources: SourceInfo[]; graph: boolean }>("list_data_sources", { fileId }).then((r) => { setInfo(r.sources); setGraph(r.graph); }).catch(() => {});
  }, [fileId, doc.dataSources]);
  useEffect(() => { if (!src && sources[0]) setCurrent(sources[0].id); }, [src, sources]);

  const run = async (label: string, f: () => Promise<void>) => {
    setBusy(label);
    try { await f(); } catch (e) { notify((e as Error).message, "error"); } finally { setBusy(undefined); }
  };
  type SetResult = { source: { id: string; name: string; records: number }; warnings?: string[] };
  const created = (r: SetResult) => {
    setCurrent(r.source.id);
    setAdding(undefined);
    notify(`${r.source.name}: ${r.source.records} Datensätze${r.warnings?.length ? ` – ${r.warnings.length} Bild(er) nicht geladen` : ""}`, r.warnings?.length ? "info" : "success");
  };

  const pickFile = async (f: File) => {
    const bytes = new Uint8Array(await f.arrayBuffer());
    try {
      const r = parseDataFile(f.name, bytes);
      setAdding({ kind: "file", name: f.name.replace(/\.[^.]+$/, ""), fileName: f.name, bytes, ...(r.sheets && r.sheets.length > 1 ? { sheets: r.sheets, sheet: r.sheet! } : {}), records: r.records.length });
    } catch (e) { notify(`Datei nicht lesbar: ${(e as Error).message}`, "error"); }
  };
  const save = () => run("Speichere …", async () => {
    if (!adding) return;
    const base = { fileId, name: adding.name.trim() || "Daten", apply: false };
    let input: Record<string, unknown>;
    if (adding.kind === "file") input = { ...base, contentBase64: toBase64(adding.bytes), fileName: adding.fileName, ...(adding.sheet ? { sheet: adding.sheet } : {}) };
    else if (adding.kind === "url") input = { ...base, url: adding.url.trim(), ...(adding.auth.trim() ? { headers: { authorization: adding.auth.trim() } } : {}) };
    else input = { ...base, ...(adding.link.trim() ? { graphUrl: adding.link.trim() } : { site: adding.site.trim(), list: adding.list.trim() }) };
    created(await api.query<SetResult>("set_data_source", input));
  });
  const refresh = (s: DataSource) => run("Lade neu …", async () => {
    let auth = "";
    if (s.kind === "rest") auth = window.prompt("Authorization-Header für die Adresse (leer lassen, wenn nicht nötig)", "") ?? "";
    created(await api.query<SetResult>("refresh_data_source", { fileId, source: s.id, apply: false, ...(auth.trim() ? { headers: { authorization: auth.trim() } } : {}) }));
    await onApply();
  });
  const remove = async (s: DataSource) => {
    const n = info.find((i) => i.id === s.id)?.bindings ?? 0;
    if (!(await confirmAction({ title: `${s.name} entfernen?`, body: n ? `${n} gebundene Ebene(n) behalten ihren letzten Inhalt; ihre Bindung wird als Problem gemeldet.` : undefined, confirm: "Entfernen", danger: true }))) return;
    await run("Entferne …", async () => { await api.query("delete_data_source", { fileId, source: s.id }); setCurrent(undefined); });
  };

  return (
    <Modal title="Daten" onClose={onClose} wide>
      <div className="data-dialog">
        <section className="tr-langs" aria-label="Datenquellen">
          <h4>Datenquellen</h4>
          {!sources.length && <p className="hint">Noch keine Datenquellen. Lade eine Datei hoch (CSV, JSON, Excel) oder gib eine Adresse an.</p>}
          <ul>
            {sources.map((s) => (
              <li key={s.id} className={s.id === current ? "on" : ""}>
                <button type="button" className="tr-lang" onClick={() => { setCurrent(s.id); setAdding(undefined); }}>
                  <span>{s.name}</span> <Badge appearance="tint" size="small">{KIND_LABEL[s.kind]}</Badge> <span className="muted">{s.records.length}</span>
                </button>
              </li>
            ))}
          </ul>
          {editable && (
            <div className="data-add">
              <input ref={fileInput} type="file" hidden accept=".csv,.tsv,.json,.xlsx,.xlsm,text/csv,application/json" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pickFile(f); e.target.value = ""; }} />
              <Button size="small" icon={<ArrowUploadRegular />} onClick={() => fileInput.current?.click()}>Datei …</Button>
              <Button size="small" icon={<GlobeRegular />} onClick={() => setAdding({ kind: "url", name: "", url: "", auth: "" })}>Adresse …</Button>
              <Button size="small" icon={<LinkRegular />} disabled={!graph} title={graph ? "SharePoint- oder OneDrive-Datei bzw. SharePoint-Liste" : "Microsoft Graph ist auf dem Server nicht eingerichtet"}
                onClick={() => setAdding({ kind: "graph", name: "", link: "", site: "", list: "" })}>Microsoft 365 …</Button>
            </div>
          )}
          {issues.length > 0 && (
            <>
              <h4>Probleme</h4>
              <ul className="data-issues">{issues.slice(0, 30).map((i, k) => <li key={k}><b>{i.name}</b>: {i.message}</li>)}</ul>
            </>
          )}
        </section>

        <section className="tr-main" aria-label="Datenquelle">
          {busy && <p className="hint"><Spinner size="extra-tiny" /> {busy}</p>}
          {adding ? (
            <form className="data-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
              <h4>{adding.kind === "file" ? `Datei: ${adding.fileName}` : adding.kind === "url" ? "REST-Adresse" : "Microsoft 365 (SharePoint, OneDrive)"}</h4>
              <label>Name<Input value={adding.name} onChange={(_, d) => setAdding({ ...adding, name: d.value })} required /></label>
              {adding.kind === "file" && (
                <>
                  {adding.sheets && <label>Tabellenblatt<Select value={adding.sheet} onChange={(_, d) => setAdding({ ...adding, sheet: d.value })}>{adding.sheets.map((s) => <option key={s}>{s}</option>)}</Select></label>}
                  <p className="hint">{adding.records} Datensätze erkannt.</p>
                </>
              )}
              {adding.kind === "url" && (
                <>
                  <label>Adresse<Input type="url" placeholder="https://api.example.org/produkte" value={adding.url} onChange={(_, d) => setAdding({ ...adding, url: d.value })} required /></label>
                  <label>Authorization (optional)<Input placeholder="Bearer …" value={adding.auth} onChange={(_, d) => setAdding({ ...adding, auth: d.value })} /></label>
                  <p className="hint">JSON, CSV oder Excel. Der Header wird nicht gespeichert; beim Neuladen erneut angeben.</p>
                </>
              )}
              {adding.kind === "graph" && (
                <>
                  <label>Freigabelink einer Datei<Input type="url" placeholder="https://firma.sharepoint.com/:x:/s/Team/…" value={adding.link} onChange={(_, d) => setAdding({ ...adding, link: d.value })} /></label>
                  <p className="hint">… oder eine SharePoint-Liste:</p>
                  <label>Site<Input placeholder="firma.sharepoint.com/sites/Team" value={adding.site} disabled={!!adding.link.trim()} onChange={(_, d) => setAdding({ ...adding, site: d.value })} /></label>
                  <label>Liste<Input value={adding.list} disabled={!!adding.link.trim()} onChange={(_, d) => setAdding({ ...adding, list: d.value })} /></label>
                </>
              )}
              <div className="row-actions">
                <Button appearance="primary" type="submit" disabled={!!busy}>Übernehmen</Button>
                <Button onClick={() => setAdding(undefined)}>Abbrechen</Button>
              </div>
            </form>
          ) : src ? (
            <>
              <div className="data-head">
                <h4>{src.name}</h4>
                <span className="muted">{KIND_LABEL[src.kind]} · {src.records.length} Datensätze · {new Date(src.updatedAt).toLocaleString("de-DE")}{src.origin?.url ? ` · ${src.origin.url}` : src.origin?.list ? ` · ${src.origin.site} / ${src.origin.list}` : ""}</span>
                <div className="spacer" />
                {editable && (src.kind === "rest" || src.kind === "graph") && <Button size="small" icon={<ArrowClockwiseRegular />} disabled={!!busy} onClick={() => void refresh(src)}>Neu laden</Button>}
                {editable && <Button size="small" appearance="subtle" icon={<DeleteRegular />} aria-label="Datenquelle entfernen" onClick={() => void remove(src)} />}
              </div>
              <div className="data-table-wrap">
                <table className="tr-table data-table">
                  <thead><tr>{src.fields.map((f) => <th key={f.name} title={TYPE_LABEL[f.type]}>{f.name} <span className="muted">{TYPE_LABEL[f.type]}</span></th>)}</tr></thead>
                  <tbody>
                    {src.records.slice(0, PREVIEW_ROWS).map((r, i) => (
                      <tr key={i}>{src.fields.map((f) => <td key={f.name}>{f.type === "image" && typeof r[f.name] === "string" && src.images?.[r[f.name] as string] ? <img alt="" src={`/api/files/${fileId}/assets/${src.images[r[f.name] as string]}`} /> : formatDataValue(r[f.name])}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {src.records.length > PREVIEW_ROWS && <p className="hint">{src.records.length - PREVIEW_ROWS} weitere Datensätze.</p>}
            </>
          ) : <p className="hint">Wähle links eine Datenquelle oder lege eine an.</p>}

          <BindingEditor doc={doc} node={selected} editable={editable} onBind={onBind} />
          <div className="row-actions">
            {editable && <Button appearance="primary" icon={<PlayRegular />} disabled={!sources.length || !!busy} onClick={() => void run("Setze Daten ein …", onApply)}>Daten einsetzen</Button>}
            {onStress && <Button icon={<TopSpeedRegular />} disabled={!sources.length} onClick={onStress}>Stress-Vorschau …</Button>}
          </div>
        </section>
      </div>
    </Modal>
  );
}

/** Bindung der gewählten Ebene bearbeiten */
function BindingEditor({ doc, node, editable, onBind }: { doc: MoqliDocument; node: Node | undefined; editable: boolean; onBind(nodeId: string, b: DataBinding | null): void }) {
  const cur = node?.data;
  const [b, setB] = useState<DataBinding>(cur ?? {});
  const [useTemplate, setUseTemplate] = useState(!!cur?.template);
  useEffect(() => { setB(node?.data ?? {}); setUseTemplate(!!node?.data?.template); }, [node?.id, node?.data]);
  if (!node) return <p className="hint data-bind">Wähle eine Ebene auf der Zeichenfläche, um sie an Daten zu binden (Text, Bild, Sichtbarkeit, Instanz-Eigenschaften, Liste).</p>;
  if (node.dataRow) return <p className="hint data-bind">„{node.name}“ ist eine erzeugte Listenzeile – binde die Vorlage (das erste Kind der Liste).</p>;
  const inherited = !b.source ? sourceFor(doc, { ...node, data: b }) : undefined;
  const src = b.source ? findDataSource(doc, b.source) : inherited;
  const fields = src?.fields ?? [];
  const isText = node.type === "text";
  const isContainer = node.type === "frame" || node.type === "component";
  const canImage = !isText && node.type !== "instance" && node.type !== "group";
  const props = node.type === "instance" && node.component ? (() => {
    const comp = doc.nodes[node.component.componentId];
    const set = comp?.parentId ? doc.nodes[comp.parentId] : undefined;
    const id = set?.type === "component-set" ? set.id : node.component.componentId;
    return componentPropDefs(doc, id).filter((d) => d.type === "text" || d.type === "boolean");
  })() : [];
  const set = (patch: Partial<DataBinding>) => setB((x) => ({ ...x, ...patch }));
  const fieldSelect = (value: string | undefined, onChange: (v: string | undefined) => void, filter?: (t: string) => boolean, label = "–") => (
    <Select size="small" value={value ?? ""} disabled={!editable} onChange={(_, d) => onChange(d.value || undefined)}>
      <option value="">{label}</option>
      {fields.filter((f) => !filter || filter(f.type)).map((f) => <option key={f.name} value={f.name}>{f.name}</option>)}
    </Select>
  );
  const clean = (): DataBinding => {
    const out: DataBinding = { ...b };
    if (useTemplate) delete out.field; else delete out.template;
    return out;
  };

  return (
    <div className="data-bind">
      <h4>Bindung: {node.name} <span className="muted">({node.type})</span></h4>
      <div className="data-bind-grid">
        <label>Quelle
          <Select size="small" value={b.source ?? ""} disabled={!editable} onChange={(_, d) => set({ source: d.value || undefined })}>
            <option value="">{inherited ? `aus der Liste darüber (${inherited.name})` : "–"}</option>
            {dataSources(doc).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </label>
        {isText && (
          <>
            <label>Text
              <span className="data-inline">
                <Checkbox size="medium" label="Vorlage" checked={useTemplate} disabled={!editable} onChange={(_, d) => setUseTemplate(!!d.checked)} />
                {useTemplate
                  ? <Input size="small" value={b.template ?? ""} placeholder="{vorname} {nachname}" disabled={!editable} onChange={(_, d) => set({ template: d.value })} />
                  : fieldSelect(b.field, (v) => set({ field: v }))}
              </span>
            </label>
            <label>Format
              <Select size="small" value={b.format ?? ""} disabled={!editable} onChange={(_, d) => set({ format: (d.value || undefined) as DataFormat | undefined })}>
                <option value="">wie in den Daten</option>
                {(Object.keys(FORMAT_LABEL) as DataFormat[]).map((f) => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
              </Select>
            </label>
          </>
        )}
        {canImage && <label>Bild{fieldSelect(b.field, (v) => set({ field: v }), (t) => t === "image" || t === "text")}</label>}
        <label>Sichtbar, wenn{fieldSelect(b.visibleField, (v) => set({ visibleField: v }), undefined, "immer")}</label>
        {props.map((p) => (
          <label key={p.id}>{p.name.replace(/#.*$/, "")}{fieldSelect(b.props?.[p.id], (v) => { const next = { ...b.props }; if (v) next[p.id] = v; else delete next[p.id]; set({ props: Object.keys(next).length ? next : undefined }); })}</label>
        ))}
        {!b.list && !inherited && (isText || canImage || props.length > 0) && (
          <label>Datensatz<Input size="small" type="number" min={1} value={String((b.record ?? 0) + 1)} disabled={!editable} onChange={(_, d) => set({ record: Math.max(0, Number(d.value) - 1) || undefined })} /></label>
        )}
        {isContainer && (
          <>
            <Checkbox label="Als Liste: erstes Kind je Datensatz wiederholen" checked={!!b.list} disabled={!editable} onChange={(_, d) => set({ list: d.checked ? {} : undefined })} />
            {b.list && (
              <>
                <label>Höchstens<Input size="small" type="number" min={1} value={b.list.limit ? String(b.list.limit) : ""} placeholder="alle" disabled={!editable} onChange={(_, d) => set({ list: { ...b.list, ...(Number(d.value) > 0 ? { limit: Number(d.value) } : { limit: undefined }) } })} /></label>
                <label>Sortieren nach
                  <span className="data-inline">
                    {fieldSelect(b.list.sort?.field, (v) => set({ list: { ...b.list, sort: v ? { field: v, ...(b.list?.sort?.desc ? { desc: true } : {}) } : undefined } }), undefined, "wie in den Daten")}
                    {b.list.sort && <Checkbox size="medium" label="absteigend" checked={!!b.list.sort.desc} disabled={!editable} onChange={(_, d) => set({ list: { ...b.list, sort: { field: b.list!.sort!.field, ...(d.checked ? { desc: true } : {}) } } })} />}
                  </span>
                </label>
              </>
            )}
          </>
        )}
      </div>
      {editable && (
        <div className="row-actions">
          <Button size="small" appearance="primary" disabled={!src && !b.list} onClick={() => onBind(node.id, clean())}>Binden</Button>
          {cur && <Button size="small" onClick={() => onBind(node.id, null)}>Bindung lösen</Button>}
        </div>
      )}
    </div>
  );
}
