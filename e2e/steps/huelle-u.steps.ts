/**
 * Schritte für „Seitenweise bearbeiten – Komponenten anderer Seiten ändern, ohne deren Seite zu laden“ (Strang U,
 * MOQLI-T362 … T364): Felder von Hüllenknoten setzt der Server (`/live/ops` „set-fields“), „Übertragen“ ist ein
 * Rückgängig-Schritt, Musterquellen anderer Seiten gehören zur Hülle.
 */
import { expect, Then, When } from "./fixtures.ts";
import { inspektor, kuerzel } from "../support/komponenten.ts";

const UEBERTRAGEN = "Änderungen dieser Instanz in die Hauptkomponente übernehmen";

When("ich die Änderung mit Wiederholen erneut ausführe", async ({ page }) => {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(kuerzel("⌘⇧Z"));
});

Then("bietet der Instanz-Abschnitt {string} nicht mehr an", async ({ page }, knopf: string) => {
  expect(knopf).toBe("Übertragen");
  await expect(inspektor(page).getByRole("button", { name: UEBERTRAGEN })).toHaveCount(0, { timeout: 15_000 });
});

Then("bietet der Instanz-Abschnitt wieder {string} an", async ({ page }, knopf: string) => {
  // nur wenn die Instanz ihre Änderung zurückhat – mit getrennten Schritten bliebe sie nach einem Rückgängig ohne
  expect(knopf).toBe("Übertragen");
  await expect(inspektor(page).getByRole("button", { name: UEBERTRAGEN })).toBeVisible({ timeout: 15_000 });
});

Then("zeigt die Füllung das Muster der Quelle von der nicht geladenen Seite {string}", async ({ page }, seite: string) => {
  const hinweis = page.getByTestId("pattern-source-away");
  await expect(hinweis).toContainText(`auf der Seite „${seite}“, die nicht geladen ist`, { timeout: 20_000 });
  await expect(hinweis).toHaveAttribute("data-shown", "1", { timeout: 20_000 });
  await expect(hinweis).toContainText("Das Muster wird trotzdem angezeigt.");
});
