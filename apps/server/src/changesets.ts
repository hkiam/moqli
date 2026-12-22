/**
 * Änderungssätze: Agenten (MCP, REST) schlagen Änderungen als Befehlsliste vor, Menschen sehen sie als Vorschau
 * und nehmen sie an oder verwerfen sie. Vorschlagen prüft die Befehle gegen den Live-Stand; Annehmen rechnet sie
 * gegen den dann aktuellen Stand neu durch und schreibt sie ins Live-Dokument (für alle sichtbar, mit Undo-Grenze).
 *
 * IDs neuer Ebenen leiten sich aus der ID des Änderungssatzes ab, damit Vorschau und Ergebnis übereinstimmen.
 */
import { createHash, randomUUID } from "node:crypto";
import { addPaths, boundToVariables, changedVariableEntries, deleteNodes, findComponent, findLibraryComponent, findVariable, importFromLibrary, insertNodes, isPartial, libraryVariantFor, libraryVariantId, MissingComponentError, missingVariant, OpError, planOps, planTables, setTableEntries, styleOrError, summarizePlan, updateNodes, withLibraryImport, type LibraryImport, type LibrarySnapshot, type MoqliDocument, type Node, type Op, type OpPlan, type OpProps } from "@moqli/model";
import type * as Y from "yjs";
import type { Libraries } from "./libraries.ts";
import { httpError, roleAllows, type Access, type Principal } from "./access.ts";
import type { Sql } from "./db.ts";
import type { EventHub } from "./events.ts";
import type { LiveDocs } from "./livedoc.ts";
import type { AuditEntry } from "./services.ts";
import type { ServerFonts } from "./textfonts.ts";
import { expandSymbols } from "./templates/symbols.ts";
import { liveDocument } from "./livedocument.ts";
import { liveBindings } from "./livebindings.ts";
import type { LivePackageRequest } from "./livepages.ts";
import { CATALOG_FILTER_KEY, CATALOG_KEEP, completeNodes, componentsNamed, incompleteRefs, NeedsWholeDocument, scopedPlanStats, stringsIn } from "./scopedplan.ts";

export type ChangeSetStatus = "open" | "applied" | "discarded";

export interface ChangeSet {
  id: string; fileId: string; title: string; description: string | null;
  status: ChangeSetStatus; ops: Op[];
  summary: { created: number; updated: number; deleted: number; refs: Record<string, string>; nodes?: CreatedNode[] };
  error: string | null;
  createdBy: { id: string; name: string } | null; createdVia: string; createdAt: string;
  decidedBy: { id: string; name: string } | null; decidedAt: string | null;
}

interface Row {
  id: string; file_id: string; title: string; description: string | null; ops: Op[]; status: ChangeSetStatus;
  summary: ChangeSet["summary"]; error: string | null; created_by: string | null; created_via: string; created_at: Date;
  decided_by: string | null; decided_at: Date | null; creator: string | null; decider: string | null;
}

const toChangeSet = (r: Row): ChangeSet => ({
  id: r.id, fileId: r.file_id, title: r.title, description: r.description, status: r.status, ops: r.ops, summary: r.summary, error: r.error,
  createdBy: r.created_by ? { id: r.created_by, name: r.creator ?? "" } : null, createdVia: r.created_via, createdAt: new Date(r.created_at).toISOString(),
  decidedBy: r.decided_by ? { id: r.decided_by, name: r.decider ?? "" } : null, decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
});

/** Für JSON: entfernte Felder (undefined) als null übertragen */
export function patchesForJson(updated: Record<string, Partial<Node>>): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [id, p] of Object.entries(updated)) out[id] = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v === undefined ? null : v]));
  return out;
}

const SELECT = `select c.*, u.name as creator, d.name as decider from change_sets c
  left join users u on u.id = c.created_by left join users d on d.id = c.decided_by`;

/** Komponente, die das Planen als fehlend gemeldet hat (Name, ID oder Set mit Variante) */
type Wanted = { key: string; variant?: Record<string, string> };

export class ChangeSets {
  constructor(private readonly d: { sql: Sql; live: LiveDocs; access: Access; hub: EventHub; fonts: ServerFonts; libraries?: Libraries; audit(p: Principal, e: AuditEntry): Promise<void> }) {}

