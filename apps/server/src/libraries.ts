/**
 * Bibliotheken: Eine Datei veröffentlicht ihren Live-Stand als Schnappschuss (Komponenten, Stile, Variablen);
 * andere Dateien aktivieren sie und übernehmen daraus Kopien. Schnappschüsse liegen gzip-komprimiert im
 * Blob-Speicher (`libraries/<Datei>/<Version>.json.gz`), Metadaten in `libraries` und `file_libraries`.
 * Sichtbar ist eine Bibliothek für alle, die die Datei lesen dürfen.
 */
import { gunzipSync, gzipSync } from "node:zlib";
import * as Y from "yjs";
import { addPaths, bindLocalVariables, matchLocalVariables, type LocalVariableMatch, buildLibrary, childIndexOfYDoc, nodesMap, type Node, deleteNodes, followChangedComponents, deprecatedUsage, diffLibraries, importFromLibrary, withLibraryImport, insertNodes, instanceIndexOfYDoc, lazyDocumentOfYDoc, libraryInstanceCounts, libraryInstancesOfYDoc, refreshFromYDoc, replaceDeprecated, setNodeFields, updateNodes, type Deprecation, type DeprecatedUse, libraryUsage, libraryVersionsOfYDoc, refreshFromLibrary, setTableEntries, type LibraryChange, type LibraryConflict, type LibraryDiff, type LibraryImport, type LibrarySnapshot, type MoqliDocument, type UpstreamLibrary } from "@moqli/model";
import { randomUUID } from "node:crypto";
import { httpError, roleAllows, type Access, type Principal } from "./access.ts";
import type { BlobStore } from "./blobs.ts";
import type { Sql } from "./db.ts";
import type { Notifications } from "./notifications.ts";
import type { EventHub } from "./events.ts";
import type { LiveDocs } from "./livedoc.ts";
import type { FileStore } from "./storage.ts";
import { aggregateLibraryStats, publicationsByWeek, weekOf, type FileStats, type Totals, type WeekPoint } from "./libanalytics.ts";
import { LibraryStatsCache, USAGE_MARKER } from "./libstatscache.ts";
import { liveDocument } from "./livedocument.ts";
import { readFileState } from "./filestate.ts";
import { currentPages } from "./allpages.ts";
import type { ScopedReadDeps } from "./scopedread.ts";
import type { DocumentService } from "./documents.ts";
import { importScope } from "./scopedchange.ts";
import { planPagedImport, writePagedImport } from "./pagedimport.ts";

/** Zeitbudget einer Analyse für sofortiges Nachrechnen; der Rest läuft im Hintergrund (Welle 17.2) */
const ANALYSIS_BUDGET_MS = 1500;

/** Stand der Nutzungswerte einer Analyse (Welle 17.2) */
export interface AnalysisFreshness { computedAt: string | null; pending: number; cached: number; computed: number }

export interface LibraryInfo {
  fileId: string; name: string; projectId: string; version: number; description: string | null;
  counts: { components: number; styles: number; variables: number };
  publishedAt: string; publishedBy: { id: string; name: string } | null;
  /** vorgelagerte Bibliotheken (Kette) */
  upstream: UpstreamLibrary[];
}

export interface LibraryVersion {
  version: number; description: string | null; summary: string; changes: LibraryChange[]; breaking: boolean;
  counts: LibraryInfo["counts"] | Record<string, never>; publishedAt: string; publishedBy: { id: string; name: string } | null;
}

interface Row { file_id: string; name: string; project_id: string; version: number; description: string | null; counts: LibraryInfo["counts"]; published_at: Date; published_by: string | null; publisher: string | null; upstream: UpstreamLibrary[] | null }

const toInfo = (r: Row): LibraryInfo => ({
  fileId: r.file_id, name: r.name, projectId: r.project_id, version: r.version, description: r.description, counts: r.counts,
  publishedAt: new Date(r.published_at).toISOString(), publishedBy: r.published_by ? { id: r.published_by, name: r.publisher ?? "" } : null,
  upstream: r.upstream ?? [],
});

const SELECT = `select l.file_id, f.name, f.project_id, l.version, l.description, l.counts, l.published_at, l.published_by, u.name as publisher, l.upstream
  from libraries l join files f on f.id = l.file_id and f.deleted_at is null left join users u on u.id = l.published_by`;

export type PublishMode = "editors" | "admins" | "review";
export const PUBLISH_MODES: PublishMode[] = ["editors", "admins", "review"];
export interface LibraryGrant { subjectType: "org" | "team" | "project"; subjectId: string; name: string }
export interface PublishRequest {
  id: string; fileId: string; description: string | null; summary: string; changes: LibraryChange[]; breaking: boolean;
  requestedBy: { id: string; name: string } | null; requestedAt: string;
  status: "open" | "approved" | "rejected" | "withdrawn"; decidedBy: { id: string; name: string } | null; decidedAt: string | null; note: string | null; version: number | null;
}

/**
 * Tabellen nach einer Übernahme nachführen (Pfade, Bilder, Collections, Variablen, Stile – wie geschrieben). Bisher aus
 * dem Y.Doc nachgelesen; seitenweise enthält das Arbeits-Doc aber nur die Pfade der geladenen Seiten.
 */
function withImportTables(doc: MoqliDocument, r: LibraryImport): MoqliDocument {
  const out: MoqliDocument = {
    ...doc,
    paths: { ...doc.paths, ...r.paths }, assets: { ...doc.assets, ...r.assets },
    variableCollections: { ...doc.variableCollections, ...r.collections }, variables: { ...doc.variables, ...r.variables },
  };
  if (doc.styles || Object.keys(r.styles).length) out.styles = { ...doc.styles, ...r.styles };
  return out;
}

/**
 * Übernommene Knoten schreiben. Komponenten (Wurzeln der Kopien und Varianten) und neue Knoten werden wie bisher
 * ganz ersetzt – so bleibt das Nachziehen über Seiten unverändert (ersetzte Komponenten gelten dort als „neu“). Alle
 * übrigen vorhandenen Knoten bekommen nur ihre geänderten Felder: Bei einem Update mit Zehntausenden Kopien war das
 * Ersetzen ganzer Knoten-Maps der größte Posten (Yjs räumt jede gelöschte Map einzeln ab, docs/19 Phase 4, Strang O1).
 * Ergebnis im Dokument gleich.
 */
export function writeImportedNode(ydoc: Y.Doc, doc: MoqliDocument, n: Node) {
  const old = doc.nodes[n.id];
  const m = old && n.type !== "component" && n.type !== "component-set" && old.type === n.type ? nodesMap(ydoc).get(n.id) : undefined;
  if (!m) { insertNodes(ydoc, [n], "agent"); return; }
  const o = old as unknown as Record<string, unknown>, v = n as unknown as Record<string, unknown>;
  for (const k of Object.keys(o)) if (o[k] !== undefined && v[k] === undefined && m.has(k)) m.delete(k);
  for (const k of Object.keys(v)) {
    const x = v[k];
    if (x === undefined || x === o[k]) continue;
    if (o[k] !== undefined && m.has(k) && JSON.stringify(x) === JSON.stringify(o[k])) continue;
    m.set(k, x);
  }
}
function writeImportedNodes(ydoc: Y.Doc, doc: MoqliDocument, list: Node[]) {
  ydoc.transact(() => { for (const n of list) writeImportedNode(ydoc, doc, n); }, "agent");
}

/**
 * Übernahme ins Live-Dokument schreiben (wie im Editor). Liefert die geschriebenen Knoten (neu, nachgezogen,
 * gelöscht), damit Aufrufer `doc` mit refreshFromYDoc nachführen können, statt das Y.Doc erneut umzuwandeln.
 */
/**
 * `follow: false`: Instanzen ersetzter Komponenten nicht neu legen – für reines Umhängen von Verweisen bei gleichen Werten
 * (bind_library_variables), wo ein neues Layout nur von den gespeicherten Figma-Maßen abwiche.
 */
