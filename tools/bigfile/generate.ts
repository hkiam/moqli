/**
 * Synthetischer Testkörper für große Dateien (docs/19, Phase 0.1).
 *
 * Erzeugt ein `MoqliDocument` mit der Struktur einer großen Unternehmensbibliothek – ohne Kundendaten, alle Namen
 * und Inhalte sind erfunden, alles ist aus einem Seed bestimmt (gleicher Seed → gleiche Datei):
 *
 * - eine interne Seite (`internal: true`) mit ≈ 70 % der Knoten: Symbole (Komponenten mit Vektoren und eigenen Pfaden),
 *   Grundbausteine als Komponentensets (Varianten, `componentProps` mit Text-, Boolean- und Swap-Eigenschaften,
 *   verschachtelte Symbol-Instanzen), zusammengesetzte Bausteine (Slots, Swap-Eigenschaft, verschachtelte Instanzen mit
 *   Überschreibungen) und Muster aus zusammengesetzten Bausteinen (dreifach verschachtelt), einige mit Bildfüllung;
 * - ≈ 50 Musterseiten mit Rahmen, Texten und Instanzen samt Überschreibungen (`component.overrides`, Eigenschaften,
 *   Slot-Inhalten) und vorberechneter Instanzgeometrie (`derived.instance`), eine große „Spielwiese“;
 * - Variablen (≈ 2.500 bei 100.000 Knoten) in Collections mit Modes (Aliase, Zahlen, Texte), Stile, Bilder.
 *
 * Größenverhältnisse grob wie die gemessene Bibliothek in docs/19 Abschnitt 2.1 (≈ 1,8 KB JSON je Knoten,
 * `derived.instance` größter Einzelposten, ≈ 0,1 Pfade und ≈ 0,055 Glyphenläufe je Knoten).
 *
 * Aufruf (Ausgabe nach out/bigfile/, nicht eingecheckt):
 *   node --import tsx tools/bigfile/generate.ts [--knoten 100000] [--seed 1] [--aus out/bigfile/synth-100k]
 * schreibt <aus>.moqli (Import über „Datei hochladen“, REST `POST /api/projects/:id/files` oder
 * `moqli import <datei> --project <id>`) und <aus>.json.gz (Client-Format, Glyphen gepackt wie `packGlyphs`).
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { deflateSync, gzipSync } from "node:zlib";
import { strToU8, zipSync, type Zippable } from "fflate";
import {
  MODEL_VERSION, packGlyphs,
  type ComponentPropDef, type DerivedText, type InstanceOverride, type MoqliDocument, type Node, type NodeId, type Paint,
  type Style, type Variable, type VariableCollection,
} from "../../packages/model/src/index.ts";

export interface BigfileOptions {
  /** Knotenzahl insgesamt (Standard 100.000) */
  nodes?: number;
  /** Seed des Zufallsgenerators (Standard 1) */
  seed?: number;
  /** Anzahl Musterseiten (Standard 50, bei kleinen Dateien weniger) */
  pages?: number;
  /** Anteil der internen Bibliotheksseite (Standard 0,7) */
  internalShare?: number;
  /** Name der Datei */
  name?: string;
  /**
   * Ein sehr großer Bildschirm (so viele Ebenen) als erster Frame der „Spielwiese“ – misst Detailstufen beim Zeichnen
   * (Strang AA, `E2E_BIGFILE_GROSSER_FRAME`); ohne Angabe wie bisher (gleiche Datei bei gleichem Seed)
   */
  bigScreen?: number;
}

export interface Bigfile {
  doc: MoqliDocument;
  /** Bilddaten nach Hash (PNG) */
  images: Map<string, Uint8Array>;
}

// ---------- Zufall (bestimmt durch den Seed) ----------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Wortschatz (erfunden, ohne Kundenbezug) ----------

const WORTE = ["Antrag", "Akte", "Vorgang", "Termin", "Bericht", "Übersicht", "Kontakt", "Adresse", "Dokument", "Notiz", "Aufgabe",
  "Status", "Verlauf", "Freigabe", "Prüfung", "Ablage", "Eingang", "Ausgang", "Postfach", "Suche", "Filter", "Einstellung", "Profil",
  "Hilfe", "Export", "Import", "Druck", "Vorschau", "Bearbeitung", "Planung", "Abrechnung", "Zuständigkeit", "Frist", "Anlage",
  "Kategorie", "Merkmal", "Vermerk", "Protokoll", "Kalender", "Nachricht"];
const VERBEN = ["Speichern", "Abbrechen", "Weiter", "Zurück", "Öffnen", "Schließen", "Löschen", "Hinzufügen", "Bearbeiten", "Senden",
  "Prüfen", "Freigeben", "Ablehnen", "Übernehmen", "Herunterladen", "Hochladen", "Kopieren", "Teilen", "Anzeigen", "Suchen"];
const SYMBOLE = ["Pfeil", "Haken", "Kreuz", "Plus", "Minus", "Stern", "Herz", "Glocke", "Ordner", "Datei", "Kalender", "Uhr", "Person",
  "Gruppe", "Schloss", "Schlüssel", "Lupe", "Zahnrad", "Haus", "Brief", "Telefon", "Karte", "Wolke", "Blitz", "Fahne", "Info",
  "Warnung", "Fehler", "Erfolg", "Menü", "Raster", "Liste", "Diagramm", "Drucker", "Speicher", "Link", "Anhang", "Filter", "Sortieren"];
const GRUNDBAUSTEINE = ["Schaltfläche", "Eingabefeld", "Kontrollkästchen", "Optionsfeld", "Schalter", "Auswahlliste", "Registerkarte",
  "Markierung", "Chip", "Kurzinfo", "Verweis", "Menüeintrag", "Listenelement", "Avatar", "Fortschritt", "Hinweis", "Pfadleiste",
  "Seitenwahl", "Suchfeld", "Datumsfeld"];
