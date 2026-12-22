/**
 * Hilfen für Prototyp- und Zusammenarbeits-Schritte: Lage von Ebenen auf der Fläche und im Player berechnen.
 *
 * Fläche: Beim Öffnen wird die Ansicht der Seite über den gemerkten Blick (localStorage „moqli.views.<Datei>“) fest auf
 * Ursprung (-100, -100) und Zoom 0,5 gesetzt – so lassen sich Seitenkoordinaten in Bildschirmpunkte umrechnen
 * (Canvas-Gesten wie Verbindungsgriff, Pfeile, Kommentar-Pins). Player: Bildschirm ohne Geräterahmen, eingepasst und
 * zentriert wie in apps/web/src/playerview.ts (placeScreen).
 */
import { expect, type Browser, type Locator, type Page } from "@playwright/test";
import { AUTH_FILE, BASE_URL, PASSWORT } from "./konto.ts";
import type { MoqliApi, Welt } from "../steps/fixtures.ts";

export const ANSICHT = { x: -100, y: -100, zoom: 0.5 };

export interface Lage { id: string; x: number; y: number; w: number; h: number }

/** Lage (Seitenkoordinaten) einer Ebene über get_node; gemerkt je Szenario unter welt.ids[`lage:<id>`] */
export async function lage(moqli: MoqliApi, welt: Welt, id: string): Promise<Lage> {
  const n = await moqli.ok(moqli.q("get_node", { fileId: welt.dateiId, nodeId: id }));
  return { id, x: n.bounds.pageX, y: n.bounds.pageY, w: n.bounds.width, h: n.bounds.height };
}

/** ID einer Ebene über ihren Namen (Frames aus „eine Datei mit den Frames …“ oder eigene Ebenen) */
export function ebenenId(welt: Welt, name: string): string {
  const id = welt.ids[`ebene:${name}`] ?? welt.ids[`frame:${name}`];
  if (!id) throw new Error(`Unbekannte Ebene „${name}“ – vorher im Szenario anlegen`);
  return id;
}

/** Ansicht der ersten Seite vor dem Laden festlegen (vor page.goto aufrufen) */
export async function ansichtFestlegen(page: Page, welt: Welt) {
  await page.addInitScript(([k, pg, v]) => {
    try { localStorage.setItem(k as string, JSON.stringify({ [pg as string]: v })); } catch { /* ohne Speicher */ }
  }, [`moqli.views.${welt.dateiId}`, welt.seiteId!, ANSICHT] as const);
}

