/**
 * Schritte für den Bereich Import (features/16-import): .fig-Import über „Importieren“ und per Ziehen, Fortschritt und
 * Hinweis für große Dateien, fehlende Schriften, neue Fassung als Version, Export für Figma und Importbericht.
 * Die .fig-Dateien erzeugt support/fig.ts selbst (keine eingecheckten Testdateien); Fortschritt und Wartezeit werden
 * über die Netzwerkemulation des Browsers sichtbar gemacht (gedrosselter Upload bzw. verzögerte Antwort).
 */
import type { APIRequestContext, BrowserContext, Page } from "@playwright/test";
import { expect, Given, Then, When, type Welt } from "./fixtures.ts";
import { ebenenEintrag, inspektorTitel } from "../support/devexport.ts";
import { BASE_URL } from "../support/konto.ts";
import { herunterladen, heruntergeladen } from "../support/dateien.ts";
import { figDatei, figZip, testFig } from "../support/fig.ts";

const MB = 1024 * 1024;
const tabs = new WeakMap<Welt, Page>();

/** .fig (bzw. ZIP-Variante mit Füllbild, wenn eine Größe verlangt ist) */
const figBytes = (mb?: number) => Buffer.from(mb ? figZip(testFig(), Math.round(mb * MB)) : testFig());
/** Merkt sich alle Texte der Statuszeile (auch kurze Zwischenstände wie „Verarbeiten …“) */
async function statusMitschreiben(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __statusVerlauf?: string[] };
    if (w.__statusVerlauf) return;
    const verlauf: string[] = (w.__statusVerlauf = []);
    const merken = () => document.querySelectorAll('[role="status"]').forEach((e) => { const t = (e as HTMLElement).innerText; if (t && verlauf.at(-1) !== t) verlauf.push(t); });
    new MutationObserver(merken).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
}
const statusVerlauf = (page: Page) => page.evaluate(() => ((window as unknown as { __statusVerlauf?: string[] }).__statusVerlauf ?? []).join("\n"));
const status = (page: Page) => page.getByRole("status").filter({ hasText: /Hochladen|Verarbeiten|…/ });
const seitenListe = (page: Page) => page.getByRole("heading", { name: /^Seiten/ }).locator("xpath=..");

/** Netzwerkemulation je Tab; mehrere Schritte ergänzen sich (Drosselung und Latenz), leeres Objekt hebt sie auf */
const emulation = new WeakMap<Page, { latency?: number; uploadThroughput?: number }>();
async function netzwerk(page: Page, bedingungen: { latency?: number; uploadThroughput?: number }) {
  const neu = Object.keys(bedingungen).length ? { ...emulation.get(page), ...bedingungen } : {};
  emulation.set(page, neu);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, downloadThroughput: -1, latency: 0, uploadThroughput: -1, ...neu });
}

/** Importiert die Test-.fig über die REST-Schnittstelle in das Szenario-Projekt */
async function importieren(welt: Welt, request: APIRequestContext, name: string) {
  const r = await request.post(`/api/projects/${welt.projektId}/files`, { multipart: { file: { name, mimeType: "application/octet-stream", buffer: figBytes() } } });
  expect(r.status(), await r.text()).toBe(201);
  const [f] = await r.json();
  welt.dateiId = f.id;
  return f.id as string;
}

// ---------- Testdaten und Netz ----------

Given("ein leeres Projekt ist im Dateibrowser geöffnet", async ({ page, moqli, welt }) => {
  welt.projektId = await moqli.neuesProjekt(`E2E Import ${welt.lauf}`);
  await page.goto(`/project/${welt.projektId}`);
  await expect(page.getByRole("button", { name: /hierher ziehen/ })).toBeVisible();
});

Given("die Verbindung lädt höchstens {int} MB pro Sekunde hoch", async ({ page }, mb: number) => {
  await netzwerk(page, { uploadThroughput: mb * MB });
});

Given("die Antwort des Servers auf Importe trifft erst nach {int} Sekunden ein", async ({ page }, s: number) => {
  // Latenz der Browser-Verbindung dieses Tabs: die Verarbeitung „dauert“ sichtbar, ohne den Server zu verlangsamen
  await netzwerk(page, { latency: s * 1000 });
});

