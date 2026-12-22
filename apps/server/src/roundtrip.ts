/**
 * Roundtrip Design ↔ Entwicklung (docs/08-entwickler-roundtrip.md): neue Versionen, Dev-Status,
 * Code-Links und Kommentare. Ein Dienst für Web-App, REST und MCP – Rechte, Protokoll, Live-Ereignisse
 * und Webhooks laufen für alle Zugänge gleich.
 */
import type { LangSnippets, LintIssue, PropMap } from "@moqli/io-code";
import { randomUUID } from "node:crypto";
import { annotationValues, type A11yAnnotation } from "@moqli/io-code";
import { annotationCategory, boundsOfAddress, findByAddress, measure, type MoqliDocument } from "@moqli/model";

/** Kategorie einer Annotation mit Name und Farbe; gelöschte Kategorie bleibt als ID mit Namen „?“ erkennbar */
const categoryOf = (doc: MoqliDocument, id: string | null): Annotation["category"] => {
  if (!id) return null;
  const c = annotationCategory(doc, id);
  return c ? { id: c.id, name: c.name, color: c.color } : { id, name: id, color: "#8764b8" };
};
import { needsDocument, placeComment } from "./commentanchor.ts";
import { httpError, roleAllows, type Access, type Principal } from "./access.ts";
import { changedNodeIds, nodeChanged, type Digest } from "./changes.ts";
import type { Sql } from "./db.ts";
import type { LiveParts } from "./savecompute.ts";
import type { DocumentService } from "./documents.ts";
import type { EventHub } from "./events.ts";
import type { AuditEntry } from "./services.ts";
import type { FileMeta, FileStore } from "./storage.ts";
import type { WebhookEvent, Webhooks } from "./webhooks.ts";
import { dueDateEvent, type Mailer } from "./mailer.ts";
import type { Notifications } from "./notifications.ts";
import { reviewIssues, type IssueRef } from "./integrations/service.ts";

export type DevStatus = "ready" | "in_progress" | "done";
export const DEV_STATUS_LABEL: Record<DevStatus, string> = { ready: "Bereit für Entwicklung", in_progress: "In Arbeit", done: "Umgesetzt" };

export interface CodeLink { path?: string | undefined; component?: string | undefined; repo?: string | undefined; url?: string | undefined; storybook?: string | undefined; props?: PropMap | undefined;
  /** Code Connect je Sprache (Welle 14.2): React Native, SwiftUI, Compose, Fluent UI v9 */
  snippets?: LangSnippets | undefined }

export interface DevItem {
  fileId: string; fileName?: string; nodeId: string; name: string; type: string; pageId: string | null; pageName: string | null;
  status: DevStatus | null; statusVersion: number | null; currentVersion: number;
  /** Seit dem Setzen des Status hat sich der Knoten (oder eine benutzte Komponente) geändert. */
  changedSince: boolean;
  code: CodeLink | null; note: string | null;
  updatedAt: string; updatedBy: { id: string; name: string } | null; updatedVia: string;
}

export interface A11yItem extends A11yAnnotation {
  address: string; updatedAt: string; updatedBy: { id: string; name: string } | null; updatedVia: string;
}

/** Notiz an einer Ebene (mit angehefteten Eigenschaften) oder Maß zwischen zwei Ebenen. */
export interface Annotation {
  id: string; fileId: string; kind: "note" | "measure";
  address: string; name: string | null;
  text: string;
  /** Angeheftete Eigenschaften mit aktuellen Werten */
  properties: Record<string, string>;
  measureTo: { address: string; name: string | null } | null;
  /** Abstände der Messung in px (aktuelle Version) */
  values: { axis: "x" | "y"; value: number }[];
  /** Ebene gibt es in der aktuellen Version nicht mehr */
  missing: boolean;
  /** Kategorie (Welle 14.1): ID aus annotationCategories() des Dokuments, mit Name und Farbe; null = ohne */
  category: { id: string; name: string; color: string } | null;
  /** Herkunft aus einem Import (z. B. figma:<Adresse>:<Index>); null = in Moqli angelegt. Erneuter Import ersetzt sie. */
  origin: string | null;
  createdAt: string; updatedAt: string; createdBy: { id: string; name: string } | null; createdVia: string;
}
export interface AnnotationInput { address: string; text?: string | undefined; properties?: string[] | undefined; measureTo?: string | null | undefined; category?: string | null | undefined }

export type ReviewStatus = "open" | "approved" | "changes_requested" | "cancelled";
type Decision = "approved" | "changes_requested";
interface ReviewRow { id: string; file_id: string; version: number; node_id: string | null; title: string; description: string | null; requested_by: string | null; requested_via: string; requester_name: string | null; due_at: Date | null; status: ReviewStatus; created_at: Date; decided_at: Date | null }
export interface Review {
  id: string; fileId: string; version: number; currentVersion: number;
  /** Der Frame (bzw. die Datei) hat sich seit der angefragten Version geändert */
  outdated: boolean;
  node: { id: string; name: string; pageId: string | null } | null;
  title: string; description: string | null; status: ReviewStatus;
  requestedBy: { id: string; name: string } | null; requestedVia: string;
  dueAt: string | null; overdue: boolean; createdAt: string; decidedAt: string | null;
  reviewers: { id: string; name: string; decision: Decision | null; comment: string | null; decidedAt: string | null }[];
  /** Tickets in Jira bzw. Azure DevOps (über Webhooks dieser Formate angelegt) */
  issues: IssueRef[];
}

export interface CommentInput {
  body: string; threadId?: string | undefined; pageId?: string | undefined; nodeAddress?: string | undefined;
  x?: number | undefined; y?: number | undefined; mentions?: string[] | undefined;
  /** Versatz zur linken oberen Ecke der Ebene `nodeAddress` (Pin wandert mit ihr); fehlt er, wird er aus x/y berechnet */
  offsetX?: number | undefined; offsetY?: number | undefined;
  /** zuvor hochgeladene, noch nicht zugeordnete Anhänge (eigene, dieselbe Datei; Welle 13.3) */
  attachments?: string[] | undefined;
}

