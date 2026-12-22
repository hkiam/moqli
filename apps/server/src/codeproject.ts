/**
 * Seite als Projekt eines Code-Ziels (Plugin mit codeExport.project, z. B. Fluent UI 2): gemeinsam für den Download
 * (GET /api/files/:id/export/code/:target) und export_react_project mit target.
 */
import * as io from "@moqli/io-code";
import type { MoqliDocument } from "@moqli/model";
import { httpError } from "./access.ts";
import type { Integrations } from "./integrations/service.ts";
import type { Roundtrip } from "./roundtrip.ts";
import type { FileMeta } from "./storage.ts";

export async function buildCodeProject(d: { integrations: Integrations; roundtrip: Roundtrip }, orgId: string, meta: FileMeta, doc: MoqliDocument, q: { target: string; pageId: string; start?: string | undefined; options?: Record<string, string> | undefined }) {
  const plugin = d.integrations.registry.get(q.target);
  if (!plugin?.codeExport) throw httpError(400, `Unbekanntes Code-Ziel „${q.target}“`);
  if (!plugin.codeExport.project) throw httpError(400, `${plugin.name} erzeugt keine Projekte, nur Code je Frame`);
  if (!(await d.integrations.enabled(orgId)).has(plugin.id)) throw httpError(400, `${plugin.name} ist in der Organisation nicht aktiviert (Verwaltung → Integrationen).`);
  const page = doc.nodes[q.pageId];
  if (!page || page.type !== "page") throw httpError(404, "Seite nicht gefunden");
  const codeLinks = await d.roundtrip.codeLinks(meta, doc);
  const options = Object.fromEntries((plugin.codeExport.options ?? []).map((o) => [o.key, q.options?.[o.key] ?? o.default]));
  let out;
  try {
    out = plugin.codeExport.project({ document: doc, pageId: q.pageId, start: q.start, name: `${meta.name} – ${page.name}`, codeLinks, options }, io);
  } catch (e) { throw httpError(400, (e as Error).message); }
  const name = out.files["package.json"]?.match(/"name": "([^"]+)"/)?.[1] ?? plugin.id;
  return { plugin, base: name, files: out.files, warnings: out.warnings ?? [] };
}
