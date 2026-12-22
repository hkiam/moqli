/**
 * Stand des laufenden Servers für die Versionsanzeige: build-info.json (vor dem Einspielen von tools/build-info.mjs
 * geschrieben), sonst git im Arbeitsverzeichnis (Entwicklung), sonst unbekannt.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { migrations } from "./schema.ts";

export interface BuildInfo {
  commit: string | null;
  commitDate: string | null;
  subject: string | null;
  dirty: boolean;
  builtAt: string | null;
  /** woher die Angabe stammt */
  source: "build-info" | "git" | "unknown";
  /** Datenbankschema (letzte Migration) */
  schema: number;
  startedAt: string;
}

const startedAt = new Date().toISOString();
let cached: BuildInfo | undefined;

export function buildInfo(): BuildInfo {
  if (cached) return cached;
  const schema = Math.max(...migrations.map((m) => m.version));
  try {
    const j = JSON.parse(readFileSync(new URL("../../../build-info.json", import.meta.url), "utf8")) as Partial<BuildInfo>;
    cached = { commit: j.commit ?? null, commitDate: j.commitDate ?? null, subject: j.subject ?? null, dirty: !!j.dirty, builtAt: j.builtAt ?? null, source: "build-info", schema, startedAt };
    return cached;
  } catch { /* keine Datei */ }
  try {
    const git = (...a: string[]) => execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).trim();
    cached = { commit: git("rev-parse", "--short=10", "HEAD"), commitDate: git("log", "-1", "--format=%cI"), subject: git("log", "-1", "--format=%s").slice(0, 120), dirty: git("status", "--porcelain", "--untracked-files=no", "--", ".", ":!.claude").length > 0, builtAt: null, source: "git", schema, startedAt };
  } catch {
    cached = { commit: null, commitDate: null, subject: null, dirty: false, builtAt: null, source: "unknown", schema, startedAt };
  }
  return cached;
}
