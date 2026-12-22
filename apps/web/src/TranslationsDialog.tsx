/**
 * Übersetzungen: Sprachen der Datei (Quellsprache, RTL), Texte je Sprache als ICU-Nachrichten mit sofortiger
 * Prüfung (Syntax, Pluralformen der Sprache, Platzhalter), Import/Export für Repo und Übersetzungsplattformen
 * (JSON, verschachteltes JSON, XLIFF) und eine Pseudo-Sprache zum Testen von Platz und fehlenden Schlüsseln.
 */
import { useMemo, useRef, useState } from "react";
import { Badge, Button, Checkbox, Input, Select, Textarea } from "@fluentui/react-components";
import { AddRegular, ArrowDownloadRegular, ArrowUploadRegular, DeleteRegular } from "@fluentui/react-icons";
import { detectFormat, exportTranslations, I18N_EXT, I18N_FORMATS, languageStats, mergeTranslations, parseTranslations, pseudoLocalize, type I18nFormat } from "@moqli/io-code";
import {
  canonicalLanguage, checkMessage, documentLanguages, isRtlLanguage, languageDisplayName, messageFor, pluralCategories,
  isPartial, sourceLanguage, sourceTexts, translationEntries, type Language, type MoqliDocument, type SourceText,
} from "@moqli/model";
import { confirmAction, Modal, notify } from "./ui.tsx";

export interface L10nWrite {
  languages?: Record<string, Language | undefined>;
  translations?: Record<string, Record<string, string> | undefined>;
}

const PSEUDO = "en-XA";
const COMMON = ["de", "en", "fr", "es", "it", "nl", "pl", "pt-BR", "cs", "sv", "da", "fi", "tr", "ru", "uk", "ar", "he", "fa", "ja", "zh-Hans", "ko"];
const MAX_ROWS = 300;