/** Datei öffnen und sicherstellen, dass der gemeinsame Bearbeiten-Modus läuft */
export async function editorOeffnen(page: Page, welt: Welt, { bearbeiten = true } = {}) {
  await ansichtFestlegen(page, welt);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/file/${welt.dateiId}`);
  await expect(page.getByRole("tree", { name: "Ebenen" })).toBeVisible();
  const beenden = page.getByRole("button", { name: "Bearbeiten beenden" });
  const starten = page.getByRole("button", { name: "Bearbeiten (gemeinsam, live)" });
  await expect(beenden.or(starten)).toBeVisible();
  if (!bearbeiten) return;
  // neue Dateien starten den Bearbeiten-Modus selbst – erst abwarten (unter Last dauert das), sonst selbst starten
  if (await beenden.isVisible({ timeout: 0 }).catch(() => false)) return;
  try { await expect(beenden).toBeVisible({ timeout: 8_000 }); return; } catch { /* nicht von selbst gestartet */ }
  await expect(starten).toBeEnabled({ timeout: 15_000 });
  await starten.click();
  await expect(beenden).toBeVisible({ timeout: 30_000 });
}

/** Bildschirmpunkt (Viewport) zu einer Seitenkoordinate auf der Fläche */
export async function aufFlaeche(page: Page, x: number, y: number) {
  const box = (await page.locator("main.stage canvas").first().boundingBox())!;
  return { x: box.x + (x - ANSICHT.x) * ANSICHT.zoom, y: box.y + (y - ANSICHT.y) * ANSICHT.zoom };
}

/** Ziehen mit Zwischenschritten (Canvas-Gesten brauchen Bewegungen) */
export async function ziehen(page: Page, von: { x: number; y: number }, nach: { x: number; y: number }, schritte = 8) {
  await page.mouse.move(von.x, von.y);
  await page.mouse.down();
  await page.mouse.move((von.x + nach.x) / 2, (von.y + nach.y) / 2, { steps: schritte });
  await page.mouse.move(nach.x, nach.y, { steps: schritte });
  await page.mouse.up();
}

// ---------- Player ----------

export const player = (page: Page) => page.getByRole("dialog", { name: "Prototyp" });

/** Gerät im Player auf „Ohne Rahmen“ stellen (nötig für die Umrechnung der Klickpunkte) */
export async function ohneRahmen(page: Page) {
  const dlg = player(page);
  const knopf = dlg.getByRole("button", { name: "Größe und Gerät" });
  if ((await knopf.textContent())?.includes("Ohne Rahmen")) return;
  await knopf.click();
  await page.getByRole("menuitemradio", { name: "Ohne Rahmen" }).click();
  await expect(knopf).toContainText("Ohne Rahmen");
}

/**
 * Bildschirmpunkt im Player für einen Punkt (relativ zum Bildschirm-Frame) – Größe „Passend“, ohne Rahmen:
 * scale = min(1, (B−48)/w, (H−48)/h), zentriert, oben mindestens 24 px Rand.
 */
export async function imPlayer(page: Page, frame: Lage, dx: number, dy: number) {
  await ohneRahmen(page);
  const st = (await player(page).locator(".proto-stage").boundingBox())!;
  const pad = 24;
  const scale = Math.min(1, (st.width - 2 * pad) / frame.w, (st.height - 2 * pad) / frame.h);
  const x0 = st.x + (st.width - frame.w * scale) / 2;
  const y0 = st.y + Math.max(pad, (st.height - frame.h * scale) / 2);
  return { x: x0 + dx * scale, y: y0 + dy * scale };
}

/** gewählter Eintrag eines nativen Auswahlfelds (Fluent Select) als Text */
export async function auswahlText(select: Locator): Promise<string> {
  return select.evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.textContent?.trim() ?? "");
}

/** Option per sichtbarem Text wählen (auch in optgroup) */
export async function waehle(select: Locator, text: string) {
  await select.selectOption({ label: text });
}

/** Fenster (Dialog) oder angedocktes Panel mit diesem Titel */
export const fenster = (page: Page, titel: string) => page.getByRole("dialog", { name: titel }).or(page.getByRole("region", { name: titel, exact: true }));

export async function zwischenablage(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

// ---------- zweites Fenster (zweite Person bzw. zweiter Browser) ----------

const fenster2 = new WeakMap<Welt, Page>();

/**
 * Zweites Browserfenster mit eigenem Kontext öffnen: ohne E-Mail mit der Sitzung der Administration, sonst als die
 * Person (angelegt über „es gibt eine Person … mit der Rolle …“, Passwort PASSWORT).
 */
export async function zweitesFenster(browser: Browser, welt: Welt, email?: string): Promise<Page> {
  const ctx = email
    ? await browser.newContext({ baseURL: BASE_URL, locale: "de-DE", viewport: { width: 1600, height: 900 } })
    : await browser.newContext({ baseURL: BASE_URL, locale: "de-DE", viewport: { width: 1600, height: 900 }, storageState: AUTH_FILE });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await ctx.newPage();
  if (email) {
    const adresse = welt.ids[`person:${email}`] ?? email;
    const r = await page.request.post("/api/auth/login", { data: { email: adresse, password: PASSWORT } });
    expect(r.status(), await r.text()).toBe(200);
  }
  fenster2.set(welt, page);
  return page;
}

export function zweites(welt: Welt): Page {
  const p = fenster2.get(welt);
  if (!p) throw new Error("Kein zweites Fenster geöffnet");
  return p;
}
