/**
 * Schritte für „19 Plugins & Integrationen“: Plugin-Dialog (Entwicklungs-Plugins aus Dateien, Plugins der
 * Organisation), Plugin-Fenster, Hauptmenü › Plugins, Integrationen der Verwaltung, Projekt-Webhooks mit
 * Zustellung an einen lokalen Empfänger und Zugriffstokens. Editor-Hilfsschritte stehen in ki.steps.ts.
 */
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Locator, Page } from "@playwright/test";
import { request } from "@playwright/test";
import { BASE_URL } from "../support/konto.ts";
import { createBdd } from "playwright-bdd";
import { expect, Given, test, Then, When, type MoqliApi, type Welt } from "./fixtures.ts";
import { ebenenBaum, knoten, liste, menuPfad } from "./ki.steps.ts";

const MOD = process.platform === "darwin" ? "Meta" : "Control";
const BEISPIEL = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "examples", "plugins", "ebenen-nummerieren");

// ---------- Plugin-Dateien ----------

/** Beispiel-Plugin (examples/plugins/ebenen-nummerieren) bzw. eine Kopie ohne Recht „write“ */
function pluginDateien(nurLesen: boolean): string[] {
  if (!nurLesen) return [join(BEISPIEL, "manifest.json"), join(BEISPIEL, "code.js")];
  const dir = mkdtempSync(join(tmpdir(), "moqli-plugin-"));
  const m = JSON.parse(readFileSync(join(BEISPIEL, "manifest.json"), "utf8"));
  m.id = "de.test.nurlesen";
  m.name = "Ebenen nummerieren (nur lesen)";
  m.permissions = [];
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(m, null, 2));
  writeFileSync(join(dir, "code.js"), readFileSync(join(BEISPIEL, "code.js")));
  return [join(dir, "manifest.json"), join(dir, "code.js")];
}

function pluginDialog(page: Page): Locator {
  // der Dialog kann neben der Zeichenfläche angedockt sein
  return page.getByRole("dialog", { name: "Plugins" }).or(page.getByRole("region", { name: "Plugins" })).first();
}

function gruppe(page: Page, titel: string): Locator {
  return pluginDialog(page).locator("section").filter({ has: page.getByRole("heading", { name: titel, exact: true }) });
}

function pluginZeile(page: Page, titel: string, plugin: string): Locator {
  return gruppe(page, titel).locator("div.plugin-row").filter({ has: page.getByText(plugin, { exact: true }) });
}

async function dateienWaehlen(page: Page, knopf: string, dateien: string[]) {
  const wahl = page.waitForEvent("filechooser");
  await pluginDialog(page).getByRole("button", { name: knopf }).click();
  await (await wahl).setFiles(dateien);
}

// ---------- Testdaten ----------

