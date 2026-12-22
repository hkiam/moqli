/**
 * Schritte für Bibliotheken (features/10-bibliotheken): veröffentlichen, aktivieren, durchsuchen, Updates übernehmen,
 * Versionen festhalten, Releases und Abdeckung. Aufbau über MCP-Werkzeuge (publish_library, use_library),
 * Bibliotheksnamen sind je Szenario eindeutig („Name <lauf>“).
 */
import type { Page } from "@playwright/test";
import { expect, Given, Then, When, type MoqliApi, type Welt } from "./fixtures.ts";
import { dateiMit, fuellung, gespeichert, id, knoten, projekt, suche } from "../support/komponenten.ts";

/** Bibliotheken-Bereich (angedockt oder als Dialog) */
const bib = (page: Page) => page.getByRole("region", { name: "Bibliotheken" }).or(page.getByRole("dialog", { name: "Bibliotheken" }));

/** voller (eindeutiger) Name einer Datei des Szenarios */
const voll = (welt: Welt, name: string) => `${name} ${welt.lauf}`;

/** Eintrag einer Bibliothek in der Liste „Verwenden“ */
const eintrag = (page: Page, welt: Welt, name: string) => bib(page).getByRole("listitem").filter({ has: page.getByRole("switch", { name: `${voll(welt, name)} aktivieren` }) });

/** Bibliotheksdatei mit Button, zwei Farbstilen und drei Farbvariablen */
async function bibliothekAnlegen(moqli: MoqliApi, welt: Welt, name: string) {
  const merken = { datei: welt.dateiId, seite: welt.seiteId };
  await dateiMit(moqli, welt, name, (s) => [
    { op: "style", type: "paint", name: "Marke/Primär", color: "#3366ff" },
    { op: "style", type: "paint", name: "Marke/Sekundär", color: "#ff8800" },
    { op: "variables", collection: "Farben", variables: { primär: { type: "color", value: "#3366ff" }, sekundär: { type: "color", value: "#ff8800" }, akzent: { type: "color", value: "#00aa00" } } },
    { op: "create", ref: "lb", type: "component", parent: s, props: { name: "Button", x: 0, y: 0, width: 160, height: 48, fill: "#3366ff" } },
    { op: "create", ref: "lb_t", type: "text", parent: "$lb", props: { name: "Beschriftung", text: "Absenden", x: 12, y: 14 } },
  ]);
  welt.ids[`bib:${name}`] = welt.dateiId!;
  welt.ids["bib:button"] = welt.ids["lb"]!;
  welt.ids["bib:name"] = name;
  if (merken.datei) { welt.dateiId = merken.datei; welt.seiteId = merken.seite; }
}

const bibId = (welt: Welt) => id(welt, `bib:${welt.ids["bib:name"]}`);

// ---------- Testdaten ----------

Given("eine noch nicht veröffentlichte Bibliotheksdatei {string}", async ({ moqli, welt }, name: string) => {
  await bibliothekAnlegen(moqli, welt, name);
  welt.dateiId = welt.ids[`bib:${name}`];
});

Given("eine veröffentlichte Bibliothek {string}", async ({ moqli, welt }, name: string) => {
  await bibliothekAnlegen(moqli, welt, name);
  welt.dateiId = welt.ids[`bib:${name}`];
  await moqli.ok(moqli.q("publish_library", { fileId: bibId(welt), description: "Erste Fassung" }));
});

Given("die Bibliothek {string} ist in der Datei aktiviert", async ({ moqli, welt }, name: string) => {
  await moqli.ok(moqli.q("use_library", { fileId: welt.dateiId, library: id(welt, `bib:${name}`), enabled: true }));
});