const VERBUNDE = ["Karte", "Dialog", "Tabellenzeile", "Kopfzeile", "Navigationsleiste", "Formularzeile", "Seitenleiste", "Werkzeugleiste",
  "Listenansicht", "Benachrichtigung", "Kachel", "Datenraster"];
const MUSTER = ["Stammdatenmaske", "Suchergebnis", "Detailansicht", "Assistent", "Startseite", "Postfach", "Einstellungen", "Übersicht"];
const ACHSEN: [string, string[]][] = [
  ["Größe", ["Klein", "Mittel", "Groß"]],
  ["Zustand", ["Ruhe", "Hover", "Gedrückt", "Deaktiviert", "Fokus"]],
  ["Darstellung", ["Primär", "Sekundär", "Dezent", "Transparent"]],
  ["Symbol", ["Ohne", "Vorne", "Hinten"]],
];
const SCHRIFT = "Noto Sans";
const GEWICHTE = [400, 600, 700] as const;
const SCHNITT: Record<number, string> = { 400: "Regular", 600: "SemiBold", 700: "Bold" };

const IDENTITY: Node["transform"] = [1, 0, 0, 1, 0, 0];

/** Kurzer, sortierbarer Bruchindex (gleiche Länge → Bytevergleich = Reihenfolge) */
const pos = (i: number) => `a${i.toString(36).padStart(4, "0")}`;

class Generator {
  readonly rnd: () => number;
  readonly nodes: Record<NodeId, Node> = {};
  readonly kids = new Map<NodeId, Node[]>();
  readonly paths: Record<string, string> = {};
  readonly variables: Record<string, Variable> = {};
  readonly collections: Record<string, VariableCollection> = {};
  readonly styles: Record<string, Style> = {};
  readonly assets: MoqliDocument["assets"] = {};
  readonly images = new Map<string, Uint8Array>();
  private seq = 1;
  count = 0;

  // Variablen und Stile zum Binden
  colorVars: string[] = [];
  numberVars: string[] = [];
  semColl = "";
  darkMode = "";
  paintStyles: string[] = [];
  textStyles: string[] = [];
  effectStyles: string[] = [];
  imageHashes: string[] = [];

  constructor(seed: number, private session: number = 1) { this.rnd = mulberry32(seed); }

  int(a: number, b: number) { return a + Math.floor(this.rnd() * (b - a + 1)); }
  pick<T>(list: readonly T[]): T { return list[Math.floor(this.rnd() * list.length)]!; }
  chance(p: number) { return this.rnd() < p; }
  id(): NodeId { return `${this.session}:${this.seq++}`; }
  setSession(s: number) { this.session = s; }
  r2(x: number) { return Math.round(x * 100) / 100; }

  add(type: Node["type"], name: string, parentId: NodeId | null, extra: Partial<Node> = {}): Node {
    const id = extra.id ?? this.id();
    const siblings = parentId ? this.kids.get(parentId) ?? [] : [];
    const n: Node = {
      id, type, name, parentId, position: pos(siblings.length), visible: true, locked: false, opacity: 1, blendMode: "normal",
      transform: IDENTITY, size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
    };
    n.id = id;
    this.nodes[id] = n;
    if (parentId) { siblings.push(n); if (siblings.length === 1) this.kids.set(parentId, siblings); }
    this.count++;
    return n;
  }

  at(x: number, y: number): Node["transform"] { return [1, 0, 0, 1, this.r2(x), this.r2(y)]; }

  solid(variable = true): Paint {
    const v = variable && this.colorVars.length ? this.pick(this.colorVars) : undefined;
    return {
      type: "solid", color: { r: this.r2(this.rnd()), g: this.r2(this.rnd()), b: this.r2(this.rnd()), a: 1 }, opacity: 1, visible: true,
      blendMode: "normal", ...(v ? { variable: { variableId: v } } : {}),
    };
  }

  image(): Paint {
    return { type: "image", imageHash: this.pick(this.imageHashes), scaleMode: "fill", opacity: 1, visible: true, blendMode: "normal" };
  }

  // ---------- Pfade und Glyphen ----------