Given("eine Datei mit den Rechtecken {string} untereinander", async ({ moqli, welt }, namen: string) => {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Plugins ${welt.lauf}`);
  welt.dateiId = f.id; welt.seiteId = f.seite;
  const ops = liste(namen).map((n, i) => ({ op: "create", ref: `r${i}`, type: "rectangle", parent: f.seite, props: { name: n, x: 0, y: i * 120, width: 200, height: 80 } }));
  const refs = await moqli.aendern(f.id, ops);
  liste(namen).forEach((n, i) => { welt.ids[`ebene:${n}`] = refs[`r${i}`]!; });
});

// ---------- Plugin-Dialog ----------

When("ich in der Werkzeugleiste auf „Plugins“ klicke", async ({ page }) => {
  if (await pluginDialog(page).isVisible()) return; // schon offen (der Knopf schaltet um)
  await page.getByRole("navigation", { name: "Werkzeugleiste" }).getByRole("button", { name: "Plugins", exact: true }).click();
  await expect(pluginDialog(page)).toBeVisible();
});

Then("hat der Dialog „Plugins“ die Gruppen {string}", async ({ page }, gruppen: string) => {
  for (const g of liste(gruppen)) await expect(pluginDialog(page).getByRole("heading", { name: g, exact: true })).toBeVisible();
});

When("ich über „Entwicklungs-Plugin laden …“ das Beispiel-Plugin „Ebenen nummerieren“ lade", async ({ page }) => {
  await dateienWaehlen(page, "Entwicklungs-Plugin laden …", pluginDateien(false));
});

When("ich über „Entwicklungs-Plugin laden …“ die Kopie ohne Recht „write“ lade", async ({ page }) => {
  await dateienWaehlen(page, "Entwicklungs-Plugin laden …", pluginDateien(true));
});

Given("das Beispiel-Plugin „Ebenen nummerieren“ ist als Entwicklungs-Plugin geladen", async ({ page }) => {
  await page.getByRole("navigation", { name: "Werkzeugleiste" }).getByRole("button", { name: "Plugins", exact: true }).click();
  await dateienWaehlen(page, "Entwicklungs-Plugin laden …", pluginDateien(false));
  await expect(pluginZeile(page, "Entwicklung (nur dieser Browser)", "Ebenen nummerieren")).toBeVisible();
  await pluginDialog(page).getByRole("button", { name: "Schließen" }).first().click();
  await expect(pluginDialog(page)).toHaveCount(0);
});

Then("steht in der Gruppe {string} das Plugin {string} mit Version {string}", async ({ page }, g: string, plugin: string, version: string) => {
  await expect(pluginZeile(page, g, plugin)).toContainText(version);
});

Then("trägt das Plugin {string} in der Gruppe {string} das Abzeichen {string}", async ({ page }, plugin: string, g: string, abzeichen: string) => {
  await expect(pluginZeile(page, g, plugin).getByText(abzeichen, { exact: true })).toBeVisible();
});

Then("bietet das Plugin {string} in der Gruppe {string} die Schaltflächen {string}", async ({ page }, plugin: string, g: string, knoepfe: string) => {
  for (const k of liste(knoepfe)) await expect(pluginZeile(page, g, plugin).getByRole("button", { name: k, exact: true })).toBeVisible();
});

When("ich im Dialog „Plugins“ bei {string} in der Gruppe {string} auf {string} klicke", async ({ page }, plugin: string, g: string, knopf: string) => {
  await pluginZeile(page, g, plugin).getByRole("button", { name: knopf, exact: true }).click();
});

When("ich über „Für die Organisation installieren …“ das Beispiel-Plugin wähle", async ({ page }) => {
  await dateienWaehlen(page, "Für die Organisation installieren …", pluginDateien(false));
});

Then("fragt eine Sicherheitsabfrage {string} mit dem Hinweis {string}", async ({ page }, titel: string, hinweis: string) => {
  const d = page.getByRole("alertdialog", { name: titel }).or(page.getByRole("dialog", { name: titel })).first();
  await expect(d).toBeVisible();
  await expect(d).toContainText(hinweis);
});

When("ich die Sicherheitsabfrage mit {string} bestätige", async ({ page }, knopf: string) => {
  await page.getByRole("alertdialog").or(page.getByRole("dialog").filter({ has: page.getByRole("button", { name: knopf, exact: true }) })).last()
    .getByRole("button", { name: knopf, exact: true }).click();
});

When("ich das Plugin {string} für die Organisation entferne", async ({ page }, plugin: string) => {
  await pluginZeile(page, "Organisation", plugin).getByRole("button", { name: "Für die Organisation entfernen" }).click();
});

Then("ist die Gruppe {string} leer mit dem Hinweis {string}", async ({ page }, g: string, hinweis: string) => {
  await expect(gruppe(page, g).locator("div.plugin-row")).toHaveCount(0);
  await expect(gruppe(page, g).getByText(hinweis)).toBeVisible();
});

Then("ist das Plugin {string} für die Organisation installiert", async ({ moqli }, plugin: string) => {
  const orgId = await moqli.orgId();
  const liste2 = await moqli.ok(moqli.get(`/api/orgs/${orgId}/plugins`));
  expect(JSON.stringify(liste2)).toContain(plugin);
});

// ---------- Aufräumen von Organisationseinstellungen ----------
// Im Gesamtlauf teilen sich alle Features eine Instanz: was ein Szenario an der Organisation ändert, wird danach
// (auch bei Fehlschlag) zurückgesetzt.

const { Before, After } = createBdd(test);
const BEISPIEL_ID = "de.moqli.beispiel.nummerieren";
type Merker = Welt & { orgPluginsVorher?: string[]; jiraVorher?: boolean };

Before({ tags: "@MOQLI-T206" }, async ({ moqli, welt }) => {
  const orgId = await moqli.orgId();
  const liste: { id: string }[] = await moqli.ok(moqli.get(`/api/orgs/${orgId}/plugins`));
  (welt as Merker).orgPluginsVorher = liste.map((p) => p.id);
});

After({ tags: "@MOQLI-T206" }, async ({ moqli, welt }) => {
  const vorher = (welt as Merker).orgPluginsVorher;
  if (!vorher) return;
  const orgId = await moqli.orgId();
  const liste: { id: string; manifest: { id: string } }[] = await moqli.ok(moqli.get(`/api/orgs/${orgId}/plugins`));
  for (const p of liste) if (p.manifest.id === BEISPIEL_ID && !vorher.includes(p.id)) await moqli.del(`/api/orgs/${orgId}/plugins/${p.id}`);
});

async function jiraAn(moqli: MoqliApi): Promise<boolean> {
  const orgId = await moqli.orgId();
  const katalog: { id: string; enabled: boolean }[] = await moqli.ok(moqli.get(`/api/orgs/${orgId}/integrations`));
  return !!katalog.find((i) => i.id === "jira")?.enabled;
}

Before({ tags: "@MOQLI-T207" }, async ({ moqli, welt }) => {
  (welt as Merker).jiraVorher = await jiraAn(moqli);
});

After({ tags: "@MOQLI-T207" }, async ({ moqli, welt }) => {
  const vorher = (welt as Merker).jiraVorher;
  if (vorher === undefined || (await jiraAn(moqli)) === vorher) return;
  const orgId = await moqli.orgId();
  await moqli.ok(moqli.put(`/api/orgs/${orgId}/integrations/jira`, { enabled: vorher }));
});

// ---------- Plugin-Fenster ----------

function pluginFenster(page: Page, name: string): Locator {
  return page.getByRole("dialog", { name: `Plugin ${name}` });
}

Then("öffnet sich das Plugin-Fenster {string} mit dem Feld {string} und dem Text {string}", async ({ page }, name: string, feld: string, text: string) => {
  await expect(pluginFenster(page, name)).toBeVisible();
  const inhalt = page.getByTitle(`Plugin ${name.startsWith("Ebenen nummerieren") ? name : name}`).contentFrame();
  await expect(inhalt.getByLabel(feld)).toBeVisible();
  await expect(inhalt.getByText(text)).toBeVisible();
});

When("ich im Plugin-Fenster {string} als Muster {string} eintrage und auf {string} klicke", async ({ page }, plugin: string, muster: string, knopf: string) => {
  const inhalt = page.locator(`iframe[title^="Plugin ${plugin.replace(/"/g, '\\"')}"]`).first().contentFrame();
  await inhalt.getByLabel("Muster").fill(muster);
  await inhalt.getByRole("button", { name: knopf }).click();
});

