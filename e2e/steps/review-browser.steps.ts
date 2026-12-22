/**
 * Review-Korrekturen Browser (docs/19 „Review-Korrekturen Browser (28.11.2026)“, MOQLI-T406 … T409): Auswahl hält die
 * Seite angehängt (kein Abgeben nach der Ruhezeit), Verbindungshinweis mit ungespeicherten Änderungen (nicht neu laden,
 * nichts verlieren), Statusmeldung „Datei wird für das Bearbeiten vorbereitet …“, wenn `/live/info` lange braucht.
 */
import type { Page, Route } from "@playwright/test";
import { expect, Given, Then, When } from "./fixtures.ts";
import { seitenId } from "./seitenweise.steps.ts";

interface LiveStats { attachMs: { pageId: string }[]; released: string[] }
const angehaengt = (page: Page, seite: string) => page.evaluate((id) => {
  const l = (window as unknown as { __moqliLive?: { attached(): string[] } }).__moqliLive;
  return !!l && l.attached().includes(id);
}, seite);
const statistik = (page: Page) => page.evaluate(() => (window as unknown as { __moqliLive?: { stats: LiveStats } }).__moqliLive?.stats);
const hinweis = (page: Page) => page.getByRole("alert").filter({ hasText: "Das Laden wartet auf eine freie Verbindung" });

// ---------- Befund 7: Auswahl verhindert das Abgeben ----------

Then("hält mein Browser die Seite {string} auch nach der Ruhezeit zum Bearbeiten", async ({ page, welt }, seite: string) => {
  const id = seitenId(welt, seite);
  await expect.poll(() => angehaengt(page, id), { timeout: 15_000 }).toBe(true);
  // Ruhezeit (2 s) und Prüftakt (1 s) mehrfach verstreichen lassen
  await page.waitForTimeout(5000);
  expect(await angehaengt(page, id)).toBe(true);
  expect((await statistik(page))?.released ?? []).not.toContain(id);
});

Then("hat mein Browser die Seite {string} dafür nur einmal zum Bearbeiten angehängt", async ({ page, welt }, seite: string) => {
  const id = seitenId(welt, seite);
  expect(((await statistik(page))?.attachMs ?? []).filter((a) => a.pageId === id)).toHaveLength(1);
});

// ---------- Befund 6: Hinweis mit ungespeicherten Änderungen ----------

/** zurückgehaltenes Speichern (POST /sync) des Szenarios */
const speichern = new WeakMap<object, { routes: Route[] }>();

Given("Speichern bekommt ebenfalls keine freie Verbindung", async ({ context, welt }) => {
  const h = { routes: [] as Route[] };
  speichern.set(welt, h);
  await context.route("**/api/files/*/sync**", (route) => { if (route.request().method() === "POST") h.routes.push(route); else void route.continue(); });
});

When("Speichern wieder eine Verbindung bekommt", async ({ context, welt }) => {
  const h = speichern.get(welt)!;
  await context.unroute("**/api/files/*/sync**");
  for (const r of h.routes.splice(0)) await r.continue().catch(() => { /* vom Browser abgebrochen */ });
});

Then("nennt der Hinweis die ungespeicherten Änderungen und bietet „Erneut senden“ statt Neuladen an", async ({ page }) => {
  await expect(hinweis(page)).toContainText("noch nicht gespeichert");
  await expect(hinweis(page)).toContainText("Server ist ausgelastet");
  await expect(hinweis(page).getByRole("button", { name: "Erneut senden" })).toBeVisible();
  await expect(hinweis(page).getByRole("button", { name: "Erneut versuchen" })).toHaveCount(0);
  const ordner = process.env["E2E_BILDER"];
  if (ordner) await page.screenshot({ path: `${ordner}/hinweis-ungespeichert-${page.viewportSize()?.width ?? 0}.png` });
});

When("ich im Hinweis auf „Erneut senden“ klicke", async ({ page }) => {
  // Merker im Fenster: ein Neuladen würde ihn löschen
  await page.evaluate(() => { (window as unknown as { __vorDemKlick?: number }).__vorDemKlick = 1; });
  await hinweis(page).getByRole("button", { name: "Erneut senden" }).click();
});

Then("wurde die Seite nicht neu geladen", async ({ page }) => {
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as unknown as { __vorDemKlick?: number }).__vorDemKlick)).toBe(1);
});

Then("fragt der Browser beim Verlassen der Seite nach, solange die Änderung nicht gespeichert ist", async ({ page }) => {
  const nachfrage = () => page.evaluate(() => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(await nachfrage()).toBe(true);
});

Then("fragt der Browser beim Verlassen der Seite nicht mehr nach", async ({ page }) => {
  await expect.poll(() => page.evaluate(() => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  }), { timeout: 15_000 }).toBe(false);
});

// ---------- Befund 8: Datei wird für das Bearbeiten vorbereitet ----------

Given("der Server bereitet die Datei {int} Sekunden lang für das Bearbeiten vor", async ({ context }, s: number) => {
  await context.route("**/api/files/*/live/info", async (route) => {
    await new Promise((r) => setTimeout(r, s * 1000));
    await route.continue().catch(() => {});
  });
});

When("ich die Datei zum Bearbeiten aufrufe", async ({ page, welt }) => {
  // startet das Bearbeiten gleich nach dem Laden (wie „Bearbeiten“ klicken), ohne auf das Ende zu warten
  await page.goto(`/file/${welt.dateiId}?edit=1`);
});

Then("zeigt der Editor die Statusmeldung „Datei wird für das Bearbeiten vorbereitet …“", async ({ page }) => {
  const meldung = page.getByRole("status").filter({ hasText: /wird für das Bearbeiten vorbereitet|Wird vorbereitet/ });
  await expect(meldung).toBeVisible({ timeout: 5_000 });
  // bei schmalem Fenster in Kurzform
  const breit = (page.viewportSize()?.width ?? 1440) > 1280;
  await expect(meldung).toContainText(breit ? "Datei wird für das Bearbeiten vorbereitet …" : "Wird vorbereitet …");
  expect(await hinweis(page).count()).toBe(0);
  const ordner = process.env["E2E_BILDER"];
  if (ordner) await page.screenshot({ path: `${ordner}/vorbereiten-${page.viewportSize()?.width ?? 0}.png` });
});

Then("verschwindet die Statusmeldung, und ich bearbeite die Datei", async ({ page }) => {
  await expect(page.getByRole("status").filter({ hasText: /wird für das Bearbeiten vorbereitet|Wird vorbereitet/ })).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Bearbeiten beenden" })).toBeVisible({ timeout: 20_000 });
  expect(await hinweis(page).count()).toBe(0);
});
