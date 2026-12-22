/**
 * Kontrastprüfung für Texte (WCAG 2.2, 1.4.3/1.4.6) mit APCA-Wert als Zusatzinformation.
 *
 * Der Hintergrund eines Textes wird aus dem Design abgeleitet: Alle vorher gezeichneten Ebenen,
 * deren Fläche den Text vollständig überdeckt, werden mit ihren Deckkräften übereinandergelegt
 * (Ausgangspunkt: Seitenhintergrund bzw. `backdrop`). Verläufe gehen mit ihrer Durchschnittsfarbe
 * ein, Bilder und nur teilweise überdeckende Ebenen machen das Ergebnis „unsicher“.
 */
import type { Color, Matrix, MoqliDocument, Node, Paint, ResolvedNode } from "@moqli/model";
import { multiply } from "@moqli/model";

export interface ContrastResult {
  address: string;
  name: string;
  text: string;
  foreground: Color;
  background: Color;
  /** Kontrastverhältnis 1…21 */
  ratio: number;
  /** APCA Lc (−108…106), informativ */
  apca: number;
  fontSize: number;
  fontWeight: number;
  /** Großer Text nach WCAG: ≥ 24 px oder ≥ 18,66 px fett */
  large: boolean;
  /** "AAA" | "AA" | "fail" – gemessen an der für die Textgröße geltenden Schwelle */
  level: "AAA" | "AA" | "fail";
  /** Mindestwert für AA (4,5 bzw. 3) */
  required: number;
  /** Adresse der obersten Hintergrundebene oder "backdrop" */
  backgroundFrom: string;
  /** Gründe, warum der Wert ungenau sein kann */
  uncertain?: string[];
  /** Begrenzungsrahmen relativ zum geprüften Wurzelknoten */
  bounds: { x: number; y: number; w: number; h: number };
}