export function writeLibraryImport(ydoc: Y.Doc, doc: MoqliDocument, r: LibraryImport, opts: { follow?: boolean } = {}): Set<string> {
  addPaths(ydoc, r.paths, "agent");
  if (Object.keys(r.assets).length) setTableEntries(ydoc, "assets", r.assets, "agent");
  if (Object.keys(r.collections).length) setTableEntries(ydoc, "variableCollections", r.collections, "agent");
  if (Object.keys(r.variables).length) setTableEntries(ydoc, "variables", r.variables, "agent");
  if (Object.keys(r.styles).length) setTableEntries(ydoc, "styles", r.styles, "agent");
  const touched = new Set(r.nodes.map((n) => n.id));
  if (r.nodes.length) writeImportedNodes(ydoc, doc, r.nodes);
  if (r.remove.length) for (const id of deleteNodes(ydoc, doc, r.remove, "agent")) touched.add(id);
  // vorhandene Instanzen folgen den ersetzten Komponenten (im Editor erledigt das der Reflow nach der Änderung);
  // der neue Stand wird nur gezielt gelesen (Instanzen über den Index, Knoten erst beim Zugriff)
  const replaced = r.nodes.filter((n) => n.type === "component" && doc.nodes[n.id]).map((n) => n.id);
  if (!replaced.length || opts.follow === false) return touched;
  const after = lazyDocumentOfYDoc(ydoc);
  const follow = followChangedComponents(doc, after, replaced, { instances: instanceIndexOfYDoc(ydoc), children: childIndexOfYDoc(ydoc, after) });
  if (Object.keys(follow).length) {
    updateNodes(ydoc, follow, "agent");
    for (const id of Object.keys(follow)) touched.add(id);
  }
  return touched;
}

export class Libraries {
  private cache = new Map<string, Promise<LibrarySnapshot>>();
  /** Zwischenspeicher der Nutzungswerte je Datei (Welle 17.2) */
  readonly stats: LibraryStatsCache;
  constructor(private readonly d: { sql: Sql; blobs: BlobStore; files: FileStore; live: LiveDocs; docs: DocumentService; access: Access; hub: EventHub; notifications?: Notifications | undefined }) {
    this.stats = new LibraryStatsCache({ sql: d.sql, live: d.live, files: d.files });
  }

  private key(fileId: string, version: number) { return `libraries/${fileId}/${version}.json.gz`; }

  async info(fileId: string): Promise<LibraryInfo | undefined> {
    const r = await this.d.sql.one<Row>(`${SELECT} where l.file_id = $1`, [fileId]);
    return r ? toInfo(r) : undefined;
  }

  /** Wer in einem Projekt Bibliotheken veröffentlicht (editors = alle mit Bearbeitungsrecht) */
  async publishMode(fileId: string): Promise<PublishMode> {
    const r = await this.d.sql.one<{ library_publish: PublishMode }>("select p.library_publish from files f join projects p on p.id = f.project_id where f.id = $1", [fileId]);
    return r?.library_publish ?? "editors";
  }

  /** Was die Person an der Bibliothek darf (für die Oberfläche) */
  async rights(p: Principal, fileId: string) {
    const r = await this.d.access.requireFile(p, fileId, "read");
    const mode = await this.publishMode(fileId);
    const write = roleAllows(r.role, "write") && !(p.scopes && !p.scopes.includes("write"));
    const manage = write && roleAllows(r.role, "manage");
    return { mode, canPublish: mode === "editors" ? write : manage, canRequest: mode === "review" && write && !manage, canApprove: manage, canManageAccess: manage };
  }

  /** Live-Stand der Datei als neue Bibliotheksversion veröffentlichen (je nach Projektregel nur Projekt-Admins) */
  async publish(p: Principal, fileId: string, description?: string): Promise<LibraryInfo> {
    const r = await this.d.access.requireFile(p, fileId, "write");
    const mode = await this.publishMode(fileId);
    if (mode !== "editors" && !roleAllows(r.role, "manage")) {
      throw Object.assign(httpError(403, mode === "admins"
        ? "In diesem Projekt veröffentlichen nur Projekt-Admins Bibliotheken."
        : "In diesem Projekt brauchen neue Bibliotheksversionen eine Freigabe durch Projekt-Admins – bitte zur Freigabe einreichen."), { code: mode === "review" ? "publish-review" : "publish-admins" });
    }
    const prev = await this.info(fileId);
    const snap = await this.build(fileId, (prev?.version ?? 0) + 1, description);
    return this.store(fileId, snap, description, p.user?.id ?? null);
  }

  /** Schnappschuss des Live-Stands (prüft, dass es etwas zu veröffentlichen gibt) */
  private async build(fileId: string, version: number, description?: string): Promise<LibrarySnapshot> {
    const meta = await this.d.files.get(fileId);
    if (!meta) throw httpError(404, "Datei nicht gefunden");
    // Branch: als eigene Bibliothek mit der ID des Branches veröffentlicht, bekämen die Nutzer der Hauptdatei nichts davon
    if (await this.d.sql.one("select 1 from branches where file_id = $1", [fileId])) throw httpError(400, "Aus einem Branch wird nicht veröffentlicht – erst in die Hauptdatei zusammenführen, dann dort veröffentlichen");
    const snap = buildLibrary(await liveDocument(this.d.live, fileId), fileId, meta.name, version, new Date().toISOString(), description);
    if (!snap.components.some((c) => !c.hidden) && !snap.styles.length && !snap.variables.length) throw httpError(400, "Nichts zu veröffentlichen: Die Datei hat keine Komponenten, Stile oder Variablen.");
    return snap;
  }

  /** Schnappschuss als nächste Version speichern, Verlauf schreiben, Nutzer benachrichtigen */
  private async store(fileId: string, snap: LibrarySnapshot, description: string | undefined, publishedBy: string | null): Promise<LibraryInfo> {
    const prev = await this.info(fileId);
    const version = (prev?.version ?? 0) + 1;
    snap = { ...snap, version, publishedAt: new Date().toISOString(), ...(description ? { description } : {}) };
    // vorgelagerte Bibliotheken ohne eigene Seite in der Datei (z. B. abgeleitete Kopien) bekommen ihren Dateinamen
    if (snap.upstream?.some((u) => !u.name)) {
      const rows = await this.d.sql.query<{ id: string; name: string }>("select id, name from files where id = any($1::uuid[])", [snap.upstream.filter((u) => !u.name).map((u) => u.id)]);
      const byId = new Map(rows.map((r) => [r.id, r.name]));
      snap = { ...snap, upstream: snap.upstream.map((u) => (u.name ? u : { ...u, name: byId.get(u.id) ?? "" })) };
    }
    const visible = snap.components.filter((c) => !c.hidden).length;
    const diff = diffLibraries(prev ? await this.load(fileId, prev.version).catch(() => undefined) : undefined, snap);
    await this.d.blobs.put(this.key(fileId, version), gzipSync(Buffer.from(JSON.stringify(snap))));
    const counts = { components: visible, styles: snap.styles.length, variables: snap.variables.filter((v) => !v.hiddenFromPublishing).length };
    await this.d.sql.tx(async (sql) => {
      await sql.query(
        `insert into libraries (file_id, version, description, counts, published_by, published_at, upstream) values ($1, $2, $3, $4, $5, now(), $6)
         on conflict (file_id) do update set version = excluded.version, description = excluded.description, counts = excluded.counts, published_by = excluded.published_by, published_at = now(), upstream = excluded.upstream`,
        [fileId, version, description ?? null, JSON.stringify(counts), publishedBy, JSON.stringify(snap.upstream ?? [])]);
      await sql.query(
        `insert into library_versions (file_id, version, description, summary, changes, breaking, counts, published_by) values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (file_id, version) do update set description = excluded.description, summary = excluded.summary, changes = excluded.changes, breaking = excluded.breaking, counts = excluded.counts`,
        [fileId, version, description ?? null, diff.summary, JSON.stringify(diff.changes), diff.breaking, JSON.stringify(counts), publishedBy]);
    });
    this.cache.set(`${fileId}@${version}`, Promise.resolve(snap));
    // Dateien, die die Bibliothek verwenden, erfahren von der neuen Version
    const users = await this.d.sql.query<{ file_id: string }>("select file_id from file_libraries where library_id = $1", [fileId]);
    for (const r of users) {
      this.d.hub.emit(r.file_id, "library", { libraryId: fileId, version });
    }
    // Analyse: Werte der nutzenden Dateien gelten nicht mehr (Marke enthält die Version) – im Hintergrund nachrechnen
    for (const r of users) this.stats.enqueue(fileId, r.file_id);
    // Glocke (Welle 11.5): wer eine verwendende Datei angelegt oder als Favorit hat und sie bearbeiten darf
    if (this.d.notifications && users.length) await this.notifyUpdate(fileId, snap.name, version, diff.summary, publishedBy, users.map((r) => r.file_id)).catch(() => {});
    return (await this.info(fileId))!;
  }

