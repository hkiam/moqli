/**
 * Schritte für „21 Leistung (große Dateien)“: synthetische große Dateien über die Agenten-Schnittstelle aufbauen
 * (propose_changes in Paketen zu höchstens 500 Befehlen) und Antwortzeiten im Editor mit großzügigen Grenzwerten
 * messen. Die Grenzwerte fangen grobe Rückschritte ab (z. B. 10× langsamer), keine Feinmessung – gefühlte
 * Flüssigkeit beim Zoomen und Verschieben bleibt manuell. Editor-Hilfsschritte stehen in ki.steps.ts.
 */
import type { Page } from "@playwright/test";
import { expect, Given, Then, When, type MoqliApi, type Welt } from "./fixtures.ts";
import { AUTH_FILE } from "../support/konto.ts";
import { bearbeitenOeffnen, ebenenBaum, seitenKinder } from "./ki.steps.ts";

const MOD = process.platform === "darwin" ? "Meta" : "Control";
const PAKET = 500;

async function inPaketen(moqli: MoqliApi, dateiId: string, ops: unknown[][]) {
  // ops: Gruppen, die zusammenbleiben müssen ($ref innerhalb einer Gruppe)
  let paket: unknown[] = [];
  const refs: Record<string, string> = {};
  for (const g of ops) {
    if (paket.length + g.length > PAKET) { Object.assign(refs, await moqli.aendern(dateiId, paket, "Leistungstest-Aufbau")); paket = []; }
    paket.push(...g);
  }
  if (paket.length) Object.assign(refs, await moqli.aendern(dateiId, paket, "Leistungstest-Aufbau"));
  return refs;
}

function messen(welt: Welt): Record<string, number> {
  return ((welt as any).messung ??= {});
}

/** Konsolenfehler der Seite sammeln (für „keine Fehler“) */
function konsoleBeobachten(page: Page, welt: Welt) {
  const fehler: string[] = ((welt as any).konsole ??= []);
  if ((welt as any).konsoleAn) return;
  (welt as any).konsoleAn = true;
  page.on("console", (m) => { if (m.type() === "error") fehler.push(m.text()); });
  page.on("pageerror", (e) => fehler.push(e.message));
}

// ---------- Aufbau ----------

Given("eine große Datei mit {int} Frames zu je {int} Ebenen", async ({ moqli, welt, $testInfo }, frames: number, kinder: number) => {
  $testInfo.setTimeout(240_000);
  await grosseDatei(moqli, welt, frames, kinder);
});

/** große Datei als gespeicherte Version (die Knotenzahl der Metadaten stammt aus der Version) */
Given("eine große Datei mit {int} Frames zu je {int} Ebenen als gespeicherte Version", async ({ moqli, welt, $testInfo }, frames: number, kinder: number) => {
  $testInfo.setTimeout(360_000);
  await grosseDatei(moqli, welt, frames, kinder);
  await moqli.ok(moqli.post(`/api/files/${welt.dateiId}/versions/live`, { label: "Aufbau" }));
});

Given("die große Datei hat ungespeicherte Live-Änderungen", async ({ moqli, welt }) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: welt.ids["frame:letzter"], props: { name: "Letzter Screen" } }], "Live-Änderung");
  expect((await moqli.ok(moqli.get(`/api/files/${welt.dateiId}`))).liveChanged).toBe(true);
});

async function grosseDatei(moqli: MoqliApi, welt: Welt, frames: number, kinder: number) {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Groß ${welt.lauf}`);
  welt.dateiId = f.id; welt.seiteId = f.seite;
  const spalten = Math.ceil(Math.sqrt(frames));
  const gruppen: unknown[][] = [];
  for (let i = 0; i < frames; i++) {
    const g: unknown[] = [{ op: "create", ref: `f${i}`, type: "frame", parent: f.seite, props: { name: `Screen ${i + 1}`, x: (i % spalten) * 500, y: Math.floor(i / spalten) * 900, width: 400, height: 800, fill: "#ffffff" } }];
    for (let k = 0; k < kinder; k++) g.push({ op: "create", type: "rectangle", parent: `$f${i}`, props: { name: `Element ${i + 1}.${k + 1}`, x: 10 + (k % 5) * 76, y: 10 + Math.floor(k / 5) * 60, width: 66, height: 50, fill: "#0f6cbd" } });
    gruppen.push(g);
  }
  const start = Date.now();
  const refs = await inPaketen(moqli, f.id, gruppen);
  messen(welt)["aufbau"] = Date.now() - start;
  welt.ids["frames"] = String(frames);
  welt.ids["frame:erster"] = refs["f0"]!;
  welt.ids["frame:letzter"] = refs[`f${frames - 1}`]!;
}

Given("eine Datei mit {int} Komponenten und je einer Instanz", async ({ moqli, welt, $testInfo }, anzahl: number) => {
  $testInfo.setTimeout(240_000);
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Komponenten ${welt.lauf}`);
  welt.dateiId = f.id; welt.seiteId = f.seite;
  const komp = Array.from({ length: anzahl }, (_, i) => [{ op: "create", ref: `c${i}`, type: "component", parent: f.seite, props: { name: `Baustein ${i + 1}`, x: (i % 40) * 150, y: Math.floor(i / 40) * 100, width: 120, height: 60, fill: "#0f6cbd" } }]);
  const refs = await inPaketen(moqli, f.id, komp);
  const inst = Array.from({ length: anzahl }, (_, i) => [{ op: "instance", component: refs[`c${i}`], parent: f.seite, props: { x: (i % 40) * 150, y: 10_000 + Math.floor(i / 40) * 100 } }]);
  await inPaketen(moqli, f.id, inst);
  welt.ids["komponenten"] = String(anzahl);
});

