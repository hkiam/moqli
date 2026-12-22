/**
 * Abgeleitete Anwendungen („4 Branchenclient“ aus „3 ECM-Client“): Eine Ableitung ist eine eigenständige Datei mit
 * gemerkter Herkunft – wie ein dauerhafter Branch, der nie zurückgeführt wird. Sie weicht gezielt ab und holt
 * Änderungen der Basis per Drei-Wege-Abgleich nach: was nur die Basis geändert hat, kommt an; eigene Abweichungen
 * bleiben; wo beide dieselbe Stelle geändert haben, entscheidet man je Konflikt (Ableitung behalten / Basis
 * übernehmen). Der Stand der Basis beim letzten Abgleich liegt neben der Datei (`files/<id>/derived-base.json.gz`).
 *
 * Ganze Projekte lassen sich ableiten: neues Projekt mit Verweis auf das Elternprojekt, Rechte, Standardrolle,
 * Regeln und (optional) Repository-Verbindung werden übernommen, jede Datei wird als Ableitung angelegt.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { applyDocument, diffDocuments, mergeDocuments, migrateDocument, type DocDiff, type MoqliDocument, type Side } from "@moqli/model";
import { httpError, roleAllows, type Access, type Principal } from "./access.ts";
import type { Sql } from "./db.ts";
import type { DocumentService } from "./documents.ts";
import type { EventHub } from "./events.ts";
import { gzipDocument, liveSnapshot } from "./livecopy.ts";
import type { LiveDocs } from "./livedoc.ts";
import { documentScope } from "./scopedchange.ts";
import type { AuditEntry } from "./services.ts";
import type { FileStore } from "./storage.ts";

export interface Derivation {
  fileId: string; name: string;
  baseId: string | null; baseName: string;
  /** Version der Basis beim letzten Abgleich */
  baseVersion: number;
  /** heutige Version der Basis (null: gelöscht oder nicht sichtbar) */
  baseCurrentVersion: number | null;
  /** Basis hat seit dem Abgleich neue Versionen oder ungespeicherte Änderungen */
  baseChanged: boolean;
  syncedAt: string; createdAt: string; createdBy: { id: string; name: string } | null;
}

/** Seiten im Abgleich: Ableitung behalten oder Basis übernehmen */
export type DerivedSide = "derived" | "base";

export interface DerivedPreview {
  derivation: Derivation;
  /** Änderungen der Basis seit dem letzten Abgleich */
  baseChanges: DocDiff;
  /** eigene Abweichungen der Ableitung von der Basis (Stand des letzten Abgleichs) */
  deviations: DocDiff;
  conflicts: { key: string; name: string; label: string; derived: unknown; base: unknown; resolution?: DerivedSide }[];
  /** was der Abgleich in der Ableitung ändern würde */
  result: DocDiff;
}

interface Row { file_id: string; base_id: string | null; base_name: string; base_version: number; synced_at: Date; created_at: Date; created_by: string | null; creator: string | null; name: string; cur_version: number | null; cur_deleted: Date | null; base_seen: Date | null; live_last: Date | null }

const SELECT = `select d.*, f.name, u.name as creator, b.version as cur_version, b.deleted_at as cur_deleted, l.last_change as live_last
  from derived_files d join files f on f.id = d.file_id left join files b on b.id = d.base_id
  left join live_docs l on l.file_id = d.base_id left join users u on u.id = d.created_by`;

/** Entscheidungen „derived/base“ in die Seiten des Merges (main = Ableitung, branch = Basis) */
const toSides = (r: Record<string, DerivedSide>): Record<string, Side> => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === "derived" ? "main" : "branch"]));

export class Derivations {
  constructor(private readonly d: { sql: Sql; files: FileStore; docs: DocumentService; live: LiveDocs; access: Access; hub: EventHub; audit(p: Principal, e: AuditEntry): Promise<void> }) {}

  private baseKey(id: string) { return `files/${id}/derived-base.json.gz`; }
  private async writeBase(id: string, doc: MoqliDocument) { await this.d.files.blobs.put(this.baseKey(id), await gzipDocument(doc), "application/gzip"); }
  private async readBase(id: string): Promise<MoqliDocument> {
    const b = await this.d.files.blobs.get(this.baseKey(id));
    if (!b) throw httpError(500, "Stand der Basis fehlt");
    return migrateDocument(JSON.parse(gunzipSync(b).toString("utf8")) as MoqliDocument);
  }
  /** Live-Stand nur lesen – seitenweise ohne Gesamtsicht und ohne Seiten-Docs (docs/19 Phase 4, Strang O1) */
  private async liveDoc(fileId: string) { return (await this.d.live.document(fileId)).doc; }