  /** Benachrichtigung „neue Bibliotheksversion“: je Person ein Eintrag, Link auf die erste ihrer betroffenen Dateien */
  private async notifyUpdate(libraryId: string, name: string, version: number, summary: string, publishedBy: string | null, fileIds: string[]) {
    const rows = await this.d.sql.query<{ file_id: string; file_name: string; user_id: string; email: string; user_name: string; is_admin: boolean }>(
      `select f.id as file_id, f.name as file_name, u.id as user_id, u.email, u.name as user_name, u.is_admin from files f
       join users u on u.id = f.created_by or u.id in (select user_id from file_favorites ff where ff.file_id = f.id)
       where f.id = any($1::uuid[]) and f.id <> $2 and f.deleted_at is null and not u.disabled`, [fileIds, libraryId]);
    const byUser = new Map<string, { files: { id: string; name: string }[] }>();
    for (const r of rows) {
      const role = (await this.d.access.fileRole({ user: { id: r.user_id, email: r.email, name: r.user_name, isAdmin: r.is_admin, disabled: false }, via: "session" }, r.file_id))?.role;
      if (!roleAllows(role, "write")) continue;
      const e = byUser.get(r.user_id) ?? { files: [] };
      if (!e.files.some((f) => f.id === r.file_id)) e.files.push({ id: r.file_id, name: r.file_name });
      byUser.set(r.user_id, e);
    }
    for (const [userId, e] of byUser) {
      const first = e.files[0]!;
      await this.d.notifications!.add([userId], publishedBy ?? undefined, {
        kind: "library", title: `Update für „${name}“ (Version ${version})`,
        body: `${summary ? `${summary} – ` : ""}betrifft ${e.files.length === 1 ? `„${first.name}“` : `„${first.name}“ und ${e.files.length - 1} weitere`}`,
        link: `/file/${first.id}`, fileId: first.id, actorId: publishedBy ?? undefined,
      });
    }
  }

  // ---- Freigabe vor dem Veröffentlichen (Projektregel „review“) ----

  private requestKey(fileId: string, id: string) { return `libraries/${fileId}/requests/${id}.json.gz`; }

  /** Live-Stand zur Freigabe einreichen; ein offener Antrag je Datei (ein neuer ersetzt den alten) */
  async requestPublish(p: Principal, fileId: string, description?: string): Promise<PublishRequest> {
    await this.d.access.requireFile(p, fileId, "write");
    if ((await this.publishMode(fileId)) !== "review") throw httpError(400, "Dieses Projekt veröffentlicht Bibliotheken ohne Freigabe.");
    const prev = await this.info(fileId);
    const snap = await this.build(fileId, (prev?.version ?? 0) + 1, description);
    const diff = diffLibraries(prev ? await this.load(fileId, prev.version).catch(() => undefined) : undefined, snap);
    const id = randomUUID();
    await this.d.blobs.put(this.requestKey(fileId, id), gzipSync(Buffer.from(JSON.stringify(snap))));
    await this.d.sql.tx(async (sql) => {
      await sql.query("update library_publish_requests set status = 'withdrawn', decided_at = now(), decided_by = $2, note = 'durch neuen Antrag ersetzt' where file_id = $1 and status = 'open'", [fileId, p.user?.id ?? null]);
      await sql.query("insert into library_publish_requests (id, file_id, description, summary, changes, breaking, requested_by) values ($1, $2, $3, $4, $5, $6, $7)",
        [id, fileId, description ?? null, diff.summary, JSON.stringify(diff.changes), diff.breaking, p.user?.id ?? null]);
    });
    this.d.hub.emit(fileId, "library-request", { id });
    return (await this.request(id))!;
  }

  private async request(id: string): Promise<PublishRequest | undefined> {
    return (await this.requestRows("r.id = $1", [id]))[0];
  }

  private async requestRows(where: string, args: unknown[]): Promise<PublishRequest[]> {
    const rows = await this.d.sql.query<{ id: string; file_id: string; description: string | null; summary: string; changes: LibraryChange[]; breaking: boolean; requested_by: string | null; requester: string | null; requested_at: Date; status: PublishRequest["status"]; decided_by: string | null; decider: string | null; decided_at: Date | null; note: string | null; version: number | null }>(
      `select r.*, u.name as requester, d.name as decider from library_publish_requests r left join users u on u.id = r.requested_by left join users d on d.id = r.decided_by
       where ${where} order by r.requested_at desc limit 20`, args);
    return rows.map((r) => ({ id: r.id, fileId: r.file_id, description: r.description, summary: r.summary, changes: r.changes, breaking: r.breaking,
      requestedBy: r.requested_by ? { id: r.requested_by, name: r.requester ?? "" } : null, requestedAt: new Date(r.requested_at).toISOString(),
      status: r.status, decidedBy: r.decided_by ? { id: r.decided_by, name: r.decider ?? "" } : null, decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null, note: r.note, version: r.version }));
  }

  /** Anträge einer Datei (neueste zuerst) */
  async requests(p: Principal, fileId: string): Promise<PublishRequest[]> {
    await this.d.access.requireFile(p, fileId, "read");
    return this.requestRows("r.file_id = $1", [fileId]);
  }

  /** Offene Anträge in Projekten, die die Person verwaltet (für die Übersicht) */
  async openRequests(p: Principal, orgId: string): Promise<(PublishRequest & { fileName: string; project: string })[]> {
    if (!p.user) return [];
    const rows = await this.d.sql.query<{ id: string; file_id: string; name: string; project: string; project_id: string }>(
      `select r.id, r.file_id, f.name, pr.name as project, pr.id as project_id from library_publish_requests r join files f on f.id = r.file_id and f.deleted_at is null
       join projects pr on pr.id = f.project_id and pr.deleted_at is null where pr.org_id = $1 and r.status = 'open'`, [orgId]);
    const roles = await this.d.access.projectRoles(p.user, [...new Set(rows.map((r) => r.project_id))]);
    const out: (PublishRequest & { fileName: string; project: string })[] = [];
    for (const r of rows) {
      if (!roleAllows(roles.get(r.project_id), "manage")) continue;
      const req = await this.request(r.id);
      if (req) out.push({ ...req, fileName: r.name, project: r.project });
    }
    return out;
  }

  /** Antrag annehmen (veröffentlicht genau den eingereichten Stand) oder ablehnen; nur Projekt-Admins, nicht der Antragsteller */
  async decide(p: Principal, requestId: string, approve: boolean, note?: string): Promise<{ request: PublishRequest; published?: LibraryInfo }> {
    const req = await this.request(requestId);
    if (!req) throw httpError(404, "Antrag nicht gefunden");
    await this.d.access.requireFile(p, req.fileId, "manage");
    if (req.status !== "open") throw httpError(409, "Über diesen Antrag ist schon entschieden.");
    if (approve && req.requestedBy?.id === p.user?.id) throw httpError(403, "Eigene Anträge gibt eine andere Person frei.");
    let published: LibraryInfo | undefined;
    if (approve) {
      const raw = await this.d.blobs.get(this.requestKey(req.fileId, requestId));
      if (!raw) throw httpError(410, "Der eingereichte Stand ist nicht mehr vorhanden.");
      const snap = JSON.parse(gunzipSync(raw).toString("utf8")) as LibrarySnapshot;
      published = await this.store(req.fileId, snap, req.description ?? undefined, req.requestedBy?.id ?? null);
    }
    await this.d.sql.query("update library_publish_requests set status = $2, decided_by = $3, decided_at = now(), note = $4, version = $5 where id = $1",
      [requestId, approve ? "approved" : "rejected", p.user?.id ?? null, note ?? null, published?.version ?? null]);
    return { request: (await this.request(requestId))!, ...(published ? { published } : {}) };
  }

  /** Eigenen offenen Antrag zurückziehen */
  async withdraw(p: Principal, requestId: string) {
    const req = await this.request(requestId);
    if (!req) throw httpError(404, "Antrag nicht gefunden");
    await this.d.access.requireFile(p, req.fileId, "read");
    if (req.requestedBy?.id !== p.user?.id) throw httpError(403, "Nur wer den Antrag gestellt hat, zieht ihn zurück.");
    if (req.status !== "open") throw httpError(409, "Über diesen Antrag ist schon entschieden.");
    await this.d.sql.query("update library_publish_requests set status = 'withdrawn', decided_at = now(), decided_by = $2 where id = $1", [requestId, p.user?.id ?? null]);
  }