Given("eine Datei {string} mit einer Instanz von {string} aus der Bibliothek", async ({ moqli, welt }, datei: string, komp: string) => {
  const pid = await projekt(moqli, welt);
  const f = await moqli.neueDatei(pid, voll(welt, datei));
  welt.ids[`datei:${datei}`] = f.id;
  await moqli.ok(moqli.q("use_library", { fileId: f.id, library: bibId(welt), enabled: true }));
  const refs = await moqli.aendern(f.id, [{ op: "instance", ref: "i", component: komp, parent: f.seite, props: { x: 0, y: 0 } }]);
  welt.ids[`app:${komp}`] = refs["i"]!;
  welt.dateiId = f.id; welt.seiteId = f.seite;
});

Given("in der Bibliothek ist {string} seitdem rot gefärbt", async ({ moqli, welt }, _komp: string) => {
  await moqli.aendern(bibId(welt), [{ op: "update", id: id(welt, "bib:button"), props: { fill: "#ff0000" } }]);
});

Given("in der Bibliothek ist {string} rot gefärbt und als v2 veröffentlicht", async ({ moqli, welt }, _komp: string) => {
  await moqli.aendern(bibId(welt), [{ op: "update", id: id(welt, "bib:button"), props: { fill: "#ff0000" } }]);
  const r = await moqli.ok(moqli.q("publish_library", { fileId: bibId(welt), description: "Button rot" }));
  expect(r.published?.version ?? r.version).toBe(2);
});

// ---------- Bedienung ----------

When("ich die Datei {string} öffne", async ({ page, welt }, datei: string) => {
  await gespeichert(page);
  await page.goto(`/file/${id(welt, `datei:${datei}`)}`);
  await expect(page.getByRole("tree", { name: "Ebenen" })).toBeVisible();
});

When("ich den Bereich „Bibliotheken“ öffne", async ({ page }) => {
  await page.getByRole("navigation", { name: "Werkzeugleiste" }).getByRole("button", { name: "Bibliothek", exact: true }).click();
  await expect(bib(page).getByRole("tab", { name: "Verwenden" })).toBeVisible();
});

When("ich in „Bibliotheken“ den Reiter {string} wähle", async ({ page }, reiter: string) => {
  await bib(page).getByRole("tab", { name: reiter }).click();
});

When("ich als Beschreibung der Veröffentlichung {string} eingebe", async ({ page }, text: string) => {
  await bib(page).getByRole("textbox", { name: "Beschreibung der Veröffentlichung" }).fill(text);
});

Then("zeigt „Bibliotheken“ den Text {string}", async ({ page }, text: string) => {
  await expect(bib(page).getByText(text).first()).toBeVisible();
});

Then("bietet „Bibliotheken“ {string} an", async ({ page }, knopf: string) => {
  await expect(bib(page).getByRole("button", { name: knopf })).toBeVisible();
});

When("ich die Bibliothek {string} aktiviere", async ({ page, welt }, name: string) => {
  const s = bib(page).getByRole("switch", { name: `${voll(welt, name)} aktivieren` });
  await s.click();
  await expect(s).toBeChecked();
});

When("ich die Bibliothek {string} deaktiviere", async ({ page, welt }, name: string) => {
  const s = bib(page).getByRole("switch", { name: `${voll(welt, name)} aktivieren` });
  await expect(s).toBeChecked();
  await s.click();
});

When("ich die Bibliothek {string} durchsuche", async ({ page, welt }, name: string) => {
  await eintrag(page, welt, name).getByRole("button", { name: "Durchsuchen" }).click();
});

When("ich in der Bibliothek {string} bei {string} auf „Einfügen“ klicke", async ({ page, welt }, name: string, komp: string) => {
  const e = eintrag(page, welt, name);
  await e.getByRole("button", { name: "Durchsuchen" }).click();
  await e.getByRole("listitem").filter({ hasText: komp }).getByRole("button", { name: "Einfügen" }).click();
});

Then("steht bei der Bibliothek {string} {string}", async ({ page, welt }, name: string, text: string) => {
  await expect(eintrag(page, welt, name)).toContainText(text);
});

