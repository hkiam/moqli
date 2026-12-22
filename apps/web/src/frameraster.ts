/**
 * Übersichtsraster großer Seiten (docs/19, Stand Zeichnen / Strang P).
 *
 * Bei kleinem Zoom ist das Abspielen aller Frame-Bilder (SkPicture) teuer: Skia erzeugt die GPU-Befehle im Hauptthread,
 * bei 121k Ebenen ≈ 1 s je Bild – unabhängig davon, wie klein die Frames auf dem Bildschirm sind. Statt die ganze Seite
 * bei jedem Zoomschritt neu zu rastern, bekommt **jeder oberste Frame eigene Rasterbilder** (bei großen Frames in
 * Kacheln) in der aktuellen Rasterstufe. Gerastert wird **schrittweise** mit einem Zeitbudget je Bild:
 * - sichtbare Frames ohne passendes Bild zuerst (geänderte vor neuen vor nur unscharfen), nahe der Bildmitte zuerst;
 * - solange ein Frame nicht fertig ist, steht sein bisheriges Bild (andere Stufe: kurz unscharf; nach einer Änderung:
 *   der Stand davor) bzw. ein schlichter Platzhalter – nie leer und nie Inhalt eines anderen Frames;
 * - unveränderte Frames behalten ihre Bilder über neue Szenen hinweg (gleiches SkPicture-Objekt), nach einer
 *   Bearbeitung wird also nur der geänderte Frame neu gerastert.
 *
 * Diese Klasse plant nur (welche Kachel wann, was gezeichnet wird) und ist ohne CanvasKit testbar; das Rastern und
 * Zeichnen erledigt der Aufrufer (CanvasView) über `RasterBackend` und die zurückgegebenen Zeichenbefehle.
 */

export interface Rect { x: number; y: number; w: number; h: number }

export interface RasterPicture<P> { picture: P; bounds: Rect; top: string; clip?: Rect }

export interface RasterBackend<P, I> {
  /**
   * Ausschnitt `px` (Gerätepixel bei `scale`, ganzzahlig) des Bildes rastern, mit `pad` Pixeln Rand ringsum
   * (Bildgröße px.w + 2·pad × px.h + 2·pad). `null`, wenn keine Oberfläche angelegt werden konnte.
   */
  raster(picture: P, scale: number, px: Rect, pad: number): I | null;
  free(img: I): void;
  /** grobe Kostenschätzung des Abspielens (z. B. Bytes der Aufzeichnung); nur relativ zueinander wichtig */
  cost(picture: P): number;
}

export interface RasterOptions {
  /** Zeitbudget fürs Rastern je Bild (ms); mindestens eine Kachel je Bild wird immer gerastert */
  budgetMs: number;
  /** Kantenlänge einer Kachel in Gerätepixeln */
  tilePx: number;
  /** kleinste Kachel beim Aufteilen teurer Frames */
  minTilePx: number;
  /** Höchstzahl gehaltener Bildpunkte (alle Kacheln zusammen); ältere, nicht sichtbare Frames werden verdrängt */
  maxPixels: number;
  /** Rand je Kachel (Gerätepixel), damit lineares Filtern an Kachelkanten keine Nähte zeigt */
  pad: number;
  /** Vorladen um den Sichtbereich (Anteil der Sichtbreite bzw. -höhe), wenn der Sichtbereich fertig ist */
  margin: number;
  /** Anfangswert der Zeit je Kosteneinheit (ms), z. B. von einer früheren Oberfläche gelernt */
  learned?: number;
  now(): number;
}

export const DEFAULT_RASTER_OPTIONS: RasterOptions = {
  budgetMs: 24, tilePx: 1024, minTilePx: 64, maxPixels: 16e6, pad: 1, margin: 0.25,
  now: () => performance.now(),
};

interface Tile<I> { /** Gerätepixel bei `scale` */ x: number; y: number; w: number; h: number; img?: I; /** Rastern fehlgeschlagen */ failed?: boolean }

interface Raster<P, I> { picture: P; bounds: Rect; scale: number; tiles: Tile<I>[]; done: number }