Given("eine aus Figma importierte Datei", async ({ moqli, welt, page }) => {
  welt.projektId = await moqli.neuesProjekt(`E2E Import ${welt.lauf}`);
  await importieren(welt, page.request, "Version.fig");
});

Given("im Frame {string} ein Text {string} in der Schrift {string}", async ({ moqli, welt }, frame: string, text: string, schrift: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "create", ref: "t", type: "text", parent: welt.ids[`frame:${frame}`], props: { name: text, text, x: 16, y: 16, fontFamily: schrift, fontSize: 16 } }]);
  welt.ids[`text:${text}`] = refs.t!;
});

// ---------- Hochladen ----------

When("ich über „Importieren“ die Figma-Datei {string} mit {int} MB wähle", async ({ page }, name: string, mb: number) => {
  await statusMitschreiben(page);
  const [wahl] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Importieren" }).click()]);
  await wahl.setFiles({ name, mimeType: "application/octet-stream", buffer: figBytes(mb) });
});

When("ich über „Importieren“ die Figma-Datei {string} wähle", async ({ page }, name: string) => {
  const [wahl] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Importieren" }).click()]);
  await wahl.setFiles({ name, mimeType: "application/octet-stream", buffer: figBytes() });
});

When("ich die Figma-Dateien {string} mit je {int} MB gemeinsam in den Dateibereich ziehe", async ({ page }, liste: string, mb: number) => {
  const namen = liste.split(",").map((s) => s.trim());
  const dateien = namen.map((name) => ({ name, daten: [...figBytes(mb)] }));
  const transfer = await page.evaluateHandle((ds) => {
    const dt = new DataTransfer();
    for (const d of ds) dt.items.add(new File([new Uint8Array(d.daten)], d.name, { type: "application/octet-stream" }));
    return dt;
  }, dateien);
  const ziel = page.getByRole("button", { name: /hierher ziehen/ });
  await statusMitschreiben(page);
  await ziel.dispatchEvent("dragenter", { dataTransfer: transfer });
  await ziel.dispatchEvent("dragover", { dataTransfer: transfer });
  await ziel.dispatchEvent("drop", { dataTransfer: transfer });
});

Then("zeigt die Statuszeile {string} mit einer Prozentangabe", async ({ page }, text: string) => {
  await expect.poll(() => statusVerlauf(page), { timeout: 20_000 }).toMatch(new RegExp(`${text} \\d+ % \\(`));
});

Then("danach zeigt die Statuszeile {string}", async ({ page }, text: string) => {
  await expect.poll(() => statusVerlauf(page).catch(() => ""), { timeout: 30_000 }).toContain(text);
});

Then("zeigt die Statuszeile {string} mit einer mitlaufenden Sekundenangabe", async ({ page }, text: string) => {
  await expect(status(page)).toContainText(new RegExp(`${text} 3 s`), { timeout: 30_000 });
  await expect(status(page)).toContainText(new RegExp(`${text} 4 s`));
});

Then("steht unter der Statuszeile {string}", async ({ page }, text: string) => {
  await expect(status(page)).toContainText(text);
});

Then("öffnet sich die importierte Datei von selbst im Editor", async ({ page, welt }) => {
  await page.waitForURL(/\/file\/[^/?]+/, { timeout: 40_000, waitUntil: "commit" });
  welt.dateiId = /\/file\/([^/?]+)/.exec(page.url())![1]!;
  await netzwerk(page, {});
  await expect(page.getByRole("tree", { name: "Ebenen" })).toBeVisible({ timeout: 30_000 });
});

Then("stehen in der Seitenliste die Seiten {string}", async ({ page }, liste: string) => {
  const namen = liste.split(",").map((s) => s.trim());
  for (const n of namen) await expect(seitenListe(page).getByText(n, { exact: true })).toBeVisible();
});

Then("enthält die Ebenenliste {string}", async ({ page }, name: string) => {
  await expect(ebenenEintrag(page, name)).toBeVisible();
});

Then("erscheint nach dem Import die Meldung {string}", async ({ page }, text: string) => {
  await expect(page.getByText(text, { exact: false }).first()).toBeVisible({ timeout: 60_000 });
});