Then("heißen die Rechtecke von oben nach unten {string}", async ({ moqli, welt }, namen: string) => {
  const ids = Object.entries(welt.ids).filter(([k]) => k.startsWith("ebene:")).map(([, v]) => v);
  await expect.poll(async () => {
    const n = await Promise.all(ids.map((id) => knoten(moqli, welt.dateiId!, id, 0)));
    return n.sort((a: any, b: any) => a.bounds.pageY - b.bounds.pageY).map((x: any) => x.name).join(", ");
  }, { timeout: 15_000 }).toBe(liste(namen).join(", "));
});

Then("ist kein Plugin-Fenster sichtbar", async ({ page }) => {
  await expect(page.getByRole("dialog", { name: /^Plugin / })).toHaveCount(0);
});

// ---------- Hauptmenü ----------

When("ich im Hauptmenü {string} wähle", async ({ page }, pfad: string) => {
  await page.getByRole("button", { name: "Hauptmenü" }).click();
  await menuPfad(page, pfad);
});

Then("steht im Hauptmenü unter „Plugins“ der Eintrag {string} mit dem Kürzel {string}", async ({ page }, eintrag: string, kuerzel: string) => {
  await page.getByRole("button", { name: "Hauptmenü" }).click();
  await page.getByRole("menuitem", { name: "Plugins", exact: true }).hover();
  await expect(page.getByRole("menuitem", { name: new RegExp(`^${eintrag}`) })).toContainText(kuerzel);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
});

When("ich das letzte Plugin mit dem Tastenkürzel erneut ausführe", async ({ page }) => {
  await ebenenBaum(page).getByRole("treeitem", { selected: true }).first().focus();
  await page.keyboard.press(`Alt+${MOD}+KeyP`);
});

// ---------- Integrationen der Verwaltung ----------

When("ich in der Verwaltung den Reiter „Integrationen“ öffne", async ({ page }) => {
  await page.goto("/admin/integrations");
  await expect(page.getByRole("heading", { name: "Integrationen" }).first()).toBeVisible();
});

Then("listet die Seite die Integration {string} mit Beschreibung", async ({ page }, name: string) => {
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
});

When("ich die Integration {string} einschalte", async ({ page }, name: string) => {
  const s = page.getByRole("switch", { name: new RegExp(name) });
  await expect(s).not.toBeChecked();
  await s.click();
});