  /**
   * Komponenten, die Befehle (instance) per Name verlangen, die Datei aber nur in einer eingebundenen Bibliothek
   * hat: wie ein Klick im Assets-Panel vorher übernehmen. Liefert die Übernahmen (leer, wenn alles da ist).
   */
  private async libraryImports(p: Principal, fileId: string, doc: MoqliDocument, ops: Op[], wanted: Wanted[] = []): Promise<LibraryImport[]> {
    const missing = [...new Set(ops.flatMap((o) => (o.op === "instance" && !o.component.startsWith("$") && !findComponent(doc, o.component) ? [o.component] : [])))];
    // Tausch-Ziele, die erst das Planen als fehlend gemeldet hat (dürfen versteckte Bibliothekskomponenten sein)
    const swapKeys = new Set<string>();
    for (const w of wanted) if (!findComponent(doc, w.key) && !missing.includes(w.key)) { missing.push(w.key); swapKeys.add(w.key); }
    // gewünschte Varianten fehlender Sets (aus props.variant bzw. dem Tausch-Ziel)
    const wantVariant = new Map<string, Record<string, string>[]>();
    for (const o of ops) if (o.op === "instance" && o.props?.variant && missing.includes(o.component)) wantVariant.set(o.component, [...(wantVariant.get(o.component) ?? []), o.props.variant]);
    for (const w of wanted) if (w.variant && missing.includes(w.key)) wantVariant.set(w.key, [...(wantVariant.get(w.key) ?? []), w.variant]);
    // vorhandene Sets aus einer Teil-Übernahme, denen eine verlangte Variante fehlt: je Bibliothek nachholen
    const extra = new Map<string, Map<string, Set<string>>>();
    const note = (m: ReturnType<typeof missingVariant>) => {
      if (!m) return;
      const lib = extra.get(m.libraryId) ?? new Map<string, Set<string>>();
      lib.set(m.key, (lib.get(m.key) ?? new Set()).add(m.variant));
      extra.set(m.libraryId, lib);
    };
    for (const o of ops) {
      if (o.op === "instance" && o.props?.variant && !o.component.startsWith("$")) { const c = findComponent(doc, o.component); if (c) note(missingVariant(doc, c.id, o.props.variant)); }
      if (o.op === "update" && o.props.variant) { const n = doc.nodes[o.id]; if (n?.type === "instance" && n.component) note(missingVariant(doc, n.component.componentId, o.props.variant)); }
    }
    for (const w of wanted) { const c = w.variant && findComponent(doc, w.key); if (c) note(missingVariant(doc, c.id, w.variant!)); }
    // Farbvariablen (fillVariable/strokeVariable), die die Datei nicht hat: aus eingebundenen Bibliotheken übernehmen
    const missingVars = [...new Set(ops.flatMap(variableRefs))].filter((k) => !findVariable(doc, k));
    // Text- und Farbstile (textStyle/fillStyle) ebenso
    const missingStyles = [...new Set(ops.flatMap(styleRefsOf).map((r) => JSON.stringify(r)))].map((x) => JSON.parse(x) as StyleRef).filter((r) => "error" in styleOrError(doc, r.key, r.type));
    if ((!missing.length && !missingVars.length && !missingStyles.length && !extra.size) || !this.d.libraries) return [];
    const out: LibraryImport[] = [];
    let cur = doc;
    const pins = await this.d.libraries.pinsFor(fileId);
    for (const libId of await this.d.libraries.enabledFor(fileId)) {
      if (!missing.length && !missingVars.length && !missingStyles.length && !extra.size) break;
      const snap = await this.d.libraries.snapshot(p, libId, pins[libId]).catch(() => undefined);
      if (!snap) continue;
      const keys: string[] = [], vars: string[] = [], styles: string[] = [];
      const variants: Record<string, string[]> = {};
      for (let i = missing.length - 1; i >= 0; i--) {
        const c = findLibraryComponent(snap, missing[i]!, { hidden: swapKeys.has(missing[i]!) });
        if (!c) continue;
        keys.push(c.key);
        // Variante per ID (z. B. „21:7950“ aus get_node): genau diese übernehmen
        const own = libraryVariantId(c, missing[i]!);
        const vs = [...(own ? [own] : []), ...(wantVariant.get(missing[i]!) ?? []).map((w) => libraryVariantFor(c, w)).filter((v): v is string => !!v)];
        if (vs.length) variants[c.key] = [...new Set([...(variants[c.key] ?? []), ...vs])];
        missing.splice(i, 1);
      }
      for (const [key, vs] of extra.get(libId) ?? []) { keys.push(key); variants[key] = [...new Set([...(variants[key] ?? []), ...vs])]; }
      extra.delete(libId);
      for (let i = missingVars.length - 1; i >= 0; i--) { const v = findLibraryVariable(snap, missingVars[i]!); if (v) { vars.push(v); missingVars.splice(i, 1); } }
      for (let i = missingStyles.length - 1; i >= 0; i--) { const r = styleOrError({ styles: Object.fromEntries(snap.styles.map((x) => [x.id, x])) }, missingStyles[i]!.key, missingStyles[i]!.type); if ("style" in r) { styles.push(r.style.id); missingStyles.splice(i, 1); } }
      if (!keys.length && !vars.length && !styles.length) continue;
      const { [libId]: _own, ...pinned } = pins;
      const r = importFromLibrary(cur, snap, { components: keys, variables: vars, styles, variants }, { pinned });
      cur = withLibraryImport(cur, r);
      out.push(r);
    }
    return out;
  }

  /** Übernahmen ins Live-Dokument schreiben (wie im Editor); liefert die geschriebenen bzw. gelöschten Knoten */
  private static writeImports(ydoc: Y.Doc, doc: MoqliDocument, list: LibraryImport[]): Set<string> {
    const touched = new Set<string>();
    for (const r of list) {
      addPaths(ydoc, r.paths, "agent");
      if (Object.keys(r.assets).length) setTableEntries(ydoc, "assets", r.assets, "agent");
      if (Object.keys(r.collections).length) setTableEntries(ydoc, "variableCollections", r.collections, "agent");
      if (Object.keys(r.variables).length) setTableEntries(ydoc, "variables", r.variables, "agent");
      if (Object.keys(r.styles).length) setTableEntries(ydoc, "styles", r.styles, "agent");
      if (r.nodes.length) insertNodes(ydoc, r.nodes, "agent");
      for (const n of r.nodes) touched.add(n.id);
      if (r.remove.length) for (const id of deleteNodes(ydoc, doc, r.remove, "agent")) touched.add(id);
    }
    return touched;
  }

  /** Live-Stand samt nötiger Bibliotheks-Übernahmen (für Vorschlag und Vorschau) */
  private async working(p: Principal, fileId: string, ops: Op[]): Promise<{ doc: MoqliDocument; imports: LibraryImport[] }> {
    return this.withImports(p, fileId, await liveDocument(this.d.live, fileId), ops);
  }