When("ich im Assets-Panel die Quelle {string} aufklappe", async ({ page, welt }, name: string) => {
  const panel = page.getByRole("complementary").first();
  await panel.getByRole("button", { name: new RegExp(`^${voll(welt, name)}`) }).first().click();
  // Bibliotheksinhalte sind nach Seiten gruppiert – die (einzige) Seite der Bibliothek aufklappen
  await expect(panel.getByRole("button", { name: /^Farbstile \d+$/ })).toBeVisible();
  await panel.getByRole("button", { name: /^Seite 1 \d+$/ }).last().click();
});

Then("nennt die Wirkungsanalyse {string} als {string}", async ({ page }, name: string, art: string) => {
  await expect(bib(page).getByRole("listitem").filter({ hasText: name }).filter({ hasText: art }).first()).toBeVisible();
});

Then("steht unter „Versionen“ der Eintrag {string}", async ({ page }, v: string) => {
  await expect(bib(page).getByRole("listitem").filter({ has: page.getByText(v, { exact: true }) }).first()).toBeVisible();
});

Then("zeigt der Editor den Hinweis „Bibliothek „Basis-Bibliothek“: Updates verfügbar \\(Version 2).“", async ({ page, welt }) => {
  await expect(page.getByText(`Bibliothek „${voll(welt, "Basis-Bibliothek")}“: Updates verfügbar (Version 2).`)).toBeVisible();
});

When("ich im Hinweis auf {string} klicke", async ({ page }, knopf: string) => {
  await page.getByRole("button", { name: knopf, exact: true }).first().click();
});

When("ich im Update-Review auf {string} klicke", async ({ page }, knopf: string) => {
  const review = page.getByRole("region", { name: /^Updates aus/ }).or(page.getByRole("dialog", { name: /^Updates aus/ }));
  await review.getByRole("button", { name: new RegExp(`^${knopf}( \\(\\d+\\))?$`) }).click();
});

Then("ist die Instanz von {string} in {string} rot gefüllt", async ({ moqli, welt }, komp: string, datei: string) => {
  await expect.poll(async () => fuellung(await knoten(moqli, id(welt, `datei:${datei}`), id(welt, `app:${komp}`)))).toBe("#ff0000");
});

When("ich bei der Bibliothek {string} die Version {string} wähle", async ({ page, welt }, name: string, version: string) => {
  await bib(page).getByRole("combobox", { name: `Version von ${voll(welt, name)}` }).click();
  await page.getByRole("option", { name: version }).click();
});

Then("zeigt die Bibliothek {string} das Kennzeichen {string}", async ({ page, welt }, name: string, text: string) => {
  await expect(eintrag(page, welt, name).getByText(text)).toBeVisible();
});

Then("zeigt die Bibliothek {string} kein Kennzeichen {string}", async ({ page, welt }, name: string, text: string) => {
  await expect(eintrag(page, welt, name).getByText(text)).toHaveCount(0);
});

Then("hat die Datei {int} Stile und {int} Variablen aus der Bibliothek", async ({ moqli, welt }, stile: number, vars: number) => {
  await expect.poll(async () => {
    const st = await moqli.ok(moqli.q("list_styles", { fileId: welt.dateiId, includeLibraries: false }));
    const v = await moqli.ok(moqli.q("get_variables", { fileId: welt.dateiId }));
    const nV = (Array.isArray(v) ? v : v.collections ?? []).reduce((n: number, c: any) => n + (c.variables?.length ?? 0), 0);
    return `${(st.styles ?? st).length}/${nV}`;
  }).toBe(`${stile}/${vars}`);
});

Then("fragt Moqli, ob „Basis-Bibliothek“ deaktiviert werden soll", async ({ page, welt }) => {
  await expect(page.getByRole("alertdialog", { name: `„${voll(welt, "Basis-Bibliothek")}“ deaktivieren?` })).toBeVisible();
});

When("ich das Deaktivieren mit {string} bestätige", async ({ page }, knopf: string) => {
  await page.getByRole("alertdialog").getByRole("button", { name: knopf }).click();
});