interface DevRow { file_id: string; node_id: string; status: DevStatus | null; status_version: number | null; code: CodeLink | null; note: string | null; updated_at: Date; updated_by: string | null; updated_via: string; user_name: string | null }

export interface RoundtripDeps {
  sql: Sql; files: FileStore; docs: DocumentService; access: Access; hub: EventHub; webhooks: Webhooks; mailer: Mailer;
  /** Glocke (Welle 11.5): dieselben Anlässe wie die E-Mails, unabhängig vom Mailversand */
  notifications?: Notifications | undefined;
  audit(p: Principal, e: AuditEntry): Promise<void>;
  /** Öffentliche Adresse für Links in Webhooks */
  baseUrl(): string;
  /** Kommentar als API-Objekt laden (aus den Datei-Routen) */
  loadComment(id: string): Promise<unknown>;
  /** Gespeicherter Stand für einzelne Knoten (große Dateien: nur deren Seitenpaket); fehlt = `docs.load` */
  savedFor?(fileId: string, nodeIds: string[]): Promise<MoqliDocument>;
  /** Live-Stand (Annotationen an Ebenen, die noch nicht gespeichert sind) */
  loadLive?(fileId: string): Promise<import("./documents.ts").LoadedDocument>;
  /** Ungespeicherten Live-Stand als Version festhalten (undefined: nichts zu speichern) */
  saveLive?(p: Principal, fileId: string, label: string): Promise<FileMeta | undefined>;
}

export class Roundtrip {
  constructor(private readonly d: RoundtripDeps) {}

  private fileInfo(meta: FileMeta) {
    return { id: meta.id, name: meta.name, version: meta.version, url: `${this.d.baseUrl()}/file/${meta.id}` };
  }

  /** Ereignis an Clients, Protokoll und Webhooks (`webhook: false`: z. B. automatische Stände, die sonst Kanäle fluten) */
  private async event(p: Principal, meta: FileMeta, orgId: string, event: WebhookEvent, data: Record<string, unknown>, audit: string, webhook = true) {
    this.d.hub.emit(meta.id, "roundtrip", { event, ...data });
    await this.d.audit(p, { orgId, action: audit, targetType: "file", targetId: meta.id, data });
    if (webhook) await this.d.webhooks.emit(meta.projectId, event, {
      file: this.fileInfo(meta),
      data: { ...data, by: p.user ? { id: p.user.id, name: p.user.name } : null, via: p.via },
    });
  }

  // ---- Versionen ----

  async uploadVersion(p: Principal, fileId: string, originalName: string, bytes: Uint8Array, label?: string) {
    const { orgId } = await this.d.access.requireFile(p, fileId, "write");
    const before = (await this.d.files.get(fileId))!;
    let meta: FileMeta;
    try {
      meta = await this.d.docs.importVersion(fileId, p.user?.id ?? null, originalName, bytes, label);
    } catch (e) {
      if ((e as { statusCode?: number }).statusCode) throw e;
      throw httpError(422, `${originalName}: Import fehlgeschlagen – ${(e as Error).message}`);
    }
    const changes = await this.d.docs.changes(meta, before.version, meta.version);
    await this.event(p, meta, orgId, "version.created", { version: meta.version, label: label ?? null, summary: changes.summary, frames: changes.frames.map((f) => ({ id: f.id, name: f.name, status: f.status, aspects: f.aspects })) }, "file.version_created");
    return { file: meta, changes };
  }

  /** Version aus einem in Moqli bearbeiteten Dokument (Live-Stand); Rechte prüft der Aufrufer. */
  async saveDocumentVersion(p: Principal, fileId: string, doc: MoqliDocument | LiveParts, label?: string, auto = false, checked = false) {
    // `checked`: Aufrufer hat die Berechtigung schon geprüft (Zusammenführen bei geschütztem Hauptstand)
    const { orgId } = checked ? (await this.d.access.fileRole(p, fileId))! : await this.d.access.requireFile(p, fileId, "write");
    const before = (await this.d.files.get(fileId))!;
    const meta = await this.d.docs.saveDocumentVersion(fileId, p.user?.id ?? null, doc, label, undefined, auto);
    const changes = await this.d.docs.changes(meta, before.version, meta.version);
    await this.event(p, meta, orgId, "version.created", { version: meta.version, label: label ?? null, ...(auto ? { auto } : {}), summary: changes.summary, frames: changes.frames.map((f) => ({ id: f.id, name: f.name, status: f.status, aspects: f.aspects })) }, "file.version_created", !auto);
    return { file: meta, changes, version: meta.version };
  }

  /** Frühere Version als neue Version wiederherstellen */
  async restoreVersion(p: Principal, fileId: string, version: number) {
    const { orgId } = await this.d.access.requireFile(p, fileId, "write");
    const before = (await this.d.files.get(fileId))!;
    const label = `Wiederhergestellt aus v${version}`;
    const meta = await this.d.docs.restoreVersion(fileId, p.user?.id ?? null, version, label);
    const changes = await this.d.docs.changes(meta, before.version, meta.version);
    await this.event(p, meta, orgId, "version.created", { version: meta.version, label, restoredFrom: version, summary: changes.summary, frames: changes.frames.map((f) => ({ id: f.id, name: f.name, status: f.status, aspects: f.aspects })) }, "file.version_created");
    return { file: meta, changes };
  }

  // ---- Dev-Status und Code-Links ----

  /** Welche der Dateien haben überhaupt Dev-Einträge (spart den Vergleich bei allen anderen) */
  async filesWithDevItems(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await this.d.sql.query<{ file_id: string }>("select distinct file_id from dev_items where file_id = any($1::uuid[])", [ids]);
    return new Set(rows.map((r) => r.file_id));
  }