  /**
   * Bibliotheks-Übernahmen für Befehle: zuerst alles, was die Befehle direkt nennen (Instanzen, Varianten, Variablen,
   * Stile). Tausch-Ziele (swap, Instance-Swap-Eigenschaften) zeigen sich erst beim Planen: meldet das Modell eine
   * fehlende Komponente, wird sie aus den eingebundenen Bibliotheken übernommen und erneut geplant.
   */
  private async withImports(p: Principal, fileId: string, doc: MoqliDocument, ops: Op[]): Promise<{ doc: MoqliDocument; imports: LibraryImport[] }> {
    const imports: LibraryImport[] = [];
    let wanted: Wanted[] = [];
    const seen = new Set<string>();
    // je Runde meldet das Planen nur das erste fehlende Ziel; `seen` sichert den Fortschritt, die Grenze nur gegen Ausreißer
    for (let round = 0; round < 256; round++) {
      const add = await this.libraryImports(p, fileId, doc, round ? [] : ops, wanted);
      for (const r of add) doc = withLibraryImport(doc, r);
      imports.push(...add);
      if (round && !add.length) break; // nichts mehr zu holen: der Fehler zeigt sich beim eigentlichen Planen
      let n = 0;
      try { planOps(doc, ops, { newId: () => `probe${++n}` }); break; }
      catch (e) {
        if (!(e instanceof MissingComponentError)) break;
        wanted = e.components.filter((c) => !seen.has(JSON.stringify(c)));
        if (!wanted.length) break;
        for (const c of wanted) seen.add(JSON.stringify(c));
      }
    }
    return { doc, imports };
  }

  /** IDs neuer Ebenen: stabil je Änderungssatz („a“ + Kurzform + Zähler) */
  private ids(csId: string) {
    const tag = createHash("sha256").update(csId).digest("base64url").replace(/[^a-zA-Z0-9]/g, "").slice(0, 8);
    let n = 0;
    return () => `a${tag}${(++n).toString(36)}`;
  }

  private async plan(orgId: string, csId: string, doc: MoqliDocument, ops: Op[]): Promise<OpPlan> {
    const layoutText = await this.d.fonts.layouter(orgId, doc.nodes, ops);
    try { return planOps(doc, ops, { newId: this.ids(csId), layoutText }); }
    catch (e) { if (e instanceof OpError) throw httpError(400, e.message); throw e; }
  }

  private async row(fileId: string, id: string): Promise<Row> {
    const r = await this.d.sql.one<Row>(`${SELECT} where c.id = $1 and c.file_id = $2`, [id, fileId]);
    if (!r) throw httpError(404, "Änderungssatz nicht gefunden");
    return r;
  }

  async propose(p: Principal, fileId: string, input: { title: string; description?: string | undefined; ops: Op[] }): Promise<{ changeSet: ChangeSet; preview: ReturnType<typeof summarizePlan> & { refs: Record<string, string> } }> {
    const { orgId } = await this.d.access.requireFile(p, fileId, "develop");
    if (!input.ops.length) throw httpError(400, "Keine Befehle");
    input = { ...input, ops: expandSymbols(input.ops) };
    const id = randomUUID();
    // große Dateien: auf dem Seitenpaket planen (Strang AJ); genügt es nicht, wie bisher über das ganze Dokument
    const plan = (await this.previewScoped(p, orgId, fileId, id, input.ops).catch(() => undefined))?.plan
      ?? await this.plan(orgId, id, (await this.working(p, fileId, input.ops)).doc, input.ops);
    const summary = { ...summarizePlan(plan), refs: plan.refs };
    await this.d.sql.query(
      "insert into change_sets (id, file_id, title, description, ops, summary, created_by, created_via) values ($1, $2, $3, $4, $5, $6, $7, $8)",
      [id, fileId, input.title, input.description ?? null, JSON.stringify(input.ops), JSON.stringify(summary), p.user?.id ?? null, p.via]);
    await this.d.audit(p, { orgId, action: "changeset.proposed", targetType: "file", targetId: fileId, data: { id, title: input.title, ...summarizePlan(plan) } });
    this.d.hub.emit(fileId, "changeset", { id, status: "open" });
    return { changeSet: toChangeSet(await this.row(fileId, id)), preview: summary };
  }

  async list(p: Principal, fileId: string, status?: ChangeSetStatus): Promise<ChangeSet[]> {
    await this.d.access.requireFile(p, fileId, "read");
    const rows = await this.d.sql.query<Row>(`${SELECT} where c.file_id = $1 ${status ? "and c.status = $2" : ""} order by c.created_at desc limit 100`, status ? [fileId, status] : [fileId]);
    return rows.map(toChangeSet);
  }

  /**
   * Änderungssatz mit Vorschau gegen den aktuellen Live-Stand (für die Zeichenfläche). Große Dateien planen auf dem
   * Seitenpaket (Strang AJ): `doc` enthält dann nur die Seiten der Befehle und der Knoten `extra` (z. B. der Knoten
   * eines Bildes) samt Hülle – gleicher Plan wie über das ganze Dokument.
   */
  async preview(p: Principal, fileId: string, id: string, extra: string[] = []) {
    const { orgId } = await this.d.access.requireFile(p, fileId, "read");
    const r = await this.row(fileId, id);
    const scoped = await this.previewScoped(p, orgId, fileId, id, r.ops, extra).catch(() => undefined);
    if (scoped) return { changeSet: toChangeSet(r), doc: scoped.doc, plan: scoped.plan as OpPlan | undefined, library: mergeImports(scoped.imports), error: null as string | null };
    const { doc, imports } = await this.working(p, fileId, r.ops);
    const library = mergeImports(imports);
    try {
      const plan = await this.plan(orgId, id, doc, r.ops);
      return { changeSet: toChangeSet(r), doc, plan, library, error: null as string | null };
    } catch (e) {
      return { changeSet: toChangeSet(r), doc, plan: undefined, library, error: (e as Error).message };
    }
  }

