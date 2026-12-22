#!/usr/bin/env node
/**
 * Stand für die Versionsanzeige festhalten (vor dem Einspielen, da .git nicht mitkommt): schreibt build-info.json mit
 * Commit, Zeitpunkt des Commits, Zeitpunkt des Baus und ob es ungespeicherte Änderungen gab.
 *   node tools/build-info.mjs
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const info = {
  commit: git("rev-parse", "--short=10", "HEAD"),
  commitDate: git("log", "-1", "--format=%cI"),
  subject: git("log", "-1", "--format=%s").slice(0, 120),
  dirty: git("status", "--porcelain", "--untracked-files=no", "--", ".", ":!.claude").length > 0,
  builtAt: new Date().toISOString(),
};
writeFileSync(new URL("../build-info.json", import.meta.url), `${JSON.stringify(info, null, 2)}\n`);
console.log(`build-info.json: ${info.commit}${info.dirty ? " (mit lokalen Änderungen)" : ""}`);
