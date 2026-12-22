/**
 * Schritte für die Verwaltung der Organisation und den Teilen-Dialog einer Datei
 * (Bereich „20 Verwaltung/Admin“).
 *
 * Personen und Teams bekommen einen Laufzusatz (welt.lauf), damit parallele Szenarien sich nicht stören:
 * „Test Mitglied“ → „Test Mitglied <lauf>“, „test.mitglied@moqli.test“ → „test.mitglied.<lauf>@moqli.test“.
 */
import type { Locator, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { ADMIN, expect, Given, MoqliApi, Then, When, type Welt } from "./fixtures.ts";
import { PASSWORT } from "../support/konto.ts";

// ---------- Hilfen ----------

const personName = (welt: Welt, name: string) => `${name} ${welt.lauf}`;
const personMail = (welt: Welt, mail: string) => mail.replace("@", `.${welt.lauf}@`);
/** Standard-Adresse zu einem Personennamen („Test Mitglied“ → test.mitglied.<lauf>@moqli.test) */
const mailZuName = (welt: Welt, name: string) => personMail(welt, `${name.toLowerCase().replace(/\s+/g, ".")}@moqli.test`);

const mitgliederTabelle = (page: Page) => page.getByRole("main").getByRole("table");
const zeileVon = (page: Page, welt: Welt, name: string): Locator =>
  mitgliederTabelle(page).getByRole("row").filter({ hasText: personName(welt, name) });

const verwaltungsBereiche = (page: Page) => page.getByRole("tablist", { name: "Bereiche" });

async function mitgliedAnlegen(moqli: MoqliApi, welt: Welt, name: string, rolle = "member") {
  const orgId = await moqli.orgId();
  const email = mailZuName(welt, name);
  const r = await moqli.post(`/api/orgs/${orgId}/members`, { email, name: personName(welt, name), role: rolle, password: PASSWORT });
  expect([200, 201, 409], r.text).toContain(r.status);
  welt.ids[`person:${name}`] = email;
  return email;
}

// ---------- Navigation ----------

Given("ich habe in der Seitenleiste „Verwaltung“ geöffnet", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Konto" }).getByRole("link", { name: "Verwaltung", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Verwaltung" })).toBeVisible();
});

Given("in der Verwaltung ist der Reiter {string} › {string} geöffnet", async ({ page }, bereich: string, reiter: string) => {
  await page.reload();
  await verwaltungsBereiche(page).getByRole("tab", { name: bereich, exact: true }).click();
  await page.getByRole("tablist", { name: bereich }).getByRole("tab", { name: reiter, exact: true }).click();
  await expect(page.getByRole("tablist", { name: bereich }).getByRole("tab", { name: reiter, exact: true })).toHaveAttribute("aria-selected", "true");
});

When("ich in der Verwaltung den Reiter {string} › {string} öffne", async ({ page }, bereich: string, reiter: string) => {
  await verwaltungsBereiche(page).getByRole("tab", { name: bereich, exact: true }).click();
  await page.getByRole("tablist", { name: bereich }).getByRole("tab", { name: reiter, exact: true }).click();
});

// ---------- Übersicht ----------

Then("gibt es in der Verwaltung die Bereiche {string}", async ({ page }, liste: string) => {
  for (const b of liste.split(",").map((s) => s.trim())) await expect(verwaltungsBereiche(page).getByRole("tab", { name: b, exact: true })).toBeVisible();
});

Then("gibt es im Bereich „Mitglieder & Zugriff“ die Reiter {string}", async ({ page }, liste: string) => {
  const reiter = page.getByRole("tablist", { name: "Mitglieder & Zugriff" });
  for (const r of liste.split(",").map((s) => s.trim())) await expect(reiter.getByRole("tab", { name: r, exact: true })).toBeVisible();
});

Then("zeigt der Reiter „Mitglieder“ eine Tabelle mit den Spalten {string}", async ({ page }, liste: string) => {
  for (const s of liste.split(",").map((x) => x.trim())) await expect(mitgliederTabelle(page).getByRole("columnheader", { name: s, exact: true })).toBeVisible();
});

Then("steht die Administration in der Mitgliedertabelle", async ({ page }) => {
  await expect(mitgliederTabelle(page).getByRole("row").filter({ hasText: ADMIN.email })).toBeVisible();
});

Then("zeigt die Kachel „Belegte Plätze“ eine Zahl von mindestens 1", async ({ page }) => {
  const kachel = page.getByText("Belegte Plätze", { exact: true }).locator("xpath=..");
  await expect(kachel.getByRole("strong")).toHaveText(/^\d+$/);
  expect(Number(await kachel.getByRole("strong").textContent())).toBeGreaterThanOrEqual(1);
});