  async apply(p: Principal, fileId: string, id: string): Promise<ChangeSet> {
    const { orgId } = await this.d.access.requireFile(p, fileId, "write");
    const r = await this.row(fileId, id);
    if (r.status !== "open") throw httpError(409, r.status === "applied" ? "Schon angenommen" : "Schon verworfen");
    const plan = await this.write(p, orgId, fileId, id, r.ops, (m) => httpError(409, `Passt nicht mehr zum aktuellen Stand – ${m}`));
    await this.d.sql.query("update change_sets set status = 'applied', decided_by = $2, decided_at = now(), summary = $3, error = null where id = $1",
      [id, p.user?.id ?? null, JSON.stringify({ ...summarizePlan(plan), refs: plan.refs, nodes: createdNodes(plan), ...(plan.boundValues ? { boundValues: plan.boundValues } : {}), ...(plan.boundValuesError ? { boundValuesError: plan.boundValuesError } : {}) })]);
    await this.d.audit(p, { orgId, action: "changeset.applied", targetType: "file", targetId: fileId, data: { id, title: r.title, ...summarizePlan(plan) } });
    this.d.hub.emit(fileId, "changeset", { id, status: "applied" });
    return toChangeSet(await this.row(fileId, id));
  }

  /**
   * Vorschlagen und sofort anwenden in einem Zug (propose_changes mit apply): plant nur einmal gegen den Live-Stand
   * statt für Vorschlag, Vorschau und Annahme je neu – bei großen Dateien der teuerste Teil der Anfrage. Der
   * Änderungssatz wird erst nach dem Schreiben angelegt, ein fehlerhafter Satz hinterlässt also keinen offenen Vorschlag.
   */
  async proposeApplied(p: Principal, fileId: string, input: { title: string; description?: string | undefined; ops: Op[] }): Promise<{ changeSet: ChangeSet; plan: AppliedPlan }> {
    const { orgId } = await this.d.access.requireFile(p, fileId, "write");
    if (!input.ops.length) throw httpError(400, "Keine Befehle");
    const ops = expandSymbols(input.ops);
    const id = randomUUID();
    const plan = await this.write(p, orgId, fileId, id, ops, (m) => httpError(400, m));
    const summary = { ...summarizePlan(plan), refs: plan.refs, nodes: createdNodes(plan), ...(plan.boundValues ? { boundValues: plan.boundValues } : {}), ...(plan.boundValuesError ? { boundValuesError: plan.boundValuesError } : {}) };
    await this.d.sql.query(
      `insert into change_sets (id, file_id, title, description, ops, summary, created_by, created_via, status, decided_by, decided_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'applied', $7, now())`,
      [id, fileId, input.title, input.description ?? null, JSON.stringify(ops), JSON.stringify(summary), p.user?.id ?? null, p.via]);
    await this.d.audit(p, { orgId, action: "changeset.proposed", targetType: "file", targetId: fileId, data: { id, title: input.title, ...summarizePlan(plan) } });
    await this.d.audit(p, { orgId, action: "changeset.applied", targetType: "file", targetId: fileId, data: { id, title: input.title, ...summarizePlan(plan) } });
    this.d.hub.emit(fileId, "changeset", { id, status: "applied" });
    return { changeSet: toChangeSet(await this.row(fileId, id)), plan };
  }

  /**
   * Befehle gegen den aktuellen Stand planen und ins Live-Dokument schreiben (Schriften vorab, außerhalb der
   * Dateisperre). Ändern sie Variablen bzw. Collections (Befehl `variables`, Übernahmen aus Bibliotheken), ziehen danach
   * die an betroffene Variablen gebundenen Werte nach – seitenweise wie im Editor (`liveBindings`, Strang Y).
   */
  private async write(p: Principal, orgId: string, fileId: string, id: string, ops: Op[], fail: (message: string) => Error): Promise<AppliedPlan> {
    const plan: AppliedPlan = await this.writePlan(p, orgId, fileId, id, ops, fail);
    const vc = variableFollow.get(plan);
    if (vc) {
      // Die Befehle sind schon geschrieben: ein Fehler beim Nachziehen darf den Satz nicht als gescheitert melden (der
      // Agent wiederholte ihn sonst und legte Inhalte doppelt an) – festhalten, protokollieren, Hinweis in der Antwort
      try {
        const r = await liveBindings(this.d, p, fileId, vc);
        if (r.nodes) plan.boundValues = { nodes: r.nodes, pages: r.pages.length };
      } catch (e) {
        console.warn(`Änderungssatz ${id} (${fileId}): gebundene Werte nicht nachgezogen:`, e);
        plan.boundValuesError = `Die Befehle sind angewendet, aber die an geänderte Variablen gebundenen Werte wurden nicht nachgezogen (${(e as Error).message}). Den Satz nicht erneut anwenden – seine Inhalte sind schon da.`;
      }
    }
    return plan;
  }

