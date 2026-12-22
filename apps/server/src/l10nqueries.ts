/**
 * Lokalisierung über REST (/api/q/<name>) und MCP: Sprachen, Übersetzungsdateien lesen und schreiben (Repo, CI,
 * Übersetzungsplattformen), Schlüssel vergeben, Übersetzungen und Platz je Sprache prüfen.
 * Arbeitet auf dem Live-Stand (auch ungespeicherte Änderungen aus dem Editor).
 */
import { z } from "zod";
import { exportTranslations, extractStrings, I18N_FORMATS, isTranslatable, languageStats, mergeTranslations, parseTranslations } from "@moqli/io-code";
import {
  assignTextKey, canonicalLanguage, checkTranslations, documentLanguages, findByAddress, isRtlLanguage, languageDisplayName,
  languageDocument, resolveTree, setTableEntries, sourceLanguage, sourceTexts, updateNodes, type Language, type Node, type NodeId,
} from "@moqli/model";
import { loadLiveDocument } from "./livedocument.ts";
import { packageForNodes, wantsPackages } from "./scopedread.ts";
import type { Query, QueryContext, QueryResult } from "./queries.ts";

const define = <S extends z.ZodRawShape>(q: Query<S>): Query<S> => q;
const fileId = z.uuid().describe("Datei-ID");
const lang = z.string().trim().min(2).max(35).describe("Sprachcode (BCP 47), z. B. de, en-US, ar");
const notFound = (what: string) => Object.assign(new Error(`${what} nicht gefunden`), { statusCode: 404 });
const bad = (msg: string) => Object.assign(new Error(msg), { statusCode: 400 });

const live = (ctx: QueryContext, id: string) => loadLiveDocument(ctx.docs, ctx.live, id);

/**
 * Texte mit Schlüssel (an der Ebene oder als Override in einer Instanz) – mehr braucht `sourceTexts` nicht: Es rechnet
 * je Knoten nur mit dem Knoten selbst. Große Dateien lesen dafür nur diese Knoten (Filter, gemerkt je Seite und
 * Version; docs/19 Phase 4, Strang V) statt des ganzen Dokuments.
 */
const TEXT_KEY_KEEP = { key: "text-keys", test: (n: Node) => !!n.text?.key || !!n.component?.overrides.some((o) => o.props.text?.key) };
/** Kopf (Tabellen) plus alle Texte mit Schlüssel – für Abfragen, die nur `sourceTexts` und Tabellen brauchen */
const keyedTexts = (ctx: QueryContext, id: string) => ctx.live.filteredDocument(id, TEXT_KEY_KEEP.test, `keep:${TEXT_KEY_KEEP.key}`);
const canonical = (code: string) => { const c = canonicalLanguage(code); if (!c) throw bad(`Ungültiger Sprachcode „${code}“`); return c; };

/** Sprache anlegen, falls es sie noch nicht gibt (erste Sprache wird Quellsprache) */
function languageEntry(existing: Record<string, Language> | undefined, code: string, extra: Partial<Language> = {}): Language {
  const first = !existing || !Object.keys(existing).length;
  return { code, name: languageDisplayName(code), ...(first ? { source: true } : {}), ...existing?.[code], ...extra };
}