Then("ist die Bibliothek {string} ausgeschaltet und nicht mehr durchsuchbar", async ({ page, welt }, name: string) => {
  await expect(bib(page).getByRole("switch", { name: `${voll(welt, name)} aktivieren` })).not.toBeChecked();
  await expect(eintrag(page, welt, name).getByRole("button", { name: "Durchsuchen" })).toHaveCount(0);
});

When("ich in der durchsuchten Bibliothek auf {string} klicke", async ({ page }, knopf: string) => {
  await bib(page).getByRole("button", { name: knopf, exact: true }).click();
});

Then("meldet Moqli {string}", async ({ page, welt }, text: string) => {
  // Namen in „…“ sind Bibliotheksnamen des Szenarios und tragen in der Anwendung die Laufkennung
  const erwartet = text.replace(/„([^“]+)“/g, (_, n: string) => `„${voll(welt, n)}“`);
  await expect(page.getByText(erwartet).first()).toBeVisible();
});

// ---------- Überblick: gezielte Updates, Analyse, Graph, Releases, Abdeckung ----------

Given("eine Datei {string} mit einer Instanz von {string} und einer Fläche in der Farbe {string} aus der Bibliothek", async ({ moqli, welt }, datei: string, komp: string, variable: string) => {
  const pid = await projekt(moqli, welt);
  const f = await moqli.neueDatei(pid, voll(welt, datei));
  welt.ids[`datei:${datei}`] = f.id;
  await moqli.ok(moqli.q("use_library", { fileId: f.id, library: bibId(welt), enabled: true }));
  const refs = await moqli.aendern(f.id, [
    { op: "instance", ref: "i", component: komp, parent: f.seite, props: { x: 0, y: 0 } },
    { op: "create", ref: "r", type: "rectangle", parent: f.seite, props: { name: "Fläche", x: 240, y: 0, width: 60, height: 60, fillVariable: variable } },
  ]);
  welt.ids[`app:${komp}`] = refs["i"]!;
  welt.dateiId = f.id; welt.seiteId = f.seite;
});

Given("eine weitere Instanz von {string} aus der Bibliothek in {string}", async ({ moqli, welt }, komp: string, datei: string) => {
  const refs = await moqli.aendern(id(welt, `datei:${datei}`), [{ op: "instance", ref: "i2", component: komp, parent: welt.seiteId, props: { x: 0, y: 120 } }]);
  welt.ids[`inst:${komp}`] = refs["i2"]!;
});

Given("in der Bibliothek sind {string} und die Variable {string} rot gefärbt und als v2 veröffentlicht", async ({ moqli, welt }, _komp: string, variable: string) => {
  await moqli.aendern(bibId(welt), [
    { op: "update", id: id(welt, "bib:button"), props: { fill: "#ff0000" } },
    { op: "variables", collection: "Farben", variables: { [variable]: { type: "color", value: "#ff0000" } } },
  ]);
  const r = await moqli.ok(moqli.q("publish_library", { fileId: bibId(welt), description: "Button und primär rot" }));
  expect(r.published?.version).toBe(2);
});

const review = (page: Page) => page.getByRole("region", { name: /^Updates aus/ }).or(page.getByRole("dialog", { name: /^Updates aus/ }));

Then("listet das Update-Review {string} und {string} jeweils mit Häkchen", async ({ page }, a: string, b: string) => {
  for (const name of [a, b]) await expect(review(page).getByRole("checkbox", { name: new RegExp(name) }).first()).toBeChecked();
});

When("ich im Update-Review das Häkchen bei {string} entferne", async ({ page }, name: string) => {
  const c = review(page).getByRole("checkbox", { name: new RegExp(name) }).first();
  await c.uncheck();
  await expect(c).not.toBeChecked();
});

const hexAus = (c: { r: number; g: number; b: number }) => "#" + [c.r, c.g, c.b].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("");