interface Entry<P, I> {
  /** Raster in Arbeit oder fertig für das aktuelle Bild in der gewünschten Stufe */
  cur?: Raster<P, I>;
  /** letztes fertiges Raster (andere Stufe oder älteres Bild): steht, bis `cur` fertig ist */
  prev?: Raster<P, I>;
  /** Nummer des Bildes, in dem der Frame zuletzt sichtbar oder vorgeladen war (Verdrängung) */
  seen: number;
}

/**
 * Detailstufe eines Frames für eine Rasterstufe (Strang AA): `share` schätzt den Anteil der Abspielkosten gegenüber dem
 * vollen Bild (für das Zeitbudget, bevor aufgezeichnet ist); `picture()` zeichnet die vereinfachte Fassung bei Bedarf
 * auf (gemerkt) bzw. liefert `undefined`, wenn sie sich nicht lohnt.
 */
export interface RasterDetail<P> {
  share: number;
  picture(): P | undefined;
  /**
   * Aufzeichnung schrittweise fortsetzen, höchstens ≈ `ms` (Strang AG); `null`: noch nicht fertig – das Raster zeigt
   * solange das bisherige Bild des Frames (andere Stufe) bzw. den Platzhalter und macht im nächsten Bild weiter
   */
  step?(ms: number): P | undefined | null;
}

export type RasterDraw<I> =
  /** Bildausschnitt `src` (Pixel im Rasterbild) auf `dst` (Seitenkoordinaten); `except`: dort nicht zeichnen */
  | { kind: "image"; img: I; src: Rect; dst: Rect; clip?: Rect; except?: Rect[] }
  | { kind: "placeholder"; rect: Rect; clip?: Rect };

export interface RasterResult<I> {
  draws: RasterDraw<I>[];
  /** sichtbare bzw. vorzuladende Kacheln, die noch fehlen (> 0: Aufrufer zeichnet im nächsten Bild weiter) */
  pending: number;
  /** in diesem Aufruf gerasterte Kacheln und dafür gebrauchte Zeit */
  rastered: number;
  rasterMs: number;
  /** Kacheln, die auf das schrittweise Aufzeichnen ihrer Detailstufe warten */
  recording?: number;
  /** teuerste Kachel dieses Aufrufs (Ursachensuche): Zeit, Größe in Gerätepixeln, Kostenschätzung */
  slowest?: { ms: number; w: number; h: number; cost: number; top: string; /** aus der Detailstufe gerastert */ detail?: boolean };
}

/**
 * Übersichtsraster statt direktem Abspielen? Nur unter 100 % Zoom (bei 100 % und darüber bleibt das Bild pixelgleich
 * zum direkten Zeichnen) und nur, wenn das Abspielen des Sichtbereichs teuer ist (Schätzung aus der Größe der Aufzeichnungen, gelernt aus
 * gemessenen Zeichen- und Rasterzeiten).
 */
export function wantsRaster(zoom: number, estimateMs: number, limitMs = 12): boolean {
  return zoom < 1 && estimateMs > limitMs;
}

/** Rasterstufe: halbe Zweierpotenzen ab dem Gerätemaßstab aufwärts (scharf, höchstens ≈ 1,41-fach überabgetastet) */
export function rasterScale(deviceScale: number): number {
  return 2 ** (Math.ceil(Math.log2(deviceScale) * 2 - 1e-9) / 2);
}

/**
 * Vorannahme der Zeit je Kosteneinheit (ms je Byte der Aufzeichnung), bis gemessen wurde: so schaltet schon das erste
 * Bild einer großen Seite aufs Raster, statt einmal alles direkt abzuspielen (gemessen beim ersten direkten Zeichnen ≈ 6,6·10⁻⁵, beim Rastern
 * 1,4–1,8·10⁻⁵ ms je Byte; E2E T530, 121k Ebenen ≈ 21 MB Aufzeichnung).
 */
export const PRIOR_MS_PER_COST = 3e-5;

