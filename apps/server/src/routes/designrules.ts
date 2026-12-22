/**
 * Regelwerk für einheitliche Designs (docs/14): lesen für alle mit Zugriff, schreiben für Org- bzw. Projekt-Admins.
 * GET/PUT /api/orgs/:id/design-rules, GET/PUT /api/projects/:id/design-rules, GET /api/files/:id/design-rules
 * (wirksames Regelwerk samt Lint-Konfiguration der Datei).
 * Abdeckung des Designsets: GET /api/files/:id/coverage (Live-Stand), GET /api/projects/:id/coverage (aktueller
 * Stand aller lesbaren Dateien, höchstens 60).
 */
import type { FastifyInstance } from "fastify";
import { coverageOf, coverageTally, designCoverage, lintConfigFromRules, type CoverageTally } from "@moqli/io-code";
import { catalogDocument, currentPages, pageCatalog } from "../allpages.ts";
import type { PageContent } from "../livepages.ts";
import type { Node } from "@moqli/model";
import { idParam, parse, type Services } from "../services.ts";

export function designRuleRoutes(app: FastifyInstance, s: Services) {
  app.get("/api/orgs/:id/design-rules", async (req) => s.designRules.forOrg(req.principal, parse(idParam, req.params).id));
  app.put("/api/orgs/:id/design-rules", async (req) => s.designRules.setOrg(req.principal, parse(idParam, req.params).id, req.body));
  app.get("/api/projects/:id/design-rules", async (req) => s.designRules.forProject(req.principal, parse(idParam, req.params).id));
  app.put("/api/projects/:id/design-rules", async (req) => s.designRules.setProject(req.principal, parse(idParam, req.params).id, req.body));
  app.get("/api/files/:id/coverage", async (req) => {
    const { id } = parse(idParam, req.params);
    const v = await s.designRules.forFile(req.principal, id);
    const libraries = v.effective.libraries ?? [];
    // große Dateien: Seite für Seite, Komponenten aus dem Katalog (Strang AK)
    // Zählung nur auf sichtbaren Seiten; Komponenten (Bibliothek erkennen) aus dem Katalog aller Seiten
    const r = await currentPages(s, id, "coverage", (c) => ({ tally: pageTally(c) }), { visibleOnly: true });
    const k = r && await currentPages(s, id, "catalog", (c) => ({ cat: pageCatalog(c) }));
    if (r && k) {
      const doc = catalogDocument(k.head, k.pages);
      const visible = new Set(Object.values(r.head.nodes).filter((n) => n.type === "page" && n.parentId === r.head.rootId && !n.internal).map((n) => n.id));
      const t: CoverageTally = { paints: 0, paintsOk: 0, texts: 0, textsOk: 0, instances: [] };
      for (const p of r.pages) {
        if (!visible.has(p.id)) continue;
        const x = p.value.tally;
        t.paints += x.paints; t.paintsOk += x.paintsOk; t.texts += x.texts; t.textsOk += x.textsOk;
        for (const i of x.instances) t.instances.push(i);
      }
      return { fileId: id, name: r.meta.name, libraries, ...coverageOf(doc, t, { libraries }) };
    }
    const d = await s.docs.loadCurrent(id, s.live);
    return { fileId: id, name: d.meta.name, libraries, ...designCoverage(d.document, { libraries }) };
  });

  app.get("/api/projects/:id/coverage", async (req) => {
    const { id } = parse(idParam, req.params);
    const v = await s.designRules.forProject(req.principal, id);
    const libs = v.effective.libraries ?? [];
    const files = (await s.files.list([id])).slice(0, 60);
    const out = [];
    for (const f of files) {
      const role = await s.access.fileRole(req.principal, f.id);
      if (!role?.role) continue;
      const d = await s.docs.loadCurrent(f.id, s.live).catch(() => undefined);
      if (!d) continue;
      out.push({ fileId: f.id, name: f.name, version: f.version, isLibrary: libs.includes(f.id), ...designCoverage(d.document, { libraries: libs }) });
    }
    const scored = out.filter((f) => !f.isLibrary && f.score !== null);
    return { projectId: id, libraries: libs, libraryNames: v.libraryNames, score: scored.length ? Math.round(scored.reduce((a, f) => a + f.score!, 0) / scored.length) : null, files: out, truncated: files.length === 60 };
  });

  app.get("/api/files/:id/design-rules", async (req) => {
    const v = await s.designRules.forFile(req.principal, parse(idParam, req.params).id);
    return { ...v, lint: lintConfigFromRules(v.effective, v.fileId) };
  });
}

/** Zählung einer Seite wie `designCoverage` (Kinder in Dokumentreihenfolge, ungeordnet wie dort) */
function pageTally(c: PageContent): CoverageTally {
  const children = new Map<string, Node[]>();
  for (const n of Object.values(c.nodes)) if (n.parentId) (children.get(n.parentId) ?? children.set(n.parentId, []).get(n.parentId)!).push(n);
  return coverageTally(children.get(c.pageId) ?? [], (id) => children.get(id));
}
