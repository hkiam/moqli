/**
 * Hilfen für Editor-Schritte (Bereiche 02 Editor und 03 Ebenen & Seiten, wiederverwendbar):
 * - Tastenkürzel in Mac-Schreibweise („⇧⌘G“, „⌃⌥T“, „Bild ↓“) in Playwright-Tasten übersetzen
 * - Dokumentzustand über die REST-Schnittstelle lesen (get_dump: Ebenen, Seiten, Reihenfolge, Lage)
 * - Ebenen auf der Zeichenfläche ansteuern: Auswahl in der Ebenenliste, „Auf Auswahl zoomen“ (⇧2) und daraus die
 *   Bildschirmlage berechnen (fitView: Auswahl mittig, 80 px Rand, höchstens 200 %)
 */
import { expect, type Locator, type Page } from "@playwright/test";
import type { MoqliApi } from "../steps/fixtures.ts";

// ---------- Tasten ----------

const MOD: Record<string, string> = { "⌘": "ControlOrMeta", "⇧": "Shift", "⌥": "Alt", "⌃": "Control" };
const NAMED: Record<string, string> = {
  "↩": "Enter", Enter: "Enter", Eingabe: "Enter", Esc: "Escape", "⎋": "Escape", "⌫": "Backspace", Entf: "Delete",
  Tab: "Tab", "⇥": "Tab", Leertaste: "Space", "→": "ArrowRight", "←": "ArrowLeft", "↑": "ArrowUp", "↓": "ArrowDown",
  "Bild ↓": "PageDown", "Bild ↑": "PageUp", "+": "Equal", "=": "Equal", "-": "Minus", "−": "Minus", "/": "Slash",
  "<": "Shift+Comma", ">": "Shift+Period", "\\": "Backslash",
};

/**
 * Mac-Kürzel mit ⌃⌥, die unter Windows/Linux anders liegen (dort ist ⌃⌥ dasselbe wie Mod+Alt, siehe
 * apps/web/src/shortcuts.ts): die Szenarien schreiben die Mac-Fassung, gedrückt wird die der Plattform.
 */
const NICHT_MAC: Record<string, string> = { "⌃⌥K": "⌃⌥⇧K", "⌃⌥T": "⌃⌥⇧T", "⌃⌥H": "⌥⇧H", "⌃⌥V": "⌥⇧V" };

/** „⇧⌘G“ → „Shift+ControlOrMeta+KeyG“; Buchstaben und Ziffern über ihre Lage (KeyX/DigitN) */
export function taste(kuerzel: string): string {
  let rest = kuerzel.trim();
  if (process.platform !== "darwin") rest = NICHT_MAC[rest] ?? rest;
  const mods: string[] = [];
  while (rest.length > 1 && MOD[rest[0]!]) { mods.push(MOD[rest[0]!]!); rest = rest.slice(1); }
  let key: string;
  if (NAMED[rest]) key = NAMED[rest]!;
  else if (/^[A-Za-z]$/.test(rest)) key = `Key${rest.toUpperCase()}`;
  else if (/^[0-9]$/.test(rest)) key = `Digit${rest}`;
  else key = rest;
  // „+“ ist auf der US-Tastatur ⇧=
  if (rest === "+") mods.push("Shift");
  return [...new Set(mods), key].join("+");
}

export async function drueckeKuerzel(page: Page, kuerzel: string) {
  // „5 und 5“, „N, N“ → nacheinander
  for (const k of kuerzel.split(/\s*(?:,| und | dann )\s*/).filter(Boolean)) await page.keyboard.press(taste(k));
}

// ---------- Dokument über die Schnittstelle ----------

export interface DumpNode {
  id: string; type: string; name: string; parentId: string | null; position: string;
  visible: boolean; locked: boolean; opacity: number; transform: number[]; size: { x: number; y: number };
  [k: string]: any;
}

