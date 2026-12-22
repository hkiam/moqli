/**
 * Schritte für Startseite und Dateibrowser (Bereich „01 Anmeldung & Start/Dateibrowser“):
 * Projekte und Dateien anlegen, Kartenmenü, Papierkorb, Löschschutz, Darstellung, Suche, Listenansicht,
 * Favoriten, Entwürfe, Vorlagen.
 *
 * Namen: Projekte bekommen wie in allgemein.steps.ts den Laufzusatz (welt.lauf), Dateien liegen in diesen
 * eindeutigen Projekten und behalten ihren Namen aus dem Gherkin.
 */
import type { Page } from "@playwright/test";
import { expect, Given, MoqliApi, Then, When } from "./fixtures.ts";
import { PASSWORT } from "../support/konto.ts";
import { projektId, projektName } from "../support/ablage.ts";

// ---------- Hilfen ----------

const dateiListe = (page: Page) => page.getByRole("listbox", { name: "Dateien" });
const dateiKarte = (page: Page, name: string) => dateiListe(page).getByRole("option", { name, exact: true });
const seitenleiste = (page: Page) => page.getByRole("complementary").filter({ has: page.getByRole("navigation", { name: "Projekte" }) });
const projektLink = (page: Page, voll: string) =>
  page.getByRole("navigation", { name: "Projekte" }).getByRole("link", { name: new RegExp(`^${voll.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( \\d+)?$`) });

