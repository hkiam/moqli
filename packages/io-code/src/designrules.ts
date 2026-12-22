/**
 * Regelwerk für einheitliche Designs (siehe docs/14): gilt für die Organisation, Projekte können es verschärfen.
 * Daraus entsteht die Lint-Konfiguration, mit der Editor, MCP (`lint_file`) und die Freigabe „Bereit für
 * Entwicklung“ gleich prüfen. Der Leitfaden (`guidelines`) richtet sich an Menschen und Agenten.
 */
import { LINT_RULES, type LintConfig, type LintRule } from "./lint.ts";
import { mergePatterns, normalizePatterns, type PatternRule } from "./patterns.ts";
import { LOCAL_COMPONENT_GATES, type LocalComponentsGate } from "./creategate.ts";

export type RuleSeverity = "off" | "error" | "warning" | "info";
export type ReadyGate = "off" | "warn" | "block";

export interface DesignRules {
  /** Prüfregeln: Schwere je Regel, Raster in px, ausgenommene Ebenen (Namen oder "/Regex/") */
  lint?: { rules?: Partial<Record<LintRule, RuleSeverity>>; grid?: number; ignore?: string[] };
  /** Erlaubte Schriftfamilien */
  fonts?: string[];
  /** Bibliotheken des Unternehmensdesignsets (Datei-IDs) */
  libraries?: string[];
  /** Freigabe „Bereit für Entwicklung“ bei Fehlern im Frame: nichts tun, warnen oder sperren */
  readyGate?: ReadyGate;
  /** Leitfaden in Markdown: Gestaltungsregeln, Einsatz der Komponenten, Do/Don't */
  guidelines?: string;
  /** Code-Ziel des Unternehmens („react“ oder Plugin-ID wie „fluent-ui“): generate_code ohne Angabe nutzt es */
  codeTarget?: string;
  /** Mindestabdeckung des Designsets (0–100) für „Bereit für Entwicklung“; wirkt mit readyGate warn/block */
  minCoverage?: number;
  /** Pattern-Regeln je Komponente (erlaubter Inhalt, keine Verschachtelung, Platzierung, Anzahl je Bildschirm) */
  patterns?: PatternRule[];
  /**
   * Neue lokale Komponenten und Rahmen, die ein Muster des Designsets nachbauen, beim Anlegen (propose_changes):
   * melden (warn), nur mit Begründung zulassen (justify) oder sperren (block). Gilt nicht in den Designset-Dateien selbst.
   */
  localComponents?: LocalComponentsGate;
}

const SEVERITIES: RuleSeverity[] = ["off", "error", "warning", "info"];
const GATES: ReadyGate[] = ["off", "warn", "block"];
const strings = (v: unknown, max: number, len: number): string[] | undefined =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter((x) => x && x.length <= len))].slice(0, max) : undefined;