  // ---- „Bibliothek verwenden“ ohne Leserecht ----

  /**
   * Darf die Person die veröffentlichte Bibliothek verwenden? „read“ mit Leserecht an der Datei, „use“ über eine
   * Freigabe an die Organisation (Mitglieder, keine Gäste), ein Team oder die Mitglieder eines Projekts.
   */
  async canUse(p: Principal, libraryId: string): Promise<"read" | "use" | undefined> {
    const r = await this.d.access.fileRole(p, libraryId);
    if (!r) return undefined;
    if (roleAllows(r.role, "read")) return "read";
    if (!p.user || p.user.disabled) return undefined;
    const grants = await this.d.sql.query<{ subject_type: LibraryGrant["subjectType"]; subject_id: string }>("select subject_type, subject_id from library_grants where library_id = $1", [libraryId]);
    if (!grants.length) return undefined;
    const orgRole = await this.d.access.orgRole(p.user, r.orgId);
    if (!orgRole) return undefined;
    if (grants.some((g) => g.subject_type === "org") && orgRole !== "guest") return "use";
    const teams = grants.filter((g) => g.subject_type === "team").map((g) => g.subject_id);
    if (teams.length && (await this.d.sql.one("select 1 from team_members where user_id = $1 and team_id = any($2::uuid[])", [p.user.id, teams]))) return "use";
    const projects = grants.filter((g) => g.subject_type === "project").map((g) => g.subject_id);
    if (projects.length && (await this.d.access.projectRoles(p.user, projects)).size) return "use";
    return undefined;
  }

  private async requireUse(p: Principal, libraryId: string) {
    if (!(await this.canUse(p, libraryId))) throw httpError(p.user ? 404 : 401, p.user ? "Bibliothek nicht gefunden" : "Anmeldung erforderlich");
  }

  /** Freigaben „verwenden“ einer Bibliothek */
  async grants(p: Principal, libraryId: string): Promise<LibraryGrant[]> {
    await this.d.access.requireFile(p, libraryId, "read");
    const rows = await this.d.sql.query<{ subject_type: LibraryGrant["subjectType"]; subject_id: string; name: string | null }>(
      `select g.subject_type, g.subject_id, coalesce(o.name, t.name, pr.name) as name from library_grants g
       left join orgs o on g.subject_type = 'org' and o.id = g.subject_id left join teams t on g.subject_type = 'team' and t.id = g.subject_id
       left join projects pr on g.subject_type = 'project' and pr.id = g.subject_id and pr.deleted_at is null
       where g.library_id = $1 order by g.subject_type, name`, [libraryId]);
    return rows.filter((r) => r.name !== null).map((r) => ({ subjectType: r.subject_type, subjectId: r.subject_id, name: r.name! }));
  }

  /** Freigaben ersetzen (Projekt-Admins der Bibliothek); nur Organisation, Teams und Projekte derselben Organisation */
  async setGrants(p: Principal, libraryId: string, grants: { subjectType: LibraryGrant["subjectType"]; subjectId: string }[]) {
    const f = await this.d.access.requireFile(p, libraryId, "manage");
    for (const g of grants) {
      const ok = g.subjectType === "org" ? g.subjectId === f.orgId
        : g.subjectType === "team" ? !!(await this.d.sql.one("select 1 from teams where id = $1 and org_id = $2", [g.subjectId, f.orgId]))
        : !!(await this.d.sql.one("select 1 from projects where id = $1 and org_id = $2 and deleted_at is null", [g.subjectId, f.orgId]));
      if (!ok) throw httpError(400, "Freigaben nur innerhalb der Organisation der Bibliothek");
    }
    await this.d.sql.tx(async (sql) => {
      await sql.query("delete from library_grants where library_id = $1", [libraryId]);
      for (const g of grants) await sql.query("insert into library_grants (library_id, subject_type, subject_id, created_by) values ($1, $2, $3, $4) on conflict do nothing", [libraryId, g.subjectType, g.subjectId, p.user?.id ?? null]);
    });
    return this.grants(p, libraryId);
  }

  async unpublish(p: Principal, fileId: string) {
    await this.d.access.requireFile(p, fileId, "write");
    await this.d.sql.query("delete from libraries where file_id = $1", [fileId]);
  }

  /** Bibliotheken, die die Person lesen darf; mit `forFile`: ob dort aktiviert */
  async list(p: Principal, forFile?: string): Promise<(LibraryInfo & { enabled: boolean; pinned: number | null; access: "read" | "use"; cycle?: true })[]> {
    const rows = await this.d.sql.query<Row>(`${SELECT} order by f.name`);
    const links = new Map(forFile ? (await this.d.sql.query<{ library_id: string; pinned: number | null }>("select library_id, pinned from file_libraries where file_id = $1", [forFile])).map((r) => [r.library_id, r.pinned]) : []);
    // Bibliotheken, die diese Datei schon (über ihre Kette) verwenden: Einbinden ergäbe einen Kreis
    const users = new Set(forFile ? (await this.d.sql.query<{ id: string }>(
      `with recursive users(id) as (select file_id from file_libraries where library_id = $1
         union select fl.file_id from file_libraries fl join users u on fl.library_id = u.id) select id from users`, [forFile])).map((r) => r.id) : []);
    const out: (LibraryInfo & { enabled: boolean; pinned: number | null; access: "read" | "use"; cycle?: true })[] = [];
    for (const r of rows) {
      const access = await this.canUse(p, r.file_id);
      if (!access) continue;
      out.push({ ...toInfo(r), enabled: links.has(r.file_id), pinned: links.get(r.file_id) ?? null, access, ...(users.has(r.file_id) ? { cycle: true as const } : {}) });
    }
    return out;
  }

  /** Versionsverlauf mit Hinweisen (neueste zuerst) */
  async versions(p: Principal, libraryId: string): Promise<LibraryVersion[]> {
    await this.requireUse(p, libraryId);
    const rows = await this.d.sql.query<{ version: number; description: string | null; summary: string; changes: LibraryChange[]; breaking: boolean; counts: LibraryVersion["counts"]; published_at: Date; published_by: string | null; publisher: string | null }>(
      `select v.version, v.description, v.summary, v.changes, v.breaking, v.counts, v.published_at, v.published_by, u.name as publisher
       from library_versions v left join users u on u.id = v.published_by where v.file_id = $1 order by v.version desc`, [libraryId]);
    return rows.map((r) => ({ version: r.version, description: r.description, summary: r.summary, changes: r.changes, breaking: r.breaking, counts: r.counts,
      publishedAt: new Date(r.published_at).toISOString(), publishedBy: r.published_by ? { id: r.published_by, name: r.publisher ?? "" } : null }));
  }

  /** Festgehaltene Versionen der eingebundenen Bibliotheken einer Datei */
  async pinsFor(fileId: string): Promise<Record<string, number>> {
    const rows = await this.d.sql.query<{ library_id: string; pinned: number }>("select library_id, pinned from file_libraries where file_id = $1 and pinned is not null", [fileId]);
    return Object.fromEntries(rows.map((r) => [r.library_id, r.pinned]));
  }

  /** Version festhalten (null = Updates wieder anbieten); die Bibliothek wird dabei eingebunden */
  async setPin(p: Principal, fileId: string, libraryId: string, version: number | null) {
    await this.d.access.requireFile(p, fileId, "write");
    const info = await this.info(libraryId);
    if (!info) throw httpError(404, "Bibliothek nicht gefunden");
    if (version !== null && (version < 1 || version > info.version)) throw httpError(400, `Version ${version} gibt es nicht (1 bis ${info.version})`);
    await this.setEnabled(p, fileId, libraryId, true);
    await this.d.sql.query("update file_libraries set pinned = $3 where file_id = $1 and library_id = $2", [fileId, libraryId, version]);
  }