Then("hat die Variable {string} in {string} den Wert {string}", async ({ moqli, welt }, variable: string, datei: string, hex: string) => {
  await expect.poll(async () => {
    const cs = await moqli.ok(moqli.q("get_variables", { fileId: id(welt, `datei:${datei}`) }));
    const v = (cs as any[]).flatMap((c) => c.variables).find((x: any) => x.name === variable);
    return v ? hexAus(Object.values(v.valuesByMode)[0] as any) : "fehlt";
  }).toBe(hex);
});

Then("ist die Instanz von {string} in {string} weiterhin blau gefüllt", async ({ moqli, welt }, komp: string, datei: string) => {
  expect(fuellung(await knoten(moqli, id(welt, `datei:${datei}`), id(welt, `app:${komp}`)))).toBe("#3366ff");
});

const updateHinweis = (page: Page, welt: Welt, name: string) => page.getByText(new RegExp(`^Bibliothek „${voll(welt, name)}“: Updates verfügbar`));

Then("zeigt der Editor weiterhin einen Hinweis auf Updates aus „Basis-Bibliothek“", async ({ page, welt }) => {
  await expect(updateHinweis(page, welt, "Basis-Bibliothek")).toBeVisible();
});

Then("zeigt der Editor keinen Hinweis auf Updates aus „Basis-Bibliothek“", async ({ page, welt }) => {
  await expect(page.getByRole("tree", { name: "Ebenen" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bearbeiten beenden" }).or(page.getByRole("button", { name: /^Bearbeiten/ })).first()).toBeVisible();
  await expect(updateHinweis(page, welt, "Basis-Bibliothek")).toHaveCount(0);
});

Then("zeigt die Analyse die Reiter {string}", async ({ page }, liste: string) => {
  for (const name of liste.split(/,\s*(?=[A-ZÄÖÜ])/)) await expect(bib(page).getByRole("tab", { name: name.trim(), exact: true })).toBeVisible();
});

Then("zeigt die Verwaltung für {string} {int} Datei, {int} Instanz und {int} Abkopplung", async ({ page, welt }, name: string, dateien: number, instanzen: number, ab: number) => {
  const zeile = page.getByRole("row").filter({ has: page.getByRole("link", { name: voll(welt, name), exact: true }) });
  // Spalten: Aufklappen, Bibliothek, Version, Dateien, Veraltet, Instanzen, Stile, Variablen, Abgelöst, Ungenutzte Komp.
  await expect(async () => {
    const z = (await zeile.getByRole("cell").allInnerTexts()).map((t) => t.trim());
    expect([z[3], z[5], z[8]]).toEqual([String(dateien), String(instanzen), String(ab)]);
  }).toPass({ timeout: 15_000 });
});

When("ich in der Seitenleiste „Bibliotheken“ wähle", async ({ page }) => {
  await page.getByRole("link", { name: "Bibliotheken", exact: true }).click();
});

Then("zeigt der Abhängigkeitsgraph den Knoten {string} als Bibliothek v1", async ({ page, welt }, name: string) => {
  const graph = page.getByRole("img", { name: "Abhängigkeitsgraph der Bibliotheken" });
  await expect(graph.getByRole("button", { name: `${voll(welt, name)}, Bibliothek v1`, exact: true })).toBeVisible();
});

When("ich im Abhängigkeitsgraphen den Knoten {string} öffne", async ({ page, welt }, name: string) => {
  await page.getByRole("img", { name: "Abhängigkeitsgraph der Bibliotheken" }).getByRole("button", { name: new RegExp(`^${voll(welt, name)}`) }).click();
  await page.getByRole("button", { name: "Öffnen", exact: true }).click();
});

Then("ist die Datei {string} im Editor geöffnet", async ({ page, welt }, name: string) => {
  await expect(page).toHaveURL(new RegExp(`/file/${id(welt, `datei:${name}`)}`));
  await expect(page.getByRole("tree", { name: "Ebenen" })).toBeVisible();
});

When("ich die Projektansicht öffne", async ({ page, welt }) => {
  await page.goto(`/project/${welt.projektId}`);
});

When("ich im Projekt über „Mehr“ den Eintrag {string} wähle", async ({ page }, eintrag: string) => {
  await page.getByRole("button", { name: "Mehr", exact: true }).click();
  await page.getByRole("menuitem", { name: eintrag }).click();
});

When("ich als Name des Release {string} eingebe", async ({ page }, name: string) => {
  await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill(name);
});

Then("zeigt das Release {string} die Spalten {string}", async ({ page }, name: string, spalten: string) => {
  const d = page.getByRole("dialog");
  await expect(d.getByText(name, { exact: true }).first()).toBeVisible();
  for (const s of spalten.split(",")) await expect(d.getByRole("columnheader", { name: s.trim(), exact: true })).toBeVisible();
});

Then("öffnet sich der Dialog „Designset-Abdeckung“ mit dem Projektnamen im Titel", async ({ page, welt }) => {
  await expect(page.getByRole("dialog", { name: `Designset-Abdeckung · E2E ${welt.lauf}` })).toBeVisible();
});

Then("hat die Abdeckungstabelle die Spalten {string}", async ({ page }, spalten: string) => {
  for (const s of spalten.split(",")) await expect(page.getByRole("dialog").getByRole("columnheader", { name: s.trim(), exact: true })).toBeVisible();
});

Then("steht für die Datei {string} ein Prozentwert unter „Gesamt“", async ({ page, welt }, name: string) => {
  const zeile = page.getByRole("dialog").getByRole("row").filter({ hasText: voll(welt, name) });
  await expect(zeile.getByRole("cell").nth(1)).toHaveText(/^\d+ %$/);
});

// ---------- Agenten-Schnittstelle (MCP) ----------

When("ein Agent {string} mit update_library auf die neue Version bringt", async ({ moqli, welt }, datei: string) => {
  const r = await moqli.ok(moqli.q("update_library", { fileId: id(welt, `datei:${datei}`), library: bibId(welt) }));
  welt.ids["update"] = JSON.stringify(r);
});

Then("meldet update_library die Version {int} mit {int} aktualisierten Komponente", async ({ welt }, version: number, komponenten: number) => {
  expect(JSON.parse(welt.ids["update"]!)).toMatchObject({ version, components: komponenten, conflicts: [] });
});

Then("ist die Hauptkomponente von {string} in {string} rot gefüllt", async ({ moqli, welt }, komp: string, datei: string) => {
  const f = id(welt, `datei:${datei}`);
  const inst = await knoten(moqli, f, id(welt, `app:${komp}`));
  expect(fuellung(await knoten(moqli, f, inst.component.main.id))).toBe("#ff0000");
});

void suche;

// ---------- Herkunft an der Instanz und Rückweg (T415) ----------

When("ich die Ebene {string} in den Ebenen wähle", async ({ page }, name: string) => {
  await page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem", { name: new RegExp(`^${name}`) }).first().click();
});

Then("zeigt der Instanz-Abschnitt die Herkunft „{word}“ in Version {int}", async ({ page }, name: string, v: number) => {
  await expect(page.locator(".library-origin").getByText(new RegExp(`Aus Bibliothek „${name}[^“]*“ · v${v}`))).toBeVisible();
});

Then("öffnet sich die Update-Prüfung für „{word}“", async ({ page }, name: string) => {
  // die Update-Prüfung ist ein Bereich (kein modaler Dialog)
  await expect(page.getByRole("region", { name: new RegExp(`Updates aus „${name}`) })).toBeVisible();
});

When("ich die Update-Prüfung schließe", async ({ page }) => {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: /Updates aus/ })).toHaveCount(0);
});