async function projektOeffnen(page: Page, id: string) {
  await page.goto(`/project/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** Ist die Oberfläche dunkel? Hintergrund des ersten nicht transparenten Vorfahren des Hauptbereichs */
async function oberflaecheDunkel(page: Page): Promise<boolean> {
  return page.getByRole("main").first().evaluate((el) => {
    let e: HTMLElement | null = el as HTMLElement;
    while (e) {
      const bg = getComputedStyle(e).backgroundColor;
      const m = bg.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
      if (m && (m[4] === undefined || Number(m[4]) > 0.5)) {
        const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
        return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
      }
      e = e.parentElement;
    }
    return false;
  });
}

// ---------- Testdaten ----------

Given("im Projekt {string} liegt die Datei {string}", async ({ moqli, welt }, projekt: string, datei: string) => {
  const pid = await projektId(moqli, welt, projekt);
  const f = await moqli.neueDatei(pid, datei);
  welt.ids[`datei:${datei}`] = f.id;
  welt.dateiId ??= f.id;
});

Given("im Projekt {string} liegt die Datei {string} mit den Frames {string}", async ({ moqli, welt }, projekt: string, datei: string, liste: string) => {
  const pid = await projektId(moqli, welt, projekt);
  const f = await moqli.neueDatei(pid, datei);
  welt.ids[`datei:${datei}`] = f.id;
  welt.dateiId ??= f.id;
  const namen = liste.split(",").map((s) => s.trim()).filter(Boolean);
  const refs = await moqli.aendern(f.id, namen.map((name, i) => ({ op: "create", ref: `f${i}`, type: "frame", parent: f.seite, props: { name, x: i * 500, y: 0, width: 400, height: 300 } })));
  namen.forEach((n, i) => { welt.ids[`frame:${n}`] = refs[`f${i}`]!; });
});

Given("im Projekt {string} liegen die Dateien {string}", async ({ moqli, welt }, projekt: string, liste: string) => {
  const pid = await projektId(moqli, welt, projekt);
  for (const datei of liste.split(",").map((s) => s.trim()).filter(Boolean)) {
    const f = await moqli.neueDatei(pid, datei);
    welt.ids[`datei:${datei}`] = f.id;
  }
});

Given("ich habe das Projekt {string} im Dateibrowser geöffnet", async ({ page, context, moqli, welt }, projekt: string) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await projektOeffnen(page, await projektId(moqli, welt, projekt));
});

Given("die Darstellung des Betriebssystems ist hell", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
});

// ---------- Dateibrowser: Bedienung ----------

When("ich in der Seitenleiste auf „Neues Projekt“ klicke", async ({ page }) => {
  await seitenleiste(page).getByRole("button", { name: "Neues Projekt" }).click();
});

When("ich im Dialog „Neues Projekt“ den Namen {string} und die Beschreibung {string} eingebe", async ({ page, welt }, name: string, beschreibung: string) => {
  const d = page.getByRole("dialog", { name: "Neues Projekt" });
  await d.getByLabel("Name").fill(projektName(welt, name));
  await d.getByLabel("Beschreibung").fill(beschreibung);
});

When("ich das Anlegen des Projekts bestätige", async ({ page }) => {
  await page.getByRole("dialog", { name: "Neues Projekt" }).getByRole("button", { name: "Anlegen" }).click();
});

When("ich in der Seitenleiste das Projekt {string} öffne", async ({ page, welt }, name: string) => {
  await projektLink(page, projektName(welt, name)).click();
  await expect(page.getByRole("heading", { level: 1, name: new RegExp(projektName(welt, name)) })).toBeVisible();
});

When("ich in der Seitenleiste den Eintrag {string} öffne", async ({ page }, eintrag: string) => {
  await seitenleiste(page).getByRole("link", { name: new RegExp(`^${eintrag}( \\d+)?$`) }).click();
});

When("ich im Dialog „Neue Datei“ den Namen {string} eingebe und die Vorlage {string} wähle", async ({ page }, name: string, vorlage: string) => {
  const d = page.getByRole("dialog", { name: "Neue Datei" });
  await d.getByLabel("Name").fill(name);
  await d.getByRole("listitem").filter({ has: page.getByText(vorlage, { exact: true }) }).first().click();
});

When("ich über das Hauptmenü zurück zum Projekt gehe", async ({ page }) => {
  await page.getByRole("button", { name: "Hauptmenü" }).click();
  await page.getByRole("menuitem", { name: /^Zurück zu / }).click();
});

When("ich das Aktionsmenü der Datei {string} öffne", async ({ page }, datei: string) => {
  await dateiKarte(page, datei).getByRole("button", { name: `Aktionen für ${datei}` }).click();
});

When("ich mit der rechten Maustaste auf die Datei {string} klicke", async ({ page }, datei: string) => {
  await dateiKarte(page, datei).click({ button: "right" });
});

When("ich im Dateimenü {string} wähle", async ({ page }, eintrag: string) => {
  await page.getByRole("menuitem", { name: eintrag, exact: true }).click();
});

When("ich im Dateimenü {string} › {string} wähle", async ({ page }, eintrag: string, unter: string) => {
  await page.getByRole("menuitem", { name: eintrag, exact: true }).click();
  await page.getByRole("menuitem", { name: unter, exact: true }).click();
});

When("ich im Dialog „Datei umbenennen“ den Namen durch {string} ersetze und speichere", async ({ page }, name: string) => {
  const d = page.getByRole("dialog", { name: "Datei umbenennen" });
  await d.getByLabel("Name").fill(name);
  await d.getByRole("button", { name: "Speichern" }).click();
  await expect(d).toBeHidden();
});

When("ich als Ziel-Projekt {string} wähle und verschiebe", async ({ page, welt }, projekt: string) => {
  const d = page.getByRole("dialog", { name: /verschieben$/ });
  await d.getByLabel("Ziel-Projekt").selectOption({ label: projektName(welt, projekt) });
  await d.getByRole("button", { name: "Verschieben" }).click();
  await expect(d).toBeHidden();
});

When("ich die Rückfrage mit „In den Papierkorb“ bestätige", async ({ page }) => {
  await page.getByRole("alertdialog").getByRole("button", { name: "In den Papierkorb" }).click();
});

When("ich die Ansicht neu lade", async ({ page }) => {
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

When("ich im Papierkorb bei {string} auf „Wiederherstellen“ klicke", async ({ page, welt }, datei: string) => {
  const zeile = page.getByRole("listitem").filter({ hasText: datei }).filter({ hasText: projektName(welt, "Ablage") });
  await zeile.getByRole("button", { name: "Wiederherstellen" }).click();
});

When("ich im Projektmenü „Mehr“ {string} wähle", async ({ page }, eintrag: string) => {
  await page.getByRole("button", { name: "Mehr" }).click();
  await page.getByRole("menuitem", { name: eintrag }).click();
});

// ---------- Dateibrowser: Prüfungen ----------

Then("öffnet sich im Dateibrowser der Dialog {string}", async ({ page }, titel: string) => {
  await expect(page.getByRole("dialog", { name: titel })).toBeVisible();
});

Then("sehe ich die Dateikarte {string}", async ({ page }, datei: string) => {
  await expect(dateiKarte(page, datei)).toBeVisible();
});

Then("ist die Dateikarte {string} verschwunden", async ({ page }, datei: string) => {
  await expect(dateiListe(page).or(page.getByRole("main")).first()).toBeVisible();
  await expect(dateiKarte(page, datei)).toHaveCount(0);
});

Then("steht in der Seitenleiste unter „Projekte“ das Projekt {string}", async ({ page, welt }, name: string) => {
  await expect(projektLink(page, projektName(welt, name))).toBeVisible();
});

Then("ist die Projektseite {string} mit der Beschreibung {string} geöffnet", async ({ page, welt }, name: string, beschreibung: string) => {
  await expect(page.getByRole("heading", { level: 1, name: new RegExp(projektName(welt, name)) })).toBeVisible();
  await expect(page.getByText(beschreibung, { exact: true })).toBeVisible();
});

Then("erscheint die Meldung, dass das Projekt {string} angelegt wurde", async ({ page, welt }, name: string) => {
  await expect(page.getByText(`Projekt „${projektName(welt, name)}“ angelegt`).first()).toBeVisible();
});

Then("steht {string} im Papierkorb unter „Dateien“ mit dem Datum der endgültigen Löschung", async ({ page, welt }, datei: string) => {
  const abschnitt = page.getByRole("main");
  await expect(abschnitt.getByRole("heading", { name: "Dateien" })).toBeVisible();
  const zeile = abschnitt.getByRole("listitem").filter({ hasText: datei }).filter({ hasText: projektName(welt, "Ablage") });
  await expect(zeile).toContainText(/endgültig am \d{1,2}\. \S+ \d{4}/);
});

Then("trägt die Dateikarte {string} das Schloss-Symbol „Geschützt“", async ({ page }, datei: string) => {
  await expect(dateiKarte(page, datei).getByRole("img", { name: "Geschützt" })).toBeVisible();
});

Then("trägt die Dateikarte {string} kein Schloss-Symbol", async ({ page }, datei: string) => {
  await expect(dateiKarte(page, datei)).toBeVisible();
  await expect(dateiKarte(page, datei).getByRole("img", { name: "Geschützt" })).toHaveCount(0);
});

Then("bietet das Dateimenü {string} an", async ({ page }, eintrag: string) => {
  await expect(page.getByRole("menuitem", { name: eintrag, exact: true })).toBeVisible();
});

Then("bietet das Dateimenü kein {string} an", async ({ page }, eintrag: string) => {
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: eintrag, exact: true })).toHaveCount(0);
});

Then("lehnt der Server das Löschen der Datei {string} ab", async ({ moqli, welt }, datei: string) => {
  const r = await moqli.del(`/api/files/${welt.ids[`datei:${datei}`]}`);
  expect(r.status, r.text).toBeGreaterThanOrEqual(400);
});

// ---------- Editor nach dem Anlegen ----------

Then("zeigt der Editor die Datei {string} im Kopf", async ({ page }, datei: string) => {
  await expect(page).toHaveURL(/\/file\//);
  await expect(page.getByRole("navigation", { name: "Pfad" }).getByRole("button", { name: datei, exact: true })).toBeVisible();
});

Then("ist im Editor die Leiste „Zeichenwerkzeuge“ sichtbar", async ({ page }) => {
  await expect(page.getByRole("toolbar", { name: "Zeichenwerkzeuge" })).toBeVisible();
});

Then("hat die Datei im Editor genau eine Seite", async ({ page }) => {
  const seiten = page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: /^Seiten/ }) }).getByRole("list").first();
  await expect(seiten.getByRole("button")).toHaveCount(1);
});

Then("hat die Datei im Editor mehrere Bildschirm-Frames nebeneinander", async ({ page, moqli }) => {
  const id = page.url().split("/file/")[1]!.split(/[?#]/)[0]!;
  const r = await moqli.ok(moqli.q("get_file_outline", { fileId: id }));
  const erste = r.pages[0] as { children: { name: string; x?: number }[] };
  expect(erste.children.length, JSON.stringify(r).slice(0, 500)).toBeGreaterThan(1);
});

Then("gibt es unter „Seiten“ zusätzlich eine Seite mit den Komponenten des UI-Kits", async ({ page }) => {
  const seiten = page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: /^Seiten/ }) }).getByRole("list").first();
  await expect.poll(() => seiten.getByRole("button").count()).toBeGreaterThan(1);
  await expect(seiten.getByRole("button", { name: /Komponenten|UI-Kit/ }).first()).toBeVisible();
});

Then("listet das Ebenenpanel die Bildschirm-Frames", async ({ page }) => {
  await expect.poll(() => page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem").count()).toBeGreaterThan(1);
});

// ---------- Darstellung ----------

Then("zeigt der Seitenleisten-Eintrag „Darstellung“ {string}", async ({ page }, wert: string) => {
  await expect(page.getByRole("navigation", { name: "Konto" }).getByRole("link", { name: `Darstellung: ${wert}` })).toBeVisible();
});

When("ich auf den Seitenleisten-Eintrag „Darstellung“ klicke", async ({ page }) => {
  await page.getByRole("navigation", { name: "Konto" }).getByRole("link", { name: /^Darstellung:/ }).click();
});

Then("ist die Oberfläche hell", async ({ page }) => {
  await expect.poll(() => oberflaecheDunkel(page)).toBe(false);
});

Then("ist die Oberfläche dunkel", async ({ page }) => {
  await expect.poll(() => oberflaecheDunkel(page)).toBe(true);
});

When("ich über meinen Namen in der Seitenleiste die Kontoeinstellungen öffne", async ({ page }) => {
  await page.getByRole("navigation", { name: "Konto" }).getByRole("link", { name: /E2E Admin/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Konto" })).toBeVisible();
});

Then("ist in den Kontoeinstellungen unter „Darstellung“ die Option {string} gewählt", async ({ page }, wert: string) => {
  await expect(page.getByRole("radiogroup", { name: "Darstellung" }).getByRole("radio", { name: wert })).toBeChecked();
});

When("ich in den Kontoeinstellungen unter „Darstellung“ {string} wähle", async ({ page }, wert: string) => {
  await page.getByRole("radiogroup", { name: "Darstellung" }).getByRole("radio", { name: wert }).check();
});

Then("folgt die Oberfläche wieder der Einstellung des Betriebssystems", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => oberflaecheDunkel(page)).toBe(true);
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => oberflaecheDunkel(page)).toBe(false);
});

// ---------- Suche ----------

When("ich oben im Suchfeld {string} tippe", async ({ page }, text: string) => {
  await page.getByRole("combobox", { name: "Suchen" }).fill(text);
});

Then("zeigt die Trefferliste unter „Dateien“ {string}", async ({ page }, datei: string) => {
  const liste = page.getByRole("combobox", { name: "Suchen" }).locator("xpath=..").getByRole("listbox");
  await expect(page.getByRole("option", { name: new RegExp(`^${datei}`) }).first()).toBeVisible();
  await expect(liste.or(page.getByRole("listbox").first()).first()).toContainText("Dateien");
});

When("ich den Treffer {string} anklicke", async ({ page }, datei: string) => {
  await page.getByRole("option", { name: new RegExp(`^${datei}`) }).first().click();
});

Then("öffnet sich die Datei {string} im Editor", async ({ page }, datei: string) => {
  await expect(page).toHaveURL(/\/file\//);
  await expect(page.getByRole("navigation", { name: "Pfad" }).getByRole("button", { name: datei, exact: true })).toBeVisible();
});

When("ich im Editor ⌘K drücke und den Anfang des Projektnamens {string} tippe", async ({ page, welt }, projekt: string) => {
  await expect(page.getByRole("navigation", { name: "Pfad" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("dialog", { name: "Aktionen" }).getByRole("combobox").fill(projektName(welt, projekt));
});

Then("erscheint im Reiter „Alle“ das Projekt {string}", async ({ page, welt }, projekt: string) => {
  const d = page.getByRole("dialog", { name: "Aktionen" });
  await expect(d.getByRole("tab", { name: "Alle" })).toHaveAttribute("aria-selected", "true");
  await expect(d.getByRole("option", { name: new RegExp(`^${projektName(welt, projekt)} Projekt`) })).toBeVisible();
});

// ---------- Ablage: Favoriten, Entwürfe, Duplizieren, Link ----------

When("ich an der Datei {string} auf den Stern klicke", async ({ page }, datei: string) => {
  await dateiKarte(page, datei).getByRole("button", { name: "Zu Favoriten hinzufügen" }).click();
});

Then("steht die Datei {string} unter „Favoriten“", async ({ page, welt }, datei: string) => {
  await seitenleiste(page).getByRole("link", { name: /^Favoriten( \d+)?$/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Favoriten/ })).toBeVisible();
  await expect(dateiKarte(page, datei).filter({ hasText: projektName(welt, "Ablage") })).toBeVisible();
});

When("ich „Entwürfe“ öffne und dort eine neue leere Datei {string} anlege", async ({ page }, datei: string) => {
  await seitenleiste(page).getByRole("link", { name: /^Entwürfe( \d+)?$/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Entwürfe/ })).toBeVisible();
  await page.getByRole("main").getByRole("button", { name: "Neue Datei" }).click();
  const d = page.getByRole("dialog", { name: "Neue Datei" });
  await d.getByLabel("Name").fill(datei);
  await d.getByRole("listitem").filter({ has: page.getByText("Leere Datei", { exact: true }) }).click();
  await expect(page).toHaveURL(/\/file\//);
  await page.goBack();
});

Then("liegt die Datei {string} in meinen Entwürfen und ist für {string} nicht sichtbar", async ({ moqli, welt }, datei: string, person: string) => {
  const orgId = await moqli.orgId();
  const entwuerfe = await moqli.ok(moqli.post(`/api/orgs/${orgId}/drafts`, {}));
  const dateien = (await moqli.ok(moqli.get(`/api/files?projectId=${entwuerfe.id}`))) as { id: string; name: string }[];
  const f = dateien.find((x) => x.name === datei);
  expect(f, `Datei „${datei}“ in den Entwürfen`).toBeTruthy();
  const ctx = welt.personen[welt.ids[`person:${person}`] ?? person];
  expect(ctx, `angemeldete Person ${person}`).toBeTruthy();
  const r = await ctx!.get(`/api/files/${f!.id}`);
  expect(r.status()).toBeGreaterThanOrEqual(400);
});

Then("erscheint die Kopie {string} im selben Projekt", async ({ page }, datei: string) => {
  await expect(dateiKarte(page, datei)).toBeVisible();
});

Then("liegt der Link zur Datei {string} in der Zwischenablage", async ({ page, context, welt }, datei: string) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = welt.ids[`datei:${datei}`];
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`/file/${id}`);
});

Then("steht {string} im Papierkorb des Projekts", async ({ page }, datei: string) => {
  await expect(page.getByRole("button", { name: "Ganzer Papierkorb" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: datei })).toBeVisible();
});

When("ich im Papierkorb des Projekts bei {string} „Wiederherstellen“ wähle", async ({ page }, datei: string) => {
  const zeile = page.getByRole("listitem").filter({ hasText: datei });
  await zeile.getByRole("button", { name: "Wiederherstellen" }).click();
});


// ---------- Listenansicht, Sortierung, Filter, Mehrfachauswahl ----------

When("ich auf die Listenansicht umschalte", async ({ page }) => {
  await page.getByRole("radiogroup", { name: "Darstellung" }).getByRole("radio", { name: "Liste" }).check();
});

Then("stehen die Dateien als Zeilen mit den Spalten {string}", async ({ page }, spalten: string) => {
  for (const s of spalten.split(",").map((x) => x.trim())) {
    await expect(dateiListe(page).getByRole("button", { name: new RegExp(`^${s}`) })).toBeVisible();
  }
});

When("ich auf den Spaltenkopf {string} klicke", async ({ page }, spalte: string) => {
  await dateiListe(page).getByRole("button", { name: new RegExp(`^${spalte}`) }).click();
});

Then("sind die Dateien nach Namen sortiert", async ({ page }) => {
  await expect.poll(async () => {
    const namen = await dateiListe(page).getByRole("option").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
    const sortiert = [...namen].sort((a, b) => a.localeCompare(b, "de"));
    const umgekehrt = [...sortiert].reverse();
    return JSON.stringify(namen) === JSON.stringify(sortiert) || JSON.stringify(namen) === JSON.stringify(umgekehrt);
  }).toBe(true);
});

When("ich im Typfilter {string} wähle", async ({ page }, typ: string) => {
  await page.getByRole("combobox", { name: "Typ filtern" }).selectOption({ label: typ });
});

Then("zeigt der Dateibrowser {int} Dateien", async ({ page }, n: number) => {
  await expect(dateiListe(page).getByRole("option")).toHaveCount(n);
});

Then("zeigt der Dateibrowser keine Dateien", async ({ page }) => {
  await expect(dateiListe(page).getByRole("option")).toHaveCount(0);
});

Given("die Datei {string} ist eine Bibliothek", async ({ moqli, welt }, datei: string) => {
  const id = welt.ids[`datei:${datei}`]!;
  const f = await moqli.ok(moqli.get(`/api/files/${id}`));
  await moqli.aendern(id, [{ op: "create", ref: "k", type: "component", parent: f.pages[0].id, props: { name: "Knopf", x: 0, y: 0, width: 120, height: 40 } }]);
  await moqli.ok(moqli.post(`/api/files/${welt.ids[`datei:${datei}`]}/library`, {}));
});

When("ich die Datei {string} anklicke und die Datei {string} mit ⇧ dazu anklicke", async ({ page }, a: string, b: string) => {
  await dateiKarte(page, a).getByText(a, { exact: true }).click();
  await dateiKarte(page, b).getByText(b, { exact: true }).click({ modifiers: ["Shift"] });
});

Then("sind {int} Dateien gewählt und keine hat sich geöffnet", async ({ page }, n: number) => {
  await expect(page.getByText(`${n} Dateien ausgewählt`)).toBeVisible();
  await expect(dateiListe(page).getByRole("option", { selected: true })).toHaveCount(n);
  await expect(page).toHaveURL(/\/project\//);
});

When("ich die gewählten Dateien auf das Projekt {string} in der Seitenleiste ziehe", async ({ page, welt }, projekt: string) => {
  const quelle = dateiListe(page).getByRole("option", { selected: true }).first();
  await quelle.dragTo(projektLink(page, projektName(welt, projekt)));
});

Then("liegen die Dateien {string} im Projekt {string}", async ({ moqli, welt }, liste: string, projekt: string) => {
  const pid = welt.ids[`projekt:${projekt}`]!;
  for (const datei of liste.split(",").map((s) => s.trim())) {
    await expect.poll(async () => {
      const r = await moqli.get(`/api/files/${welt.ids[`datei:${datei}`]}`);
      return r.json?.projectId ?? r.json?.file?.projectId;
    }, { message: `${datei} in ${projekt}` }).toBe(pid);
  }
});

Then("zählt die Seitenleiste beim Projekt {string} {int} Dateien", async ({ page, welt }, projekt: string, n: number) => {
  await expect(page.getByRole("navigation", { name: "Projekte" }).getByRole("link", { name: `${projektName(welt, projekt)} ${n}`, exact: true })).toBeVisible();
});

Then("zeigt die leere Datei {string} statt einer Vorschau den Namen ihrer ersten Seite", async ({ page }, datei: string) => {
  await page.getByRole("radiogroup", { name: "Darstellung" }).getByRole("radio", { name: "Raster" }).check();
  await expect(dateiKarte(page, datei).getByText("Seite 1", { exact: true })).toBeVisible();
});

// ---------- Vorlagen ----------

Then("ist die Datei {string} eine Vorlage der Organisation", async ({ moqli }, datei: string) => {
  const r = await moqli.ok(moqli.get("/api/templates/files"));
  const t = (r as { name: string; scope: string }[]).find((x) => x.name === datei);
  expect(t, JSON.stringify(r).slice(0, 400)).toBeTruthy();
  expect(t!.scope).toBe("org");
});

When("ich im Projekt auf „Neue Datei“ klicke und die Vorlage {string} wähle", async ({ page }, vorlage: string) => {
  await page.getByRole("main").getByRole("button", { name: "Neue Datei" }).click();
  const d = page.getByRole("dialog", { name: "Neue Datei" });
  await d.getByRole("listitem").filter({ has: page.getByText(vorlage, { exact: true }) }).first().click();
});

Then("entsteht eine neue Datei mit demselben Inhalt wie {string}", async ({ page, moqli, welt }, datei: string) => {
  await expect(page).toHaveURL(/\/file\//);
  const neu = page.url().split("/file/")[1]!.split(/[?#]/)[0]!;
  expect(neu).not.toBe(welt.ids[`datei:${datei}`]);
  const namenVon = async (id: string) => {
    const t = await moqli.ok(moqli.q("get_file_outline", { fileId: id }));
    return (JSON.stringify(t.pages).match(/"name":"[^"]*"/g) ?? []).sort();
  };
  const original = await namenVon(welt.ids[`datei:${datei}`]!);
  await expect.poll(() => namenVon(neu)).toEqual(original);
});

When("{string} über die Schnittstelle eine neue Datei aus der Vorlage {string} anlegt", async ({ moqli, welt }, person: string, vorlage: string) => {
  const ctx = welt.personen[welt.ids[`person:${person}`] ?? person]!;
  const vorlagen = await (await ctx.get("/api/templates/files")).json();
  const t = (vorlagen as { fileId: string; name: string }[]).find((x) => x.name === vorlage);
  expect(t, `Vorlage „${vorlage}“ sichtbar für ${person}: ${JSON.stringify(vorlagen).slice(0, 300)}`).toBeTruthy();
  const orgId = await moqli.orgId();
  const entwurf = await (await ctx.post(`/api/orgs/${orgId}/drafts`, { data: {} })).json();
  const r = await ctx.post(`/api/projects/${entwurf.id}/files/from-template`, { data: { fileId: t!.fileId, name: `${vorlage} (aus Vorlage)` } });
  const text = await r.text();
  welt.antwort = { status: r.status(), json: (() => { try { return JSON.parse(text); } catch { return null; } })(), text };
  welt.ids["vorlage:original"] = t!.fileId;
});

Then("gelingt das, obwohl {string} die Datei {string} selbst nicht öffnen darf", async ({ welt }, person: string, datei: string) => {
  expect(welt.antwort?.status, welt.antwort?.text).toBeLessThan(300);
  const ctx = welt.personen[welt.ids[`person:${person}`] ?? person]!;
  const r = await ctx.get(`/api/files/${welt.ids[`datei:${datei}`]}`);
  expect(r.status()).toBeGreaterThanOrEqual(400);
});

Given("{string} ist als weiteres Mitglied angemeldet", async ({ moqli, welt, playwright }, person: string) => {
  const adresse = `${person.toLowerCase().replace(/\W+/g, ".")}.${welt.lauf}@moqli.test`;
  const orgId = await moqli.orgId();
  const r = await moqli.post(`/api/orgs/${orgId}/members`, { email: adresse, name: `${person} ${welt.lauf}`, role: "member", password: PASSWORT });
  expect([200, 201, 409], r.text).toContain(r.status);
  welt.ids[`person:${person}`] = adresse;
  welt.personen[adresse] = await MoqliApi.anmelden(playwright, adresse, PASSWORT);
});

Given("das Projekt {string} ist nur für freigegebene Personen sichtbar", async ({ moqli, welt }, projekt: string) => {
  await moqli.ok(moqli.patch(`/api/projects/${await projektId(moqli, welt, projekt)}`, { defaultRole: null }));
});