  private async toDerivation(p: Principal, r: Row): Promise<Derivation> {
    // Basis nur zeigen, wenn die Person sie lesen darf
    const visible = r.base_id && !r.cur_deleted ? await this.d.access.fileRole(p, r.base_id).then((x) => roleAllows(x?.role, "read")) : false;
    const cur = visible ? r.cur_version : null;
    return {
      fileId: r.file_id, name: r.name, baseId: visible ? r.base_id : null, baseName: r.base_name, baseVersion: r.base_version,
      baseCurrentVersion: cur, baseChanged: cur !== null && (cur !== r.base_version || (!!r.live_last && (!r.base_seen || new Date(r.live_last) > new Date(r.base_seen)))),
      syncedAt: new Date(r.synced_at).toISOString(), createdAt: new Date(r.created_at).toISOString(),
      createdBy: r.created_by ? { id: r.created_by, name: r.creator ?? "" } : null,
    };
  }

  /** Ist die Datei eine Ableitung? */
  async of(p: Principal, fileId: string): Promise<Derivation | null> {
    await this.d.access.requireFile(p, fileId, "read");
    const r = await this.d.sql.one<Row>(`${SELECT} where d.file_id = $1`, [fileId]);
    return r ? this.toDerivation(p, r) : null;
  }

  /** Ableitungen einer Basis (nur sichtbare) */
  async list(p: Principal, baseId: string): Promise<Derivation[]> {
    await this.d.access.requireFile(p, baseId, "read");
    const out: Derivation[] = [];
    for (const r of await this.d.sql.query<Row>(`${SELECT} where d.base_id = $1 and f.deleted_at is null order by f.name`, [baseId])) {
      if (await this.d.access.fileRole(p, r.file_id).then((x) => roleAllows(x?.role, "read"))) out.push(await this.toDerivation(p, r));
    }
    return out;
  }

  /** Datei als Ableitung einer Basis anlegen (Leserecht an der Basis, Bearbeitungsrecht im Zielprojekt) */
  async create(p: Principal, baseId: string, input: { projectId: string; name?: string | undefined }): Promise<Derivation> {
    await this.d.access.requireFile(p, baseId, "read");
    await this.d.access.requireProject(p, input.projectId, "write");
    if (await this.d.sql.one("select 1 from branches where file_id = $1", [baseId])) throw httpError(400, "Von einem Branch lässt sich nichts ableiten – bitte von der Hauptdatei");
    const base = await this.d.files.get(baseId);
    if (!base) throw httpError(404, "Datei nicht gefunden");
    // seitenweise kopieren (Strang X): unveränderte Seiten als Blobs, ohne das gespeicherte Dokument zu laden
    const snap = await liveSnapshot(this.d.live, baseId);
    const doc = snap.doc;
    const meta = await this.d.docs.createFromLive(baseId, input.projectId, p.user?.id ?? null, input.name?.trim() || base.name, snap);
    await this.writeBase(meta.id, doc);
    await this.copyLibraries(meta.id, baseId);
    await this.d.sql.query("insert into derived_files (file_id, base_id, base_name, base_version, base_seen, created_by) values ($1, $2, $3, $4, (select last_change from live_docs where file_id = $2), $5)",
      [meta.id, baseId, base.name, base.version, p.user?.id ?? null]);
    const { orgId } = await this.d.access.requireFile(p, meta.id, "read");
    await this.d.audit(p, { orgId, action: "file.derived", targetType: "file", targetId: meta.id, data: { base: baseId, baseName: base.name, baseVersion: base.version } });
    return (await this.of(p, meta.id))!;
  }

  /**
   * Bibliotheken der Basis in die Ableitung eintragen (samt festgehaltener Version, wie bei Branches): Die übernommenen
   * Komponenten sind Bibliothekskopien – ohne Eintrag bekäme die Ableitung keine Update-Hinweise und fehlte in der Analyse.
   */
  private async copyLibraries(fileId: string, baseId: string) {
    await this.d.sql.query("insert into file_libraries (file_id, library_id, pinned) select $1, library_id, pinned from file_libraries where file_id = $2 on conflict do nothing", [fileId, baseId]);
  }

