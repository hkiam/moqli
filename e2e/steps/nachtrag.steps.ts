/**
 * Nachtrag: Schritte für die Testfälle MOQLI-T274 … T287 (Wellen 14–17), die quer über mehrere Bereiche liegen:
 * Verwaltung (Mitgliedersuche, Sitzungen, Anmeldedienste), Webhook-Zustellungen, Tastaturlayout, erster Seitenwechsel,
 * Zwei-Faktor-Anmeldung, „Mit mir geteilt“, Bibliotheksanalyse, Export, Dev Mode, Motion und Text auf Pfad.
 * Vorhandene Schritte anderer Dateien werden in den Features mitbenutzt; hier steht nur, was dort fehlt.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Locator, Page } from "@playwright/test";
import { ADMIN, expect, Given, MoqliApi, Then, When, type Welt } from "./fixtures.ts";
import { BASE_URL, PASSWORT } from "../support/konto.ts";
import { ansichtAuf, Dokument, esc, fenster, seitenZeile, ziehe } from "../support/editor.ts";
import { abschnittOeffnen, inspektor, knotenRoh } from "../support/devexport.ts";
import { entpacken, formatVon, herunterladen, heruntergeladen } from "../support/dateien.ts";
import { dateiMit } from "../support/komponenten.ts";
import { totpCode } from "../../apps/server/src/totp.ts";

// ---------- Hilfen ----------

const IST_MAC = process.platform === "darwin";
const personName = (welt: Welt, name: string) => `${name} ${welt.lauf}`;
const adresse = (welt: Welt, mail: string) => welt.ids[`person:${mail}`] ?? mail.replace("{lauf}", welt.lauf);

/** Namen bekannter Personen im Text um den Laufzusatz ergänzen („Anna Berg“ → „Anna Berg 3-xyz“) */
function mitLauf(welt: Welt, text: string) {
  let t = text;
  for (const k of Object.keys(welt.ids)) {
    if (!k.startsWith("person:") || k.includes("@")) continue;
    const name = k.slice("person:".length);
    t = t.split(name).join(personName(welt, name));
  }
  return t;
}

const mitgliederTabelle = (page: Page) => page.getByRole("main").getByRole("table");
const zeileVon = (page: Page, welt: Welt, name: string) => mitgliederTabelle(page).getByRole("row").filter({ hasText: personName(welt, name) });
const abschnitt = (page: Page, titel: string) => page.locator("section").filter({ has: page.getByRole("heading", { name: titel, exact: true }) });

/** „⌘Ä“ → auf Windows/Linux „Strg+Ä“ (so zeigt Moqli Kürzel dort an) */
const kuerzelAnzeige = (k: string) => (IST_MAC ? k : k.replace(/^⌘/, "Strg+"));

async function userId(moqli: MoqliApi, email: string): Promise<string> {
  const orgId = await moqli.orgId();
  const r = await moqli.ok(moqli.get(`/api/orgs/${orgId}/members`));
  const liste: any[] = Array.isArray(r) ? r : r.members;
  const m = liste.find((x) => x.email === email);
  expect(m, `Mitglied ${email}`).toBeTruthy();
  return m.userId ?? m.id;
}

// ================================================================== Verwaltung (T275, T280)

Given("das Mitglied {string} mit der Adresse {string} gehört zur Organisation", async ({ moqli, welt }, name: string, mail: string) => {
  const orgId = await moqli.orgId();
  const email = mail.replace("@", `.${welt.lauf}@`);
  const r = await moqli.post(`/api/orgs/${orgId}/members`, { email, name: personName(welt, name), role: "member", password: PASSWORT });
  expect([200, 201], r.text).toContain(r.status);
  welt.ids[`person:${name}`] = email;
});

When("ich in der Mitgliedersuche {string} eingebe", async ({ page, welt }, text: string) => {
  // Laufzusatz als zweites Suchwort: parallele Läufe legen gleichnamige Personen an
  await page.getByRole("searchbox", { name: "Mitglieder suchen" }).or(page.getByLabel("Mitglieder suchen")).first().fill(`${text} ${welt.lauf}`);
});

When("ich die Mitgliedersuche leere", async ({ page }) => {
  await page.getByRole("searchbox", { name: "Mitglieder suchen" }).or(page.getByLabel("Mitglieder suchen")).first().fill("");
});

Then("steht nur {string} in der Mitgliedertabelle und daneben {string}", async ({ page, welt }, name: string, zaehler: string) => {
  const zeilen = mitgliederTabelle(page).getByRole("row").filter({ has: page.getByRole("cell") });
  await expect(zeilen).toHaveCount(1);
  await expect(zeilen.first()).toContainText(personName(welt, name));
  await expect(page.getByText(new RegExp(`^${esc(zaehler)} \\d+ Mitglieder$`))).toBeVisible();
});

When("ich bei {string} die Rolle {string} wähle", async ({ page, welt }, name: string, rolle: string) => {
  await zeileVon(page, welt, name).getByRole("combobox").selectOption({ label: rolle });
});

Then("fragt die Verwaltung {string} mit dem Hinweis {string}", async ({ page, welt }, titel: string, hinweis: string) => {
  const d = page.getByRole("alertdialog");
  await expect(d).toBeVisible();
  await expect(d).toContainText(mitLauf(welt, titel));
  await expect(d).toContainText(hinweis);
});

When("ich die Rückfrage der Verwaltung abbreche", async ({ page }) => {
  const d = page.getByRole("alertdialog");
  await d.getByRole("button", { name: "Abbrechen" }).click();
  await expect(d).toBeHidden();
});

Given("{string} ist zusätzlich in einem zweiten Browser angemeldet", async ({ playwright, welt }, mail: string) => {
  welt.personen["zweiter Browser"] = await MoqliApi.anmelden(playwright, adresse(welt, mail), PASSWORT);
});

When("ich in den Kontoeinstellungen „Sitzungen und Geräte“ öffne", async ({ page }) => {
  await page.goto("/settings#sitzungen");
  await expect(page.getByRole("heading", { name: "Sitzungen und Geräte" })).toBeVisible();
});

Then("ist unter „Sitzungen und Geräte“ eine Sitzung als „Diese Sitzung“ markiert und die IP-Adresse nur gekürzt angezeigt", async ({ page }) => {
  const tabelle = abschnitt(page, "Sitzungen und Geräte").getByRole("table");
  await expect(tabelle.getByRole("row").filter({ has: page.getByRole("cell") })).toHaveCount(2);
  const meine = tabelle.getByRole("row").filter({ hasText: "Diese Sitzung" });
  await expect(meine).toHaveCount(1);
  // IPv4 auf /24 („127.0.0.x“), IPv6 auf /48
  await expect(meine.getByRole("cell").nth(1)).toHaveText(/(\.x|::\/48|^::1)$/);
});

When("ich unter „Sitzungen und Geräte“ „Alle anderen abmelden“ klicke und bestätige", async ({ page }) => {
  await abschnitt(page, "Sitzungen und Geräte").getByRole("button", { name: "Alle anderen abmelden" }).click();
  const d = page.getByRole("alertdialog");
  await d.getByRole("button", { name: "Abmelden", exact: true }).click();
  await expect(d).toBeHidden();
});

Then("ist der zweite Browser abgemeldet", async ({ welt, page }) => {
  const r = await welt.personen["zweiter Browser"]!.get("/api/me");
  const j = await r.json().catch(() => ({}));
  expect(r.status() === 401 || !j.user, `zweiter Browser noch angemeldet: ${r.status()}`).toBe(true);
  await expect(abschnitt(page, "Sitzungen und Geräte").getByRole("table").getByRole("row").filter({ has: page.getByRole("cell") })).toHaveCount(1);
});

When("ich die Richtlinien über ihre alte Direktadresse aufrufe", async ({ page }) => {
  await page.goto("/admin/policy");
});

