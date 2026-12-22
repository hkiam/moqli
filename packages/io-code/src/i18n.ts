/**
 * Übersetzungsdateien für Repo und Übersetzungsplattformen. Crowdin, Lokalise, Phrase und Weblate lesen und
 * schreiben alle drei Formate (mit ICU-Nachrichten); üblich ist eine Datei je Sprache, z. B. `locales/de.json`.
 *
 * - `json`   flach: `{ "login.title": "Anmelden" }` (i18next mit ICU, FormatJS, „Generic JSON“)
 * - `nested` verschachtelt nach Punkten: `{ "login": { "title": "Anmelden" } }` (i18next, vue-i18n)
 * - `xliff`  XLIFF 1.2 mit Quelltext, Übersetzung und Hinweis zur verfügbaren Breite
 *
 * Die Quellsprache kommt aus dem Entwurf (Texte mit Schlüssel); Übersetzungen aus `doc.translations`.
 */
import { checkMessage, documentLanguages, isRtlLanguage, messageFor, sourceLanguage, sourceTexts, type MoqliDocument } from "@moqli/model";

export const I18N_FORMATS = ["json", "nested", "xliff"] as const;
export type I18nFormat = (typeof I18N_FORMATS)[number];

export const I18N_EXT: Record<I18nFormat, string> = { json: "json", nested: "json", xliff: "xlf" };

export interface ExportOptions {
  /** fehlende Übersetzungen mit dem Quelltext füllen (sonst weglassen) */
  fallbackToSource?: boolean;
}

/** Nachrichten einer Sprache nach Schlüssel (sortiert) */
export function languageMessages(doc: MoqliDocument, lang: string, opts: ExportOptions = {}): Record<string, string> {
  const src = sourceLanguage(doc)?.code;
  const out: Record<string, string> = {};
  const texts = sourceTexts(doc);
  for (const key of [...texts.keys()].sort()) {
    const fallback = texts.get(key)!.text;
    const m = messageFor(doc, key, lang, fallback) ?? (opts.fallbackToSource || lang === src ? fallback : undefined);
    if (m !== undefined) out[key] = m;
  }
  return out;
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const unxml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, "&");

/** Datei einer Sprache im gewünschten Format */
export function exportTranslations(doc: MoqliDocument, lang: string, format: I18nFormat, opts: ExportOptions = {}): string {
  const msgs = languageMessages(doc, lang, opts);
  if (format === "json") return JSON.stringify(msgs, null, 2) + "\n";
  if (format === "nested") {
    const root: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(msgs)) {
      const parts = key.split(".");
      let cur = root;
      parts.forEach((p, i) => {
        if (i === parts.length - 1) {
          // Konflikt „a“ und „a.b“: Blattwert unter „_“ ablegen
          if (cur[p] && typeof cur[p] === "object") (cur[p] as Record<string, unknown>)["_"] = v; else cur[p] = v;
          return;
        }
        if (typeof cur[p] === "string") cur[p] = { _: cur[p] };
        cur = (cur[p] ??= {}) as Record<string, unknown>;
      });
    }
    return JSON.stringify(root, null, 2) + "\n";
  }
  const src = sourceLanguage(doc)?.code ?? "und";
  const texts = sourceTexts(doc);
  const units = Object.keys(lang === src ? msgs : languageMessages(doc, src)).map((key) => {
    const source = messageFor(doc, key, src, texts.get(key)?.text) ?? "";
    const target = msgs[key];
    return `      <trans-unit id="${xml(key)}" resname="${xml(key)}">\n        <source>${xml(source)}</source>\n${target !== undefined && lang !== src ? `        <target state="translated">${xml(target)}</target>\n` : ""}      </trans-unit>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">\n  <file original="${xml(doc.name || "moqli")}" source-language="${xml(src)}"${lang !== src ? ` target-language="${xml(lang)}"` : ""} datatype="plaintext">\n    <body>\n${units.join("\n")}\n    </body>\n  </file>\n</xliff>\n`;
}

export interface ImportResult {
  /** Sprache aus der Datei (XLIFF target-language) oder wie angegeben */
  lang?: string;
  messages: Record<string, string>;
  warnings: string[];
}

/** Format aus Dateiname oder Inhalt erraten */
export function detectFormat(text: string, name?: string): I18nFormat {
  if (/\.xlf{1,2}$|\.xliff$/i.test(name ?? "") || /^\s*<\?xml|<xliff/i.test(text)) return "xliff";
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    return Object.values(j).some((v) => v && typeof v === "object") ? "nested" : "json";
  } catch { return "json"; }
}