  /**
   * Übernommene Inhalte einer Bibliothek im Live-Stand auf eine Version bringen (ohne Angabe: festgehaltene, sonst
   * neueste). Festgehaltene vorgelagerte Bibliotheken bleiben; Konflikte der Kette kommen zurück.
   */
  async update(p: Principal, fileId: string, libraryId: string, version?: number): Promise<{ version: number; components: number; styles: number; variables: number; conflicts: LibraryConflict[] }> {
    await this.d.access.requireFile(p, fileId, "write");
    const pins = await this.pinsFor(fileId);
    const snap = await this.snapshot(p, libraryId, version ?? pins[libraryId]);
    const { [libraryId]: _own, ...pinned } = pins;
    const plan = (doc: MoqliDocument) => {
      if (!libraryUsage(doc).has(libraryId)) throw httpError(400, "Die Datei verwendet noch nichts aus dieser Bibliothek.");
      return refreshFromLibrary(doc, snap, { pinned });
    };
    const result = (r: LibraryImport) => ({ version: snap.version, components: Object.keys(r.components).length, styles: Object.keys(r.styles).length, variables: Object.keys(r.variables).length, conflicts: r.conflicts ?? [] });
    // seitenweise im Normalfall direkt in die Seiten-Docs der Kopien und Instanzen (pagedimport.ts, ohne Arbeits-Doc)
    let r0: { doc: MoqliDocument; r: LibraryImport } | undefined;
    const direct = await this.d.live.changePages(p, fileId, (doc) => {
      const r = plan(doc);
      r0 = { doc, r };
      const pl = planPagedImport(doc, r);
      return pl && { state: pl, pages: pl.pages.keys() };
    }, (t, doc, pl) => { writePagedImport(t, doc, pl); return result(pl.r); });
    if (direct) return direct.result;
    // sonst nur Kopf und die Seiten der Kopien und ihrer Instanzen laden (scopedchange.ts), nie die Gesamtsicht
    return this.d.live.changeScoped(p, fileId, (doc) => {
      const r = r0?.doc === doc ? r0.r : plan(doc);
      r0 = undefined;
      // writeLibraryImport zieht die Instanzen selbst nach (ihre Seiten sind im Umfang) – kein zweites Nachziehen
      return { state: r, ...importScope(doc, r), follow: false };
    }, (ydoc, doc, r) => {
      ydoc.transact(() => writeLibraryImport(ydoc, doc, r), "agent");
      return result(r);
    });
  }

  /**
   * Lokale Variablen einer Datei an eine Bibliothek anbinden (z. B. Kopien aus Fluent-Kits → Basis): Zuordnung über
   * Variablennamen bei gleichen Werten in jedem Mode, Bindungen und Aliase zeigen danach auf die Bibliothek, die lokalen
   * Kopien und leer gewordene Collections fallen weg. `dryRun` berichtet nur. Ohne `version` die neueste; die Datei hält
   * die verwendete Version danach fest.
   */
  async bindLocalVariables(p: Principal, fileId: string, libraryId: string, opts: { dryRun?: boolean; version?: number; collections?: string[] } = {}) {
    await this.d.access.requireFile(p, fileId, opts.dryRun ? "read" : "write");
    if (fileId === libraryId) throw httpError(400, "Eine Datei kann nicht an sich selbst angebunden werden");
    const snap = await this.snapshot(p, libraryId, opts.version);
    const report = (m: LocalVariableMatch, doc: MoqliDocument) => {
      const per = new Map<string, { name: string; matched: number; mismatched: number; unmatched: number }>();
      const add = (name: string, k: "matched" | "mismatched" | "unmatched") => { const e = per.get(name) ?? { name, matched: 0, mismatched: 0, unmatched: 0 }; e[k]++; per.set(name, e); };
      for (const id of m.variables.keys()) add(doc.variableCollections[doc.variables[id]?.collectionId ?? ""]?.name ?? "?", "matched");
      for (const x of m.mismatched) add(x.collection, "mismatched");
      for (const x of m.unmatched) add(x.collection, "unmatched");
      return {
        library: snap.name, version: snap.version, matched: m.variables.size, mismatched: m.mismatched.length, unmatched: m.unmatched.length,
        collections: [...per.values()].sort((a, b) => b.matched + b.mismatched + b.unmatched - (a.matched + a.mismatched + a.unmatched)),
        mismatchedSamples: m.mismatched.slice(0, 40), unmatchedSamples: m.unmatched.slice(0, 40).map((u) => `${u.collection}/${u.name}`),
      };
    };
    if (opts.dryRun) {
      const doc = await liveDocument(this.d.live, fileId);
      return report(matchLocalVariables(doc, snap, { collections: opts.collections }), doc);
    }
    const out = await this.d.live.changeScoped(p, fileId, (doc) => {
      const m = matchLocalVariables(doc, snap, { collections: opts.collections });
      const r = bindLocalVariables(doc, snap, m);
      return { state: { m, r, rep: report(m, doc) }, ...importScope(doc, r), follow: false };
    }, (ydoc, doc, { r, rep }) => {
      ydoc.transact(() => {
        writeLibraryImport(ydoc, doc, r, { follow: false });
        if (r.dropVariables.length) setTableEntries(ydoc, "variables", Object.fromEntries(r.dropVariables.map((id) => [id, undefined])), "agent");
        if (r.dropCollections.length) setTableEntries(ydoc, "variableCollections", Object.fromEntries(r.dropCollections.map((id) => [id, undefined])), "agent");
      }, "agent");
      return { ...rep, references: r.stats.references, removedVariables: r.dropVariables.length, removedCollections: r.dropCollections.length };
    });
    await this.setPin(p, fileId, libraryId, snap.version);
    return out;
  }

  /** Verwendungen veralteter Komponenten, Variablen und Stile in einer Datei */
  async deprecated(p: Principal, fileId: string): Promise<DeprecatedUse[]> {
    await this.d.access.requireFile(p, fileId, "read");
    return deprecatedUsage(await liveDocument(this.d.live, fileId));
  }

  /** Komponente (bzw. Set), Variable oder Stil als veraltet markieren; `deprecation` null hebt die Markierung auf */
  async deprecate(p: Principal, fileId: string, kind: "component" | "variable" | "style", id: string, deprecation: Deprecation | null) {
    await this.d.access.requireFile(p, fileId, "write");
    type Out = { kind: typeof kind; id: string; name: string; deprecated: Deprecation | null };
    type St = { node?: string; entry?: { id: string }; out: Out };
    const plan = (doc: MoqliDocument): { state: St; nodes: string[] } => {
      const value = deprecation ? { ...deprecation, since: deprecation.since ?? new Date().toISOString().slice(0, 10) } : undefined;
      if (kind === "component") {
        let n = doc.nodes[id];
        if (n?.type === "component" && n.parentId && doc.nodes[n.parentId]?.type === "component-set") n = doc.nodes[n.parentId];
        if (!n || (n.type !== "component" && n.type !== "component-set")) throw httpError(404, `Komponente ${id} nicht gefunden`);
        if (n.library) throw httpError(400, "Kopie aus einer Bibliothek – in der Bibliothek selbst markieren");
        if (value?.replacement) {
          let r = doc.nodes[value.replacement];
          if (r?.type === "component" && r.parentId && doc.nodes[r.parentId]?.type === "component-set") r = doc.nodes[r.parentId];
          if (!r || (r.type !== "component" && r.type !== "component-set") || r.id === n.id) throw httpError(400, "Ersatz muss eine andere Komponente der Datei sein");
          value.replacement = r.id;
        }
        return { state: { node: n.id, out: { kind, id: n.id, name: n.name, deprecated: value ?? null } }, nodes: [n.id] };
      }
      const table = kind === "variable" ? doc.variables : doc.styles ?? {};
      const e = table[id] as { id: string; name: string; library?: unknown; deprecated?: Deprecation } | undefined;
      if (!e) throw httpError(404, `${kind === "variable" ? "Variable" : "Stil"} ${id} nicht gefunden`);
      if (e.library) throw httpError(400, "Kopie aus einer Bibliothek – in der Bibliothek selbst markieren");
      if (value?.replacement && (!table[value.replacement] || value.replacement === id)) throw httpError(400, `Ersatz muss ${kind === "variable" ? "eine andere Variable" : "ein anderer Stil"} der Datei sein`);
      const next = { ...e } as typeof e;
      if (value) next.deprecated = value; else delete next.deprecated;
      return { state: { entry: next, out: { kind, id, name: e.name, deprecated: value ?? null } }, nodes: [] };
    };
    // nur Kopf und die Seite der Komponente (Variablen und Stile liegen im Kopf)
    return this.d.live.changeScoped(p, fileId, plan, (ydoc, _doc, st) => {
      if (st.node) setNodeFields(ydoc, st.node, { deprecated: st.out.deprecated ?? undefined }, "agent");
      else setTableEntries(ydoc, kind === "variable" ? "variables" : "styles", { [st.out.id]: st.entry! }, "agent");
      return st.out;
    });
  }