// ---------- Mitglieder ----------

Given("das Mitglied {string} gehört zur Organisation", async ({ moqli, welt }, name: string) => {
  await mitgliedAnlegen(moqli, welt, name);
});

Then("öffnet sich in der Verwaltung der Dialog {string}", async ({ page }, titel: string) => {
  await expect(page.getByRole("dialog", { name: titel })).toBeVisible();
});

When("ich im Dialog „Person hinzufügen“ die E-Mail-Adresse {string} und den Namen {string} eingebe", async ({ page, welt }, mail: string, name: string) => {
  const d = page.getByRole("dialog", { name: "Person hinzufügen" });
  await d.getByLabel("E-Mail-Adresse").fill(personMail(welt, mail));
  await d.getByLabel("Name", { exact: true }).fill(personName(welt, name));
});

When("ich im Dialog „Person hinzufügen“ die Rolle {string} wähle", async ({ page }, rolle: string) => {
  await page.getByRole("dialog", { name: "Person hinzufügen" }).getByLabel("Rolle").selectOption({ label: rolle });
});

When("ich im Dialog „Person hinzufügen“ den Zugang auf {int} Tage befriste", async ({ page }, tage: number) => {
  await page.getByRole("dialog", { name: "Person hinzufügen" }).getByLabel("Zugang befristen (Tage)").fill(String(tage));
});

When("ich im Dialog „Person hinzufügen“ das Start-Passwort {string} eingebe", async ({ page }, pw: string) => {
  await page.getByRole("dialog", { name: "Person hinzufügen" }).getByLabel("Start-Passwort").fill(pw);
});

When("ich die Person hinzufüge", async ({ page }) => {
  const d = page.getByRole("dialog", { name: "Person hinzufügen" });
  await d.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(d).toBeHidden();
});

Then("steht {string} mit {string} in der Mitgliedertabelle", async ({ page, welt }, name: string, mail: string) => {
  await expect(zeileVon(page, welt, name)).toContainText(personMail(welt, mail));
});

Then("hat {string} in der Mitgliedertabelle die Rolle {string}", async ({ page, welt }, name: string, rolle: string) => {
  const auswahl = zeileVon(page, welt, name).getByRole("combobox");
  await expect(auswahl.locator("option:checked")).toHaveText(rolle);
});

Then("steht bei {string} in der Spalte „Anmeldung“ {string}", async ({ page, welt }, name: string, wert: string) => {
  await expect(zeileVon(page, welt, name).getByRole("cell").nth(2)).toHaveText(wert);
});

Then("steht bei {string} in der Spalte „Zuletzt angemeldet“ {string}", async ({ page, welt }, name: string, wert: string) => {
  await expect(zeileVon(page, welt, name).getByRole("cell").nth(3)).toHaveText(wert);
});

Then("kann sich {string} mit dem Start-Passwort {string} anmelden", async ({ playwright, welt }, mail: string, pw: string) => {
  const ctx = await MoqliApi.anmelden(playwright, personMail(welt, mail), pw);
  await ctx.dispose();
});

Then("kann sich {string} nicht mehr anmelden", async ({ playwright, welt }, mail: string) => {
  const { BASE_URL } = await import("../support/konto.ts");
  const ctx = await playwright.request.newContext({ baseURL: BASE_URL });
  const r = await ctx.post("/api/auth/login", { data: { email: personMail(welt, mail), password: PASSWORT } });
  expect(r.status(), await r.text()).toBeGreaterThanOrEqual(400);
  await ctx.dispose();
});

Then("steht bei {string} unter der Rolle „befristet bis“ mit dem Datum in {int} Tagen", async ({ page, welt }, name: string, tage: number) => {
  const d = new Date(Date.now() + tage * 86_400_000);
  const datum = d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" });
  await expect(zeileVon(page, welt, name).getByRole("cell").nth(1)).toContainText(`befristet bis ${datum}`);
});

Then("gibt es in der Zeile von {string} die Schaltfläche {string}", async ({ page, welt }, name: string, knopf: string) => {
  await expect(zeileVon(page, welt, name).getByRole("button", { name: knopf, exact: true })).toBeVisible();
});

When("ich in der Zeile von {string} auf {string} klicke", async ({ page, welt }, name: string, knopf: string) => {
  await zeileVon(page, welt, name).getByRole("button", { name: knopf, exact: true }).click();
});