/** Übersetzungsdatei lesen (Schlüssel → Nachricht) */
export function parseTranslations(text: string, format: I18nFormat = detectFormat(text)): ImportResult {
  const warnings: string[] = [];
  const messages: Record<string, string> = {};
  if (format === "xliff") {
    const lang = /target-language="([^"]+)"/.exec(text)?.[1];
    for (const m of text.matchAll(/<trans-unit\b([^>]*)>([\s\S]*?)<\/trans-unit>/g)) {
      const attrs = m[1]!, body = m[2]!;
      const key = /\bresname="([^"]*)"/.exec(attrs)?.[1] ?? /\bid="([^"]*)"/.exec(attrs)?.[1];
      const target = /<target\b[^>]*>([\s\S]*?)<\/target>/.exec(body)?.[1];
      if (!key) { warnings.push("trans-unit ohne id übersprungen"); continue; }
      if (target === undefined) continue;
      if (/<(g|x|ph|bpt|ept)\b/.test(target)) warnings.push(`${unxml(key)}: Inline-Elemente werden als Text übernommen`);
      messages[unxml(key)] = unxml(target.replace(/<[^>]+>/g, ""));
    }
    return { ...(lang ? { lang } : {}), messages, warnings };
  }
  let data: unknown;
  try { data = JSON.parse(text); } catch (e) { throw Object.assign(new Error(`Kein gültiges JSON: ${(e as Error).message}`), { statusCode: 400 }); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Object.assign(new Error("Erwartet: JSON-Objekt Schlüssel → Text"), { statusCode: 400 });
  const walk = (o: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(o)) {
      if (k.startsWith("@")) continue; // Metadaten (ARB-Stil)
      const key = k === "_" && prefix ? prefix : prefix ? `${prefix}.${k}` : k;
      if (typeof v === "string") messages[key] = v;
      else if (v && typeof v === "object" && !Array.isArray(v)) walk(v as Record<string, unknown>, key);
      else if (v !== null) warnings.push(`${key}: kein Text (${Array.isArray(v) ? "Liste" : typeof v}) – übersprungen`);
    }
  };
  walk(data as Record<string, unknown>, "");
  return { messages, warnings };
}

export interface MergeResult {
  /** Einträge für `translations` (setTableEntries) */
  entries: Record<string, Record<string, string> | undefined>;
  added: number;
  updated: number;
  unchanged: number;
  /** Schlüssel, die es im Entwurf nicht gibt (werden trotzdem übernommen) */
  unknown: string[];
  problems: { key: string; severity: "error" | "warning"; message: string }[];
}

/** Nachrichten einer Sprache in die Übersetzungen übernehmen; Nachrichten mit Syntaxfehlern werden abgelehnt. */
export function mergeTranslations(doc: MoqliDocument, lang: string, messages: Record<string, string>): MergeResult {
  const texts = sourceTexts(doc);
  const src = sourceLanguage(doc)?.code;
  const r: MergeResult = { entries: {}, added: 0, updated: 0, unchanged: 0, unknown: [], problems: [] };
  for (const [key, msg] of Object.entries(messages)) {
    const source = texts.get(key);
    if (!source) r.unknown.push(key);
    const issues = checkMessage(msg, lang, source ? messageFor(doc, key, src ?? lang, source.text) : undefined);
    for (const i of issues) r.problems.push({ key, ...i });
    if (issues.some((i) => i.severity === "error")) continue;
    const before = doc.translations?.[key]?.[lang];
    if (before === msg) { r.unchanged++; continue; }
    if (before === undefined) r.added++; else r.updated++;
    r.entries[key] = { ...(r.entries[key] ?? doc.translations?.[key] ?? {}), [lang]: msg };
  }
  return r;
}

/** Stand je Sprache: übersetzte und fehlende Schlüssel */
export function languageStats(doc: MoqliDocument, texts: ReadonlyMap<string, unknown> = sourceTexts(doc)): { code: string; name: string; source: boolean; rtl: boolean; translated: number; missing: number }[] {
  const keys = [...texts.keys()];
  const src = sourceLanguage(doc)?.code;
  return documentLanguages(doc).map((l) => {
    const translated = l.code === src ? keys.length : keys.filter((k) => doc.translations?.[k]?.[l.code] !== undefined).length;
    return { code: l.code, name: l.name, source: l.code === src, rtl: isRtlLanguage(l), translated, missing: keys.length - translated };
  });
}
