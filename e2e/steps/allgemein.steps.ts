/**
 * Gemeinsamer Schritt-Katalog (bereichsübergreifend). Formulierungen fachlich, Lokatoren über Rollen und
 * zugängliche Namen (getByRole/getByLabel/getByText) – keine CSS-Selektoren, keine festen Wartezeiten.
 * Bereichsspezifische Schritte liegen in steps/<bereich>.steps.ts. Vor neuen Schritten hier nachsehen.
 */
import { ADMIN, expect, Given, Then, When } from "./fixtures.ts";
import { PASSWORT } from "../support/konto.ts";

// ---------- Anmeldung und Sitzung ----------

Given("ich bin nicht angemeldet", async ({ context }) => {
  await context.clearCookies();
});

Given("ich bin als Administration angemeldet", async () => {
  // Standard: storageState der Admin-Sitzung (playwright.config.ts) – nichts zu tun
});

Given("es gibt eine Person {string} mit der Rolle {string}", async ({ moqli, welt }, email: string, rolle: string) => {
  const adresse = email.replace("{lauf}", welt.lauf);
  const orgId = await moqli.orgId();
  const r = await moqli.post(`/api/orgs/${orgId}/members`, { email: adresse, name: adresse.split("@")[0], role: rolle, password: PASSWORT });
  expect([201, 409], r.text).toContain(r.status);
  welt.ids[`person:${email}`] = adresse;
});

Given("ich bin als {string} angemeldet", async ({ context, page, welt }, email: string) => {
  const adresse = welt.ids[`person:${email}`] ?? email;
  await context.clearCookies();
  const r = await page.request.post("/api/auth/login", { data: { email: adresse, password: PASSWORT } });
  expect(r.status(), await r.text()).toBe(200);
});

When("ich mich mit der E-Mail-Adresse der Administration und dem Passwort {string} anmelde", async ({ page }, passwort: string) => {
  await page.goto("/login");
  await page.getByLabel("E-Mail-Adresse").fill(ADMIN.email);
  await page.getByLabel("Passwort").fill(passwort === "<richtig>" ? ADMIN.password : passwort);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
});

// ---------- Navigation ----------

When("ich die Startseite öffne", async ({ page }) => {
  await page.goto("/");
});

When("ich die Seite {string} öffne", async ({ page }, pfad: string) => {
  await page.goto(pfad);
});

When("ich die Datei öffne", async ({ page, welt }) => {
  await page.goto(`/file/${welt.dateiId}`);
  await expect(page.getByRole("tab", { name: "Ebenen" }).or(page.getByText("Ebenen", { exact: true })).first()).toBeVisible();
  // Mit ungespeichertem Live-Stand startet der Editor das Bearbeiten selbst; solange es startet, ist der Knopf gesperrt
  // und Tastenkürzel des Editors (z. B. „F“) gehen ins Leere (T235 in Volläufen). Erst weiter, wenn es läuft bzw. nicht startet.
  const umschalter = page.getByRole("button", { name: "Bearbeiten beenden" }).or(page.getByRole("button", { name: "Bearbeiten (gemeinsam, live)" }));
  if (await umschalter.count()) await expect(umschalter.first()).toBeEnabled({ timeout: 15_000 });
});

// ---------- Testdaten über die REST-Schnittstelle ----------

Given("ein Projekt {string}", async ({ moqli, welt }, name: string) => {
  welt.projektId = await moqli.neuesProjekt(`${name} ${welt.lauf}`);
  welt.ids[`projekt:${name}`] = welt.projektId;
});

Given("eine leere Datei {string}", async ({ moqli, welt }, name: string) => {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `${name} ${welt.lauf}`);
  welt.dateiId = f.id; welt.seiteId = f.seite;
  welt.ids[`datei:${name}`] = f.id;
});

Given("eine Datei mit den Frames {string}", async ({ moqli, welt }, liste: string) => {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Frames ${welt.lauf}`);
  welt.dateiId = f.id; welt.seiteId = f.seite;
  const namen = liste.split(",").map((s) => s.trim()).filter(Boolean);
  const ops = namen.map((name, i) => ({ op: "create", ref: `f${i}`, type: "frame", parent: f.seite, props: { name, x: i * 500, y: 0, width: 400, height: 300 } }));
  const refs = await moqli.aendern(f.id, ops);
  namen.forEach((n, i) => { welt.ids[`frame:${n}`] = refs[`f${i}`]!; });
});

// ---------- Prüfungen ----------

Then("sehe ich die Überschrift {string}", async ({ page }, text: string) => {
  await expect(page.getByRole("heading", { name: text }).first()).toBeVisible();
});

Then("sehe ich den Text {string}", async ({ page }, text: string) => {
  await expect(page.getByText(text).first()).toBeVisible();
});

Then("sehe ich den Text {string} nicht", async ({ page }, text: string) => {
  await expect(page.getByText(text)).toHaveCount(0);
});

Then("bin ich auf der Seite {string}", async ({ page }, pfad: string) => {
  await expect(page).toHaveURL(new RegExp(`${pfad.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\?|$)`));
});

Then("erscheint die Meldung {string}", async ({ page }, text: string) => {
  await expect(page.getByText(text).first()).toBeVisible();
});

Then("antwortet die Schnittstelle mit Status {int}", async ({ welt }, status: number) => {
  expect(welt.antwort?.status, welt.antwort?.text).toBe(status);
});

// ---------- Bedienung ----------

When("ich auf {string} klicke", async ({ page }, name: string) => {
  await page.getByRole("button", { name, exact: true }).or(page.getByRole("link", { name, exact: true })).or(page.getByRole("menuitem", { name, exact: true })).first().click();
});

When("ich im Feld {string} {string} eingebe", async ({ page }, feld: string, wert: string) => {
  await page.getByLabel(feld).fill(wert);
});

// ── Seitenleiste ─────────────────────────────────────────────────────────────
Then("enthält die Seitenleiste {string}", async ({ page }, liste: string) => {
  const leiste = page.locator("aside.sidebar");
  for (const eintrag of liste.split(",").map((s) => s.trim()).filter(Boolean)) {
    await expect(leiste.getByRole("link", { name: eintrag, exact: true })).toBeVisible();
  }
});

Then("steht in der Seitenleiste der Name der Administration", async ({ page }) => {
  await expect(page.getByRole("navigation", { name: "Konto" }).getByRole("link", { name: ADMIN.name })).toBeVisible();
});