Then("ist in der Verwaltung der Reiter {string} › {string} gewählt", async ({ page }, bereich: string, reiter: string) => {
  await expect(page.getByRole("tablist", { name: "Bereiche" }).getByRole("tab", { name: bereich, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tablist", { name: bereich }).getByRole("tab", { name: reiter, exact: true })).toHaveAttribute("aria-selected", "true");
});

const anmeldedienste = (page: Page) => page.getByRole("main").locator(".auth-config");

Then("erklärt der Reiter „Anmeldedienste“, dass Änderungen über die Umgebungsvariablen des Servers laufen", async ({ page }) => {
  await expect(anmeldedienste(page).getByText(/Nur zur Ansicht\. Geändert werden die Anmeldedienste über die Umgebungsvariablen des Servers/)).toBeVisible();
});

Then("enthält der Reiter „Anmeldedienste“ keine Eingabefelder", async ({ page }) => {
  await expect(anmeldedienste(page)).toBeVisible();
  for (const rolle of ["textbox", "combobox", "checkbox", "switch", "spinbutton"] as const) await expect(anmeldedienste(page).getByRole(rolle)).toHaveCount(0);
});

Then("zeigt der Reiter „Anmeldedienste“ {string}", async ({ page }, text: string) => {
  await expect(anmeldedienste(page).getByText(text)).toBeVisible();
});

// ================================================================== Webhook-Zustellungen (T276)

interface Empfaenger { server: Server; status: number; anzahl: number }

Given("ein Projekt-Webhook an einen umschaltbaren Test-Empfänger", async ({ moqli, welt }) => {
  const e: Empfaenger = { server: undefined as unknown as Server, status: 200, anzahl: 0 };
  e.server = createServer((req, res) => {
    req.resume();
    req.on("end", () => { e.anzahl++; res.writeHead(e.status, { "content-type": "text/plain" }).end(e.status === 200 ? "ok vom Test-Empfänger" : "kaputt"); });
  });
  await new Promise<void>((r) => e.server.listen(0, "127.0.0.1", () => r()));
  (welt as any).umschaltEmpfaenger = e;
  const url = `http://127.0.0.1:${(e.server.address() as AddressInfo).port}/hook-${welt.lauf}`;
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`Webhooks ${welt.lauf}`);
  const r = await moqli.ok(moqli.post(`/api/projects/${welt.projektId}/webhooks`, { url, format: "moqli" }));
  welt.ids["webhook-url"] = url;
  welt.ids["webhook"] = r.id;
});

const empfaenger = (welt: Welt) => (welt as any).umschaltEmpfaenger as Empfaenger;
const zustellungen = (page: Page) => page.getByRole("dialog", { name: "Zustellungen" });
const zustellZeilen = (page: Page) => zustellungen(page).getByRole("table", { name: "Zustellungen" }).locator("tr[aria-expanded]");

Given("der Test-Empfänger antwortet mit Status {int}", async ({ welt }, status: number) => { empfaenger(welt).status = status; });
Given("der Test-Empfänger antwortet wieder mit Status {int}", async ({ welt }, status: number) => { empfaenger(welt).status = status; });

Then("steht in den Zustellungen oben {string} mit Status {string} und Dauer", async ({ page }, ereignis: string, status: string) => {
  const z = zustellZeilen(page).first();
  await expect(z.getByRole("cell").nth(1)).toContainText(ereignis);
  await expect(z.getByRole("cell").nth(2)).toHaveText(status);
  await expect(z.getByRole("cell").nth(3)).toHaveText(/^\d+([,.]\d+)? (ms|s)$/);
});

Then("zeigt die oberste Zustellung aufgeklappt die Antwort {string}", async ({ page }, antwort: string) => {
  const z = zustellZeilen(page).first();
  if ((await z.getAttribute("aria-expanded")) !== "true") await z.getByRole("cell").first().click();
  await expect(z).toHaveAttribute("aria-expanded", "true");
  await expect(zustellungen(page).getByText(antwort, { exact: true })).toBeVisible();
});

When("ich in den Zustellungen auf „Test senden“ klicke", async ({ page }) => {
  const vorher = await zustellZeilen(page).count();
  await zustellungen(page).getByRole("button", { name: "Test senden" }).click();
  await expect(zustellZeilen(page)).toHaveCount(vorher + 1);
});

Then("steht in den Zustellungen oben {string} mit Status {string} in Rot", async ({ page }, ereignis: string, status: string) => {
  const z = zustellZeilen(page).first();
  await expect(z.getByRole("cell").nth(1)).toContainText(ereignis);
  const badge = z.getByRole("cell").nth(2).getByText(status, { exact: true });
  await expect(badge).toBeVisible();
  const [r, g, b] = await badge.evaluate((el) => { const m = getComputedStyle(el).color.match(/\d+/g)!.map(Number); return m; });
  expect(r!, `Statusfarbe rgb(${r}, ${g}, ${b}) ist nicht rot`).toBeGreaterThan(Math.max(g!, b!) + 40);
});

When("ich bei der obersten Zustellung „Erneut senden“ klicke", async ({ page }) => {
  const vorher = await zustellZeilen(page).count();
  await zustellZeilen(page).first().getByRole("button", { name: "Erneut senden" }).click();
  await expect(zustellZeilen(page)).toHaveCount(vorher + 1);
});

Then("steht in den Zustellungen oben {string} mit Status {string} und dem Kennzeichen „erneut“", async ({ page }, ereignis: string, status: string) => {
  const z = zustellZeilen(page).first();
  await expect(z.getByRole("cell").nth(1)).toContainText(ereignis);
  await expect(z.getByRole("cell").nth(1)).toContainText("erneut");
  await expect(z.getByRole("cell").nth(2)).toHaveText(status);
});

Then("hat der Test-Empfänger {int} Zustellungen erhalten", async ({ welt }, n: number) => {
  expect(empfaenger(welt).anzahl).toBe(n);
});

When("über die Schnittstelle {int} weitere Tests an den Webhook gehen", async ({ moqli, welt }, n: number) => {
  for (let i = 0; i < n; i++) await moqli.ok(moqli.post(`/api/webhooks/${welt.ids["webhook"]}/test`, {}));
});

Then("enthält das Protokoll des Webhooks höchstens {int} Zustellungen", async ({ page, moqli, welt }, n: number) => {
  const liste = await moqli.ok(moqli.get(`/api/webhooks/${welt.ids["webhook"]}/deliveries`));
  expect(liste.length).toBeLessThanOrEqual(n);
  await zustellungen(page).getByRole("button", { name: "Aktualisieren" }).click();
  await expect(zustellZeilen(page)).toHaveCount(Math.min(n, liste.length));
  empfaenger(welt).server.close();
});

// ================================================================== Tastaturlayout (T286), erster Seitenwechsel (T283)

/** Zeichen je Tastenlage einer deutschen Mac-Tastatur, wie `navigator.keyboard.getLayoutMap()` sie liefert */
const DEUTSCH: Record<string, string> = {
  KeyQ: "q", KeyW: "w", KeyE: "e", KeyR: "r", KeyT: "t", KeyY: "z", KeyZ: "y", KeyU: "u", KeyI: "i", KeyO: "o", KeyP: "p",
  KeyA: "a", KeyS: "s", KeyD: "d", KeyF: "f", KeyG: "g", KeyH: "h", KeyJ: "j", KeyK: "k", KeyL: "l", KeyX: "x", KeyC: "c",
  KeyV: "v", KeyB: "b", KeyN: "n", KeyM: "m", BracketLeft: "ü", BracketRight: "+", Semicolon: "ö", Quote: "ä", Backslash: "#",
  Minus: "ß", Equal: "´", Slash: "-", Comma: ",", Period: ".", Backquote: "^", IntlBackslash: "<",
};

Given("der Browser meldet ein deutsches Tastaturlayout", async ({ page }) => {
  await page.addInitScript((tabelle) => {
    const kb = { getLayoutMap: async () => new Map(Object.entries(tabelle)), addEventListener() {}, removeEventListener() {} };
    Object.defineProperty(Navigator.prototype, "keyboard", { configurable: true, get: () => kb });
    try { localStorage.removeItem("moqli.editorPrefs"); } catch { /* ohne Speicher */ }
  }, DEUTSCH);
});

const kuerzelSuche = (page: Page) => page.getByRole("textbox", { name: "Kürzel suchen" });

Then("steht unter „Tastaturkürzel“ beim Tastaturlayout {string}", async ({ page }, text: string) => {
  const auswahl = page.getByRole("combobox", { name: "Tastaturlayout" });
  await expect(auswahl.locator("option:checked")).toHaveText(text);
});

/** Zeile eines Befehls in der Kürzelübersicht (Suche auf den Befehl eingrenzen) */
async function befehlsZeile(page: Page, befehl: string): Promise<Locator> {
  await kuerzelSuche(page).fill(befehl);
  return page.getByRole("listitem").filter({ has: page.getByText(befehl, { exact: true }) });
}

Then("zeigt die Kürzelübersicht bei {string} {string} und nicht {string}", async ({ page }, befehl: string, ja: string, nein: string) => {
  const zeile = await befehlsZeile(page, befehl);
  // jedes Kürzel hat einen Knopf „<Kürzel> entfernen“
  await expect(zeile.getByRole("button", { name: `${kuerzelAnzeige(ja)} entfernen`, exact: true })).toBeVisible();
  await expect(zeile.getByRole("button", { name: `${kuerzelAnzeige(nein)} entfernen`, exact: true })).toHaveCount(0);
  await kuerzelSuche(page).fill("");
});

When("ich unter „Tastaturkürzel“ das Tastaturlayout {string} wähle", async ({ page }, layout: string) => {
  await page.getByRole("combobox", { name: "Tastaturlayout" }).selectOption({ label: layout });
});

When("ich auf der deutschen Tastatur {string} drücke", async ({ page }, kuerzel: string) => {
  // Tastendruck wie von einer deutschen Tastatur (Zeichen und Lage), über das DevTools-Protokoll: ⌘+ → „+“ an BracketRight, ⌘Ä → „ä“ an Quote
  const zeichen = kuerzel.replace(/^⌘/, "").toLowerCase();
  const code = Object.entries(DEUTSCH).find(([, z]) => z === zeichen)?.[0];
  expect(code, `Taste für „${zeichen}“`).toBeTruthy();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const cdp = await page.context().newCDPSession(page);
  const modifiers = IST_MAC ? 4 : 2;
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: zeichen, code, modifiers, windowsVirtualKeyCode: 0 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: zeichen, code, modifiers, windowsVirtualKeyCode: 0 });
  await cdp.detach();
});