  private async writePlan(p: Principal, orgId: string, fileId: string, id: string, ops: Op[], fail: (message: string) => Error): Promise<OpPlan> {
    // große Dateien: auf dem Seitenpaket der betroffenen Seiten planen (Strang V); genügt es nicht, wie bisher
    const scoped = await this.writeScoped(p, orgId, fileId, id, ops);
    if (scoped) return scoped;
    const before = await liveDocument(this.d.live, fileId);
    const { doc: withLib, imports } = await this.withImports(p, fileId, before, ops);
    const layoutText = await this.d.fonts.layouter(orgId, withLib.nodes, ops);
    const plan = (doc: MoqliDocument): OpPlan => {
      try { return planOps(doc, ops, { newId: this.ids(id), layoutText }); }
      catch (e) { if (e instanceof OpError) throw fail(e.message); throw e; }
    };
    // seitenweise Live-Stände (docs/19a 3.6): nur Kopf und die Seiten der betroffenen Knoten schreiben – auch mit
    // Bibliotheks-Übernahmen (neue interne Seite entsteht dabei als neues Seiten-Doc)
    return this.d.live.changeScoped(p, fileId, (doc) => {
      const im = imports.length ? importedDocument(doc, imports) : undefined;
      const pl = plan(im?.doc ?? doc);
      noteVariableFollow(doc, im?.doc ?? doc, pl, imports);
      const created = new Map([...(im?.created ?? []), ...pl.created.map((n) => [n.id, n] as const)]);
      const nodes = new Set<string>([...Object.keys(pl.updated), ...pl.deleted, ...(im?.touched ?? [])]);
      for (const n of [...pl.created, ...(im?.created.values() ?? [])]) {
        let par = n.parentId;
        for (let i = 0; par && created.has(par) && !doc.nodes[par] && i < 10_000; i++) par = created.get(par)!.parentId;
        if (par) nodes.add(par);
      }
      return { state: { pl, doc: im?.doc }, nodes };
    }, (ydoc, doc, { pl, doc: withImports }) => {
      if (imports.length) ydoc.transact(() => ChangeSets.writeImports(ydoc, doc, imports), "agent");
      return ChangeSets.applyPlan(ydoc, withImports ?? doc, pl);
    });
  }

  /**
   * Seitenpaket für einen Plan ohne das ganze Dokument (Strang V, für Vorschlag und Vorschau seit Strang AJ): Seiten
   * aller in den Befehlen (und `extra`) genannten Knoten, die per ID oder Name genannten Komponenten mit ganzen Sets
   * samt Hülle, dazu der Komponentenkatalog der ganzen Datei (flach) und die nötigen Bibliotheks-Übernahmen.
   * undefined: Befehlsarten, die über die ganze Datei suchen, kleine Dateien bzw. kein Paket – dann wie bisher.
   */
  private async scopedPackage(p: Principal, fileId: string, ops: Op[], extra: string[] = []) {
    if (!ops.every(scopedOp) || this.d.live.viaFull?.has(fileId)) return undefined;
    // Variablen löschen prüft deren Verwendung: dann auch alle gebundenen Knoten (nur die Knoten selbst) ins Paket
    const usage = ops.some((o) => o.op === "variables" && Object.values(o.variables ?? {}).some((d) => d.delete));
    // kleine Dateien (nicht seitenweise geöffnet): wie bisher, ohne Katalog und Paket
    if (this.d.live.isPaged(fileId) === false) return undefined;
    const strings = stringsIn(ops);
    for (const x of extra) strings.add(x);
    // Komponenten per ID oder Name (Instanzen, Tausch-Ziele, Eigenschaften) aus dem Katalog: ganze Sets ins Paket
    const catalog = await this.d.live.filteredDocument(fileId, CATALOG_KEEP.test, CATALOG_FILTER_KEY);
    const comps = componentsNamed(catalog, strings);
    let req: LivePackageRequest = { pagesOf: [...strings], nodes: comps, fullSets: true, keep: usage ? CATALOG_BOUND_KEEP : CATALOG_KEEP };
    let pkg = (await this.d.live.packageDocument(fileId, req))?.doc;
    if (!pkg) return undefined;
    let { doc: withLib, imports } = await this.withImports(p, fileId, pkg, ops);
    if (imports.length) {
      // Übernahmen ersetzen vorhandene Kopien bzw. legen neben ihnen an: Bibliotheksseiten ganz ins Paket
      const libPages = new Set<string>();
      for (const r of imports) for (const n of r.nodes) if (n.type !== "page" && n.parentId && pkg.nodes[n.parentId]?.type === "page") libPages.add(n.parentId);
      if ([...libPages].some((pg) => !pkg!.partial?.pages.includes(pg))) {
        req = { ...req, pages: [...libPages] };
        pkg = (await this.d.live.packageDocument(fileId, req))?.doc;
        if (!pkg) return undefined;
        ({ doc: withLib, imports } = await this.withImports(p, fileId, pkg, ops));
      }
    }
    return { req, pkg, withLib, imports, comps };
  }

  /**
   * Vorschlag bzw. Vorschau auf dem Seitenpaket (Strang AJ): planen wie `working` + `plan` über das ganze Dokument,
   * aber auf dem Paket von `scopedPackage`; danach dieselbe Prüfung wie beim Schreiben (`checkScopedPlan`). Genügt
   * das Paket nicht (oder meldet der Plan einen Fehler – den meldet dann der bisherige Weg), undefined.
   * `doc` ist das Paket samt Übernahmen (Teil-Dokument): nur die Seiten der Befehle bzw. von `extra`.
   */
  private async previewScoped(p: Principal, orgId: string, fileId: string, csId: string, ops: Op[], extra: string[] = []): Promise<{ doc: MoqliDocument; imports: LibraryImport[]; plan: OpPlan } | undefined> {
    const s = await this.scopedPackage(p, fileId, ops, extra);
    if (!s) return undefined;
    const roots = [...s.comps, ...(s.req.pages ?? [])];
    try {
      let plan: OpPlan;
      try { plan = await this.plan(orgId, csId, s.withLib, ops); }
      catch (e) { throw new NeedsWholeDocument(`Planen: ${(e as Error).message}`); }
      if (isPartial(s.pkg)) checkScopedPlan(s.pkg, roots, plan, s.imports.length ? importedDocument(s.pkg, s.imports) : undefined, ops);
      scopedPlanStats.scoped++;
      return { doc: s.withLib, imports: s.imports, plan };
    } catch (e) {
      if (!(e instanceof NeedsWholeDocument)) throw e;
      scopedPlanStats.whole++;
      scopedPlanStats.reasons.push(e.message);
      if (scopedPlanStats.reasons.length > 50) scopedPlanStats.reasons.shift();
      return undefined;
    }
  }

