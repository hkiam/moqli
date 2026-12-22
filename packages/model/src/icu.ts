/**
 * ICU MessageFormat (Teilmenge, wie in i18next-icu, FormatJS, Crowdin, Lokalise, Phrase und Weblate):
 *
 *   Hallo {name}!
 *   {count, plural, =0 {Keine Dateien} one {# Datei} other {# Dateien}}
 *   {pos, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}
 *   {gender, select, female {Sie} male {Er} other {Sie}}
 *   {price, number}   {when, date}   {when, time}
 *
 * Apostroph maskiert wie in ICU: '' ist ein Apostroph, '{…}' wird wörtlich übernommen. Pluralformen kommen aus
 * `Intl.PluralRules` der jeweiligen Sprache.
 */

export type MessagePart =
  | string
  | { type: "arg"; name: string; format?: "number" | "date" | "time" }
  | { type: "pound" }
  | { type: "plural" | "selectordinal" | "select"; name: string; offset: number; options: Record<string, MessagePart[]> };

export class MessageError extends Error {
  constructor(message: string, readonly at: number) { super(message); }
}

const ID = /[\p{L}\p{N}_.-]/u;

/** Nachricht in Teile zerlegen; wirft `MessageError` mit Position bei ungültiger Syntax. */
export function parseMessage(msg: string): MessagePart[] {
  let i = 0;
  const ws = () => { while (i < msg.length && /\s/.test(msg[i]!)) i++; };
  const ident = () => {
    ws();
    const s = i;
    while (i < msg.length && ID.test(msg[i]!)) i++;
    if (i === s) throw new MessageError(`Name erwartet bei Zeichen ${s + 1}`, s);
    return msg.slice(s, i);
  };
  const expect = (c: string) => { ws(); if (msg[i] !== c) throw new MessageError(`„${c}“ erwartet bei Zeichen ${i + 1}`, i); i++; };

  const parts = (inPlural: boolean, nested: boolean): MessagePart[] => {
    const out: MessagePart[] = [];
    let text = "";
    const flush = () => { if (text) { out.push(text); text = ""; } };
    while (i < msg.length) {
      const c = msg[i]!;
      if (c === "'") {
        // '' → ', '{…}' / '#' wörtlich bis zum nächsten einzelnen Apostroph
        if (msg[i + 1] === "'") { text += "'"; i += 2; continue; }
        const next = msg[i + 1];
        if (next === "{" || next === "}" || (inPlural && next === "#")) {
          i++;
          while (i < msg.length) {
            if (msg[i] === "'") { if (msg[i + 1] === "'") { text += "'"; i += 2; continue; } i++; break; }
            text += msg[i++];
          }
          continue;
        }
        text += c; i++; continue;
      }
      if (c === "}") { if (nested) break; throw new MessageError(`Unerwartete „}“ bei Zeichen ${i + 1}`, i); }
      if (c === "#" && inPlural) { flush(); out.push({ type: "pound" }); i++; continue; }
      if (c !== "{") { text += c; i++; continue; }
      flush();
      const start = i++;
      const name = ident();
      ws();
      if (msg[i] === "}") { i++; out.push({ type: "arg", name }); continue; }
      expect(",");
      const kind = ident();
      ws();
      if (kind === "number" || kind === "date" || kind === "time") {
        // Stilangaben (", integer", ", short") werden angenommen, aber nicht ausgewertet
        if (msg[i] === ",") { i++; while (i < msg.length && msg[i] !== "}") i++; }
        expect("}");
        out.push({ type: "arg", name, format: kind });
        continue;
      }
      if (kind !== "plural" && kind !== "select" && kind !== "selectordinal") throw new MessageError(`Unbekannter Typ „${kind}“ bei Zeichen ${start + 1}`, start);
      expect(",");
      ws();
      let offset = 0;
      if (msg.startsWith("offset:", i)) {
        i += 7; ws();
        const s = i;
        while (i < msg.length && /\d/.test(msg[i]!)) i++;
        offset = Number(msg.slice(s, i));
      }
      const options: Record<string, MessagePart[]> = {};
      for (;;) {
        ws();
        if (msg[i] === "}") { i++; break; }
        if (i >= msg.length) throw new MessageError(`„}“ fehlt zu „{${name}“ (Zeichen ${start + 1})`, start);
        let sel: string;
        if (msg[i] === "=") { i++; sel = "=" + ident(); }
        else sel = ident();
        if (options[sel]) throw new MessageError(`Auswahl „${sel}“ doppelt in „{${name}“`, i);
        expect("{");
        options[sel] = parts(kind !== "select" || inPlural, true);
        if (msg[i] !== "}") throw new MessageError(`„}“ fehlt nach Auswahl „${sel}“`, i);
        i++;
      }
      if (!options["other"]) throw new MessageError(`Auswahl „other“ fehlt in „{${name}, ${kind}}“`, start);
      out.push({ type: kind, name, offset, options });
    }
    flush();
    return out;
  };
  const out = parts(false, false);
  if (i < msg.length) throw new MessageError(`Unerwartete „}“ bei Zeichen ${i + 1}`, i);
  return out;
}

/** Enthält die Nachricht ICU-Syntax (Argumente, Plural, Auswahl)? */
export function isIcuMessage(msg: string): boolean {
  return /\{\s*[\p{L}\p{N}_.-]+\s*(,|\})/u.test(msg);
}

