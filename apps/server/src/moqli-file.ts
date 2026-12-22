/**
 * Das `.moqli`-Format: eine Datei mit allem, was dazugehört, zum Weitergeben zwischen Moqli-Instanzen.
 *
 * ZIP mit
 *   moqli.json                 Kennung, Formatversion, Name, Herkunft, Statistik, Seiten, Kommentare
 *   source.fig                 Quelldatei (Figma; liefert Bilder und – ohne document.json.gz – das Dokument)
 *   document.json.gz           in Moqli bearbeitetes Dokument (optional)
 *   document.client.json.gz    Dokument für den Browser
 *   report.json                Import-Bericht
 *   thumbnail.png              Vorschaubild (optional)
 *   assets/<hash>              in Moqli hinzugekommene Bilder (z. B. aus Datenquellen)
 *
 * Das Format bleibt unabhängig von der Ablage (v1/v2, docs/19 Abschnitt 5.3): Der Export liest die Dokumente über
 * `FileStore` (bei Ablage v2 zusammengesetzt), der Import legt die Datei über `FileStore.create` wieder in v2 an.
 *
 * Kommentare tragen Name und E-Mail der Verfassenden. Beim Import werden sie Personen der Organisation
 * über die E-Mail-Adresse zugeordnet; unbekannte Verfassende bleiben namentlich im Kommentar erhalten.
 */
import { randomUUID } from "node:crypto";
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import type { Sql } from "./db.ts";
import type { FileMeta, FileStore } from "./storage.ts";

export const MOQLI_FORMAT = "moqli-file";
const VERSION = 1;

interface ExportedComment {
  id: string; threadId: string | null; author: { name: string; email: string } | null; body: string;
  pageId: string | null; nodeAddress: string | null; x: number | null; y: number | null;
  /** Versatz zur Ebene (seit Schema 45; fehlt in älteren Exporten) */
  offsetX?: number | null; offsetY?: number | null;
  resolvedAt: string | null; createdAt: string; editedAt: string | null;
}

interface Manifest {
  format: string; version: number; exportedAt: string;
  file: Pick<FileMeta, "name" | "source" | "stats" | "pages"> & {
    /** Nur `false` wird geschrieben: Exportsperre für Betrachtende (fehlt in älteren Exporten = erlaubt) */
    viewerExport?: false;
  };
  comments: ExportedComment[];
}

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

export async function exportMoqli(sql: Sql, files: FileStore, id: string): Promise<{ name: string; bytes: Uint8Array }> {
  const meta = await files.get(id);
  if (!meta) throw Object.assign(new Error("Datei nicht gefunden"), { statusCode: 404 });
  const rows = await sql.query<{ id: string; thread_id: string | null; name: string | null; email: string | null; body: string; page_id: string | null; node_address: string | null; x: number | null; y: number | null; offset_x: number | null; offset_y: number | null; resolved_at: Date | null; created_at: Date; edited_at: Date | null }>(
    `select c.id, c.thread_id, u.name, u.email, c.body, c.page_id, c.node_address, c.x, c.y, c.offset_x, c.offset_y, c.resolved_at, c.created_at, c.edited_at
     from comments c left join users u on u.id = c.author_id where c.file_id = $1 order by (c.thread_id is not null), c.created_at`, [id]);
  const manifest: Manifest = {
    format: MOQLI_FORMAT, version: VERSION, exportedAt: new Date().toISOString(),
    file: { name: meta.name, source: meta.source, stats: meta.stats, pages: meta.pages, ...(meta.viewerExport === false ? { viewerExport: false as const } : {}) },
    comments: rows.map((r) => ({
      id: r.id, threadId: r.thread_id, author: r.email ? { name: r.name ?? r.email, email: r.email } : null, body: r.body,
      pageId: r.page_id, nodeAddress: r.node_address, x: r.x, y: r.y, offsetX: r.offset_x, offsetY: r.offset_y,
      resolvedAt: iso(r.resolved_at), createdAt: iso(r.created_at)!, editedAt: iso(r.edited_at),
    })),
  };
  const zip: Zippable = {
    "moqli.json": strToU8(JSON.stringify(manifest, null, 2)),
    "source.fig": [await files.readSource(id), { level: 0 }],
    "document.client.json.gz": [(await files.readClientDocument(id)) ?? new Uint8Array(), { level: 0 }],
    "report.json": strToU8(JSON.stringify((await files.readReport(id)) ?? {})),
  };
  const native = await files.readDocument(id);
  if (native) zip["document.json.gz"] = [native, { level: 0 }];
  const thumb = await files.readThumbnail(id);
  if (thumb) zip["thumbnail.png"] = [thumb, { level: 0 }];
  for await (const h of files.listAssets(id)) { const b = await files.readAsset(id, h); if (b) zip[`assets/${h}`] = [b, { level: 0 }]; }
  return { name: `${meta.name.replace(/[\\/:*?"<>|]+/g, "_")}.moqli`, bytes: zipSync(zip, { level: 6 }) };
}

