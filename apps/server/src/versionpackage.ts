/**
 * Seitenpakete aus einer gespeicherten Version (docs/19, Phase 2.5): Die Versionsansicht großer Dateien lädt wie die
 * Ansicht des aktuellen Stands Kopf plus Seite samt Hülle statt der ganzen Version. Quelle ist mit Ablage v2 das
 * Versionsmanifest (`versions/<n>/manifest.json.gz`) – gelesen werden nur die Teile der verlangten Seiten und ihrer
 * Hülle –, sonst `loadVersion` (je Datei höchstens zwei Versionen gemerkt). Pakete gleich gebaut wie für den aktuellen
 * Stand (`buildPackage`).
 */
import { createHash } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { buildChildIndex } from "@moqli/model";
import { buildPackage, type PackageRequest, type Source } from "./pagepackage.ts";
import { packageSource } from "./storagev2.ts";
import type { Services } from "./services.ts";

const CACHE_BYTES = 32 * 1024 * 1024;
const cache = new Map<string, Buffer>();
let bytes = 0;
function remember(key: string, gz: Buffer) {
  if (gz.length > CACHE_BYTES / 4) return;
  cache.set(key, gz); bytes += gz.length;
  while (bytes > CACHE_BYTES) { const [k, v] = cache.entries().next().value!; cache.delete(k); bytes -= v.length; }
}

/** Caches leeren (Tests) */
export function clearVersionPackages() { cache.clear(); bytes = 0; }

export async function sendVersionPackage(s: Services, fileId: string, version: number, r: PackageRequest, req: FastifyRequest, reply: FastifyReply) {
  const ids = createHash("sha1").update(JSON.stringify([r.pages, r.nodes])).digest("hex").slice(0, 16);
  const etag = `"vpkg-${fileId}-${version}-${r.packed ? "p" : "u"}-${ids}"`;
  // gespeicherte Versionen ändern sich nicht mehr
  reply.header("etag", etag).header("cache-control", "private, max-age=86400");
  if (req.headers["if-none-match"] === etag) return reply.status(304).send();
  const key = `${fileId}@${version}|${r.packed ? "p" : "u"}|${r.pages.join(",")}|${r.nodes.join(",")}`;
  let gz = cache.get(key);
  if (gz) { cache.delete(key); cache.set(key, gz); } else {
    gz = buildPackage(await versionSource(s, fileId, version, r), r);
    remember(key, gz);
  }
  reply.header("vary", "Origin").header("content-type", "application/json").header("content-encoding", "gzip");
  return reply.send(gz);
}

/** Quelle für ein Versionspaket: v2-Manifest der Version (nur nötige Teile), sonst die ganze Version */
async function versionSource(s: Services, fileId: string, version: number, r: PackageRequest): Promise<Source> {
  const current = (await s.files.get(fileId))?.version ?? 0;
  const m = version > 0 && version <= current ? await s.files.readManifest(fileId, version, current).catch(() => undefined) : undefined;
  if (m) {
    const blobs = new Map<string, ReturnType<typeof s.files.readV2Page>>();
    const { doc, nodeCounts } = await packageSource(m, async (pi, qi) => {
      const sha = m.pages[pi]!.sha;
      let b = blobs.get(sha);
      if (!b) blobs.set(sha, (b = s.files.readV2Page(fileId, sha)));
      return (await b).part(qi);
    }, r.pages, r.nodes);
    return { doc, children: buildChildIndex(doc), nodeCounts };
  }
  const v = await s.docs.loadVersion(fileId, version);
  return { doc: v.document, children: v.children };
}