When("ich die Rückfrage der Verwaltung bestätige", async ({ page }) => {
  const d = page.getByRole("alertdialog");
  await d.getByRole("button").filter({ hasNotText: "Abbrechen" }).last().click();
  await expect(d).toBeHidden();
});

const deckkraft = (zeile: Locator) => zeile.getByRole("cell").first().evaluate((el) => Number(getComputedStyle(el).opacity));

Then("ist die Zeile von {string} abgeblendet", async ({ page, welt }, name: string) => {
  await expect.poll(() => deckkraft(zeileVon(page, welt, name))).toBeLessThan(1);
});

Then("ist die Zeile von {string} nicht mehr abgeblendet", async ({ page, welt }, name: string) => {
  await expect.poll(() => deckkraft(zeileVon(page, welt, name))).toBe(1);
});

// ---------- Teams ----------

When("ich im Dialog „Neues Team“ den Namen {string} eingebe und {string} ankreuze", async ({ page, welt }, team: string, person: string) => {
  const d = page.getByRole("dialog", { name: "Neues Team" });
  await d.getByLabel("Name", { exact: true }).fill(personName(welt, team));
  await d.getByRole("group", { name: "Mitglieder" }).getByRole("checkbox", { name: new RegExp(`^${personName(welt, person)} `) }).check();
});

When("ich das Team speichere", async ({ page }) => {
  const d = page.getByRole("dialog", { name: "Neues Team" });
  await d.getByRole("button", { name: "Speichern" }).click();
  await expect(d).toBeHidden();
});

Then("steht das Team {string} mit {int} Mitglied in der Teamtabelle", async ({ page, welt }, team: string, n: number) => {
  const zeile = page.getByRole("main").getByRole("table").getByRole("row").filter({ hasText: personName(welt, team) });
  await expect(zeile.getByRole("cell").nth(1)).toHaveText(new RegExp(`(^|\\s)${n}$`));
});

Given("das Team {string} wurde angelegt", async ({ moqli, welt }, team: string) => {
  const orgId = await moqli.orgId();
  await moqli.ok(moqli.post(`/api/orgs/${orgId}/teams`, { name: personName(welt, team), memberIds: [] }));
});

// ---------- Protokoll ----------

When("ich im Protokoll im Filter „Aktion“ {string} wähle", async ({ page }, gruppe: string) => {
  await page.getByRole("combobox", { name: "Aktion" }).selectOption({ label: gruppe });
});

Then("zeigt das Protokoll nur Einträge zu Teams", async ({ page }) => {
  const zeilen = page.getByRole("main").getByRole("table").getByRole("rowgroup").nth(1).getByRole("row");
  await expect(zeilen.first()).toBeVisible();
  await expect.poll(async () => {
    const aktionen = await zeilen.evaluateAll((rs) => rs.map((r) => r.querySelectorAll("td")[2]?.textContent ?? ""));
    return aktionen.length > 0 && aktionen.every((a) => /^Team /.test(a));
  }).toBe(true);
});

Then("steht im Protokoll ein Eintrag „Team angelegt“ für {string} mit der Administration in der Spalte „Wer“", async ({ page, welt }, team: string) => {
  const zeile = page.getByRole("main").getByRole("table").getByRole("row").filter({ hasText: "Team angelegt" }).filter({ hasText: personName(welt, team) });
  await expect(zeile.getByRole("cell").nth(1)).toHaveText(ADMIN.name);
});

When("ich das Protokoll als CSV herunterlade", async ({ page, welt }) => {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "CSV", exact: true }).click()]);
  welt.ids["download"] = await download.path();
  welt.ids["downloadName"] = download.suggestedFilename();
});

Then("enthält die CSV-Datei den Eintrag zum Anlegen von {string}", async ({ welt }, team: string) => {
  expect(welt.ids["downloadName"]).toMatch(/\.csv$/);
  const text = await readFile(welt.ids["download"]!, "utf8");
  const zeile = text.split("\n").find((z) => z.includes(personName(welt, team)));
  expect(zeile, text.slice(0, 500)).toBeTruthy();
  expect(zeile).toContain("team.created");
});

// ---------- Sicherung ----------


const sicherungsZeilen = (page: Page) => page.getByRole("main").getByRole("table").getByRole("rowgroup").nth(1).getByRole("row");

When("ich in der Verwaltung „Jetzt sichern“ klicke", async ({ page, moqli, welt }) => {
  const r = await moqli.ok(moqli.get("/api/admin/backups"));
  welt.ids["sicherungen"] = JSON.stringify(((r.backups ?? r) as { name: string }[]).map((b) => b.name));
  await page.getByRole("button", { name: "Jetzt sichern" }).click();
});