  /**
   * Code-Links für die Code-Erzeugung je Komponenten-ID dieser Datei: eigene und die der Quelldateien eingebundener
   * Bibliotheken (Kopien tragen library.id = Quelldatei und behalten die ID bzw. nennen sie im Schlüssel). Eigene gehen vor.
   */
  async codeLinks(meta: FileMeta, doc: MoqliDocument): Promise<Record<string, CodeLink>> {
    const copies = Object.values(doc.nodes).filter((n) => (n.type === "component" || n.type === "component-set") && n.library?.id && n.library.id !== meta.id);
    const files = [meta.id, ...new Set(copies.map((n) => n.library!.id))];
    const rows = await this.d.sql.query<{ file_id: string; node_id: string; code: CodeLink }>(
      `select file_id, node_id, code from dev_items where file_id = any($1::uuid[]) and (code->>'component' is not null or code ? 'snippets')`, [files]);
    const at = new Map(rows.map((r) => [`${r.file_id} ${r.node_id}`, r.code]));
    const out: Record<string, CodeLink> = {};
    for (const n of copies) {
      const lib = n.library!;
      const code = at.get(`${lib.id} ${n.id}`) ?? at.get(`${lib.id} ${lib.key.slice(lib.key.lastIndexOf(":") + 1)}`) ?? at.get(`${lib.id} ${lib.key}`);
      if (code) out[n.id] = code;
    }
    for (const r of rows) if (r.file_id === meta.id) out[r.node_id] = r.code;
    return out;
  }

  async devItems(meta: FileMeta, opts: { status?: DevStatus | "changed" | undefined } = {}): Promise<DevItem[]> {
    const rows = await this.d.sql.query<DevRow>(
      `select d.*, u.name as user_name from dev_items d left join users u on u.id = d.updated_by where d.file_id = $1 order by d.updated_at desc`, [meta.id]);
    if (!rows.length) return [];
    const cur = await this.d.docs.digest(meta.id, meta.version, meta.version);
    const digests = new Map<number, Digest>();
    const changedCache = new Map<number, ReturnType<typeof changedNodeIds>>();
    const out: DevItem[] = [];
    for (const r of rows) {
      let changedSince = false;
      const v = r.status_version;
      if (r.status && v && v < meta.version) {
        if (!digests.has(v)) {
          const old = await this.d.docs.digest(meta.id, v, meta.version).catch(() => undefined);
          if (old) { digests.set(v, old); changedCache.set(v, changedNodeIds(old, cur)); }
        }
        const old = digests.get(v);
        changedSince = old ? nodeChanged(old, cur, r.node_id, changedCache.get(v)) : true;
      }
      const p = cur.nodes[r.node_id];
      out.push({
        fileId: meta.id, nodeId: r.node_id, name: p?.n ?? "(gelöscht)", type: p?.t ?? "unknown", pageId: p?.pg ?? null, pageName: p?.pg ? cur.nodes[p.pg]?.n ?? null : null,
        status: r.status, statusVersion: v, currentVersion: meta.version, changedSince,
        code: r.code, note: r.note, updatedAt: new Date(r.updated_at).toISOString(),
        updatedBy: r.updated_by ? { id: r.updated_by, name: r.user_name ?? "" } : null, updatedVia: r.updated_via,
      });
    }
    if (opts.status === "changed") return out.filter((i) => i.changedSince);
    return opts.status ? out.filter((i) => i.status === opts.status) : out;
  }

  /** Setzt Status, Notiz und/oder Code-Link eines Knotens (Frame, Komponente, …). `null` entfernt. */
  /** `system`: Moqli selbst (z. B. gemergter MR aus dem Repository), ohne Rechteprüfung */
  async setDev(p: Principal, fileId: string, nodeId: string, patch: { status?: DevStatus | null | undefined; code?: CodeLink | null | undefined; note?: string | null | undefined }, opts: { system?: boolean } = {}) {
    const f = opts.system ? await this.d.access.fileRole(p, fileId) : await this.d.access.requireFile(p, fileId, "develop");
    if (!f) throw httpError(404, "Datei nicht gefunden");
    const { orgId } = f;
    const meta = (await this.d.files.get(fileId))!;
    const cur = await this.d.docs.digest(fileId, meta.version, meta.version);
    if (!cur.nodes[nodeId]) {
      // nur im Live-Stand (noch nicht gespeichert)? Dann klar sagen, was zu tun ist
      const live = this.d.loadLive ? await this.d.loadLive(fileId).catch(() => undefined) : undefined;
      if (live?.document.nodes[nodeId]) throw httpError(409, `Knoten ${nodeId} ist noch nicht als Version gespeichert (Version ${meta.version} ist älter) – erst speichern (im Editor oder per save_version), dann verknüpfen.`);
      throw httpError(404, `Knoten ${nodeId} gibt es in Version ${meta.version} nicht (Adressen in Instanzen werden nicht unterstützt – den Frame oder die Komponente wählen)`);
    }
    const old = await this.d.sql.one<DevRow>("select * from dev_items where file_id = $1 and node_id = $2", [fileId, nodeId]);
    const status = patch.status === undefined ? old?.status ?? null : patch.status;
    // Regelwerk: Freigabe für die Entwicklung prüfen (sperrt bei „block“ und Fehlern mit 409)
    const rules = patch.status === "ready" && !opts.system && this.readyCheck ? await this.readyCheck(fileId, f.projectId, nodeId) : undefined;
    // Statuswechsel oder erneutes Setzen merkt sich die Version (Grundlage für „geändert seit“)
    const statusVersion = patch.status !== undefined ? (status ? meta.version : null) : old?.status_version ?? null;
    const code = patch.code === undefined ? old?.code ?? null : patch.code && Object.values(patch.code).some(Boolean) ? patch.code : null;
    const note = patch.note === undefined ? old?.note ?? null : patch.note;
    if (!status && !code && !note) {
      await this.d.sql.query("delete from dev_items where file_id = $1 and node_id = $2", [fileId, nodeId]);
    } else {
      await this.d.sql.query(
        `insert into dev_items (file_id, node_id, status, status_version, code, note, updated_by, updated_via, updated_at) values ($1, $2, $3, $4, $5, $6, $7, $8, now())
         on conflict (file_id, node_id) do update set status = $3, status_version = $4, code = $5, note = $6, updated_by = $7, updated_via = $8, updated_at = now()`,
        [fileId, nodeId, status, statusVersion, code ? JSON.stringify(code) : null, note, p.user?.id ?? null, p.via]);
    }
    const node = { id: nodeId, name: cur.nodes[nodeId]!.n, type: cur.nodes[nodeId]!.t };
    if (patch.status !== undefined && patch.status !== old?.status) {
      await this.event(p, meta, orgId, "dev_status.changed", { node, status, previous: old?.status ?? null, note }, "dev.status_changed");
    }
    if (patch.code !== undefined && JSON.stringify(code) !== JSON.stringify(old?.code ?? null)) {
      await this.event(p, meta, orgId, "code.linked", { node, code }, "dev.code_linked");
    }
    const item = (await this.devItems(meta)).find((i) => i.nodeId === nodeId) ?? null;
    return item && rules && (rules.issues.length || rules.coverage) ? { ...item, rules } : item;
  }

