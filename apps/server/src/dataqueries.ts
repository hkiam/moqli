/**
 * Daten im Design über REST (/api/q/<name>) und MCP: Datenquellen anlegen (Datensätze, CSV/JSON/Excel-Inhalt,
 * REST-Adresse, SharePoint/OneDrive über Microsoft Graph), Ebenen und Variablen binden, Daten einsetzen und mit
 * Stress-Profilen prüfen. Arbeitet auf dem Live-Stand.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  applyDataWrite, boundNodes, buildChildIndex, checkDataBindings, dataBindingPatch, dataOps, dataPreviewDocument, dataSources, documentAfterDataWrite, findDataSource,
  makeDataSource, OpError, pendingImageUrls, planDataWrite, setNodeFields, setTableEntries, STRESS_PROFILES, tableFromObjects, withNodeFields,
  type DataBinding, type DataSource, type DataWritePlan, type MoqliDocument, type Node, type StressProfile, type Variable,
} from "@moqli/model";
import { parseDataFile } from "@moqli/io-code";
import { loadLiveDocument } from "./livedocument.ts";
import type { LivePackageRequest } from "./livepages.ts";
import type { Query, QueryContext } from "./queries.ts";
import { changeScopedOr, completeNodes, NeedsWholeDocument } from "./scopedplan.ts";
import { packageForNodes, wantsPackages } from "./scopedread.ts";
import type { LoadedDocument } from "./documents.ts";

const define = <S extends z.ZodRawShape>(q: Query<S>): Query<S> => q;
const fileId = z.uuid().describe("Datei-ID");
const notFound = (what: string) => Object.assign(new Error(`${what} nicht gefunden`), { statusCode: 404 });
const bad = (msg: string) => Object.assign(new Error(msg), { statusCode: 400 });
const live = (ctx: QueryContext, id: string) => loadLiveDocument(ctx.docs, ctx.live, id);

/**
 * Große Dateien (docs/19 Phase 4, Strang V): Datenbindungen liegen meist auf wenigen Seiten. Lesen und Einsetzen
 * brauchen nur die ganzen Seiten aller gebundenen Ebenen (Listen samt Vorlage und Zeilen, Quelle der Liste darüber),
 * deren Hülle, alle Tabellen und – für die Folgen neuer Variablenwerte (`numberBindingChanges`,
 * `booleanBindingChanges`) – die an Variablen gebundenen Knoten selbst (wie `numberOrVisibilityBound`). Ein Filter
 * findet beides; gemerkt je Seite und Version.
 */
const DATA_KEEP = { key: "data-bound", test: (n: Node) => !!n.data || !!n.bindings || !!n.visibleVariable };
/**
 * Nur Datenbindungen (ohne Variablenbindungen): genügt, um die gebundenen Ebenen zu finden bzw. die Quellen zu lesen.
 * Variablen sind in Designsystemen an fast jede Ebene gebunden – `DATA_KEEP` hielte sonst große Teile der Datei.
 */
const DATA_ONLY = { key: "data-only", test: (n: Node) => !!n.data };
const DATA_ONLY_KEY = `keep:${DATA_ONLY.key}`;

/** Nur die Quellen (Tabelle `dataSources`) lesen: große Dateien über Kopf plus Datenbindungen, sonst wie bisher */
async function sourcesOnly(ctx: QueryContext, fileId: string): Promise<MoqliDocument> {
  const meta = await ctx.files.get(fileId);
  if (!meta || !wantsPackages(ctx, fileId, meta)) return (await live(ctx, fileId)).document;
  return ctx.live.filteredDocument(fileId, DATA_ONLY.test, DATA_ONLY_KEY);
}

/**
 * Gebundene Ebenen (Datenbindung) der Datei – undefined bei kleinen Dateien (dann wie bisher das ganze Dokument).
 * `filtered`: Kopf plus Datenbindungen (für Lesende ohne Bindungen genügt er).
 */
