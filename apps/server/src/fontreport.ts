/**
 * Welche Schriften nutzt eine Datei, und welche fehlen der Organisation?
 *
 * Grundlage für den Hinweis im Editor („3 Schriften fehlen“), die Abfrage `get_fonts` und das Nachladen von
 * Google Fonts. Ohne passende Schrift setzt Moqli geänderte Texte mit Inter (fehlende Familie) bzw. dem nächsten
 * Schnitt derselben Familie (fehlender Schnitt); unveränderte Texte aus Figma behalten ihre Glyphen.
 */
import { parseStyle, styleName } from "@moqli/text";
import type { MoqliDocument } from "@moqli/model";

export interface FontFaceRef { family: string; weight: number; italic: boolean }

export interface FontUse {
  family: string;
  /** Anzahl Textebenen, die die Familie nutzen (ganz oder in Abschnitten) */
  texts: number;
  styles: { style: string; weight: number; italic: boolean; available: boolean }[];
  /** available = alle Schnitte da; partial = Familie da, einzelne Schnitte fehlen; missing = Familie fehlt */
  status: "available" | "partial" | "missing";
  /** woher die Familie kommt (falls vorhanden) */
  source?: "uploaded" | "builtin";
  /** bei Google Fonts erhältlich (nur, wenn das Nachladen eingeschaltet ist und geprüft wurde) */
  google?: boolean;
}

export interface FontReport { families: FontUse[]; missing: number; partial: number; fallback: string; googleFonts: boolean }

const norm = (s: string) => s.trim().toLowerCase();

export type UsedFonts = Map<string, { family: string; texts: number; faces: Map<string, { weight: number; italic: boolean }> }>;

/** Familien und Schnitte aller Texte (Grundstil und Abschnitte) */
export function usedFonts(doc: Pick<MoqliDocument, "nodes">): UsedFonts {
  const out: UsedFonts = new Map();
  for (const n of Object.values(doc.nodes)) {
    const t = n.text;
    if (!t) continue;
    const seen = new Set<string>();
    const add = (family: string | undefined, style: string | undefined, weight: number | undefined) => {
      if (!family) return;
      const k = norm(family);
      let e = out.get(k);
      if (!e) out.set(k, (e = { family, texts: 0, faces: new Map() }));
      if (!seen.has(k)) { seen.add(k); e.texts++; }
      const f = parseStyle(style ?? "Regular", weight);
      e.faces.set(`${f.weight}${f.italic ? "i" : ""}`, f);
    };
    add(t.style.fontFamily, t.style.fontStyle, t.style.fontWeight);
    for (const r of t.runs ?? []) if (r.style?.fontFamily || r.style?.fontStyle || r.style?.fontWeight) {
      add(r.style.fontFamily ?? t.style.fontFamily, r.style.fontStyle ?? (r.style.fontWeight ? undefined : t.style.fontStyle), r.style.fontWeight ?? (r.style.fontStyle ? undefined : t.style.fontWeight));
    }
  }
  return out;
}

/** Ergebnisse von `usedFonts` über Teile eines Dokuments (z. B. je Seite) zusammenführen – wie über das Ganze */
export function mergeUsedFonts(parts: Iterable<UsedFonts>): UsedFonts {
  const out: UsedFonts = new Map();
  for (const part of parts) for (const [k, u] of part) {
    const e = out.get(k);
    if (!e) { out.set(k, { family: u.family, texts: u.texts, faces: new Map(u.faces) }); continue; }
    e.texts += u.texts;
    for (const [fk, f] of u.faces) e.faces.set(fk, f);
  }
  return out;
}

