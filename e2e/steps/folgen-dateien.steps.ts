/**
 * Folgen über Dateien hinweg (12 Zusammenarbeit): Wer einer Person folgt, kommt mit, wenn sie z. B. über
 * „Hauptkomponente“ in die Bibliothek wechselt – im Beobachtungsmodus lässt sich so zeigen, wie Dateien zusammenhängen.
 */
import { ADMIN, expect, Given, Then, When } from "./fixtures.ts";
import { editorOeffnen, zweitesFenster, zweites } from "../support/prototyping.ts";

Given("die Bibliothek ist für {string} zum Ansehen freigegeben", async ({ moqli, welt }, person: string) => {
  const email = welt.ids[`person:${person}`] ?? person.replace("{lauf}", welt.lauf);
  await moqli.ok(moqli.post(`/api/files/${welt.ids[`bib:${welt.ids["bib:name"]}`]}/invite`, { email, role: "viewer" }));
});

Given("die Bibliothek ist nur für eingeladene Personen sichtbar", async ({ moqli, welt }) => {
  await moqli.ok(moqli.patch(`/api/files/${welt.ids[`bib:${welt.ids["bib:name"]}`]}`, { restricted: true }));
});

When("{string} die Datei in einem zweiten Fenster öffnet und mir folgt", async ({ browser, welt }, person: string) => {
  const email = welt.ids[`person:${person}`] ?? person.replace("{lauf}", welt.lauf);
  const p = await zweitesFenster(browser, welt, email);
  await editorOeffnen(p, welt, { bearbeiten: false });
  await p.getByRole("banner").getByRole("button", { name: new RegExp(`^${ADMIN.name}`) }).click();
  await expect(p.getByText(`Du folgst ${ADMIN.name}`)).toBeVisible();
});

When("ich die Instanz {string} wähle und im Inspektor auf „Hauptkomponente“ klicke", async ({ page }, name: string) => {
  await page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem", { name: new RegExp(`^${name}`) }).first().click();
  await page.getByRole("button", { name: "Hauptkomponente zeigen", exact: true }).click();
});

Then("bin ich in der Bibliothek {string}", async ({ page, welt }, name: string) => {
  await expect(page).toHaveURL(new RegExp(`/file/${welt.ids[`bib:${name}`]}`));
});

Then("zeigt das zweite Fenster die Bibliothek {string} mit dem Rahmen „Du folgst E2E Admin“", async ({ welt }, name: string) => {
  const p = zweites(welt);
  await expect(p).toHaveURL(new RegExp(`/file/${welt.ids[`bib:${name}`]}`), { timeout: 20_000 });
  // Rahmen der Fläche (dazu kommt kurz der Hinweis „Du folgst … nach …“)
  await expect(p.locator(".follow-frame").getByText(`Du folgst ${ADMIN.name}`)).toBeVisible({ timeout: 20_000 });
});

Then("meldet das zweite Fenster den fehlenden Zugriff und folgt niemandem mehr", async ({ welt }) => {
  const p = zweites(welt);
  await expect(p.getByText(/auf die du keinen Zugriff hast – Folgen beendet/).first()).toBeVisible({ timeout: 20_000 });
  await expect(p.getByRole("button", { name: "Nicht mehr folgen", exact: true })).toHaveCount(0);
  await expect(p).toHaveURL(new RegExp(`/file/${welt.ids["datei:App"]}`));
});