// ---------- Öffnen ----------

When("ich die große Datei im Editor öffne und die Zeit bis zur Bedienbarkeit messe", async ({ page, welt }) => {
  konsoleBeobachten(page, welt);
  const start = Date.now();
  await page.goto(`/file/${welt.dateiId}`);
  await expect(ebenenBaum(page).getByText("Screen 1", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("main.stage canvas").first()).toBeVisible({ timeout: 60_000 });
  messen(welt)["oeffnen"] = Date.now() - start;
});

When("ich die große Datei im gemeinsamen Bearbeiten öffne", async ({ page, welt }) => {
  konsoleBeobachten(page, welt);
  const start = Date.now();
  await bearbeitenOeffnen(page, welt);
  await expect(ebenenBaum(page).getByRole("treeitem").first()).toBeVisible({ timeout: 60_000 });
  messen(welt)["oeffnen"] = Date.now() - start;
});

When("ich die große Datei im Editor öffne, ohne das Bearbeiten zu starten", async ({ page, welt }) => {
  konsoleBeobachten(page, welt);
  await page.goto(`/file/${welt.dateiId}`);
  await expect(ebenenBaum(page).getByText("Screen 1", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
});

const grosseDateiHinweis = (page: Page) => page.locator(".note").filter({ hasText: "ungespeicherte Live-Änderungen" }).filter({ hasText: "Große Datei" });

Then("zeigt der Editor den Hinweis „Große Datei“ mit dem Knopf „Bearbeiten starten“", async ({ page }) => {
  const hinweis = grosseDateiHinweis(page);
  await expect(hinweis).toBeVisible({ timeout: 60_000 });
  await expect(hinweis).toContainText("ungespeicherte Live-Änderungen");
  await expect(hinweis.getByRole("button", { name: "Bearbeiten starten", exact: true })).toBeVisible();
});

Then("zeigt der Editor keinen Hinweis „Große Datei“", async ({ page }) => {
  await expect(grosseDateiHinweis(page)).toHaveCount(0);
});

Then("ist das Bearbeiten nicht gestartet", async ({ page }) => {
  // dem automatischen Start Zeit lassen – er darf auch danach nicht kommen
  await page.waitForTimeout(2000);
  await expect(page.getByRole("button", { name: "Bearbeiten beenden" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Bearbeiten (gemeinsam, live)" })).toBeVisible();
});

When("ich im Hinweis auf „Bearbeiten starten“ klicke", async ({ page }) => {
  await grosseDateiHinweis(page).getByRole("button", { name: "Bearbeiten starten", exact: true }).click();
});

Then("ist das Bearbeiten gestartet", async ({ page }) => {
  await expect(page.getByRole("button", { name: "Bearbeiten beenden" })).toBeVisible({ timeout: 60_000 });
});

When("ich das Bearbeiten der großen Datei beende", async ({ page }) => {
  await page.getByRole("button", { name: "Bearbeiten beenden" }).click();
  await expect(page.getByRole("button", { name: "Bearbeiten (gemeinsam, live)" })).toBeVisible();
});

Then("zeigt die Ebenenliste der gespeicherten Version {string} statt {string}", async ({ page }, alt: string, neu: string) => {
  // der Rückweg lädt die Version nach; bis dahin bleibt der letzte Live-Stand sichtbar
  await expect(ebenenBaum(page).getByText(alt, { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(ebenenBaum(page).getByText(neu, { exact: true })).toHaveCount(0);
});

Then("ist die Datei nach höchstens {int} Sekunden bedienbar", async ({ welt }, s: number) => {
  expect(messen(welt)["oeffnen"], `Öffnen dauerte ${messen(welt)["oeffnen"]} ms`).toBeLessThanOrEqual(s * 1000);
});

When("ich im Ebenenpanel {string} anklicke und die Reaktionszeit messe", async ({ page, welt }, name: string) => {
  const zeile = ebenenBaum(page).getByRole("treeitem").filter({ has: page.getByText(name, { exact: true }) }).first();
  const start = Date.now();
  await zeile.click();
  await expect(zeile).toHaveAttribute("aria-selected", "true");
  messen(welt)["klick"] = Date.now() - start;
});

Then("reagiert der Editor darauf innerhalb von {int} ms", async ({ welt }, ms: number) => {
  const letzte = Object.entries(messen(welt)).filter(([k]) => k !== "aufbau" && k !== "oeffnen").pop();
  expect(letzte, "keine Messung").toBeTruthy();
  expect(letzte![1], `${letzte![0]} dauerte ${letzte![1]} ms`).toBeLessThanOrEqual(ms);
});

Then("zeigt die Browser-Konsole keine Fehler", async ({ welt }) => {
  const fehler: string[] = (welt as any).konsole ?? [];
  // Netzwerk-Hinweise des Browsers (z. B. abgebrochene Bildanfragen) sind keine Fehler der Anwendung
  expect(fehler.filter((f) => !/Failed to load resource|net::ERR_ABORTED/.test(f))).toEqual([]);
});

// ---------- Ebenenpanel ----------

When("ich im Ebenenpanel nach {string} suche und die Zeit bis zum Treffer messe", async ({ page, welt }, text: string) => {
  const feld = page.getByRole("textbox", { name: "Ebenen suchen" }).or(page.getByLabel("Ebenen suchen")).first();
  const start = Date.now();
  await feld.fill(text);
  await expect(ebenenBaum(page).getByText(text, { exact: true }).first()).toBeVisible();
  messen(welt)["suche"] = Date.now() - start;
});

When("ich im Ebenenpanel {string} aufklappe und die Zeit bis zur letzten Unterebene messe", async ({ page, welt }, name: string) => {
  const zeile = ebenenBaum(page).getByRole("treeitem").filter({ has: page.getByText(name, { exact: true }) }).first();
  await zeile.click();
  const start = Date.now();
  await zeile.focus();
  await page.keyboard.press("ArrowRight");
  const nummer = name.replace("Screen ", "");
  await expect(ebenenBaum(page).getByText(new RegExp(`^Element ${nummer}\\.\\d+$`)).first()).toBeVisible();
  messen(welt)["aufklappen"] = Date.now() - start;
});

When("ich im Ebenenpanel bis ans Ende scrolle", async ({ page, welt }) => {
  const start = Date.now();
  const baum = ebenenBaum(page);
  await baum.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(baum.getByText(`Screen ${welt.ids["frames"]}`, { exact: true }).first()).toBeVisible();
  messen(welt)["scrollen"] = Date.now() - start;
});

// ---------- Viele Ebenen auswählen, verschieben, löschen ----------

async function editorFokus(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

When("ich mit dem Tastenkürzel alles auswähle", async ({ page, welt }) => {
  await editorFokus(page);
  const start = Date.now();
  await page.keyboard.press(`${MOD}+a`);
  await expect(ebenenBaum(page).getByRole("treeitem", { selected: true }).nth(1)).toBeVisible();
  messen(welt)["auswahl"] = Date.now() - start;
});

When("ich die Auswahl mit ⇧→ um 10 Pixel nach rechts verschiebe", async ({ page, moqli, welt }) => {
  const vorher = await position(moqli, welt, "letzter");
  welt.ids["x-vorher"] = String(vorher);
  const start = Date.now();
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(() => position(moqli, welt, "letzter"), { timeout: 30_000, intervals: [100, 200, 500] }).toBe(vorher + 10);
  messen(welt)["verschieben"] = Date.now() - start;
});

async function position(moqli: MoqliApi, welt: Welt, welcher: string): Promise<number> {
  const r = await moqli.ok(moqli.q("get_node", { fileId: welt.dateiId, nodeId: welt.ids[`frame:${welcher}`], depth: 0 }));
  return r.bounds.pageX;
}

Then("sind der erste und der letzte Frame um 10 Pixel nach rechts gewandert", async ({ moqli, welt }) => {
  expect(await position(moqli, welt, "letzter")).toBe(Number(welt.ids["x-vorher"]) + 10);
  expect(await position(moqli, welt, "erster")).toBe(10);
});

When("ich die Auswahl lösche", async ({ page, moqli, welt }) => {
  const start = Date.now();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await seitenKinder(moqli, welt.dateiId!)).length, { timeout: 30_000, intervals: [100, 200, 500] }).toBe(0);
  messen(welt)["loeschen"] = Date.now() - start;
});

When("ich das Löschen mit Rückgängig zurücknehme", async ({ page, moqli, welt }) => {
  await editorFokus(page);
  const start = Date.now();
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(async () => (await seitenKinder(moqli, welt.dateiId!)).length, { timeout: 30_000, intervals: [100, 200, 500] }).toBe(Number(welt.ids["frames"]));
  messen(welt)["rueckgaengig"] = Date.now() - start;
});

Then("liegen wieder alle Frames mit ihren Ebenen auf der Seite", async ({ moqli, welt }) => {
  const r = await moqli.ok(moqli.q("get_node", { fileId: welt.dateiId, nodeId: welt.ids["frame:letzter"], depth: 1 }));
  expect((r.children ?? []).length).toBeGreaterThan(0);
});

// ---------- Prüfmodus ----------

When("ich mit ⌥3 in den Arbeitsmodus „Prüfen“ wechsle", async ({ page, welt }) => {
  await editorFokus(page);
  const start = Date.now();
  await page.keyboard.press("Alt+Digit3");
  await expect(page.getByRole("tablist", { name: "Arbeitsmodus" }).getByRole("tab", { name: /^Prüfen/ })).toHaveAttribute("aria-selected", "true");
  messen(welt)["pruefen"] = Date.now() - start;
});

When("ich mit ⌥1 in den Arbeitsmodus „Entwerfen“ zurückwechsle", async ({ page, welt }) => {
  await editorFokus(page);
  const start = Date.now();
  await page.keyboard.press("Alt+Digit1");
  await expect(page.getByRole("tablist", { name: "Arbeitsmodus" }).getByRole("tab", { name: /^Entwerfen/ })).toHaveAttribute("aria-selected", "true");
  messen(welt)["entwerfen"] = Date.now() - start;
});

// ---------- Mehrere Personen ----------

When("eine zweite Person dieselbe große Datei gemeinsam bearbeitet", async ({ browser, welt }) => {
  const ctx = await browser.newContext({ storageState: AUTH_FILE, viewport: { width: 1600, height: 900 } });
  const zweite = await ctx.newPage();
  (welt as any).zweite = { ctx, page: zweite };
  await bearbeitenOeffnen(zweite, welt);
});

When("die zweite Person den Frame {string} im Ebenenpanel in {string} umbenennt", async ({ welt }, alt: string, neu: string) => {
  const zweite: Page = (welt as any).zweite.page;
  await ebenenBaum(zweite).getByText(alt, { exact: true }).first().dblclick();
  const feld = zweite.getByRole("textbox", { name: "Ebenenname" });
  await feld.fill(neu);
  (welt as any).umbenanntUm = Date.now();
  await feld.press("Enter");
});

Then("sehe ich {string} im eigenen Ebenenpanel nach höchstens {int} Sekunden", async ({ page, welt }, name: string, s: number) => {
  await expect(ebenenBaum(page).getByText(name, { exact: true }).first()).toBeVisible({ timeout: s * 1000 });
  messen(welt)["sync"] = Date.now() - (welt as any).umbenanntUm;
  await (welt as any).zweite.ctx.close();
});

// ---------- Zur Hauptkomponente ----------

When("ich die Instanz von {string} im Ebenenpanel auswähle", async ({ page }, name: string) => {
  // Instanzen heißen wie ihre Komponente; in den Suchtreffern steht die Komponente oben, die Instanz darunter
  await page.getByRole("textbox", { name: "Ebenen suchen" }).or(page.getByLabel("Ebenen suchen")).first().fill(name);
  const treffer = ebenenBaum(page).getByRole("treeitem").filter({ has: page.getByText(name, { exact: true }) });
  await expect(treffer).toHaveCount(2);
  await treffer.last().click();
  await expect(treffer.last()).toHaveAttribute("aria-selected", "true");
});

When("ich über die Befehlspalette „Zur Hauptkomponente“ springe und die Zeit messe", async ({ page, welt }) => {
  await page.keyboard.press(`${MOD}+k`);
  const palette = page.getByRole("dialog", { name: "Aktionen" });
  await palette.getByRole("combobox").fill("Zur Hauptkomponente");
  const start = Date.now();
  await palette.getByRole("combobox").press("Enter");
  // Suchtreffer: oben die Komponente, darunter die Instanz (siehe Auswahl der Instanz)
  const treffer = ebenenBaum(page).getByRole("treeitem").filter({ hasText: /Baustein/ });
  await expect(treffer.first()).toHaveAttribute("aria-selected", "true");
  await expect(treffer.last()).toHaveAttribute("aria-selected", "false");
  messen(welt)["hauptkomponente"] = Date.now() - start;
});
