/**
 * Dateien: Metadaten in PostgreSQL, Inhalte im Objektspeicher.
 *
 * Objekte je Datei: files/<id>/{source.fig, source.sha256, document.json.gz?, report.json, document.client.json.gz, thumbnail.png, digest.json.gz}
 * Frühere Versionen: files/<id>/versions/<n>/{source.ref, document.json.gz?, digest.json.gz}
 * Frühere Quellen:   files/<id>/sources/<sha256>.fig
 *
 * `document.json.gz` gibt es, sobald eine Version in Moqli bearbeitet wurde: Dann ist es das Dokument,
 * `source.fig` liefert nur noch die Bilder.
 *
 * Quellen je Version (docs/19, Phase 0.6): Eine Version kopiert die .fig nicht mehr, sondern verweist mit
 * `source.ref` ({"sha256": …}) auf ihren Inhalt. Solange die Quelle unverändert ist (Speichern aus Moqli, automatische
 * Stände), ist das die aktuelle `source.fig`; wird sie ersetzt (neue .fig hochgeladen), wandert die bisherige einmal
 * nach `sources/<sha256>.fig`. Ältere Versionen mit eigener Kopie `versions/<n>/source.fig` bleiben lesbar.
 *
 * Ablage v2 (docs/19, Phase 2.2; Format in storagev2.ts): Jeder neue Stand wird zusätzlich als Manifest
 * (`manifest.json.gz`, Versionen `versions/<n>/manifest.json.gz`) plus inhaltsadressierte Seiten-Blobs (`v2/pages/…`,
 * `v2/ext/…`) geschrieben; unveränderte Seiten werden nicht erneut geschrieben, Versionen verweisen über ihr Manifest
 * auf dieselben Blobs. Gibt es ein Manifest, ist es maßgeblich: `readClientDocument`/`readDocument` liefern die
 * v1-Objekte nur, wenn ihre Prüfsumme zum Manifest passt, sonst setzen sie das Dokument aus den Seiten zusammen.
 * `MOQLI_STORAGE_V1_COMPAT` (Standard an, `0` = aus) schreibt die v1-Objekte weiter mit (Rückfall auf ältere
 * Server-Stände); `MOQLI_STORAGE_V2=0` schaltet v2 ganz ab (ein vorhandenes Manifest wird dann beim Speichern entfernt).
 * Blobs liegen je Datei: Löschen der Datei räumt alles ab, `gcV2` entfernt per Markierung (alle Manifeste der Datei)
 * nicht mehr referenzierte Blobs.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { packGlyphs, type MoqliDocument, type NodeId } from "@moqli/model";
import type { BlobStore } from "./blobs.ts";
import type { Sql } from "./db.ts";
import { preparedStats, type SaveBlob, type SaveIO, type SaveResult } from "./savecompute.ts";
import { assembleDocument, manifestBlobs, PageBlob, SHA, splitChecked, splitDocument, type ManifestV2, type V2Loader, type V2Split } from "./storagev2.ts";

export interface FileMeta {
  id: string;
  name: string;
  projectId: string;
  createdAt: string;
  updatedAt: string;
  createdBy: { id: string; name: string } | null;
  /** Aktuelle Versionsnummer (1, 2, …) */
  version: number;
  /** Herkunft des Imports. */
  source: { format: "figma" | "sketch" | "penpot" | "moqli"; originalName: string; bytes: number; figVersion: number };
  stats: { nodes: number; pages: number; variables: number; images: number };
  pages: { id: string; name: string; internal: boolean; nodeCount: number }[];
  /** Betrachter und Kommentierende dürfen exportieren und als Bild kopieren (Exportsperre, wenn false) */
  viewerExport: boolean;
  /** Nur eingeladene Personen: Rechte aus dem Projekt gelten nicht (außer Admins), nur Freigaben der Datei und Links */
  restricted: boolean;
  /** Allgemeiner Zugriff „Organisation“: alle Mitglieder der Organisation (keine Gäste) mit dieser Rolle (Welle 13.4) */
  orgRole: "viewer" | "commenter" | "developer" | "editor" | null;
  /** Löschschutz: nicht löschen, nicht aus dem Projekt verschieben */
  protected: boolean;
  /** im Papierkorb seit */
  deletedAt?: string;
  /** Vorschaubild: Seite oder Frame (sonst erste Seite mit Inhalt) */
  cover?: FileCover;
}

export interface FileCover { pageId: string; nodeId?: string }

export type NewFile = Pick<FileMeta, "name" | "source" | "stats" | "pages">;

/** Annotation aus einem Import (siehe ImportedAnnotation in @moqli/io-figma) */
export interface ImportedAnnotationRow { origin: string; address: string; text: string; properties: string[]; measureTo?: string | undefined; category?: string | undefined }

interface Row { id: string; name: string; project_id: string; meta: Pick<FileMeta, "source" | "stats" | "pages">; created_at: Date; updated_at: Date; created_by: string | null; creator_name: string | null; version: number; viewer_export?: boolean; restricted?: boolean; org_role?: FileMeta["orgRole"]; protected?: boolean; deleted_at?: Date | null; cover?: FileCover | null }

export interface VersionInfo { number: number; label: string | null; createdAt: string; createdBy: { id: string; name: string } | null; stats: FileMeta["stats"]; source: FileMeta["source"]; /** automatisch gespeicherter Stand */ auto: boolean }

/** Wert oder Erzeuger (wird nur bei Bedarf berechnet, z. B. v1-Objekte bei abgeschaltetem Rückfall) */
/** Wert oder Erzeuger (auch asynchron, z. B. gzip im Thread-Pool) – erst erzeugt, wenn gebraucht */
export type Lazy<T> = T | (() => T | Promise<T>);
const resolve = async <T>(v: Lazy<T>): Promise<T> => (typeof v === "function" ? await (v as () => T | Promise<T>)() : v);