  /** Zufälliger geschlossener Bézier-Pfad mit `segs` Segmenten im Feld size×size */
  pathString(segs: number, size: number, contours = 1): string {
    const parts: string[] = [];
    for (let c = 0; c < contours; c++) {
      const cx = size * (0.3 + 0.4 * this.rnd()), cy = size * (0.3 + 0.4 * this.rnd()), r = size * (0.15 + 0.3 * this.rnd()) / (c + 1);
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2, rr = r * (0.7 + 0.6 * this.rnd());
        const x = (cx + Math.cos(a) * rr).toFixed(2), y = (cy + Math.sin(a) * rr).toFixed(2);
        if (i === 0) parts.push(`M${x} ${y}`);
        else {
          const k1x = (cx + Math.cos(a - 0.3) * rr * 1.1).toFixed(2), k1y = (cy + Math.sin(a - 0.3) * rr * 1.1).toFixed(2);
          const k2x = (cx + Math.cos(a - 0.1) * rr * 1.05).toFixed(2), k2y = (cy + Math.sin(a - 0.1) * rr * 1.05).toFixed(2);
          parts.push(`C${k1x} ${k1y} ${k2x} ${k2y} ${x} ${y}`);
        }
      }
      parts.push("Z");
    }
    return parts.join("");
  }

  glyphPath(weight: number, code: number): string {
    const id = `g${weight}-${code}`;
    if (this.paths[id] === undefined) this.paths[id] = this.pathString(this.int(8, 22), 1, this.int(1, 2));
    return id;
  }

  derivedText(chars: string, fontSize: number, weight: number): DerivedText {
    const glyphs: DerivedText["glyphs"] = [];
    let x = 0;
    const adv = fontSize * 0.56;
    for (const ch of chars) {
      if (ch !== " ") glyphs.push({ pathId: this.glyphPath(weight, ch.codePointAt(0)!), x: this.r2(x), y: this.r2(fontSize * 0.95), fontSize });
      x += ch === " " ? adv * 0.5 : adv;
    }
    return { glyphs, layoutSize: { x: this.r2(x), y: this.r2(fontSize * 1.33) } };
  }

  /** Wortgruppen aus einem begrenzten Vorrat (wie echte Beschriftungen: dieselben Texte kehren oft wieder) */
  phrasePool = 400;
  private phrases = new Map<string, string[]>();
  label(min = 1, max = 3): string {
    const key = `${min}-${max}`;
    let pool = this.phrases.get(key);
    if (!pool) this.phrases.set(key, (pool = []));
    const i = Math.floor(this.rnd() ** 2 * this.phrasePool);
    while (pool.length <= i) pool.push(this.freshLabel(min, max));
    return pool[i]!;
  }

  freshLabel(min: number, max: number): string {
    const n = this.int(min, max);
    const out: string[] = [];
    for (let i = 0; i < n; i++) out.push(i === 0 && this.chance(0.4) ? this.pick(VERBEN) : this.pick(WORTE));
    return out.join(" ");
  }

  text(parentId: NodeId, chars: string, x: number, y: number, fontSize = 14, weight: number = 400, extra: Partial<Node> = {}): Node {
    const d = this.derivedText(chars, fontSize, weight);
    const style = this.textStyles.length && this.chance(0.7) ? this.pick(this.textStyles) : undefined;
    return this.add("text", chars.slice(0, 40), parentId, {
      transform: this.at(x, y), size: { x: d.layoutSize.x, y: d.layoutSize.y }, fills: [this.solid()],
      text: {
        characters: chars, autoResize: "width-and-height",
        style: { fontFamily: SCHRIFT, fontStyle: SCHNITT[weight] ?? "Regular", fontWeight: weight, fontSize, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" }, textAlign: "left" },
      },
      ...(style ? { styleRefs: { text: style } } : {}),
      derived: { text: d },
      ...extra,
    });
  }

  // ---------- Variablen, Stile, Bilder ----------

  tokens(nVars: number, nStyles: number, nImages: number) {
    const coll = (name: string, modes: string[]): VariableCollection => {
      const id = `VariableCollectionId:${this.session}:${this.seq++}`;
      const c: VariableCollection = { id, name, modes: modes.map((m, i) => ({ id: `${id}/m${i}`, name: m })), defaultModeId: `${id}/m0` };
      this.collections[id] = c;
      return c;
    };
    const prim = coll("Primitive", ["Wert"]);
    const sem = coll("Semantik", ["Hell", "Dunkel"]);
    const space = coll("Abstände", ["Kompakt", "Standard", "Komfortabel"]);
    const brand = coll("Marke", ["Marke A", "Marke B", "Marke C"]);
    this.semColl = sem.id; this.darkMode = sem.modes[1]!.id;
    const addVar = (c: VariableCollection, name: string, type: Variable["type"], value: (mode: string, i: number) => unknown): string => {
      const id = `VariableID:${this.session}:${this.seq++}`;
      const valuesByMode: Record<string, unknown> = {};
      c.modes.forEach((m, i) => { valuesByMode[m.id] = value(m.id, i); });
      this.variables[id] = {
        id, name, collectionId: c.id, type, valuesByMode, description: this.chance(0.3) ? `Token für ${this.label(1, 2)}` : undefined,
        codeSyntax: { WEB: `var(--${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")})` },
        scopes: type === "color" ? ["ALL_FILLS", "STROKE_COLOR"] : type === "number" ? ["GAP", "WIDTH_HEIGHT", "CORNER_RADIUS"] : ["ALL_SCOPES"],
      } as Variable;
      if (this.variables[id]!.description === undefined) delete this.variables[id]!.description;
      return id;
    };
    const color = () => ({ r: this.r2(this.rnd()), g: this.r2(this.rnd()), b: this.r2(this.rnd()), a: 1 });
    const nPrim = Math.round(nVars * 0.4), nNum = Math.round(nVars * 0.1), nSem = Math.round(nVars * 0.35), nSpace = Math.round(nVars * 0.1);
    const nBrand = Math.max(1, nVars - nPrim - nNum - nSem - nSpace);
    const primColors: string[] = [];
    for (let i = 0; i < nPrim; i++) primColors.push(addVar(prim, `Farbe/${this.pick(SYMBOLE)}/${(i % 10 + 1) * 100}-${i}`, "color", color));
    for (let i = 0; i < nNum; i++) this.numberVars.push(addVar(prim, `Größe/${i}`, "number", () => this.int(0, 64)));
    for (let i = 0; i < nSem; i++) this.colorVars.push(addVar(sem, `${this.pick(["Hintergrund", "Vordergrund", "Rand", "Akzent"])}/${this.pick(WORTE)}/${i}`, "color", () => ({ alias: this.pick(primColors) })));
    for (let i = 0; i < nSpace; i++) this.numberVars.push(addVar(space, `Abstand/${i}`, "number", (_m, k) => [4, 8, 12][k]! * this.int(1, 4)));
    for (let i = 0; i < nBrand; i++) addVar(brand, `Marke/${this.pick(WORTE)}/${i}`, i % 2 ? "string" : "color", (_m, k) => (i % 2 ? `Text ${k} ${this.label(1, 2)}` : color()));

    const nPaint = Math.round(nStyles * 0.6), nText = Math.round(nStyles * 0.25), nEffect = Math.max(1, nStyles - nPaint - nText);
    const style = (s: Omit<Style, "id" | "position">) => {
      const id = `S:${this.session}:${this.seq++}`;
      this.styles[id] = { id, position: pos(Object.keys(this.styles).length), ...s };
      return id;
    };
    for (let i = 0; i < nPaint; i++) this.paintStyles.push(style({ name: `Farben/${this.pick(WORTE)}/${i}`, type: "paint", paints: [this.solid()] }));
    for (let i = 0; i < nText; i++) {
      const w = this.pick(GEWICHTE), size = this.pick([12, 14, 16, 20, 24, 28, 32]);
      this.textStyles.push(style({ name: `Text/${this.pick(["Fließtext", "Überschrift", "Beschriftung", "Hinweis"])}/${size}-${i}`, type: "text", text: { fontFamily: SCHRIFT, fontStyle: SCHNITT[w]!, fontWeight: w, fontSize: size, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } }));
    }
    for (let i = 0; i < nEffect; i++) this.effectStyles.push(style({ name: `Schatten/Stufe ${i}`, type: "effect", effects: [this.shadow()] }));

    for (let i = 0; i < nImages; i++) {
      const png = makePng(48, 48, this.rnd);
      const hash = createHash("sha1").update(png).digest("hex");
      this.images.set(hash, png);
      this.assets[hash] = { hash, mime: "image/png", bytes: png.length };
      this.imageHashes.push(hash);
    }
  }

  shadow(): Node["effects"][number] {
    return { type: "drop-shadow", color: { r: 0, g: 0, b: 0, a: this.r2(0.1 + this.rnd() * 0.2) }, offset: { x: 0, y: this.int(1, 8) }, radius: this.int(2, 16), spread: 0, visible: true, blendMode: "normal" };
  }

  stroke(weight: number, align: "inside" | "outside"): NonNullable<Node["stroke"]> {
    return { paints: [this.solid()], weight, align, join: "miter", cap: "none" };
  }

  autoLayout(dir: "horizontal" | "vertical", spacing: number, pad: number): NonNullable<Node["autoLayout"]> {
    return { direction: dir, spacing, padding: { top: pad, right: pad, bottom: pad, left: pad }, primaryAlign: "start", counterAlign: "center", primarySizing: "hug", counterSizing: "hug", wrap: false };
  }

  // ---------- Bibliothek ----------

  icons: NodeId[] = [];
  /** Auswahl, aus der gerade gebaut wird (Musterseiten und Bausteine nutzen jeweils nur einen Teil der Bibliothek) */
  scope: { icons?: NodeId[]; basic?: Generator["basic"]; composite?: Generator["composite"]; patterns?: NodeId[] } = {};
  anyIcon() { return this.pick(this.scope.icons ?? this.icons); }
  anyBasic() { return this.pick(this.scope.basic ?? this.basic); }
  anyComposite() { return this.pick(this.scope.composite ?? this.composite); }
  /** meist eine der ersten Varianten (Standardzustände), selten eine andere */
  variant(list: NodeId[]) { return this.chance(0.8) ? list[Math.min(list.length - 1, this.int(0, 2))]! : this.pick(list); }
  sample<T>(list: readonly T[], k: number): T[] {
    const out = new Set<T>();
    for (let i = 0; i < k * 4 && out.size < Math.min(k, list.length); i++) out.add(this.pick(list));
    return [...out];
  }
  basic: { set: NodeId; variants: NodeId[]; props: { label: string; show: string; icon: string } }[] = [];
  composite: { set: NodeId; variants: NodeId[]; props: { title: string; slot: string; action: string; footer: string } }[] = [];
  patterns: NodeId[] = [];

  icon(parent: NodeId, x: number, y: number) {
    const name = `Symbol/${this.pick(SYMBOLE)}/${this.pick(["Regular", "Filled"])} ${this.int(12, 48)}`;
    const c = this.add("component", name, parent, { transform: this.at(x, y), size: { x: 24, y: 24 }, docs: this.chance(0.3) ? { description: `Symbol ${this.label(1, 3)}` } : undefined });
    if (!c.docs) delete c.docs;
    const n = this.chance(0.5) ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const pid = `p${this.session}-${this.seq++}`;
      this.paths[pid] = this.pathString(this.int(14, 30), 24, this.int(1, 2));
      this.add("vector", i ? "Fläche" : "Form", c.id, {
        transform: this.at(2, 2), size: { x: 20, y: 20 }, fills: [this.solid()],
        derived: { fillGeometry: [{ pathId: pid, windingRule: this.chance(0.2) ? "evenodd" : "nonzero" }] },
        constraints: { horizontal: "scale", vertical: "scale" },
      });
    }
    this.icons.push(c.id);
  }

  /** Vorberechnete Geometrie aller Ebenen unter einer Komponente (wie Figmas derivedSymbolData), Pfade relativ */
  expand(compId: NodeId, prefix: string[], out: InstanceOverride[], depth = 0) {
    if (depth > 6) return;
    for (const c of this.kids.get(compId) ?? []) {
      if (c.slotOf) continue;
      const path = [...prefix, c.id];
      const props: InstanceOverride["props"] = { transform: c.transform, size: c.size };
      if (c.derived?.fillGeometry) props.derived = { fillGeometry: c.derived.fillGeometry };
      out.push({ path, props });
      if (c.type === "instance" && c.component) this.expand(c.component.componentId, path, out, depth + 1);
      else this.expand(c.id, path, out, depth + 1);
    }
  }

  /** Instanz mit Überschreibungen und vorberechneter Geometrie */
  instance(parent: NodeId, compId: NodeId, x: number, y: number, extra: Partial<Node> = {}, overrides = 0, props?: Record<string, string | boolean>): Node {
    const comp = this.nodes[compId]!;
    const derived: InstanceOverride[] = [];
    this.expand(compId, [], derived);
    const ovs: InstanceOverride[] = [];
    // Überschreibungen: Texte (mit neuem Glyphensatz), Sichtbarkeit, Füllungen, Tausch verschachtelter Instanzen
    const texts = derived.filter((d) => this.nodes[d.path[d.path.length - 1]!]?.type === "text");
    const insts = derived.filter((d) => this.nodes[d.path[d.path.length - 1]!]?.type === "instance");
    for (let i = 0; i < overrides; i++) {
      const r = this.rnd();
      if (r < 0.45 && texts.length) {
        const t = this.pick(texts), node = this.nodes[t.path[t.path.length - 1]!]!;
        const chars = this.label(1, 4);
        ovs.push({ path: t.path, props: { text: { ...node.text!, characters: chars } } });
        t.props.derived = { ...t.props.derived, text: this.derivedText(chars, node.text!.style.fontSize, node.text!.style.fontWeight ?? 400) };
      } else if (r < 0.65 && derived.length) {
        ovs.push({ path: this.pick(derived).path, props: { visible: this.chance(0.5) } });
      } else if (r < 0.85 && derived.length) {
        ovs.push({ path: this.pick(derived).path, props: { fills: [this.solid()] } });
      } else if (insts.length) {
        const t = this.pick(insts);
        const node = this.nodes[t.path[t.path.length - 1]!]!;
        const cur = node.component!.componentId;
        // gleiche Art tauschen: Symbol gegen Symbol, Variante gegen Variante desselben Sets
        const set = this.nodes[cur]?.parentId ? this.nodes[this.nodes[cur]!.parentId!] : undefined;
        const target = set?.type === "component-set" ? this.variant(this.kids.get(set.id)!.map((k) => k.id)) : this.anyIcon();
        ovs.push({ path: t.path, props: { swapComponentId: target } });
      }
    }
    // wie Figma: nicht jede Ebene hat einen Eintrag; Texte mit eigenem Glyphensatz immer
    const kept = derived.filter((d) => d.props.derived?.text || this.chance(0.66));
    return this.add("instance", comp.name.split(",")[0]!, parent, {
      transform: this.at(x, y), size: comp.size, fills: comp.fills, stroke: comp.stroke, cornerRadius: comp.cornerRadius, autoLayout: comp.autoLayout, effects: comp.effects,
      component: { componentId: compId, overrides: ovs, ...(props ? { props } : {}) },
      derived: { instance: kept },
      ...extra,
    });
  }

  variantName(axes: [string, string[]][], k: number): string {
    const parts: string[] = [];
    let rest = k;
    for (const [a, vals] of axes) { parts.push(`${a}=${vals[rest % vals.length]}`); rest = Math.floor(rest / vals.length); }
    return parts.join(", ");
  }

  basicSet(parent: NodeId, x: number, y: number) {
    const name = `${this.pick(GRUNDBAUSTEINE)} ${this.basic.length + 1}`;
    const axes = ACHSEN.slice(0, this.int(2, 4));
    const total = axes.reduce((s, [, v]) => s * v.length, 1);
    const count = Math.min(total, this.int(6, 60));
    const set = this.add("component-set", name, parent, { transform: this.at(x, y), size: { x: 1200, y: 60 * count }, fills: [this.solid(false)], docs: { description: `${name}: ${this.label(3, 8)}. ${this.label(3, 8)}.` } });
    const props = { label: `Beschriftung#${set.id}`, show: `Symbol anzeigen#${set.id}`, icon: `Symbol#${set.id}` };
    this.scope = { icons: this.sample(this.icons, 4) };
    const defIcon = this.anyIcon();
    set.componentProps = [
      { id: props.label, name: "Beschriftung", type: "text", default: this.pick(VERBEN) },
      { id: props.show, name: "Symbol anzeigen", type: "boolean", default: true },
      { id: props.icon, name: "Symbol", type: "instance-swap", default: defIcon, preferred: [defIcon, this.anyIcon(), this.anyIcon()] },
    ] satisfies ComponentPropDef[];
    const avatar = name.startsWith("Avatar") && this.imageHashes.length;
    const variants: NodeId[] = [];
    for (let k = 0; k < count; k++) {
      const h = 32 + 8 * (k % 3);
      const v = this.add("component", this.variantName(axes, k), set.id, {
        transform: this.at(20, 20 + k * 60), size: { x: 160, y: h }, fills: [this.solid()], cornerRadius: this.int(0, 8),
        stroke: this.stroke(1, "inside"), autoLayout: this.autoLayout("horizontal", 8, this.int(4, 12)),
        effects: this.chance(0.3) ? [this.shadow()] : [],
        ...(this.numberVars.length ? { bindings: { radius: this.pick(this.numberVars), paddingLeft: this.pick(this.numberVars), spacing: this.pick(this.numberVars) } } : {}),
        ...(this.paintStyles.length && this.chance(0.5) ? { styleRefs: { fill: this.pick(this.paintStyles) } } : {}),
      });
      if (avatar) this.add("ellipse", "Bild", v.id, { transform: this.at(4, 4), size: { x: h - 8, y: h - 8 }, fills: [this.image()] });
      const ic = this.add("instance", "Symbol", v.id, {
        transform: this.at(8, (h - 24) / 2), size: { x: 24, y: 24 }, component: { componentId: defIcon, overrides: [] },
        propRefs: { visible: props.show, swap: props.icon }, layoutChild: { grow: 0, alignSelf: "auto", absolute: false },
      });
      const d: InstanceOverride[] = []; this.expand(defIcon, [], d); ic.derived = { instance: d };
      this.text(v.id, this.nodes[set.id]!.componentProps![0]!.default as string, 40, (h - 18) / 2, 14, k % 3 === 2 ? 600 : 400, { propRefs: { characters: props.label } });
      if (this.chance(0.4)) {
        const ch = this.add("instance", "Chevron", v.id, { transform: this.at(130, (h - 16) / 2), size: { x: 16, y: 16 }, component: { componentId: this.anyIcon(), overrides: [] } });
        const d2: InstanceOverride[] = []; this.expand(ch.component!.componentId, [], d2); ch.derived = { instance: d2 };
      }
      if (this.chance(0.3)) this.add("rectangle", "Fokusrahmen", v.id, { transform: this.at(-2, -2), size: { x: 164, y: h + 4 }, visible: k % 5 === 4, stroke: this.stroke(2, "outside"), layoutChild: { grow: 0, alignSelf: "auto", absolute: true } });
      variants.push(v.id);
    }
    this.basic.push({ set: set.id, variants, props });
  }

  compositeSet(parent: NodeId, x: number, y: number) {
    const name = `${this.pick(VERBUNDE)} ${this.composite.length + 1}`;
    const count = this.int(2, 8);
    const set = this.add("component-set", name, parent, { transform: this.at(x, y), size: { x: 2000, y: 500 * count }, docs: { description: `${name}: ${this.label(4, 10)}.`, links: ["https://example.org/doku"] } });
    const props = { title: `Titel#${set.id}`, slot: `Inhalt#${set.id}`, action: `Aktion#${set.id}`, footer: `Fußzeile#${set.id}` };
    this.scope = { icons: this.sample(this.icons, 4), basic: this.sample(this.basic, 3) };
    const button = this.anyBasic();
    set.componentProps = [
      { id: props.title, name: "Titel", type: "text", default: this.label(1, 3) },
      { id: props.slot, name: "Inhalt", type: "slot", default: "" },
      { id: props.action, name: "Aktion", type: "instance-swap", default: button.variants[0]!, preferred: button.variants.slice(0, 4) },
      { id: props.footer, name: "Fußzeile", type: "boolean", default: true },
    ] satisfies ComponentPropDef[];
    const variants: NodeId[] = [];
    for (let k = 0; k < count; k++) {
      const w = 360 + 40 * this.int(0, 10);
      const v = this.add("component", `Zustand=${["Standard", "Hervorgehoben", "Kompakt", "Leer", "Fehler", "Laden", "Ausgewählt", "Deaktiviert"][k]}`, set.id, {
        transform: this.at(20, 20 + k * 500), size: { x: w, y: 420 }, fills: [this.solid()], cornerRadius: 8, clipsContent: true,
        autoLayout: { ...this.autoLayout("vertical", 12, 16), primarySizing: "fixed", counterSizing: "fixed" }, effects: [this.shadow()],
        ...(this.effectStyles.length ? { styleRefs: { effect: this.pick(this.effectStyles) } } : {}),
      });
      if (this.imageHashes.length && this.chance(0.15)) this.add("rectangle", "Titelbild", v.id, { transform: this.at(0, 0), size: { x: w, y: 120 }, fills: [this.image()] });
      const head = this.add("frame", "Kopf", v.id, { transform: this.at(16, 16), size: { x: w - 32, y: 40 }, autoLayout: this.autoLayout("horizontal", 8, 0), layoutChild: { grow: 0, alignSelf: "stretch", absolute: false } });
      this.instance(head.id, this.anyIcon(), 0, 8);
      this.text(head.id, this.nodes[set.id]!.componentProps![0]!.default as string, 32, 8, 20, 700, { propRefs: { characters: props.title } });
      const b = this.anyBasic();
      this.instance(head.id, this.variant(b.variants), w - 200, 0, {}, this.int(0, 2), { [b.props.label]: this.pick(VERBEN) });
      const body = this.add("frame", "Inhalt", v.id, { transform: this.at(16, 72), size: { x: w - 32, y: 260 }, propRefs: { slot: props.slot }, autoLayout: this.autoLayout("vertical", 8, 0), layoutChild: { grow: 1, alignSelf: "stretch", absolute: false } });
      const rows = this.int(2, 6);
      for (let r = 0; r < rows; r++) {
        if (this.chance(0.6)) { const lb = this.anyBasic(); this.instance(body.id, this.variant(lb.variants), 0, r * 44, {}, this.int(0, 2), { [lb.props.label]: this.label(1, 3) }); }
        else this.text(body.id, this.label(3, 8), 0, r * 44, 14);
      }
      const foot = this.add("frame", "Fuß", v.id, { transform: this.at(16, 348), size: { x: w - 32, y: 48 }, autoLayout: this.autoLayout("horizontal", 8, 0), propRefs: { visible: props.footer }, layoutChild: { grow: 0, alignSelf: "stretch", absolute: false } });
      for (let i = 0, n = this.int(1, 3); i < n; i++) {
        const fb = i === 0 ? button : this.anyBasic();
        const inst = this.instance(foot.id, fb.variants[0]!, i * 140, 0, {}, this.int(0, 1), { [fb.props.label]: this.pick(VERBEN) });
        if (i === 0) inst.propRefs = { swap: props.action };
      }
      variants.push(v.id);
    }
    this.composite.push({ set: set.id, variants, props });
  }

  pattern(parent: NodeId, x: number, y: number) {
    const name = `Muster/${this.pick(MUSTER)} ${this.patterns.length + 1}`;
    const c = this.add("component", name, parent, { transform: this.at(x, y), size: { x: 1440, y: 960 }, fills: [this.solid()], autoLayout: { ...this.autoLayout("vertical", 24, 32), primarySizing: "fixed", counterSizing: "fixed" } });
    this.scope = { composite: this.sample(this.composite, 3) };
    const n = this.int(2, 5);
    for (let i = 0; i < n; i++) {
      const comp = this.anyComposite();
      this.instance(c.id, this.variant(comp.variants), 32, 32 + i * 440, {}, this.int(1, 4), { [comp.props.title]: this.label(1, 3) });
    }
    this.patterns.push(c.id);
  }

  // ---------- Musterseiten ----------

  screen(page: NodeId, k: number, budget: number) {
    const col = k % 8, row = Math.floor(k / 8);
    const f = this.add("frame", `${this.pick(MUSTER)} ${k + 1}`, page, {
      transform: this.at(col * 1600, row * 1200), size: { x: 1440, y: 1024 }, fills: [this.solid()], clipsContent: true,
      autoLayout: { ...this.autoLayout("vertical", 16, 24), primarySizing: "fixed", counterSizing: "fixed" },
      ...(this.chance(0.2) ? { variableModes: { [this.semColl]: this.darkMode } } : {}),
    });
    const start = this.count;
    this.text(f.id, `${this.label(1, 3)} – ${this.label(2, 4)}`, 24, 24, 28, 700);
    let y = 80;
    while (this.count - start < budget) {
      const r = this.rnd();
      if (r < 0.06 && this.scope.patterns?.length) {
        this.instance(f.id, this.pick(this.scope.patterns!), 24, y, {}, this.int(2, 6)); y += 960;
      } else if (r < 0.45 && this.composite.length) {
        const comp = this.anyComposite();
        const inst = this.instance(f.id, this.variant(comp.variants), 24, y, {}, this.int(1, 6), { [comp.props.title]: this.label(1, 3), ...(this.chance(0.3) ? { [comp.props.action]: this.variant(this.anyBasic().variants) } : {}) });
        // Slot-Inhalt der Instanz
        if (this.chance(0.4)) for (let i = 0, n = this.int(1, 4); i < n; i++) {
          if (this.chance(0.5)) this.text(inst.id, this.label(4, 10), 0, i * 24, 14, 400, { slotOf: comp.props.slot });
          else { const b = this.anyBasic(); this.instance(inst.id, this.variant(b.variants), 0, i * 44, { slotOf: comp.props.slot }, this.int(0, 2), { [b.props.label]: this.label(1, 2) }); }
        }
        y += 440;
      } else if (r < 0.8) {
        const b = this.anyBasic();
        this.instance(f.id, this.variant(b.variants), 24 + this.int(0, 1200), y, {}, this.int(0, 3), { [b.props.label]: this.label(1, 3), ...(this.chance(0.3) ? { [b.props.show]: false } : {}) });
        y += 48;
      } else if (r < 0.92) {
        this.text(f.id, this.label(4, 14), 24, y, this.pick([12, 14, 16]), 400); y += 24;
      } else {
        const g = this.add("frame", "Bereich", f.id, { transform: this.at(24, y), size: { x: 600, y: 200 }, fills: [this.chance(0.15) && this.imageHashes.length ? this.image() : this.solid()], cornerRadius: 4 });
        for (let i = 0, n = this.int(1, 4); i < n; i++) this.add("rectangle", `Fläche ${i + 1}`, g.id, { transform: this.at(i * 140, 20), size: { x: 120, y: 120 }, fills: [this.solid()] });
        y += 220;
      }
    }
    // sehr großer Bildschirm (`bigScreen`): links neben dem Raster, so hoch wie sein Inhalt
    if (budget > 1000) { f.transform = this.at(-1700, 0); f.size = { x: f.size.x, y: Math.max(f.size.y, y + 40) }; }
    // Prototyp: zurück zum vorigen Bildschirm der Seite
    const prev = this.kids.get(page)?.at(-2);
    if (prev) f.prototype = { interactions: [{ trigger: "click", actions: [{ type: "navigate", target: prev.id, transition: { type: "dissolve", duration: 0.3 } }] }] };
  }
}