  /**
   * `write` auf dem Seitenpaket (docs/19 Phase 4, Strang V): Seiten aller in den Befehlen genannten Knoten, die per ID
   * oder Name genannten Komponenten mit ganzen Sets samt Hülle, dazu der Komponentenkatalog der ganzen Datei (flach) –
   * ohne das ganze Dokument. Nach dem Planen wird geprüft, ob das Paket genügt hat (alle benutzten Komponenten
   * vollständig, keine vorhandene Komponente geändert oder gelöscht, deren Instanzen woanders nachziehen müssten). Wenn
   * nicht: undefined (vor dem Schreiben) – dann plant `write` wie bisher auf dem ganzen Dokument; Fehler in den Befehlen
   * meldet ebenfalls dieser Weg. Nur für Befehlsarten, deren Plan nicht über die ganze Datei sucht.
   */
  private async writeScoped(p: Principal, orgId: string, fileId: string, id: string, ops: Op[]): Promise<OpPlan | undefined> {
    const s = await this.scopedPackage(p, fileId, ops);
    if (!s) return undefined;
    const { req, withLib, imports, comps } = s;
    const layoutText = await this.d.fonts.layouter(orgId, withLib.nodes, ops);
    const roots = [...comps, ...(req.pages ?? [])];
    try {
      return await this.d.live.changeScoped(p, fileId, (doc) => {
        const im = imports.length ? importedDocument(doc, imports) : undefined;
        let pl: OpPlan;
        try { pl = planOps(im?.doc ?? doc, ops, { newId: this.ids(id), layoutText }); }
        catch (e) { throw new NeedsWholeDocument(`Planen: ${(e as Error).message}`); }
        if (isPartial(doc)) checkScopedPlan(doc, roots, pl, im, ops);
        noteVariableFollow(doc, im?.doc ?? doc, pl, imports);
        const created = new Map([...(im?.created ?? []), ...pl.created.map((n) => [n.id, n] as const)]);
        const nodes = new Set<string>([...Object.keys(pl.updated), ...pl.deleted, ...(im?.touched ?? [])]);
        for (const n of [...pl.created, ...(im?.created.values() ?? [])]) {
          let par = n.parentId;
          for (let i = 0; par && created.has(par) && !doc.nodes[par] && i < 10_000; i++) par = created.get(par)!.parentId;
          if (par) nodes.add(par);
        }
        return { state: { pl, doc: im?.doc }, nodes };
      }, (ydoc, doc, { pl, doc: withImports }) => {
        if (imports.length) ydoc.transact(() => ChangeSets.writeImports(ydoc, doc, imports), "agent");
        return ChangeSets.applyPlan(ydoc, withImports ?? doc, pl);
      }, { read: req }).then((r) => { scopedPlanStats.scoped++; return r; });
    } catch (e) {
      if (!(e instanceof NeedsWholeDocument)) throw e;
      scopedPlanStats.whole++;
      scopedPlanStats.reasons.push(e.message);
      if (scopedPlanStats.reasons.length > 50) scopedPlanStats.reasons.shift();
      return undefined;
    }
  }

  /** Plan ins Live-Dokument schreiben (eine Transaktion; Variablen, Collections und Stile samt Löschungen) */
  private static applyPlan(ydoc: Y.Doc, doc: MoqliDocument, plan: OpPlan): OpPlan {
    ydoc.transact(() => {
      addPaths(ydoc, plan.paths, "agent");
      insertNodes(ydoc, plan.created.filter((n) => !doc.nodes[n.id]), "agent");
      updateNodes(ydoc, Object.fromEntries(Object.entries(plan.updated).filter(([nid]) => doc.nodes[nid])), "agent");
      if (plan.deleted.length) deleteNodes(ydoc, doc, plan.deleted, "agent");
      for (const [table, entries] of Object.entries(planTables(plan))) setTableEntries(ydoc, table as "variables" | "variableCollections" | "styles", entries, "agent");
    }, "agent");
    return plan;
  }

  async discard(p: Principal, fileId: string, id: string, reason?: string): Promise<ChangeSet> {
    const { orgId, role } = await this.d.access.requireFile(p, fileId, "develop");
    const r = await this.row(fileId, id);
    if (r.status !== "open") throw httpError(409, "Nicht mehr offen");
    // Eigene Vorschläge darf man zurückziehen, fremde nur mit Bearbeitungsrecht
    if (r.created_by !== p.user?.id && !roleAllows(role, "write")) throw httpError(403, "Nur eigene Vorschläge oder mit Bearbeitungsrecht");
    await this.d.sql.query("update change_sets set status = 'discarded', decided_by = $2, decided_at = now(), error = $3 where id = $1", [id, p.user?.id ?? null, reason ?? null]);
    await this.d.audit(p, { orgId, action: "changeset.discarded", targetType: "file", targetId: fileId, data: { id, title: r.title, reason: reason ?? null } });
    this.d.hub.emit(fileId, "changeset", { id, status: "discarded" });
    return toChangeSet(await this.row(fileId, id));
  }
}