async function dataNodes(ctx: QueryContext, fileId: string): Promise<{ ids: string[]; filtered: MoqliDocument } | undefined> {
  const meta = await ctx.files.get(fileId);
  if (!meta || !wantsPackages(ctx, fileId, meta) || ctx.live.viaFull?.has(fileId)) return undefined;
  const filtered = await ctx.live.filteredDocument(fileId, DATA_ONLY.test, DATA_ONLY_KEY);
  return { ids: Object.values(filtered.nodes).filter((n) => n.data).map((n) => n.id), filtered };
}

/**
 * Stand für die Daten-Werkzeuge: Seitenpaket der gebundenen Ebenen (und `extra`), sonst der ganze Live-Stand.
 * `readOnly` ohne Bindungen und ohne `extra`: nur Kopf und Tabellen (keine Seite laden).
 */
async function dataDocument(ctx: QueryContext, fileId: string, extra: string[] = [], readOnly = false): Promise<{ d: LoadedDocument; read?: LivePackageRequest }> {
  const found = await dataNodes(ctx, fileId);
  const more = extra.filter(Boolean);
  if (found && readOnly && !found.ids.length && !more.length) {
    const meta = (await ctx.files.get(fileId))!;
    return { d: { meta, document: found.filtered, images: new Map(), children: buildChildIndex(found.filtered) } };
  }
  const ids = found?.ids;
  // ohne Bindungen genügt zum Schreiben eine Seite (Tabellen); Seiten liegen im Kopf
  if (ids && !ids.length) { const pg = Object.values(found.filtered.nodes).find((n) => n.type === "page"); if (pg) ids.push(pg.id); }
  const all = ids && [...new Set([...ids, ...more])];
  const d = all?.length ? await packageForNodes(ctx, fileId, all) : undefined;
  return d && all ? { d, read: { pagesOf: all, keep: DATA_KEEP } } : { d: await live(ctx, fileId) };
}

/**
 * Prüfung im Plan: Im Paket müssen alle gebundenen Ebenen ganz vorliegen (eine neue Bindung auf einer weiteren Seite
 * zwischen Filter und Plan wäre sonst nicht dabei); Fehler beim Planen wiederholt das ganze Dokument.
 */
function requireDataComplete(doc: MoqliDocument, extra: string[] = []) {
  if (!("partial" in doc)) return;
  const complete = completeNodes(doc, []);
  for (const n of Object.values(doc.nodes)) if (n.data && !complete.has(n.id)) throw new NeedsWholeDocument(`gebundene Ebene ${n.id} nicht ganz im Paket`);
  for (const id of extra) if (doc.nodes[id] && !complete.has(id)) throw new NeedsWholeDocument(`Ebene ${id} nicht ganz im Paket`);
}
/** Planfehler auf dem Paket: über das ganze Dokument wiederholen (dort entsteht derselbe Fehler bzw. keiner) */
const onPackage = (doc: MoqliDocument, e: unknown) => { if ("partial" in doc) throw new NeedsWholeDocument(`Planfehler: ${(e as Error).message}`); };
const newId = () => `d${randomUUID().replace(/-/g, "").slice(0, 12)}`;
/** Schriften, die das Einsetzen braucht (aus den Befehlen, die es erzeugen würde) */
const layouterFor = (ctx: QueryContext, orgId: string, doc: MoqliDocument, rootId?: string) =>
  ctx.fonts.layouter(orgId, doc.nodes, dataOps(doc, rootId ? { rootId } : {}).ops);
/** Datenquelle im Dokument höchstens so groß (JSON) */
const MAX_SOURCE = 3 * 1024 * 1024;

const describe = (doc: MoqliDocument, s: DataSource) => ({
  id: s.id, name: s.name, kind: s.kind, fields: s.fields, records: s.records.length, updatedAt: s.updatedAt,
  ...(s.origin ? { origin: s.origin } : {}),
  images: s.images ? Object.keys(s.images).length : 0,
  bindings: boundNodes(doc).filter((n) => n.data?.source === s.id || n.data?.source === s.name).length,
});

