/**
 * Schritte für Strang M (docs/19): Export und Ersetzen über nicht geladene Seiten großer Dateien. Testdaten wie in
 * seitenpakete.steps.ts („Bausteine“, „Bildschirm“ mit Frame „Start“, „Archiv“ mit Frame „Alt“); der Export liest die
 * Liste aller Seiten vom Server (`/index/exports`, gespeicherter Stand), Ersetzen über alle Seiten läuft beim
 * seitenweisen Bearbeiten auf dem Server (`/live/find`, `/live/replace`).
 */
import type { Page } from "@playwright/test";
import { expect, Given, Then, When, type MoqliApi, type Welt } from "./fixtures.ts";
import { fenster } from "../support/editor.ts";
import { suche } from "../support/komponenten.ts";
import { formatVon, herunterladen, heruntergeladen } from "../support/dateien.ts";

const exportFenster = (page: Page) => page.getByRole("dialog", { name: "Datei exportieren" }).or(page.getByRole("region", { name: "Datei exportieren" })).first();
const suchFenster = (page: Page) => fenster(page, "Suchen und Ersetzen");

async function ebenenIds(moqli: MoqliApi, welt: Welt, name: string): Promise<string[]> {
  const liste = (await suche(moqli, welt.dateiId!, name)).filter((n) => n.name === name);
  expect(liste.length, `Ebene „${name}“`).toBeGreaterThan(0);
  return liste.map((n) => (n.id ?? n.address) as string);
}

function exportEinstellung(text: string) {
  const m = /^(\d+(?:\.\d+)?)x (PNG|JPG|WEBP|SVG|PDF)$/i.exec(text);
  if (!m) throw new Error(`Export-Angabe „${text}“ nicht verstanden`);
  return { format: m[2]!.toLowerCase(), constraint: { type: "scale", value: Number(m[1]) }, suffix: "" };
}

// ---------- Testdaten ----------

Given("die Ebenen {string} und {string} haben die Export-Einstellung {string}", async ({ moqli, welt }, a: string, b: string, exp: string) => {
  const ops = [];
  for (const name of [a, b]) for (const id of await ebenenIds(moqli, welt, name)) ops.push({ op: "update", id, props: { exportSettings: [exportEinstellung(exp)] } });
  await moqli.aendern(welt.dateiId!, ops);
});

Given("das Browserfenster ist {int} Pixel breit", async ({ page }, breite: number) => {
  await page.setViewportSize({ width: breite, height: 844 });
});

// ---------- Export ----------

Then("kennzeichnet der Dialog „Datei exportieren“ die Seite {string} als nicht geladen", async ({ page }, seite: string) => {
  const teil = exportFenster(page).locator("section").filter({ has: page.getByRole("checkbox", { name: seite }) });
  await expect(teil.getByText("nicht geladen", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(exportFenster(page).getByTestId("export-whole")).toBeVisible();
  await expect(exportFenster(page).getByTestId("export-partial")).toHaveCount(0);
});

Then("kennzeichnet der Dialog „Datei exportieren“ keine Seite als nicht geladen", async ({ page }) => {
  await expect(exportFenster(page).getByTestId("export-index-loading")).toHaveCount(0, { timeout: 20_000 });
  await expect(exportFenster(page).getByText("nicht geladen", { exact: true })).toHaveCount(0);
});

Then("passt das Fenster {string} ohne waagerechtes Scrollen in die Breite", async ({ page }, titel: string) => {
  const f = page.getByRole("dialog", { name: titel }).or(page.getByRole("region", { name: titel })).first();
  await expect(f).toBeVisible();
  const r = await f.evaluate((el) => ({ rechts: el.getBoundingClientRect().right, breit: el.scrollWidth > el.clientWidth + 1 }));
  expect(r.rechts).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  expect(r.breit).toBe(false);
});

// ---------- Ersetzen über alle Seiten ----------

Then("sagt das Fenster „Suchen und Ersetzen“, dass der Server nicht geladene Seiten im aktuellen Stand durchsucht", async ({ page }) => {
  await expect(suchFenster(page).getByTestId("find-live")).toBeVisible();
  await expect(suchFenster(page).getByTestId("find-remote")).toHaveCount(0);
});

Then("nennt das Fenster „Suchen und Ersetzen“ {string}", async ({ page }, text: string) => {
  await expect(suchFenster(page).getByText(text).first()).toBeVisible({ timeout: 20_000 });
});

// ---------- Frames als PDF über alle Seiten ----------

const pdfFenster = (page: Page) => fenster(page, "Frames als PDF exportieren");

When("ich im Dialog „Frames als PDF exportieren“ den Umfang „Alle Seiten“ wähle", async ({ page }) => {
  await pdfFenster(page).getByRole("radio", { name: /^Alle Seiten/ }).check();
});

Then("sagt der Dialog „Frames als PDF exportieren“, dass {int} Seiten nicht geladen sind und beim Export geladen werden", async ({ page }, n: number) => {
  await expect(pdfFenster(page).getByTestId("pdf-whole")).toContainText(`${n} Seiten sind nicht geladen`);
});

When("ich im Dialog „Frames als PDF exportieren“ alle Seiten exportiere", async ({ page, welt }) => {
  heruntergeladen.set(welt, await herunterladen(page, () => pdfFenster(page).getByRole("button", { name: "Alle Seiten als PDF exportieren" }).click()));
});

Then("hat das PDF aller Seiten {int} Seiten", async ({ welt }, n: number) => {
  const g = heruntergeladen.get(welt);
  expect(g, "kein PDF heruntergeladen").toBeTruthy();
  expect(formatVon(g!.daten)).toBe("pdf");
  expect(g!.daten.toString("latin1").match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0).toBe(n);
});