  private async row(fileId: string): Promise<Row> {
    const r = await this.d.sql.one<Row>(`${SELECT} where d.file_id = $1`, [fileId]);
    if (!r) throw httpError(404, "Die Datei ist keine Ableitung");
    return r;
  }

  /** Vorschau des Abgleichs: Änderungen der Basis, eigene Abweichungen, Konflikte und Ergebnis */
  async preview(p: Principal, fileId: string, resolve: Record<string, DerivedSide> = {}): Promise<DerivedPreview> {
    await this.d.access.requireFile(p, fileId, "read");
    const r = await this.row(fileId);
    if (!r.base_id) throw httpError(409, "Die Basis gibt es nicht mehr");
    await this.d.access.requireFile(p, r.base_id, "read");
    const [snap, mine, base] = await Promise.all([this.readBase(fileId), this.liveDoc(fileId), this.liveDoc(r.base_id)]);
    const m = mergeDocuments(snap, mine, base, toSides(resolve));
    return {
      derivation: await this.toDerivation(p, r),
      baseChanges: diffDocuments(snap, base),
      deviations: diffDocuments(snap, mine),
      conflicts: m.conflicts.map((c) => ({ key: c.key, name: c.name, label: c.label, derived: c.main, base: c.branch, ...(resolve[c.key] ? { resolution: resolve[c.key] } : {}) })),
      result: diffDocuments(mine, m.doc),
    };
  }

  /** Eigene Abweichungen von der Basis (Stand des letzten Abgleichs) */
  async deviations(p: Principal, fileId: string): Promise<DocDiff> {
    await this.d.access.requireFile(p, fileId, "read");
    await this.row(fileId);
    return diffDocuments(await this.readBase(fileId), await this.liveDoc(fileId));
  }

  /** Änderungen der Basis übernehmen; offene Konflikte → 409 mit Liste */
  async sync(p: Principal, fileId: string, resolve: Record<string, DerivedSide> = {}) {
    const { orgId } = await this.d.access.requireFile(p, fileId, "write");
    const r = await this.row(fileId);
    if (!r.base_id) throw httpError(409, "Die Basis gibt es nicht mehr");
    await this.d.access.requireFile(p, r.base_id, "read");
    const base = await this.d.files.get(r.base_id);
    const [snap, baseDoc] = await Promise.all([this.readBase(fileId), this.liveDoc(r.base_id)]);
    // seitenweise: nur Kopf und die Seiten der geänderten Knoten schreiben (scopedchange.ts)
    const res = await this.d.live.changeScoped(p, fileId, (mine) => {
      const m = mergeDocuments(snap, mine, baseDoc, toSides(resolve));
      if (m.unresolved.length) throw Object.assign(httpError(409, `${m.unresolved.length} Konflikt(e) offen – je Konflikt „derived“ (Ableitung behalten) oder „base“ (Basis übernehmen) wählen`), { conflicts: m.conflicts.filter((c) => m.unresolved.includes(c.key)).map(({ main, branch, ...c }) => ({ ...c, derived: main, base: branch })) });
      return { state: m, ...documentScope(mine, m.doc) };
    }, (ydoc, mine, m) => ({ applied: applyDocument(ydoc, mine, m.doc, "derived"), taken: m.taken, conflicts: m.conflicts.length, assets: m.doc.assets }));
    await this.d.docs.copyAssets(r.base_id, fileId, res.assets);
    await this.writeBase(fileId, baseDoc);
    // neu in der Basis eingebundene Bibliotheken kommen mit (sonst fehlen Update-Hinweise für deren Komponenten)
    await this.copyLibraries(fileId, r.base_id);
    await this.d.sql.query("update derived_files set base_version = $2, base_name = $3, base_seen = (select last_change from live_docs where file_id = $4), synced_at = now() where file_id = $1", [fileId, base?.version ?? r.base_version, base?.name ?? r.base_name, r.base_id]);
    await this.d.audit(p, { orgId, action: "file.derived_synced", targetType: "file", targetId: fileId, data: { base: r.base_id, baseVersion: base?.version, ...res.taken, conflicts: res.conflicts } });
    this.d.hub.emit(fileId, "derived", { synced: true });
    return { derivation: (await this.of(p, fileId))!, taken: res.taken, conflicts: res.conflicts };
  }