function pick(doc: MoqliDocument, key: string): DataSource {
  const s = findDataSource(doc, key);
  if (!s) throw notFound(`Datenquelle „${key}“`);
  return s;
}

const tableInput = {
  records: z.array(z.record(z.string(), z.unknown())).max(2000).optional().describe("Datensätze als Objekte (verschachtelte Objekte werden zu „a.b“)"),
  content: z.string().max(10_000_000).optional().describe("Inhalt einer CSV- oder JSON-Datei"),
  contentBase64: z.string().max(14_000_000).optional().describe("Datei als Base64 (Excel .xlsx, CSV, JSON)"),
  fileName: z.string().max(200).optional().describe("Dateiname (bestimmt das Format: .csv, .json, .xlsx)"),
  url: z.url().max(2000).optional().describe("REST-Adresse (JSON, CSV oder Excel)"),
  graphUrl: z.url().max(2000).optional().describe("Freigabelink einer Datei in SharePoint/OneDrive (über Microsoft Graph)"),
  site: z.string().max(300).optional().describe("SharePoint-Site für eine Liste, z. B. contoso.sharepoint.com/sites/Team"),
  list: z.string().max(200).optional().describe("Name oder ID der SharePoint-Liste"),
  sheet: z.string().max(100).optional().describe("Tabellenblatt (Excel)"),
  path: z.string().max(200).optional().describe("Pfad zur Liste im JSON, z. B. data.items"),
  headers: z.record(z.string(), z.string().max(4000)).optional().describe("HTTP-Header für die REST-Adresse (z. B. Authorization); werden nicht gespeichert"),
};
type TableInput = { [K in keyof typeof tableInput]?: z.infer<(typeof tableInput)[K]> };

/** Tabelle aus einer der Angaben lesen */
async function readTable(ctx: QueryContext, i: TableInput): Promise<{ kind: DataSource["kind"]; table: ReturnType<typeof tableFromObjects>; origin: DataSource["origin"] }> {
  const given = [i.records, i.content, i.contentBase64, i.url, i.graphUrl, i.site].filter((x) => x !== undefined).length;
  if (given !== 1) throw bad("Genau eine Quelle angeben: records, content, contentBase64, url, graphUrl oder site+list");
  try {
    if (i.records) return { kind: "manual", table: tableFromObjects(i.records), origin: undefined };
    const opts = { ...(i.sheet ? { sheet: i.sheet } : {}), ...(i.path ? { path: i.path } : {}) };
    if (i.content !== undefined || i.contentBase64 !== undefined) {
      const bytes = i.content !== undefined ? new TextEncoder().encode(i.content) : new Uint8Array(Buffer.from(i.contentBase64!, "base64"));
      const r = parseDataFile(i.fileName ?? "daten", bytes, opts);
      return { kind: r.kind, table: r, origin: { ...(i.fileName ? { fileName: i.fileName } : {}), ...(r.sheet ? { sheet: r.sheet } : {}), ...(r.path ? { path: r.path } : {}) } };
    }
    if (i.url) {
      const f = await ctx.data.get(i.url, i.headers ?? {});
      const name = /json/i.test(f.contentType) ? `${f.name}.json` : /csv/i.test(f.contentType) ? `${f.name}.csv` : f.name;
      const r = parseDataFile(name, f.bytes, opts);
      return { kind: "rest", table: r, origin: { url: i.url, ...(r.sheet ? { sheet: r.sheet } : {}), ...(r.path ? { path: r.path } : {}) } };
    }
    if (i.graphUrl) {
      const f = await ctx.data.graphFile(i.graphUrl);
      const r = parseDataFile(f.name, f.bytes, opts);
      return { kind: "graph", table: r, origin: { url: i.graphUrl, fileName: f.name, ...(r.sheet ? { sheet: r.sheet } : {}), ...(r.path ? { path: r.path } : {}) } };
    }
    if (!i.list) throw bad("Zur SharePoint-Site gehört eine Liste (list)");
    const rows = await ctx.data.graphList(i.site!, i.list);
    return { kind: "graph", table: tableFromObjects(rows), origin: { site: i.site!, list: i.list } };
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode) throw e;
    throw bad(`Daten nicht lesbar: ${(e as Error).message}`);
  }
}