export const l10nQueries = [
  define({
    name: "list_languages",
    title: "Sprachen einer Datei",
    description: "Sprachen der Datei (Quellsprache zuerst) mit Stand: übersetzte und fehlende Schlüssel, Schreibrichtung. Dazu die Zahl der Texte mit Schlüssel. Ausgangspunkt für get_translations, set_translations und check_translations.",
    input: { fileId },
    async run(ctx, { fileId }) {
      const d = await keyedTexts(ctx, fileId);
      return { json: { languages: languageStats(d), keys: sourceTexts(d).size } };
    },
  }),

  define({
    name: "set_languages",
    title: "Sprachen festlegen",
    description: "Sprachen hinzufügen (add), entfernen (remove, samt Übersetzungen in dieser Sprache) oder die Quellsprache festlegen (source: Sprache der Texte im Entwurf). Braucht Scope write.",
    input: {
      fileId,
      add: z.array(z.object({ code: lang, name: z.string().max(100).optional(), dir: z.enum(["ltr", "rtl"]).optional() })).max(100).optional(),
      remove: z.array(lang).max(100).optional(),
      source: lang.optional(),
    },
    action: "write",
    async run(ctx, { fileId, add, remove, source }) {
      // nur Tabellen (Sprachen, Übersetzungen): seitenweise genügt der Kopf
      return { json: await ctx.live.changeScoped(ctx.principal, fileId, (d) => {
        const langs: Record<string, Language | undefined> = {};
        let current = { ...d.languages };
        for (const a of add ?? []) {
          const code = canonical(a.code);
          current[code] = languageEntry(current, code, { ...(a.name ? { name: a.name } : {}), ...(a.dir ? { dir: a.dir } : {}) });
          langs[code] = current[code];
        }
        const removed = (remove ?? []).map(canonical);
        for (const code of removed) { if (current[code]?.source) throw bad("Die Quellsprache lässt sich nicht entfernen – zuerst eine andere festlegen"); delete current[code]; langs[code] = undefined; }
        if (source) {
          const code = canonical(source);
          if (!current[code]) throw bad(`Sprache ${code} gibt es in der Datei nicht`);
          for (const l of Object.values(current)) if (!!l.source !== (l.code === code)) { const { source: _s, ...rest } = l; current = { ...current, [l.code]: l.code === code ? { ...rest, source: true } : rest }; langs[l.code] = current[l.code]; }
        }
        const entries: Record<string, Record<string, string> | undefined> = {};
        if (removed.length) {
          for (const [key, byLang] of Object.entries(d.translations ?? {})) {
            if (!removed.some((c) => byLang[c] !== undefined)) continue;
            const next = Object.fromEntries(Object.entries(byLang).filter(([c]) => !removed.includes(c)));
            entries[key] = Object.keys(next).length ? next : undefined;
          }
        }
        return { state: { langs, entries: removed.length ? entries : undefined, out: { languages: documentLanguages({ ...d, languages: current }) } }, nodes: [] };
      }, (ydoc, _d, { langs, entries, out }) => {
        ydoc.transact(() => {
          setTableEntries(ydoc, "languages", langs, "server");
          if (entries) setTableEntries(ydoc, "translations", entries, "server");
        }, "server");
        return out;
      }, { read: "head" }) };
    },
  }),

  define({
    name: "get_translations",
    title: "Übersetzungsdatei lesen",
    description: "Texte einer Sprache als Datei für Repo oder Übersetzungsplattform (Crowdin, Lokalise, Phrase, Weblate): json (flach, ICU), nested (verschachtelt nach Punkten) oder xliff (1.2, mit Quelltext). Für die Quellsprache die Texte aus dem Entwurf. Fehlende Übersetzungen fehlen in der Datei, außer fallbackToSource.",
    input: { fileId, lang, format: z.enum(I18N_FORMATS).default("json"), fallbackToSource: z.boolean().default(false) },
    async run(ctx, { fileId, lang, format, fallbackToSource }) {
      const d = await keyedTexts(ctx, fileId);
      return { text: exportTranslations(d, canonical(lang), format, { fallbackToSource }) };
    },
  }),

  define({
    name: "set_translations",
    title: "Übersetzungen übernehmen",
    description: "Übersetzungen einer Sprache übernehmen – als Objekt Schlüssel → ICU-Nachricht (messages) oder als Dateiinhalt (content, Format json/nested/xliff, sonst erkannt). Nachrichten mit ICU-Fehlern werden abgelehnt und gemeldet; unbekannte Schlüssel werden übernommen und genannt. Die Sprache wird bei Bedarf angelegt. dryRun prüft nur. Braucht Scope write.",
    input: {
      fileId, lang: lang.optional().describe("Sprache; bei XLIFF sonst aus target-language"),
      messages: z.record(z.string().max(500), z.string().max(20_000)).optional(),
      content: z.string().max(5_000_000).optional(),
      format: z.enum(I18N_FORMATS).optional(),
      dryRun: z.boolean().default(false),
    },
    action: "write",
    async run(ctx, { fileId, lang: given, messages, content, format, dryRun }) {
      if (!messages && content === undefined) throw bad("messages oder content angeben");
      const parsed = content !== undefined ? parseTranslations(content, format) : { messages: messages!, warnings: [] as string[] };
      const code = canonical(given ?? (parsed as { lang?: string }).lang ?? "");
      if (!given && !(parsed as { lang?: string }).lang) throw bad("Sprache angeben (lang)");
      // Quelltexte aller Texte mit Schlüssel (seitenweise: Kopf plus diese Knoten), geschrieben werden nur Tabellen
      return { json: await ctx.live.changeScoped(ctx.principal, fileId, (d) => {
        if (sourceLanguage(d)?.code === code) throw bad(`${code} ist die Quellsprache – ihre Texte kommen aus dem Entwurf`);
        const r = mergeTranslations(d, code, { ...messages, ...parsed.messages });
        const created = !d.languages?.[code];
        // ohne Sprachen: Quellsprache unbekannt – als „und“ nicht raten, nur die Zielsprache anlegen
        const language = created ? languageEntry(d.languages ?? { [code]: { code, name: code } }, code) : undefined;
        return { state: { r, created, language }, nodes: [] };
      }, (ydoc, _d, { r, created, language }) => {
        if (!dryRun) ydoc.transact(() => {
          if (language) setTableEntries(ydoc, "languages", { [code]: language }, "server");
          setTableEntries(ydoc, "translations", r.entries, "server");
        }, "server");
        return { lang: code, created: created && !dryRun, added: r.added, updated: r.updated, unchanged: r.unchanged, unknown: r.unknown.slice(0, 200), problems: r.problems.slice(0, 200), warnings: parsed.warnings, dryRun };
      }, { read: { keep: TEXT_KEY_KEEP } }) };
    },
  }),

  define({
    name: "assign_text_keys",
    title: "Übersetzungsschlüssel vergeben",
    description: "Schlägt für Texte ohne Schlüssel in einem Frame Schlüssel vor (ohne Zahlen, Datumsangaben, Tastenkürzel, Dateinamen) (frame.bereich.ebene) und setzt sie mit apply: true (in Instanzen an der Komponente, solange der Text unverändert ist, sonst als Override). Vorhandene Schlüssel bleiben. Mit apply braucht es Scope write.",
    input: { fileId, nodeId: z.string().describe("Frame (oder Adresse in einer Instanz)"), apply: z.boolean().default(false) },
    async run(ctx, { fileId, nodeId, apply }) {
      if (apply) await ctx.access.requireFile(ctx.principal, fileId, "write");
      // große Dateien: nur die Seite des Frames samt Hülle (docs/19 Phase 4, Strang S)
      const d = await ctx.loadDocFor(fileId, [nodeId]);
      const sub = nodeId.includes(";") ? findByAddress(d.document, nodeId, d.children) : resolveTree(d.document, nodeId, { children: d.children });
      if (!sub) throw notFound(`Knoten ${nodeId}`);
      const proposals = extractStrings(d.document, sub).filter((e) => !e.explicit && isTranslatable(e.text)).map((e) => ({ address: e.address, key: e.key, text: e.text.slice(0, 120) }));
      if (!apply || !proposals.length) return { json: { applied: false, proposals } };
      // seitenweise: planen gegen das ganze Dokument, schreiben nur in die Seiten der geänderten Knoten
      const n = await ctx.live.changeScoped(ctx.principal, fileId, (base) => {
        // eigene Kopie der Knotentabelle (das Dokument teilen sich lesende Anfragen) und direkt fortschreiben statt je
        // Vorschlag neu zu kopieren; je Schritt ein neues Dokumentobjekt, damit Merkspeicher je Dokument nicht veralten
        const nodes = { ...base.nodes };
        let doc = { ...base, nodes };
        const changes: Record<NodeId, Record<string, unknown>> = {};
        for (const p of proposals) {
          const c = assignTextKey(doc, p.address, p.key, d.children);
          for (const [id, patch] of Object.entries(c)) { changes[id] = { ...changes[id], ...patch }; nodes[id] = { ...nodes[id]!, ...patch }; }
          doc = { ...doc };
        }
        return { state: changes, nodes: Object.keys(changes) };
      }, (ydoc, _doc, changes) => {
        updateNodes(ydoc, changes, "server");
        return Object.keys(changes).length;
      }, { read: { pagesOf: [nodeId] } });
      return { json: { applied: true, nodes: n, proposals } };
    },
  }),

  define({
    name: "check_translations",
    title: "Übersetzungen prüfen",
    description: "Prüft Übersetzungen: fehlende Einträge, ICU-Syntax, Pluralformen der Zielsprache, Platzhalter gegenüber der Quelle. Mit nodeId zusätzlich der Platz je Sprache: Frame wird in jeder Sprache neu gesetzt (Auto Layout, RTL gespiegelt) – gemeldet werden Überläufe, abgeschnittene Texte und Zeichen, die die Schrift nicht hat. Werte für Platzhalter über values (z. B. { count: 3 }).",
    input: {
      fileId, nodeId: z.string().optional().describe("Frame für den Platz-Check"),
      langs: z.array(lang).max(30).optional(),
      values: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
      sampleNumber: z.number().optional().describe("Zahl für Plural-Platzhalter ohne eigenen Wert (Standard 2)"),
      limit: z.number().int().min(1).max(2000).default(300),
    },
    async run(ctx, { fileId, nodeId, langs, values, sampleNumber, limit }) {
      // vor dem Laden prüfen (sonst lüde eine Adresse erst das ganze Dokument, nur um dann abzulehnen)
      if (nodeId?.includes(";")) throw bad("Platz-Check nur für Frames außerhalb von Instanzen");
      // große Dateien (Strang X): Prüfung über Texte mit Schlüssel (Filter wie list_languages), Platz-Check über das
      // Seitenpaket des Frames (Seite ganz, Master in der Hülle); kleine Dateien bzw. ohne Paket wie bisher ganz
      const meta = await ctx.files.get(fileId);
      const scoped = !!meta && wantsPackages(ctx, fileId, meta) && !ctx.live.viaFull?.has(fileId);
      const keyed = scoped ? await keyedTexts(ctx, fileId) : undefined;
      let d = scoped && nodeId && !nodeId.includes(";") ? await packageForNodes(ctx, fileId, [nodeId]) : undefined;
      if (d && !d.document.nodes[nodeId!]) d = undefined;
      if (!keyed || (nodeId && !d)) d = await live(ctx, fileId);
      const doc = d?.document ?? keyed!;
      const codes = (langs ?? documentLanguages(keyed ?? doc).map((l) => l.code)).map(canonical);
      const problems = checkTranslations(keyed ?? doc, codes);
      const out: Record<string, unknown> = { problems: problems.slice(0, limit), problemCount: problems.length };
      if (nodeId && d) {
        if (!doc.nodes[nodeId]) throw notFound(`Knoten ${nodeId}`);
        const { orgId } = await ctx.access.requireFile(ctx.principal, fileId, "read");
        const layouter = await ctx.fonts.checkLayouter(orgId, doc);
        const ld = languageDocument(doc, nodeId, codes, layouter, { children: d.children, ...(values ? { values } : {}), ...(sampleNumber !== undefined ? { sampleNumber } : {}) });
        out["frames"] = ld?.frames.map((f) => ({
          lang: f.lang, rtl: f.rtl || isRtlLanguage(f.lang), translated: f.translated, missing: f.missing.slice(0, limit), unkeyed: f.unkeyed,
          issues: f.issues.slice(0, limit).map((i) => ({ kind: i.kind, address: i.address, name: i.name, key: i.key, box: i.box })),
        }));
      }
      return { json: out } satisfies QueryResult;
    },
  }),
];