When("ich in der Seitenliste zum ersten Mal auf {string} wechsle", async ({ page, welt }, seite: string) => {
  await seitenZeile(page, seite).click();
  await expect(seitenZeile(page, seite)).toHaveAttribute("aria-current", "page");
  welt.seiteId = welt.ids[`seite:${seite}`];
});

// ================================================================== Zwei-Faktor-Anmeldung (T279)

const zweiFaktor = (page: Page) => abschnitt(page, "Passkeys und Zwei-Faktor-Anmeldung");

When("ich unter „Passkeys und Zwei-Faktor-Anmeldung“ die Authenticator-App einrichte", async ({ page }) => {
  await zweiFaktor(page).getByRole("button", { name: "Einrichten", exact: true }).click();
});

Then("zeigt der Dialog „Authenticator-App einrichten“ einen QR-Code und den Schlüssel zum Abtippen", async ({ page, welt }) => {
  const d = page.getByRole("dialog", { name: "Authenticator-App einrichten" });
  await expect(d.getByRole("img", { name: "QR-Code für die Authenticator-App" })).toBeVisible();
  const schluessel = d.getByText(/^[A-Z2-7]{4}( [A-Z2-7]{1,4})+$/);
  await expect(schluessel).toBeVisible();
  welt.ids["totp"] = (await schluessel.innerText()).replace(/\s+/g, "");
  expect(welt.ids["totp"]!.length).toBe(32);
});

When("ich im Dialog den aktuellen Code der Authenticator-App eingebe und bestätige", async ({ page, welt }) => {
  const d = page.getByRole("dialog", { name: "Authenticator-App einrichten" });
  await d.getByLabel("2. Code aus der App eingeben").fill(totpCode(welt.ids["totp"]!, Date.now()));
  await d.getByRole("button", { name: "Bestätigen" }).click();
});

Then("zeigt Moqli einmalig {int} Wiederherstellungscodes", async ({ page, welt }, n: number) => {
  const d = page.getByRole("dialog", { name: "Wiederherstellungscodes" });
  await expect(d.getByText("Diese Codes werden nur jetzt angezeigt.", { exact: false })).toBeVisible();
  const codes = d.getByRole("listitem");
  await expect(codes).toHaveCount(n);
  welt.ids["wiederherstellung"] = (await codes.allInnerTexts()).map((c) => c.trim()).join(" ");
  await expect(d.getByRole("button", { name: "Fertig" })).toBeDisabled();
});

When("ich bestätige, dass ich die Wiederherstellungscodes aufbewahrt habe", async ({ page }) => {
  const d = page.getByRole("dialog", { name: "Wiederherstellungscodes" });
  await d.getByRole("checkbox", { name: "Ich habe die Codes sicher aufbewahrt" }).check();
  await d.getByRole("button", { name: "Fertig" }).click();
  await expect(d).toBeHidden();
});

Then("steht die Zwei-Faktor-Anmeldung auf „Aktiv“", async ({ page }) => {
  await expect(zweiFaktor(page).getByText("Aktiv", { exact: true })).toBeVisible();
  await expect(zweiFaktor(page).getByText("Eingerichtet", { exact: true })).toBeVisible();
});

When("ich mich abmelde und als {string} mit Passwort anmelde", async ({ page, context, welt }, mail: string) => {
  await context.clearCookies();
  await page.goto("/login");
  await page.getByLabel("E-Mail-Adresse").fill(adresse(welt, mail));
  await page.getByLabel("Passwort").fill(PASSWORT);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  welt.ids["anmeldung"] = adresse(welt, mail);
});

Then("fragt die Anmeldung nach dem „Code aus der Authenticator-App“", async ({ page }) => {
  await expect(page.getByLabel("Code aus der Authenticator-App")).toBeVisible();
});

When("ich bei der Anmeldung den nächsten Code der Authenticator-App eingebe", async ({ page, welt }) => {
  // Code des nächsten 30-s-Schritts (liegt im erlaubten Fenster): der Code der Einrichtung gilt nicht noch einmal
  welt.ids["letzter-code"] = totpCode(welt.ids["totp"]!, Date.now() + 30_000);
  await page.getByLabel("Code aus der Authenticator-App").fill(welt.ids["letzter-code"]!);
  await page.getByRole("button", { name: "Bestätigen" }).click();
});

Then("bin ich angemeldet und sehe die Startseite", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "Zuletzt bearbeitet" })).toBeVisible();
});

/** zweiter Anmeldeversuch über die Schnittstelle mit einem schon benutzten Code */
async function zweiterVersuch(playwright: { request: { newContext(o: object): Promise<import("@playwright/test").APIRequestContext> } }, email: string, code: string) {
  const ctx = await playwright.request.newContext({ baseURL: BASE_URL });
  const r = await ctx.post("/api/auth/login", { data: { email, password: PASSWORT } });
  const j = await r.json();
  expect(j.mfa?.ticket, JSON.stringify(j)).toBeTruthy();
  const r2 = await ctx.post("/api/auth/login/2fa", { data: { ticket: j.mfa.ticket, code } });
  const status = r2.status();
  await ctx.dispose();
  return status;
}

Then("nimmt die Anmeldung denselben Code kein zweites Mal an", async ({ playwright, welt }) => {
  expect(await zweiterVersuch(playwright, welt.ids["anmeldung"]!, welt.ids["letzter-code"]!)).toBeGreaterThanOrEqual(400);
});