/** Bilder einer Quelle herunterladen und als Assets ablegen (Warnungen statt Abbruch) */
async function downloadImages(ctx: QueryContext, fileId: string, doc: MoqliDocument, src: DataSource, limit = 200) {
  const urls = pendingImageUrls(src).slice(0, limit);
  const images: Record<string, string> = { ...src.images };
  const assets: MoqliDocument["assets"] = {};
  const warnings: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < urls.length) {
      const url = urls[next++]!;
      try {
        const img = await ctx.data.image(url);
        if (!doc.assets[img.hash] && !assets[img.hash]) {
          await ctx.files.writeAsset(fileId, img.hash, img.bytes, img.mime);
          assets[img.hash] = { hash: img.hash, mime: img.mime, bytes: img.bytes.length };
        }
        images[url] = img.hash;
      } catch (e) { if (warnings.length < 20) warnings.push(`${url.slice(0, 120)}: ${(e as Error).message}`); }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  if (pendingImageUrls(src).length > limit) warnings.push(`Nur die ersten ${limit} Bilder geladen`);
  return { images, assets, warnings };
}

/** Quelle speichern, Bilder ablegen und (optional) Daten einsetzen */
async function storeSource(ctx: QueryContext, fileId: string, src: DataSource, opts: { images: boolean; apply: boolean }) {
  if (JSON.stringify(src).length > MAX_SOURCE) throw bad(`Datenquelle zu groß (höchstens ${MAX_SOURCE / 1024 / 1024} MB) – weniger Datensätze oder Felder`);
  const { orgId } = await ctx.access.requireFile(ctx.principal, fileId, "read");
  const { d: { document: before }, read } = await dataDocument(ctx, fileId);
  const dl = opts.images ? await downloadImages(ctx, fileId, before, src) : { images: src.images ?? {}, assets: {}, warnings: [] as string[] };
  const stored: DataSource = { ...src, ...(Object.keys(dl.images).length ? { images: dl.images } : {}) };
  // Schriften für das Einsetzen vorab laden
  const layoutText = opts.apply ? await layouterFor(ctx, orgId, { ...before, dataSources: { ...before.dataSources, [stored.id]: stored } }) : undefined;
  // seitenweise: planen gegen das ganze Dokument, schreiben nur Kopf und die Seiten der gebundenen Ebenen (docs/19 Phase 4)
  // große Dateien: planen auf dem Paket der gebundenen Ebenen (Strang V)
  return changeScopedOr(ctx.live, ctx.principal, fileId, read, (doc) => {
    requireDataComplete(doc);
    const withSrc: MoqliDocument = { ...doc, assets: { ...doc.assets, ...dl.assets }, dataSources: { ...doc.dataSources, [stored.id]: stored } };
    let w: DataWritePlan | undefined;
    let error: string | undefined;
    if (opts.apply) {
      try { w = planDataWrite(withSrc, { newId, ...(layoutText ? { layoutText } : {}) }); }
      catch (e) { onPackage(doc, e); if (e instanceof OpError) error = e.message; else throw e; }
    }
    return { state: { withSrc, w, error }, nodes: w?.nodes ?? [] };
  }, (ydoc, _doc, { withSrc, w, error }) => {
    ydoc.transact(() => {
      if (Object.keys(dl.assets).length) setTableEntries(ydoc, "assets", dl.assets, "server");
      setTableEntries(ydoc, "dataSources", { [stored.id]: stored }, "server");
    }, "server");
    const applied = w ? applyDataWrite(ydoc, withSrc, w, "server") : undefined;
    const after = w ? documentAfterDataWrite(withSrc, w) : withSrc;
    return { source: describe(after, stored), ...(applied ? { applied } : {}), ...(error ? { applyError: error } : {}), ...(dl.warnings.length ? { warnings: dl.warnings } : {}) };
  });
}

