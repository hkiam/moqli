/**
 * Schritte für „Umstellung auf das kompakte Knotenformat“ (Strang Z, ADR 0007): Live-Stand über die Verwaltung in ein
 * Knotenformat umstellen (`POST /api/admin/live/:id/format`, gilt bis zum nächsten Laden), Sendungen des Browsers
 * zurückhalten, älteren Editor ohne Formatkennung nachbilden. Der Server läuft im Standard kompakt; mit
 * `MOQLI_COMPACT_PAGES=0` prüfen dieselben Szenarien den Rückweg.
 */
import type { Page, Route } from "@playwright/test";
import { expect, Given, Then, When } from "./fixtures.ts";
import { id } from "../support/komponenten.ts";
import { editorOeffnen } from "../support/prototyping.ts";

/** Knotenformat, das der Server ohne Eingriff verwendet (wie `MOQLI_COMPACT_PAGES` der isolierten Instanz) */
const serverKompakt = !/^(0|false|no|nein|off|aus)$/i.test(process.env["MOQLI_COMPACT_PAGES"] ?? "");
const SYNC = /\/api\/files\/[^/]+\/sync\//;
/** zurückgehaltene Sendungen je Browser-Seite */
const gehalten = new WeakMap<Page, Route[]>();

async function umstellen(moqli: { ok(p: Promise<unknown>): Promise<any>; post(p: string, d?: unknown): Promise<any> }, dateiId: string, kompakt: boolean) {
  const r = await moqli.ok(moqli.post(`/api/admin/live/${dateiId}/format`, { compactPages: kompakt }));
  expect(r).toEqual({ paged: true, compactPages: kompakt });
}

Given("der Live-Stand der Datei liegt noch im anderen Knotenformat vor", async ({ moqli, welt }) => {
  await umstellen(moqli, welt.dateiId!, !serverKompakt);
});

Given("der Live-Stand der Datei liegt im kompakten Knotenformat vor", async ({ moqli, welt }) => {
  await umstellen(moqli, welt.dateiId!, true);
});

Given("im Live-Stand wurde die Ebene {string} in {string} umbenannt", async ({ moqli, welt }, alt: string, neu: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: id(welt, `frame:${alt}`), props: { name: neu } }]);
});

When("der Server den Live-Stand der Datei auf das andere Knotenformat umstellt", async ({ moqli, welt, page }) => {
  // erst wenn die Änderung tatsächlich unterwegs (zurückgehalten) ist
  await expect.poll(() => gehalten.get(page)?.length ?? 0, { timeout: 10_000 }).toBeGreaterThan(0);
  const info = await moqli.ok(moqli.get(`/api/files/${welt.dateiId}/live/info`));
  await umstellen(moqli, welt.dateiId!, info.compactPages !== 1);
});

Then("liegt der Live-Stand der Datei im Knotenformat des Servers vor", async ({ moqli, welt }) => {
  const info = await moqli.ok(moqli.get(`/api/files/${welt.dateiId}/live/info`));
  expect(info.paged).toBe(1);
  expect(info.compactPages === 1).toBe(serverKompakt);
});

Given("meine Änderungen erreichen den Server vorerst nicht", async ({ page }) => {
  const liste: Route[] = [];
  gehalten.set(page, liste);
  await page.route(SYNC, (route) => {
    if (route.request().method() === "POST" && gehalten.get(page) === liste) liste.push(route);
    else void route.continue();
  });
});

When("meine Änderungen den Server wieder erreichen", async ({ page }) => {
  const liste = gehalten.get(page) ?? [];
  gehalten.delete(page);
  for (const r of liste.splice(0)) await r.continue().catch(() => { /* Anfrage inzwischen abgebrochen */ });
  await page.unroute(SYNC);
});

Given("mein Browser meldet keine Formatkennung wie ein älterer Stand des Editors", async ({ page }) => {
  // ältere Editoren kennen auch die Ansicht als einfache Objekte (/live/view, Strang W) nicht und hängen die Seite gleich an
  await page.addInitScript(() => { try { localStorage.setItem("moqli.ansicht", "ydoc"); } catch { /* ohne Speicher */ } });
  await page.route(SYNC, (route) => {
    const headers = { ...route.request().headers() };
    delete headers["x-moqli-formats"];
    void route.continue({ headers });
  });
});

When("ich die Datei im Editor zu öffnen versuche", async ({ page, welt }) => {
  await editorOeffnen(page, welt, { bearbeiten: false });
  const starten = page.getByRole("button", { name: "Bearbeiten (gemeinsam, live)" });
  // neue Dateien starten das Bearbeiten selbst; sonst selbst anstoßen
  if (await starten.isEnabled({ timeout: 3_000 }).catch(() => false)) await starten.click().catch(() => {});
});
