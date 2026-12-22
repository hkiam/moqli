/**
 * Regelwerk für `moqli lint` vom Server laden: wirksame Regeln von Organisation und Projekt (bzw. der Datei),
 * damit die CI dieselben Regeln prüft wie der Prüfmodus und „Bereit für Entwicklung“.
 */
import { lintConfigFromRules, type DesignRules, type LintConfig } from "@moqli/io-code";

export interface RulesSource { server: string; token: string; project?: string | undefined; file?: string | undefined; fetch?: typeof fetch }

export async function loadLintRules(s: RulesSource): Promise<{ config: LintConfig; rules: DesignRules; scope: "file" | "project" }> {
  if (!s.project && !s.file) throw new Error("--project <id> oder --file <id> angeben");
  const path = s.file ? `/api/files/${encodeURIComponent(s.file)}/design-rules` : `/api/projects/${encodeURIComponent(s.project!)}/design-rules`;
  const res = await (s.fetch ?? fetch)(`${s.server.replace(/\/$/, "")}${path}`, { headers: { authorization: `Bearer ${s.token}` } });
  if (!res.ok) throw new Error(`Regelwerk vom Server: ${res.status} ${(await res.text()).slice(0, 300)}`);
  const v = (await res.json()) as { effective: DesignRules; lint?: LintConfig };
  return { rules: v.effective, config: v.lint ?? lintConfigFromRules(v.effective), scope: s.file ? "file" : "project" };
}

/** Lokale Angaben (--config bzw. .moqli-lint.json) gehen dem Regelwerk vor; Regeln werden einzeln überschrieben */
export function mergeLintConfig(base: LintConfig, local: LintConfig): LintConfig {
  return { ...base, ...local, ...(base.rules || local.rules ? { rules: { ...base.rules, ...local.rules } } : {}) };
}