const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const intersection = (a: Rect, b: Rect): Rect | undefined => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), r = Math.min(a.x + a.w, b.x + b.w), u = Math.min(a.y + a.h, b.y + b.h);
  return r > x && u > y ? { x, y, w: r - x, h: u - y } : undefined;
};
const pxOf = <I>(r: Raster<unknown, I>, pad: number) => r.tiles.reduce((a, t) => a + (t.img ? (t.w + 2 * pad) * (t.h + 2 * pad) : 0), 0);
const worldOf = (t: { x: number; y: number; w: number; h: number }, scale: number): Rect => ({ x: t.x / scale, y: t.y / scale, w: t.w / scale, h: t.h / scale });

export class FrameRaster<P, I> {
  private readonly entries = new Map<string, Entry<P, I>>();
  private readonly opts: RasterOptions;
  private frameNo = 0;
  private lastList: readonly RasterPicture<P>[] | undefined;
  /** gelernte Zeit je Kosteneinheit (ms), für die Entscheidung, ob eine weitere Kachel ins Budget passt */
  private msPerCost = 0;
  /** `msPerCost` stammt aus einer Messung (sonst Vorannahme, die die erste Messung ersetzt) */
  private measured = false;
  private readonly costs = new WeakMap<object, number>();

  constructor(private readonly backend: RasterBackend<P, I>, opts: Partial<RasterOptions> = {}) {
    this.opts = { ...DEFAULT_RASTER_OPTIONS, ...opts };
    this.msPerCost = this.opts.learned || PRIOR_MS_PER_COST;
    this.measured = !!this.opts.learned;
  }

  /** geschätzte Kosten eines Bildes (gemerkt je Bildobjekt) */
  costOf(picture: P): number {
    const key = picture as unknown as object;
    let c = this.costs.get(key);
    if (c === undefined) { c = this.backend.cost(picture); this.costs.set(key, c); }
    return c;
  }

  /** geschätzte Zeit fürs Abspielen der Bilder (ms; 0, solange noch nichts gemessen wurde) */
  estimateMs(pictures: readonly RasterPicture<P>[], view: Rect): number {
    let c = 0;
    for (const p of pictures) if (intersects(p.bounds, view)) c += this.costOf(p.picture);
    return c * this.msPerCost;
  }

  /** gelernte Zeit je Kosteneinheit (für Tests und Messungen) */
  get learnedMsPerCost(): number { return this.msPerCost; }

  /** Zeitmessung des direkten Zeichnens übernehmen (gleiche Arbeit wie Rastern), damit die Schätzung früh stimmt */
  learn(cost: number, ms: number): void {
    if (cost <= 0 || ms < 2) return;
    const m = ms / cost;
    this.msPerCost = this.measured ? this.msPerCost * 0.7 + m * 0.3 : m;
    this.measured = true;
  }

  /** gehaltene Bildpunkte */
  get pixels(): number {
    let n = 0;
    for (const e of this.entries.values()) n += this.pxOfEntry(e);
    return n;
  }

  /** Anzahl gehaltener Kachelbilder */
  get images(): number {
    let n = 0;
    for (const e of this.entries.values()) for (const r of [e.cur, e.prev]) if (r) for (const t of r.tiles) if (t.img) n++;
    return n;
  }