/** Bericht gegen die Schriften der Organisation (hochgeladen und mitgeliefert) */
export function fontReport(doc: Pick<MoqliDocument, "nodes"> | UsedFonts, available: (FontFaceRef & { builtin: boolean })[], opts: { googleFonts: boolean; fallback?: string } = { googleFonts: false }): FontReport {
  const used = doc instanceof Map ? doc : usedFonts(doc);
  const have = new Map<string, (FontFaceRef & { builtin: boolean })[]>();
  for (const f of available) have.set(norm(f.family), [...(have.get(norm(f.family)) ?? []), f]);
  const families: FontUse[] = [];
  for (const [k, u] of used) {
    const faces = have.get(k) ?? [];
    const styles = [...u.faces.values()].sort((a, b) => a.weight - b.weight || Number(a.italic) - Number(b.italic))
      .map((f) => ({ style: styleName(f.weight, f.italic), weight: f.weight, italic: f.italic, available: faces.some((x) => x.weight === f.weight && x.italic === f.italic) }));
    const status = !faces.length ? "missing" : styles.every((s) => s.available) ? "available" : "partial";
    families.push({ family: faces[0]?.family ?? u.family, texts: u.texts, styles, status, ...(faces.length ? { source: faces.some((x) => !x.builtin) ? "uploaded" as const : "builtin" as const } : {}) });
  }
  const order = { missing: 0, partial: 1, available: 2 };
  families.sort((a, b) => order[a.status] - order[b.status] || b.texts - a.texts || a.family.localeCompare(b.family));
  return { families, missing: families.filter((f) => f.status === "missing").length, partial: families.filter((f) => f.status === "partial").length, fallback: opts.fallback ?? "Inter", googleFonts: opts.googleFonts };
}

// ---- Google Fonts (nur serverseitig, nur auf Knopfdruck)

const WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900];
/** Alte Browserkennung: Google liefert dann TTF statt WOFF2 (die Textengine liest kein WOFF2) */
const TTF_AGENT = "Mozilla/4.0 (compatible; Moqli font import)";

export class GoogleFonts {
  private known = new Map<string, { ok: boolean; at: number }>();
  constructor(private readonly base: string, private readonly fetcher: typeof fetch = fetch) {}

  /** Gibt es die Familie bei Google Fonts? (eine Stunde zwischengespeichert) */
  async has(family: string): Promise<boolean> {
    const k = norm(family);
    const c = this.known.get(k);
    if (c && Date.now() - c.at < 3_600_000) return c.ok;
    let ok = false;
    try { ok = (await this.fetcher(`${this.base}/css2?family=${encodeURIComponent(family.trim()).replace(/%20/g, "+")}`, { signal: AbortSignal.timeout(8000) })).ok; } catch { /* Netz fehlt: wie „nicht vorhanden“, aber nicht merken */ return false; }
    this.known.set(k, { ok, at: Date.now() });
    return ok;
  }

  /** Alle Schnitte einer Familie als TTF */
  async download(family: string): Promise<{ family: string; weight: number; italic: boolean; bytes: Uint8Array; url: string }[]> {
    const spec = WEIGHTS.flatMap((w) => [`${w}`, `${w}i`]).join(",");
    const res = await this.fetcher(`${this.base}/css?family=${encodeURIComponent(family.trim()).replace(/%20/g, "+")}:${spec}`, { headers: { "user-agent": TTF_AGENT }, signal: AbortSignal.timeout(15000) });
    if (res.status === 400 || res.status === 404) throw Object.assign(new Error(`„${family}“ gibt es bei Google Fonts nicht`), { statusCode: 404 });
    if (!res.ok) throw Object.assign(new Error(`Google Fonts antwortet mit ${res.status}`), { statusCode: 502 });
    const css = await res.text();
    const faces: { family: string; weight: number; italic: boolean; url: string }[] = [];
    for (const block of css.split("@font-face").slice(1)) {
      const url = /src:\s*url\(([^)]+\.ttf)\)/.exec(block)?.[1];
      const weight = Number(/font-weight:\s*(\d+)/.exec(block)?.[1] ?? 400);
      const italic = /font-style:\s*italic/.test(block);
      // Name und Schnitt aus dem CSS: Instanzen variabler Schriften tragen in der Datei oft verfälschte Namen
      const name = /font-family:\s*'([^']+)'/.exec(block)?.[1] ?? family.trim();
      if (url && !faces.some((f) => f.weight === weight && f.italic === italic)) faces.push({ family: name, weight, italic, url });
    }
    if (!faces.length) throw Object.assign(new Error(`Google Fonts liefert für „${family}“ keine TTF-Dateien`), { statusCode: 502 });
    return Promise.all(faces.map(async (f) => {
      const r = await this.fetcher(f.url, { signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw Object.assign(new Error(`Schriftdatei nicht ladbar (${r.status})`), { statusCode: 502 });
      return { ...f, bytes: new Uint8Array(await r.arrayBuffer()) };
    }));
  }
}