const WHITE: Color = { r: 1, g: 1, b: 1, a: 1 };

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** Relative Luminanz nach WCAG. */
export function luminance(c: Color): number {
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

export function contrastRatio(a: Color, b: Color): number {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** APCA-W3 0.0.98G (Lc). Positiv: dunkler Text auf hellem Grund, negativ: umgekehrt. */
export function apcaContrast(text: Color, bg: Color): number {
  const y = (c: Color) => {
    const v = 0.2126729 * c.r ** 2.4 + 0.7151522 * c.g ** 2.4 + 0.072175 * c.b ** 2.4;
    return v < 0.022 ? v + (0.022 - v) ** 1.414 : v;
  };
  const yt = y(text), yb = y(bg);
  if (Math.abs(yb - yt) < 0.0005) return 0;
  if (yb > yt) {
    const s = (yb ** 0.56 - yt ** 0.57) * 1.14;
    return s < 0.1 ? 0 : (s - 0.027) * 100;
  }
  const s = (yb ** 0.65 - yt ** 0.62) * 1.14;
  return s > -0.1 ? 0 : (s + 0.027) * 100;
}

/** Legt `top` mit Deckkraft `alpha` über die deckende Farbe `under`. */
export function over(top: Color, alpha: number, under: Color): Color {
  const a = Math.max(0, Math.min(1, alpha));
  return { r: top.r * a + under.r * (1 - a), g: top.g * a + under.g * (1 - a), b: top.b * a + under.b * (1 - a), a: 1 };
}

/** Durchschnittsfarbe einer Füllung (Verläufe gemittelt), undefined für Bilder. */
function paintColor(p: Paint): { color: Color; alpha: number; approx?: string } | undefined {
  if (!p.visible) return undefined;
  if (p.type === "solid") return { color: p.color, alpha: p.opacity * p.color.a };
  if (p.type === "image" || p.type === "pattern") return undefined;
  if (!p.stops.length) return undefined;
  const n = p.stops.length;
  const sum = p.stops.reduce((s, x) => ({ r: s.r + x.color.r / n, g: s.g + x.color.g / n, b: s.b + x.color.b / n, a: s.a + x.color.a / n }), { r: 0, g: 0, b: 0, a: 0 });
  return { color: { ...sum, a: 1 }, alpha: p.opacity * sum.a, approx: "Verlauf im Hintergrund (Durchschnittsfarbe)" };
}

/** Füllungen eines Knotens über eine Farbe legen (Figma: letzte Füllung liegt oben). */
function composite(fills: Paint[], opacity: number, under: Color, notes: Set<string>): Color {
  let c = under;
  for (const p of fills) {
    if (!p.visible) continue;
    if (p.type === "image") { notes.add("Bild im Hintergrund"); continue; }
    if (p.type === "pattern") { notes.add("Muster im Hintergrund"); continue; }
    const pc = paintColor(p);
    if (!pc) continue;
    if (pc.approx) notes.add(pc.approx);
    c = over(pc.color, pc.alpha * opacity, c);
  }
  return c;
}

type Box = { x: number; y: number; w: number; h: number };

function boundsOf(m: Matrix, size: { x: number; y: number }): Box {
  const pts = [[0, 0], [size.x, 0], [0, size.y], [size.x, size.y]].map(([x, y]) => [m[0] * x! + m[2] * y! + m[4], m[1] * x! + m[3] * y! + m[5]] as const);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

const EPS = 0.5;
const contains = (a: Box, b: Box) => a.x <= b.x + EPS && a.y <= b.y + EPS && a.x + a.w >= b.x + b.w - EPS && a.y + a.h >= b.y + b.h - EPS;
const intersects = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const SHAPES = new Set<Node["type"]>(["frame", "section", "rectangle", "component", "component-set", "instance", "ellipse", "polygon", "star", "vector", "boolean"]);

interface Layer { box: Box; fills: Paint[]; opacity: number; address: string; partial: boolean }

export interface ContrastOptions {
  /** Deckende Farbe hinter dem Wurzelknoten (Seitenhintergrund, Elternfüllungen). Standard: Weiß. */
  backdrop?: Color;
  /** Nur Texte unterhalb dieser Schwelle (AA) liefern */
  onlyFailing?: boolean;
}

/** Hintergrund hinter einer Fläche: deckende Farbe, Herkunft und Hinweise auf Näherungen */
interface Behind { bg: Color; from: string; notes: Set<string> }

/**
 * Flächen bisher, räumlich nach Rasterzellen geordnet (Strang AI): Die Suche nach Flächen hinter einer Ebene lief über
 * alle bisherigen Flächen – bei einem Frame mit 8.000 Ebenen (≈ 48.000 aufgelöst) Sekunden je Prüfung, also je
 * Änderung im Inspektor. Jetzt nur Flächen aus Zellen, die die Ebene berührt (in Zeichenreihenfolge, gleiche Ergebnisse).
 * Sehr große Flächen (viele Zellen) liegen in einer eigenen Liste, die immer geprüft wird.
 */
export class LayerIndex {
  static CELL = 256;
  static readonly MAX_CELLS = 256;
  readonly list: Layer[] = [];
  private readonly cells = new Map<number, number[]>();
  private readonly big: number[] = [];
  private span(b: Box, pad: number) {
    const c = LayerIndex.CELL;
    return { x0: Math.floor((b.x - pad) / c), y0: Math.floor((b.y - pad) / c), x1: Math.floor((b.x + b.w + pad) / c), y1: Math.floor((b.y + b.h + pad) / c) };
  }
  // Zellschlüssel: x und y in je 2^21 Zellen (±268 Mio. Einheiten)
  private static key = (x: number, y: number) => (x + 1048576) * 2097152 + (y + 1048576);
  add(l: Layer): void {
    const i = this.list.length;
    this.list.push(l);
    const s = this.span(l.box, 0);
    if (!Number.isFinite(s.x0 + s.y0 + s.x1 + s.y1) || (s.x1 - s.x0 + 1) * (s.y1 - s.y0 + 1) > LayerIndex.MAX_CELLS) { this.big.push(i); return; }
    for (let x = s.x0; x <= s.x1; x++) for (let y = s.y0; y <= s.y1; y++) {
      const k = LayerIndex.key(x, y);
      const cell = this.cells.get(k);
      if (cell) cell.push(i); else this.cells.set(k, [i]);
    }
  }
  /** Flächen, die `b` berühren könnten (Obermenge von „enthält“ und „schneidet“), in Zeichenreihenfolge */
  near(b: Box): Layer[] {
    const s = this.span(b, EPS + 1);
    const found = new Set<number>(this.big);
    if (!Number.isFinite(s.x0 + s.y0 + s.x1 + s.y1) || (s.x1 - s.x0 + 1) * (s.y1 - s.y0 + 1) > 4 * LayerIndex.MAX_CELLS) return this.list;
    for (let x = s.x0; x <= s.x1; x++) for (let y = s.y0; y <= s.y1; y++) for (const i of this.cells.get(LayerIndex.key(x, y)) ?? []) found.add(i);
    return [...found].sort((p, q) => p - q).map((i) => this.list[i]!);
  }
}

/**
 * Durchläuft den Teilbaum in Zeichenreihenfolge und merkt sich die Flächen (Füllungen) bisher. `visit` bekommt je
 * Knoten Lage, Deckkraft und den Hintergrund dahinter (ohne die eigene Füllung); `true` überspringt die Kinder.
 */
function* walkBackdrop(tree: ResolvedNode, backdrop: Color, visit: (r: ResolvedNode, box: Box, opacity: number, behind: (what?: string) => Behind) => boolean | void): Generator<void, void> {
  const layers = new LayerIndex();
  // eigener Stapel statt Rekursion (Strang AL): gleiche Reihenfolge, aber unterbrechbar
  const stack: { r: ResolvedNode; m: Matrix; opacity: number; clip: Box | undefined; isRoot: boolean }[] = [{ r: tree, m: [1, 0, 0, 1, 0, 0], opacity: 1, clip: undefined, isRoot: true }];
  let count = 0;
  while (stack.length) {
    if (++count % STEP_NODES === 0) yield;
    const { r, m, opacity, clip, isRoot } = stack.pop()!;
    const n = r.node;
    if (!n.visible) continue;
    const world = isRoot ? ([1, 0, 0, 1, 0, 0] as Matrix) : multiply(m, n.transform);
    const op = opacity * n.opacity;
    const box = boundsOf(world, n.size);
    if (clip && !intersects(clip, box)) continue;
    const behind = (what = "der Ebene"): Behind => {
      const notes = new Set<string>();
      let bg = backdrop;
      let from = "backdrop";
      for (const l of layers.near(box)) {
        if (contains(l.box, box)) {
          if (l.partial) notes.add("Hintergrundform ist keine volle Rechteckfläche");
          const before = bg;
          bg = composite(l.fills, l.opacity, bg, notes);
          if (before !== bg) from = l.address;
        } else if (intersects(l.box, box) && l.fills.some((p) => p.visible)) {
          notes.add(`Hintergrund nur teilweise hinter ${what}`);
        }
      }
      if (from === "backdrop") notes.add("keine Hintergrundfläche im Frame – Farbe dahinter (Seite oder Elternebene) angenommen");
      return { bg, from, notes };
    };
    if (visit(r, box, op, behind)) continue;
    if (SHAPES.has(n.type) && n.fills.some((p) => p.visible) && !n.isMask) {
      layers.add({ box, fills: n.fills, opacity: op, address: r.address, partial: n.type !== "frame" && n.type !== "rectangle" && n.type !== "section" && n.type !== "component" && n.type !== "instance" && n.type !== "component-set" });
    }
    const nextClip = n.clipsContent ? box : clip;
    for (let i = r.children.length - 1; i >= 0; i--) stack.push({ r: r.children[i]!, m: world, opacity: op, clip: nextClip, isRoot: false });
  }
}

/** Knoten je Schritt der unterbrechbaren Prüfungen (Strang AL) */
const STEP_NODES = 256;

/** Führt eine Schrittfolge ohne Unterbrechung zu Ende */
export function runSteps<T>(g: Generator<void, T>): T {
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}

/**
 * Prüft alle sichtbaren Texte im aufgelösten Teilbaum. Koordinaten sind relativ zum Wurzelknoten.
 */
export function checkContrast(tree: ResolvedNode, opts: ContrastOptions = {}): ContrastResult[] {
  return runSteps(contrastSteps(tree, opts));
}

function* contrastSteps(tree: ResolvedNode, opts: ContrastOptions): Generator<void, ContrastResult[]> {
  const out: ContrastResult[] = [];
  yield* walkBackdrop(tree, opts.backdrop ?? WHITE, (r, box, op, behind) => {
    const n = r.node;
    if (!(n.type === "text" && n.text && n.text.characters.trim())) return;
    const { bg, from, notes } = behind("dem Text");
    const fg = composite(n.fills, op, bg, notes);
    if (n.fills.some((p) => p.visible && p.type !== "solid")) notes.add("Text mit Verlauf oder Bild");
    if (n.fills.some((p) => p.visible)) {
      const size = n.text.style.fontSize;
      const weight = n.text.style.fontWeight ?? (/bold|black|heavy/i.test(n.text.style.fontStyle) ? 700 : 400);
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      const ratio = contrastRatio(fg, bg);
      const required = large ? 3 : 4.5;
      const level = ratio >= (large ? 4.5 : 7) ? "AAA" : ratio >= required ? "AA" : "fail";
      if (!opts.onlyFailing || level === "fail") {
        out.push({
          address: r.address, name: n.name, text: n.text.characters.slice(0, 80),
          foreground: fg, background: bg, ratio: Math.round(ratio * 100) / 100, apca: Math.round(apcaContrast(fg, bg) * 10) / 10,
          fontSize: size, fontWeight: weight, large, level, required, backgroundFrom: from,
          ...(notes.size ? { uncertain: [...notes] } : {}), bounds: box,
        });
      }
    }
    return true;
  });
  return out;
}

// ---------- Nicht-Text-Kontrast (WCAG 1.4.11) ----------

/** Was geprüft wird: Rand eines Eingabeelements (samt seiner Teile) oder Grafiken (Icon, annotiertes Bild) */
export interface NonTextOwner { kind: "boundary" | "graphic"; name: string; /** Rolle annotiert (nicht aus dem Namen erraten) */ annotated?: boolean }

export interface NonTextResult {
  address: string; name: string; kind: NonTextOwner["kind"];
  /** bester Kontrast eines Randes, einer Fläche oder einer Grafik gegen den Hintergrund; undefined = nichts Sichtbares */
  ratio: number | undefined;
  annotated?: boolean;
  color?: Color; background: Color; uncertain?: string[]; bounds: Box;
}

const visibleStroke = (n: Node) => !!n.stroke && n.stroke.weight >= 0.5 && n.stroke.paints.some((p) => p.visible);
/** Sichtbare Farbe (Fläche ohne Bild oder Kontur): Teil eines Randes oder einer Grafik */
const inked = (n: Node) => n.type !== "text" && (n.fills.some((p) => p.visible && p.type !== "image") || visibleStroke(n));

/**
 * Nicht-Text-Kontrast: Eingabeelemente brauchen einen Rand oder eine Fläche, die sich mit 3 : 1 von der Umgebung
 * (Hintergrund hinter dem Element) abhebt; Grafiken (Icons in Schaltflächen ohne Text, als Bild annotiert) gegen
 * den Hintergrund direkt dahinter. Ein Element besteht, wenn einer seiner Teile genügt.
 * `owners`: geprüfte Elemente; `parts`: Adresse eines Teils → Element (ein Eingabeelement ist selbst immer Teil).
 */
export function checkNonTextContrast(tree: ResolvedNode, owners: Map<string, NonTextOwner>, parts: Map<string, string>, opts: { backdrop?: Color } = {}): NonTextResult[] {
  return runSteps(nonTextSteps(tree, owners, parts, opts));
}

function* nonTextSteps(tree: ResolvedNode, owners: Map<string, NonTextOwner>, parts: Map<string, string>, opts: { backdrop?: Color }): Generator<void, NonTextResult[]> {
  interface Seen { box: Box; bg: Color; colors: Color[]; notes: Set<string> }
  const seen = new Map<string, Seen>();
  yield* walkBackdrop(tree, opts.backdrop ?? WHITE, (r, box, op, behind) => {
    if (!owners.has(r.address) && !parts.has(r.address)) return;
    const n = r.node;
    const b = behind();
    const colors: Color[] = [];
    if (n.fills.some((p) => p.visible) && n.type !== "text") {
      if (n.fills.some((p) => p.visible && p.type !== "solid")) b.notes.add("Fläche mit Verlauf oder Bild");
      colors.push(composite(n.fills, op, b.bg, b.notes));
    }
    if (visibleStroke(n)) colors.push(composite(n.stroke!.paints, op, b.bg, b.notes));
    seen.set(r.address, { box, bg: b.bg, colors, notes: b.notes });
  });
  // Teile je Element einmal gruppiert (vorher je Element über alle Teile: quadratisch in der Zahl der Bedienelemente)
  const partsOf = new Map<string, string[]>();
  for (const [a, owner] of parts) { const l = partsOf.get(owner); if (l) l.push(a); else partsOf.set(owner, [a]); }
  const out: NonTextResult[] = [];
  for (const [address, o] of owners) {
    const own = seen.get(address);
    if (!own) continue;
    const mine = [...(o.kind === "boundary" ? [address] : []), ...(partsOf.get(address) ?? [])];
    let best: { ratio: number; color: Color; notes: Set<string> } | undefined;
    for (const a of mine) {
      const p = seen.get(a);
      if (!p) continue;
      const against = o.kind === "boundary" ? own.bg : p.bg;
      for (const c of p.colors) {
        const ratio = contrastRatio(c, against);
        if (!best || ratio > best.ratio) best = { ratio, color: c, notes: p.notes };
      }
    }
    const notes = new Set([...own.notes, ...(best?.notes ?? [])]);
    out.push({ address, name: o.name, kind: o.kind, ...(o.annotated ? { annotated: true } : {}), ratio: best ? Math.round(best.ratio * 100) / 100 : undefined, ...(best ? { color: best.color } : {}), background: own.bg, ...(notes.size ? { uncertain: [...notes] } : {}), bounds: own.box });
  }
  return out;
}

/** Deckende Farbe hinter einem echten Knoten: Seitenhintergrund plus Füllungen der Vorfahren. */
export function backdropOf(doc: MoqliDocument, nodeId: string): Color {
  const chain: Node[] = [];
  let cur = doc.nodes[doc.nodes[nodeId]?.parentId ?? ""];
  for (let i = 0; cur && i < 1000; i++) {
    chain.unshift(cur);
    if (cur.type === "page") break;
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
  }
  let c = WHITE;
  const notes = new Set<string>();
  for (const n of chain) {
    if (n.type === "page") { if (n.background) c = over(n.background, n.background.a, c); continue; }
    c = composite(n.fills, n.opacity, c, notes);
  }
  return c;
}

// ---------- Barrierefreiheits-Annotationen ----------

/** Rollen, die im Design annotiert werden können (Auswahl aus WAI-ARIA 1.2). */
export const A11Y_ROLES = [
  "button", "link", "heading", "img", "textbox", "searchbox", "checkbox", "radio", "switch", "combobox", "slider",
  "tab", "tablist", "tabpanel", "dialog", "alert", "status", "list", "listitem", "menu", "menuitem",
  "navigation", "main", "banner", "contentinfo", "complementary", "region", "search", "form", "none",
] as const;
export type A11yRole = (typeof A11Y_ROLES)[number];

export interface A11yAnnotation {
  role?: A11yRole | undefined;
  /** Zugänglicher Name (aria-label bzw. Alternativtext) */
  label?: string | undefined;
  /** Zusätzliche Beschreibung (aria-description) */
  description?: string | undefined;
  /** Überschriftenebene 1–6 (nur Rolle heading) */
  level?: number | undefined;
  /** Position in der Fokusreihenfolge (1 = zuerst) */
  order?: number | undefined;
  /** Rein dekorativ: für assistive Technik ausblenden */
  decorative?: boolean | undefined;
  /** Hinweis an die Entwicklung, z. B. Tastaturverhalten */
  note?: string | undefined;
}

const NATIVE: Partial<Record<A11yRole, string>> = {
  button: "button", link: "a", navigation: "nav", main: "main", banner: "header", contentinfo: "footer",
  complementary: "aside", region: "section", form: "form", list: "ul", listitem: "li", dialog: "dialog",
};
const FOCUSABLE = new Set<A11yRole>(["button", "link", "textbox", "searchbox", "checkbox", "radio", "switch", "combobox", "slider", "tab", "menuitem"]);

const attr = (s: string) => s.replace(/"/g, "&quot;");

/** HTML-Element und zusätzliche JSX-Attribute für eine Annotation. */
export function a11yJsx(a: A11yAnnotation | undefined, fallbackTag: string): { tag: string; attrs: string } {
  if (!a) return { tag: fallbackTag, attrs: "" };
  if (a.decorative) return { tag: fallbackTag, attrs: ' aria-hidden="true"' };
  const out: string[] = [];
  let tag = fallbackTag;
  if (a.role === "heading") tag = `h${Math.min(6, Math.max(1, a.level ?? 2))}`;
  else if (a.role && NATIVE[a.role]) tag = NATIVE[a.role]!;
  else if (a.role) out.push(`role="${a.role}"`);
  if (tag === "button") out.unshift('type="button"');
  if (tag === "a") out.unshift('href="#"');
  if (a.label) out.push(`aria-label="${attr(a.label)}"`);
  if (a.description) out.push(`aria-description="${attr(a.description)}"`);
  // Eigene Rollen ohne natives Element brauchen tabIndex; die Reihenfolge ergibt sich aus der DOM-Reihenfolge
  if (a.role && FOCUSABLE.has(a.role) && !NATIVE[a.role]) out.push("tabIndex={0}");
  if (a.order !== undefined) out.push(`data-focus-order="${a.order}"`);
  return { tag, attrs: out.length ? ` ${out.join(" ")}` : "" };
}

// ---------- Prüfer ----------

export type A11yRule = "contrast" | "non-text-contrast" | "target-size" | "missing-name" | "missing-alt" | "heading-order" | "focus-order";

export interface A11yIssue {
  rule: A11yRule;
  severity: "error" | "warning" | "info";
  address: string;
  name: string;
  message: string;
  /** WCAG-Erfolgskriterium */
  wcag?: string;
  bounds: Box;
}

export interface FocusStop { address: string; name: string; order: number; annotated: boolean; bounds: Box }

export interface A11yReport {
  issues: A11yIssue[]; focus: FocusStop[]; contrast: ContrastResult[];
  /** Nicht-Text-Kontrast (1.4.11) der Eingabeelemente und Grafiken */
  nonText: NonTextResult[];
  /** Instanzen aus Bibliotheken, deren Zielgröße und Innenleben nicht geprüft wurden (gehören der Bibliothek) */
  libraryInstances: number;
  /** Modaler Zustand: Ebene über einem Scrim (bzw. annotiert als dialog); alles darunter ist inert und fehlt in der Fokusreihenfolge */
  modal?: { address: string; name: string; inert: number };
}

/**
 * Modaler Zustand eines Bildschirms: das oberste direkte Kind, das fast die ganze Fläche mit halbtransparenter Farbe
 * abdeckt (Scrim, ohne Text), oder ein als `dialog` annotiertes direktes Kind. Alles darunter (in der Ebenenfolge davor)
 * ist für Tastatur und Screenreader inert, wie bei `<dialog>` mit showModal().
 */
function modalLayer(tree: ResolvedNode, ann: Record<string, A11yAnnotation>): { below: ResolvedNode[]; dialog: ResolvedNode } | undefined {
  const kids = tree.children.filter((c) => c.node.visible);
  const area = tree.node.size.x * tree.node.size.y;
  const translucent = (n: Node) => n.opacity < 1 || n.fills.some((f) => f.visible && f.type === "solid" && f.color.a * f.opacity < 1 && f.color.a * f.opacity > 0);
  const isScrim = (r: ResolvedNode) => {
    const n = r.node;
    if (n.type !== "rectangle" && n.type !== "frame") return false;
    if (n.size.x * n.size.y < 0.9 * area || !translucent(n)) return false;
    const hasText = (x: ResolvedNode): boolean => x.node.type === "text" || x.children.some(hasText);
    return !hasText(r);
  };
  for (let i = kids.length - 1; i >= 0; i--) {
    const k = kids[i]!;
    if (ann[k.address]?.role === "dialog" && i > 0) return { below: kids.slice(0, i), dialog: k };
    if (isScrim(k) && i < kids.length - 1) return { below: kids.slice(0, i + 1), dialog: kids[kids.length - 1]! };
  }
  return undefined;
}

/** Stammt die Komponente der Instanz aus einer Bibliothek (Kopie mit `library` oder auf einer internen Seite)? */
export function isLibraryInstance(doc: MoqliDocument, n: Node, cache?: Map<string, boolean>): boolean {
  const id = n.type === "instance" ? n.component?.componentId : undefined;
  if (!id) return false;
  const hit = cache?.get(id);
  if (hit !== undefined) return hit;
  let lib = false;
  for (let p = doc.nodes[id], i = 0; p && i < 200; p = p.parentId ? doc.nodes[p.parentId] : undefined, i++) {
    // ältere Dateien kennen `internal` am Seitenknoten noch nicht: Figmas Seite für Bibliothekskopien am Namen erkennen
    if (p.library || (p.type === "page" && (p.internal || /^internal only canvas$/i.test(p.name.trim())))) { lib = true; break; }
  }
  cache?.set(id, lib);
  return lib;
}

/** Namen, an denen bedienbare Komponenten zu erkennen sind (Figma-Bibliotheken, deutsch und englisch). */
export const INTERACTIVE = /\b(button|btn|schaltfl[äa]che|link|checkbox|check ?box|radio|switch|toggle|schalter|tab|input|text ?field|textfield|textbox|eingabe|select|dropdown|combo ?box|menu ?item|chip|slider|stepper|spin ?button|search ?box|suchfeld)\b/i;
export const NOT_INTERACTIVE = /\b(tab ?list|tab ?bar|tabs|button ?group|toolbar|radio ?group|checkbox ?group|menu ?list|segmented|gruppe)\b/i;

/** Rollen und Namen, die einen erkennbaren Rand brauchen (Eingabeelemente, 1.4.11) */
const BOUNDARY_ROLES = new Set<A11yRole>(["textbox", "searchbox", "checkbox", "radio", "switch", "combobox", "slider"]);
const SMALL_CONTROL_ROLES = new Set<A11yRole>(["checkbox", "radio", "switch", "slider"]);
export const BOUNDARY_NAME = /\b(input|text ?field|textfield|textbox|eingabe(feld)?|checkbox|check ?box|radio|switch|toggle|schalter|select|dropdown|combo ?box|slider|search ?box|suchfeld)\b/i;
const DISABLED = /\b(disabled|deaktiviert|inaktiv|inactive)\b/i;
const SMALL_CONTROL_NAME = /\b(checkbox|check ?box|radio|switch|toggle|schalter|slider)\b/i;
/** Grafische Formen eines Icons */
const GRAPHIC = new Set<Node["type"]>(["vector", "boolean", "ellipse", "polygon", "star", "line", "rectangle"]);

const READING_BAND = 8;
const readingOrder = (a: Box, b: Box) => (Math.abs(a.y - b.y) > READING_BAND ? a.y - b.y : a.x - b.x);

/**
 * Prüft einen aufgelösten Teilbaum (meist einen obersten Frame) auf häufige Barrierefreiheitsprobleme:
 * Kontrast (1.4.3), Zielgröße (2.5.8), fehlender Name (4.1.2), fehlender Alternativtext (1.1.1),
 * Überschriftenfolge (1.3.1) und Fokusreihenfolge (2.4.3). Bedienelemente werden aus Annotationen
 * und – ohne Annotation – aus Komponenten- und Ebenennamen erkannt.
 */
export interface A11yOptions { annotations?: Record<string, A11yAnnotation>; backdrop?: Color; includeLibrary?: boolean }

export function checkAccessibility(doc: MoqliDocument, tree: ResolvedNode, opts: A11yOptions = {}): A11yReport {
  return runSteps(accessibilitySteps(doc, tree, opts));
}

/**
 * Barrierefreiheitsprüfung als Schrittfolge (Strang AL): gibt alle `STEP_NODES` Knoten ab, damit der Browser sie bei
 * sehr großen Frames in Scheiben rechnen kann (`runSteps` rechnet am Stück, gleiche Ergebnisse).
 */
export function* accessibilitySteps(doc: MoqliDocument, tree: ResolvedNode, opts: A11yOptions = {}): Generator<void, A11yReport> {
  const ann = opts.annotations ?? {};
  const issues: A11yIssue[] = [];
  const focus: FocusStop[] = [];
  const headings: { address: string; name: string; level: number; bounds: Box }[] = [];
  const silent = new Set<string>();
  const libCache = new Map<string, boolean>();
  const libSeen = new Set<string>();
  // Nicht-Text-Kontrast: geprüfte Elemente und ihre Teile
  const ntOwners = new Map<string, NonTextOwner>();
  const ntParts = new Map<string, string>();
  /** Teile unterhalb eines Elements (Adresse, Knoten, Lage), bis zur Tiefe `max` */
  const descendants = (r: ResolvedNode, m: Matrix, max: number, out: { r: ResolvedNode; box: Box }[] = [], depth = 0) => {
    if (depth >= max) return out;
    for (const c of r.children) {
      if (!c.node.visible) continue;
      const w = multiply(m, c.node.transform);
      out.push({ r: c, box: boundsOf(w, c.node.size) });
      descendants(c, w, max, out, depth + 1);
    }
    return out;
  };

  const hasText = (r: ResolvedNode): boolean => (r.node.type === "text" && !!r.node.text?.characters.trim()) || r.children.some((c) => c.node.visible && hasText(c));
  const kindName = (n: Node) => {
    const comp = n.component ? doc.nodes[n.component.componentId] : undefined;
    const set = comp?.parentId ? doc.nodes[comp.parentId] : undefined;
    return [set?.type === "component-set" ? set.name : comp?.name, n.name].filter(Boolean).join(" ");
  };

  /** `lib`: liegt im Innenleben einer Bibliotheks-Instanz (Zielgrößen, Namen und Bilder darin prüft die Bibliothek) */
  /** `ctl`: liegt in einem Bedienelement – Namen wie „Tab title“ machen das Innenleben nicht zum zweiten Fokusstopp (D9) */
  const stack: { r: ResolvedNode; m: Matrix; isRoot: boolean; hidden: boolean; lib: boolean; ctl: boolean }[] = [{ r: tree, m: [1, 0, 0, 1, 0, 0], isRoot: true, hidden: false, lib: false, ctl: false }];
  const children = (r: ResolvedNode, m: Matrix, hidden: boolean, lib: boolean, ctl = false) => {
    for (let i = r.children.length - 1; i >= 0; i--) stack.push({ r: r.children[i]!, m, isRoot: false, hidden, lib, ctl });
  };
  let count = 0;
  while (stack.length) {
    if (++count % STEP_NODES === 0) yield;
    const { r, m, isRoot, hidden, lib, ctl } = stack.pop()!;
    const n = r.node;
    if (!n.visible) continue;
    const libInst = !lib && !isRoot && !opts.includeLibrary && isLibraryInstance(doc, n, libCache);
    if (libInst) libSeen.add(r.address);
    const own = !lib && !libInst;
    const world = isRoot ? ([1, 0, 0, 1, 0, 0] as Matrix) : multiply(m, n.transform);
    const box = boundsOf(world, n.size);
    const a = ann[r.address];
    if (a?.decorative || hidden) { silent.add(r.address); children(r, world, true, lib || libInst, ctl); continue; }

    const label = n.name || r.address;
    if (a?.role === "heading") headings.push({ address: r.address, name: label, level: a.level ?? 2, bounds: box });

    const byName = !a?.role && !ctl && (n.type === "instance" || n.type === "component" || n.type === "frame") && INTERACTIVE.test(kindName(n)) && !NOT_INTERACTIVE.test(kindName(n));
    // Ebenen mit Klick-Interaktion im Prototyp (etwa ein Zurück-Symbol) sind Bedienelemente, auch ohne passenden Namen
    const clickable = !a?.role && !lib && (n.prototype?.interactions ?? []).some((x) => x.trigger === "click" || x.trigger === "press");
    const interactive = !isRoot && ((a?.role && FOCUSABLE.has(a.role)) || byName || clickable);
    if (interactive) {
      focus.push({ address: r.address, name: label, order: a?.order ?? 0, annotated: a?.order !== undefined, bounds: box });
      // 1.4.11: Eingabeelemente brauchen einen erkennbaren Rand, Schaltflächen ohne Text ein erkennbares Icon
      // inaktive Bedienelemente (Variante „Disabled“) sind von 1.4.11 ausgenommen
      const variant = n.component ? doc.nodes[n.component.componentId]?.name ?? "" : "";
      if (!lib && !DISABLED.test(`${kindName(n)} ${variant}`)) {
        const kind = a?.role ? (BOUNDARY_ROLES.has(a.role) ? "boundary" : undefined) : BOUNDARY_NAME.test(kindName(n)) ? "boundary" : undefined;
        const small = a?.role ? SMALL_CONTROL_ROLES.has(a.role) : SMALL_CONTROL_NAME.test(kindName(n));
        if (kind) {
          ntOwners.set(r.address, { kind, name: label, ...(a?.role ? { annotated: true } : {}) });
          for (const d of descendants(r, world, 3)) {
            if (d.r.node.type === "text" || !inked(d.r.node)) continue;
            const cover = d.box.w * d.box.h >= 0.8 * box.w * box.h;
            const underline = d.box.h <= 3 && d.box.w >= 0.8 * box.w;
            const control = small && d.box.w >= 8 && d.box.h >= 8;
            if (cover || underline || control) ntParts.set(d.r.address, r.address);
          }
        } else if (!hasText(r)) {
          const icons = descendants(r, world, 8).filter((d) => GRAPHIC.has(d.r.node.type) && inked(d.r.node));
          if (icons.length) { ntOwners.set(r.address, { kind: "graphic", name: label }); for (const d of icons) ntParts.set(d.r.address, r.address); }
        }
      }
      if (!own) { /* Zielgröße gehört der Komponente in der Bibliothek */ } else if (box.w < 24 || box.h < 24) {
        issues.push({ rule: "target-size", severity: "error", wcag: "2.5.8", address: r.address, name: label, bounds: box,
          message: `Zielfläche ${Math.round(box.w)} × ${Math.round(box.h)} px – mindestens 24 × 24 px (oder genug Abstand zu Nachbarn)` });
      } else if (box.w < 44 || box.h < 44) {
        issues.push({ rule: "target-size", severity: "info", wcag: "2.5.5", address: r.address, name: label, bounds: box,
          message: `Zielfläche ${Math.round(box.w)} × ${Math.round(box.h)} px – für Touch werden 44 × 44 px empfohlen (AAA)` });
      }
      // Der Name gehört zur Verwendung: auch Bibliotheks-Instanzen brauchen ihn, ihr Innenleben nicht
      if (!lib && !a?.label && !hasText(r)) {
        issues.push({ rule: "missing-name", severity: "error", wcag: "4.1.2", address: r.address, name: label, bounds: box,
          message: "Bedienelement ohne sichtbaren Text und ohne zugänglichen Namen (z. B. Icon-Schaltfläche) – Namen annotieren" });
      }
      // Innenleben eines Bedienelements nicht noch einmal (über den Namen) als Bedienelement zählen
      children(r, world, false, lib || libInst, true);
      continue;
    }

    // als Bild annotierte Grafik (Vektoren, kein Foto): 3 : 1 gegen den Hintergrund
    if (a?.role === "img" && !lib && !n.fills.some((f) => f.visible && f.type === "image")) {
      const self = GRAPHIC.has(n.type) ? [{ r, box }] : [];
      const g = [...self, ...descendants(r, world, 8)].filter((d) => GRAPHIC.has(d.r.node.type) && inked(d.r.node));
      if (g.length) { ntOwners.set(r.address, { kind: "graphic", name: label }); for (const d of g) ntParts.set(d.r.address, r.address); }
    }
    const isImage = a?.role === "img" || n.fills.some((f) => f.visible && f.type === "image");
    if (isImage && !a?.label && !isRoot && (own || a?.role === "img")) {
      issues.push({ rule: "missing-alt", severity: a?.role === "img" ? "error" : "warning", wcag: "1.1.1", address: r.address, name: label, bounds: box,
        message: "Bild ohne Alternativtext – Alternativtext annotieren oder als dekorativ markieren" });
    }
    children(r, world, false, lib || libInst, ctl);
  }

  // Überschriften in Lesereihenfolge: keine Ebene überspringen
  headings.sort((x, y) => readingOrder(x.bounds, y.bounds));
  let prev = 0;
  for (const h of headings) {
    if (prev && h.level > prev + 1) issues.push({ rule: "heading-order", severity: "warning", wcag: "1.3.1", address: h.address, name: h.name, bounds: h.bounds, message: `Überschrift h${h.level} folgt auf h${prev} – Ebene übersprungen` });
    prev = h.level;
  }

  // modaler Dialog: der Hintergrund ist inert und gehört nicht in die Fokusreihenfolge
  const modal = modalLayer(tree, ann);
  let inertStops = 0;
  if (modal) {
    const inert = new Set<string>();
    const mark = (r: ResolvedNode) => { inert.add(r.address); r.children.forEach(mark); };
    modal.below.forEach(mark);
    const before = focus.length;
    focus.splice(0, focus.length, ...focus.filter((f) => !inert.has(f.address)));
    inertStops = before - focus.length;
  }

  // Fokusreihenfolge: annotierte zuerst nach Nummer, sonst Lesereihenfolge
  const visual = [...focus].sort((x, y) => readingOrder(x.bounds, y.bounds));
  const annotated = focus.filter((f) => f.annotated).sort((x, y) => x.order - y.order);
  const seen = new Map<number, FocusStop>();
  for (const f of annotated) {
    const dup = seen.get(f.order);
    if (dup) issues.push({ rule: "focus-order", severity: "warning", wcag: "2.4.3", address: f.address, name: f.name, bounds: f.bounds, message: `Fokusposition ${f.order} ist doppelt vergeben (auch „${dup.name}“)` });
    seen.set(f.order, f);
  }
  if (annotated.length > 1) {
    const vis = visual.filter((f) => f.annotated);
    const swapped = annotated.findIndex((f, i) => vis[i]?.address !== f.address);
    if (swapped >= 0) {
      const f = annotated[swapped]!;
      issues.push({ rule: "focus-order", severity: "info", wcag: "2.4.3", address: f.address, name: f.name, bounds: f.bounds, message: "Fokusreihenfolge weicht von der Lesereihenfolge ab – prüfen, ob das beabsichtigt ist" });
    }
  }
  const ordered = [...annotated, ...visual.filter((f) => !f.annotated)].map((f, i) => ({ ...f, order: i + 1 }));

  const contrast = yield* contrastSteps(tree, opts.backdrop ? { backdrop: opts.backdrop } : {});
  for (const c of contrast) {
    if (c.level !== "fail" || silent.has(c.address)) continue;
    issues.push({ rule: "contrast", severity: c.uncertain ? "warning" : "error", wcag: "1.4.3", address: c.address, name: c.name, bounds: c.bounds,
      message: `Kontrast ${c.ratio.toFixed(2).replace(".", ",")} : 1 – mindestens ${String(c.required).replace(".", ",")} : 1${c.uncertain ? " (Näherung)" : ""}` });
  }
  const nonText = ntOwners.size ? yield* nonTextSteps(tree, ntOwners, ntParts, opts.backdrop ? { backdrop: opts.backdrop } : {}) : [];
  for (const c of nonText) {
    if (silent.has(c.address)) continue;
    const what = c.kind === "boundary" ? "Rand oder Fläche des Eingabeelements" : "Icon bzw. Grafik";
    if (c.ratio === undefined) {
      // ohne Rand nur melden, wenn die Rolle annotiert ist (am Namen erkannt könnte es auch ein Icon „switch-…“ sein)
      if (c.kind === "boundary" && c.annotated) issues.push({ rule: "non-text-contrast", severity: "warning", wcag: "1.4.11", address: c.address, name: c.name, bounds: c.bounds, message: "Eingabeelement ohne sichtbaren Rand oder Fläche – Umriss mit mindestens 3 : 1 zur Umgebung gestalten" });
      continue;
    }
    if (c.ratio >= 3) continue;
    issues.push({ rule: "non-text-contrast", severity: c.uncertain ? "warning" : "error", wcag: "1.4.11", address: c.address, name: c.name, bounds: c.bounds,
      message: `${what}: Kontrast ${c.ratio.toFixed(2).replace(".", ",")} : 1 – mindestens 3 : 1${c.uncertain ? " (Näherung)" : ""}` });
  }
  const rank = { error: 0, warning: 1, info: 2 };
  issues.sort((x, y) => rank[x.severity] - rank[y.severity] || readingOrder(x.bounds, y.bounds));
  return { issues, focus: ordered, contrast, nonText, libraryInstances: libSeen.size,
    ...(modal ? { modal: { address: modal.dialog.address, name: modal.dialog.node.name, inert: inertStops } } : {}) };
}
