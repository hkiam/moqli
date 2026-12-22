/**
 * Übersetzungsdateien als Dateien (für CI und Repo): GET liefert die Datei einer Sprache, PUT übernimmt sie.
 *   GET /api/files/:id/i18n/:lang?format=json|nested|xliff&fallback=1
 *   PUT /api/files/:id/i18n/:lang?format=…&dryRun=1   (Body: JSON oder XLIFF)
 * Dieselbe Logik wie die Abfragen get_translations/set_translations (REST /api/q, MCP).
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { I18N_EXT, I18N_FORMATS } from "@moqli/io-code";
import { queries, runQuery } from "../queries.ts";
import { idParam, parse, type Services } from "../services.ts";

const query = (name: string) => queries.find((q) => q.name === name)!;

export function l10nRoutes(app: FastifyInstance, s: Services) {
  // XLIFF und andere Texte als Zeichenkette annehmen (JSON parst Fastify selbst)
  for (const type of ["application/xml", "text/xml", "application/x-xliff+xml"]) {
    if (!app.hasContentTypeParser(type)) app.addContentTypeParser(type, { parseAs: "string", bodyLimit: 5_000_000 }, (_req, body, done) => done(null, body));
  }
  const params = idParam.extend({ lang: z.string().min(2).max(40) });

  app.get("/api/files/:id/i18n/:lang", async (req, reply) => {
    const { id, lang } = parse(params, req.params);
    const q = parse(z.object({ format: z.enum(I18N_FORMATS).default("json"), fallback: z.enum(["0", "1", "true", "false"]).optional() }), req.query);
    const code = lang.replace(/\.(json|xlf|xliff)$/i, "");
    const r = await runQuery(s.queryContext(req.principal), query("get_translations"), { fileId: id, lang: code, format: q.format, fallbackToSource: q.fallback === "1" || q.fallback === "true" });
    const text = "text" in r ? r.text : "";
    return reply
      .header("content-type", q.format === "xliff" ? "application/x-xliff+xml; charset=utf-8" : "application/json; charset=utf-8")
      .header("content-disposition", `inline; filename="${code}.${I18N_EXT[q.format]}"`)
      .send(text);
  });

  app.put("/api/files/:id/i18n/:lang", async (req) => {
    const { id, lang } = parse(params, req.params);
    const q = parse(z.object({ format: z.enum(I18N_FORMATS).optional(), dryRun: z.enum(["0", "1", "true", "false"]).optional() }), req.query);
    const content = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});
    const r = await runQuery(s.queryContext(req.principal), query("set_translations"), {
      fileId: id, lang: lang.replace(/\.(json|xlf|xliff)$/i, ""), content, ...(q.format ? { format: q.format } : {}), dryRun: q.dryRun === "1" || q.dryRun === "true",
    });
    const json = "json" in r ? r.json as { added?: number; updated?: number; dryRun?: boolean } : {};
    if (!json.dryRun && (json.added || json.updated)) await s.audit(req.principal, { action: "file.translations_imported", targetType: "file", targetId: id, data: { lang, added: json.added, updated: json.updated } });
    return json;
  });
}