/**
 * Befehlsarten, deren Plan nur die genannten Knoten, ihre Seiten und die benutzten Komponenten braucht. Seiten
 * ändern bzw. löschen und Komponenten-Eigenschaften ändern bzw. löschen suchen über die ganze Datei (Benutzung,
 * Instanzen). Seit Strang X auch `page` (neue Seite: braucht nur die Seitenknoten, die im Paket flach liegen),
 * `style` und `variables` (Tabellen liegen ganz im Paket) – nur ohne Löschen (sucht die Benutzung in der ganzen
 * Datei); ein schon vorhandener Stil (verknüpfte Ebenen auf allen Seiten folgen) fällt in `checkScopedPlan` zurück.
 */
const SCOPED_OPS = new Set<string>(["create", "instance", "clone", "update", "move", "sort", "delete", "component", "property", "variants", "page", "style", "variables"]);

/**
 * Darf der Befehl auf dem Paket geplant werden? Stil löschen sucht die Benutzung in der ganzen Datei; Variablen löschen
 * nimmt seit Strang Y alle an Variablen gebundenen Knoten ins Paket (`CATALOG_BOUND_KEEP`).
 */
function scopedOp(o: Op): boolean {
  if (!SCOPED_OPS.has(o.op)) return false;
  if (o.op === "style") return !o.delete;
  return true;
}

/** Katalog plus alle an Variablen gebundenen Knoten (Verwendung beim Löschen von Variablen, `variableUses`) */
const CATALOG_BOUND_KEEP = { key: "catalog-bound", test: (n: Node) => CATALOG_KEEP.test(n) || boundToVariables(n) };

/** Plan mit Angabe der nachgezogenen gebundenen Werte (Strang Y) */
export type AppliedPlan = OpPlan & {
  boundValues?: { nodes: number; pages: number };
  /** Nachziehen gebundener Werte gescheitert (die Befehle selbst sind angewendet) */
  boundValuesError?: string;
};

/** Variablenänderung eines Plans (für das Nachziehen gebundener Werte nach dem Schreiben) */
const variableFollow = new WeakMap<OpPlan, { variables: string[]; collections: string[] }>();

/**
 * Welche Variablen bzw. Collections Plan und Übernahmen tatsächlich ändern (`changedVariableEntries` gegen den Stand
 * vor dem Plan; `planOps` schreibt die Collection eines `variables`-Befehls immer mit) – gemerkt am Plan.
 */
function noteVariableFollow(before: MoqliDocument, base: MoqliDocument, pl: OpPlan, imports: LibraryImport[]) {
  const vIds = new Set([...Object.keys(pl.variables ?? {}), ...(pl.removedVariables ?? [])]);
  const cIds = new Set([...Object.keys(pl.variableCollections ?? {}), ...(pl.removedCollections ?? [])]);
  for (const r of imports) { for (const k of Object.keys(r.variables)) vIds.add(k); for (const k of Object.keys(r.collections)) cIds.add(k); }
  if (!vIds.size && !cIds.size) return;
  const variables = { ...base.variables, ...pl.variables };
  for (const v of pl.removedVariables ?? []) delete variables[v];
  const collections = { ...base.variableCollections, ...pl.variableCollections };
  for (const id of pl.removedCollections ?? []) delete collections[id];
  const c = changedVariableEntries(before, { variables, variableCollections: collections }, { variables: vIds, collections: cIds });
  if (c.variables.length || c.collections.length) variableFollow.set(pl, c);
}

/**
 * Hat das Seitenpaket dem Plan genügt? Sonst `NeedsWholeDocument` (vor dem Schreiben):
 *   - jede Komponente, auf die neue oder geänderte Knoten verweisen, liegt vollständig im Paket (ganze Seite bzw.
 *     angefragter Teilbaum samt Hülle, nicht nur flach aus dem Katalog);
 *   - keine vorhandene Komponente wurde geändert (ihre Instanzen auf anderen Seiten zieht `planOps` mit) oder gelöscht;
 *   - kein vorhandener Stil wurde geändert (Strang X).
 */
function checkScopedPlan(doc: MoqliDocument, roots: string[], pl: OpPlan, im: ReturnType<typeof importedDocument> | undefined, ops: Op[] = []) {
  // vorhandener Stil geändert: verknüpfte Ebenen auf allen Seiten folgen (`styleChanges` über das ganze Dokument)
  for (const o of ops) if (o.op === "style" && Object.values(doc.styles ?? {}).some((x) => x.type === o.type && x.name === o.name && !x.library)) throw new NeedsWholeDocument(`vorhandener Stil ${o.name} geändert`);
  const complete = completeNodes(doc, roots, { fullSets: true });
  const fresh = new Set<string>([...pl.created.map((n) => n.id), ...(im?.created.keys() ?? [])]);
  const base = im?.doc ?? doc;
  const changed = [...pl.created, ...(im?.created.values() ?? []), ...Object.entries(pl.updated).flatMap(([nid, patch]) => (base.nodes[nid] ? [{ ...base.nodes[nid]!, ...patch } as Node] : []))];
  const missing = incompleteRefs(base, complete, changed, fresh);
  if (missing.length) throw new NeedsWholeDocument(`Komponenten nicht vollständig im Paket (${missing.slice(0, 5).join(", ")})`);
  // wie planOps: geänderte Knoten in einer Komponente (nicht in einer Instanz darin) – vorhandene Komponente geändert
  const created = new Map(pl.created.map((n) => [n.id, n]));
  const node = (nid: string) => created.get(nid) ?? base.nodes[nid];
  for (const t of pl.touched) {
    for (let n = node(t), i = 0; n && i < 200; n = n.parentId ? node(n.parentId) : undefined, i++) {
      if (n.type === "instance" && n.id !== t) break;
      if (n.type === "component") { if (doc.nodes[n.id]?.type === "component") throw new NeedsWholeDocument(`vorhandene Komponente ${n.id} geändert`); break; }
    }
  }
  for (const d of pl.deleted) { const t = doc.nodes[d]?.type; if (t === "component" || t === "component-set") throw new NeedsWholeDocument(`Komponente ${d} gelöscht`); }
}

