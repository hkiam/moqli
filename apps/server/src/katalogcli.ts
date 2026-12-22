/**
 * `moqli katalog-export`: Eingabedateien des Patternkatalog-Generators (figma-achsen.json, figma-seiten.json,
 * beschreibungen/*) in ein Verzeichnis schreiben – über den Server (export_catalog_structure) oder lokal aus einer
 * .fig/.moqli-Datei. Schreibt nur Geändertes.
 *
 *   moqli katalog-export --file <id> --out <dir> [--vorlage <dir>] [--server <url>] [--datei <schlüssel>]
 *                        [--version <n>] [--seiten a,b] [--links] [--ohne-md] [--aufraeumen]
 *   moqli katalog-export --fig <datei.fig|.moqli> --out <dir> [--vorlage <dir>] …
 *
 * Verwaiste beschreibungen/*.json|md im Zielordner (keiner Seite mit Doku-Rahmen mehr zugeordnet) werden gemeldet,
 * mit --aufraeumen gelöscht. Hat die Vorlage eine figma-achsen.md, wird sie aus den Daten neu erzeugt.
 */
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { gunzipSync } from "node:zlib";
import { unzipSync } from "fflate";
import { importFig } from "@moqli/io-figma";
import { buildChildIndex, migrateDocument, type MoqliDocument } from "@moqli/model";
import { catalogFiles, exportCatalog, listDescriptionFiles, readCatalogTemplate, removeCatalogFiles, seitenSchluessel, verwaistBefund, verwaisteBeschreibungen, writeCatalogFiles, type CatalogTemplate } from "./katalog.ts";
import { isMoqliFile } from "./moqli-file.ts";

export const KATALOG_USAGE = "moqli katalog-export --file <datei-id> --out <ordner> [--vorlage <ordner>] [--server <url>] [--datei <schlüssel>] [--version <n>] [--seiten a,b] [--links] [--ohne-md] [--aufraeumen]\n       moqli katalog-export --fig <datei.fig|.moqli> --out <ordner> [--vorlage <ordner>] …";

interface Io { log(s: string): void; error(s: string): void; fetch?: typeof fetch; env?: Record<string, string | undefined> }

export async function katalogExport(opt: (n: string) => string | undefined, flags: Set<string>, io: Io = console): Promise<number> {
  const out = opt("--out"), file = opt("--file"), fig = opt("--fig");
  if (!out || (!file && !fig)) { io.error(KATALOG_USAGE); return 2; }
  const env = io.env ?? process.env;
  let vorlage: CatalogTemplate | undefined;
  const vdir = opt("--vorlage");
  try { if (vdir) vorlage = await readCatalogTemplate(vdir); } catch (e) { io.error((e as Error).message); return 2; }
  const pages = opt("--seiten")?.split(",").map((s) => s.trim()).filter(Boolean);
  const datum = new Date().toISOString().slice(0, 10);
  let files: Record<string, string>, befunde: string[];
  const aufraeumen = flags.has("--aufraeumen");
  const vorhanden = await listDescriptionFiles(out);
  let verwaist: { pfad: string; grund: string }[] = [];
  try {
    if (fig) {
      const bytes = new Uint8Array(await readFile(fig));
      let doc: MoqliDocument;
      if (isMoqliFile(bytes)) {
        const z = unzipSync(bytes);
        const gz = z["document.json.gz"] ?? z["document.client.json.gz"];
        if (!gz) { io.error(`${fig}: Dokument fehlt`); return 2; }
        doc = migrateDocument(JSON.parse(gunzipSync(gz).toString("utf8")) as MoqliDocument);
      } else doc = importFig(bytes).document;
      const name = basename(fig).replace(/\.(fig|moqli)$/i, "");
      const datei = opt("--datei") ?? (typeof vorlage?.achsen?.datei === "string" ? vorlage.achsen.datei : seitenSchluessel(name));
      const r = exportCatalog(doc, buildChildIndex(doc), { datei, quelle: `${basename(fig)}`, datum, ...(vorlage ? { vorlage } : {}), ...(pages?.length ? { pages } : {}) });
      files = catalogFiles(r, { markdown: !flags.has("--ohne-md"), links: flags.has("--links") });
      befunde = r.befunde;
      verwaist = verwaisteBeschreibungen(r, vorhanden);
    } else {
      const server = (opt("--server") ?? env["MOQLI_SERVER"] ?? "http://127.0.0.1:4800").replace(/\/$/, "");
      const token = env["MOQLI_TOKEN"];
      if (!token) { io.error("MOQLI_TOKEN (Zugriffstoken) fehlt"); return 2; }
      const version = opt("--version");
      const body = {
        fileId: file, markdown: !flags.has("--ohne-md"), links: flags.has("--links"),
        ...(opt("--datei") ? { datei: opt("--datei") } : {}), ...(version ? { version: Number(version) } : {}), ...(pages?.length ? { pages } : {}),
        ...(vorlage ? { vorlage } : {}),
        vorhandeneBeschreibungen: vorhanden,
      };
      const res = await (io.fetch ?? fetch)(`${server}/api/q/export_catalog_structure`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) { io.error(`Server: ${res.status} ${await res.text()}`); return 1; }
      const j = (await res.json()) as { files: Record<string, string>; befunde: string[]; quelle: string; verwaist?: { pfad: string; grund: string }[] };
      files = j.files; verwaist = j.verwaist ?? [];
      // Befund zu verwaisten Dateien formuliert die CLI selbst (mit oder ohne --aufraeumen)
      befunde = j.befunde.filter((b) => !/verwaiste Beschreibungsdateien/.test(b));
      io.log(`Quelle: ${j.quelle}`);
    }
  } catch (e) { io.error((e as Error).message); return 1; }
  const written = await writeCatalogFiles(out, files);
  // nie eine Datei löschen, die dieser Lauf selbst schreibt
  const weg = verwaist.filter((v) => files[v.pfad] === undefined);
  const removed = aufraeumen ? await removeCatalogFiles(out, weg.map((v) => v.pfad)) : [];
  const vb = verwaistBefund(aufraeumen ? weg.filter((v) => removed.includes(v.pfad)) : weg, aufraeumen);
  if (vb) befunde = [...befunde, vb];
  for (const b of befunde) io.log(`Hinweis: ${b}`);
  for (const w of written) io.log(`geändert: ${w}`);
  for (const r of removed) io.log(`entfernt: ${r}`);
  io.log(`${Object.keys(files).length} Dateien, ${written.length} geändert${removed.length ? `, ${removed.length} entfernt` : ""} (${out})`);
  return 0;
}