  /** Prüfung durch das Regelwerk vor „Bereit für Entwicklung“ (gesetzt beim Start, siehe DesignRulesService.checkReady) */
  readyCheck?: (fileId: string, projectId: string, nodeId: string) => Promise<{ gate: "warn" | "block"; errors: number; warnings: number; issues: LintIssue[]; coverage?: { score: number; min: number } } | undefined>;

  // ---- Barrierefreiheits-Annotationen ----

  async a11y(fileId: string): Promise<A11yItem[]> {
    const rows = await this.d.sql.query<{ address: string; data: A11yAnnotation; updated_at: Date; updated_by: string | null; updated_via: string; user_name: string | null }>(
      "select a.*, u.name as user_name from a11y_annotations a left join users u on u.id = a.updated_by where a.file_id = $1 order by a.address", [fileId]);
    return rows.map((r) => ({ address: r.address, ...r.data, updatedAt: new Date(r.updated_at).toISOString(), updatedBy: r.updated_by ? { id: r.updated_by, name: r.user_name ?? "" } : null, updatedVia: r.updated_via }));
  }

  /** Setzt die Annotation einer Ebene (auch innerhalb von Instanzen); null oder leer entfernt sie. */
  async setA11y(p: Principal, fileId: string, address: string, data: A11yAnnotation | null) {
    const { orgId } = await this.d.access.requireFile(p, fileId, "develop");
    const d = this.d.loadLive ? await this.d.loadLive(fileId) : await this.d.docs.load(fileId);
    const r = findByAddress(d.document, address, d.children);
    if (!r) throw httpError(404, `Ebene ${address} gibt es nicht`);
    const clean = data ? Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== "" && v !== false)) as A11yAnnotation : null;
    if (!clean || !Object.keys(clean).length) {
      await this.d.sql.query("delete from a11y_annotations where file_id = $1 and address = $2", [fileId, address]);
    } else {
      await this.d.sql.query(
        `insert into a11y_annotations (file_id, address, data, updated_by, updated_via, updated_at) values ($1, $2, $3, $4, $5, now())
         on conflict (file_id, address) do update set data = $3, updated_by = $4, updated_via = $5, updated_at = now()`,
        [fileId, address, JSON.stringify(clean), p.user?.id ?? null, p.via]);
    }
    this.d.hub.emit(fileId, "roundtrip", { event: "a11y.changed", address });
    await this.d.audit(p, { orgId, action: "a11y.annotated", targetType: "file", targetId: fileId, data: { address, name: r.node.name, annotation: clean } });
    return (await this.a11y(fileId)).find((i) => i.address === address) ?? null;
  }

  // ---- Annotationen und Maße ----

  async annotations(fileId: string, opts: { address?: string | undefined } = {}): Promise<Annotation[]> {
    const rows = await this.d.sql.query<{ id: string; file_id: string; address: string; text: string; properties: string[]; measure_to: string | null; category: string | null; origin: string | null; created_by: string | null; created_via: string; created_at: Date; updated_at: Date; user_name: string | null }>(
      "select a.*, u.name as user_name from annotations a left join users u on u.id = a.created_by where a.file_id = $1 order by a.created_at", [fileId]);
    if (!rows.length) return [];
    const d = await this.d.docs.load(fileId);
    const r2 = (v: number) => Math.round(v * 100) / 100;
    return rows
      .filter((r) => !opts.address || r.address === opts.address || r.address.startsWith(`${opts.address};`) || r.measure_to === opts.address)
      .map((r) => {
        const node = findByAddress(d.document, r.address, d.children)?.node;
        const to = r.measure_to ? findByAddress(d.document, r.measure_to, d.children)?.node : undefined;
        let values: Annotation["values"] = [];
        if (r.measure_to && node && to) {
          const a = boundsOfAddress(d.document, r.address, d.children), b = boundsOfAddress(d.document, r.measure_to, d.children);
          if (a && b) values = measure(a, b).map((m) => ({ axis: m.axis, value: r2(m.value) }));
        }
        return {
          id: r.id, fileId: r.file_id, kind: r.measure_to ? "measure" as const : "note" as const,
          address: r.address, name: node?.name ?? null, text: r.text,
          properties: node ? annotationValues(d.document, node, r.properties) : Object.fromEntries(r.properties.map((p) => [p, "–"])),
          measureTo: r.measure_to ? { address: r.measure_to, name: to?.name ?? null } : null,
          values, missing: !node || (!!r.measure_to && !to),
          category: categoryOf(d.document, r.category),
          origin: r.origin ?? null,
          createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(),
          createdBy: r.created_by ? { id: r.created_by, name: r.user_name ?? "" } : null, createdVia: r.created_via,
        };
      });
  }

  /** Notiz (text und/oder properties) oder Maß (measureTo) anlegen. Braucht Rolle „Entwickeln“. */
  async createAnnotation(p: Principal, fileId: string, input: AnnotationInput) {
    const { orgId } = await this.d.access.requireFile(p, fileId, "develop");
    const d = await this.d.docs.load(fileId);
    const node = findByAddress(d.document, input.address, d.children)?.node;
    if (!node) throw httpError(404, `Ebene ${input.address} gibt es in Version ${d.meta.version} nicht`);
    if (input.measureTo) {
      if (input.measureTo === input.address) throw httpError(400, "Ein Maß braucht zwei verschiedene Ebenen");
      if (!findByAddress(d.document, input.measureTo, d.children)) throw httpError(404, `Ebene ${input.measureTo} gibt es in Version ${d.meta.version} nicht`);
    } else if (!input.text?.trim() && !input.properties?.length) throw httpError(400, "Notiz braucht Text oder angeheftete Eigenschaften");
    const id = randomUUID();
    await this.d.sql.query(
      "insert into annotations (id, file_id, address, text, properties, measure_to, created_by, created_via, category) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      [id, fileId, input.address, input.text?.trim() ?? "", [...new Set(input.properties ?? [])], input.measureTo ?? null, p.user?.id ?? null, p.via, input.category || null]);
    this.d.hub.emit(fileId, "roundtrip", { event: "annotation.changed", id });
    await this.d.audit(p, { orgId, action: "annotation.created", targetType: "file", targetId: fileId, data: { id, address: input.address, name: node.name, measureTo: input.measureTo ?? null } });
    return (await this.annotations(fileId)).find((a) => a.id === id)!;
  }

  private async annotationRow(id: string, fileId?: string) {
    const [r] = await this.d.sql.query<{ file_id: string; created_by: string | null }>("select file_id, created_by from annotations where id = $1", [id]);
    if (!r || (fileId && r.file_id !== fileId)) throw httpError(404, "Annotation nicht gefunden");
    return r;
  }

  async updateAnnotation(p: Principal, id: string, patch: { text?: string | undefined; properties?: string[] | undefined; category?: string | null | undefined }) {
    const r = await this.annotationRow(id);
    const { orgId } = await this.d.access.requireFile(p, r.file_id, "develop");
    // Kategorie: undefined = unverändert, null bzw. "" = ohne Kategorie
    await this.d.sql.query("update annotations set text = coalesce($2, text), properties = coalesce($3, properties), category = case when $4::boolean then $5 else category end, updated_at = now() where id = $1",
      [id, patch.text?.trim() ?? null, patch.properties ? [...new Set(patch.properties)] : null, patch.category !== undefined, patch.category || null]);
    this.d.hub.emit(r.file_id, "roundtrip", { event: "annotation.changed", id });
    await this.d.audit(p, { orgId, action: "annotation.updated", targetType: "file", targetId: r.file_id, data: { id } });
    return (await this.annotations(r.file_id)).find((a) => a.id === id)!;
  }

  async deleteAnnotation(p: Principal, id: string, fileId?: string) {
    const r = await this.annotationRow(id, fileId);
    const { orgId } = await this.d.access.requireFile(p, r.file_id, "develop");
    await this.d.sql.query("delete from annotations where id = $1", [id]);
    this.d.hub.emit(r.file_id, "roundtrip", { event: "annotation.changed", id });
    await this.d.audit(p, { orgId, action: "annotation.deleted", targetType: "file", targetId: r.file_id, data: { id } });
    return { deleted: true };
  }

  // ---- Freigaben ----

  async reviews(fileId: string, opts: { status?: ReviewStatus | undefined; id?: string } = {}): Promise<Review[]> {
    const meta = await this.d.files.get(fileId);
    if (!meta) return [];
    const rows = await this.d.sql.query<ReviewRow>(
      `select r.*, u.name as requester_name from reviews r left join users u on u.id = r.requested_by
       where r.file_id = $1 ${opts.id ? "and r.id = $2" : ""} order by r.created_at desc`, opts.id ? [fileId, opts.id] : [fileId]);
    if (!rows.length) return [];
    const reviewers = await this.d.sql.query<{ review_id: string; user_id: string; name: string; decision: Decision | null; comment: string | null; decided_at: Date | null }>(
      `select rr.*, u.name from review_reviewers rr join users u on u.id = rr.user_id where rr.review_id = any($1::uuid[]) order by u.name`, [rows.map((r) => r.id)]);
    const cur = await this.d.docs.digest(fileId, meta.version, meta.version);
    const issues = await reviewIssues(this.d.sql, rows.map((r) => r.id));
    const digests = new Map<number, Digest | undefined>();
    const out: Review[] = [];
    for (const r of rows) {
      let outdated = r.version < meta.version;
      if (outdated && r.node_id) {
        if (!digests.has(r.version)) digests.set(r.version, await this.d.docs.digest(fileId, r.version, meta.version).catch(() => undefined));
        const old = digests.get(r.version);
        outdated = old ? nodeChanged(old, cur, r.node_id) : true;
      }
      const due = r.due_at ? new Date(r.due_at) : null;
      out.push({
        id: r.id, fileId, version: r.version, currentVersion: meta.version, outdated,
        node: r.node_id ? { id: r.node_id, name: cur.nodes[r.node_id]?.n ?? "(gelöscht)", pageId: cur.nodes[r.node_id]?.pg ?? null } : null,
        title: r.title, description: r.description, status: r.status,
        requestedBy: r.requested_by ? { id: r.requested_by, name: r.requester_name ?? "" } : null, requestedVia: r.requested_via,
        dueAt: due?.toISOString() ?? null, overdue: !!due && r.status === "open" && due.getTime() < Date.now(),
        createdAt: new Date(r.created_at).toISOString(), decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
        reviewers: reviewers.filter((x) => x.review_id === r.id).map((x) => ({ id: x.user_id, name: x.name, decision: x.decision, comment: x.comment, decidedAt: x.decided_at ? new Date(x.decided_at).toISOString() : null })),
        issues: issues.get(r.id) ?? [],
      });
    }
    return opts.status ? out.filter((r) => r.status === opts.status) : out;
  }

  /** Freigabe anfordern – für die ganze Version oder einen Frame. Braucht Rolle „Bearbeiten“. */
  async requestReview(p: Principal, fileId: string, b: { nodeId?: string | undefined; title: string; description?: string | undefined; reviewers: string[]; dueAt?: string | undefined }) {
    const { orgId } = await this.d.access.requireFile(p, fileId, "write");
    let meta = (await this.d.files.get(fileId))!;
    if (b.nodeId) {
      let cur = await this.d.docs.digest(fileId, meta.version, meta.version);
      // Ebene bisher nur im Live-Stand (gerade gezeichnet): Stand jetzt als Version speichern, damit die Freigabe ihn festhält
      if (!cur.nodes[b.nodeId] && this.d.saveLive) {
        const saved = await this.d.saveLive(p, fileId, `Stand für Freigabe „${b.title}“`);
        if (saved) { meta = saved; cur = await this.d.docs.digest(fileId, meta.version, meta.version); }
      }
      if (!cur.nodes[b.nodeId]) throw httpError(404, `Knoten ${b.nodeId} gibt es in Version ${meta.version} nicht`);
    }
    const users = await this.d.sql.query<{ id: string; email: string; name: string; is_admin: boolean; disabled: boolean }>(
      "select id, email, name, is_admin, disabled from users where id = any($1::uuid[]) and not disabled", [[...new Set(b.reviewers)]]);
    const allowed: typeof users = [];
    for (const u of users) {
      const r = await this.d.access.fileRole({ user: { id: u.id, email: u.email, name: u.name, isAdmin: u.is_admin, disabled: u.disabled }, via: "session" }, fileId);
      if (roleAllows(r?.role, "read")) allowed.push(u);
    }
    if (!allowed.length) throw httpError(400, "Mindestens eine prüfende Person mit Zugriff auf die Datei angeben");
    const id = randomUUID();
    await this.d.sql.tx(async (sql) => {
      await sql.query(`insert into reviews (id, file_id, version, node_id, title, description, requested_by, requested_via, due_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [id, fileId, meta.version, b.nodeId ?? null, b.title, b.description ?? null, p.user?.id ?? null, p.via, b.dueAt ?? null]);
      for (const u of allowed) await sql.query("insert into review_reviewers (review_id, user_id) values ($1, $2)", [id, u.id]);
    });
    const review = (await this.reviews(fileId, { id }))[0]!;
    await this.event(p, meta, orgId, "review.requested", { review }, "review.requested");
    void this.d.notifications?.add(allowed.map((u) => u.id), p.user?.id, { kind: "review", title: `${p.user?.name ?? "Jemand"} bittet um Freigabe: ${b.title}`, body: review.node ? `„${review.node.name}“ in „${meta.name}“` : `in „${meta.name}“`,
      link: `/file/${fileId}${b.nodeId ? `?node=${encodeURIComponent(b.nodeId)}` : ""}`, fileId, actorId: p.user?.id });
    this.d.mailer.notify(allowed.map((u) => u.id), p.user?.id, `Freigabe angefordert: ${b.title}`,
      [`${p.user?.name ?? "Jemand"} bittet dich um eine Freigabe in „${meta.name}“${review.node ? ` für „${review.node.name}“` : ""}.`, ...(b.description ? [b.description] : []), ...(b.dueAt ? [`Frist: ${new Date(b.dueAt).toLocaleDateString("de-DE")}`] : [])],
      `/file/${fileId}${b.nodeId ? `?node=${encodeURIComponent(b.nodeId)}` : ""}`, "Prüfen",
      // Frist als Kalendereintrag (Outlook zeigt ihn direkt an)
      b.dueAt ? { ics: dueDateEvent({ uid: `review-${id}`, title: `Freigabe fällig: ${b.title}`, due: b.dueAt, description: `Freigabe in „${meta.name}“`, url: `${this.d.mailer.baseUrl}/file/${fileId}` }) } : undefined);
    return review;
  }

  /** Entscheidung einer prüfenden Person; der Gesamtstatus ergibt sich aus allen Entscheidungen. */
  async decideReview(p: Principal, reviewId: string, decision: Decision, comment?: string) {
    if (!p.user) throw httpError(401, "Anmeldung erforderlich");
    const r = await this.d.sql.one<{ file_id: string; status: ReviewStatus }>("select file_id, status from reviews where id = $1", [reviewId]);
    if (!r) throw httpError(404, "Freigabe nicht gefunden");
    const { orgId } = await this.d.access.requireFile(p, r.file_id, "read");
    if (r.status === "cancelled") throw httpError(409, "Die Freigabe wurde zurückgezogen");
    const mine = await this.d.sql.one("select 1 from review_reviewers where review_id = $1 and user_id = $2", [reviewId, p.user.id]);
    if (!mine) throw httpError(403, "Du bist für diese Freigabe nicht als prüfende Person eingetragen");
    await this.d.sql.query("update review_reviewers set decision = $3, comment = $4, decided_at = now() where review_id = $1 and user_id = $2", [reviewId, p.user.id, decision, comment ?? null]);
    const all = await this.d.sql.query<{ decision: Decision | null }>("select decision from review_reviewers where review_id = $1", [reviewId]);
    const status: ReviewStatus = all.some((x) => x.decision === "changes_requested") ? "changes_requested" : all.every((x) => x.decision === "approved") ? "approved" : "open";
    await this.d.sql.query(`update reviews set status = $2, decided_at = ${status === "open" ? "null" : "now()"} where id = $1`, [reviewId, status]);
    const meta = (await this.d.files.get(r.file_id))!;
    const review = (await this.reviews(r.file_id, { id: reviewId }))[0]!;
    if (status !== r.status) {
      await this.event(p, meta, orgId, "review.decided", { review, decision, comment: comment ?? null }, "review.decided");
      if (review.requestedBy && status !== "open") {
        void this.d.notifications?.add([review.requestedBy.id], p.user.id, { kind: "review", title: `${p.user.name} hat „${review.title}“ ${status === "approved" ? "freigegeben" : "mit Änderungswünschen zurückgegeben"}`,
          body: comment ? `„${comment}“` : `in „${meta.name}“`, link: `/file/${r.file_id}${review.node ? `?node=${encodeURIComponent(review.node.id)}` : ""}`, fileId: r.file_id, actorId: p.user.id });
        this.d.mailer.notify([review.requestedBy.id], p.user.id, `${status === "approved" ? "Freigegeben" : "Änderungen gewünscht"}: ${review.title}`,
          [`${p.user.name} hat „${review.title}“ in „${meta.name}“ ${status === "approved" ? "freigegeben" : "mit Änderungswünschen zurückgegeben"}.`, ...(comment ? [`„${comment}“`] : [])],
          `/file/${r.file_id}${review.node ? `?node=${encodeURIComponent(review.node.id)}` : ""}`);
      }
    }
    else this.d.hub.emit(r.file_id, "roundtrip", { event: "review.updated", reviewId });
    return review;
  }

  async cancelReview(p: Principal, reviewId: string) {
    const r = await this.d.sql.one<{ file_id: string; requested_by: string | null }>("select file_id, requested_by from reviews where id = $1", [reviewId]);
    if (!r) throw httpError(404, "Freigabe nicht gefunden");
    const { orgId } = await this.d.access.requireFile(p, r.file_id, r.requested_by && r.requested_by === p.user?.id ? "write" : "manage");
    await this.d.sql.query("update reviews set status = 'cancelled', decided_at = now() where id = $1", [reviewId]);
    this.d.hub.emit(r.file_id, "roundtrip", { event: "review.updated", reviewId });
    const meta = (await this.d.files.get(r.file_id))!;
    const review = (await this.reviews(r.file_id, { id: reviewId }))[0]!;
    await this.event(p, meta, orgId, "review.cancelled", { reviewId, review }, "review.cancelled");
    void this.d.notifications?.add(review.reviewers.filter((x) => !x.decision).map((x) => x.id), p.user?.id, { kind: "review", title: `Freigabe zurückgezogen: ${review.title}`, body: `in „${meta.name}“ – du musst nichts mehr tun`, link: `/file/${r.file_id}`, fileId: r.file_id, actorId: p.user?.id });
    this.d.mailer.notify(review.reviewers.filter((x) => !x.decision).map((x) => x.id), p.user?.id, `Freigabe zurückgezogen: ${review.title}`,
      [`${p.user?.name ?? "Jemand"} hat die Freigabe „${review.title}“ in „${meta.name}“ zurückgezogen. Du musst nichts mehr tun.`], `/file/${r.file_id}`);
    return review;
  }

  /**
   * Erinnerung an prüfende Personen, die noch nicht entschieden haben, wenn die Frist in den nächsten 24 Stunden
   * endet (einmal je Freigabe). Läuft regelmäßig im Hintergrund; liefert die Zahl der erinnerten Freigaben.
   */
  async remindDueReviews(now = new Date()): Promise<number> {
    const rows = await this.d.sql.query<{ id: string; file_id: string; title: string; due_at: Date; file_name: string; node_id: string | null }>(
      `update reviews r set reminded_at = $1 from files f
       where f.id = r.file_id and r.status = 'open' and r.reminded_at is null and r.due_at is not null and r.due_at <= $1::timestamptz + interval '24 hours'
       returning r.id, r.file_id, r.title, r.due_at, f.name as file_name, r.node_id`, [now]);
    for (const r of rows) {
      const open = await this.d.sql.query<{ user_id: string }>("select user_id from review_reviewers where review_id = $1 and decision is null", [r.id]);
      const overdue = new Date(r.due_at).getTime() < now.getTime();
      void this.d.notifications?.add(open.map((x) => x.user_id), undefined, { kind: "review", title: `${overdue ? "Überfällig" : "Erinnerung"}: Freigabe „${r.title}“`, body: `in „${r.file_name}“, fällig am ${new Date(r.due_at).toLocaleDateString("de-DE")}`,
        link: `/file/${r.file_id}${r.node_id ? `?node=${encodeURIComponent(r.node_id)}` : ""}`, fileId: r.file_id });
      this.d.mailer.notify(open.map((x) => x.user_id), undefined, `${overdue ? "Überfällig" : "Erinnerung"}: Freigabe „${r.title}“`,
        [`Die Freigabe „${r.title}“ in „${r.file_name}“ ${overdue ? "war" : "ist"} bis ${new Date(r.due_at).toLocaleDateString("de-DE")} fällig und wartet noch auf deine Entscheidung.`],
        `/file/${r.file_id}${r.node_id ? `?node=${encodeURIComponent(r.node_id)}` : ""}`, "Prüfen");
    }
    return rows.length;
  }

  /** Personen-IDs zu E-Mail-Adressen oder IDs (für Agenten, die Prüfende per E-Mail nennen) */
  async resolveUsers(refs: string[]): Promise<string[]> {
    const ids = refs.filter((r) => /^[0-9a-f-]{36}$/i.test(r));
    const emails = refs.filter((r) => r.includes("@")).map((e) => e.toLowerCase());
    const rows = emails.length ? await this.d.sql.query<{ id: string }>("select id from users where lower(email) = any($1::text[]) and not disabled", [emails]) : [];
    return [...new Set([...ids, ...rows.map((r) => r.id)])];
  }

  /** Offene Freigaben, in denen die Person noch entscheiden muss (für „Meine Aufgaben“). */
  async myOpenReviews(userId: string) {
    const rows = await this.d.sql.query<{ id: string; file_id: string; file_name: string; title: string; due_at: Date | null; created_at: Date; requester: string | null; node_id: string | null }>(
      `select r.id, r.file_id, f.name as file_name, r.title, r.due_at, r.created_at, u.name as requester, r.node_id
       from review_reviewers rr join reviews r on r.id = rr.review_id join files f on f.id = r.file_id left join users u on u.id = r.requested_by
       where rr.user_id = $1 and rr.decision is null and r.status = 'open' order by coalesce(r.due_at, r.created_at)`, [userId]);
    return rows.map((r) => ({ id: r.id, fileId: r.file_id, fileName: r.file_name, title: r.title, nodeId: r.node_id, requestedBy: r.requester, dueAt: r.due_at ? new Date(r.due_at).toISOString() : null, createdAt: new Date(r.created_at).toISOString() }));
  }

  // ---- Kommentare ----

  /** `agent`: Antwort eines automatisch gestarteten KI-Agenten (erscheint mit dessen Namen, löst keine Agenten aus) */
  async createComment(p: Principal, fileId: string, b: CommentInput, agent?: { id: string; name: string }) {
    const { orgId } = await this.d.access.requireFile(p, fileId, "comment");
    if (!p.user) throw httpError(401, "Anmeldung erforderlich");
    let { pageId, x, y } = b;
    let offsetX: number | null = null, offsetY: number | null = null;
    if (b.threadId) {
      const root = await this.d.sql.one<{ file_id: string; thread_id: string | null }>("select file_id, thread_id from comments where id = $1", [b.threadId]);
      if (!root || root.file_id !== fileId || root.thread_id) throw httpError(400, "Unbekannter Kommentarfaden");
    } else {
      // An der Ebene verankern (commentanchor.ts); Agenten nennen oft nur die Ebene – Seite und Position ergeben sich daraus
      const doc = !needsDocument(b) ? undefined
        : this.d.savedFor ? await this.d.savedFor(fileId, [b.nodeAddress!]) : (await this.d.docs.load(fileId)).document;
      ({ pageId, x, y, offsetX, offsetY } = placeComment(doc, b));
    }
    if (!b.threadId && (!pageId || x === undefined || y === undefined)) throw httpError(400, "Ein neuer Kommentar braucht Seite und Position oder eine Ebene.");

    // Erwähnungen nur für Personen mit Lesezugriff
    const mentions: string[] = [];
    if (b.mentions?.length) {
      const users = await this.d.sql.query<{ id: string; email: string; name: string; is_admin: boolean; disabled: boolean }>(
        "select id, email, name, is_admin, disabled from users where id = any($1::uuid[])", [b.mentions]);
      for (const u of users) {
        const r = await this.d.access.fileRole({ user: { id: u.id, email: u.email, name: u.name, isAdmin: u.is_admin, disabled: u.disabled }, via: "session" }, fileId);
        if (roleAllows(r?.role, "read")) mentions.push(u.id);
      }
    }
    const id = randomUUID();
    const via = p.via === "token" || agent ? "agent" : null;
    await this.d.sql.tx(async (sql) => {
      await sql.query(`insert into comments (id, file_id, thread_id, author_id, body, page_id, node_address, x, y, offset_x, offset_y, via, agent_id, agent_name) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [id, fileId, b.threadId ?? null, p.user!.id, b.body, b.threadId ? null : pageId, b.threadId ? null : b.nodeAddress ?? null, b.threadId ? null : x, b.threadId ? null : y, offsetX, offsetY, via, agent?.id ?? null, agent?.name ?? null]);
      for (const m of mentions) await sql.query("insert into comment_mentions (comment_id, user_id) values ($1, $2) on conflict do nothing", [id, m]);
      if (b.attachments?.length) {
        const ids = [...new Set(b.attachments)];
        const linked = await sql.query<{ id: string }>("update comment_attachments set comment_id = $1 where id = any($2::uuid[]) and file_id = $3 and uploaded_by = $4 and comment_id is null returning id", [id, ids, fileId, p.user!.id]);
        if (linked.length !== ids.length) throw httpError(400, "Unbekannter oder bereits verwendeter Anhang");
      }
      // Antwort auf einen erledigten Faden öffnet ihn wieder
      if (b.threadId) await sql.query("update comments set resolved_at = null, resolved_by = null where id = $1", [b.threadId]);
    });
    const c = await this.d.loadComment(id);
    this.d.hub.emit(fileId, "comment", { type: "created", comment: c });
    const meta = (await this.d.files.get(fileId))!;
    await this.d.audit(p, { orgId, action: "comment.created", targetType: "file", targetId: fileId, data: { commentId: id, mentions: mentions.length } });
    await this.d.webhooks.emit(meta.projectId, "comment.created", { file: this.fileInfo(meta), data: { comment: c, by: { id: p.user.id, name: p.user.name }, via: p.via } });
    // E-Mail: Erwähnte Personen; bei Antworten alle anderen Beteiligten des Fadens
    const thread = b.threadId ?? id;
    const link = `/file/${fileId}?comment=${thread}`;
    const excerpt = b.body.length > 500 ? `${b.body.slice(0, 500)} …` : b.body;
    // Antwortet ein Agent im Namen einer Person, bekommt auch diese Person die Benachrichtigung
    const who = agent ? `Agent „${agent.name}“` : p.user.name, sender = agent ? undefined : p.user.id;
    this.d.mailer.notify(mentions, sender, `${who} hat dich in „${meta.name}“ erwähnt`, [`${who} schreibt:`, excerpt], link, "Kommentar öffnen");
    const short = b.body.length > 200 ? `${b.body.slice(0, 200)} …` : b.body;
    await this.d.notifications?.add(mentions, sender, { kind: "mention", title: `${who} hat dich in „${meta.name}“ erwähnt`, body: short, link, fileId, actorId: agent ? undefined : p.user.id });
    if (b.threadId) {
      const part = await this.d.sql.query<{ author_id: string }>("select distinct author_id from comments where (id = $1 or thread_id = $1) and author_id is not null", [b.threadId]);
      await this.d.notifications?.add(part.map((x) => x.author_id).filter((x) => !mentions.includes(x)), sender, { kind: "reply", title: `${who} hat in „${meta.name}“ geantwortet`, body: short, link, fileId, actorId: agent ? undefined : p.user.id });
      this.d.mailer.notify(part.map((x) => x.author_id).filter((x) => !mentions.includes(x)), sender, `Neue Antwort in „${meta.name}“`, [`${who} antwortet:`, excerpt], link, "Faden öffnen");
    }
    return c;
  }
}