Then("bin ich wieder in der Datei {string}", async ({ page, welt }, datei: string) => {
  await expect(page).toHaveURL(new RegExp(`/file/${id(welt, `datei:${datei}`)}`));
  await expect(page.getByRole("tree", { name: "Ebenen" })).toBeVisible();
});

// ---------- Einfügen aus einer anderen Datei (T416) ----------

When("ich die Auswahl mit ⌘C kopiere", async ({ page }) => {
  await page.locator(".canvas-wrap").first().hover();
  await page.keyboard.press("ControlOrMeta+c");
});

When("ich mit ⌘V einfüge", async ({ page }) => {
  await page.locator(".canvas-wrap").first().hover();
  await page.keyboard.press("ControlOrMeta+v");
});

Then("meldet Moqli, dass die Bibliothek „{word}“ eingebunden wurde", async ({ page }, name: string) => {
  await expect(page.getByText(new RegExp(`Bibliothek „${name}[^“]*“ eingebunden – die eingefügten Instanzen bleiben mit ihr verknüpft`)).first()).toBeVisible({ timeout: 15_000 });
});

// ---------- Verwendung, Tauschen und Sprung aus der Analyse (T417–T419) ----------

Given("eine Datei {string} mit {int} Instanzen von {string} aus der Bibliothek", async ({ moqli, welt }, datei: string, anzahl: number, komp: string) => {
  const pid = await projekt(moqli, welt);
  const f = await moqli.neueDatei(pid, voll(welt, datei));
  welt.ids[`datei:${datei}`] = f.id;
  await moqli.ok(moqli.q("use_library", { fileId: f.id, library: bibId(welt), enabled: true }));
  await moqli.aendern(f.id, Array.from({ length: anzahl }, (_, i) => ({ op: "instance", ref: `i${i}`, component: komp, parent: f.seite, props: { x: i * 200, y: 0 } })));
  welt.dateiId = f.id; welt.seiteId = f.seite;
});

