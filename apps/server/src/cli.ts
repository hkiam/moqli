/**
 * Moqli-Kommandozeile für den Betrieb. Nutzt dieselbe Konfiguration (Umgebungsvariablen) wie der Server.
 *
 *   moqli backup [ziel.moqli-backup]          Sicherung von Datenbank und Objektspeicher
 *   moqli restore <datei> [--force]           Sicherung einspielen (Server vorher stoppen)
 *   moqli backups                             Sicherungen im Sicherungsverzeichnis auflisten
 *   moqli export <datei-id> [ziel.moqli]      Eine Datei samt Kommentaren exportieren
 *   moqli import <datei.moqli|.fig> --project <projekt-id>
 *   moqli storage-v2 [--all|<datei-id> …] [--dry-run] [--gc]   Dateien auf Ablageformat v2 umstellen (docs/19, 2.2)
 *   moqli lint <datei.fig|.moqli> [--config .moqli-lint.json] [--server <url> --project <id>|--file <id>] [--json] [--strict]
 *   moqli tokens pull <ziel> --server <url> --file <datei-id> [--format json|css|tailwind|style-dictionary]
 *   moqli tokens push <datei.json> --server <url> --file <datei-id> [--mode <name>] [--collection <name>] [--dry-run]
 *   moqli code-scan <ordner> [--out komponenten.json] [--server <url> --file <datei-id>] [--repo <name>] [--dry-run]
 *   moqli feedback [list|show <id>|set <id> <stand>] --server <url> [--status open|all|…] [--out <ordner>] [--note <text>] [--json]
 *   moqli i18n pull <ordner> --server <url> --file <datei-id> [--format json|nested|xliff] [--lang de,fr] [--fallback]
 *   moqli i18n push <ordner|datei> --server <url> --file <datei-id> [--format …] [--dry-run]
 *   moqli i18n check --server <url> --file <datei-id> [--frame <id>] [--lang de,fr] [--strict]
 *   moqli katalog-export --file <datei-id> --out <ordner> [--vorlage <ordner>] [--server <url>] [--datei <schlüssel>] [--version <n>] [--seiten a,b] [--links] [--aufraeumen]
 *   moqli katalog-export --fig <datei.fig|.moqli> --out <ordner> [--vorlage <ordner>]
 *
 * Mit eingebettetem PostgreSQL (PGlite) darf der Server während restore/import nicht laufen.
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { unzipSync } from "fflate";
import { importFig } from "@moqli/io-figma";
import { lintDocument, scanReactComponents, summarizeLint, type ConnectReport, type LintConfig } from "@moqli/io-code";
import { buildChildIndex, migrateDocument, resolveTree, type MoqliDocument } from "@moqli/model";
import { basename, join, relative } from "node:path";
import { backupName, createBackup, listBackups, restoreBackup } from "./backup.ts";
import { openBlobStore } from "./blobs.ts";
import { loadConfig } from "./config.ts";
import { openDatabase } from "./db.ts";
import { DocumentService } from "./documents.ts";
import { exportMoqli, importMoqli, isMoqliFile } from "./moqli-file.ts";
import { tokensPull, tokensPush, type PullFormat } from "./tokensync.ts";
import { loadLintRules, mergeLintConfig } from "./lintrules.ts";
import { FileStore } from "./storage.ts";
import { katalogExport } from "./katalogcli.ts";
import { storageV2 } from "./storagecli.ts";

const HELP = `Moqli – Betrieb

  backup [ziel]                      Sicherung schreiben (Standard: <MOQLI_BACKUP_DIR>/moqli-<zeit>.moqli-backup)
  restore <datei> [--force]          Sicherung einspielen; --force ersetzt vorhandene Daten
  backups                            Vorhandene Sicherungen auflisten
  export <datei-id> [ziel]           Datei als .moqli exportieren
  import <datei> --project <id>      .moqli oder .fig in ein Projekt importieren
  storage-v2 [--all|<datei-id> …] [--dry-run] [--gc]
                                     Dateien auf Ablageformat v2 umstellen (Seiten-Blobs, Manifest je Version);
                                     v1 bleibt als Rückfall liegen, bereits umgestellte Stände werden übersprungen;
                                     --dry-run zählt nur, --gc räumt nicht mehr referenzierte v2-Blobs auf
  lint <datei> [--config <json>] [--server <url> --project <id>|--file <id>] [--json] [--strict]
                                     mit --server das Regelwerk von Organisation und Projekt (MOQLI_TOKEN);
                                     --config bzw. .moqli-lint.json gehen einzelnen Regeln vor
                                     Design-Linter ohne Server (für CI); Exit 1 bei Fehlern, mit --strict auch bei Warnungen
  tokens pull <ziel> --server <url> --file <id> [--format json|css|tailwind|style-dictionary]
                                     Tokens der Datei ins Repo schreiben (nur Geändertes; MOQLI_TOKEN)
  tokens push <datei.json> --server <url> --file <id> [--mode <m>] [--collection <c>] [--dry-run]
                                     DTCG-Tokens aus dem Repo in die Datei übernehmen (Git-Sync in der CI)
  code-scan <ordner> [--out <json>] [--server <url> --file <id>] [--repo <name>] [--dry-run]
                                     React-Komponenten (.tsx/.jsx) einlesen; mit --server und MOQLI_TOKEN direkt
                                     mit den Komponenten der Datei verbinden („Repo verbinden“)
  feedback [list] --server <url> [--status open|new|in_progress|done|rejected|all] [--kind bug|feature|question] [--json]
  feedback show <id> --server <url> [--out <ordner>]
                                     Rückmeldungen abholen (Kontext als JSON, Bildschirmfoto als Datei; MOQLI_TOKEN, Administration)
  feedback set <id> <in_progress|done|rejected|new> --server <url> [--note <text>]
  i18n pull <ordner> --server <url> --file <id> [--format json|nested|xliff] [--lang de,fr] [--fallback]
                                     Übersetzungsdateien je Sprache ins Repo schreiben (<ordner>/<sprache>.json; nur Geändertes)
  i18n push <ordner|datei> --server <url> --file <id> [--format …] [--dry-run]
                                     Übersetzungen aus dem Repo übernehmen (Dateiname = Sprache; Quellsprache wird übersprungen)
  i18n check --server <url> --file <id> [--frame <id>] [--lang de,fr] [--strict]
                                     Übersetzungen prüfen, mit --frame auch Überläufe je Sprache; Exit 1 bei Fehlern
                                     (mit --strict auch bei fehlenden Übersetzungen und Überläufen)
  katalog-export --file <id> --out <ordner> [--vorlage <ordner>] [--server <url>] [--datei <schlüssel>]
                 [--version <n>] [--seiten a,b] [--links] [--ohne-md] [--aufraeumen]
                                     Patternkatalog-Struktur (figma-achsen.json, figma-seiten.json, beschreibungen/*)
                                     schreiben (nur Geändertes); --vorlage = bisheriger Ordner (Zuordnung bleibt;
                                     hat er figma-achsen.md, wird sie neu erzeugt); verwaiste beschreibungen/* im
                                     Zielordner werden gemeldet, --aufraeumen löscht sie;
                                     Server Standard MOQLI_SERVER bzw. http://127.0.0.1:4800, MOQLI_TOKEN
  katalog-export --fig <datei.fig|.moqli> --out <ordner> [--vorlage <ordner>]
                                     dasselbe lokal ohne Server

Konfiguration wie beim Server: MOQLI_DATA_DIR, DATABASE_URL, MOQLI_S3_*, MOQLI_BACKUP_DIR.`;

/** Design-Linter direkt auf einer Datei – ohne Datenbank, für CI-Pipelines. */
async function lint(path: string | undefined, opt: (n: string) => string | undefined, flags: Set<string>): Promise<number> {
  const configPath = opt("--config");
  if (!path) { console.error("Datei angeben: moqli lint <datei.fig|.moqli>"); return 2; }
  const bytes = new Uint8Array(await readFile(path));
  let doc: MoqliDocument;
  if (isMoqliFile(bytes)) {
    const gz = unzipSync(bytes)["document.client.json.gz"];
    if (!gz) { console.error(`${path}: Dokument fehlt`); return 2; }
    doc = migrateDocument(JSON.parse(gunzipSync(gz).toString("utf8")) as MoqliDocument);
  } else doc = importFig(bytes).document;
  const local: LintConfig = configPath ? (JSON.parse(await readFile(configPath, "utf8")) as LintConfig) : await readFile(".moqli-lint.json", "utf8").then((t) => JSON.parse(t) as LintConfig, () => ({}));
  let cfg: LintConfig = local;
  const server = opt("--server");
  if (server) {
    const token = process.env.MOQLI_TOKEN;
    if (!token) { console.error("MOQLI_TOKEN (Zugriffstoken) fehlt"); return 2; }
    try {
      const r = await loadLintRules({ server, token, project: opt("--project"), file: opt("--file") });
      cfg = mergeLintConfig(r.config, local);
      // Eine .fig-Datei kennt die Bibliotheken des Servers nicht: Designset-Prüfung nur bei Moqli-Dateien
      if (cfg.libraries?.length && !Object.values(doc.nodes).some((n) => n.library)) {
        const { libraries: _l, isLibrary: _i, ...rest } = cfg; cfg = rest;
        console.error("Hinweis: Die Datei enthält keine Bibliotheksbezüge (z. B. .fig) – „Komponente außerhalb des Designsets“ wird nicht geprüft.");
      }
      console.error(`Regelwerk vom Server (${r.scope === "file" ? "Datei" : "Projekt"}): ${Object.keys(cfg.rules ?? {}).length} Regeln, Raster ${cfg.grid ?? 4}${cfg.fonts?.length ? `, Schriften ${cfg.fonts.join(", ")}` : ""}`);
    } catch (e) { console.error((e as Error).message); return 2; }
  }
  const children = buildChildIndex(doc);
  const root = doc.nodes[doc.rootId];
  const pages = Object.values(doc.nodes).filter((n) => n.type === "page" && n.parentId === root?.id && !/internal only/i.test(n.name)).map((p) => ({ id: p.id, name: p.name }));
  const issues = lintDocument(doc, (id) => resolveTree(doc, id, { children, includeHidden: true }), pages, cfg);
  const sum = summarizeLint(issues);
  if (flags.has("--json")) console.log(JSON.stringify({ file: basename(path), summary: sum, issues }, null, 2));
  else {
    const icon = { error: "✖", warning: "⚠", info: "·" } as const;
    for (const i of issues.filter((x) => x.severity !== "info" || flags.has("--verbose"))) console.log(`${icon[i.severity]} ${i.page} › ${i.name} [${i.address}] ${i.rule}: ${i.message}`);
    console.log(`\n${basename(path)}: ${sum.errors} Fehler, ${sum.warnings} Warnungen, ${sum.infos} Hinweise${flags.has("--verbose") ? "" : " (Hinweise mit --verbose)"}`);
  }
  return sum.errors > 0 || (flags.has("--strict") && sum.warnings > 0) ? 1 : 0;
}