const bindingInput = z.object({
  source: z.string().max(100).optional().describe("Datenquelle (ID oder Name); in einer Liste nicht nötig"),
  field: z.string().max(200).optional().describe("Feld für Text bzw. Bild"),
  template: z.string().max(2000).optional().describe("Textvorlage mit {Feld}-Platzhaltern, z. B. „{vorname} {nachname}“"),
  format: z.enum(["number", "integer", "currency", "percent", "date", "datetime", "upper", "lower"]).optional(),
  visibleField: z.string().max(200).optional().describe("Feld für die Sichtbarkeit (leer, 0, false, nein → ausgeblendet)"),
  props: z.record(z.string(), z.string()).optional().describe("Instanzen: Komponenten-Eigenschaft → Feld"),
  record: z.number().int().min(0).max(1999).optional().describe("Datensatz außerhalb von Listen (Standard 0)"),
  list: z.object({
    limit: z.number().int().min(1).max(500).optional(), offset: z.number().int().min(0).optional(),
    sort: z.object({ field: z.string(), desc: z.boolean().optional() }).optional(),
    filter: z.object({ field: z.string(), equals: z.union([z.string(), z.number(), z.boolean(), z.null()]) }).optional(),
  }).optional().describe("Rahmen als Liste: das erste Kind ist die Vorlage, je Datensatz eine Kopie"),
});