async function neueSicherung(page: Page, moqli: MoqliApi, welt: Welt): Promise<Locator> {
  const vorher: string[] = JSON.parse(welt.ids["sicherungen"] ?? "[]");
  let name = "";
  await expect.poll(async () => {
    const r = await moqli.ok(moqli.get("/api/admin/backups"));
    name = ((r.backups ?? r) as { name: string }[]).map((b) => b.name).find((n) => !vorher.includes(n)) ?? "";
    return name;
  }, { timeout: 60_000 }).not.toBe("");
  return sicherungsZeilen(page).filter({ hasText: name });
}

Then("steht in der Sicherungstabelle eine neue Zeile mit dem heutigen Datum und einer Größe", async ({ page, moqli, welt }) => {
  const zeile = await neueSicherung(page, moqli, welt);
  const heute = new Date().toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" });
  await expect(zeile.getByRole("cell").nth(1)).toContainText(heute);
  await expect(zeile.getByRole("cell").nth(2)).toHaveText(/\d+([,.]\d+)?\s*(B|KB|kB|MB|GB)/);
});

When("ich in der neuen Sicherungszeile auf {string} klicke", async ({ page, moqli, welt }, knopf: string) => {
  await (await neueSicherung(page, moqli, welt)).getByRole("button", { name: knopf }).click();
});

Then("steht in der Spalte „Wiederherstellungstest“ der neuen Sicherung „bestanden“ mit der Zahl der Dateien", async ({ page, moqli, welt }) => {
  const zeile = await neueSicherung(page, moqli, welt);
  await expect(zeile.getByRole("cell").nth(3)).toContainText("bestanden", { timeout: 60_000 });
  await expect(zeile.getByRole("cell").nth(3)).toContainText(/\d+ Datei/);
});

Then("gibt es in der neuen Sicherungszeile {string} und {string}", async ({ page, moqli, welt }, a: string, b: string) => {
  const zeile = await neueSicherung(page, moqli, welt);
  await expect(zeile.getByRole("link", { name: a }).or(zeile.getByRole("button", { name: a }))).toBeVisible();
  await expect(zeile.getByRole("button", { name: b })).toBeVisible();
});

// ---------- Teilen-Dialog ----------

const teilenDialog = (page: Page) => page.getByRole("dialog", { name: /teilen$/ });
const exportSchalter = (page: Page) => teilenDialog(page).getByRole("switch", { name: /^Betrachter und Kommentierende dürfen exportieren/ });

async function teilenOeffnen(page: Page) {
  await page.getByRole("banner").getByRole("button", { name: "Teilen", exact: true }).click();
  await expect(teilenDialog(page)).toBeVisible();
}

Given("ich habe die Datei geöffnet und auf „Teilen“ geklickt", async ({ page, welt }) => {
  await page.goto(`/file/${welt.dateiId}`);
  await teilenOeffnen(page);
});

Then("zeigt der Teilen-Dialog den Abschnitt {string}", async ({ page }, titel: string) => {
  await expect(teilenDialog(page).getByRole("heading", { name: titel, exact: true })).toBeVisible();
});

Then("ist der Schalter „Betrachter und Kommentierende dürfen exportieren“ eingeschaltet", async ({ page }) => {
  await expect(exportSchalter(page)).toBeChecked();
});

Then("ist der Schalter „Betrachter und Kommentierende dürfen exportieren“ ausgeschaltet", async ({ page }) => {
  await expect(exportSchalter(page)).not.toBeChecked();
});

When("ich den Schalter „Betrachter und Kommentierende dürfen exportieren“ ausschalte", async ({ page }) => {
  await exportSchalter(page).click();
});

When("ich den Schalter „Betrachter und Kommentierende dürfen exportieren“ einschalte", async ({ page }) => {
  await exportSchalter(page).click();
});

When("ich den Teilen-Dialog schließe, die Seite neu lade und den Teilen-Dialog wieder öffne", async ({ page }) => {
  await teilenDialog(page).getByRole("button", { name: "Schließen" }).first().click();
  await expect(teilenDialog(page)).toBeHidden();
  await page.reload();
  await teilenOeffnen(page);
});

When("ich im Personenfeld den Namen von {string} tippe und die Person aus der Vorschlagsliste wähle", async ({ page, welt }, person: string) => {
  const feld = teilenDialog(page).getByRole("combobox", { name: "Person, Team oder E-Mail" });
  await feld.click();
  await feld.pressSequentially(personName(welt, person));
  await page.getByRole("option", { name: new RegExp(personName(welt, person)) }).first().click();
});