/** React-Komponenten eines Ordners einlesen und als Manifest schreiben bzw. an den Server schicken */
async function codeScan(dir: string | undefined, opt: (n: string) => string | undefined, flags: Set<string>): Promise<number> {
  if (!dir) { console.error("Ordner angeben: moqli code-scan <ordner>"); return 2; }
  const skip = new Set(["node_modules", ".git", "dist", "build", "coverage", ".next", "storybook-static"]);
  const files: { path: string; text: string }[] = [];
  const walk = async (d: string) => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!skip.has(e.name) && !e.name.startsWith(".")) await walk(join(d, e.name)); continue; }
      if (/\.(tsx|jsx)$/.test(e.name) && !/\.(test|spec|stories)\.[jt]sx$/.test(e.name)) files.push({ path: relative(dir, join(d, e.name)), text: await readFile(join(d, e.name), "utf8") });
    }
  };
  await walk(dir);
  const components = scanReactComponents(files);
  console.error(`${files.length} Dateien, ${components.length} Komponenten`);
  const out = opt("--out");
  if (out) await writeFile(out, JSON.stringify(components, null, 2));
  const server = opt("--server"), file = opt("--file");
  if (!server && !out) console.log(JSON.stringify(components, null, 2));
  if (!server) return 0;
  if (!file) { console.error("--file <datei-id> fehlt"); return 2; }
  const token = process.env.MOQLI_TOKEN;
  if (!token) { console.error("MOQLI_TOKEN (Zugriffstoken) fehlt"); return 2; }
  const repo = opt("--repo");
  const res = await fetch(`${server.replace(/\/$/, "")}/api/files/${encodeURIComponent(file)}/code-components`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ components, ...(repo ? { repo } : {}), dryRun: flags.has("--dry-run") }),
  });
  if (!res.ok) { console.error(`Server: ${res.status} ${await res.text()}`); return 1; }
  const r = (await res.json()) as ConnectReport;
  for (const c of r.connections) console.log(`✔ ${c.name} → ${c.component} (${c.path})${c.unmatched.length ? `  ohne Prop: ${c.unmatched.join(", ")}` : ""}${c.missing.length ? `  Pflicht-Props ohne Gegenstück: ${c.missing.join(", ")}` : ""}`);
  for (const u of r.unconnected) console.log(`· ${u.name}: keine Code-Komponente`);
  console.log(`\n${r.connections.length} verbunden, ${r.unconnected.length} ohne Code, ${r.unused.length} Code-Komponenten ohne Design${flags.has("--dry-run") ? " (Probelauf)" : ""}`);
  return 0;
}