/** Unbekanntes in ein gültiges Regelwerk überführen (tolerant: Unbekanntes fällt weg) */
export function normalizeDesignRules(raw: unknown): DesignRules {
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  const out: DesignRules = {};
  const lint = r["lint"] as Record<string, unknown> | undefined;
  if (lint && typeof lint === "object") {
    const l: NonNullable<DesignRules["lint"]> = {};
    const rules = lint["rules"] as Record<string, unknown> | undefined;
    if (rules && typeof rules === "object") {
      const m: Partial<Record<LintRule, RuleSeverity>> = {};
      for (const k of LINT_RULES) { const v = rules[k]; if (typeof v === "string" && SEVERITIES.includes(v as RuleSeverity)) m[k] = v as RuleSeverity; }
      if (Object.keys(m).length) l.rules = m;
    }
    const grid = lint["grid"];
    if (typeof grid === "number" && grid >= 0 && grid <= 64) l.grid = grid;
    const ignore = strings(lint["ignore"], 100, 200);
    if (ignore?.length) l.ignore = ignore;
    if (Object.keys(l).length) out.lint = l;
  }
  const fonts = strings(r["fonts"], 50, 100);
  if (fonts) out.fonts = fonts;
  const libs = strings(r["libraries"], 50, 64);
  if (libs) out.libraries = libs;
  if (typeof r["readyGate"] === "string" && GATES.includes(r["readyGate"] as ReadyGate)) out.readyGate = r["readyGate"] as ReadyGate;
  if (typeof r["guidelines"] === "string" && r["guidelines"].trim()) out.guidelines = r["guidelines"].slice(0, 50_000);
  if (typeof r["codeTarget"] === "string" && /^[a-z0-9][a-z0-9._-]{1,63}$/.test(r["codeTarget"])) out.codeTarget = r["codeTarget"];
  const min = r["minCoverage"];
  if (typeof min === "number" && min > 0 && min <= 100) out.minCoverage = Math.round(min);
  const patterns = normalizePatterns(r["patterns"]);
  if (patterns?.length) out.patterns = patterns;
  if (typeof r["localComponents"] === "string" && LOCAL_COMPONENT_GATES.includes(r["localComponents"] as LocalComponentsGate)) out.localComponents = r["localComponents"] as LocalComponentsGate;
  return out;
}

/** Organisation und Projekt zusammenführen: das Projekt geht vor, Listen ersetzt es nur, wenn es sie selbst setzt */
export function mergeDesignRules(org: DesignRules, project: DesignRules): DesignRules {
  const lintRules = { ...org.lint?.rules, ...project.lint?.rules };
  const lint = {
    ...(Object.keys(lintRules).length ? { rules: lintRules } : {}),
    ...((project.lint?.grid ?? org.lint?.grid) !== undefined ? { grid: (project.lint?.grid ?? org.lint?.grid)! } : {}),
    ...((project.lint?.ignore ?? org.lint?.ignore) ? { ignore: (project.lint?.ignore ?? org.lint?.ignore)! } : {}),
  };
  const guidelines = [org.guidelines, project.guidelines].filter(Boolean).join("\n\n");
  const patterns = mergePatterns(org.patterns, project.patterns);
  return {
    ...(Object.keys(lint).length ? { lint } : {}),
    ...((project.fonts ?? org.fonts) ? { fonts: (project.fonts ?? org.fonts)! } : {}),
    ...((project.libraries ?? org.libraries) ? { libraries: (project.libraries ?? org.libraries)! } : {}),
    ...((project.readyGate ?? org.readyGate) ? { readyGate: (project.readyGate ?? org.readyGate)! } : {}),
    ...(guidelines ? { guidelines } : {}),
    ...((project.codeTarget ?? org.codeTarget) ? { codeTarget: (project.codeTarget ?? org.codeTarget)! } : {}),
    ...((project.minCoverage ?? org.minCoverage) ? { minCoverage: (project.minCoverage ?? org.minCoverage)! } : {}),
    ...(patterns?.length ? { patterns } : {}),
    ...((project.localComponents ?? org.localComponents) ? { localComponents: (project.localComponents ?? org.localComponents)! } : {}),
  };
}

/** Lint-Konfiguration für eine Datei; `fileId` gehört zum Designset, wenn sie in `libraries` steht */
export function lintConfigFromRules(rules: DesignRules, fileId?: string): LintConfig {
  return {
    ...(rules.lint?.rules ? { rules: rules.lint.rules } : {}),
    ...(rules.lint?.grid !== undefined ? { grid: rules.lint.grid } : {}),
    ...(rules.lint?.ignore ? { ignore: rules.lint.ignore } : {}),
    ...(rules.fonts?.length ? { fonts: rules.fonts } : {}),
    ...(rules.libraries?.length ? { libraries: rules.libraries, isLibrary: !!fileId && rules.libraries.includes(fileId) } : {}),
    ...(rules.patterns?.length ? { patterns: rules.patterns } : {}),
  };
}