When("ich die Integration {string} ausschalte", async ({ page }, name: string) => {
  const s = page.getByRole("switch", { name: new RegExp(name) });
  await expect(s).toBeChecked();
  await s.click();
});

Then("ist der Schalter der Integration {string} {string}", async ({ page }, name: string, zustand: string) => {
  const s = page.getByRole("switch", { name: new RegExp(name) });
  if (zustand === "an") await expect(s).toBeChecked(); else await expect(s).not.toBeChecked();
});

Then("bietet das Feld „Format“ der Projekteinstellungen {string} {string} an", async ({ page }, eintrag: string, zustand: string) => {
  const option = page.getByRole("combobox", { name: "Format" }).getByRole("option", { name: eintrag, exact: true });
  if (zustand === "wieder") await expect(option).toHaveCount(1); else await expect(option).toHaveCount(0);
});

// ---------- Projekt-Webhooks ----------

interface Zustellung { headers: Record<string, string | string[] | undefined>; body: string }

/** lokaler Webhook-Empfänger je Szenario */
async function empfaengerStarten(welt: Welt): Promise<{ url: string; zustellungen: Zustellung[] }> {
  const zustellungen: Zustellung[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => { zustellungen.push({ headers: req.headers, body }); res.writeHead(200).end("ok"); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  (welt as any).empfaenger = { server, zustellungen };
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hooks/moqli`, zustellungen };
}

When("ich die Projekteinstellungen öffne", async ({ page, welt }) => {
  await page.goto(`/project/${welt.projektId}`);
  await page.getByRole("button", { name: "Einstellungen" }).first().click();
});

Then("enthält der Dialog den Abschnitt {string}", async ({ page }, abschnitt: string) => {
  await expect(page.getByRole("heading", { name: abschnitt })).toBeVisible();
});

When("ich einen Webhook im Format {string} an einen Test-Empfänger hinzufüge", async ({ page, welt }, format: string) => {
  const { url } = await empfaengerStarten(welt);
  welt.ids["webhook-url"] = url;
  await page.getByRole("combobox", { name: "Format" }).selectOption({ label: format });
  const formular = page.locator("form").filter({ has: page.getByRole("combobox", { name: "Format" }) });
  await formular.getByRole("textbox", { name: "Adresse" }).fill(url);
  await formular.getByRole("button", { name: /^(Webhook|Verbindung) hinzufügen$/ }).click();
});

Then("erscheint das Signaturgeheimnis zum Kopieren", async ({ page, welt }) => {
  const hinweis = page.getByText("Signaturgeheimnis (nur jetzt sichtbar):");
  await expect(hinweis).toBeVisible();
  await expect(page.getByRole("button", { name: "Kopieren" }).first()).toBeVisible();
  welt.ids["webhook-geheimnis"] = (await hinweis.locator("code").innerText()).trim();
  expect(welt.ids["webhook-geheimnis"]!.length).toBeGreaterThan(10);
});

Then("zeigt die Webhook-Tabelle den Test-Empfänger mit {string}", async ({ page, welt }, status: string) => {
  const zeile = page.getByRole("row").filter({ hasText: welt.ids["webhook-url"]! });
  await expect(zeile).toBeVisible();
  await expect(zeile).toContainText(status);
});

When("ich beim Webhook des Test-Empfängers auf {string} klicke", async ({ page, welt }, knopf: string) => {
  await page.getByRole("row").filter({ hasText: welt.ids["webhook-url"]! }).getByRole("button", { name: knopf }).click();
});

Then("bietet die Zeile des Test-Empfängers {string} an", async ({ page, welt }, knopf: string) => {
  await expect(page.getByRole("row").filter({ hasText: welt.ids["webhook-url"]! }).getByRole("button", { name: knopf })).toBeVisible();
});

Then("ist der Webhook des Test-Empfängers aus der Tabelle verschwunden", async ({ page, welt }) => {
  await expect(page.getByRole("row").filter({ hasText: welt.ids["webhook-url"]! })).toHaveCount(0);
});

Given("ein Projekt-Webhook im Format {string} an einen Test-Empfänger", async ({ moqli, welt }, format: string) => {
  const { url } = await empfaengerStarten(welt);
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const r = await moqli.ok(moqli.post(`/api/projects/${welt.projektId}/webhooks`, { url, format }));
  welt.ids["webhook-url"] = url;
  welt.ids["webhook-geheimnis"] = r.secret ?? "";
  welt.ids["webhook"] = r.id;
});

Then("erhält der Test-Empfänger das Ereignis {string} mit gültiger Signatur", async ({ welt }, ereignis: string) => {
  const e = (welt as any).empfaenger as { zustellungen: Zustellung[] };
  await expect.poll(() => e.zustellungen.find((z) => z.body.includes(`"${ereignis}"`)) !== undefined, { timeout: 20_000 }).toBe(true);
  const z = e.zustellungen.find((x) => x.body.includes(`"${ereignis}"`))!;
  expect(z.headers["x-moqli-event"]).toBe(ereignis);
  const erwartet = `sha256=${createHmac("sha256", welt.ids["webhook-geheimnis"]!).update(z.body).digest("hex")}`;
  expect(z.headers["x-moqli-signature"]).toBe(erwartet);
});

When("ich den Webhook des Test-Empfängers pausiere", async ({ moqli, welt }) => {
  await moqli.ok(moqli.patch(`/api/webhooks/${welt.ids["webhook"]}`, { active: false }));
  (welt as any).empfaenger.zustellungen.length = 0;
});

Then("erhält der Test-Empfänger keine Zustellung mehr", async ({ welt }) => {
  await new Promise((r) => setTimeout(r, 3000));
  expect((welt as any).empfaenger.zustellungen).toHaveLength(0);
  (welt as any).empfaenger.server.close();
});

// ---------- Zugriffstokens ----------

When("ich meine Kontoeinstellungen öffne", async ({ page }) => {
  await page.goto("/settings");
});

Then("steht dort der Abschnitt {string} mit dem Befehl {string}", async ({ page }, abschnitt: string, befehl: string) => {
  await expect(page.getByRole("heading", { name: abschnitt })).toBeVisible();
  await expect(page.getByText(befehl).first()).toBeVisible();
});

When("ich ein Zugriffstoken {string} mit {string} und {string} erstelle", async ({ page, welt }, name: string, recht: string, dauer: string) => {
  const n = `${name} ${welt.lauf}`;
  welt.ids["token-name"] = n;
  await page.getByRole("textbox", { name: "Name des Tokens" }).fill(n);
  await page.getByRole("combobox", { name: "Rechte" }).selectOption({ label: recht });
  await page.getByRole("combobox", { name: "Gültigkeit" }).selectOption({ label: dauer });
  await page.getByRole("button", { name: "Token erstellen" }).click();
});

Then("erscheint das neue Token einmalig mit {string}", async ({ page, welt }, knopf: string) => {
  const hinweis = page.getByText("Token erstellt – jetzt kopieren, es wird nur einmal angezeigt.");
  await expect(hinweis).toBeVisible();
  await expect(page.getByRole("button", { name: knopf })).toBeVisible();
  welt.ids["token"] = (await hinweis.locator("xpath=..").locator("pre").first().innerText()).trim();
  expect(welt.ids["token"]!.length).toBeGreaterThan(20);
});

Then("enthält die Token-Tabelle eine Zeile für das Token mit Ablaufdatum", async ({ page, welt }) => {
  const zeile = page.getByRole("row").filter({ hasText: welt.ids["token-name"]! });
  await expect(zeile).toBeVisible();
  await expect(zeile).toContainText(/\d{1,2}\.\d{1,2}\.\d{2,4}/);
});

Then("kann ein MCP-Client mit dem Token die Dateien lesen", async ({ welt }) => {
  const ctx = await request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { authorization: `Bearer ${welt.ids["token"]}` } });
  const r = await ctx.post("/api/q/list_files", { data: {} });
  expect(r.status(), await r.text()).toBe(200);
  await ctx.dispose();
});

When("ich das Token widerrufe und die Rückfrage bestätige", async ({ page, welt }) => {
  await page.getByRole("row").filter({ hasText: welt.ids["token-name"]! }).getByRole("button", { name: "Widerrufen" }).click();
  const d = page.getByRole("alertdialog").or(page.getByRole("dialog")).last();
  await expect(d).toContainText(`Token „${welt.ids["token-name"]}“ widerrufen?`);
  await d.getByRole("button", { name: "Widerrufen" }).click();
});

Then("ist die Zeile des Tokens aus der Tabelle entfernt", async ({ page, welt }) => {
  await expect(page.getByRole("row").filter({ hasText: welt.ids["token-name"]! })).toHaveCount(0);
});

Then("lehnt die Schnittstelle das widerrufene Token ab", async ({ welt }) => {
  const ctx = await request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { authorization: `Bearer ${welt.ids["token"]}` } });
  const r = await ctx.post("/api/q/list_files", { data: {} });
  expect(r.status()).toBe(401);
  await ctx.dispose();
});