export class Dokument {
  constructor(readonly nodes: DumpNode[]) {}
  static async laden(moqli: MoqliApi, dateiId: string): Promise<Dokument> {
    // größte Abschnitte: große Testdateien (20k+ Ebenen) sonst in ~40 Abfragen, die unter Last das Warten überschreiten
    const r = await moqli.ok(moqli.q("get_dump", { fileId: dateiId, limit: 5000 }));
    let nodes: DumpNode[] = r.nodes;
    let cursor = r.nextCursor;
    while (cursor) {
      const n = await moqli.ok(moqli.q("get_dump", { fileId: dateiId, cursor, limit: 5000 }));
      nodes = nodes.concat(n.nodes); cursor = n.nextCursor;
    }
    return new Dokument(nodes);
  }
  byId(id: string) { return this.nodes.find((n) => n.id === id); }
  /** Kinder in Zeichenreihenfolge (hinterste zuerst; die Ebenenliste zeigt umgekehrt) */
  kinder(id: string) { return this.nodes.filter((n) => n.parentId === id).sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0)); }
  seiten() { const root = this.nodes.find((n) => n.type === "document")!; return this.kinder(root.id).filter((n) => n.type === "page"); }
  seite(name: string) { return this.seiten().find((p) => p.name === name); }
  /** alle Ebenen mit diesem Namen (ohne Seiten) */
  alle(name: string) { return this.nodes.filter((n) => n.name === name && n.type !== "page" && n.type !== "document"); }
  ebene(name: string): DumpNode {
    const l = this.alle(name);
    expect(l.length, `Ebene „${name}“ im Dokument (gefunden: ${l.length})`).toBeGreaterThan(0);
    return l[0]!;
  }
  /** Seite, auf der eine Ebene liegt */
  seiteVon(id: string): DumpNode | undefined {
    let n = this.byId(id);
    while (n && n.type !== "page") n = n.parentId ? this.byId(n.parentId) : undefined;
    return n;
  }
  /** Lage auf der Seite (Summe der Verschiebungen) und Größe */
  welt(id: string): { x: number; y: number; w: number; h: number } {
    const n = this.byId(id)!;
    let x = n.transform[4]!, y = n.transform[5]!;
    let p = n.parentId ? this.byId(n.parentId) : undefined;
    while (p && p.type !== "page" && p.type !== "document") { x += p.transform[4]!; y += p.transform[5]!; p = p.parentId ? this.byId(p.parentId) : undefined; }
    return { x, y, w: n.size.x, h: n.size.y };
  }
}

/** Wartet, bis die Bedingung im Dokument erfüllt ist (Änderungen des Editors gehen live an den Server) */
export async function imDokument(moqli: MoqliApi, dateiId: string, pruefe: (d: Dokument) => void, timeout = 10_000) {
  await expect(async () => { pruefe(await Dokument.laden(moqli, dateiId)); }).toPass({ timeout, intervals: [150, 300, 500, 1000] });
}

// ---------- Oberfläche ----------

export function esc(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

export const ebenenliste = (page: Page) => page.getByRole("tree", { name: "Ebenen" });
/** Zeile der Ebenenliste; beim Überfahren gehören „Sperren“/„Ausblenden“ zum zugänglichen Namen */
export const ebenenZeile = (page: Page, name: string) => ebenenliste(page).getByRole("treeitem", { name: new RegExp(`^${esc(name)}( (Sperren|Entsperren))?( (Ausblenden|Einblenden))?$`) });
export const linkeLeiste = (page: Page) => page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: /^Seiten/ }) });
export const seitenliste = (page: Page) => linkeLeiste(page).getByRole("list").first();
/** Seitenzeile (Name + Ebenenzahl als zugänglicher Name) */
export const seitenZeile = (page: Page, name: string) => seitenliste(page).getByRole("button", { name: new RegExp(`^${esc(name)} [\\d.]+$`) });
export const zeichenflaeche = (page: Page) => page.locator(".canvas-wrap");
export const inspektor = (page: Page) => page.getByRole("complementary").last();
export const inspektorFeld = (page: Page, feld: string) => inspektor(page).getByRole("textbox", { name: feld, exact: true });
/** Fenster oder angedocktes Panel mit Titel */
export const fenster = (page: Page, titel: string) => page.getByRole("dialog", { name: titel }).or(page.getByRole("region", { name: titel })).first();
export const meldung = (page: Page, text: string | RegExp) => page.getByText(text).first();