function download(name: string, data: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TranslationsDialog({ doc, editable, initial, onClose, onWrite, allTexts }: {
  doc: MoqliDocument; editable: boolean; initial?: { key?: string; lang?: string }; onClose(): void; onWrite(w: L10nWrite): void;
  /**
   * Große Datei seitenweise (docs/19, 2.5): Texte mit Schlüssel aller Seiten vom Server; `undefined` = lädt,
   * `null` = nicht verfügbar (nur geladene Seiten). Fehlt die Angabe, gilt das Dokument.
   */
  allTexts?: SourceText[] | null | undefined;
}) {
  const langs = documentLanguages(doc);
  const src = sourceLanguage(doc);
  const partial = isPartial(doc);
  const texts = useMemo(() => (partial && allTexts ? new Map(allTexts.map((t) => [t.key, t])) : sourceTexts(doc)), [doc, partial, allTexts]);
  const stats = useMemo(() => new Map(languageStats(doc, texts).map((s) => [s.code, s])), [doc, texts]);
  const targets = langs.filter((l) => l.code !== src?.code);
  const [target, setTarget] = useState(initial?.lang && initial.lang !== src?.code ? initial.lang : targets[0]?.code ?? "");
  const [query, setQuery] = useState(initial?.key ?? "");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [newCode, setNewCode] = useState("");
  const [format, setFormat] = useState<I18nFormat>("json");
  const fileInput = useRef<HTMLInputElement>(null);

  const addLanguage = (raw: string, extra: Partial<Language> = {}) => {
    const code = canonicalLanguage(raw);
    if (!code) { notify(`„${raw}“ ist kein gültiger Sprachcode (z. B. de, en-US, ar)`, "error"); return undefined; }
    if (doc.languages?.[code]) { setTarget(code); return code; }
    const first = !langs.length;
    onWrite({ languages: { [code]: { code, name: languageDisplayName(code), ...(first ? { source: true } : {}), ...extra } } });
    if (!first) setTarget(code);
    setNewCode("");
    return code;
  };
  const removeLanguage = async (l: Language) => {
    const n = stats.get(l.code)?.translated ?? 0;
    if (!(await confirmAction({ title: `${l.name} entfernen?`, body: n ? `${n} Übersetzungen in dieser Sprache werden gelöscht.` : undefined, confirm: "Entfernen", danger: true }))) return;
    const entries: L10nWrite["translations"] = {};
    for (const [key, byLang] of Object.entries(doc.translations ?? {})) if (byLang[l.code] !== undefined) Object.assign(entries, translationEntries(doc, { [key]: { [l.code]: undefined } }));
    onWrite({ languages: { [l.code]: undefined }, translations: entries });
    if (target === l.code) setTarget(targets.find((t) => t.code !== l.code)?.code ?? "");
  };
  const makeSource = (l: Language) => {
    const out: Record<string, Language> = {};
    for (const x of langs) { const { source: _s, ...rest } = x; out[x.code] = x.code === l.code ? { ...rest, source: true } : rest; }
    onWrite({ languages: out });
  };
  const setMessage = (key: string, value: string) => {
    if (!target) return;
    const before = doc.translations?.[key]?.[target] ?? "";
    if (value === before) return;
    onWrite({ translations: translationEntries(doc, { [key]: { [target]: value } }) });
  };
  const pseudo = () => {
    const code = doc.languages?.[PSEUDO] ? PSEUDO : addLanguage(PSEUDO, { name: "Pseudo (Platztest)" });
    if (!code) return;
    const values: Record<string, Record<string, string>> = {};
    for (const [key, s] of texts) values[key] = { [code]: pseudoLocalize(s.text) };
    onWrite({ translations: translationEntries(doc, values) });
    setTarget(code);
    notify(`${texts.size} Texte pseudo-übersetzt – prüfe den Platz in der Sprachvorschau`, "success");
  };
  const exportFile = () => {
    if (!target) return;
    download(`${target}.${I18N_EXT[format]}`, exportTranslations(doc, target, format), format === "xliff" ? "application/x-xliff+xml" : "application/json");
  };
  const exportSource = () => { if (src) download(`${src.code}.${I18N_EXT[format]}`, exportTranslations(doc, src.code, format), format === "xliff" ? "application/x-xliff+xml" : "application/json"); };
  const importFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseTranslations(text, detectFormat(text, file.name));
      const code = canonicalLanguage(parsed.lang ?? file.name.replace(/\.[^.]+$/, "")) ?? target;
      if (!code) { notify("Sprache unbekannt – Dateiname wie „fr.json“ oder XLIFF mit target-language", "error"); return; }
      if (code === src?.code) { notify(`${code} ist die Quellsprache – ihre Texte kommen aus dem Entwurf`, "error"); return; }
      const r = mergeTranslations(doc, code, parsed.messages);
      const errors = r.problems.filter((p) => p.severity === "error");
      if (!doc.languages?.[code]) addLanguage(code);
      onWrite({ translations: r.entries });
      setTarget(code);
      notify(`${code}: ${r.added} neu, ${r.updated} geändert${errors.length ? `, ${errors.length} abgelehnt (ICU-Fehler)` : ""}${r.unknown.length ? `, ${r.unknown.length} unbekannte Schlüssel` : ""}`, errors.length ? "error" : "success");
    } catch (e) { notify((e as Error).message, "error"); }
  };

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...texts.values()]
      .filter((s) => !q || s.key.toLowerCase().includes(q) || s.text.toLowerCase().includes(q) || (doc.translations?.[s.key]?.[target] ?? "").toLowerCase().includes(q))
      .filter((s) => !onlyOpen || doc.translations?.[s.key]?.[target] === undefined)
      .sort((a, b) => a.key.localeCompare(b.key));
  }, [texts, query, onlyOpen, doc.translations, target]);
  const plural = target ? pluralCategories(target) : [];

  return (
    <Modal title="Übersetzungen" onClose={onClose} wide>
      {partial && allTexts === null && <p className="hint" data-testid="tr-partial">Große Datei: Es erscheinen nur Texte der geladenen Seiten. Für alle Texte „Bearbeiten“ einschalten.</p>}
      <div className="tr-dialog">
        <section className="tr-langs" aria-label="Sprachen">
          <h4>Sprachen</h4>
          {!langs.length && <p className="hint">Noch keine Sprachen. Die erste wird Quellsprache – die Sprache der Texte im Entwurf.</p>}
          <ul>
            {langs.map((l) => {
              const st = stats.get(l.code);
              return (
                <li key={l.code} className={l.code === target ? "on" : ""}>
                  <button type="button" className="tr-lang" onClick={() => l.code !== src?.code && setTarget(l.code)} disabled={l.code === src?.code} title={l.code === src?.code ? "Quellsprache: Texte aus dem Entwurf" : `${l.name} bearbeiten`}>
                    <code>{l.code}</code> <span>{l.name}</span>
                    {isRtlLanguage(l) && <Badge size="small" appearance="outline">RTL</Badge>}
                    {l.code === src?.code ? <Badge size="small" appearance="tint" color="brand">Quelle</Badge>
                      : st && <Badge size="small" appearance="tint" color={st.missing ? "warning" : "success"}>{st.translated}/{st.translated + st.missing}</Badge>}
                  </button>
                  {editable && l.code !== src?.code && (
                    <span className="tr-lang-actions">
                      <Button size="small" appearance="transparent" onClick={() => makeSource(l)} title="Als Quellsprache festlegen">Quelle</Button>
                      <Button size="small" appearance="transparent" icon={<DeleteRegular />} aria-label={`${l.name} entfernen`} onClick={() => void removeLanguage(l)} />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {editable && (
            <form className="tr-add" onSubmit={(e) => { e.preventDefault(); if (newCode.trim()) addLanguage(newCode); }}>
              <Input size="small" list="tr-common" value={newCode} onChange={(_, d) => setNewCode(d.value)} placeholder="Sprachcode, z. B. fr" aria-label="Sprachcode" />
              <datalist id="tr-common">{COMMON.filter((c) => !doc.languages?.[c]).map((c) => <option key={c} value={c}>{languageDisplayName(c)}</option>)}</datalist>
              <Button size="small" type="submit" icon={<AddRegular />} disabled={!newCode.trim()}>Sprache</Button>
            </form>
          )}
          {editable && texts.size > 0 && langs.length > 0 && <Button size="small" appearance="subtle" onClick={pseudo} title="Pseudo-Sprache (Akzente, +30–100 % Länge) zum Testen von Platz und fehlenden Schlüsseln">Pseudo-Übersetzung</Button>}
          <h4>Dateien</h4>
          <div className="tr-files">
            <Select size="small" value={format} onChange={(_, d) => setFormat(d.value as I18nFormat)} aria-label="Format">
              {I18N_FORMATS.map((f) => <option key={f} value={f}>{f === "json" ? "JSON (flach)" : f === "nested" ? "JSON (verschachtelt)" : "XLIFF 1.2"}</option>)}
            </Select>
            <Button size="small" icon={<ArrowDownloadRegular />} disabled={!src} onClick={exportSource}>Quelltexte</Button>
            <Button size="small" icon={<ArrowDownloadRegular />} disabled={!target} onClick={exportFile}>{target || "Sprache"}</Button>
            {editable && <Button size="small" icon={<ArrowUploadRegular />} onClick={() => fileInput.current?.click()}>Importieren</Button>}
            <input ref={fileInput} type="file" hidden accept=".json,.xlf,.xliff,application/json,application/xml" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ""; }} />
          </div>
          <p className="hint">Für Crowdin, Lokalise, Phrase und Weblate: eine Datei je Sprache (z. B. <code>locales/fr.json</code>). Im Repo per <code>moqli i18n pull/push</code>.</p>
        </section>

        <section className="tr-main" aria-label="Texte">
          <div className="tr-filter">
            <Input size="small" value={query} onChange={(_, d) => setQuery(d.value)} placeholder="Schlüssel oder Text suchen" aria-label="Suchen" />
            <Checkbox label="nur fehlende" checked={onlyOpen} onChange={(_, d) => setOnlyOpen(!!d.checked)} />
            {plural.length > 0 && <span className="hint" title="Pluralformen dieser Sprache (ICU)">Plural {target}: {plural.join(", ")}</span>}
          </div>
          {!texts.size && <p className="hint">Noch keine Texte mit Schlüssel. Wähle einen Frame und lege im Prüfbereich unter „Übersetzung“ Schlüssel fest.</p>}
          {texts.size > 0 && !target && <p className="hint">Lege eine Zielsprache an, um zu übersetzen.</p>}
          {texts.size > 0 && target && (
            <table className="tr-table">
              <thead><tr><th>Schlüssel</th><th>{src?.name ?? "Quelle"}</th><th>{doc.languages?.[target]?.name ?? target}</th></tr></thead>
              <tbody>
                {rows.slice(0, MAX_ROWS).map((s) => (
                  <Row key={`${target}|${s.key}|${doc.translations?.[s.key]?.[target] ?? ""}`} k={s.key} source={messageFor(doc, s.key, src?.code ?? "", s.text) ?? s.text} variants={s.variants} uses={s.nodes.length}
                    value={doc.translations?.[s.key]?.[target]} lang={target} rtl={isRtlLanguage(doc.languages?.[target] ?? target)} editable={editable} onChange={(v) => setMessage(s.key, v)} />
                ))}
              </tbody>
            </table>
          )}
          {rows.length > MAX_ROWS && <p className="hint">{rows.length - MAX_ROWS} weitere – Suche eingrenzen.</p>}
        </section>
      </div>
    </Modal>
  );
}

function Row({ k, source, variants, uses, value, lang, rtl, editable, onChange }: {
  k: string; source: string; variants?: string[]; uses: number; value: string | undefined; lang: string; rtl: boolean; editable: boolean; onChange(v: string): void;
}) {
  const [text, setText] = useState(value ?? "");
  const issues = text ? checkMessage(text, lang, source) : [];
  const insertPlural = () => {
    const arg = /\{\s*([\p{L}\p{N}_.-]+)\s*,\s*plural/u.exec(source)?.[1] ?? "count";
    setText(`{${arg}, plural, ${pluralCategories(lang).map((c) => `${c} {# …}`).join(" ")}}`);
  };
  return (
    <tr className={value === undefined ? "missing" : ""}>
      <td><code title={`${uses} ${uses === 1 ? "Text" : "Texte"}`}>{k}</code>{variants?.length ? <Badge size="small" appearance="tint" color="warning" title={`Gleicher Schlüssel, andere Texte: ${variants.join(" | ")}`}>uneinheitlich</Badge> : null}</td>
      <td className="tr-source">{source}</td>
      <td>
        <Textarea size="small" resize="vertical" value={text} readOnly={!editable} dir={rtl ? "rtl" : "ltr"} lang={lang} aria-label={`${k} (${lang})`} placeholder="nicht übersetzt"
          onChange={(_, d) => setText(d.value)} onBlur={() => onChange(text)} />
        {issues.length > 0 && <ul className="tr-issues">{issues.map((i, n) => <li key={n} className={i.severity}>{i.message}</li>)}</ul>}
        {editable && /\{\s*[\p{L}\p{N}_.-]+\s*,\s*plural/u.test(source) && !text && <Button size="small" appearance="transparent" onClick={insertPlural}>Pluralformen einfügen</Button>}
      </td>
    </tr>
  );
}