When("ich unter „Verwendung“ auf „{word} {int} auf dieser Seite auswählen“ klicke", async ({ page }, wort: string, n: number) => {
  await page.getByTestId("component-usage").getByRole("button", { name: `${wort} ${n} auf dieser Seite auswählen` }).click();
});

Then("sind {int} Ebenen ausgewählt", async ({ page }, n: number) => {
  await expect(page.getByText(`${n} Ebenen ausgewählt`).first()).toBeVisible();
});

When("ich unter „Tauschen“ die Komponente {string} aus der Bibliothek wähle", async ({ page }, name: string) => {
  const feld = page.getByRole("combobox", { name: "Instanz tauschen" });
  await feld.click();
  await feld.fill(name);
  await page.getByRole("option", { name: new RegExp(`^${name} · Bibliothek`) }).click();
});

Then("meldet Moqli die ersetzte Instanz „{word}“", async ({ page }, name: string) => {
  await expect(page.getByText(`Instanz durch „${name}“ ersetzt.`).first()).toBeVisible();
});

When("ich in der Bibliotheksanalyse bei „Button“ die Datei {string} öffne", async ({ page, welt }, datei: string) => {
  await gespeichert(page);
  await page.goto(`/file/${bibId(welt)}`);
  await page.getByRole("navigation", { name: "Werkzeugleiste" }).getByRole("button", { name: "Bibliothek", exact: true }).click();
  await bib(page).getByRole("tab", { name: "Diese Datei veröffentlichen" }).click();
  // der Link öffnet einen neuen Tab – hier im selben Tab folgen
  const link = bib(page).getByRole("link", { name: voll(welt, datei), exact: true }).filter({ has: page.locator(":scope") }).and(bib(page).locator("a[href*='usage=']")).first();
  const href = await link.getAttribute("href");
  expect(href).toContain("usage=");
  await page.goto(href!);
});

Then("meldet Moqli, dass {int} Instanzen von „{word}“ ausgewählt sind", async ({ page }, n: number, name: string) => {
  await expect(page.getByText(`${n} Instanzen von „${name}“ ausgewählt.`).first()).toBeVisible({ timeout: 15_000 });
});