/** Erkennt eine `.moqli`-Datei am Inhalt (ZIP mit moqli.json am Anfang). */
export const isMoqliFile = (bytes: Uint8Array) =>
  bytes[0] === 0x50 && bytes[1] === 0x4b && strFromU8(bytes.subarray(30, 40)) === "moqli.json";

export async function importMoqli(sql: Sql, files: FileStore, projectId: string, createdBy: string | null, bytes: Uint8Array, name?: string): Promise<FileMeta> {
  let entries: Record<string, Uint8Array>;
  try { entries = unzipSync(bytes); } catch { throw Object.assign(new Error("Keine gültige .moqli-Datei"), { statusCode: 422 }); }
  const raw = entries["moqli.json"];
  if (!raw) throw Object.assign(new Error("Keine .moqli-Datei (moqli.json fehlt)"), { statusCode: 422 });
  const m = JSON.parse(strFromU8(raw)) as Manifest;
  if (m.format !== MOQLI_FORMAT) throw Object.assign(new Error("Keine .moqli-Datei"), { statusCode: 422 });
  if (m.version > VERSION) throw Object.assign(new Error(`.moqli-Version ${m.version} ist neuer als diese Moqli-Version`), { statusCode: 422 });
  const source = entries["source.fig"], doc = entries["document.client.json.gz"];
  if (!source || !doc?.length) throw Object.assign(new Error(".moqli-Datei ist unvollständig"), { statusCode: 422 });

  const id = randomUUID();
  const { viewerExport, ...fileMeta } = m.file;
  let meta = await files.create(id, projectId, createdBy, { ...fileMeta, name: name ?? m.file.name }, {
    source, clientDocGz: doc, documentGz: entries["document.json.gz"],
    report: entries["report.json"] ? JSON.parse(strFromU8(entries["report.json"])) : {},
    thumbnail: entries["thumbnail.png"],
  });
  // Die Exportsperre wandert mit der Datei (sonst wäre sie nach Export und Import einfach weg)
  if (viewerExport === false) { await files.update(id, { viewerExport: false }); meta = { ...meta, viewerExport: false }; }
  for (const [k, b] of Object.entries(entries)) {
    const h = /^assets\/([0-9a-f]{40})$/.exec(k)?.[1];
    if (h) await files.writeAsset(id, h, b, "application/octet-stream");
  }

  if (m.comments.length) {
    const emails = [...new Set(m.comments.flatMap((c) => (c.author ? [c.author.email.toLowerCase()] : [])))];
    const users = await sql.query<{ id: string; email: string }>(
      `select u.id, u.email from users u join org_members om on om.user_id = u.id
       join projects p on p.org_id = om.org_id where p.id = $1 and lower(u.email) = any($2::text[])`, [projectId, emails]);
    const byEmail = new Map(users.map((u) => [u.email.toLowerCase(), u.id]));
    const ids = new Map(m.comments.map((c) => [c.id, randomUUID()]));
    await sql.tx(async (tx) => {
      for (const c of m.comments) {
        const author = c.author ? byEmail.get(c.author.email.toLowerCase()) ?? null : null;
        const body = c.author && !author ? `${c.body}\n\n— ${c.author.name}` : c.body;
        await tx.query(`insert into comments (id, file_id, thread_id, author_id, body, page_id, node_address, x, y, offset_x, offset_y, resolved_at, created_at, edited_at)
          values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [ids.get(c.id), id, c.threadId ? ids.get(c.threadId) ?? null : null, author, body, c.pageId, c.nodeAddress, c.x, c.y, c.offsetX ?? null, c.offsetY ?? null, c.resolvedAt, c.createdAt, c.editedAt]);
      }
    });
  }
  return meta;
}