  /**
   * Ein Bild planen: fehlende Kacheln im Zeitbudget rastern und die Zeichenbefehle für den Sichtbereich `view`
   * (Seitenkoordinaten) in Seitenreihenfolge liefern. `complete`: alles Sichtbare ohne Budget fertig rastern
   * (Bildschirmfoto).
   */
  frame(pictures: readonly RasterPicture<P>[], view: Rect, scale: number, opts: { complete?: boolean; detail?: (p: RasterPicture<P>, scale: number) => RasterDetail<P> | undefined } = {}): RasterResult<I> {
    const o = this.opts;
    const n = ++this.frameNo;
    if (pictures !== this.lastList) { this.forgetMissing(pictures); this.lastList = pictures; }
    const mx = view.w * o.margin, my = view.h * o.margin;
    const near: Rect = { x: view.x - mx, y: view.y - my, w: view.w + 2 * mx, h: view.h + 2 * my };
    const cx = view.x + view.w / 2, cy = view.y + view.h / 2;

    // 1. Abgleich: sichtbare und nahe Frames bekommen ein Raster für (Bild, Stufe)
    interface Job { e: Entry<P, I>; r: Raster<P, I>; t: Tile<I>; prio: number; dist: number; cost: number; pic: RasterPicture<P> }
    const jobs: Job[] = [];
    const visible: { p: RasterPicture<P>; e: Entry<P, I> }[] = [];
    for (const p of pictures) {
      const inView = intersects(p.bounds, view);
      if (!inView && !intersects(p.bounds, near)) continue;
      let e = this.entries.get(p.top);
      if (!e) { e = { seen: n }; this.entries.set(p.top, e); }
      e.seen = n;
      this.reconcile(e, p, scale, opts.detail);
      if (inView) visible.push({ p, e });
      const r = e.cur!;
      if (r.done === r.tiles.length) continue;
      // Vorrang: verschoben/Größe geändert (sofort, sonst stünde der alte Stand an falscher Stelle) < geändert (es steht
      // ein älteres Bild) < neu (Platzhalter) < nur unscharf < außerhalb (Vorladen)
      const prio = !e.prev ? 1 : e.prev.picture === p.picture ? 2 : sameRect(e.prev.bounds, p.bounds) ? 0 : -1;
      const area = Math.max(1, r.tiles.reduce((a, t) => a + t.w * t.h, 0));
      for (const t of r.tiles) {
        if (t.img || t.failed) continue;
        const w = worldOf(t, r.scale);
        const tileInView = inView && intersects(w, view);
        if (!tileInView && !intersects(w, near)) continue;
        const dist = Math.hypot(w.x + w.w / 2 - cx, w.y + w.h / 2 - cy);
        jobs.push({ e, r, t, prio: tileInView ? prio : 3, dist, cost: this.costOf(p.picture) * (t.w * t.h) / area, pic: p });
      }
    }

    // 2. Rastern im Budget
    jobs.sort((a, b) => a.prio - b.prio || a.dist - b.dist);
    const t0 = o.now();
    let rastered = 0, pending = 0, recording = 0;
    let slowest: RasterResult<I>["slowest"];
    for (const j of jobs) {
      let used = o.now() - t0;
      // Detailstufe (kleiner Zoom): vereinfachte Aufzeichnung statt aller Ebenen, Kosten entsprechend kleiner
      const detail = opts.detail?.(j.pic, j.r.scale);
      let simple: P | undefined;
      if (detail?.step && !opts.complete) {
        // erst aufzeichnen (schrittweise im Budget, Strang AG); bis dahin bleibt die Kachel offen
        if ((rastered || recording) && used >= o.budgetMs) { pending++; continue; }
        const r = detail.step(Math.max(1, o.budgetMs - used));
        if (r === null) { recording++; pending++; continue; }
        simple = r;
        used = o.now() - t0;
      } else simple = detail?.picture();
      const est = j.cost * (simple ? detail!.share : 1) * this.msPerCost;
      const fits = j.prio < 0 || (opts.complete ? j.prio < 3 : (rastered === 0 && recording === 0) || (used < o.budgetMs && used + est <= o.budgetMs));
      if (!fits) { pending++; continue; }
      const src = simple ?? j.pic.picture;
      const cost = src === j.pic.picture ? j.cost : j.cost * this.costOf(src) / Math.max(1, this.costOf(j.pic.picture));
      const s = o.now();
      const img = this.backend.raster(src, j.r.scale, { x: j.t.x, y: j.t.y, w: j.t.w, h: j.t.h }, o.pad);
      const ms = o.now() - s;
      rastered++;
      if (!slowest || ms > slowest.ms) slowest = { ms, w: j.t.w, h: j.t.h, cost, top: j.pic.top, ...(src !== j.pic.picture ? { detail: true } : {}) };
      if (!img) { j.t.failed = true; continue; }
      this.learn(cost, ms);
      j.t.img = img;
      j.r.done++;
      // fertig: das bisherige Bild wird nicht mehr gebraucht
      if (j.r.done === j.r.tiles.filter((t) => !t.failed).length) {
        j.r.done = j.r.tiles.length;
        if (j.e.prev) { this.release(j.e.prev); j.e.prev = undefined; }
      }
    }
    const rasterMs = o.now() - t0;

    // 3. Zeichenbefehle in Seitenreihenfolge
    const draws: RasterDraw<I>[] = [];
    for (const { p, e } of visible) this.emit(draws, p, e, scale, view);

    this.evict(n);
    return { draws, pending, rastered, rasterMs, ...(recording ? { recording } : {}), ...(slowest ? { slowest } : {}) };
  }

