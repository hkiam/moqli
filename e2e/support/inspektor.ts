/**
 * Hilfen für Editor-Szenarien (Formen, Gestaltung, Text, Auto Layout): Inspektor-Abschnitte und -Felder über ihre
 * zugänglichen Namen, Ebenenpanel, Tastenkürzel in Mac-Schreibweise, Lage der Zeichenfläche und Live-Stand der Datei
 * über das MCP-Werkzeug get_dump.
 */
import { expect, type Locator, type Page } from "@playwright/test";
import type { MoqliApi, Welt } from "../steps/fixtures.ts";

export const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Der Inspektor (rechte Spalte, Bereich „Design“) */
export function inspektor(page: Page): Locator {
  return page.getByRole("region", { name: "Design" });
}

/** Kopfzeile eines Abschnitts (aufklappbarer Knopf, Name beginnt mit dem Titel, danach die Kurzfassung) */
export function kopfzeile(page: Page, titel: string): Locator {
  return inspektor(page).getByRole("button", { name: new RegExp(`^${esc(titel)}(\\s|$)`) }).and(page.locator("[aria-controls][aria-expanded]")).first();
}

/** Inhalt eines Inspektor-Abschnitts (über aria-controls der Kopfzeile); klappt ihn bei Bedarf auf */
export async function abschnitt(page: Page, titel: string): Promise<Locator> {
  const kopf = kopfzeile(page, titel);
  await expect(kopf).toBeVisible();
  if ((await kopf.getAttribute("aria-expanded")) === "false") await kopf.click();
  const id = await kopf.getAttribute("aria-controls");
  return page.locator(`[id="${id}"]`);
}

/**
 * Bedienelement in einem Bereich über den zugänglichen Namen: exakt oder mit der sichtbaren Beschriftung am Anfang
 * (WCAG 2.5.3 – ausführlichere Namen beginnen mit dem sichtbaren Text, z. B. „Skalierung (Füllung)“ zu „Skalierung“).
 */
export async function element(bereich: Locator, rolle: "textbox" | "combobox", name: string): Promise<Locator> {
  const direkt = bereich.getByRole(rolle, { name, exact: true });
  if (await direkt.count()) return direkt.first();
  return bereich.getByRole(rolle, { name: new RegExp(`^${esc(name)}(\\s|$)`) }).first();
}

/** Eingabefeld in einem Bereich über den zugänglichen Namen (exakt) */
export function feld(bereich: Locator, name: string): Locator {
  return bereich.getByRole("textbox", { name, exact: true }).first();
}

/** Wert eintippen und mit Enter übernehmen */
export async function eingeben(f: Locator, wert: string) {
  await f.click();
  await f.fill(wert);
  await f.press("Enter");
}

/** Mac-Schreibweise (⌘⌥⇧⌃, Esc, Entf …) → Playwright-Tastenfolge */
export function taste(kuerzel: string): string {
  const mods: string[] = [];
  let rest = kuerzel.trim();
  const map: Record<string, string> = { "⌘": "ControlOrMeta", "⌥": "Alt", "⇧": "Shift", "⌃": "Control" };
  while (rest && map[rest[0]!]) { mods.push(map[rest[0]!]!); rest = rest.slice(1); }
  const namen: Record<string, string> = { Esc: "Escape", Entf: "Delete", Enter: "Enter", "←": "ArrowLeft", "→": "ArrowRight", "↑": "ArrowUp", "↓": "ArrowDown", Leertaste: "Space", Tab: "Tab" };
  let key = namen[rest] ?? rest;
  if (/^[A-Za-z]$/.test(key)) key = `Key${key.toUpperCase()}`;
  else if (/^\d$/.test(key)) key = `Digit${key}`;
  return [...mods, key].join("+");
}

/** Tastenkürzel an den Editor (Fokus vorher aus Eingabefeldern nehmen) */
export async function kuerzel(page: Page, k: string) {
  await page.evaluate(() => { const a = document.activeElement as HTMLElement | null;
    // das Bearbeitungsfeld für Text auf der Fläche behält den Fokus (Esc, ⇧Esc, ⌘B wirken dort)
    if (a && a.getAttribute("aria-label") !== "Text bearbeiten") a.blur?.(); });
  await page.keyboard.press(taste(k));
}

/** Zeichenfläche (Canvas lässt sich nur über ihren Container ansprechen) */
export function flaeche(page: Page): Locator {
  return page.locator(".canvas-wrap");
}

/** Ebenenbaum */
export function ebenenbaum(page: Page): Locator {
  return page.getByRole("tree", { name: "Ebenen" });
}

/** Eintrag im Ebenenbaum (der innerste mit genau diesem Namen); klappt Eltern bei Bedarf auf */
export async function ebeneImBaum(page: Page, name: string): Promise<Locator> {
  const baum = ebenenbaum(page);
  const eintrag = () => baum.getByRole("treeitem").filter({ has: page.getByText(name, { exact: true }) }).last();
  for (let i = 0; i < 6 && (await eintrag().count()) === 0; i++) {
    const zu = baum.locator('[role="treeitem"][aria-expanded="false"]');
    if ((await zu.count()) === 0) break;
    await zu.first().focus();
    await page.keyboard.press("ArrowRight");
  }
  return eintrag();
}