Then("bleibt der Dateibrowser des Projekts geöffnet", async ({ page, welt }) => {
  expect(page.url()).toContain(`/project/${welt.projektId}`);
  await expect(page.getByRole("listbox", { name: "Dateien" })).toBeVisible();
});

Then("zeigt das Projekt die Dateikarten {string} mit {string}", async ({ page }, liste: string, angabe: string) => {
  const karten = page.getByRole("listbox", { name: "Dateien" }).getByRole("option");
  const namen = liste.split(",").map((s) => s.trim());
  await expect(karten).toHaveCount(namen.length);
  for (const n of namen) await expect(karten.filter({ hasText: n }).first()).toContainText(angabe);
});

// ---------- Zweiter Tab während der Verarbeitung ----------

When("ich während der Verarbeitung in einem zweiten Tab die Datei mit dem Frame {string} öffne", async ({ browser, context, welt }, _frame: string) => {
  // eigener Browserkontext mit derselben Anmeldung: die Netzwerkemulation des ersten Tabs gilt hier nicht
  const zweiter = await browser.newContext({ baseURL: BASE_URL, locale: "de-DE", viewport: { width: 1440, height: 860 }, storageState: await (context as BrowserContext).storageState() });
  const tab = await zweiter.newPage();
  tabs.set(welt, tab);
  await tab.goto(`/file/${welt.dateiId}`);
});

Then("zeigt der zweite Tab die Ebene {string} innerhalb von {int} Sekunden", async ({ page, welt }, name: string, s: number) => {
  const tab = tabs.get(welt)!;
  await expect(ebenenEintrag(tab, name)).toBeVisible({ timeout: s * 1000 });
  // der Import im ersten Tab läuft noch
  await expect(status(page)).toContainText("Verarbeiten");
  await tab.context().close();
});

// ---------- Fehlende Schriften ----------

// zugänglicher Name = sichtbarer Text („1 Schrift fehlt“), der Tooltip ist die Beschreibung
const schriftKnopf = (page: Page, text: string) => page.getByRole("button", { name: text, exact: true });

Then("zeigt die Kopfleiste die Schaltfläche {string}", async ({ page }, name: string) => {
  await expect(schriftKnopf(page, name)).toBeVisible({ timeout: 20_000 });
});

Then("lautet ihr Tooltip {string}", async ({ page }, text: string) => {
  const knopf = schriftKnopf(page, "1 Schrift fehlt");
  await expect(knopf).toHaveAccessibleDescription(text);
  await knopf.hover();
  await expect(page.getByRole("tooltip")).toHaveText(text);
});

When("ich in der Kopfleiste auf die Schaltfläche {string} klicke", async ({ page }, name: string) => {
  await schriftKnopf(page, name).click();
});

Then("trägt im Schriftendialog die Familie {string} den Status {string}", async ({ page }, familie: string, s: string) => {
  const zeile = page.getByRole("dialog", { name: "Schriften dieser Datei" }).getByRole("row").filter({ hasText: familie });
  await expect(zeile).toContainText(s);
});

Then("erklärt der Schriftendialog {string}", async ({ page }, text: string) => {
  await expect(page.getByRole("dialog", { name: "Schriften dieser Datei" })).toContainText(text);
});

// ---------- Neue Fassung als Version ----------