When("ich als Recht für die Einladung {string} wähle", async ({ page }, recht: string) => {
  await teilenDialog(page).getByRole("combobox", { name: "Recht für die Einladung" }).selectOption({ label: recht });
});

Then("erscheint die Meldung, dass die Datei für {string} freigegeben ist", async ({ page, welt }, person: string) => {
  await expect(page.getByText(new RegExp(`Für (${personName(welt, person)}|${mailZuName(welt, person)}) freigegeben`)).first()).toBeVisible();
});

const zugriffsEintrag = (page: Page, welt: Welt, person: string) =>
  teilenDialog(page).getByRole("list", { name: "Personen und Teams mit Zugriff" }).getByRole("listitem").filter({ hasText: personName(welt, person) });

Then("steht unter „Wer hat Zugriff“ {string} mit dem Vermerk „direkt eingeladen“ und dem Recht {string}", async ({ page, welt }, person: string, recht: string) => {
  const e = zugriffsEintrag(page, welt, person);
  await expect(e).toContainText("direkt eingeladen");
  await expect(e.getByRole("combobox", { name: `Recht von ${personName(welt, person)}` }).locator("option:checked")).toHaveText(recht);
});

When("ich bei {string} auf „Zugriff entfernen“ klicke", async ({ page, welt }, person: string) => {
  await zugriffsEintrag(page, welt, person).getByRole("button", { name: "Zugriff entfernen" }).click();
});

Then("steht {string} nicht mehr unter „Wer hat Zugriff“", async ({ page, welt }, person: string) => {
  await expect(zugriffsEintrag(page, welt, person)).toHaveCount(0);
});

Then("ist unter „Allgemeiner Zugriff“ {string} gewählt", async ({ page }, wahl: string) => {
  await expect(teilenDialog(page).getByRole("radiogroup", { name: "Allgemeiner Zugriff" }).getByRole("radio", { name: new RegExp(`^${wahl}`) })).toBeChecked();
});

When("ich unter „Allgemeiner Zugriff“ {string} wähle", async ({ page }, wahl: string) => {
  await teilenDialog(page).getByRole("radiogroup", { name: "Allgemeiner Zugriff" }).getByRole("radio", { name: new RegExp(`^${wahl}`) }).click();
});

async function anderesMitglied(moqli: MoqliApi, welt: Welt, playwright: Parameters<typeof MoqliApi.anmelden>[0]) {
  const mail = welt.ids["person:Anderes Mitglied"] ?? await mitgliedAnlegen(moqli, welt, "Anderes Mitglied");
  welt.personen[mail] ??= await MoqliApi.anmelden(playwright, mail, PASSWORT);
  return welt.personen[mail]!;
}

Then("darf ein anderes Mitglied der Organisation die Datei nicht mehr öffnen", async ({ moqli, welt, playwright }) => {
  const ctx = await anderesMitglied(moqli, welt, playwright);
  await expect.poll(async () => (await ctx.get(`/api/files/${welt.dateiId}`)).status()).toBeGreaterThanOrEqual(400);
});

Then("darf ein anderes Mitglied der Organisation die Datei wieder öffnen", async ({ moqli, welt, playwright }) => {
  const ctx = await anderesMitglied(moqli, welt, playwright);
  await expect.poll(async () => (await ctx.get(`/api/files/${welt.dateiId}`)).status()).toBe(200);
});

// ---------- IP-Sperren ----------

When("ich die Richtlinien speichere", async ({ page }) => {
  await page.getByRole("main").getByRole("button", { name: "Speichern", exact: true }).click();
});

Then("enthält die Netzliste der Organisation die eigene Adresse", async ({ moqli }) => {
  const p = (await moqli.get(`/api/orgs/${await moqli.orgId()}/policy`)).json as { ipAllowlist: string[]; currentIp: string };
  expect(p.ipAllowlist).toContain(p.currentIp);
});

When("die Netzliste der Organisation wieder leer ist", async ({ moqli }) => {
  await moqli.patch(`/api/orgs/${await moqli.orgId()}/policy`, { ipAllowlist: [] });
});

// Eine andere Absenderadresse lässt sich im Browser nicht herstellen: die Sperre meldet der Server über /api/me –
// diese Antwort wird hier nachgestellt (die Sperre selbst prüft der Servertest ip-sperre.test.ts)
Given("der Server meldet für meine Adresse {string} eine IP-Sperre der Organisation {string}", async ({ page }, ip: string, org: string) => {
  await page.route("**/api/me", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const r = await route.fetch();
    await route.fulfill({ response: r, json: { ...(await r.json()), ipBlocked: { org, ip } } });
  });
  await page.goto("/");
});