/**
 * Stand nach den Übernahmen wie `writeImports` + `refreshFromYDoc` ihn ergäben, aber ohne Y.Doc (seitenweise: Planen
 * gegen das ganze Dokument, Schreiben nur in die betroffenen Seiten). Gelöschte Knoten samt Teilbaum (wie deleteNodes);
 * `touched` = vorhandene Knoten, die überschrieben bzw. gelöscht werden; `created` = neue Knoten.
 */
function importedDocument(base: MoqliDocument, list: LibraryImport[]): { doc: MoqliDocument; touched: Set<string>; created: Map<string, Node> } {
  const nodes = { ...base.nodes };
  const paths = { ...base.paths };
  let doc: MoqliDocument = base;
  const kids = new Map<string, string[]>();
  for (const n of Object.values(base.nodes)) if (n.parentId) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n.id]);
  const touched = new Set<string>();
  const created = new Map<string, Node>();
  for (const r of list) {
    for (const [k, v] of Object.entries(r.paths)) if (paths[k] === undefined) paths[k] = v;
    doc = { ...doc, assets: { ...doc.assets, ...r.assets }, variableCollections: { ...doc.variableCollections, ...r.collections }, variables: { ...doc.variables, ...r.variables }, styles: { ...doc.styles, ...r.styles } };
    for (const n of r.nodes) { if (base.nodes[n.id]) touched.add(n.id); else created.set(n.id, n); nodes[n.id] = n; }
    const all = new Set<string>();
    const stillUnder = (c: string, id: string) => { const y = nodes[c]; return !y || y.parentId === undefined || y.parentId === id; };
    const walk = (id: string) => { if (all.has(id)) return; all.add(id); for (const c of kids.get(id) ?? []) if (stillUnder(c, id)) walk(c); };
    for (const id of r.remove) walk(id);
    for (const id of all) { delete nodes[id]; if (base.nodes[id]) touched.add(id); created.delete(id); }
  }
  return { doc: { ...doc, nodes, paths }, touched, created };
}

/** Namen bzw. IDs der Farbvariablen, die ein Befehl binden will (auch in Overrides von Instanzen) */
function variableRefs(o: Op): string[] {
  const props = "props" in o ? (o.props as OpProps | undefined) : undefined;
  if (!props) return [];
  const out: string[] = [];
  const add = (p: OpProps | undefined) => { if (p?.fillVariable) out.push(p.fillVariable); if (p?.strokeVariable) out.push(p.strokeVariable); };
  add(props);
  for (const l of Object.values(props.layers ?? {})) add(l);
  return out;
}

type StyleRef = { key: string; type: "text" | "paint" };
/** Stile, die ein Befehl setzen will (textStyle/fillStyle, auch in Overrides von Instanzen) */
function styleRefsOf(o: Op): StyleRef[] {
  const props = "props" in o ? (o.props as OpProps | undefined) : undefined;
  if (!props) return [];
  const out: StyleRef[] = [];
  const add = (p: OpProps | undefined) => { if (p?.textStyle) out.push({ key: p.textStyle, type: "text" }); if (p?.fillStyle) out.push({ key: p.fillStyle, type: "paint" }); };
  add(props);
  for (const l of Object.values(props.layers ?? {})) add(l);
  return out;
}

/** Variable einer Bibliothek wie findVariable: ID, „Collection/Name“ oder eindeutiger Name */
export function findLibraryVariable(snap: LibrarySnapshot, key: string): string | undefined {
  const byId = snap.variables.find((v) => v.id === key);
  if (byId) return byId.id;
  const col = new Map(snap.collections.map((c) => [c.id, c.name]));
  const full = snap.variables.filter((v) => `${col.get(v.collectionId) ?? ""}/${v.name}` === key);
  if (full.length === 1) return full[0]!.id;
  const byName = snap.variables.filter((v) => v.name === key);
  return byName.length === 1 ? byName[0]!.id : undefined;
}

export interface CreatedNode { id: string; name: string; type: string; parentId: string | null }

/** neu angelegte Ebenen (IDs auch der Kinder von Kopien), höchstens 500 */
export function createdNodes(plan: OpPlan): CreatedNode[] {
  return plan.created.slice(0, 500).map((n) => ({ id: n.id, name: n.name, type: n.type, parentId: n.parentId }));
}

/** Übernahmen aus mehreren Bibliotheken zu einer zusammenfassen (für die Vorschau im Editor) */
function mergeImports(list: LibraryImport[]): LibraryImport | undefined {
  if (!list.length) return undefined;
  const out: LibraryImport = { nodes: [], remove: [], styles: {}, variables: {}, collections: {}, paths: {}, assets: {}, components: {} };
  for (const r of list) {
    out.nodes.push(...r.nodes); out.remove.push(...r.remove);
    Object.assign(out.styles, r.styles); Object.assign(out.variables, r.variables); Object.assign(out.collections, r.collections);
    Object.assign(out.paths, r.paths); Object.assign(out.assets, r.assets); Object.assign(out.components, r.components);
  }
  return out;
}