When("ich in der Entwickeln-Übersicht auf „Versionsverlauf“ klicke", async ({ page }) => {
  await page.getByRole("button", { name: "Versionsverlauf", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Versionsverlauf" })).toBeVisible();
});

When("ich unter „Neue Fassung aus Figma“ die Bezeichnung {string} eintrage", async ({ page }, text: string) => {
  await page.getByRole("textbox", { name: "Bezeichnung der neuen Version" }).fill(text);
});

When("ich auf „Hochladen“ klicke und die geänderte Figma-Datei wähle", async ({ page }) => {
  const geaendert = figDatei([
    { name: "Start", ebenen: [{ typ: "FRAME", name: "Startseite", breite: 375, hoehe: 812, farbe: [0.9, 0.95, 1], kinder: [{ typ: "RECTANGLE", name: "Kachel", x: 16, y: 24, breite: 160, hoehe: 80 }] }] },
    { name: "Details", ebenen: [{ typ: "FRAME", name: "Detail", breite: 375, hoehe: 812 }] },
  ]);
  const [wahl] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Hochladen", exact: true }).click()]);
  await wahl.setFiles({ name: "Version.fig", mimeType: "application/octet-stream", buffer: Buffer.from(geaendert) });
});

Then("enthält der Versionsverlauf die Version mit der Bezeichnung {string}", async ({ page }, text: string) => {
  await expect(page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Versionsverlauf" }) }).getByText(text)).toBeVisible();
});

// ---------- Export für Figma ----------

Then("ist die heruntergeladene Datei gültiges JSON mit den Frames {string}", async ({ welt }, liste: string) => {
  const g = heruntergeladen.get(welt);
  expect(g, "keine Datei heruntergeladen").toBeTruthy();
  const text = g!.daten.toString("utf8");
  JSON.parse(text);
  for (const n of liste.split(",").map((s) => s.trim())) expect(text).toContain(`"name":"${n}"`);
});

Then("bietet das Menü „…“ der Dateikarte denselben Eintrag {string} › {string}", async ({ page, moqli, welt }, menue: string, eintrag: string) => {
  const name = (await moqli.ok(moqli.get(`/api/files/${welt.dateiId}`))).name as string;
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: `Aktionen für ${name}` }).click();
  await page.getByRole("menuitem", { name: menue, exact: true }).click();
  const g = await herunterladen(page, () => page.getByRole("menuitem", { name: eintrag, exact: true }).click());
  expect(g.name).toMatch(/\.moqli-figma\.json$/);
});

// ---------- Importbericht ----------

Then("erscheint ein Hinweis {string} mit der Aktion „Bericht ansehen“", async ({ page }, text: string) => {
  await expect(page.getByText(text, { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Bericht ansehen" })).toBeVisible();
});

const bericht = (page: Page) => page.getByRole("dialog", { name: "Importbericht" }).or(page.getByRole("region", { name: "Importbericht" })).first();

Then("nennt der Importbericht die übersprungenen Ebenentypen {string}", async ({ page }, liste: string) => {
  for (const typ of liste.split(",").map((s) => s.trim())) await expect(bericht(page)).toContainText(`Ebenentyp „${typ}“`);
});

When("ich im Importbericht auf das Beispiel {string} klicke", async ({ page }, name: string) => {
  await bericht(page).getByRole("button", { name: new RegExp(`^${name}\\b`) }).click();
});

Then("ist die Ebene {string} ausgewählt", async ({ page }, name: string) => {
  await expect(inspektorTitel(page, name)).toBeVisible();
});

Then("ist im Hauptmenü unter {string} kein Importbericht anwählbar", async ({ page }, menue: string) => {
  await page.getByRole("button", { name: "Hauptmenü" }).click();
  await page.getByRole("menuitem", { name: menue, exact: true }).click();
  const eintrag = page.getByRole("menuitem", { name: /^Importbericht/ });
  await expect(page.getByRole("menuitem", { name: /^Datei exportieren/ })).toBeVisible();
  if (await eintrag.count()) await expect(eintrag).toBeDisabled();
  await page.keyboard.press("Escape");
});

// ---------- Figma-Annotationen (Schnittstelle) ----------

When("ich die Figma-Datei {string} über die Schnittstelle importiere", async ({ moqli, welt, page }, name: string) => {
  await importieren(welt, page.request, name);
});

Then("hat die importierte Datei an {string} die Annotation {string} aus Figma", async ({ moqli, welt }, ebene: string, text: string) => {
  const liste = await moqli.ok(moqli.q("list_annotations", { fileId: welt.dateiId }));
  const a = (liste as any[]).find((x) => x.name === ebene && x.text === text);
  expect(a, JSON.stringify(liste)).toBeTruthy();
  expect(a.source).toBe("figma");
  welt.ids["annotation"] = JSON.stringify(a);
});

Then("zeigt die Annotation die angeheftete Eigenschaft {string} mit dem Wert {string}", async ({ welt }, eigenschaft: string, wert: string) => {
  const a = JSON.parse(welt.ids["annotation"]!);
  expect(a.properties?.[eigenschaft]).toBe(wert);
});