/** Git-Sync der Tokens: pull/push gegen die REST-API (ohne Datenbank) */
async function tokens(rest: string[], opt: (n: string) => string | undefined, flags: Set<string>): Promise<number> {
  const valued = new Set(["--server", "--file", "--format", "--mode", "--collection"]);
  const pos = rest.filter((a, i) => !a.startsWith("--") && !(i > 0 && valued.has(rest[i - 1]!)));
  const [sub, path] = pos;
  const server = opt("--server"), file = opt("--file"), token = process.env.MOQLI_TOKEN;
  if ((sub !== "pull" && sub !== "push") || !path) { console.error("moqli tokens pull <ziel> | push <datei.json> --server <url> --file <datei-id>"); return 2; }
  if (!server || !file) { console.error("--server und --file angeben"); return 2; }
  if (!token) { console.error("MOQLI_TOKEN (Zugriffstoken) fehlt"); return 2; }
  const target = { server, file, token };
  try {
    if (sub === "pull") {
      const format = (opt("--format") ?? "json") as PullFormat;
      if (!["json", "css", "tailwind", "style-dictionary"].includes(format)) { console.error(`Unbekanntes Format ${format}`); return 2; }
      const r = await tokensPull(target, path, format);
      for (const c of r.changed) console.log(`geändert: ${c}`);
      console.log(`${r.count} Tokens, ${r.files} Dateien, ${r.changed.length} geändert`);
    } else {
      const r = await tokensPush(target, path, { mode: opt("--mode"), collection: opt("--collection"), dryRun: flags.has("--dry-run") });
      for (const w of r.warnings) console.log(`⚠ ${w}`);
      console.log(`${r.created} neu, ${r.updated} geändert, ${r.skipped} übersprungen${r.dryRun ? " (Probelauf)" : ""}`);
    }
    return 0;
  } catch (e) { console.error((e as Error).message); return 1; }
}