/** Zoomwert aus der Prozentanzeige der Kopfleiste */
export async function zoomProzent(page: Page): Promise<number> {
  const name = await page.getByRole("toolbar", { name: "Werkzeuge" }).getByRole("button", { name: /^Zoom \d+ %$/ }).getAttribute("aria-label");
  return Number(/(\d+)/.exec(name ?? "")![1]);
}

export async function waehleEbenen(page: Page, namen: string[]) {
  for (const [i, n] of namen.entries()) {
    const z = ebenenZeile(page, n);
    if (i === 0) await z.click(); else await z.click({ modifiers: ["ControlOrMeta"] });
  }
  for (const n of namen) await expect(ebenenZeile(page, n)).toHaveAttribute("aria-selected", "true");
}

/**
 * Wählt die Ebenen, zoomt mit ⇧2 (auf die zuletzt gewählte) und liefert eine Umrechnung Seitenkoordinaten → Bildschirm.
 * Danach sind genau diese Ebenen ausgewählt.
 */
export async function ansichtAuf(page: Page, moqli: MoqliApi, dateiId: string, namen: string[]) {
  await waehleEbenen(page, namen);
  const d = await Dokument.laden(moqli, dateiId);
  // ⇧2 passt den gemeinsamen Rahmen der ganzen Auswahl ein (wie Figma)
  const rs = namen.map((n) => d.welt(d.ebene(n).id));
  const x0 = Math.min(...rs.map((r) => r.x)), y0 = Math.min(...rs.map((r) => r.y));
  const x1 = Math.max(...rs.map((r) => r.x + r.w)), y1 = Math.max(...rs.map((r) => r.y + r.h));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Shift+Digit2");
  const box = (await zeichenflaeche(page).boundingBox())!;
  const zoom = Math.min(Math.max(box.width - 160, 1) / Math.max(x1 - x0, 1), Math.max(box.height - 160, 1) / Math.max(y1 - y0, 1), 2);
  await expect.poll(() => zoomProzent(page)).toBe(Math.round(zoom * 100));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const punkt = (x: number, y: number) => ({ x: box.x + box.width / 2 + (x - cx) * zoom, y: box.y + box.height / 2 + (y - cy) * zoom });
  return {
    zoom, box, punkt, d,
    mitte: (name: string) => { const r = d.welt(d.ebene(name).id); return punkt(r.x + r.w / 2, r.y + r.h / 2); },
  };
}

/** Ziehen mit Zwischenschritten (Zeiger-Ereignisse wie bei einer echten Maus) */
export async function ziehe(page: Page, von: { x: number; y: number }, nach: { x: number; y: number }, opt: { schritte?: number } = {}) {
  await page.mouse.move(von.x, von.y);
  await page.mouse.down();
  await page.mouse.move(nach.x, nach.y, { steps: opt.schritte ?? 12 });
  await page.mouse.up();
}

/** Menüeintrag in geöffnetem (Kontext-)Menü: Name beginnt mit dem Text (dahinter steht ggf. das Kürzel) */
export function menuePunkt(page: Page, text: string): Locator {
  const re = new RegExp(`^${esc(text)}(\\s|$)`);
  return page.getByRole("menuitem", { name: re }).or(page.getByRole("menuitemcheckbox", { name: re })).or(page.getByRole("menuitemradio", { name: re })).last();
}

/** Farbe eines Bildschirmpunkts (über ein Bildschirmfoto, damit auch WebGL-Flächen lesbar sind) als [r, g, b] */
export async function farbeAn(page: Page, p: { x: number; y: number }): Promise<[number, number, number]> {
  const buf = await page.screenshot({ clip: { x: Math.round(p.x), y: Math.round(p.y), width: 1, height: 1 } });
  return page.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(1, 1);
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, 1, 1).data;
    return [d[0]!, d[1]!, d[2]!] as [number, number, number];
  }, buf.toString("base64"));
}

export function hexZuRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export const farbAbstand = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));