export const dataQueries = [
  define({
    name: "list_data_sources",
    title: "Datenquellen einer Datei",
    description: "Datenquellen (JSON, CSV, Excel, REST, Microsoft Graph, von Hand) mit Feldern und Typen, Anzahl Datensätze und gebundener Ebenen; dazu Bindungsprobleme (fehlende Quellen oder Felder).",
    input: { fileId },
    async run(ctx, { fileId }) {
      const doc = (await dataDocument(ctx, fileId, [], true)).d.document;
      return { json: { sources: dataSources(doc).map((s) => describe(doc, s)), issues: checkDataBindings(doc), graph: ctx.data.graphConfigured } };
    },
  }),

  define({
    name: "get_data_source",
    title: "Datensätze einer Datenquelle",
    description: "Datensätze einer Quelle (ID oder Name), seitenweise.",
    input: { fileId, source: z.string(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(500).default(50) },
    async run(ctx, { fileId, source, offset, limit }) {
      const doc = (await dataDocument(ctx, fileId, [], true)).d.document;
      const s = pick(doc, source);
      return { json: { ...describe(doc, s), offset, data: s.records.slice(offset, offset + limit) } };
    },
  }),

  define({
    name: "set_data_source",
    title: "Datenquelle anlegen oder ersetzen",
    description: "Legt eine Datenquelle an oder ersetzt die gleichnamige (bzw. die per source gewählte). Genau eine Quelle: records (Objekte), content (CSV/JSON-Text), contentBase64 (Excel/CSV/JSON mit fileName), url (REST, optional mit headers – werden nicht gespeichert), graphUrl (Freigabelink einer Datei in SharePoint/OneDrive) oder site+list (SharePoint-Liste). Feldtypen werden erkannt (Text, Zahl, Ja/Nein, Datum, Bild). Bild-URLs werden heruntergeladen und als Bilder der Datei abgelegt. apply setzt die Daten gleich in die gebundenen Ebenen ein. Braucht Scope write.",
    input: { fileId, name: z.string().min(1).max(100), source: z.string().optional().describe("ID oder Name einer vorhandenen Quelle, die ersetzt wird"), ...tableInput, images: z.boolean().default(true), apply: z.boolean().default(true) },
    action: "write",
    async run(ctx, input) {
      const doc = await sourcesOnly(ctx, input.fileId);
      const existing = input.source ? pick(doc, input.source) : findDataSource(doc, input.name);
      const { kind, table, origin } = await readTable(ctx, input);
      if (!table.fields.length) throw bad("Keine Daten gefunden (leere Datei oder Liste)");
      const src = makeDataSource(existing?.id ?? newId(), input.name, kind, table, origin);
      // vorhandene Bilder behalten, wenn die Adressen gleich bleiben
      if (existing?.images) src.images = existing.images;
      return { json: await storeSource(ctx, input.fileId, src, { images: input.images, apply: input.apply }) };
    },
  }),

  define({
    name: "refresh_data_source",
    title: "Datenquelle neu laden",
    description: "Lädt eine Quelle mit REST-Adresse oder aus Microsoft Graph neu (gleiche Herkunft, gleiches Tabellenblatt bzw. gleicher JSON-Pfad) und setzt die Daten ein. headers für geschützte REST-Adressen erneut angeben. Braucht Scope write.",
    input: { fileId, source: z.string(), headers: tableInput.headers, apply: z.boolean().default(true) },
    action: "write",
    async run(ctx, { fileId, source, headers, apply }) {
      const doc = await sourcesOnly(ctx, fileId);
      const s = pick(doc, source);
      const o = s.origin ?? {};
      const input: TableInput = s.kind === "rest" && o.url ? { url: o.url, ...(headers ? { headers } : {}) }
        : s.kind === "graph" && o.site && o.list ? { site: o.site, list: o.list }
        : s.kind === "graph" && o.url ? { graphUrl: o.url } : {};
      if (!Object.keys(input).length) throw bad(`${s.name} hat keine Adresse zum Neuladen (Datei-Quellen neu hochladen)`);
      const { table } = await readTable(ctx, { ...input, ...(o.sheet ? { sheet: o.sheet } : {}), ...(o.path ? { path: o.path } : {}) });
      const next = makeDataSource(s.id, s.name, s.kind, table, s.origin);
      if (s.images) next.images = s.images;
      return { json: await storeSource(ctx, fileId, next, { images: true, apply }) };
    },
  }),

  define({
    name: "delete_data_source",
    title: "Datenquelle entfernen",
    description: "Entfernt eine Datenquelle. Gebundene Ebenen behalten ihren letzten Inhalt; ihre Bindungen erscheinen danach als Problem in list_data_sources. Braucht Scope write.",
    input: { fileId, source: z.string() },
    action: "write",
    async run(ctx, { fileId, source }) {
      // nur Tabellen: seitenweise genügt der Kopf
      return { json: await ctx.live.changeScoped(ctx.principal, fileId, (doc) => ({ state: pick(doc, source), nodes: [] }), (ydoc, _doc, s) => {
        setTableEntries(ydoc, "dataSources", { [s.id]: undefined }, "server");
        return { removed: s.id };
      }, { read: "head" }) };
    },
  }),

  define({
    name: "bind_data",
    title: "Ebene oder Variable an Daten binden",
    description: "Bindet eine Ebene (nodeId) an Felder einer Datenquelle: Text (field oder template, optional format), Bild (field mit Bild-URLs), Sichtbarkeit (visibleField), Instanz-Eigenschaften (props), Liste (list an einem Rahmen: das erste Kind ist die Vorlage, je Datensatz eine Kopie). Ebenen innerhalb einer Liste brauchen keine source. Mit variableId wird eine Variable an ein Feld gebunden (Wert eines Datensatzes für alle Modes). clear entfernt die Bindung. apply setzt die Daten danach ein. Braucht Scope write.",
    input: { fileId, nodeId: z.string().optional(), variableId: z.string().optional(), binding: bindingInput.optional(), clear: z.boolean().default(false), apply: z.boolean().default(true) },
    action: "write",
    async run(ctx, { fileId, nodeId, variableId, binding, clear, apply }) {
      if (!nodeId === !variableId) throw bad("Entweder nodeId oder variableId angeben");
      if (!clear && !binding) throw bad("binding fehlt (oder clear: true)");
      if (nodeId?.includes(";")) throw bad("Ebene in einer Instanz – die Instanz über props binden oder die Komponente bearbeiten");
      const { orgId } = await ctx.access.requireFile(ctx.principal, fileId, "read");
      const { d: { document: before }, read } = await dataDocument(ctx, fileId, nodeId ? [nodeId] : []);
      // Schriften: was das Einsetzen mit der neuen Bindung braucht
      const n0 = nodeId ? before.nodes[nodeId] : undefined;
      const preview = n0 && binding && !clear ? { ...before, nodes: { ...before.nodes, [n0.id]: { ...n0, ...dataBindingPatch(n0, { ...binding, ...(binding.source ? { source: findDataSource(before, binding.source)?.id ?? binding.source } : {}) } as DataBinding) } } } : before;
      const layoutText = apply ? await layouterFor(ctx, orgId, preview) : undefined;
      return { json: await changeScopedOr(ctx.live, ctx.principal, fileId, read, (doc) => {
        requireDataComplete(doc, nodeId ? [nodeId] : []);
        const b = binding as DataBinding | undefined;
        if (b?.source) b.source = pick(doc, b.source).id;
        let variable: Variable | undefined;
        let nodePatch: { id: string; patch: Partial<Node> } | undefined;
        let doc1 = doc;
        if (variableId) {
          const v = doc.variables[variableId];
          if (!v) throw notFound(`Variable ${variableId}`);
          if (v.type === "color") throw bad("Farbvariablen lassen sich nicht an Daten binden");
          let data: Variable["data"];
          if (!clear) {
            if (!b?.source || !b.field) throw bad("Variablen brauchen source und field");
            data = { source: b.source, field: b.field, ...(b.record !== undefined ? { record: b.record } : {}), ...(b.format ? { format: b.format } : {}) };
          }
          const next: Variable = { ...v };
          if (data) next.data = data; else delete next.data;
          variable = next;
          doc1 = { ...doc, variables: { ...doc.variables, [v.id]: next } };
        } else {
          const n = doc.nodes[nodeId!];
          if (!n) throw notFound(`Knoten ${nodeId}`);
          if (b?.list && !(n.type === "frame" || n.type === "component")) throw bad("Listen nur an Rahmen (Frame) mit Kindern");
          if (b?.props && n.type !== "instance") throw bad("props nur an Instanzen");
          nodePatch = { id: n.id, patch: dataBindingPatch(n, clear ? null : b ?? null) };
          doc1 = { ...doc, nodes: { ...doc.nodes, [n.id]: withNodeFields(n, nodePatch.patch) } };
        }
        let w: DataWritePlan | undefined, error: string | undefined;
        if (apply && !clear) {
          try { w = planDataWrite(doc1, { newId, ...(layoutText ? { layoutText } : {}) }); }
          catch (e) { onPackage(doc, e); if (e instanceof OpError) error = e.message; else throw e; }
        }
        const after = w ? documentAfterDataWrite(doc1, w) : doc1;
        const result = {
          ...(nodeId ? { nodeId, binding: after.nodes[nodeId]?.data ?? null } : { variableId, binding: after.variables[variableId!]?.data ?? null }),
          ...(error ? { applyError: error } : {}),
          issues: checkDataBindings(after).filter((i) => i.nodeId === nodeId),
        };
        return { state: { variable, nodePatch, doc1, w, result }, nodes: [...(nodePatch ? [nodePatch.id] : []), ...(w?.nodes ?? [])] };
      }, (ydoc, _doc, { variable, nodePatch, doc1, w, result }) => {
        if (variable) setTableEntries(ydoc, "variables", { [variable.id]: variable }, "server");
        if (nodePatch) setNodeFields(ydoc, nodePatch.id, nodePatch.patch, "server");
        const applied = w ? applyDataWrite(ydoc, doc1, w, "server") : undefined;
        const { issues, ...rest } = result;
        return { ...rest, ...(applied ? { applied } : {}), issues };
      }) };
    },
  }),

  define({
    name: "apply_data",
    title: "Daten einsetzen",
    description: "Setzt die Daten aller Quellen in die gebundenen Ebenen ein (bzw. nur unterhalb von nodeId): Listen werden neu aufgebaut, Texte neu gesetzt, Bilder getauscht, Auto Layout zieht nach; an Daten gebundene Variablen bekommen ihre Werte. Braucht Scope write.",
    input: { fileId, nodeId: z.string().optional() },
    action: "write",
    async run(ctx, { fileId, nodeId }) {
      const { orgId } = await ctx.access.requireFile(ctx.principal, fileId, "read");
      const { d: { document: before }, read } = await dataDocument(ctx, fileId, nodeId ? [nodeId] : []);
      if (nodeId && !before.nodes[nodeId]) throw notFound(`Knoten ${nodeId}`);
      const layoutText = await layouterFor(ctx, orgId, before, nodeId);
      return { json: await changeScopedOr(ctx.live, ctx.principal, fileId, read, (doc) => {
        requireDataComplete(doc, nodeId ? [nodeId] : []);
        let w: DataWritePlan;
        try { w = planDataWrite(doc, { newId, layoutText, ...(nodeId ? { rootId: nodeId } : {}) }); }
        catch (e) { onPackage(doc, e); if (e instanceof OpError) throw bad(e.message); throw e; }
        return { state: w, nodes: w.nodes };
      }, (ydoc, doc, w) => applyDataWrite(ydoc, doc, w, "server")) };
    },
  }),

  define({
    name: "check_data",
    title: "Frame mit schwierigen Daten prüfen",
    description: "Setzt einen Frame mit echten Daten und Stress-Profilen ein (lang: lange Texte und große Zahlen, leer: leere Werte, viele: 50 Einträge, keine: leere Listen) und meldet Überläufe, abgeschnittene Texte und fehlende Zeichen, die es mit echten Daten nicht gibt. Ohne nodeId nur Bindungsprobleme. Ändert nichts.",
    input: { fileId, nodeId: z.string().optional(), profiles: z.array(z.enum(STRESS_PROFILES as [StressProfile, ...StressProfile[]])).max(4).optional(), limit: z.number().int().min(1).max(500).default(100) },
    async run(ctx, { fileId, nodeId, profiles, limit }) {
      // große Dateien (Strang X): Seitenpaket der gebundenen Ebenen (und nodeId) wie list_data_sources; liegt etwas
      // nicht ganz im Paket, wie bisher der ganze Live-Stand
      let d = (await dataDocument(ctx, fileId, nodeId ? [nodeId] : [], true)).d;
      try { requireDataComplete(d.document, nodeId && d.document.nodes[nodeId] ? [nodeId] : []); } catch (e) { if (!(e instanceof NeedsWholeDocument)) throw e; d = await live(ctx, fileId); }
      if (nodeId && !d.document.nodes[nodeId] && "partial" in d.document) d = await live(ctx, fileId);
      const doc = d.document;
      const issues = checkDataBindings(doc, d.children);
      if (!nodeId) return { json: { issues } };
      if (!doc.nodes[nodeId]) throw notFound(`Knoten ${nodeId}`);
      const { orgId } = await ctx.access.requireFile(ctx.principal, fileId, "read");
      const layouter = await ctx.fonts.checkLayouter(orgId, doc);
      const p = dataPreviewDocument(doc, nodeId, profiles ?? STRESS_PROFILES, layouter, { children: d.children });
      return {
        json: {
          issues,
          profiles: p?.frames.map((f) => ({ profile: f.profile, height: Math.round(f.height), issueCount: f.issues.length, issues: f.issues.slice(0, limit).map((i) => ({ kind: i.kind, address: i.address, name: i.name, box: i.box })) })),
        },
      };
    },
  }),
];