When("ich „Wiederherstellungscode verwenden“ wähle und den ersten Wiederherstellungscode eingebe", async ({ page, welt }) => {
  await page.getByRole("button", { name: "Wiederherstellungscode verwenden" }).click();
  await page.getByLabel("Wiederherstellungscode").fill(welt.ids["wiederherstellung"]!.split(" ")[0]!);
  await page.getByRole("button", { name: "Bestätigen" }).click();
});

Then("nimmt die Anmeldung den ersten Wiederherstellungscode kein zweites Mal an", async ({ playwright, welt }) => {
  expect(await zweiterVersuch(playwright, welt.ids["anmeldung"]!, welt.ids["wiederherstellung"]!.split(" ")[0]!)).toBeGreaterThanOrEqual(400);
});

Then("sind laut Kontoeinstellungen noch {string} Wiederherstellungscodes übrig", async ({ page }, anzahl: string) => {
  await page.goto("/settings#zwei-faktor");
  await expect(zweiFaktor(page).getByText(`${anzahl} übrig`, { exact: false })).toBeVisible();
});

// ================================================================== Mit mir geteilt, Bibliotheksanalyse (T284)

async function eingeschraenktesProjekt(moqli: MoqliApi, name: string): Promise<string> {
  const p = await moqli.ok(moqli.post(`/api/orgs/${await moqli.orgId()}/projects`, { name, defaultRole: null }));
  return p.id;
}

Given("die Datei {string} ist direkt für {string} freigegeben", async ({ moqli, welt }, datei: string, mail: string) => {
  const pid = await eingeschraenktesProjekt(moqli, `Geheim ${welt.lauf}`);
  const f = await moqli.neueDatei(pid, `${datei} ${welt.lauf}`);
  await moqli.ok(moqli.post(`/api/files/${f.id}/invite`, { email: adresse(welt, mail), role: "viewer" }));
  welt.ids[`datei:${datei}`] = f.id;
});

Given("das Projekt {string} ist über ein Team für {string} freigegeben", async ({ moqli, welt }, projekt: string, mail: string) => {
  const orgId = await moqli.orgId();
  const uid = await userId(moqli, adresse(welt, mail));
  const team = await moqli.ok(moqli.post(`/api/orgs/${orgId}/teams`, { name: `Team ${welt.lauf}`, members: [uid] }));
  const pid = await eingeschraenktesProjekt(moqli, `${projekt} ${welt.lauf}`);
  await moqli.neueDatei(pid, `Inhalt ${welt.lauf}`);
  await moqli.ok(moqli.put(`/api/projects/${pid}/grants`, { grants: [{ subjectType: "team", subjectId: team.id, role: "editor" }] }));
});

Given("die Datei {string} ist für alle in der Organisation sichtbar", async ({ moqli, welt }, datei: string) => {
  const pid = await moqli.neuesProjekt(`Offen ${welt.lauf}`);
  await moqli.neueDatei(pid, `${datei} ${welt.lauf}`);
});

const geteilt = (page: Page) => page.getByRole("listbox", { name: "Mit mir geteilt" });
const geteiltEintrag = (page: Page, welt: Welt, art: "Datei" | "Projekt", name: string) => geteilt(page).getByRole("option", { name: `${art} ${name} ${welt.lauf}`, exact: true });

Then("stehen in „Mit mir geteilt“ die Datei {string} und das Projekt {string} mit „Geteilt von“, „Geteilt am“ und Rolle", async ({ page, welt }, datei: string, projekt: string) => {
  for (const spalte of ["Geteilt von", "Geteilt am", "Rolle"]) await expect(geteilt(page).getByRole("button", { name: new RegExp(`^${spalte}`) })).toBeVisible();
  const d = geteiltEintrag(page, welt, "Datei", datei), p = geteiltEintrag(page, welt, "Projekt", projekt);
  await expect(d).toBeVisible();
  await expect(p).toBeVisible();
  await expect(d).toContainText(ADMIN.name);
  await expect(d).toContainText("Ansehen");
  await expect(p).toContainText(`(Team Team ${welt.lauf})`);
  await expect(p).toContainText("Bearbeiten");
});

Then("steht {string} nicht in „Mit mir geteilt“", async ({ page, welt }, name: string) => {
  await expect(geteilt(page).getByRole("option", { name: new RegExp(`${esc(name)} ${esc(welt.lauf)}$`) })).toHaveCount(0);
});

When("ich in „Mit mir geteilt“ nach {string} suche und nach „Geteilt am“ sortiere", async ({ page }, text: string) => {
  await page.getByRole("toolbar", { name: "Ansicht" }).getByRole("textbox", { name: "Suchen" }).fill(text);
  await geteilt(page).getByRole("button", { name: /^Geteilt am/ }).click();
  await expect(geteilt(page).getByRole("button", { name: /^Geteilt am [↑↓]$/ })).toBeVisible();
});

Then("bleibt in „Mit mir geteilt“ nur {string}", async ({ page, welt }, name: string) => {
  await expect(geteilt(page).getByRole("option")).toHaveCount(1);
  await expect(geteiltEintrag(page, welt, "Datei", name)).toBeVisible();
});

When("ich in „Mit mir geteilt“ doppelt auf {string} klicke", async ({ page, welt }, name: string) => {
  await geteiltEintrag(page, welt, "Datei", name).dblclick();
});

Then("öffnet sich die geteilte Datei {string} im Editor", async ({ page, welt }, name: string) => {
  await expect(page).toHaveURL(new RegExp(`/file/${welt.ids[`datei:${name}`]}`));
  await expect(page.getByRole("navigation", { name: "Pfad" }).getByText(`${name} ${welt.lauf}`, { exact: true })).toBeVisible();
});

Then("zeigt „Mit mir geteilt“ {string} mit einer Erklärung", async ({ page }, text: string) => {
  await expect(page.getByText(text, { exact: true })).toBeVisible();
  await expect(page.getByText(/Hier erscheinen Dateien und Projekte, zu denen dich jemand eingeladen hat/)).toBeVisible();
});

Given("ich bin wieder als Administration angemeldet", async ({ context, page }) => {
  await context.clearCookies();
  const r = await page.request.post("/api/auth/login", { data: { email: ADMIN.email, password: ADMIN.password } });
  expect(r.status(), await r.text()).toBe(200);
});

Then("nennt die Bibliotheksanalyse ihren Stand", async ({ page }) => {
  await expect(page.getByRole("main").getByText(/^Stand: /)).toBeVisible();
});

When("ich in der Bibliotheksanalyse auf „Neu berechnen“ klicke", async ({ page }) => {
  const knopf = page.getByRole("main").getByRole("button", { name: "Neu berechnen" });
  await knopf.click();
  await expect(knopf).toBeEnabled({ timeout: 15_000 });
});

Then("listet die Bibliotheksanalyse {string} mit ihrer Version", async ({ page, welt }, name: string) => {
  const zeile = page.getByRole("main").getByRole("row").filter({ has: page.getByRole("link", { name: `${name} ${welt.lauf}`, exact: true }) });
  await expect(zeile).toContainText(/v\d+/);
  await expect(page.getByRole("main").getByText(/^Stand: (gerade eben|vor )/)).toBeVisible();
});

// =====================================================================================================================
// Teil 2: Export (T274), Motion (T281, T282), Dev Mode (T277, T278), Text auf Pfad (T287)
// =====================================================================================================================

/** Rückgängig fasst Änderungen innerhalb von 400 ms zu einem Schritt zusammen (Y.UndoManager captureTimeout) */
const undoSchrittAbschliessen = (page: Page) => page.waitForTimeout(450);
const PNG_1X = [{ format: "png", constraint: { type: "scale", value: 1 }, suffix: "" }];
const geladenVon = (welt: Welt) => { const g = heruntergeladen.get(welt); expect(g, "keine Datei heruntergeladen").toBeTruthy(); return g!; };
/** Text einer heruntergeladenen Datei; bei einem ZIP der erste Eintrag mit der Endung */
function dateiText(welt: Welt, endung: string): string {
  const g = geladenVon(welt);
  if (formatVon(g.daten) === "unbekannt" && g.name.endsWith(".zip")) {
    const e = Object.entries(entpacken(g.daten)).find(([k]) => k.endsWith(endung));
    expect(e, `kein ${endung} im ZIP`).toBeTruthy();
    return e![1].toString("utf8");
  }
  return g.daten.toString("utf8");
}