const rulesCache = new Map<string, Intl.PluralRules>();
const rules = (locale: string, ordinal: boolean) => {
  const k = `${locale}|${ordinal}`;
  let r = rulesCache.get(k);
  if (!r) {
    try { r = new Intl.PluralRules(locale, { type: ordinal ? "ordinal" : "cardinal" }); }
    catch { r = new Intl.PluralRules("en", { type: ordinal ? "ordinal" : "cardinal" }); }
    rulesCache.set(k, r);
  }
  return r;
};

/** Pluralformen einer Sprache, z. B. de: one, other; ru: one, few, many, other; ar: zero, one, two, few, many, other */
export function pluralCategories(locale: string, ordinal = false): string[] {
  const order = ["zero", "one", "two", "few", "many", "other"];
  return [...rules(locale, ordinal).resolvedOptions().pluralCategories].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

export type MessageValues = Record<string, string | number | Date | undefined>;

/** Nachricht mit Werten ausgeben; fehlende Werte bleiben als „{name}“ stehen. */
export function formatMessage(msg: string, locale: string, values: MessageValues = {}): string {
  let parts: MessagePart[];
  try { parts = parseMessage(msg); } catch { return msg; }
  const fmtNumber = (n: number) => { try { return new Intl.NumberFormat(locale).format(n); } catch { return String(n); } };
  const render = (list: MessagePart[], pound?: number): string => list.map((p) => {
    if (typeof p === "string") return p;
    if (p.type === "pound") return pound === undefined ? "#" : fmtNumber(pound);
    const v = values[p.name];
    if (p.type === "arg") {
      if (v === undefined) return `{${p.name}}`;
      if (p.format === "number" && typeof v === "number") return fmtNumber(v);
      if ((p.format === "date" || p.format === "time") && (v instanceof Date || typeof v === "number")) {
        try { return new Intl.DateTimeFormat(locale, p.format === "date" ? { dateStyle: "medium" } : { timeStyle: "short" }).format(v); } catch { return String(v); }
      }
      return typeof v === "number" ? fmtNumber(v) : String(v);
    }
    if (p.type === "select") return render(p.options[String(v)] ?? p.options["other"]!, pound);
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) return render(p.options["other"]!, pound);
    const exact = p.options[`=${n}`];
    if (exact) return render(exact, n - p.offset);
    const cat = rules(locale, p.type === "selectordinal").select(n - p.offset);
    return render(p.options[cat] ?? p.options["other"]!, n - p.offset);
  }).join("");
  return render(parts);
}

export interface MessageArgument { name: string; type: "text" | "number" | "date" | "time" | "plural" | "selectordinal" | "select" }

/** Argumente einer Nachricht (für Platzhalter-Abgleich und Beispielwerte) */
export function messageArguments(msg: string): MessageArgument[] {
  const out = new Map<string, MessageArgument>();
  const walk = (list: MessagePart[]) => {
    for (const p of list) {
      if (typeof p === "string" || p.type === "pound") continue;
      if (!out.has(p.name)) out.set(p.name, { name: p.name, type: p.type === "arg" ? p.format ?? "text" : p.type });
      if (p.type !== "arg") for (const o of Object.values(p.options)) walk(o);
    }
  };
  try { walk(parseMessage(msg)); } catch { /* ungültig: keine Argumente */ }
  return [...out.values()];
}

export interface MessageIssue { severity: "error" | "warning"; message: string }

/**
 * Übersetzung prüfen: Syntax, fehlende Pluralformen der Zielsprache (z. B. „few“ und „many“ im Polnischen),
 * Argumente, die in Quelle und Übersetzung nicht übereinstimmen.
 */
export function checkMessage(msg: string, locale: string, source?: string): MessageIssue[] {
  const out: MessageIssue[] = [];
  let parts: MessagePart[];
  try { parts = parseMessage(msg); } catch (e) { return [{ severity: "error", message: (e as Error).message }]; }
  const walk = (list: MessagePart[]) => {
    for (const p of list) {
      if (typeof p === "string" || p.type === "pound" || p.type === "arg") continue;
      if (p.type !== "select") {
        const missing = pluralCategories(locale, p.type === "selectordinal").filter((c) => c !== "other" && !p.options[c]);
        // „=1“ ersetzt „one“ nur, wenn die Sprache „one“ ausschließlich für 1 verwendet – im Zweifel melden
        if (missing.length) out.push({ severity: "warning", message: `Pluralformen fehlen für ${locale}: ${missing.join(", ")} (in „{${p.name}}“)` });
      }
      for (const o of Object.values(p.options)) walk(o);
    }
  };
  walk(parts);
  if (source !== undefined) {
    const want = new Set(messageArguments(source).map((a) => a.name));
    const have = new Set(messageArguments(msg).map((a) => a.name));
    const lost = [...want].filter((a) => !have.has(a));
    const extra = [...have].filter((a) => !want.has(a));
    if (lost.length) out.push({ severity: "warning", message: `Platzhalter fehlen: ${lost.map((a) => `{${a}}`).join(", ")}` });
    if (extra.length) out.push({ severity: "error", message: `Platzhalter gibt es in der Quelle nicht: ${extra.map((a) => `{${a}}`).join(", ")}` });
  }
  return out;
}