export interface FileContent {
  source?: Uint8Array | undefined;
  /** in Moqli bearbeitetes Dokument (Vollform, gzip-JSON) */
  documentGz?: Lazy<Uint8Array> | undefined;
  report: unknown;
  clientDocGz: Lazy<Uint8Array>;
  thumbnail?: Uint8Array | undefined;
  digestGz?: Uint8Array | undefined;
  /** dasselbe Dokument als Objekt (Vollform bei `documentGz`, sonst Client-Form) – spart das Einlesen für v2 */
  document?: MoqliDocument | undefined;
  /** bereits zerlegt (Import-Worker) */
  v2?: V2Split | undefined;
  /**
   * im Speicher-Worker fertig gerechnet (savecompute.ts, Strang AF): v1-Objekte (fehlen sie, werden sie entfernt),
   * Ablage v2 mit gepacktem Manifest und Blobs – hier wird nur noch geschrieben. `document`/`documentGz`/`v2` zählen dann nicht.
   */
  prepared?: Pick<SaveResult, "v1" | "v2"> | undefined;
}

export interface StorageOptions {
  /** v1-Objekte (document.client.json.gz, document.json.gz) weiter schreiben – Standard: MOQLI_STORAGE_V1_COMPAT, an */
  v1Compat?: boolean;
  /** Ablage v2 schreiben und lesen – Standard: MOQLI_STORAGE_V2, an */
  v2?: boolean;
}

/** Kennzahlen eines v2-Schreibvorgangs (Messung, Tests) */
export interface V2WriteStats { pages: number; pagesWritten: number; ext: number; extWritten: number; bytesWritten: number }

const envOn = (v: string | undefined) => !(v && /^(0|false|nein|off|aus)$/i.test(v.trim()));

const SELECT = `select f.id, f.name, f.project_id, f.meta, f.created_at, f.updated_at, f.created_by, f.version, f.viewer_export, f.restricted, f.org_role, f.protected, f.deleted_at, f.cover, u.name as creator_name
  from files f left join users u on u.id = f.created_by`;

const ID = /^[0-9a-f-]{36}$/;

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function toMeta(r: Row): FileMeta {
  return {
    id: r.id, name: r.name, projectId: r.project_id,
    createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(),
    createdBy: r.created_by ? { id: r.created_by, name: r.creator_name ?? "" } : null,
    version: r.version ?? 1,
    ...r.meta,
    viewerExport: r.viewer_export ?? true,
    restricted: r.restricted ?? false,
    orgRole: r.org_role ?? null,
    protected: r.protected ?? false,
    ...(r.cover ? { cover: r.cover } : {}),
    ...(r.deleted_at ? { deletedAt: new Date(r.deleted_at).toISOString() } : {}),
  };
}

export class FileStore {
  readonly v1Compat: boolean;
  readonly v2: boolean;
  /** letzter v2-Schreibvorgang (Messung) */
  lastV2Write: V2WriteStats | undefined;
  constructor(private readonly sql: Sql, readonly blobs: BlobStore, opts: StorageOptions = {}) {
    this.v1Compat = opts.v1Compat ?? envOn(process.env["MOQLI_STORAGE_V1_COMPAT"]);
    this.v2 = opts.v2 ?? envOn(process.env["MOQLI_STORAGE_V2"]);
  }