// ---------- Export (T274) ----------

Given("eine Datei mit den Frames {string} mit PNG-Export und dem um 90° gedrehten Frame {string} von {int} × {int} mit einem Text", async ({ moqli, welt }, liste: string, gedreht: string, b: number, h: number) => {
  const namen = liste.split(",").map((s) => s.trim());
  await dateiMit(moqli, welt, "Export", (seite) => [
    ...namen.map((n, i) => ({ op: "create", ref: `frame:${n}`, type: "frame", parent: seite, props: { name: n, x: i * 500, y: 0, width: 400, height: 300, fill: "#3366ff", exportSettings: PNG_1X } })),
    { op: "create", ref: `frame:${gedreht}`, type: "frame", parent: seite, props: { name: gedreht, x: 0, y: 500, width: b, height: h, fill: "#ffffff", rotation: 90 } },
    { op: "create", ref: "text:Hallo", type: "text", parent: `$frame:${gedreht}`, props: { name: "Hallo", text: "Hallo Export", x: 20, y: 20, fontSize: 24, fill: "#111111" } },
  ]);
});

const exportVorschau = (page: Page) => inspektor(page).locator(".export-preview");

When("ich die Export-Vorschau aufklappe", async ({ page }) => {
  const knopf = inspektor(page).getByRole("button", { name: "Vorschau", exact: true });
  if ((await knopf.getAttribute("aria-expanded")) !== "true") await knopf.click();
  await expect(knopf).toHaveAttribute("aria-expanded", "true");
});

Then("zeigt die Export-Vorschau {string}", async ({ page }, text: string) => {
  await expect(exportVorschau(page).getByText(text)).toBeVisible();
  await expect(exportVorschau(page).getByRole("img")).toBeVisible();
  await undoSchrittAbschliessen(page);
});