export async function ebeneWaehlen(page: Page, name: string, zusaetzlich = false) {
  const e = await ebeneImBaum(page, name);
  await e.getByText(name, { exact: true }).first().click(zusaetzlich ? { modifiers: ["Shift"] } : undefined);
  await expect(e).toHaveAttribute("aria-selected", "true");
}

// ---------- Live-Stand über MCP ----------

export interface DumpNode {
  id: string; type: string; name: string; parentId?: string; visible?: boolean;
  transform: number[]; size: { x: number; y: number };
  fills?: any[]; strokes?: any[]; strokeWeight?: number; effects?: any[]; [k: string]: any;
}

export async function dump(moqli: MoqliApi, dateiId: string): Promise<DumpNode[]> {
  const r = await moqli.q("get_dump", { fileId: dateiId });
  expect(r.status, r.text).toBeLessThan(300);
  return r.json.nodes as DumpNode[];
}

/** Knoten nach Namen (der letzte gleichnamige gewinnt nicht – bei Mehrdeutigkeit Fehler) */
export async function knoten(moqli: MoqliApi, welt: Welt, name: string): Promise<DumpNode | undefined> {
  const alle = (await dump(moqli, welt.dateiId!)).filter((n) => n.name === name);
  return alle[0];
}

/** wartet, bis der Live-Stand die Bedingung erfüllt (Speichern läuft asynchron) */
export async function erwarteKnoten(moqli: MoqliApi, welt: Welt, name: string, pruef: (n: DumpNode) => unknown, meldung?: string) {
  await expect.poll(async () => {
    const n = await knoten(moqli, welt, name);
    if (!n) return `Ebene „${name}“ fehlt`;
    try { const r = await pruef(n); return r === false ? "nein" : "ok"; } catch (e) { return String(e); }
  }, { message: meldung ?? `Ebene „${name}“`, timeout: 10_000 }).toBe("ok");
}

export const hex = (c: { r: number; g: number; b: number }) =>
  "#" + [c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");

// ---------- Lage auf der Zeichenfläche ----------

/**
 * Bildschirmpunkt zu Seitenkoordinaten, nachdem mit ⇧2 auf eine Ebene gezoomt wurde (die Ebene liegt dann mittig,
 * Zoom = min((B−160)/b, (H−160)/h, 2) wie in fitView).
 */
export interface Lage { zoom: number; cx: number; cy: number; mx: number; my: number }

export async function aufEbeneZoomen(page: Page, moqli: MoqliApi, welt: Welt, name: string, waehlen = true): Promise<Lage> {
  if (waehlen) await ebeneWaehlen(page, name);
  await kuerzel(page, "⇧2");
  const n = await moqli.ok(moqli.q("get_node", { fileId: welt.dateiId, nodeId: (await knoten(moqli, welt, name))!.id }));
  const b = n.bounds as { pageX: number; pageY: number; width: number; height: number };
  const box = (await flaeche(page).boundingBox())!;
  const zoom = Math.min(Math.max(box.width - 160, 1) / Math.max(b.width, 1), Math.max(box.height - 160, 1) / Math.max(b.height, 1), 2);
  await expect(page.getByRole("button", { name: `Zoom ${Math.round(zoom * 100)} %` })).toBeVisible();
  const lage = { zoom, cx: b.pageX + b.width / 2, cy: b.pageY + b.height / 2, mx: box.x + box.width / 2, my: box.y + box.height / 2 };
  welt.ids["lage"] = JSON.stringify(lage);
  return lage;
}

/** Seitenkoordinaten → Bildschirm (nach aufEbeneZoomen) */
export function aufBildschirm(lage: Lage, x: number, y: number) {
  return { x: lage.mx + (x - lage.cx) * lage.zoom, y: lage.my + (y - lage.cy) * lage.zoom };
}

export function gemerkteLage(welt: Welt): Lage {
  expect(welt.ids["lage"], "vorher auf eine Ebene zoomen").toBeTruthy();
  return JSON.parse(welt.ids["lage"]!) as Lage;
}

/** Ziehen mit der Maus in Schritten (Zeichenwerkzeuge reagieren auf pointermove) */
export async function ziehen(page: Page, von: { x: number; y: number }, nach: { x: number; y: number }, mods: string[] = []) {
  for (const m of mods) await page.keyboard.down(m);
  await page.mouse.move(von.x, von.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(von.x + ((nach.x - von.x) * i) / 8, von.y + ((nach.y - von.y) * i) / 8);
  await page.mouse.up();
  for (const m of mods.reverse()) await page.keyboard.up(m);
}

/** Mitte der Zeichenfläche (für Zeichnen auf leerer Seite) */
export async function flaechenMitte(page: Page) {
  const box = (await flaeche(page).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** aktueller Zoom laut Zoom-Knopf (z. B. „Zoom 100 %“) */
export async function zoomStufe(page: Page): Promise<number> {
  const snap = await page.getByRole("toolbar", { name: "Werkzeuge", exact: true }).ariaSnapshot();
  return Number(/Zoom (\d+) %/.exec(snap)![1]) / 100;
}
