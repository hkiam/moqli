/**
 * Registry der Integrations-Plugins (docs/15): eingebaute Plugins und externe aus MOQLI_PLUGIN_DIR.
 *
 * Externe Plugins sind ES-Module (`*.js`, `*.mjs` oder ein Ordner mit `index.js`/`index.mjs`) mit
 * `export default { api: 1, id, name, description, category, connection?, issues?, reviews?, notify?, repository?, codeExport? }`.
 * Sie laufen im Serverprozess; deshalb legt sie nur der Betrieb ab, nie die Oberfläche.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { azureDevops } from "./builtin/azure-devops.ts";
import { github } from "./builtin/github.ts";
import { gitlab } from "./builtin/gitlab.ts";
import { jira } from "./builtin/jira.ts";
import { openproject } from "./builtin/openproject.ts";
import { redmine } from "./builtin/redmine.ts";
import { slack } from "./builtin/slack.ts";
import { teams } from "./builtin/teams.ts";
import { fluentUi } from "./builtin/fluent-ui.ts";
import { json, reviewTexts } from "./shared.ts";
import type { Connection, Fetch, IntegrationPlugin, IssueLink, PluginContext } from "./types.ts";

/** Reihenfolge zählt beim Erkennen von Ticketadressen: genauere Muster zuerst, GitHub zuletzt */
export const BUILTIN_PLUGINS: IntegrationPlugin[] = [gitlab, azureDevops, jira, openproject, redmine, github, teams, slack, fluentUi];

const ID = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const CATEGORIES = new Set(["tickets", "tests", "chat", "automation", "export"]);
/** Kernformat, das kein Plugin ist */
export const CORE_FORMAT = "moqli";

export interface RegisteredPlugin { plugin: IntegrationPlugin; source: "builtin" | "extern"; file?: string }

/** Prüft die Form eines Plugins; liefert eine Meldung oder nichts */
export function checkPlugin(p: unknown): string | undefined {
  const x = p as Partial<IntegrationPlugin> | undefined;
  if (!x || typeof x !== "object") return "kein Objekt als Standardexport";
  if (x.api !== 1) return `nicht unterstützte API-Version ${String(x.api)} (erwartet 1)`;
  if (typeof x.id !== "string" || !ID.test(x.id) || x.id === CORE_FORMAT) return `ungültige ID „${String(x.id)}“`;
  if (typeof x.name !== "string" || !x.name.trim()) return "Name fehlt";
  if (!CATEGORIES.has(String(x.category))) return `unbekannte Kategorie „${String(x.category)}“`;
  if ((x.issues || x.reviews || x.notify || x.tests) && !x.connection?.url?.placeholder) return "connection.url.placeholder fehlt";
  if (!x.issues && !x.reviews && !x.notify && !x.repository && !x.codeExport && !x.tests) return "keine Fähigkeit (issues, reviews, notify, repository, codeExport oder tests)";
  if (x.tests && (typeof x.tests.parseUrl !== "function" || typeof x.tests.create !== "function" || typeof x.tests.fetch !== "function")) return "tests braucht parseUrl, create und fetch";
  if (x.tests?.hook !== undefined && typeof x.tests.hook !== "function") return "tests.hook muss eine Funktion sein";
  if (x.issues && (typeof x.issues.parseUrl !== "function" || typeof x.issues.create !== "function" || typeof x.issues.fetch !== "function")) return "issues braucht parseUrl, create und fetch";
  if (x.reviews && (typeof x.reviews.create !== "function" || typeof x.reviews.update !== "function")) return "reviews braucht create und update";
  if (x.notify && typeof x.notify.message !== "function") return "notify braucht message";
  if (x.repository && ["probe", "exists", "read", "webUrl", "tagUrl"].some((k) => typeof (x.repository as unknown as Record<string, unknown>)[k] !== "function")) return "repository braucht probe, exists, read, webUrl und tagUrl";
  if (x.codeExport && (typeof x.codeExport.snippet !== "function" || !x.codeExport.label)) return "codeExport braucht label und snippet";
  if (x.codeExport?.project !== undefined && typeof x.codeExport.project !== "function") return "codeExport.project muss eine Funktion sein";
  return undefined;
}