  /** Schreib- und Aufräumvorgänge je Datei nacheinander (Aufräumen darf keine gerade geschriebenen Blobs sehen) */
  private locks = new Map<string, Promise<unknown>>();
  private async withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(id) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => undefined);
    this.locks.set(id, tail);
    try { return await run; } finally { if (this.locks.get(id) === tail) this.locks.delete(id); }
  }

  private key(id: string, name: string) {
    if (!ID.test(id)) throw Object.assign(new Error("Ungültige Datei-ID"), { statusCode: 400 });
    return `files/${id}/${name}`;
  }

  async list(projectIds: string[]): Promise<FileMeta[]> {
    if (!projectIds.length) return [];
    const rows = await this.sql.query<Row>(`${SELECT} where f.project_id = any($1::uuid[]) and f.deleted_at is null order by f.updated_at desc`, [projectIds]);
    return rows.map(toMeta);
  }

  async get(id: string): Promise<FileMeta | undefined> {
    if (!ID.test(id)) return undefined;
    const r = await this.sql.one<Row>(`${SELECT} where f.id = $1`, [id]);
    return r && toMeta(r);
  }

  private async writeContent(id: string, content: FileContent, sourceHash?: string) {
    if (content.source) {
      await this.blobs.put(this.key(id, "source.fig"), content.source, "application/octet-stream");
      // Prüfsumme nur, wenn schon bekannt (neue Version); sonst berechnet sourceHash() sie beim ersten Bedarf
      if (sourceHash) await this.blobs.put(this.key(id, "source.sha256"), new TextEncoder().encode(sourceHash), "text/plain");
      else await this.blobs.removePrefix(this.key(id, "source.sha256"));
    }
    let v1: boolean, fullGz: Uint8Array | undefined, clientGz: Uint8Array | undefined, manifestGz: Uint8Array | undefined;
    const prepared = content.prepared;
    if (prepared) {
      // im Worker gerechnet (Strang AF): gleiche Blobs, gleiche Reihenfolge der Schreibvorgänge
      if (prepared.v2) await this.writePreparedV2(id, prepared.v2);
      v1 = !!prepared.v1;
      fullGz = prepared.v1?.fullGz;
      clientGz = prepared.v1?.clientGz;
      manifestGz = prepared.v2?.manifestGz;
    } else {
      const split = this.v2 ? await this.splitContent(content) : undefined;
      if (split) await this.writeV2Blobs(id, split);
      v1 = !split || this.v1Compat;
      if (v1) {
        fullGz = content.documentGz ? await resolve(content.documentGz) : undefined;
        clientGz = await resolve(content.clientDocGz);
      }
      if (split) {
        const manifest: ManifestV2 = { ...split.manifest, ...(v1 ? { v1: { client: sha256(clientGz!), ...(fullGz ? { full: sha256(fullGz) } : {}) } } : {}) };
        manifestGz = gzipSync(JSON.stringify(manifest));
      }
    }
    if (v1) {
      if (fullGz) await this.blobs.put(this.key(id, "document.json.gz"), fullGz, "application/gzip");
      else await this.blobs.removePrefix(this.key(id, "document.json.gz"));
      await this.blobs.put(this.key(id, "document.client.json.gz"), clientGz!, "application/gzip");
    } else {
      await this.blobs.removePrefix(this.key(id, "document.json.gz"));
      await this.blobs.removePrefix(this.key(id, "document.client.json.gz"));
    }
    await this.blobs.put(this.key(id, "report.json"), new TextEncoder().encode(JSON.stringify(content.report)), "application/json");
    if (content.thumbnail) {
      await this.blobs.put(this.key(id, "thumbnail.png"), content.thumbnail, "image/png");
      await this.blobs.removePrefix(this.key(id, "thumbnail.rev"));
    } else {
      // bisheriges Bild bleibt sichtbar, gilt aber als veraltet und wird im Hintergrund erneuert (Lastbefund 29.11.2026)
      await this.blobs.put(this.key(id, "thumbnail.rev"), new TextEncoder().encode("veraltet"), "text/plain");
    }
    if (content.digestGz) await this.blobs.put(this.key(id, "digest.json.gz"), content.digestGz, "application/gzip");
    else await this.blobs.removePrefix(this.key(id, "digest.json.gz"));
    // Manifest zuletzt: erst dann gilt der neue Stand in v2
    if (manifestGz) await this.blobs.put(this.key(id, "manifest.json.gz"), manifestGz, "application/gzip");
    else await this.blobs.removePrefix(this.key(id, "manifest.json.gz"));
  }

  /**
   * Vorbereitete v2-Blobs schreiben (wie `writeV2Blobs`): fehlende schreiben; ohne `gz` sind es Blobs, die das bisherige
   * Manifest benutzt – sie liegen also (das Aufräumen entfernt nur unbenutzte).
   */
  private async writePreparedV2(id: string, v2: NonNullable<SaveResult["v2"]>) {
    const existing = await this.v2Keys(id);
    const stats = preparedStats(v2);
    for (const b of v2.blobs) {
      if (existing.has(b.name)) continue;
      if (!b.gz) throw new Error(`Ablage v2: ${b.name} fehlt im Speicher`);
      await this.blobs.put(this.key(id, b.name), b.gz, "application/gzip");
      existing.add(b.name);
      stats.bytesWritten += b.gz.length;
      if (b.name.startsWith("v2/pages/")) stats.pagesWritten++; else stats.extWritten++;
    }
    this.lastV2Write = stats;
  }

  /** Namen der vorhandenen v2-Blobs (für den Speicher-Worker, savecompute.ts) */
  async v2Names(id: string): Promise<string[]> { return [...(await this.v2Keys(id))]; }

  /**
   * Lesezugriff für den Speicher-Worker (savecompute.ts): gepackte Objekte wie abgelegt. Manifest und Fingerabdruck
   * werden sofort gelesen (Stand der Basisversion), alles andere bei Bedarf (Seiten-Blobs sind unveränderlich).
   */
  async saveIO(id: string): Promise<SaveIO> {
    const manifest = this.v2 ? await this.blobs.get(this.key(id, "manifest.json.gz")) : undefined;
    const digest = await this.blobs.get(this.key(id, "digest.json.gz"));
    return {
      get: async (name: SaveBlob) => {
        if (name === "manifest") return manifest;
        if (name === "digest") return digest;
        if (name === "v1full") return this.blobs.get(this.key(id, "document.json.gz"));
        if (name === "source") return this.blobs.get(this.key(id, "source.fig"));
        const [kind, sha] = name.split(":") as ["page" | "ext", string];
        if (!SHA.test(sha)) throw new Error("Ungültige Prüfsumme");
        return this.blobs.get(this.key(id, kind === "page" ? `v2/pages/${sha}.ndjson.gz` : `v2/ext/${sha}.json.gz`));
      },
    };
  }

  /** Inhalt für v2 zerlegen; misslingt das (z. B. unlesbares Dokument), bleibt es bei v1 */
  private async splitContent(content: FileContent): Promise<V2Split | undefined> {
    if (content.v2) return content.v2;
    try {
      if (content.document) return splitDocument(content.document, { ext: !!content.documentGz });
      const parse = async (gz: Lazy<Uint8Array>) => JSON.parse(gunzipSync(await resolve(gz)).toString("utf8")) as MoqliDocument;
      // beide mitgeliefert (.moqli, Altbestand): nur übernehmen, wenn sie zusammenpassen
      if (content.documentGz) return splitChecked(await parse(content.documentGz), await parse(content.clientDocGz));
      return splitDocument(await parse(content.clientDocGz), { ext: false });
    } catch (e) {
      console.warn(`Ablage v2: Dokument ließ sich nicht zerlegen (${(e as Error).message}); nur v1 geschrieben`);
      return undefined;
    }
  }

  /** Vorhandene v2-Blobs einer Datei (Schlüssel relativ zu files/<id>/) */
  private async v2Keys(id: string): Promise<Set<string>> {
    const out = new Set<string>();
    const prefix = this.key(id, "");
    for await (const k of this.blobs.list(this.key(id, "v2/"))) out.add(k.slice(prefix.length));
    return out;
  }

  /** Nur fehlende Blobs komprimieren und schreiben (inhaltsadressiert) */
  private async writeV2Blobs(id: string, split: V2Split, have?: Set<string>): Promise<V2WriteStats> {
    const existing = have ?? (await this.v2Keys(id));
    const stats: V2WriteStats = { pages: split.pages.length, pagesWritten: 0, ext: split.ext.length, extWritten: 0, bytesWritten: 0 };
    for (const [kind, list] of [["pages", split.pages], ["ext", split.ext]] as const) {
      for (const b of list) {
        const name = kind === "pages" ? `v2/pages/${b.sha}.ndjson.gz` : `v2/ext/${b.sha}.json.gz`;
        if (existing.has(name)) continue;
        const gz = gzipSync(b.bytes);
        await this.blobs.put(this.key(id, name), gz, "application/gzip");
        existing.add(name);
        stats.bytesWritten += gz.length;
        if (kind === "pages") stats.pagesWritten++; else stats.extWritten++;
      }
    }
    this.lastV2Write = stats;
    return stats;
  }

  async create(id: string, projectId: string, createdBy: string | null, meta: NewFile, content: FileContent): Promise<FileMeta> {
    // Erst die Objekte, dann die Zeile: eine Datei gilt erst als vorhanden, wenn alles geschrieben ist.
    await this.withLock(id, () => this.writeContent(id, content));
    const { name, ...rest } = meta;
    await this.sql.tx(async (sql) => {
      await sql.query("insert into files (id, project_id, name, meta, created_by) values ($1, $2, $3, $4, $5)", [id, projectId, name, JSON.stringify(rest), createdBy]);
      await sql.query("insert into file_versions (file_id, number, meta, created_by) values ($1, 1, $2, $3)", [id, JSON.stringify(rest), createdBy]);
    });
    return (await this.get(id))!;
  }

  /**
   * Neue Datei aus schon geschriebenen v2-Blobs (Strang X, `livecopy.ts`): Die Seiten- und ext-Blobs liegen bereits
   * unter `files/<id>/v2/` (`putV2Gz`, `copyV2Gz`); hier kommen Quelle, Bericht, Fingerabdruck, ggf. die v1-Objekte und
   * zuletzt das Manifest dazu, dann die Zeilen. Wie `create`, nur ohne das ganze Dokument im Speicher.
   */
  async createPrepared(id: string, projectId: string, createdBy: string | null, meta: NewFile, content: {
    source?: Uint8Array | undefined; report: unknown; digestGz?: Uint8Array | undefined; manifest: ManifestV2;
    v1?: { clientGz: Uint8Array; fullGz?: Uint8Array | undefined } | undefined;
  }): Promise<FileMeta> {
    await this.withLock(id, async () => {
      if (content.source) await this.blobs.put(this.key(id, "source.fig"), content.source, "application/octet-stream");
      if (content.v1) {
        if (content.v1.fullGz) await this.blobs.put(this.key(id, "document.json.gz"), content.v1.fullGz, "application/gzip");
        await this.blobs.put(this.key(id, "document.client.json.gz"), content.v1.clientGz, "application/gzip");
      }
      await this.blobs.put(this.key(id, "report.json"), new TextEncoder().encode(JSON.stringify(content.report)), "application/json");
      if (content.digestGz) await this.blobs.put(this.key(id, "digest.json.gz"), content.digestGz, "application/gzip");
      const manifest: ManifestV2 = content.v1
        ? { ...content.manifest, v1: { client: sha256(content.v1.clientGz), ...(content.v1.fullGz ? { full: sha256(content.v1.fullGz) } : {}) } }
        : (({ v1: _v1, ...m }) => m)(content.manifest);
      await this.blobs.put(this.key(id, "manifest.json.gz"), gzipSync(JSON.stringify(manifest)), "application/gzip");
    });
    const { name, ...rest } = meta;
    await this.sql.tx(async (sql) => {
      await sql.query("insert into files (id, project_id, name, meta, created_by) values ($1, $2, $3, $4, $5)", [id, projectId, name, JSON.stringify(rest), createdBy]);
      await sql.query("insert into file_versions (file_id, number, meta, created_by) values ($1, 1, $2, $3)", [id, JSON.stringify(rest), createdBy]);
    });
    return (await this.get(id))!;
  }

  /** v2-Blob gepackt ablegen (Prüfsumme über den entpackten Inhalt, wie `writeV2Blobs`) */
  async putV2Gz(id: string, kind: "pages" | "ext", sha: string, gz: Uint8Array) {
    if (!SHA.test(sha)) throw new Error("Ungültige Prüfsumme");
    await this.blobs.put(this.key(id, kind === "pages" ? `v2/pages/${sha}.ndjson.gz` : `v2/ext/${sha}.json.gz`), gz, "application/gzip");
  }

  /** v2-Blob einer anderen Datei unverändert übernehmen (ohne Entpacken); false, wenn er dort fehlt */
  async copyV2Gz(fromId: string, toId: string, kind: "pages" | "ext", sha: string): Promise<boolean> {
    if (!SHA.test(sha)) throw new Error("Ungültige Prüfsumme");
    const name = kind === "pages" ? `v2/pages/${sha}.ndjson.gz` : `v2/ext/${sha}.json.gz`;
    const gz = await this.blobs.get(this.key(fromId, name));
    if (!gz) return false;
    await this.blobs.put(this.key(toId, name), gz, "application/gzip");
    return true;
  }

  /** Objekt einer Datei unverändert lesen (v1-Kopien, Fingerabdruck) – nur für `livecopy.ts` */
  readRaw(id: string, name: "document.json.gz" | "document.client.json.gz" | "digest.json.gz") { return this.blobs.get(this.key(id, name)); }

  /**
   * Neue Version: Die bisherige Version verweist auf ihre Quelle (Prüfsumme, keine Kopie), ihr Dokument und ihr
   * Fingerabdruck wandern nach versions/<n>/, die neue Version wird aktuell. Ersetzt die neue Version die Quelle,
   * bleibt die bisherige einmal unter sources/<sha256>.fig erhalten. Name und Projekt bleiben.
   */
  async addVersion(id: string, createdBy: string | null, meta: Omit<NewFile, "name">, content: FileContent, label?: string, auto = false, opts: { liveBase?: number } = {}): Promise<FileMeta> {
    const cur = await this.get(id);
    if (!cur) throw Object.assign(new Error("Datei nicht gefunden"), { statusCode: 404 });
    const curHash = await this.sourceHash(id);
    const newHash = content.source ? sha256(content.source) : curHash;
    if (newHash !== curHash && !(await this.hasStoredSource(id, curHash))) {
      await this.blobs.put(this.key(id, `sources/${curHash}.fig`), await this.readSource(id), "application/octet-stream");
    }
    await this.withLock(id, async () => {
      await this.blobs.put(this.key(id, `versions/${cur.version}/source.ref`), new TextEncoder().encode(JSON.stringify({ sha256: curHash })), "application/json");
      const digest = await this.blobs.get(this.key(id, "digest.json.gz"));
      if (digest) await this.blobs.put(this.key(id, `versions/${cur.version}/digest.json.gz`), digest, "application/gzip");
      // v2: die Version verweist über ihr Manifest auf dieselben Seiten-Blobs (keine Kopie)
      const manifest = this.v2 ? await this.blobs.get(this.key(id, "manifest.json.gz")) : undefined;
      if (manifest) await this.blobs.put(this.key(id, `versions/${cur.version}/manifest.json.gz`), manifest, "application/gzip");
      // v1-Kopie nur noch als Rückfall (oder solange der Stand noch kein v2 hat)
      const native = !manifest || this.v1Compat ? await this.blobs.get(this.key(id, "document.json.gz")) : undefined;
      if (native) await this.blobs.put(this.key(id, `versions/${cur.version}/document.json.gz`), native, "application/gzip");
      // gleiche Quelle (z. B. Wiederherstellen einer bearbeiteten Version) nicht noch einmal schreiben
      const { source, ...rest } = content;
      await this.writeContent(id, newHash === curHash ? rest : { ...rest, source }, newHash);
    });
    // eine frühere Quelle, die wieder aktuell ist (Wiederherstellen), muss nicht doppelt liegen
    if (newHash !== curHash) await this.blobs.removePrefix(this.key(id, `sources/${newHash}.fig`));
    const next = cur.version + 1;
    await this.sql.tx(async (sql) => {
      await sql.query("update files set meta = $2, version = $3, updated_at = now() where id = $1", [id, JSON.stringify(meta), next]);
      await sql.query("insert into file_versions (file_id, number, meta, created_by, label, auto) values ($1, $2, $3, $4, $5, $6)", [id, next, JSON.stringify(meta), createdBy, label ?? null, auto]);
      // Version aus dem seitenweisen Live-Stand (livedoc.ts `commit`): dessen Basis folgt in derselben Transaktion,
      // geändert und mit unbekannter Liste geänderter Seiten (dirty.json nennt noch die alte Version). Bricht der Server
      // vor dem Abschluss des Speicherns ab, gelten Basisstände und Updates weiter – sonst verwürfe das nächste Laden
      // sie als Stand einer früheren Version (Review-Korrekturen Server-Speichern, Befund 3).
      if (opts.liveBase !== undefined) {
        await sql.query("update live_docs set base_version = $2, changed = true, changed_since = coalesce(changed_since, now()), updated_at = now() where file_id = $1 and base_version = $3 and paged is not null", [id, next, opts.liveBase]);
      }
    });
    return (await this.get(id))!;
  }

  /**
   * Annotationen aus einem Import übernehmen (Herkunft `prefix…`, z. B. figma:): gleiche Herkunft wird aktualisiert
   * (ID bleibt, Vergleiche mit Dumps sehen keine neue Annotation), neue kommen hinzu, nicht mehr vorhandene gehen.
   * Von Hand angelegte (ohne Herkunft) bleiben unberührt. Liefert die Anzahl je Art.
   */
  async syncImportedAnnotations(fileId: string, createdBy: string | null, items: readonly ImportedAnnotationRow[], prefix = "figma:"): Promise<{ created: number; updated: number; removed: number }> {
    return this.sql.tx(async (sql) => {
      const existing = new Map((await sql.query<{ id: string; origin: string }>("select id, origin from annotations where file_id = $1 and origin like $2", [fileId, `${prefix}%`])).map((r) => [r.origin, r.id]));
      let created = 0, updated = 0;
      const keep = new Set<string>();
      for (const a of items) {
        if (!a.origin.startsWith(prefix) || keep.has(a.origin)) continue;
        keep.add(a.origin);
        const id = existing.get(a.origin);
        const values = [a.address, a.text, [...new Set(a.properties)], a.measureTo ?? null, a.category ?? null];
        if (id) {
          await sql.query("update annotations set address = $2, text = $3, properties = $4, measure_to = $5, category = $6, updated_at = now() where id = $1", [id, ...values]);
          updated++;
        } else {
          await sql.query("insert into annotations (id, file_id, address, text, properties, measure_to, category, created_by, created_via, origin) values ($1, $2, $3, $4, $5, $6, $7, $8, 'import', $9)",
            [randomUUID(), fileId, ...values, createdBy, a.origin]);
          created++;
        }
      }
      const stale = [...existing].filter(([o]) => !keep.has(o)).map(([, id]) => id);
      if (stale.length) await sql.query("delete from annotations where id = any($1::uuid[])", [stale]);
      return { created, updated, removed: stale.length };
    });
  }

  async versions(id: string): Promise<VersionInfo[]> {
    const rows = await this.sql.query<{ number: number; label: string | null; created_at: Date; created_by: string | null; name: string | null; meta: Pick<FileMeta, "stats" | "source">; auto: boolean }>(
      `select v.number, v.label, v.created_at, v.created_by, u.name, v.meta, v.auto from file_versions v left join users u on u.id = v.created_by
       where v.file_id = $1 order by v.number desc`, [id]);
    return rows.map((r) => ({
      number: r.number, label: r.label, createdAt: new Date(r.created_at).toISOString(),
      createdBy: r.created_by ? { id: r.created_by, name: r.name ?? "" } : null, stats: r.meta.stats, source: r.meta.source, auto: r.auto,
    }));
  }

  /** Bezeichnung einer Version ändern (leer = keine); false, wenn es die Version nicht gibt */
  async renameVersion(id: string, number: number, label: string | null): Promise<boolean> {
    const r = await this.sql.query<{ number: number }>("update file_versions set label = $3 where file_id = $1 and number = $2 returning number", [id, number, label]);
    return r.length > 0;
  }

  /** Fingerabdruck (gzip) einer Version; undefined, wenn (noch) nicht berechnet. */
  readDigest(id: string, version: number, current: number) {
    return this.blobs.get(this.key(id, version === current ? "digest.json.gz" : `versions/${version}/digest.json.gz`));
  }
  writeDigest(id: string, version: number, current: number, gz: Uint8Array) {
    return this.blobs.put(this.key(id, version === current ? "digest.json.gz" : `versions/${version}/digest.json.gz`), gz, "application/gzip");
  }
  /**
   * Quelle einer Version (aktuelle oder frühere): über den Verweis `source.ref` (aufbewahrte frühere Quelle oder die
   * aktuelle, wenn unverändert), bei älteren Versionen aus ihrer eigenen Kopie. undefined, wenn sie fehlt.
   */
  async readVersionSource(id: string, version: number, current: number) {
    if (version === current) return this.readSource(id);
    const ref = await this.blobs.get(this.key(id, `versions/${version}/source.ref`));
    if (!ref) return this.blobs.get(this.key(id, `versions/${version}/source.fig`));
    const hash = (JSON.parse(new TextDecoder().decode(ref)) as { sha256?: string }).sha256 ?? "";
    if (!/^[0-9a-f]{64}$/.test(hash)) return undefined;
    // erst die aufbewahrte Quelle: sie wird geschrieben, bevor die aktuelle ersetzt wird
    const kept = await this.blobs.get(this.key(id, `sources/${hash}.fig`));
    if (kept) return kept;
    return (await this.sourceHash(id)) === hash ? this.readSource(id) : undefined;
  }

  /**
   * Prüfsumme (SHA-256, hex) der aktuellen Quelle. Bei Dateien von vor der Umstellung einmal berechnet und abgelegt.
   */
  async sourceHash(id: string): Promise<string> {
    const stored = await this.blobs.get(this.key(id, "source.sha256"));
    const hex = stored ? new TextDecoder().decode(stored).trim() : "";
    if (/^[0-9a-f]{64}$/.test(hex)) return hex;
    const h = sha256(await this.readSource(id));
    await this.blobs.put(this.key(id, "source.sha256"), new TextEncoder().encode(h), "text/plain");
    return h;
  }

  /** Liegt eine frühere Quelle mit dieser Prüfsumme schon unter sources/? */
  private async hasStoredSource(id: string, hash: string) {
    const want = this.key(id, `sources/${hash}.fig`);
    for await (const k of this.blobs.list(this.key(id, "sources/"))) if (k === want) return true;
    return false;
  }

  async update(id: string, patch: { name?: string | undefined; projectId?: string | undefined; viewerExport?: boolean | undefined; restricted?: boolean | undefined; orgRole?: FileMeta["orgRole"] | undefined }) {
    await this.sql.query("update files set name = coalesce($2, name), project_id = coalesce($3, project_id), viewer_export = coalesce($4, viewer_export), restricted = coalesce($5, restricted), org_role = case when $6 then $7 else org_role end, updated_at = now() where id = $1",
      [id, patch.name ?? null, patch.projectId ?? null, patch.viewerExport ?? null, patch.restricted ?? null, patch.orgRole !== undefined, patch.orgRole ?? null]);
    return this.get(id);
  }

  async readSource(id: string) {
    const b = await this.blobs.get(this.key(id, "source.fig"));
    if (!b) throw Object.assign(new Error("Quelldatei fehlt im Speicher"), { statusCode: 500 });
    return b;
  }
  async readReport(id: string) {
    const b = await this.blobs.get(this.key(id, "report.json"));
    return b ? (JSON.parse(new TextDecoder().decode(b)) as unknown) : undefined;
  }
  /** In Moqli bearbeitetes Dokument (gzip-JSON), falls vorhanden – bei v2 ohne passende v1-Kopie zusammengesetzt */
  async readDocument(id: string) {
    const m = await this.readManifest(id);
    return m ? this.fullFromV2(id, m, "document.json.gz") : this.blobs.get(this.key(id, "document.json.gz"));
  }
  async readVersionDocument(id: string, version: number, current: number) {
    if (version === current) return this.readDocument(id);
    const m = await this.readManifest(id, version, current);
    return m ? this.fullFromV2(id, m, `versions/${version}/document.json.gz`) : this.blobs.get(this.key(id, `versions/${version}/document.json.gz`));
  }
  private async fullFromV2(id: string, m: ManifestV2, v1Name: string) {
    if (!m.native) return undefined;
    const v1 = m.v1?.full ? await this.blobs.get(this.key(id, v1Name)) : undefined;
    if (v1 && sha256(v1) === m.v1!.full) return v1;
    return gzipSync(JSON.stringify(await assembleDocument(m, this.v2Loader(id), "full")));
  }
  /** Browser-Dokument (gzip-JSON, Glyphen gepackt) – bei v2 ohne passende v1-Kopie zusammengesetzt */
  async readClientDocument(id: string) {
    const m = await this.readManifest(id);
    if (!m) return this.blobs.get(this.key(id, "document.client.json.gz"));
    const v1 = m.v1?.client ? await this.blobs.get(this.key(id, "document.client.json.gz")) : undefined;
    if (v1 && sha256(v1) === m.v1!.client) return v1;
    return gzipSync(JSON.stringify(packGlyphs(await assembleDocument(m, this.v2Loader(id), "client"))));
  }
  /** Browser-Dokument derselben Version in neuer Form ablegen (z. B. gepackte Glyphen); Inhalt bleibt gleich */
  async rewriteClientDocument(id: string, version: number, gz: Uint8Array) {
    if ((await this.get(id))?.version !== version) return false;
    const m = await this.readManifest(id);
    // nur v2 (Rückfall aus): kein v1-Objekt anlegen – v2 liefert ohnehin gepackt
    if (m && !this.v1Compat) return true;
    await this.withLock(id, async () => {
      await this.blobs.put(this.key(id, "document.client.json.gz"), gz, "application/gzip");
      if (m) await this.blobs.put(this.key(id, "manifest.json.gz"), gzipSync(JSON.stringify({ ...m, v1: { ...m.v1, client: sha256(gz) } })), "application/gzip");
    });
    return true;
  }

  /**
   * Manifest (Ablage v2) des aktuellen Stands bzw. einer früheren Version; undefined, wenn (noch) keins vorliegt
   * oder v2 abgeschaltet ist.
   */
  async readManifest(id: string, version?: number, current?: number): Promise<ManifestV2 | undefined> {
    if (!this.v2) return undefined;
    const name = version === undefined || version === current ? "manifest.json.gz" : `versions/${version}/manifest.json.gz`;
    const gz = await this.blobs.get(this.key(id, name));
    if (!gz) return undefined;
    const m = JSON.parse(gunzipSync(gz).toString("utf8")) as ManifestV2;
    return m.format === "moqli-storage" && m.version === 2 ? m : undefined;
  }
  /** Seiten-Blob (entpackt) */
  async readV2Page(id: string, sha: string): Promise<PageBlob> {
    return new PageBlob(gunzipSync(await this.readV2PageGz(id, sha)));
  }
  /** Seiten-Blob gepackt, wie abgelegt (zum Entpacken außerhalb des Hauptthreads, z. B. pagesplit.ts) */
  async readV2PageGz(id: string, sha: string): Promise<Uint8Array> {
    if (!SHA.test(sha)) throw new Error("Ungültige Prüfsumme");
    const gz = await this.blobs.get(this.key(id, `v2/pages/${sha}.ndjson.gz`));
    if (!gz) throw Object.assign(new Error(`Seite ${sha.slice(0, 12)} fehlt im Speicher`), { statusCode: 500 });
    return gz;
  }
  /** ext-Blob einer Seite */
  async readV2Ext(id: string, sha: string): Promise<Record<NodeId, unknown>> {
    if (!SHA.test(sha)) throw new Error("Ungültige Prüfsumme");
    const gz = await this.blobs.get(this.key(id, `v2/ext/${sha}.json.gz`));
    if (!gz) throw Object.assign(new Error(`Rohdaten ${sha.slice(0, 12)} fehlen im Speicher`), { statusCode: 500 });
    return JSON.parse(gunzipSync(gz).toString("utf8")) as Record<NodeId, unknown>;
  }
  v2Loader(id: string): V2Loader { return { page: (sha) => this.readV2Page(id, sha), ext: (sha) => this.readV2Ext(id, sha) }; }

  /** Gibt es ein in Moqli bearbeitetes Dokument (Vollform)? – ohne es zu lesen oder zusammenzusetzen */
  async hasDocument(id: string) {
    const m = await this.readManifest(id);
    return m ? m.native : !!(await this.blobs.get(this.key(id, "document.json.gz")));
  }

  /** Ist der aktuelle Stand schon in v2 abgelegt? */
  async hasV2(id: string) { return !!(await this.blobs.get(this.key(id, "manifest.json.gz"))); }

  /**
   * Datei nach v2 umstellen (lazy und umkehrbar: v1 bleibt unverändert liegen): aktueller Stand und frühere Versionen
   * mit gespeichertem Dokument, die noch kein Manifest haben. Idempotent; `dryRun` schreibt nichts und zählt nur.
   */
  async convertToV2(id: string, opts: { dryRun?: boolean } = {}): Promise<{ current: boolean; versions: number[]; pagesWritten: number; bytesWritten: number }> {
    if (!this.v2) throw new Error("Ablage v2 ist abgeschaltet (MOQLI_STORAGE_V2)");
    const meta = await this.get(id);
    if (!meta) throw Object.assign(new Error("Datei nicht gefunden"), { statusCode: 404 });
    return this.withLock(id, async () => {
      const out = { current: false, versions: [] as number[], pagesWritten: 0, bytesWritten: 0 };
      const have = await this.v2Keys(id);
      const parse = (gz: Uint8Array) => JSON.parse(gunzipSync(gz).toString("utf8")) as MoqliDocument;
      const write = async (split: V2Split, manifestName: string, v1: ManifestV2["v1"]) => {
        if (opts.dryRun) {
          for (const b of split.pages) {
            const name = `v2/pages/${b.sha}.ndjson.gz`;
            if (!have.has(name)) { have.add(name); out.pagesWritten++; out.bytesWritten += b.bytes.length; }
          }
          return;
        }
        const st = await this.writeV2Blobs(id, split, have);
        out.pagesWritten += st.pagesWritten;
        out.bytesWritten += st.bytesWritten;
        await this.blobs.put(this.key(id, manifestName), gzipSync(JSON.stringify({ ...split.manifest, v1 })), "application/gzip");
      };
      if (!(await this.hasV2(id))) {
        const full = await this.blobs.get(this.key(id, "document.json.gz"));
        const client = await this.blobs.get(this.key(id, "document.client.json.gz"));
        if (full || client) {
          const split = full && client ? splitChecked(parse(full), parse(client)) : full ? splitDocument(parse(full), { ext: true }) : splitDocument(parse(client!), { ext: false });
          await write(split, "manifest.json.gz", { ...(client ? { client: sha256(client) } : {}), ...(full ? { full: sha256(full) } : {}) });
          out.current = true;
        }
      }
      for (let n = 1; n < meta.version; n++) {
        if (await this.blobs.get(this.key(id, `versions/${n}/manifest.json.gz`))) continue;
        const full = await this.blobs.get(this.key(id, `versions/${n}/document.json.gz`));
        if (!full) continue;
        await write(splitDocument(parse(full), { ext: true }), `versions/${n}/manifest.json.gz`, { full: sha256(full) });
        out.versions.push(n);
      }
      return out;
    });
  }

  /**
   * Aufräumen per Markierung: Blobs unter v2/, auf die kein Manifest der Datei (aktuell und alle Versionen) mehr
   * verweist, werden entfernt. Läuft unter der Sperre der Datei, damit gerade geschriebene Blobs, deren Manifest noch
   * fehlt, nicht verloren gehen. Ein Manifest, das sich nicht lesen lässt, bricht ab (lieber nichts löschen).
   */
  async gcV2(id: string, opts: { dryRun?: boolean } = {}): Promise<{ kept: number; removed: string[] }> {
    return this.withLock(id, async () => {
      const keep = new Set<string>();
      const manifests = [this.key(id, "manifest.json.gz")];
      for await (const k of this.blobs.list(this.key(id, "versions/"))) if (k.endsWith("/manifest.json.gz")) manifests.push(k);
      for (const k of manifests) {
        const gz = await this.blobs.get(k);
        if (!gz) continue;
        const b = manifestBlobs(JSON.parse(gunzipSync(gz).toString("utf8")) as ManifestV2);
        for (const s of b.pages) keep.add(`v2/pages/${s}.ndjson.gz`);
        for (const s of b.ext) keep.add(`v2/ext/${s}.json.gz`);
      }
      const removed = [...(await this.v2Keys(id))].filter((k) => !keep.has(k));
      if (!opts.dryRun) for (const k of removed) await this.blobs.removePrefix(this.key(id, k));
      return { kept: keep.size, removed };
    });
  }

  /** Alle Datei-IDs (auch im Papierkorb) – für die Umstellung per Kommandozeile */
  async allIds(): Promise<string[]> {
    return (await this.sql.query<{ id: string }>("select id from files order by created_at")).map((r) => r.id);
  }
  async setCover(id: string, cover: FileCover | null) {
    await this.sql.query("update files set cover = $2 where id = $1", [id, cover ? JSON.stringify(cover) : null]);
    await this.blobs.removePrefix(this.key(id, "thumbnail.png"));
    await this.blobs.removePrefix(this.key(id, "thumbnail.rev"));
  }
  readThumbnail(id: string) { return this.blobs.get(this.key(id, "thumbnail.png")); }
  /** Bilder, die in Moqli dazugekommen sind (z. B. aus Datenquellen); Schlüssel ist der SHA-1-Hash */
  readAsset(id: string, hash: string) { return /^[0-9a-f]{40}$/.test(hash) ? this.blobs.get(this.key(id, `assets/${hash}`)) : Promise.resolve(undefined); }
  writeAsset(id: string, hash: string, bytes: Uint8Array, mime: string) {
    if (!/^[0-9a-f]{40}$/.test(hash)) throw new Error("Ungültiger Bild-Hash");
    return this.blobs.put(this.key(id, `assets/${hash}`), bytes, mime);
  }
  async *listAssets(id: string): AsyncIterable<string> {
    for await (const k of this.blobs.list(this.key(id, "assets/"))) { const h = k.split("/").pop()!; if (/^[0-9a-f]{40}$/.test(h)) yield h; }
  }
  /** `version`: für diese Version gerendert – weicht die Dateiversion ab, gilt das Bild als veraltet */
  async writeThumbnail(id: string, png: Uint8Array, version?: number) {
    await this.blobs.put(this.key(id, "thumbnail.png"), png, "image/png");
    if (version === undefined) await this.blobs.removePrefix(this.key(id, "thumbnail.rev"));
    else await this.blobs.put(this.key(id, "thumbnail.rev"), new TextEncoder().encode(String(version)), "text/plain");
  }
  /** Version, für die das Vorschaubild gerendert wurde („veraltet“ nach dem Speichern); ohne Marke gilt es als aktuell */
  async readThumbnailRev(id: string): Promise<string | undefined> {
    const b = await this.blobs.get(this.key(id, "thumbnail.rev"));
    return b ? new TextDecoder().decode(b) : undefined;
  }

  async remove(id: string) {
    await this.sql.query("delete from files where id = $1", [id]);
    await this.withLock(id, () => this.blobs.removePrefix(`files/${id}/`));
  }

  /**
   * Übernimmt Dateien aus der Ablage von Iteration 1 (<dataDir>/files/<id>/meta.json …) in ein Projekt.
   * Die alten Verzeichnisse bleiben unangetastet und können danach gelöscht werden.
   */
  async adoptLegacy(dataDir: string, projectId: string): Promise<number> {
    const root = join(dataDir, "files");
    if (!existsSync(root)) return 0;
    let n = 0;
    for (const id of await readdir(root)) {
      const dir = join(root, id);
      if (!ID.test(id) || !existsSync(join(dir, "meta.json")) || (await this.get(id))) continue;
      const old = JSON.parse(await readFile(join(dir, "meta.json"), "utf8")) as FileMeta;
      const thumb = existsSync(join(dir, "thumbnail.png")) ? await readFile(join(dir, "thumbnail.png")) : undefined;
      await this.create(id, projectId, null, { name: old.name, source: old.source, stats: old.stats, pages: old.pages }, {
        source: await readFile(join(dir, "source.fig")),
        report: JSON.parse(await readFile(join(dir, "report.json"), "utf8")),
        clientDocGz: await readFile(join(dir, "document.client.json.gz")),
        thumbnail: thumb,
      });
      n++;
    }
    return n;
  }
}