  /**
   * Verwendungen veralteter Einträge auf ihren Ersatz umstellen; fehlende Ersatz-Einträge werden vorher aus der
   * jeweiligen Bibliothek übernommen (in der Version der vorhandenen Kopien). `only`: nur diese veralteten Einträge.
   */
  async replaceDeprecated(p: Principal, fileId: string, only?: string[]) {
    await this.d.access.requireFile(p, fileId, "write");
    const pins = await this.pinsFor(fileId);
    const current = await liveDocument(this.d.live, fileId);
    const first = replaceDeprecated(current, only);
    const libs = new Set(first.missing.flatMap((m) => (m.libraryId && m.replacementKey ? [m.libraryId] : [])));
    const snaps = new Map<string, LibrarySnapshot>();
    // Version der vorhandenen Kopien aus dem Live-Stand (seitenweise ohne Gesamtsicht)
    const usage = libs.size ? libraryUsage(current) : undefined;
    for (const id of libs) snaps.set(id, await this.snapshot(p, id, pins[id] ?? usage!.get(id)?.version));
    const imports = (doc: MoqliDocument) => [...snaps].map(([libId, snap]) => {
      const want = { components: [] as string[], variables: [] as string[], styles: [] as string[] };
      for (const m of first.missing) {
        if (m.libraryId !== libId || !m.replacementKey) continue;
        if (m.kind === "component") want.components.push(m.replacementKey);
        else if (m.kind === "variable") { const v = snap.variables.find((x) => `${libId}:${x.id}` === m.replacementKey); if (v) want.variables.push(v.id); }
        else { const st = snap.styles.find((x) => (x.key ?? `${libId}:${x.id}`) === m.replacementKey); if (st) want.styles.push(st.id); }
      }
      const { [libId]: _own, ...pinned } = pins;
      return (d: MoqliDocument) => importFromLibrary(d, snap, want, { pinned });
    });
    return this.d.live.changeScoped(p, fileId, (doc) => {
      // Umfang vorab: Übernahmen nacheinander (wie unten) und alle Verwendungen veralteter Einträge danach
      const scope = { nodes: new Set<string>() };
      let d = doc;
      for (const imp of imports(doc)) {
        const r = imp(d);
        const s = importScope(d, r);
        for (const x of s.nodes) if (doc.nodes[x]) scope.nodes.add(x);
        d = withLibraryImport(d, r);
      }
      for (const u of deprecatedUsage(d)) for (const x of u.nodes) if (doc.nodes[x]) scope.nodes.add(x);
      return { state: undefined, ...scope };
    }, (ydoc, doc) => {
      // nach jeder Übernahme nur die geschriebenen Knoten nachlesen; Tabellen wie geschrieben (das Arbeits-Doc enthält
      // seitenweise nur die Pfade der geladenen Seiten)
      for (const imp of imports(doc)) {
        const r = imp(doc);
        const touched = ydoc.transact(() => writeLibraryImport(ydoc, doc, r), "agent");
        doc = withImportTables(refreshFromYDoc(ydoc, doc, touched), r);
      }
      const r = replaceDeprecated(doc, only);
      if (Object.keys(r.updates).length) updateNodes(ydoc, r.updates, "agent");
      return { replaced: r.replaced, nodes: Object.keys(r.updates), missing: r.missing, withoutReplacement: r.withoutReplacement };
    });
  }

  /**
   * Wirkungsanalyse vor dem Veröffentlichen: Unterschied zwischen Live-Stand und letzter Version und, je
   * nutzender Datei, wie viele Instanzen geänderter oder entfernter Komponenten betroffen sind.
   */
  async impact(p: Principal, libraryId: string): Promise<{ from: number | null; diff: LibraryDiff; files: { fileId: string; name: string; project: string; version: number | null; pinned: number | null; instances: number }[]; hiddenFiles: number }> {
    await this.d.access.requireFile(p, libraryId, "read");
    const meta = await this.d.files.get(libraryId);
    if (!meta) throw httpError(404, "Datei nicht gefunden");
    const prev = await this.info(libraryId);
    const next = buildLibrary(await liveDocument(this.d.live, libraryId), libraryId, meta.name, (prev?.version ?? 0) + 1);
    const diff = diffLibraries(prev ? await this.load(libraryId, prev.version).catch(() => undefined) : undefined, next);
    const touched = new Set(diff.changes.filter((c) => c.kind === "component" && c.change !== "added").map((c) => c.key));
    const rows = await this.d.sql.query<{ file_id: string; name: string; project: string; pinned: number | null }>(
      `select fl.file_id, f.name, p.name as project, fl.pinned from file_libraries fl join files f on f.id = fl.file_id and f.deleted_at is null
       join projects p on p.id = f.project_id and p.deleted_at is null where fl.library_id = $1 order by p.name, f.name`, [libraryId]);
    const files: { fileId: string; name: string; project: string; version: number | null; pinned: number | null; instances: number }[] = [];
    let hidden = 0;
    for (const r of rows) {
      try { await this.d.access.requireFile(p, r.file_id, "read"); } catch { hidden++; continue; }
      // je Datei nur die Zählung, ohne Vollumwandlung und ohne das Dokument zu behalten (docs/19, Phase 4): gespeicherter
      // Stand ohne Live-Änderungen bzw. Gerüst aus dem Live-Dokument
      const u = await readFileState(this.d, r.file_id, {
        doc: (doc) => ({ version: libraryUsage(doc).get(libraryId)?.version ?? null, counts: libraryInstanceCounts(doc, libraryId) }),
        ydoc: (yd) => libraryInstancesOfYDoc(yd, libraryId),
      });
      let instances = 0;
      for (const [key, c] of u.counts) if (touched.has(key)) instances += c.instances;
      files.push({ fileId: r.file_id, name: r.name, project: r.project, version: u.version, pinned: r.pinned, instances });
    }
    return { from: prev?.version ?? null, diff, files, hiddenFiles: hidden };
  }