  private pxOfEntry(e: Entry<P, I>): number {
    return (e.cur ? pxOf(e.cur, this.opts.pad) : 0) + (e.prev ? pxOf(e.prev, this.opts.pad) : 0);
  }

  /** alle Bilder freigeben (Oberfläche neu, Abbau) */
  clear(): void {
    for (const e of this.entries.values()) { if (e.cur) this.release(e.cur); if (e.prev) this.release(e.prev); }
    this.entries.clear();
    this.lastList = undefined;
  }

  private reconcile(e: Entry<P, I>, p: RasterPicture<P>, scale: number, detail?: (p: RasterPicture<P>, scale: number) => RasterDetail<P> | undefined) {
    const cur = e.cur;
    if (cur && cur.picture === p.picture && cur.scale === scale) return;
    // fertiges Raster desselben Bildes in einer höheren Stufe (bis doppelt) reicht beim Verkleinern: kein neues Rastern
    if (cur && cur.picture === p.picture && cur.done === cur.tiles.length && cur.scale > scale && cur.scale <= scale * 2 + 1e-9) return;
    if (cur) {
      if (cur.done === cur.tiles.length && cur.tiles.some((t) => t.img)) {
        if (e.prev) this.release(e.prev);
        e.prev = cur;
      } else this.release(cur);
    }
    // Kacheln nach den Kosten dessen schneiden, was tatsächlich gerastert wird (Detailstufe: nur ihr Anteil), sonst
    // entstünden zu viele Kacheln, die jede die ganze Aufzeichnung abspielen (Review-Korrekturen Darstellung)
    e.cur = { picture: p.picture, bounds: p.bounds, scale, tiles: this.layout(p, scale, detail?.(p, scale)?.share ?? 1), done: 0 };
  }

  /**
   * Kacheln eines Frames: Raster aus `tilePx`-Kacheln, teure Kacheln bis `minTilePx` weiter geviertelt; `share`: Anteil
   * der Kosten gegenüber dem vollen Bild (Detailstufe)
   */
  private layout(p: RasterPicture<P>, scale: number, share = 1): Tile<I>[] {
    const o = this.opts;
    const b = p.bounds;
    const x0 = Math.floor(b.x * scale), y0 = Math.floor(b.y * scale);
    const x1 = Math.max(x0 + 1, Math.ceil((b.x + b.w) * scale)), y1 = Math.max(y0 + 1, Math.ceil((b.y + b.h) * scale));
    const total = (x1 - x0) * (y1 - y0);
    const cost = this.costOf(p.picture) * share * this.msPerCost;
    const tiles: Tile<I>[] = [];
    const split = (x: number, y: number, w: number, h: number) => {
      const est = (cost * w * h) / total;
      const sw = w >= 2 * o.minTilePx, sh = h >= 2 * o.minTilePx;
      if (est > o.budgetMs && sw && sh) {
        const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
        split(x, y, hw, hh); split(x + hw, y, w - hw, hh); split(x, y + hh, hw, h - hh); split(x + hw, y + hh, w - hw, h - hh);
      } else if (est > o.budgetMs && (sw || sh)) {
        // schmale, lange Frames (z. B. hohe Bildschirme bei kleinem Zoom): nur entlang der langen Seite teilen (Strang AA)
        if (sh) { const hh = Math.ceil(h / 2); split(x, y, w, hh); split(x, y + hh, w, h - hh); }
        else { const hw = Math.ceil(w / 2); split(x, y, hw, h); split(x + hw, y, w - hw, h); }
      } else tiles.push({ x, y, w, h });
    };
    for (let y = y0; y < y1; y += o.tilePx) for (let x = x0; x < x1; x += o.tilePx) split(x, y, Math.min(o.tilePx, x1 - x), Math.min(o.tilePx, y1 - y));
    return tiles;
  }