  /** Verbindung zur Basis lösen (die Datei bleibt, nur der Abgleich entfällt) */
  async detach(p: Principal, fileId: string) {
    const { orgId } = await this.d.access.requireFile(p, fileId, "manage");
    const r = await this.row(fileId);
    await this.d.sql.query("delete from derived_files where file_id = $1", [fileId]);
    await this.d.files.blobs.removePrefix(this.baseKey(fileId));
    await this.d.audit(p, { orgId, action: "file.derived_detached", targetType: "file", targetId: fileId, data: { base: r.base_id } });
  }

  /**
   * Projekt ableiten: neues Projekt mit Verweis auf das Elternprojekt; Rechte, Standardrolle und Regeln werden
   * übernommen, die Repository-Verbindung auf Wunsch (Token bleibt verschlüsselt, Webhook-Geheimnis neu).
   * Jede Datei (ohne Branches, ohne gelöschte) wird als Ableitung angelegt.
   */
  async deriveProject(p: Principal, parentId: string, input: { name: string; description?: string | undefined; inheritRepo?: boolean | undefined }) {
    await this.d.access.requireProject(p, parentId, "read");
    const parent = await this.d.sql.one<{ org_id: string; name: string; default_role: string | null; library_publish: string; protect_main: boolean }>("select * from projects where id = $1 and deleted_at is null", [parentId]);
    if (!parent) throw httpError(404, "Projekt nicht gefunden");
    const orgRole = await this.d.access.requireOrg(p, parent.org_id, "member");
    if (orgRole === "guest") throw httpError(403, "Gäste können keine Projekte anlegen.");
    if (p.scopes && !p.scopes.includes("write")) throw httpError(403, "Token ist nur zum Lesen berechtigt");
    const user = p.user;
    if (!user) throw httpError(401, "Anmeldung erforderlich");
    const id = randomUUID();
    const files = await this.d.sql.query<{ id: string; name: string }>(
      "select f.id, f.name from files f where f.project_id = $1 and f.deleted_at is null and not exists(select 1 from branches b where b.file_id = f.id) order by f.name", [parentId]);
    await this.d.sql.tx(async (sql) => {
      await sql.query("insert into projects (id, org_id, name, description, default_role, created_by, parent_id, library_publish, protect_main) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        [id, parent.org_id, input.name.trim(), input.description ?? "", parent.default_role, user.id, parentId, parent.library_publish, parent.protect_main]);
      await sql.query("insert into project_grants (project_id, subject_type, subject_id, role) select $1, subject_type, subject_id, role from project_grants where project_id = $2", [id, parentId]);
      await sql.query("insert into project_grants (project_id, subject_type, subject_id, role) values ($1, 'user', $2, 'admin') on conflict (project_id, subject_type, subject_id) do update set role = 'admin'", [id, user.id]);
      if (input.inheritRepo) {
        await sql.query(`insert into project_repos (project_id, provider, url, repo, branch, root, token, webhook_secret, updated_by)
          select $1, provider, url, repo, branch, root, token, $3, $4 from project_repos where project_id = $2`, [id, parentId, randomBytes(24).toString("hex"), user.id]);
      }
    });
    const derived: Derivation[] = [];
    for (const f of files) {
      // nur Dateien, die die Person lesen darf
      if (!(await this.d.access.fileRole(p, f.id).then((x) => roleAllows(x?.role, "read")))) continue;
      derived.push(await this.create(p, f.id, { projectId: id, name: f.name }));
    }
    await this.d.audit(p, { orgId: parent.org_id, action: "project.derived", targetType: "project", targetId: id, data: { parent: parentId, parentName: parent.name, files: derived.length, repo: !!input.inheritRepo } });
    return { id, files: derived };
  }

  /** Ableitungen eines Projekts mit Stand der Basis (für die Projektseite) */
  async ofProject(p: Principal, projectId: string): Promise<Derivation[]> {
    await this.d.access.requireProject(p, projectId, "read");
    const rows = await this.d.sql.query<Row>(`${SELECT} where f.project_id = $1 and f.deleted_at is null order by f.name`, [projectId]);
    return Promise.all(rows.map((r) => this.toDerivation(p, r)));
  }
}