  /**
   * Abhängigkeitsgraph der Organisation: Bibliotheken und Dateien, die sie einbinden (soweit lesbar), mit
   * verwendeter, festgehaltener und neuester Version. Kanten zeigen vom Nutzer zur Bibliothek.
   */
  async graph(p: Principal, orgId: string) {
    const files = await this.d.sql.query<{ id: string; name: string; project_id: string; project: string; lib_version: number | null; upstream: UpstreamLibrary[] | null }>(
      `select f.id, f.name, f.project_id, p.name as project, l.version as lib_version, l.upstream from files f
       join projects p on p.id = f.project_id and p.deleted_at is null left join libraries l on l.file_id = f.id
       where p.org_id = $1 and f.deleted_at is null and (l.file_id is not null or exists (select 1 from file_libraries fl where fl.file_id = f.id))`, [orgId]);
    const links = await this.d.sql.query<{ file_id: string; library_id: string; pinned: number | null }>(
      "select fl.file_id, fl.library_id, fl.pinned from file_libraries fl join files f on f.id = fl.file_id join projects p on p.id = f.project_id where p.org_id = $1", [orgId]);
    const visible = new Map<string, (typeof files)[number]>();
    const readable = new Set<string>();
    for (const f of files) {
      const a = f.lib_version !== null ? await this.canUse(p, f.id) : (await this.d.access.fileRole(p, f.id).then((r) => (r && roleAllows(r.role, "read") ? "read" : undefined)));
      if (a) visible.set(f.id, f);
      if (a === "read") readable.add(f.id);
    }
    const edges: { from: string; to: string; version: number | null; latest: number | null; pinned: number | null; outdated: boolean; indirect: boolean }[] = [];
    const usageOf = new Map<string, Map<string, { version: number }>>();
    // verwendete Versionen je Datei aus dem Zwischenspeicher, solange sich die Datei nicht geändert hat
    const ids = [...readable];
    const marks = new Map((await this.d.sql.query<{ id: string; marker: string; cached: string | null; usage: Record<string, number> | null }>(
      `select f.id, ${USAGE_MARKER} as marker, u.marker as cached, u.usage from files f
       left join live_docs ld on ld.file_id = f.id left join library_usage u on u.file_id = f.id where f.id = any($1::uuid[])`, [ids])).map((r) => [r.id, r]));
    const usage = async (id: string) => {
      let u = usageOf.get(id);
      if (u) return u;
      const m = marks.get(id);
      if (m?.usage && m.cached === m.marker) u = new Map(Object.entries(m.usage).map(([k, v]) => [k, { version: v }]));
      else {
        // große Dateien Seite für Seite (Eventloop frei; im Betrieb 8,3 s Blockade beim Öffnen des Graphen),
        // sonst gespeicherter Stand, solange es keine Live-Änderungen gibt – sonst öffnete jede Datei ihr Live-Dokument
        u = (await libraryVersionsByPage({ docs: this.d.docs, live: this.d.live, files: this.d.files }, id)) ?? await readFileState(this.d, id, {
          doc: (doc) => new Map([...libraryUsage(doc)].map(([k, v]) => [k, { version: v.version }])),
          ydoc: (yd) => libraryVersionsOfYDoc(yd),
        });
        if (m) await this.d.sql.query(
          "insert into library_usage (file_id, marker, usage) values ($1, $2, $3) on conflict (file_id) do update set marker = excluded.marker, usage = excluded.usage",
          [id, m.marker, JSON.stringify(Object.fromEntries([...u].map(([k, v]) => [k, v.version])))]);
      }
      usageOf.set(id, u);
      return u;
    };
    const declared = new Set<string>();
    for (const l of links) {
      if (!readable.has(l.file_id) || !visible.has(l.library_id)) continue;
      declared.add(`${l.file_id}>${l.library_id}`);
      const latest = visible.get(l.library_id)!.lib_version;
      const version = (await usage(l.file_id)).get(l.library_id)?.version ?? null;
      edges.push({ from: l.file_id, to: l.library_id, version, latest, pinned: l.pinned, outdated: version !== null && latest !== null && version < latest && l.pinned === null, indirect: false });
    }
    // indirekt: Kopien, die über eine andere Bibliothek mitgekommen sind (Kette), ohne eigene Einbindung
    for (const f of visible.values()) {
      if (!readable.has(f.id) || !links.some((l) => l.file_id === f.id)) continue;
      for (const [libId, u] of await usage(f.id)) {
        if (declared.has(`${f.id}>${libId}`) || !visible.has(libId)) continue;
        const latest = visible.get(libId)!.lib_version;
        edges.push({ from: f.id, to: libId, version: u.version, latest, pinned: null, outdated: latest !== null && u.version < latest, indirect: true });
      }
    }
    // ältere Veröffentlichungen ohne Namen der vorgelagerten Bibliothek: Dateiname nachtragen
    const fileName = new Map(files.map((f) => [f.id, f.name]));
    const named = (u: UpstreamLibrary[] | null) => (u ?? []).map((x) => (x.name ? x : { ...x, name: fileName.get(x.id) ?? "" }));
    const nodes = [...visible.values()].map((f) => ({ id: f.id, name: f.name, projectId: f.project_id, project: f.project, library: f.lib_version !== null ? { version: f.lib_version, upstream: named(f.upstream) } : null }));
    return { nodes, edges, cycles: findCycles(edges) };
  }

  async setEnabled(p: Principal, fileId: string, libraryId: string, on: boolean) {
    await this.d.access.requireFile(p, fileId, "write");
    if (on) {
      await this.requireUse(p, libraryId);
      if (!(await this.info(libraryId))) throw httpError(404, "Bibliothek nicht gefunden");
      if (fileId === libraryId) throw httpError(400, "Eine Datei kann sich nicht selbst als Bibliothek verwenden");
      // Zyklen verhindern: verwendet die Bibliothek (über ihre Kette) schon diese Datei?
      const path = await this.pathTo(libraryId, fileId);
      if (path) throw httpError(400, `Das ergäbe einen Kreis: ${(await this.names([fileId, ...path])).join(" → ")}`);
      const added = await this.d.sql.query("insert into file_libraries (file_id, library_id) values ($1, $2) on conflict do nothing returning library_id", [fileId, libraryId]);
      // schon eingebunden (z. B. pin_library): vorgelagerte Bibliotheken nicht erneut einbinden – bewusst entfernte bleiben entfernt
      if (!added.length) return;
      // vorgelagerte Bibliotheken mit einbinden (für Updates und den Graphen), soweit lesbar
      for (const u of (await this.info(libraryId))?.upstream ?? []) {
        if (u.id === fileId) continue;
        if (!(await this.canUse(p, u.id))) continue;
        if (!(await this.pathTo(u.id, fileId))) await this.d.sql.query("insert into file_libraries (file_id, library_id) values ($1, $2) on conflict do nothing", [fileId, u.id]);
      }
    } else {
      await this.d.sql.query("delete from file_libraries where file_id = $1 and library_id = $2", [fileId, libraryId]);
    }
  }

  /** Schnappschuss (aktuelle oder bestimmte Version) */
  async snapshot(p: Principal, libraryId: string, version?: number): Promise<LibrarySnapshot> {
    await this.requireUse(p, libraryId);
    const info = await this.info(libraryId);
    if (!info) throw httpError(404, "Bibliothek nicht gefunden");
    return this.load(libraryId, version ?? info.version);
  }

  private load(libraryId: string, version: number): Promise<LibrarySnapshot> {
    const k = `${libraryId}@${version}`;
    let s = this.cache.get(k);
    if (!s) {
      s = (async () => {
        const gz = await this.d.blobs.get(this.key(libraryId, version));
        if (!gz) throw httpError(404, `Version ${version} der Bibliothek fehlt`);
        return JSON.parse(gunzipSync(gz).toString("utf8")) as LibrarySnapshot;
      })();
      s.catch(() => this.cache.delete(k));
      this.cache.set(k, s);
      while (this.cache.size > 8) this.cache.delete(this.cache.keys().next().value!);
    }
    return s;
  }

  /**
   * Nutzung einer Bibliothek: Dateien, die sie aktiviert haben (soweit lesbar), mit übernommener Version und
   * Instanzen; je Komponente die Zahl der Instanzen und Dateien. Grundlage ist der Live-Stand der Dateien.
   */
  async usage(p: Principal, libraryId: string, opts: { refresh?: boolean } = {}) {
    await this.d.access.requireFile(p, libraryId, "read");
    if (opts.refresh) await this.stats.invalidate([libraryId]);
    const collected = await this.collect(p, libraryId, { deadline: Date.now() + ANALYSIS_BUDGET_MS });
    const analytics = aggregateLibraryStats(collected.files);
    if (!collected.pending) await this.recordWeek(libraryId, analytics.totals);
    return {
      ...freshness(collected),
      files: collected.files.map((f) => ({ fileId: f.fileId, name: f.name, version: f.version, instances: f.stats.components.reduce((n, c) => n + c.uses, 0), components: f.stats.components.filter((c) => c.uses).length,
        styles: f.stats.styles.reduce((n, c) => n + c.uses, 0), variables: f.stats.variables.reduce((n, c) => n + c.uses, 0), detached: f.stats.detached.length })),
      hiddenFiles: collected.hidden,
      components: analytics.components.map((c) => ({ key: c.key, name: c.name, instances: c.uses, files: c.files, fileIds: c.fileIds })),
      styles: analytics.styles, variables: analytics.variables, detached: analytics.detached, totals: analytics.totals,
      ...(await this.history(libraryId)),
    };
  }

  /**
   * Nutzungswerte je lesbarer nutzender Datei (Live-Stand) – aus dem Zwischenspeicher, veraltete Werte bis `deadline`
   * sofort neu, danach im Hintergrund (Welle 17.2). `readable` merkt sich Leserechte über mehrere Bibliotheken.
   */
  private async collect(p: Principal, libraryId: string, opts: { deadline?: number; noCache?: boolean; readable?: Map<string, boolean> } = {}): Promise<{ files: FileStats[]; hidden: number; pending: number; computedAt: Date | null; cached: number; computed: number }> {
    const rows = await this.d.sql.query<{ file_id: string; name: string }>("select fl.file_id, f.name from file_libraries fl join files f on f.id = fl.file_id and f.deleted_at is null join projects p on p.id = f.project_id and p.deleted_at is null where fl.library_id = $1 order by f.name", [libraryId]);
    const readable = opts.readable ?? new Map<string, boolean>();
    const list: { fileId: string; name: string }[] = [];
    let hidden = 0;
    for (const r of rows) {
      let ok = readable.get(r.file_id);
      if (ok === undefined) {
        ok = await this.d.access.fileRole(p, r.file_id).then((x) => roleAllows(x?.role, "read"), () => false);
        readable.set(r.file_id, ok);
      }
      if (ok) list.push({ fileId: r.file_id, name: r.name }); else hidden++;
    }
    const c = await this.stats.collect(libraryId, list, opts);
    return { ...c, hidden };
  }