/** SVG-Optionen der letzten Export-Zeile: „Text als Pfade“ abschalten und Optionen geschlossen zurücklassen */
async function textAlsPfadeAus(page: Page) {
  const knopf = inspektor(page).getByRole("button", { name: "SVG-Optionen" }).last();
  const kaestchen = page.getByRole("checkbox", { name: "Text als Pfade" });
  // die Optionen schließen sich nach einer Änderung, weil die Zeile neu gezeichnet wird – dann zum Prüfen erneut öffnen
  await expect(async () => {
    if (!(await kaestchen.isVisible())) await knopf.click({ timeout: 2000 });
    if (await kaestchen.isChecked({ timeout: 1000 })) await kaestchen.click({ timeout: 1000 });
    await expect(kaestchen).not.toBeChecked({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  // Esc nur im offenen Popover (sonst hebt Esc auf der Fläche die Auswahl auf)
  if (await kaestchen.isVisible()) await kaestchen.press("Escape", { timeout: 2000 }).catch(() => undefined);
  await expect(kaestchen).toBeHidden();
}

When("ich in den SVG-Optionen „Text als Pfade“ abschalte", async ({ page }) => {
  await undoSchrittAbschliessen(page);
  await textAlsPfadeAus(page);
});

Then("nennt die Export-Vorschau die Dateigröße der SVG", async ({ page }) => {
  await expect(exportVorschau(page).getByText(/^SVG · \d+ × \d+ px · [\d,.]+\s*(B|KB|kB|MB)$/)).toBeVisible();
});

Then("enthält die exportierte SVG-Datei auswählbaren Text", async ({ welt }) => {
  const svg = dateiText(welt, ".svg");
  expect(svg).toMatch(/<text[\s>]/);
  expect(svg).toContain("Hallo Export");
});

When("ich im Abschnitt „Export“ auf „{int} Ebenen exportieren“ klicke", async ({ page, welt }, n: number) => {
  const knopf = inspektor(page).getByRole("button", { name: `${n} Ebenen exportieren`, exact: true });
  heruntergeladen.set(welt, await herunterladen(page, () => knopf.click()));
});

Then("listet „Datei exportieren“ den Slice mit dem Kennzeichen „Slice“ und „1x PNG“", async ({ page }) => {
  const fensterExport = fenster(page, "Datei exportieren");
  const zeile = fensterExport.locator(".file-export-row").filter({ has: page.getByText("Slice", { exact: true }) });
  await expect(zeile).toHaveCount(1);
  await expect(zeile).toContainText("1x PNG");
  await expect(zeile.getByRole("checkbox")).toBeChecked();
});

When("ich im Dialog „Frames als PDF exportieren“ den Umfang „Aktuelle Seite“ wähle und exportiere", async ({ page, welt }) => {
  const d = fenster(page, "Frames als PDF exportieren");
  await d.getByRole("radio", { name: /^Aktuelle Seite/ }).check();
  const knopf = d.getByRole("button", { name: /Frames? als PDF exportieren$/ });
  heruntergeladen.set(welt, await herunterladen(page, () => knopf.click()));
});

Then("enthält das heruntergeladene PDF {int} Seiten, zuletzt eine hochkant", async ({ welt }, n: number) => {
  const g = geladenVon(welt);
  expect(formatVon(g.daten)).toBe("pdf");
  const text = g.daten.toString("latin1");
  expect(text.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0).toBe(n);
  const boxen = [...text.matchAll(/\/MediaBox\s*\[\s*([\d.-]+)\s+([\d.-]+)\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map((m) => ({ b: Number(m[3]) - Number(m[1]), h: Number(m[4]) - Number(m[2]) }));
  expect(boxen.length).toBeGreaterThanOrEqual(n);
  const letzte = boxen[boxen.length - 1]!;
  expect(letzte.h, JSON.stringify(boxen)).toBeGreaterThan(letzte.b);
  expect(boxen.slice(0, -1).every((x) => x.b > x.h), JSON.stringify(boxen)).toBe(true);
});

Then("enthält die Zwischenablage CSS mit {string}", async ({ page }, text: string) => {
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(text);
});

// ---------- Motion (T281, T282) ----------

const SPUR: Record<string, string> = { "Position X": "x", "Position Y": "y", Breite: "width", Höhe: "height", Drehung: "rotation", Skalierung: "scale", Deckkraft: "opacity", Füllung: "fill", Eckenradius: "cornerRadius" };
const VERLAUF: Record<string, number[]> = { Abbremsen: [0, 0, 0.58, 1], Beschleunigen: [0.42, 0, 1, 1], Linear: [0, 0, 1, 1], Überschwingen: [0.45, 1.45, 0.8, 1] };
const spur = (name: string) => { const k = SPUR[name]; if (!k) throw new Error(`Unbekannte Spur ${name}`); return k; };
const zeitleiste = (page: Page) => page.getByRole("region", { name: "Zeitleiste" });
const animationAbschnitt = (page: Page) => page.getByRole("region", { name: "Animation" });

async function motionVon(moqli: MoqliApi, welt: Welt, ebene: string): Promise<any> {
  return (await knotenRoh(moqli, welt.dateiId!, welt.ids[`ebene:${ebene}`]!)).motion;
}
const dauer = (m: any): number => m?.duration ?? Math.max(0, ...Object.values(m?.tracks ?? {}).flatMap((ks: any) => ks.map((k: any) => k.t)));

Given("eine Datei mit dem Bildschirm {string} und darin dem Rechteck {string}", async ({ moqli, welt }, frame: string, rechteck: string) => {
  await dateiMit(moqli, welt, "Motion", (seite) => [
    { op: "create", ref: `frame:${frame}`, type: "frame", parent: seite, props: { name: frame, x: 0, y: 0, width: 375, height: 667, fill: "#ffffff" } },
    { op: "create", ref: `ebene:${rechteck}`, type: "rectangle", parent: `$frame:${frame}`, props: { name: rechteck, x: 40, y: 120, width: 295, height: 160, fill: "#3366ff", cornerRadius: 12 } },
  ]);
});

When("ich im Abschnitt „Animation“ die Vorlage {string} anwende", async ({ page }, vorlage: string) => {
  if (!(await animationAbschnitt(page).isVisible())) await abschnittOeffnen(page, "Animation");
  await animationAbschnitt(page).getByRole("button", { name: vorlage, exact: true }).click();
  await expect(animationAbschnitt(page).getByRole("button", { name: "Animation entfernen" })).toBeVisible();
});

Then("hat {string} im Dokument eine Animation mit den Spuren {string} und je {int} Keyframes", async ({ moqli, welt }, ebene: string, liste: string, n: number) => {
  const soll = liste.split(",").map((s) => spur(s.trim())).sort();
  await expect.poll(async () => {
    const m = await motionVon(moqli, welt, ebene);
    return Object.entries(m?.tracks ?? {}).filter(([, ks]: any) => ks?.length).map(([k, ks]: any) => `${k}:${ks.length}`).sort();
  }, { timeout: 10_000 }).toEqual(soll.map((k) => `${k}:${n}`));
});

Then("hat {string} im Dokument keine Animation mehr", async ({ moqli, welt }, ebene: string) => {
  await expect.poll(async () => Object.keys((await motionVon(moqli, welt, ebene))?.tracks ?? {}).length, { timeout: 10_000 }).toBe(0);
});

When("ich die Zeitleiste öffne", async ({ page }) => {
  await animationAbschnitt(page).getByRole("button", { name: "Zeitleiste öffnen" }).click();
  await expect(zeitleiste(page)).toBeVisible();
});

const keyframes = (page: Page, eigenschaft: string) => zeitleiste(page).getByRole("button", { name: new RegExp(`^Keyframe ${esc(eigenschaft)} bei`) }).and(page.locator(":not(.sum)"));

Then("zeigt die Zeitleiste die Keyframes {string} von {string}", async ({ page }, liste: string, ebene: string) => {
  await expect(zeitleiste(page)).toContainText(ebene);
  for (const e of liste.split(",").map((s) => s.trim())) {
    await expect(keyframes(page, e)).toHaveCount(2);
  }
});

async function xMitte(l: Locator) { const b = (await l.boundingBox())!; return b.x + b.width / 2; }

When("ich den Abspielkopf der Zeitleiste in die Mitte der Animation ziehe", async ({ page }) => {
  const k = keyframes(page, "Deckkraft");
  const x0 = await xMitte(k.first()), x1 = await xMitte(k.last());
  const lineal = zeitleiste(page).locator(".mt-ruler .mt-lane");
  const b = (await lineal.boundingBox())!;
  const y = b.y + b.height / 2;
  await ziehe(page, { x: x0 + 2, y }, { x: (x0 + x1) / 2, y }, { schritte: 6 });
});

const deckkraftFeld = (page: Page) => animationAbschnitt(page).getByRole("group", { name: /^Eigenschaften bei/ })
  .getByText("Deckkraft (%)", { exact: true }).locator("xpath=following-sibling::input[1]");

Then("zeigt der Abschnitt „Animation“ eine Deckkraft zwischen 0 und 100 %", async ({ page }) => {
  await expect.poll(async () => {
    const v = Number((await deckkraftFeld(page).inputValue()).replace(",", "."));
    return v > 0 && v < 100 ? "dazwischen" : String(v);
  }).toBe("dazwischen");
});

Then("hat {string} im Dokument weiterhin die Deckkraft {int} %", async ({ moqli, welt }, ebene: string, prozent: number) => {
  const n = await knotenRoh(moqli, welt.dateiId!, welt.ids[`ebene:${ebene}`]!);
  expect(Math.round((n.opacity ?? 1) * 100)).toBe(prozent);
});

When("ich mir die Dauer der Animation von {string} merke", async ({ page, moqli, welt }, ebene: string) => {
  await expect.poll(async () => dauer(await motionVon(moqli, welt, ebene))).toBeGreaterThan(0);
  welt.ids["dauer"] = String(dauer(await motionVon(moqli, welt, ebene)));
  await undoSchrittAbschliessen(page);
});

When("ich in der Zeitleiste den letzten Keyframe {string} nach rechts ziehe", async ({ page }, eigenschaft: string) => {
  const k = keyframes(page, eigenschaft).last();
  const b = (await k.boundingBox())!;
  const p = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await ziehe(page, p, { x: p.x + 80, y: p.y }, { schritte: 8 });
});

Then("dauert die Animation von {string} im Dokument länger als gemerkt", async ({ moqli, welt }, ebene: string) => {
  await expect.poll(async () => dauer(await motionVon(moqli, welt, ebene)), { timeout: 10_000 }).toBeGreaterThan(Number(welt.ids["dauer"]));
});

Then("dauert die Animation von {string} im Dokument wieder so lange wie gemerkt", async ({ moqli, welt }, ebene: string) => {
  await expect.poll(async () => dauer(await motionVon(moqli, welt, ebene)), { timeout: 10_000 }).toBe(Number(welt.ids["dauer"]));
});

When("ich in der Zeitleiste das Segment {string} anklicke und als Verlauf {string} wähle", async ({ page }, eigenschaft: string, verlauf: string) => {
  const zeile = zeitleiste(page).locator(".mt-prop-row").filter({ hasText: eigenschaft });
  await zeile.getByTitle(/^Verlauf: /).first().click();
  const d = page.getByRole("dialog", { name: "Verlauf des Segments" });
  await d.getByRole("combobox", { name: "Verlauf", exact: true }).selectOption({ label: verlauf });
});

Then("beginnt das Segment {string} von {string} im Dokument mit dem Verlauf {string}", async ({ moqli, welt }, eigenschaft: string, ebene: string, verlauf: string) => {
  await expect.poll(async () => (await motionVon(moqli, welt, ebene))?.tracks?.[spur(eigenschaft)]?.[0]?.easing?.curve, { timeout: 10_000 }).toEqual(VERLAUF[verlauf]);
});

When("ich im Abschnitt „Export“ unter „Animation“ das Format {string} wähle und exportiere", async ({ page, welt }, format: string) => {
  await abschnittOeffnen(page, "Export");
  await inspektor(page).getByRole("combobox", { name: "Format der Animation" }).selectOption({ label: format });
  const knopf = inspektor(page).getByRole("button", { name: "Animation exportieren" });
  heruntergeladen.set(welt, await herunterladen(page, () => knopf.click()));
});

Then("lädt der Browser eine Lottie-Datei {string} mit einer animierten Ebene {string} herunter", async ({ welt }, name: string, ebene: string) => {
  const g = geladenVon(welt);
  expect(g.name).toBe(name);
  const json = JSON.parse(g.daten.toString("utf8"));
  expect(json.v).toBeTruthy();
  // eine Formebene je Frame; Ebenen darin sind Gruppen (ty "gr") mit ihrem Namen
  const gefunden: any[] = [];
  const suche = (o: any) => { if (!o || typeof o !== "object") return; if (o.nm === ebene && (o.ty === "gr" || o.ty === 4)) gefunden.push(o); for (const v of Object.values(o)) suche(v); };
  suche(json.layers);
  expect(gefunden.length, `Ebene ${ebene} im Lottie`).toBeGreaterThan(0);
  expect(JSON.stringify(gefunden[0]), "animierte Werte (a: 1)").toContain('"a":1');
});

// ---------- Dev Mode (T277, T278) ----------

Given("eine Datei mit dem Auto-Layout-Frame {string} von {int} × {int} mit Innenabstand {int} und darin dem Rechteck {string} von {int} × {int}", async ({ moqli, welt }, frame: string, fb: number, fh: number, pad: number, rechteck: string, rb: number, rh: number) => {
  await dateiMit(moqli, welt, "DevMode", (seite) => [
    { op: "create", ref: `frame:${frame}`, type: "frame", parent: seite, props: { name: frame, x: 0, y: 0, width: fb, height: fh, fill: "#ffffff", autoLayout: { direction: "vertical", spacing: 0, padding: pad, primarySizing: "fixed", counterSizing: "fixed" } } },
    { op: "create", ref: `ebene:${rechteck}`, type: "rectangle", parent: `$frame:${frame}`, props: { name: rechteck, width: rb, height: rh, fill: "#3366ff" } },
  ]);
});

const boxModell = (page: Page) => inspektor(page).getByRole("region", { name: "Box-Modell" }).first();

Then("zeigt das Box-Modell den Abstand zu „{word}“ mit {string} \\(oben, rechts, unten, links) und innen {string}", async ({ page }, eltern: string, werte: string, innen: string) => {
  const ring = boxModell(page).locator(".box-ring.parent");
  await expect(ring.locator(":scope > .box-label")).toHaveText(`Abstand zu „${eltern}“`);
  const [o, r, u, l] = werte.split(",").map((s) => s.trim());
  await expect(ring.locator(":scope > .box-v.top")).toHaveText(o!);
  await expect(ring.locator(":scope > .box-mid > .box-v.right")).toHaveText(r!);
  await expect(ring.locator(":scope > .box-v.bottom")).toHaveText(u!);
  await expect(ring.locator(":scope > .box-mid > .box-v.left")).toHaveText(l!);
  await expect(boxModell(page).locator(".box-content")).toHaveText(innen);
});

When("ich im Entwickeln-Modus die Einheit {string} wähle", async ({ page }, einheit: string) => {
  await inspektor(page).getByRole("combobox", { name: "Einheit" }).first().selectOption(einheit);
});

When("ich die rem-Basis auf {int} stelle", async ({ page }, basis: number) => {
  const feld = inspektor(page).getByRole("spinbutton", { name: "rem-Basis in px" }).first();
  await feld.fill(String(basis));
  await feld.press("Enter");
  await expect(boxModell(page)).toContainText(`1rem = ${basis}px`);
});

Then("bricht im Box-Modell kein Wert mitten in der Zahl um", async ({ page }) => {
  const umbrochen = await boxModell(page).evaluate((root) => {
    const out: string[] = [];
    for (const el of root.querySelectorAll(".box-v, .box-content span")) {
      const r = document.createRange();
      r.selectNodeContents(el);
      const zeilen = new Set([...r.getClientRects()].map((x) => Math.round(x.top)));
      if (zeilen.size > 1) out.push(el.textContent ?? "");
    }
    return out;
  });
  expect(umbrochen).toEqual([]);
});

async function notizAnheften(page: Page, text: string, kategorie: string) {
  await abschnittOeffnen(page, "Annotationen");
  await inspektor(page).getByRole("button", { name: "Notiz", exact: true }).click();
  await inspektor(page).getByRole("combobox", { name: "Kategorie", exact: true }).selectOption({ label: kategorie });
  await inspektor(page).getByRole("textbox", { name: "Notiz" }).fill(text);
  await inspektor(page).getByRole("button", { name: "Anheften" }).click();
  await expect(notizEintraege(page).filter({ hasText: text })).toBeVisible();
}
const notizEintraege = (page: Page) => inspektor(page).locator("ul.annotation-list > li");

When("ich im Abschnitt „Annotationen“ die Notiz {string} mit der Kategorie {string} anhefte", async ({ page }, text: string, kategorie: string) => {
  await notizAnheften(page, text, kategorie);
});

Then("steht im Abschnitt „Annotationen“ die Notiz {string} mit dem farbigen Kategorie-Chip {string}", async ({ page }, text: string, kategorie: string) => {
  const chip = notizEintraege(page).filter({ hasText: text }).getByRole("button", { name: `Kategorie: ${kategorie} – ändern` });
  await expect(chip).toBeVisible();
  const farbe = await chip.locator(".ann-cat").evaluate((el) => getComputedStyle(el).getPropertyValue("--cat").trim());
  expect(farbe).toMatch(/^#[0-9a-f]{3,8}$|^rgb/i);
});

When("ich im Kategorie-Filter der Annotationen nur {string} zeige", async ({ page }, kategorie: string) => {
  await inspektor(page).getByRole("group", { name: "Nach Kategorie filtern" }).getByRole("button", { name: kategorie, exact: true }).click({ modifiers: ["Alt"] });
});

Then("steht im Abschnitt „Annotationen“ nur noch die Notiz {string}", async ({ page }, text: string) => {
  await expect(notizEintraege(page)).toHaveCount(1);
  await expect(notizEintraege(page)).toContainText(text);
  await expect(inspektor(page).getByText(/ausgeblendet \(Filter nach Kategorie\)/)).toBeVisible();
});

When("ich in den Kategorien der Datei die Kategorie {string} in Orange anlege", async ({ page }, name: string) => {
  const knopf = inspektor(page).getByRole("button", { name: "Kategorien verwalten" });
  if ((await knopf.getAttribute("aria-pressed")) !== "true") await knopf.click();
  await inspektor(page).getByRole("textbox", { name: "Name der neuen Kategorie" }).fill(name);
  await inspektor(page).getByRole("button", { name: "Hinzufügen", exact: true }).click();
  await inspektor(page).getByLabel(`Farbe von „${name}“`).fill("#ff8800");
  await expect(inspektor(page).getByLabel(`Farbe von „${name}“`)).toHaveValue("#ff8800");
});

async function kategorieOptionen(page: Page): Promise<string[]> {
  const auswahl = inspektor(page).getByRole("combobox", { name: "Kategorie", exact: true });
  if (!(await auswahl.isVisible())) await inspektor(page).getByRole("button", { name: "Notiz", exact: true }).click();
  const optionen = await auswahl.locator("option").allTextContents();
  await inspektor(page).getByRole("button", { name: "Abbrechen", exact: true }).click();
  return optionen;
}

Then("bietet die Kategorie-Auswahl neuer Notizen {string} an", async ({ page }, name: string) => {
  expect(await kategorieOptionen(page)).toContain(name);
});

Then("bietet die Kategorie-Auswahl neuer Notizen {string} nicht mehr an", async ({ page }, name: string) => {
  await expect.poll(() => kategorieOptionen(page)).not.toContain(name);
});

Given("eine Datei mit dem Komponentenset {string} mit den Varianten {string}, einer Instanz {string} in der Variante {string} und den Frames {string} mit PNG-Export", async ({ moqli, welt }, set: string, varianten: string, instanz: string, variante: string, frames: string) => {
  const [vk, vw] = variante.split("=").map((s) => s.trim());
  const vs = varianten.split(",").map((s) => s.trim());
  const fs = frames.split(",").map((s) => s.trim());
  await dateiMit(moqli, welt, "CodeConnect", (seite) => [
    ...vs.flatMap((v, i) => [
      { op: "create", ref: `v${i}`, type: "frame", parent: seite, props: { name: v, x: i * 200, y: 0, width: 140, height: 44, fill: i ? "#e5e5e5" : "#0f6cbd", cornerRadius: 6 } },
      { op: "create", ref: `t${i}`, type: "text", parent: `$v${i}`, props: { name: "Beschriftung", text: v.split("=")[1] ?? v, x: 16, y: 12, fontSize: 14, fill: i ? "#111111" : "#ffffff" } },
      { op: "component", id: `$v${i}` },
    ]),
    { op: "variants", ref: `ebene:${set}`, ids: vs.map((_, i) => `$v${i}`), name: set },
    { op: "instance", ref: `ebene:${instanz}`, component: `$ebene:${set}`, parent: seite, props: { name: instanz, x: 0, y: 200, variant: { [vk!]: vw! } } },
    ...fs.map((f, i) => ({ op: "create", ref: `frame:${f}`, type: "frame", parent: seite, props: { name: f, x: i * 500, y: 400, width: 400, height: 300, fill: "#ffcc00", exportSettings: PNG_1X } })),
  ]);
});

const codeConnect = (page: Page) => inspektor(page).locator("section.code-connect");

When("ich bei „Code Connect“ die Sprache {string} wähle", async ({ page }, sprache: string) => {
  await abschnittOeffnen(page, "Code Connect").catch(() => undefined);
  await codeConnect(page).getByRole("combobox", { name: "Sprache für Code Connect" }).selectOption({ label: sprache });
});

Then("zeigt „Code Connect“ für {word} einen Vorschlag", async ({ page }, sprache: string) => {
  await expect(codeConnect(page).getByRole("combobox", { name: "Sprache für Code Connect" }).locator("option:checked")).toHaveText(sprache);
  await expect(codeConnect(page).getByText("Vorschlag", { exact: true })).toBeVisible();
  await expect(codeConnect(page).locator("pre")).not.toBeEmpty();
});

When("ich die Code-Connect-Zuordnung bearbeite, als Komponente {string} eintrage und {string} auf Prop {string} mit Wert {string} abbilde", async ({ page }, komponente: string, variante: string, prop: string, wert: string) => {
  const [eig, val] = variante.split("=").map((s) => s.trim());
  await codeConnect(page).getByRole("button", { name: "Zuordnung bearbeiten" }).click();
  await codeConnect(page).getByRole("textbox", { name: "Komponente", exact: true }).fill(komponente);
  await codeConnect(page).getByRole("textbox", { name: `Prop für ${eig}`, exact: true }).fill(prop);
  await codeConnect(page).getByRole("textbox", { name: `Wert im Code für ${eig} = ${val}`, exact: true }).fill(wert);
});

When("ich die Code-Connect-Zuordnung speichere", async ({ page }) => {
  await codeConnect(page).getByRole("button", { name: "Speichern", exact: true }).click();
});

Then("zeigt „Code Connect“ „verbunden“ mit dem Code {string}", async ({ page }, code: string) => {
  await expect(codeConnect(page).getByText("verbunden", { exact: true })).toBeVisible();
  await expect(codeConnect(page).locator("pre")).toContainText(code);
});

Then("zeigt „Code Connect“ für {word} weiter einen Vorschlag ohne {string}", async ({ page }, sprache: string, text: string) => {
  await expect(codeConnect(page).getByRole("combobox", { name: "Sprache für Code Connect" }).locator("option:checked")).toHaveText(sprache);
  await expect(codeConnect(page).getByText("Vorschlag", { exact: true })).toBeVisible();
  await expect(codeConnect(page).locator("pre")).not.toContainText(text);
});

const assetListe = (page: Page) => page.locator("section.asset-list");

When("ich in der Entwickeln-Übersicht „Assets“ aufklappe", async ({ page }) => {
  const knopf = assetListe(page).getByRole("button", { name: "Assets", exact: true });
  if ((await knopf.getAttribute("aria-expanded")) !== "true") await knopf.click();
  await expect(knopf).toHaveAttribute("aria-expanded", "true");
});

Then("stehen {string} und {string} mit {string} und Vorschau in der Asset-Liste", async ({ page }, a: string, b: string, angabe: string) => {
  for (const n of [a, b]) {
    const zeile = assetListe(page).getByRole("listitem").filter({ has: page.getByRole("button", { name: n, exact: true }) });
    await expect(zeile).toContainText(angabe);
    await expect(zeile.locator("img")).toBeVisible();
  }
});

When("ich in der Asset-Liste auf „Alle \\(ZIP)“ klicke", async ({ page, welt }) => {
  const knopf = assetListe(page).getByRole("button", { name: "Alle (ZIP)", exact: true });
  heruntergeladen.set(welt, await herunterladen(page, () => knopf.click()));
});

// ---------- Text auf Pfad (T287) ----------

When("ich mit dem Textwerkzeug auf den Rand von {string} klicke und {string} tippe", async ({ page, moqli, welt }, form: string, text: string) => {
  const v = await ansichtAuf(page, moqli, welt.dateiId!, [form]);
  const r = v.d.welt(v.d.ebene(form).id);
  const rand = v.punkt(r.x + r.w, r.y + r.h / 2);
  await page.keyboard.press("Escape");
  await page.keyboard.press("t");
  await page.mouse.move(rand.x - 1, rand.y);
  await page.mouse.click(rand.x - 1, rand.y);
  await page.keyboard.type(text, { delay: 10 });
  await page.keyboard.press("Escape");
});

async function textKnoten(moqli: MoqliApi, welt: Welt, text: string) {
  const d = await Dokument.laden(moqli, welt.dateiId!);
  return { d, n: d.nodes.find((n) => n.type === "text" && n.text?.characters === text) };
}

Then("läuft ein Text {string} am Pfad von {string} entlang und {string} bleibt erhalten", async ({ moqli, welt }, text: string, form: string, bleibt: string) => {
  await expect.poll(async () => {
    const { d, n } = await textKnoten(moqli, welt, text);
    return { aufPfad: !!n?.text?.path?.path?.anchors?.length, form: d.alle(bleibt).length };
  }, { timeout: 10_000 }).toEqual({ aufPfad: true, form: 1 });
  expect(form).toBe(bleibt);
});

const textPfadAbschnitt = (page: Page) => inspektor(page).locator(".fold").filter({ has: page.getByRole("button", { name: /^Text auf Pfad\b/ }) }).first();

Then("zeigt der Inspektor den Abschnitt „Text auf Pfad“ mit Start und Pfadlänge", async ({ page, moqli, welt }) => {
  const { n } = await textKnoten(moqli, welt, (await Dokument.laden(moqli, welt.dateiId!)).nodes.find((x) => x.text?.path)?.text?.characters);
  expect(n).toBeTruthy();
  await abschnittOeffnen(page, "Text auf Pfad");
  await expect(textPfadAbschnitt(page).getByText("Start", { exact: true })).toBeVisible();
  await expect(textPfadAbschnitt(page).getByText(/^Pfadlänge [\d.,]+ px$/)).toBeVisible();
});

When("ich im Abschnitt „Text auf Pfad“ die Seite {string} wähle und „Spiegeln“ einschalte", async ({ page }, seite: string) => {
  await abschnittOeffnen(page, "Text auf Pfad");
  await textPfadAbschnitt(page).getByRole("combobox", { name: "Seite" }).selectOption({ label: seite });
  const spiegeln = textPfadAbschnitt(page).getByRole("button", { name: "Spiegeln" });
  await spiegeln.click();
  await expect(spiegeln).toHaveAttribute("aria-pressed", "true");
});

Then("liegt der Text im Dokument unter dem Pfad und gespiegelt", async ({ moqli, welt }) => {
  await expect.poll(async () => {
    const d = await Dokument.laden(moqli, welt.dateiId!);
    const tp = d.nodes.find((x) => x.text?.path)?.text?.path;
    return { side: tp?.side, flip: !!tp?.flip };
  }, { timeout: 10_000 }).toEqual({ side: "below", flip: true });
});

When("ich den Text als SVG mit abgeschaltetem „Text als Pfade“ exportiere", async ({ page, welt }) => {
  await abschnittOeffnen(page, "Export");
  await inspektor(page).getByRole("button", { name: "Export-Einstellung hinzufügen" }).click();
  await inspektor(page).getByRole("combobox", { name: "Format" }).last().selectOption({ label: "SVG" });
  await textAlsPfadeAus(page);
  const knopf = inspektor(page).getByRole("button", { name: / exportieren$/ }).first();
  heruntergeladen.set(welt, await herunterladen(page, () => knopf.click()));
});

Then("enthält die exportierte SVG-Datei ein textPath-Element", async ({ welt }) => {
  const svg = dateiText(welt, ".svg");
  expect(svg).toMatch(/<textPath[\s>]/);
});

When("ich im Abschnitt „Text auf Pfad“ auf „Vom Pfad lösen“ klicke", async ({ page }) => {
  await abschnittOeffnen(page, "Text auf Pfad");
  await textPfadAbschnitt(page).getByRole("button", { name: "Vom Pfad lösen" }).click();
});

Then("ist {string} im Dokument wieder ein gerader Text", async ({ moqli, welt }, text: string) => {
  await expect.poll(async () => {
    const { n } = await textKnoten(moqli, welt, text);
    return n ? (n.text?.path ? "auf Pfad" : "gerade") : "fehlt";
  }, { timeout: 10_000 }).toBe("gerade");
});