/** Kleines, gültiges PNG (RGB, Verlauf mit Rauschen) */
function makePng(w: number, h: number, rnd: () => number): Uint8Array {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  const [r0, g0, b0] = [rnd() * 255, rnd() * 255, rnd() * 255];
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = (r0 + x * 3) & 255; raw[o + 1] = (g0 + y * 3) & 255; raw[o + 2] = (b0 + rnd() * 40) & 255;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Synthetischer Testkörper (siehe Dateikopf) */
export function generateBigfile(opts: BigfileOptions = {}): Bigfile {
  const N = Math.max(500, Math.round(opts.nodes ?? 100_000));
  const scale = N / 100_000;
  const g = new Generator(opts.seed ?? 1);
  g.phrasePool = Math.max(30, Math.round(700 * scale));
  const name = opts.name ?? `Synthetische Bibliothek ${Math.round(N / 1000)}k`;
  g.tokens(Math.max(40, Math.round(2500 * scale)), Math.max(12, Math.round(325 * scale)), Math.max(3, Math.round(100 * scale)));

  const root = g.add("document", name, null, { id: "0:0", position: "a", size: { x: 0, y: 0 } });
  const nPages = opts.pages ?? Math.min(50, Math.max(3, Math.round(N / 2000)));
  // Musterseiten zuerst (eine kleine Titelseite öffnet als erste), die interne Bibliotheksseite zuletzt (wie Figmas „Internal Only Canvas“)
  const pages: Node[] = [];
  const PAGE_NAMES = ["Titelseite", "Spielwiese", "Entwurf", "Arbeitsstand", "Vorlagen"];
  for (let i = 0; i < nPages; i++) {
    g.setSession(10 + i);
    pages.push(g.add("page", i < PAGE_NAMES.length ? PAGE_NAMES[i]! : `Muster ${i + 1 - PAGE_NAMES.length}: ${g.pick(MUSTER)}`, root.id, { size: { x: 0, y: 0 }, background: { r: 0.96, g: 0.96, b: 0.96, a: 1 } }));
  }
  g.setSession(1);
  const lib = g.add("page", "Interne Bibliothek", root.id, { internal: true, size: { x: 0, y: 0 }, background: { r: 0.96, g: 0.96, b: 0.96, a: 1 } });

  // Bibliothek: Symbole ≈ 15 %, Grundbausteine ≈ 33 %, Verbunde ≈ 15 %, Muster ≈ 7 % der Knoten
  const internal = N * (opts.internalShare ?? 0.7);
  const goal = (share: number) => g.count + (N * share * internal) / (N * 0.7);
  let x = 0;
  for (const end = goal(0.15); g.count < end || g.icons.length < 5;) { g.icon(lib.id, (g.icons.length % 100) * 40, Math.floor(g.icons.length / 100) * 40); }
  x = 5000;
  for (const end = goal(0.33); g.count < end || g.basic.length < 3;) g.basicSet(lib.id, x + (g.basic.length % 20) * 1300, Math.floor(g.basic.length / 20) * 4000);
  x = 40000;
  for (const end = goal(0.15); g.count < end || g.composite.length < 2;) g.compositeSet(lib.id, x + (g.composite.length % 20) * 2100, Math.floor(g.composite.length / 20) * 4500);
  x = 90000;
  const internalEnd = 2 + nPages + internal;
  while (g.count < internalEnd || g.patterns.length < 1) g.pattern(lib.id, x + (g.patterns.length % 20) * 1500, Math.floor(g.patterns.length / 20) * 1000);

  // Musterseiten: wenige große (Spielwiese, Entwurf, …), viele kleine
  const weights = pages.map((_, i) => [0.2, 8, 5, 4, 3][i] ?? 0.35);
  const sum = weights.reduce((s, w) => s + w, 0);
  const rest = Math.max(0, N - g.count);
  pages.forEach((p, i) => {
    g.setSession(10 + i);
    const big = [undefined, 12, 8, 6, 5][i];
    g.scope = {
      composite: g.sample(g.composite, big ?? g.int(1, 3)), basic: g.sample(g.basic, big ? big + 4 : g.int(3, 6)), icons: g.sample(g.icons, 8),
      patterns: big ? g.sample(g.patterns, 2) : g.chance(0.2) ? g.sample(g.patterns, 1) : [],
    };
    const pageBudget = Math.max(5, Math.round((rest * weights[i]!) / sum));
    const end = g.count + pageBudget;
    for (let k = 0; g.count < end; k++) g.screen(p.id, k, Math.min(end - g.count, i === 1 && k === 0 && opts.bigScreen ? opts.bigScreen : g.int(40, 160)));
  });

  g.scope = {};
  const doc: MoqliDocument = {
    modelVersion: MODEL_VERSION, name, rootId: root.id, nodes: g.nodes, paths: g.paths, variables: g.variables,
    variableCollections: g.collections, styles: g.styles, assets: g.assets,
  };
  return { doc, images: g.images };
}

/** Client-Form wie der Server sie speichert (`clientDocumentGz`): gzip, Glyphen gepackt */
export function clientGz(doc: MoqliDocument): Uint8Array {
  return gzipSync(JSON.stringify(packGlyphs(doc)));
}

/** `.moqli`-Datei (siehe apps/server/src/moqli-file.ts): Dokument, Client-Dokument, Bilder; ohne Quell-.fig */
export function moqliFile(b: Bigfile): Uint8Array {
  const { doc } = b;
  const children = new Map<NodeId, number>();
  const pageOf = (id: NodeId): NodeId | undefined => {
    let n = doc.nodes[id];
    while (n && n.parentId && doc.nodes[n.parentId]?.type !== "document") n = doc.nodes[n.parentId];
    return n?.type === "page" ? n.id : n?.parentId && doc.nodes[n.parentId]?.type === "document" ? n.id : undefined;
  };
  for (const n of Object.values(doc.nodes)) {
    if (n.type === "page" || n.type === "document") continue;
    const p = pageOf(n.id);
    if (p) children.set(p, (children.get(p) ?? 0) + 1);
  }
  const pages = Object.values(doc.nodes).filter((n) => n.type === "page" && n.parentId === doc.rootId).sort((a, b) => (a.position < b.position ? -1 : 1))
    .map((p) => ({ id: p.id, name: p.name, internal: !!p.internal, nodeCount: children.get(p.id) ?? 0 }));
  const manifest = {
    format: "moqli-file", version: 1, exportedAt: "2026-01-01T00:00:00.000Z",
    file: {
      name: doc.name, source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 }, pages,
      stats: { nodes: Object.keys(doc.nodes).length, pages: pages.length, variables: Object.keys(doc.variables).length, images: Object.keys(doc.assets).length },
    },
    comments: [],
  };
  const mtime = new Date("2026-01-01T00:00:00Z");
  // moqli.json zuerst: daran erkennt der Server das Format (isMoqliFile)
  const zip: Zippable = {
    "moqli.json": [strToU8(JSON.stringify(manifest, null, 2)), { mtime }],
    "source.fig": [new Uint8Array(), { level: 0, mtime }],
    "document.json.gz": [new Uint8Array(gzipSync(JSON.stringify(doc))), { level: 0, mtime }],
    "document.client.json.gz": [clientGz(doc), { level: 0, mtime }],
    "report.json": [strToU8("{}"), { mtime }],
  };
  for (const [h, bytes] of b.images) zip[`assets/${h}`] = [bytes, { level: 0, mtime }];
  return zipSync(zip, { level: 6 });
}

// ---------- Kommandozeile ----------

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

if (process.argv[1]?.endsWith("generate.ts")) {
  const nodes = Number(arg("--knoten") ?? 100_000), seed = Number(arg("--seed") ?? 1);
  const out = arg("--aus") ?? `out/bigfile/synth-${Math.round(nodes / 1000)}k`;
  const t0 = performance.now();
  const b = generateBigfile({ nodes, seed });
  const t1 = performance.now();
  mkdirSync(dirname(out), { recursive: true });
  const gz = clientGz(b.doc);
  writeFileSync(`${out}.json.gz`, gz);
  const moqli = moqliFile(b);
  writeFileSync(`${out}.moqli`, moqli);
  const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
  console.log(`${Object.keys(b.doc.nodes).length} Knoten in ${((t1 - t0) / 1000).toFixed(1)} s erzeugt (Seed ${seed})`);
  console.log(`${out}.json.gz  ${mb(gz.length)}`);
  console.log(`${out}.moqli    ${mb(moqli.length)}`);
}
