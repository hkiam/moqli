/**
 * Schriften im Browser: Katalog der Organisation laden, benötigte Schnitte bei Bedarf holen und in die
 * Textengine geben. Ein Dienst je Organisation, über alle Dateien geteilt.
 */
import { FontLibrary, parseStyle, singleFace, styleName } from "@moqli/text";
import { api, type FontEntry } from "./api.ts";

/** Schrift dieses Geräts (Local Font Access API); bleibt im Browser, wird nie hochgeladen */
interface LocalFontData { family: string; style: string; postscriptName: string; blob(): Promise<Blob> }
export type CatalogEntry = FontEntry & { local?: LocalFontData };

const LOCAL_KEY = "moqli.localFonts";
/** Kann der Browser lokale Schriften auflisten (Chromium)? */
export const localFontsSupported = () => typeof window !== "undefined" && "queryLocalFonts" in window;
/** Hat die Person lokale Schriften eingeschaltet (je Browser)? */
export function localFontsWanted(): boolean { try { return localStorage.getItem(LOCAL_KEY) === "1"; } catch { return false; } }

/** Lokale Schriften als Katalogeinträge; Familien der Organisation haben Vorrang */
export function localEntries(fonts: LocalFontData[], org: FontEntry[]): CatalogEntry[] {
  const taken = new Set(org.map((f) => f.family.toLowerCase()));
  const seen = new Set<string>();
  const out: CatalogEntry[] = [];
  for (const f of fonts) {
    if (taken.has(f.family.toLowerCase())) continue;
    const p = parseStyle(f.style);
    const key = `${f.family.toLowerCase()}|${p.weight}|${p.italic}`;
    if (seen.has(key)) continue; // gleicher Schnitt doppelt (z. B. „Bold“ und „Bold“ einer anderen Version): der erste gewinnt
    if (/condensed|narrow|compressed|expanded|extended|wide/i.test(f.style)) continue; // Breitenvarianten bräuchten eigene Familien
    seen.add(key);
    out.push({ id: `local:${f.postscriptName}`, family: f.family, style: styleName(p.weight, p.italic), weight: p.weight, italic: p.italic, builtin: false, bytes: 0, local: f });
  }
  return out;
}

export class FontService {
  readonly lib = new FontLibrary();
  private catalogP?: Promise<FontEntry[]>;
  private localP?: Promise<LocalFontData[]>;
  private loading = new Map<string, Promise<void>>();
  constructor(readonly orgId: string) {}

  /** Nach Hochladen oder Nachladen: Katalog neu holen (geladene Schnitte bleiben) */
  refresh() { this.catalogP = undefined; }

  /** Schriften der Organisation */
  orgCatalog(): Promise<FontEntry[]> {
    return (this.catalogP ??= api.fonts(this.orgId).catch((e) => { this.catalogP = undefined; throw e; }));
  }

  /** Schriften der Organisation und – wenn eingeschaltet – dieses Geräts */
  async catalog(): Promise<CatalogEntry[]> {
    const org = await this.orgCatalog();
    return [...org, ...localEntries(await this.localFonts(), org)];
  }

  private localFonts(): Promise<LocalFontData[]> {
    if (!localFontsWanted() || !localFontsSupported()) return Promise.resolve([]);
    return (this.localP ??= (window as unknown as { queryLocalFonts(): Promise<LocalFontData[]> }).queryLocalFonts()
      .catch(() => { this.localP = undefined; return []; }));
  }

  /**
   * Lokale Schriften ein- oder ausschalten. Einschalten fragt den Browser um Erlaubnis und muss daher aus einer
   * Nutzeraktion kommen; liefert die Zahl der lokalen Familien (0 = abgelehnt oder keine).
   */
  async setLocal(on: boolean): Promise<number> {
    try { if (on) localStorage.setItem(LOCAL_KEY, "1"); else localStorage.removeItem(LOCAL_KEY); } catch { /* ohne Speicher */ }
    this.localP = undefined;
    if (!on) return 0;
    const list = await this.localFonts();
    if (!list.length) { try { localStorage.removeItem(LOCAL_KEY); } catch { /* ohne Speicher */ } }
    return new Set(localEntries(list, await this.orgCatalog()).map((f) => f.family)).size;
  }

  /** Familien mit ihren Schnitten (für Auswahllisten) */
  async families(): Promise<{ family: string; styles: CatalogEntry[]; local?: boolean }[]> {
    const list = await this.catalog();
    const map = new Map<string, CatalogEntry[]>();
    for (const f of list) map.set(f.family, [...(map.get(f.family) ?? []), f]);
    return [...map].map(([family, styles]) => ({ family, styles, ...(styles.some((x) => x.local) ? { local: true } : {}) })).sort((a, b) => a.family.localeCompare(b.family));
  }

  /** Gibt es die Familie in der Organisation? */
  async available(family: string) { return (await this.catalog()).some((f) => f.family.toLowerCase() === family.toLowerCase()); }

  /** Passenden Schnitt (oder Ersatz Inter) laden, damit `lib.resolve` ihn findet. */
  async ensure(family: string, style: string, weight?: number): Promise<void> {
    const list = await this.catalog();
    const want = parseStyle(style, weight);
    const pick = (fam: string) => {
      const c = list.filter((f) => f.family.toLowerCase() === fam.toLowerCase());
      return c.sort((a, b) => dist(a) - dist(b))[0];
    };
    const dist = (f: CatalogEntry) => Math.abs(f.weight - want.weight) + (f.italic === want.italic ? 0 : 1000);
    const entry = pick(family) ?? pick(this.lib.fallbackFamily);
    if (!entry) throw new Error("Keine Schrift verfügbar");
    let p = this.loading.get(entry.id);
    if (!p) {
      const local = entry.local;
      const load = local
        ? local.blob().then(async (b) => { const face = singleFace(new Uint8Array(await b.arrayBuffer()), local.postscriptName); return face.buffer.slice(face.byteOffset, face.byteOffset + face.byteLength) as ArrayBuffer; })
        : api.fontBytes(this.orgId, entry.id);
      p = load.then(async (bytes) => {
        // Auch als CSS-Schrift, damit das Eingabefeld beim Bearbeiten genauso setzt wie die Zeichenfläche
        if (typeof FontFace !== "undefined") {
          try {
            const ff = new FontFace(cssFamily(entry.family), bytes.slice(0), { weight: String(entry.weight), style: entry.italic ? "italic" : "normal" });
            document.fonts.add(await ff.load());
          } catch { /* nur Komfort */ }
        }
        this.lib.add(bytes, { family: entry.family, style: entry.style, weight: entry.weight, italic: entry.italic });
      });
      p.catch(() => this.loading.delete(entry.id));
      this.loading.set(entry.id, p);
    }
    await p;
  }
}

export const cssFamily = (family: string) => `moqli-${family}`;

const services = new Map<string, FontService>();
export function fontService(orgId: string): FontService {
  let s = services.get(orgId);
  if (!s) services.set(orgId, (s = new FontService(orgId)));
  return s;
}