  private emit(draws: RasterDraw<I>[], p: RasterPicture<P>, e: Entry<P, I>, scale: number, view: Rect) {
    const o = this.opts;
    const cur = e.cur!;
    const clip = p.clip;
    const tileDraw = (r: Raster<P, I>, t: Tile<I>, except?: Rect[], dx = 0, dy = 0, own = clip) => {
      const w = worldOf(t, r.scale);
      const dst = dx || dy ? { x: w.x + dx, y: w.y + dy, w: w.w, h: w.h } : w;
      if (!t.img || !intersects(dst, view)) return;
      draws.push({ kind: "image", img: t.img, src: { x: o.pad, y: o.pad, w: t.w, h: t.h }, dst, ...(own ? { clip: own } : {}), ...(except?.length ? { except } : {}) });
    };
    if (cur.done === cur.tiles.length) { for (const t of cur.tiles) tileDraw(cur, t); return; }
    const ready = cur.tiles.filter((t) => t.img).map((t) => worldOf(t, scale));
    if (e.prev && sameRect(e.prev.bounds, p.bounds)) for (const t of e.prev.tiles) tileDraw(e.prev, t, ready);
    else {
      for (const t of cur.tiles) {
        if (t.img) continue;
        const r = worldOf(t, scale);
        if (intersects(r, view)) draws.push({ kind: "placeholder", rect: r, ...(clip ? { clip } : {}) });
      }
      // verschoben bzw. Größe geändert: das bisherige Bild an der neuen Stelle (linke obere Ecke, auf den neuen Rahmen
      // beschnitten), bis das neue fertig ist – das Rastern läuft im Budget (bei Detailstufen schrittweise), der Frame
      // stünde sonst bei kleinem Zoom und großen Frames 1–2 s als Platzhalter da (Review Strang AG)
      if (e.prev) {
        const dx = p.bounds.x - e.prev.bounds.x, dy = p.bounds.y - e.prev.bounds.y;
        const own = clip ? intersection(clip, p.bounds) : p.bounds;
        if (own) for (const t of e.prev.tiles) tileDraw(e.prev, t, ready, dx, dy, own);
      }
    }
    for (const t of cur.tiles) tileDraw(cur, t);
  }

  private release(r: Raster<P, I>) {
    for (const t of r.tiles) if (t.img) { this.backend.free(t.img); t.img = undefined; }
    r.done = 0;
  }

  /** Frames, die es in der neuen Szene nicht mehr gibt, freigeben */
  private forgetMissing(pictures: readonly RasterPicture<P>[]) {
    const tops = new Set(pictures.map((p) => p.top));
    for (const [top, e] of this.entries) {
      if (tops.has(top)) continue;
      if (e.cur) this.release(e.cur);
      if (e.prev) this.release(e.prev);
      this.entries.delete(top);
    }
  }

  /** über dem Pixelbudget: zuerst unscharfe Altbilder, dann am längsten nicht gesehene Frames verdrängen */
  private evict(n: number) {
    let px = this.pixels;
    if (px <= this.opts.maxPixels) return;
    const list = [...this.entries].filter(([, e]) => e.seen < n).sort((a, b) => a[1].seen - b[1].seen);
    for (const [top, e] of list) {
      if (px <= this.opts.maxPixels) return;
      px -= this.pxOfEntry(e);
      if (e.cur) this.release(e.cur);
      if (e.prev) this.release(e.prev);
      this.entries.delete(top);
    }
  }
}