const KIND_LABEL: Record<string, string> = { bug: "Fehler", feature: "Funktion", question: "Frage" };

/** Rückmeldungen über die REST-API abholen und bearbeiten */
async function feedback(rest: string[], opt: (n: string) => string | undefined, flags: Set<string>): Promise<number> {
  const valued = new Set(["--server", "--status", "--kind", "--out", "--note", "--limit"]);
  const pos = rest.filter((a, i) => !a.startsWith("--") && !(i > 0 && valued.has(rest[i - 1]!)));
  const [sub = "list", id, status] = pos;
  const server = opt("--server")?.replace(/\/$/, ""), token = process.env.MOQLI_TOKEN;
  if (!server) { console.error("--server <url> angeben"); return 2; }
  if (!token) { console.error("MOQLI_TOKEN (Zugriffstoken) fehlt"); return 2; }
  const call = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(`${server}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}) } });
    if (!res.ok) throw new Error(`Server: ${res.status} ${await res.text()}`);
    return res;
  };
  try {
    if (sub === "list") {
      const st = opt("--status") ?? "open", kind = opt("--kind");
      const q = new URLSearchParams({ ...(st !== "all" ? { status: st } : {}), ...(kind ? { kind } : {}), limit: opt("--limit") ?? "200" });
      const list = (await (await call(`/api/feedback?${q}`)).json()) as { id: string; kind: string; title: string; status: string; author: { name: string } | null; file: { name: string } | null; createdAt: string }[];
      if (flags.has("--json")) { console.log(JSON.stringify(list, null, 2)); return 0; }
      for (const f of list) console.log(`${f.id}  ${f.createdAt.slice(0, 10)}  ${(KIND_LABEL[f.kind] ?? f.kind).padEnd(8)} ${f.status.padEnd(11)} ${f.title}${f.author ? `  – ${f.author.name}` : ""}${f.file ? ` (${f.file.name})` : ""}`);
      console.log(`${list.length} Rückmeldungen`);
      return 0;
    }
    if (!id) { console.error(`moqli feedback ${sub} <id>`); return 2; }
    if (sub === "show") {
      const item = (await (await call(`/api/feedback/${id}`)).json()) as { hasScreenshot: boolean };
      const out = opt("--out");
      if (!out) { console.log(JSON.stringify(item, null, 2)); return 0; }
      await mkdir(out, { recursive: true });
      await writeFile(join(out, `feedback-${id}.json`), JSON.stringify(item, null, 2));
      if (item.hasScreenshot) {
        const res = await call(`/api/feedback/${id}/screenshot`);
        const ext = res.headers.get("content-type")?.includes("png") ? "png" : "jpg";
        await writeFile(join(out, `feedback-${id}.${ext}`), new Uint8Array(await res.arrayBuffer()));
      }
      console.log(`Geschrieben nach ${out}`);
      return 0;
    }
    if (sub === "set") {
      if (!status) { console.error("moqli feedback set <id> <in_progress|done|rejected|new>"); return 2; }
      const note = opt("--note");
      await call(`/api/feedback/${id}`, { method: "PATCH", body: JSON.stringify({ status, ...(note !== undefined ? { resolution: note } : {}) }) });
      console.log(`${id}: ${status}`);
      return 0;
    }
    console.error(`Unbekannt: feedback ${sub}`);
    return 2;
  } catch (e) { console.error((e as Error).message); return 1; }
}

/** Übersetzungsdateien zwischen Repo und Datei abgleichen (für CI und Übersetzungsplattformen mit Git-Anbindung) */
async function i18n(rest: string[], opt: (n: string) => string | undefined, flags: Set<string>): Promise<number> {
  const valued = new Set(["--server", "--file", "--format", "--lang", "--frame"]);
  const pos = rest.filter((a, i) => !a.startsWith("--") && !(i > 0 && valued.has(rest[i - 1]!)));
  const [sub, path] = pos;
  const server = opt("--server")?.replace(/\/$/, ""), file = opt("--file"), token = process.env.MOQLI_TOKEN;
  if (!sub || !["pull", "push", "check"].includes(sub) || (sub !== "check" && !path)) { console.error("moqli i18n pull <ordner> | push <ordner|datei> | check --server <url> --file <datei-id>"); return 2; }
  if (!server || !file) { console.error("--server und --file angeben"); return 2; }
  if (!token) { console.error("MOQLI_TOKEN (Zugriffstoken) fehlt"); return 2; }
  const call = async (p: string, init: RequestInit = {}, type = "application/json") => {
    const res = await fetch(`${server}${p}`, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": type } : {}) } });
    if (!res.ok) throw new Error(`Server: ${res.status} ${await res.text()}`);
    return res;
  };
  const q = async <T>(name: string, input: Record<string, unknown>) => (await (await call(`/api/q/${name}`, { method: "POST", body: JSON.stringify({ fileId: file, ...input }) })).json()) as T;
  const wanted = opt("--lang")?.split(",").map((l) => l.trim()).filter(Boolean);
  type Lang = { code: string; source: boolean; translated: number; missing: number };
  try {
    if (sub === "pull") {
      const format = opt("--format") ?? "json";
      if (!["json", "nested", "xliff"].includes(format)) { console.error(`Unbekanntes Format ${format}`); return 2; }
      const { languages } = await q<{ languages: Lang[] }>("list_languages", {});
      const list = languages.filter((l) => !wanted || wanted.includes(l.code));
      if (!list.length) { console.error("Die Datei hat noch keine Sprachen"); return 1; }
      await mkdir(path!, { recursive: true });
      let changed = 0;
      for (const l of list) {
        const text = await (await call(`/api/files/${file}/i18n/${encodeURIComponent(l.code)}?format=${format}${flags.has("--fallback") ? "&fallback=1" : ""}`)).text();
        const target = join(path!, `${l.code}.${format === "xliff" ? "xlf" : "json"}`);
        const before = await readFile(target, "utf8").catch(() => undefined);
        if (before === text) continue;
        await writeFile(target, text);
        changed++;
        console.log(`geändert: ${target}${l.source ? " (Quellsprache)" : ` (${l.translated} übersetzt, ${l.missing} fehlen)`}`);
      }
      console.log(`${list.length} Sprachen, ${changed} Dateien geändert`);
      return 0;
    }
    if (sub === "push") {
      const isFile = /\.(json|xlf|xliff)$/i.test(path!);
      const names = isFile ? [basename(path!)] : (await readdir(path!)).filter((n) => /\.(json|xlf|xliff)$/i.test(n));
      const dir = isFile ? join(path!, "..") : path!;
      const { languages } = await q<{ languages: Lang[] }>("list_languages", {});
      const source = languages.find((l) => l.source)?.code;
      let errors = 0;
      for (const name of names) {
        const lang = name.replace(/\.(json|xlf|xliff)$/i, "");
        if (wanted && !wanted.includes(lang)) continue;
        if (lang === source) { console.log(`übersprungen: ${name} (Quellsprache – Texte kommen aus dem Entwurf)`); continue; }
        const body = await readFile(join(dir, name), "utf8");
        const xliff = /\.xlf{1,2}$|\.xliff$/i.test(name);
        const params = new URLSearchParams({ ...(opt("--format") ? { format: opt("--format")! } : {}), ...(flags.has("--dry-run") ? { dryRun: "1" } : {}) });
        const r = (await (await call(`/api/files/${file}/i18n/${encodeURIComponent(lang)}?${params}`, { method: "PUT", body }, xliff ? "application/x-xliff+xml" : "application/json")).json()) as { added: number; updated: number; unchanged: number; unknown: string[]; problems: { key: string; severity: string; message: string }[] };
        for (const p of r.problems) { console.log(`${p.severity === "error" ? "✗" : "⚠"} ${lang} ${p.key}: ${p.message}`); if (p.severity === "error") errors++; }
        if (r.unknown.length) console.log(`⚠ ${lang}: ${r.unknown.length} Schlüssel gibt es im Entwurf nicht (${r.unknown.slice(0, 5).join(", ")}${r.unknown.length > 5 ? ", …" : ""})`);
        console.log(`${lang}: ${r.added} neu, ${r.updated} geändert, ${r.unchanged} unverändert${flags.has("--dry-run") ? " (Probelauf)" : ""}`);
      }
      return errors ? 1 : 0;
    }
    const r = await q<{ problems: { key: string; lang: string; severity: string; message: string }[]; problemCount: number; frames?: { lang: string; issues: { kind: string; address: string; name: string; key?: string }[]; missing: unknown[] }[] }>(
      "check_translations", { ...(opt("--frame") ? { nodeId: opt("--frame") } : {}), ...(wanted ? { langs: wanted } : {}), limit: 2000 });
    let errors = 0, warnings = 0;
    for (const p of r.problems) { console.log(`${p.severity === "error" ? "✗" : "⚠"} ${p.lang} ${p.key}: ${p.message}`); if (p.severity === "error") errors++; else warnings++; }
    for (const f of r.frames ?? []) for (const i of f.issues) { console.log(`⚠ ${f.lang} ${i.key ?? i.name} (${i.address}): ${i.kind}`); warnings++; }
    console.log(`${errors} Fehler, ${warnings} Hinweise`);
    return errors || (flags.has("--strict") && warnings) ? 1 : 0;
  } catch (e) { console.error((e as Error).message); return 1; }
}

const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;


async function main(argv: string[]) {
  const [cmd, ...rest] = argv;
  const flags = new Set(rest.filter((a) => a.startsWith("--") && !a.includes("=")));
  const opt = (name: string) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
  const args = rest.filter((a, i) => !a.startsWith("--") && !(i > 0 && rest[i - 1] === "--project"));
  if (!cmd || cmd === "help" || flags.has("--help")) { console.log(HELP); return; }

  if (cmd === "lint") { process.exitCode = await lint(rest.find((a, i) => !a.startsWith("--") && !(i > 0 && ["--config", "--server", "--project", "--file"].includes(rest[i - 1]!))), opt, flags); return; }
  if (cmd === "feedback") { process.exitCode = await feedback(rest, opt, flags); return; }
  if (cmd === "tokens") { process.exitCode = await tokens(rest, opt, flags); return; }
  if (cmd === "i18n") { process.exitCode = await i18n(rest, opt, flags); return; }
  if (cmd === "katalog-export") { process.exitCode = await katalogExport(opt, flags); return; }
  if (cmd === "code-scan") { process.exitCode = await codeScan(rest.find((a, i) => !a.startsWith("--") && !(i > 0 && rest[i - 1]!.startsWith("--") && !flags.has(rest[i - 1]!))), opt, flags); return; }

  const config = loadConfig();
  if (cmd === "backups") {
    const list = await listBackups(config.backup.dir);
    if (!list.length) console.log(`Keine Sicherungen in ${config.backup.dir}`);
    for (const b of list) console.log(`${b.name}  ${mb(b.bytes).padStart(10)}`);
    return;
  }

  const db = await openDatabase(config.database);
  const blobs = await openBlobStore(config.s3, config.dataDir);
  const files = new FileStore(db, blobs);
  try {
    switch (cmd) {
      case "backup": {
        const out = args[0] ?? join(config.backup.dir, backupName());
        if (!args[0]) await mkdir(config.backup.dir, { recursive: true });
        const s = await createBackup(db, blobs, out);
        const rows = Object.values(s.tables).reduce((a, b) => a + b, 0);
        console.log(`Sicherung geschrieben: ${s.file}\n  ${mb(s.bytes)}, ${rows} Zeilen, ${s.blobs} Objekte (Datenbank: ${db.kind}, Ablage: ${blobs.kind})`);
        break;
      }
      case "restore": {
        const file = args[0];
        if (!file) throw new Error("Welche Sicherung? moqli restore <datei>");
        const r = await restoreBackup(db, blobs, file, { force: flags.has("--force"), log: (m) => console.log(`  ${m}`) });
        console.log(`Wiederhergestellt: ${Object.entries(r.tables).filter(([, n]) => n).map(([t, n]) => `${t} ${n}`).join(", ")}; ${r.blobs} Objekte.\nAlle Sitzungen sind beendet – bitte neu anmelden.`);
        break;
      }
      case "export": {
        const id = args[0];
        if (!id) throw new Error("Welche Datei? moqli export <datei-id>");
        const out = await exportMoqli(db, files, id);
        const target = args[1] ?? out.name;
        await writeFile(target, out.bytes);
        console.log(`Exportiert: ${target} (${mb(out.bytes.length)})`);
        break;
      }
      case "import": {
        const file = args[0], project = opt("--project");
        if (!file || !project) throw new Error("moqli import <datei> --project <projekt-id>");
        const bytes = new Uint8Array(await readFile(file));
        const meta = isMoqliFile(bytes)
          ? await importMoqli(db, files, project, null, bytes)
          : await new DocumentService(files).importFig(project, null, basename(file), bytes);
        console.log(`Importiert: „${meta.name}“ (${meta.id})`);
        break;
      }
      case "storage-v2": {
        process.exitCode = await storageV2(files, args, flags);
        break;
      }
      default:
        throw new Error(`Unbekannter Befehl „${cmd}“\n\n${HELP}`);
    }
  } finally {
    await db.close();
  }
}

main(process.argv.slice(2)).catch((e: Error) => { console.error(`Fehler: ${e.message}`); process.exit(1); });