  /** Wochenstand festhalten (letzter Stand der Woche gilt) */
  private async recordWeek(libraryId: string, t: Totals) {
    await this.d.sql.query(
      `insert into library_stats (library_id, week, files, instances, style_uses, variable_uses, detached, updated_at) values ($1, $2, $3, $4, $5, $6, $7, now())
       on conflict (library_id, week) do update set files = excluded.files, instances = excluded.instances, style_uses = excluded.style_uses, variable_uses = excluded.variable_uses, detached = excluded.detached, updated_at = now()`,
      [libraryId, weekOf(new Date()), t.files, t.instances, t.styleUses, t.variableUses, t.detached]);
  }

  /** Zeitverlauf: erfasste Wochenstände und Veröffentlichungen je Woche */
  private async history(libraryId: string): Promise<{ history: WeekPoint[]; publications: { week: string; count: number }[]; trackedSince: string | null }> {
    const rows = await this.d.sql.query<{ week: Date | string; files: number; instances: number; style_uses: number; variable_uses: number; detached: number }>(
      "select week, files, instances, style_uses, variable_uses, detached from library_stats where library_id = $1 order by week", [libraryId]);
    const pubs = await this.d.sql.query<{ published_at: Date }>("select published_at from library_versions where file_id = $1", [libraryId]);
    const day = (w: Date | string) => (typeof w === "string" ? w.slice(0, 10) : weekOf(w));
    const history = rows.map((r) => ({ week: day(r.week), files: r.files, instances: r.instances, styleUses: r.style_uses, variableUses: r.variable_uses, detached: r.detached }));
    return { history, publications: publicationsByWeek(pubs.map((r) => new Date(r.published_at))), trackedSince: history[0]?.week ?? null };
  }

  /**
   * Analyse aller Bibliotheken der Organisation (Verwaltung): je Bibliothek Summen, veraltete Nutzer und
   * Zeitverlauf; dazu die meistgenutzten Einträge und die neuesten Abkopplungen über alle Bibliotheken.
   */
  async orgAnalytics(p: Principal, orgId: string, opts: { refresh?: boolean; budgetMs?: number; noCache?: boolean } = {}) {
    const libs = await this.d.sql.query<Row>(`${SELECT} join projects p on p.id = f.project_id and p.deleted_at is null where p.org_id = $1 order by f.name`, [orgId]);
    const out = [];
    const readable = new Map<string, boolean>();
    const visibleLibs: Row[] = [];
    for (const r of libs) {
      try { await this.d.access.requireFile(p, r.file_id, "read"); } catch { continue; }
      visibleLibs.push(r);
    }
    // „Neu berechnen“: alle Werte der sichtbaren Bibliotheken verwerfen; was das Budget nicht schafft, läuft im Hintergrund
    if (opts.refresh) await this.stats.invalidate(visibleLibs.map((r) => r.file_id));
    const deadline = Date.now() + (opts.budgetMs ?? ANALYSIS_BUDGET_MS);
    let pending = 0, cached = 0, computed = 0;
    let oldest: Date | null = null;
    for (const r of visibleLibs) {
      const info = toInfo(r);
      const collected = await this.collect(p, r.file_id, { deadline, readable, ...(opts.noCache ? { noCache: true } : {}) });
      pending += collected.pending; cached += collected.cached; computed += collected.computed;
      if (collected.computedAt && (!oldest || collected.computedAt < oldest)) oldest = collected.computedAt;
      const a = aggregateLibraryStats(collected.files);
      // Wochenstand nur mit vollständigen Werten festhalten
      if (!collected.pending) await this.recordWeek(r.file_id, a.totals);
      out.push({
        fileId: info.fileId, name: info.name, projectId: info.projectId, version: info.version, publishedAt: info.publishedAt,
        totals: a.totals, hiddenFiles: collected.hidden, pendingFiles: collected.pending,
        outdatedFiles: collected.files.filter((f) => f.version !== null && f.version < info.version).length,
        topComponents: a.components.slice(0, 5), topStyles: a.styles.slice(0, 5), topVariables: a.variables.slice(0, 5),
        unusedComponents: a.components.filter((c) => !c.uses).length,
        detached: a.detached.slice(0, 20),
        ...(await this.history(r.file_id)),
      });
    }
    return { libraries: out, ...freshness({ computedAt: oldest, pending, cached, computed }) };
  }

  /** Weg von `from` zu `to` über eingebundene Bibliotheken (Datei-IDs ohne `from`), sonst undefined */
  private async pathTo(from: string, to: string): Promise<string[] | undefined> {
    const prev = new Map<string, string>([[from, ""]]);
    const queue = [from];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const r of await this.d.sql.query<{ library_id: string }>("select library_id from file_libraries where file_id = $1", [cur])) {
        if (prev.has(r.library_id)) continue;
        prev.set(r.library_id, cur);
        if (r.library_id === to) {
          const path: string[] = [];
          for (let x = to; x && x !== from; x = prev.get(x)!) path.unshift(x);
          return [from, ...path];
        }
        queue.push(r.library_id);
      }
    }
    return undefined;
  }

  private async names(ids: string[]) {
    const rows = await this.d.sql.query<{ id: string; name: string }>("select id, name from files where id = any($1::uuid[])", [ids]);
    const m = new Map(rows.map((r) => [r.id, r.name]));
    return ids.map((id) => `„${m.get(id) ?? id}“`);
  }

  /** Bibliotheken, die eine Datei aktiviert hat (für die Suche nach Bildern) */
  async enabledFor(fileId: string): Promise<string[]> {
    return (await this.d.sql.query<{ library_id: string }>("select library_id from file_libraries where file_id = $1", [fileId])).map((r) => r.library_id);
  }
}

/** Stand der Werte für die Antwort: ältester Berechnungszeitpunkt, wartende und übernommene bzw. neu berechnete Dateien */
function freshness(c: { computedAt: Date | null; pending: number; cached: number; computed: number }): AnalysisFreshness {
  // ohne nutzende Dateien ist nichts zu rechnen: Stand ist jetzt
  const at = c.computedAt ?? (c.pending ? null : new Date());
  return { computedAt: at ? at.toISOString() : null, pending: c.pending, cached: c.cached, computed: c.computed };
}

/** Kreise im Graphen (sollten nicht vorkommen; ältere Daten oder indirekte Wege) */
function findCycles(edges: { from: string; to: string }[]): string[][] {
  const out = new Map<string, string[]>();
  const adj = new Map<string, string[]>();
  for (const e of edges) adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
  const walk = (start: string, cur: string, path: string[], seen: Set<string>) => {
    for (const n of adj.get(cur) ?? []) {
      if (n === start) { const c = [...path]; const k = [...c].sort().join(","); if (!out.has(k)) out.set(k, c); continue; }
      if (seen.has(n) || n < start) continue;
      seen.add(n); walk(start, n, [...path, n], seen); seen.delete(n);
    }
  };
  for (const id of adj.keys()) walk(id, id, [id], new Set([id]));
  return [...out.values()];
}

/**
 * Verwendete Bibliotheksversionen einer großen Datei Seite für Seite (Kopf: Stile und Variablen; Seiten: Kopien von
 * Komponenten) wie `libraryUsage` – undefined, wenn die Datei nicht seitenweise gelesen wird.
 */
export async function libraryVersionsByPage(d: ScopedReadDeps, fileId: string): Promise<Map<string, { version: number }> | undefined> {
  const r = await currentPages(d, fileId, "library-versions", (c) => {
    const out: Record<string, number> = {};
    for (const n of Object.values(c.nodes)) if (n.library && n.type !== "page") out[n.library.id] = Math.min(out[n.library.id] ?? Infinity, n.library.version);
    return out;
  });
  if (!r) return undefined;
  const out = new Map<string, { version: number }>();
  const at = (id: string, version: number) => { const e = out.get(id); if (!e) out.set(id, { version }); else e.version = Math.min(e.version, version); };
  for (const p of r.pages) for (const [id, v] of Object.entries(p.value)) at(id, v);
  for (const st of Object.values(r.head.styles ?? {})) if (st.library) at(st.library.id, st.library.version);
  for (const v of Object.values(r.head.variables)) if (v.library) at(v.library.id, v.library.version);
  return out;
}
