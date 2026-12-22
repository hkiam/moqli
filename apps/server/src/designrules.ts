/**
 * Regelwerk für einheitliche Designs (docs/14): an der Organisation (`orgs.design_rules`), Projekte verschärfen
 * (`projects.design_rules`). Wirksam ist die Zusammenführung; daraus prüfen Editor, `lint_file` und die Freigabe
 * „Bereit für Entwicklung“ (`readyGate`).
 */
import { designCoverage, lintConfigFromRules, lintTree, mergeDesignRules, normalizeDesignRules, summarizeLint, type DesignRules, type LintIssue } from "@moqli/io-code";
import { resolveTree } from "@moqli/model";
import type { Access, Principal } from "./access.ts";
import { httpError } from "./access.ts";
import type { Database } from "./db.ts";
import type { DocumentService } from "./documents.ts";
import type { AuditEntry } from "./services.ts";

export interface DesignRulesView {
  orgId: string;
  projectId?: string;
  org: DesignRules;
  project?: DesignRules;
  effective: DesignRules;
  /** Namen der Designset-Bibliotheken (Datei-ID → Name; fehlt, wenn die Datei nicht mehr existiert) */
  libraryNames: Record<string, string>;
}

interface Deps {
  sql: Database;
  access: Access;
  docs: DocumentService;
  audit(p: Principal, e: AuditEntry): Promise<void>;
}

export class DesignRulesService {
  constructor(private readonly d: Deps) {}

  private async names(rules: DesignRules[]): Promise<Record<string, string>> {
    const ids = [...new Set(rules.flatMap((r) => r.libraries ?? []))].filter((x) => /^[0-9a-f-]{36}$/i.test(x));
    if (!ids.length) return {};
    const rows = await this.d.sql.query<{ id: string; name: string }>("select id, name from files where id = any($1::uuid[]) and deleted_at is null", [ids]);
    return Object.fromEntries(rows.map((r) => [r.id, r.name]));
  }

  async forOrg(p: Principal, orgId: string): Promise<DesignRulesView> {
    await this.d.access.requireOrg(p, orgId, "member");
    const r = await this.d.sql.one<{ design_rules: unknown }>("select design_rules from orgs where id = $1", [orgId]);
    if (!r) throw httpError(404, "Organisation nicht gefunden");
    const org = normalizeDesignRules(r.design_rules);
    return { orgId, org, effective: org, libraryNames: await this.names([org]) };
  }

  /** Ohne Rechteprüfung (Aufrufer hat sie schon gemacht) */
  async projectRules(projectId: string): Promise<DesignRulesView> {
    const r = await this.d.sql.one<{ org_id: string; org_rules: unknown; project_rules: unknown }>(
      "select p.org_id, o.design_rules as org_rules, p.design_rules as project_rules from projects p join orgs o on o.id = p.org_id where p.id = $1", [projectId]);
    if (!r) throw httpError(404, "Projekt nicht gefunden");
    const org = normalizeDesignRules(r.org_rules), project = normalizeDesignRules(r.project_rules);
    const effective = mergeDesignRules(org, project);
    return { orgId: r.org_id, projectId, org, project, effective, libraryNames: await this.names([org, project]) };
  }

  async forProject(p: Principal, projectId: string): Promise<DesignRulesView> {
    await this.d.access.requireProject(p, projectId, "read");
    return this.projectRules(projectId);
  }

  async forFile(p: Principal, fileId: string): Promise<DesignRulesView & { fileId: string }> {
    const f = await this.d.access.requireFile(p, fileId, "read");
    return { ...(await this.projectRules(f.projectId)), fileId };
  }

  async setOrg(p: Principal, orgId: string, raw: unknown): Promise<DesignRulesView> {
    await this.d.access.requireOrg(p, orgId, "admin");
    const rules = normalizeDesignRules(raw);
    await this.d.sql.query("update orgs set design_rules = $2 where id = $1", [orgId, JSON.stringify(rules)]);
    await this.d.audit(p, { orgId, action: "design_rules.updated", targetType: "org", targetId: orgId, data: summary(rules) });
    return this.forOrg(p, orgId);
  }

  async setProject(p: Principal, projectId: string, raw: unknown): Promise<DesignRulesView> {
    await this.d.access.requireProject(p, projectId, "manage");
    const rules = normalizeDesignRules(raw);
    await this.d.sql.query("update projects set design_rules = $2 where id = $1", [projectId, JSON.stringify(rules)]);
    const v = await this.projectRules(projectId);
    await this.d.audit(p, { orgId: v.orgId, action: "design_rules.updated", targetType: "project", targetId: projectId, data: summary(rules) });
    return v;
  }

  /**
   * Freigabe „Bereit für Entwicklung“: prüft den Frame in der gespeicherten Version mit dem wirksamen Regelwerk.
   * `block` und Fehler → 409; sonst die Befunde (bei `warn`) bzw. nichts.
   */
  async checkReady(fileId: string, projectId: string, nodeId: string): Promise<{ gate: "warn" | "block"; errors: number; warnings: number; issues: LintIssue[]; coverage?: { score: number; min: number } } | undefined> {
    const { effective } = await this.projectRules(projectId);
    const gate = effective.readyGate ?? "off";
    if (gate === "off") return undefined;
    const d = await this.d.docs.load(fileId);
    const tree = resolveTree(d.document, nodeId, { children: d.children, includeHidden: true });
    if (!tree) return undefined;
    const issues = lintTree(d.document, tree, lintConfigFromRules(effective, fileId));
    const s = summarizeLint(issues);
    if (gate === "block" && s.errors > 0) {
      const first = issues.filter((i) => i.severity === "error").slice(0, 3).map((i) => `${i.name}: ${i.message}`).join("; ");
      throw httpError(409, `Das Regelwerk sperrt die Freigabe: ${s.errors} Fehler im Frame (${first}${s.errors > 3 ? " …" : ""}). Erst beheben (Prüfmodus bzw. lint_file), dann erneut markieren.`);
    }
    // Mindestabdeckung des Designsets im Frame (Komponenten, gebundene Farben, Textstile)
    let coverage: { score: number; min: number } | undefined;
    if (effective.minCoverage) {
      const score = designCoverage(d.document, { root: nodeId, ...(effective.libraries?.length ? { libraries: effective.libraries } : {}) }).score;
      if (score !== null && score < effective.minCoverage) {
        if (gate === "block") throw httpError(409, `Das Regelwerk sperrt die Freigabe: Designset-Abdeckung im Frame ${score} % statt mindestens ${effective.minCoverage} % (Komponenten aus dem Designset, Farben mit Variablen, Textstile – siehe Prüfen-Tab bzw. get_design_coverage).`);
        coverage = { score, min: effective.minCoverage };
      }
    }
    const shown = issues.filter((i) => i.severity !== "info").slice(0, 20);
    if (!shown.length && !coverage) return undefined;
    return { gate, errors: s.errors, warnings: s.warnings, issues: shown, ...(coverage ? { coverage } : {}) };
  }
}

const summary = (r: DesignRules) => ({
  rules: Object.keys(r.lint?.rules ?? {}).length, grid: r.lint?.grid, fonts: r.fonts?.length, libraries: r.libraries?.length, readyGate: r.readyGate, guidelines: r.guidelines?.length ?? 0, codeTarget: r.codeTarget, minCoverage: r.minCoverage, patterns: r.patterns?.length ?? 0, localComponents: r.localComponents,
});