export class IntegrationRegistry {
  private readonly map = new Map<string, RegisteredPlugin>();
  constructor(builtins: IntegrationPlugin[] = BUILTIN_PLUGINS) {
    for (const p of builtins) this.map.set(p.id, { plugin: p, source: "builtin" });
  }

  /** Lädt externe Plugins aus einem Verzeichnis; Fehler einzelner Plugins werden gemeldet, nicht geworfen */
  async loadDir(dir: string, log: (msg: string, err?: unknown) => void = () => {}): Promise<string[]> {
    const loaded: string[] = [];
    const root = resolve(dir);
    if (!existsSync(root)) { log(`Plugin-Verzeichnis ${root} gibt es nicht`); return loaded; }
    for (const name of readdirSync(root).sort()) {
      const full = join(root, name);
      let file: string | undefined;
      if (statSync(full).isDirectory()) file = ["index.mjs", "index.js"].map((f) => join(full, f)).find((f) => existsSync(f));
      else if (/\.(m?js)$/.test(name)) file = full;
      if (!file) continue;
      try {
        const mod = await import(pathToFileURL(file).href) as { default?: unknown };
        const err = checkPlugin(mod.default);
        if (err) { log(`Plugin ${name} nicht geladen: ${err}`); continue; }
        const p = mod.default as IntegrationPlugin;
        if (this.map.has(p.id)) { log(`Plugin ${name} nicht geladen: ID „${p.id}“ ist schon vergeben`); continue; }
        this.map.set(p.id, { plugin: p, source: "extern", file });
        loaded.push(p.id);
      } catch (e) { log(`Plugin ${name} nicht geladen`, e); }
    }
    return loaded;
  }

  list(): RegisteredPlugin[] { return [...this.map.values()]; }
  get(id: string): IntegrationPlugin | undefined { return this.map.get(id)?.plugin; }
  has(id: string): boolean { return this.map.has(id); }

  /** Kontext für Plugin-Aufrufe */
  context(fetch: Fetch): PluginContext { return { fetch, review: reviewTexts, json }; }

  /** Ticketadresse über alle Plugins mit issues erkennen */
  parseIssueUrl(raw: string): Pick<IssueLink, "system" | "key" | "url"> | null {
    let u: URL;
    try { u = new URL(raw.trim()); } catch { return null; }
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    for (const { plugin } of this.map.values()) {
      const r = plugin.issues?.parseUrl(u);
      if (r) return { system: plugin.id, ...r };
    }
    return null;
  }

  /** Adresse eines Testfalls über alle Plugins mit tests erkennen */
  parseTestUrl(raw: string): { system: string; key: string; url: string } | null {
    let u: URL;
    try { u = new URL(raw.trim()); } catch { return null; }
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    for (const { plugin } of this.map.values()) {
      const r = plugin.tests?.parseUrl(u);
      if (r) return { system: plugin.id, ...r };
    }
    return null;
  }

  /** Verbindung, die zu einem Testfall passt (gleiches System und gleicher Rechner) */
  testConnectionFor(conns: Connection[], link: { system: string; url: string }): Connection | undefined {
    let target: URL;
    try { target = new URL(link.url); } catch { return undefined; }
    return conns.find((c) => { try { return c.plugin === link.system && !!this.get(c.plugin)?.tests && new URL(c.url).host === target.host; } catch { return false; } });
  }

  /** Verbindung, die zu einer Ticketadresse passt */
  connectionFor(conns: Connection[], link: Pick<IssueLink, "system" | "url">): Connection | undefined {
    let target: URL;
    try { target = new URL(link.url); } catch { return undefined; }
    return conns.find((c) => {
      if (c.plugin !== link.system) return false;
      const p = this.get(c.plugin);
      if (!p?.issues) return false;
      try { return p.issues.matches ? p.issues.matches(c, target) : new URL(c.url).host === target.host; } catch { return false; }
    });
  }

  /** kurze Beschreibung des Ziels einer Verbindung */
  describe(c: Connection): string {
    try { return this.get(c.plugin)?.describe?.(c) ?? new URL(c.url).host; } catch { return c.url; }
  }
}
