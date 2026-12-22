/**
 * Schritte für Komponenten, Instanzen und Varianten (features/08-komponenten).
 * Aufbau über propose_changes, Bedienung über Inspektor, Ebenenliste, Assets-Panel und Tastenkürzel,
 * Prüfung des Ergebnisses über get_node.
 */
import { expect, Given, Then, When, type MoqliApi } from "./fixtures.ts";
import { auswaehlen, dateiMit, fuellung, id, inspektor, kind, knoten, kuerzel, suche, textIn } from "../support/komponenten.ts";

/** Standard-Komponente: 160 × 48, blau, Text „Beschriftung“ = „Absenden“, Ellipse „Symbol“ */
function buttonOps(ref: string, name: string, parent: string, x = 0, y = 0) {
  return [
    { op: "create", ref, type: "component", parent, props: { name, x, y, width: 160, height: 48, fill: "#3366ff" } },
    { op: "create", ref: `${ref}_t`, type: "text", parent: `$${ref}`, props: { name: "Beschriftung", text: "Absenden", x: 12, y: 14, fontSize: 16 } },
    { op: "create", ref: `${ref}_s`, type: "ellipse", parent: `$${ref}`, props: { name: "Symbol", x: 124, y: 12, width: 24, height: 24, fill: "#ffffff" } },
  ];
}

// ---------- Testdaten ----------

Given("eine Datei mit dem Frame {string} mit Text darin", async ({ moqli, welt }, name: string) => {
  await dateiMit(moqli, welt, "Komponenten", (s) => [
    { op: "create", ref: "f", type: "frame", parent: s, props: { name, x: 0, y: 0, width: 160, height: 48, fill: "#3366ff" } },
    { op: "create", ref: "f_t", type: "text", parent: "$f", props: { name: "Beschriftung", text: "Absenden", x: 12, y: 14 } },
  ]);
  welt.ids[`ebene:${name}`] = welt.ids["f"]!;
});

Given("eine Datei mit der Komponente {string}", async ({ moqli, welt }, name: string) => {
  await dateiMit(moqli, welt, "Komponenten", (s) => buttonOps("k", name, s));
  welt.ids[`komp:${name}`] = welt.ids["k"]!;
});

Given("eine Datei mit der Komponente {string} und einer Instanz davon", async ({ moqli, welt }, name: string) => {
  await dateiMit(moqli, welt, "Komponenten", (s) => [...buttonOps("k", name, s), { op: "instance", ref: "i", component: "$k", parent: s, props: { x: 0, y: 200 } }]);
  welt.ids[`komp:${name}`] = welt.ids["k"]!;
  welt.ids[`inst:${name}`] = welt.ids["i"]!;
  welt.ids[`ebene:Symbol`] = welt.ids["k_s"]!;
});

Given("eine Datei mit den Komponenten {string}", async ({ moqli, welt }, liste: string) => {
  const namen = liste.split(",").map((s) => s.trim());
  await dateiMit(moqli, welt, "Komponenten", (s) => namen.flatMap((n, i) => [
    { op: "create", ref: `k${i}`, type: "component", parent: s, props: { name: n, x: i * 200, y: 0, width: 160, height: 48, fill: i ? "#888888" : "#3366ff" } },
    { op: "create", ref: `k${i}_t`, type: "text", parent: `$k${i}`, props: { name: "Beschriftung", text: n, x: 12, y: 14 } },
  ]));
  namen.forEach((n, i) => { welt.ids[`komp:${n}`] = welt.ids[`k${i}`]!; });
});

Given("eine weitere Komponente {string}", async ({ moqli, welt }, name: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [
    { op: "create", ref: "w", type: "component", parent: welt.seiteId, props: { name, x: 400, y: 0, width: 100, height: 32, fill: "#ff0000" } },
    { op: "create", ref: "w_t", type: "text", parent: "$w", props: { name: "Beschriftung", text: name, x: 8, y: 6 } },
  ]);
  welt.ids[`komp:${name}`] = refs["w"]!;
});

Given("eine weitere Instanz von {string}", async ({ moqli, welt }, name: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "instance", ref: "i2", component: id(welt, `komp:${name}`), parent: welt.seiteId, props: { x: 300, y: 200 } }]);
  welt.ids[`inst2:${name}`] = refs["i2"]!;
});

Given("die Hauptkomponente liegt auf der Seite {string}", async ({ moqli, welt }, seite: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "page", ref: "p", name: seite }]);
  welt.ids[`seite:${seite}`] = refs["p"]!;
  await moqli.aendern(welt.dateiId!, [{ op: "move", id: welt.ids["k"], parent: refs["p"] }]);
});

Given("eine Datei mit einem Komponentenset {string} mit den Varianten {string} und einer Instanz davon", async ({ moqli, welt }, set: string, liste: string) => {
  const namen = liste.split(",").map((s) => s.trim());
  await dateiMit(moqli, welt, "Varianten", (s) => [
    ...namen.flatMap((n, i) => [
      { op: "create", ref: `v${i}`, type: "component", parent: s, props: { name: n, x: i * 200, y: 0, width: 160, height: 48, fill: i ? "#888888" : "#3366ff" } },
      { op: "create", ref: `v${i}_t`, type: "text", parent: `$v${i}`, props: { name: "Beschriftung", text: n, x: 12, y: 14 } },
    ]),
    { op: "variants", ref: "set", ids: namen.map((_, i) => `$v${i}`), name: set },
    { op: "instance", ref: "i", component: "$v0", parent: s, props: { x: 0, y: 300 } },
  ]);
  welt.ids[`komp:${set}`] = welt.ids["set"]!;
  welt.ids[`inst:${set}`] = welt.ids["i"]!;
});

// ---------- Auswahl ----------

Given("ich habe die Ebene {string} im Editor ausgewählt", async ({ page, welt }, name: string) => {
  await auswaehlen(page, welt.dateiId!, id(welt, `ebene:${name}`));
});

Given("ich habe die Komponente {string} im Editor ausgewählt", async ({ page, welt }, name: string) => {
  await auswaehlen(page, welt.dateiId!, id(welt, `komp:${name}`));
});

Given("ich habe in der Instanz von {string} die Ebene {string} ausgewählt", async ({ page, welt }, name: string, ebene: string) => {
  await auswaehlen(page, welt.dateiId!, `${id(welt, `inst:${name}`)};${id(welt, `ebene:${ebene}`)}`);
});

Given("ich habe die Instanz von {string} im Editor ausgewählt", async ({ page, welt }, name: string) => {
  await auswaehlen(page, welt.dateiId!, id(welt, `inst:${name}`));
});

When("ich die Instanz von {string} auswähle", async ({ page, welt }, name: string) => {
  await auswaehlen(page, welt.dateiId!, id(welt, `inst:${name}`));
});

When("ich die Ebene {string} der Komponente auswähle", async ({ page, welt }, name: string) => {
  await auswaehlen(page, welt.dateiId!, id(welt, `ebene:${name}`));
});

Given("ich habe die Komponenten {string} und {string} gemeinsam ausgewählt", async ({ page, welt }, a: string, b: string) => {
  await auswaehlen(page, welt.dateiId!, id(welt, `komp:${a}`));
  await page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem", { name: b }).click({ modifiers: ["Shift"] });
  await expect(page.getByText("2 Ebenen ausgewählt")).toBeVisible();
  welt.ids["kontext"] = b;
});

// ---------- Bedienung ----------

When("ich die Auswahl mit ⌥⌘K zur Komponente mache", async ({ page }) => {
  await page.keyboard.press(kuerzel("⌥⌘K"));
});

When("ich die Instanz mit ⌥⌘B ablöse", async ({ page }) => {
  await page.keyboard.press(kuerzel("⌥⌘B"));
});

When("ich den letzten Schritt mit ⌘Z zurücknehme", async ({ page }) => {
  await page.keyboard.press(kuerzel("⌘Z"));
});

When("ich im Panel „Datei“ den Reiter „Assets“ wähle", async ({ page }) => {
  await page.getByRole("tab", { name: "Assets" }).click();
});

When("im Assets-Panel nach {string} suche", async ({ page }, text: string) => {
  await page.getByRole("textbox", { name: "Komponenten, Stile und Variablen suchen" }).fill(text);
});

When("im Assets-Panel auf die Komponente {string} klicke", async ({ page }, name: string) => {
  await page.getByRole("complementary").first().getByRole("button", { name, exact: true }).first().click();
});

When("ich im Kontextmenü der Auswahl „Komponente“ › {string} wähle", async ({ page, welt }, eintrag: string) => {
  await page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem", { name: id(welt, "kontext") }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Komponente", exact: true }).hover();
  await page.getByRole("menuitem", { name: new RegExp(`^${eintrag}`) }).click();
});

When("ich am Komponentenset eine Instanz der ersten Variante erstelle", async ({ page, moqli, welt }) => {
  const set = await knoten(moqli, welt.dateiId!, id(welt, "set"));
  const erste = set.children[0].address as string;
  await auswaehlen(page, welt.dateiId!, erste);
  await inspektor(page).getByRole("button", { name: "Instanz erstellen" }).click();
  await expect(inspektor(page).getByRole("button", { name: /^Instanz / }).first()).toBeVisible();
  const name = id(welt, "setname");
  await expect.poll(async () => (await suche(moqli, welt.dateiId!, name, "instance")).length).toBe(1);
  welt.ids["inst:set"] = (await suche(moqli, welt.dateiId!, name, "instance"))[0].id;
});

When("an der Instanz in der Variantenauswahl {string} den Wert {string} wähle", async ({ page }, eigenschaft: string, wert: string) => {
  await inspektor(page).getByRole("combobox", { name: `Variante ${eigenschaft}` }).or(inspektor(page).getByRole("combobox", { name: eigenschaft, exact: true })).first().selectOption(wert);
});

When("ich an der Komponente die Eigenschaft vom Typ {string} hinzufüge", async ({ page }, typ: string) => {
  await inspektor(page).getByRole("button", { name: "Eigenschaft hinzufügen" }).click();
  await page.getByRole("menuitem", { name: new RegExp(`^${typ}`) }).click();
});

When("die Sichtbarkeit der Ebene an die Eigenschaft {string} binde", async ({ page }, name: string) => {
  await inspektor(page).getByRole("combobox", { name: "Sichtbarkeit an Eigenschaft binden" }).selectOption({ label: name });
});

When("an der Instanz die Eigenschaft {string} auf {string} setze", async ({ page }, name: string, wert: string) => {
  const feld = inspektor(page).getByRole("textbox", { name, exact: true });
  await feld.fill(wert);
  await feld.press("Enter");
});

When("an der Instanz den Schalter {string} ausschalte", async ({ page }, name: string) => {
  const s = inspektor(page).getByRole("switch", { name, exact: true });
  await expect(s).toBeChecked();
  await s.click();
  await expect(s).not.toBeChecked();
});

When("ich die Instanz über „Tauschen“ gegen {string} tausche", async ({ page, moqli, welt }, name: string) => {
  const vorher = await knoten(moqli, welt.dateiId!, id(welt, "inst:Button"));
  welt.ids["pos:vorher"] = `${vorher.bounds.x},${vorher.bounds.y}`;
  await inspektor(page).getByRole("combobox", { name: "Instanz tauschen" }).click();
  await page.keyboard.type(name);
  await page.getByRole("option", { name: new RegExp(`^${name}( ·|$)`) }).first().click();
});

When("ich im Instanz-Abschnitt auf {string} klicke", async ({ page }, knopf: string) => {
  const name = ({ Hauptkomponente: "Hauptkomponente zeigen", "Übertragen": "Änderungen dieser Instanz in die Hauptkomponente übernehmen" } as Record<string, string>)[knopf] ?? knopf;
  await inspektor(page).getByRole("button", { name }).click({ timeout: 10_000 });
});

When("ich die Füllung im Inspektor auf {string} setze", async ({ page }, hex: string) => {
  const feld = inspektor(page).getByRole("textbox", { name: "Füllung (Hex)" });
  await feld.fill(hex);
  await feld.press("Enter");
});

When("ich als Beschreibung der Komponente {string} eintrage", async ({ page }, text: string) => {
  const feld = inspektor(page).getByRole("textbox", { name: "Beschreibung der Komponente" });
  await feld.fill(text);
  await feld.blur();
});

When("als Doku-Link der Komponente {string} eintrage", async ({ page }, url: string) => {
  const feld = inspektor(page).getByRole("textbox", { name: "Doku-Link" });
  await feld.fill(url);
  await feld.press("Enter");
});

When("ich in den Arbeitsmodus „Entwickeln“ wechsle", async ({ page }) => {
  await page.getByRole("tab", { name: "Entwickeln" }).click();
});

When("in der Spielwiese {string} auf {string} stelle", async ({ page }, eigenschaft: string, wert: string) => {
  const sw = page.locator("section.playground");
  if (!(await sw.isVisible())) await page.getByRole("button", { name: /^Spielwiese/ }).click();
  await sw.getByRole("combobox", { name: eigenschaft }).selectOption(wert);
});

When("ich die Spielwiese auf die Ebene zurücksetze", async ({ page }) => {
  await page.locator("section.playground").getByRole("button", { name: "Auf die Ebene zurücksetzen" }).click();
});

// ---------- Prüfungen ----------

Then("zeigt der Inspektor den Komponenten-Abschnitt mit {string} und {string}", async ({ page }, a: string, b: string) => {
  const i = inspektor(page);
  await expect(i.getByRole("button", { name: "Komponente", exact: true })).toBeVisible();
  await expect(i.getByText(a, { exact: true })).toBeVisible();
  await expect(i.getByRole("button", { name: b })).toBeVisible();
});

Then("zeigt der Inspektor keinen Komponenten-Abschnitt", async ({ page }) => {
  await expect(inspektor(page).getByRole("button", { name: "Komponente", exact: true })).toHaveCount(0);
});

Then("zeigt der Inspektor den Instanz-Abschnitt mit {string} und {string}", async ({ page }, a: string, b: string) => {
  const i = inspektor(page);
  await expect(i.getByRole("button", { name: /^Instanz / }).first()).toBeVisible();
  await expect(i.getByRole("button", { name: new RegExp(a, "i") }).first()).toBeVisible();
  await expect(i.getByRole("button", { name: new RegExp(b, "i") }).first()).toBeVisible();
});

Then("zeigt der Inspektor den Instanz-Abschnitt für {string}", async ({ page }, name: string) => {
  await expect(inspektor(page).getByRole("button", { name: `Instanz ${name}` })).toBeVisible();
});

Then("zeigt der Inspektor keinen Instanz-Abschnitt", async ({ page }) => {
  await expect(inspektor(page).getByRole("button", { name: /^Instanz / })).toHaveCount(0);
});

Then("ist {string} im Dokument eine Komponente", async ({ moqli, welt }, name: string) => {
  await expect.poll(async () => (await knoten(moqli, welt.dateiId!, id(welt, `ebene:${name}`))).type).toBe("component");
});

Then("ist {string} im Dokument wieder ein Frame", async ({ moqli, welt }, name: string) => {
  await expect.poll(async () => (await knoten(moqli, welt.dateiId!, id(welt, `ebene:${name}`))).type).toBe("frame");
});

Then("gibt es im Dokument {int} Instanz von {string}", async ({ moqli, welt }, anzahl: number, name: string) => {
  await expect.poll(async () => {
    const liste = await suche(moqli, welt.dateiId!, name, "instance");
    return liste.filter((n) => n.name === name).length;
  }).toBe(anzahl);
});

Then("hat das Komponentenset die Varianten {string}", async ({ page, moqli, welt }, liste: string) => {
  const sets = async () => ((await moqli.ok(moqli.q("list_components", { fileId: welt.dateiId }))) as any[]).filter((c) => c.variants);
  await expect.poll(async () => (await sets()).length).toBe(1);
  const set = (await sets())[0];
  welt.ids["set"] = set.id;
  welt.ids["setname"] = set.name;
  expect(set.variants["Eigenschaft 1"]).toEqual(liste.split(",").map((x) => x.trim()));
  await expect(inspektor(page).getByRole("textbox", { name: "Eigenschaft Eigenschaft 1 umbenennen" })).toBeVisible();
});

Then("ist die Instanz im Dokument die Variante {string}", async ({ moqli, welt }, wert: string) => {
  const inst = welt.ids["inst:set"] ?? welt.ids["inst:Knopf"]!;
  await expect.poll(async () => (await knoten(moqli, welt.dateiId!, inst)).component?.variant?.["Eigenschaft 1"]).toBe(wert);
});

Then("hat die Komponente die Eigenschaft {string} mit dem Standard {string}", async ({ page }, name: string, standard: string) => {
  await expect(inspektor(page).getByRole("textbox", { name: "Name der Eigenschaft" })).toHaveValue(name);
  await expect(inspektor(page).getByRole("textbox", { name: `Standard für ${name}` })).toHaveValue(standard);
});

Then("zeigt die Instanz im Dokument den Text {string}", async ({ moqli, welt }, text: string) => {
  await expect.poll(async () => textIn(await knoten(moqli, welt.dateiId!, id(welt, "inst:Button")))).toBe(text);
});

Then("zeigt die Hauptkomponente {string} weiterhin den Text {string}", async ({ moqli, welt }, name: string, text: string) => {
  expect(textIn(await knoten(moqli, welt.dateiId!, id(welt, `komp:${name}`)))).toBe(text);
});

Then("bietet die Instanz für {string} „Auf Standard zurücksetzen“ an", async ({ page }, _name: string) => {
  await expect(inspektor(page).getByRole("button", { name: "Auf Standard zurücksetzen" })).toBeVisible();
});

Then("ist {string} in der Instanz ausgeblendet", async ({ moqli, welt }, name: string) => {
  await expect.poll(async () => {
    const k = kind(await knoten(moqli, welt.dateiId!, id(welt, "inst:Button")), name);
    return k ? k.visible !== false && k.hidden !== true : false;
  }).toBe(false);
});

Then("ist {string} in der Hauptkomponente sichtbar", async ({ moqli, welt }, name: string) => {
  const k = kind(await knoten(moqli, welt.dateiId!, id(welt, "komp:Button")), name);
  expect(k, "Ebene fehlt in der Hauptkomponente").toBeTruthy();
  expect(k.visible === false || k.hidden === true).toBe(false);
});

Then("ist die Instanz im Dokument eine Instanz von {string} an unveränderter Position", async ({ moqli, welt }, name: string) => {
  await expect.poll(async () => (await knoten(moqli, welt.dateiId!, id(welt, "inst:Button"))).component?.main?.name).toBe(name);
  const n = await knoten(moqli, welt.dateiId!, id(welt, "inst:Button"));
  expect(`${n.bounds.x},${n.bounds.y}`).toBe(welt.ids["pos:vorher"]);
});

Then("ist die abgelöste Ebene ein Frame mit dem Text {string}", async ({ moqli, welt }, text: string) => {
  await expect.poll(async () => (await knoten(moqli, welt.dateiId!, id(welt, "inst:Button"))).type).toBe("frame");
  expect(textIn(await knoten(moqli, welt.dateiId!, id(welt, "inst:Button")))).toBe(text);
});

Then("ist die Seite {string} offen und die Komponente {string} ausgewählt", async ({ page, welt }, seite: string, name: string) => {
  await expect.poll(() => new URL(page.url()).searchParams.get("node")).toBe(id(welt, `komp:${name}`));
  await expect(page.getByRole("navigation", { name: "Pfad" })).toContainText(seite);
});

Then("ist die Ausgangsseite offen und die Instanz ausgewählt", async ({ page, welt }) => {
  await expect.poll(() => new URL(page.url()).searchParams.get("node")).toBe(id(welt, "inst:Button"));
  await expect(page.getByRole("navigation", { name: "Pfad" })).toContainText("Seite 1");
});

Then("sind die Hauptkomponente und beide Instanzen rot gefüllt", async ({ moqli, welt }) => {
  for (const ref of ["komp:Button", "inst:Button", "inst2:Button"]) {
    await expect.poll(async () => fuellung(await knoten(moqli, welt.dateiId!, id(welt, ref))), ref).toBe("#ff0000");
  }
});

Then("ist {string} in der Hauptkomponente und in beiden Instanzen rot gefüllt", async ({ moqli, welt }, ebene: string) => {
  for (const ref of ["komp:Button", "inst:Button", "inst2:Button"]) {
    await expect.poll(async () => fuellung(kind(await knoten(moqli, welt.dateiId!, id(welt, ref)), ebene)), ref).toBe("#ff0000");
  }
});

Then("bietet der Instanz-Abschnitt „Übertragen“ nicht mehr an", async ({ page }) => {
  await expect(inspektor(page).getByRole("button", { name: /Übertragen|in die Hauptkomponente übernehmen/ })).toHaveCount(0);
});

Then("zeigt der Instanz-Abschnitt den Text {string}", async ({ page }, text: string) => {
  await expect(inspektor(page).getByText(text)).toBeVisible();
});

Then("zeigt der Instanz-Abschnitt den Doku-Link {string}", async ({ page }, url: string) => {
  await expect(inspektor(page).locator(`a[href="${url}"]`)).toBeVisible();
});

Then("zeigt der React-Aufruf der Spielwiese {string}", async ({ page }, text: string) => {
  await expect(page.locator("section.playground pre")).toContainText(text);
});

Then("enthält der React-Aufruf der Spielwiese {string} nicht mehr", async ({ page }, text: string) => {
  await expect(page.locator("section.playground pre")).not.toContainText(text);
});

// ---------- Instanzen bearbeiten, Varianten ergänzen, Assets (instanzen.feature) ----------

Given("eine Datei mit der Komponente {string} 120 × 40 mit mittig verankertem Text und einer Instanz davon", async ({ moqli, welt }, name: string) => {
  await dateiMit(moqli, welt, "Constraints", (s) => [
    { op: "create", ref: "k", type: "component", parent: s, props: { name, x: 0, y: 0, width: 120, height: 40, fill: "#3366ff" } },
    { op: "create", ref: "k_t", type: "text", parent: "$k", props: { name: "Beschriftung", text: "OK", x: 50, y: 10, fontSize: 16, constraints: { horizontal: "center", vertical: "center" } } },
    { op: "instance", ref: "i", component: "$k", parent: s, props: { x: 0, y: 200 } },
  ]);
  welt.ids[`komp:${name}`] = welt.ids["k"]!;
  welt.ids[`inst:${name}`] = welt.ids["i"]!;
});

When("ich im Inspektor die Breite auf {string} setze", async ({ page }, wert: string) => {
  const f = inspektor(page).getByRole("textbox", { name: "B", exact: true });
  await f.fill(wert); await f.press("Enter");
});

When("ich im Inspektor die Höhe auf {string} setze", async ({ page }, wert: string) => {
  const f = inspektor(page).getByRole("textbox", { name: "H", exact: true });
  await f.fill(wert); await f.press("Enter");
});

Then("ist die Instanz {int} × {int} groß und der Text steht weiter mittig", async ({ moqli, welt }, b: number, h: number) => {
  await expect.poll(async () => { const n = await knoten(moqli, welt.dateiId!, id(welt, "inst:Button")); return `${n.width}×${n.height}`; }).toBe(`${b}×${h}`);
  const n = await knoten(moqli, welt.dateiId!, id(welt, "inst:Button"));
  const t = kind(n, "Beschriftung");
  // Mitte des Texts liegt (± 1 px) in der Mitte der Instanz
  expect(Math.abs(t.bounds.x + t.bounds.width / 2 - b / 2)).toBeLessThanOrEqual(2);
  expect(Math.abs(t.bounds.y + t.bounds.height / 2 - h / 2)).toBeLessThanOrEqual(2);
});

Then("ist die Hauptkomponente {string} weiterhin {int} × {int} groß", async ({ moqli, welt }, name: string, b: number, h: number) => {
  const n = await knoten(moqli, welt.dateiId!, id(welt, `komp:${name}`));
  expect(`${n.width}×${n.height}`).toBe(`${b}×${h}`);
});

Given("eine Datei mit dem Frame {string} 375 breit und dem Rechteck {string} darin", async ({ moqli, welt }, frame: string, rechteck: string) => {
  await dateiMit(moqli, welt, "Duplizieren", (s) => [
    { op: "create", ref: "f", type: "frame", parent: s, props: { name: frame, x: 0, y: 0, width: 375, height: 300, fill: "#ffffff" } },
    { op: "create", ref: "r", type: "rectangle", parent: "$f", props: { name: rechteck, x: 20, y: 30, width: 100, height: 60, fill: "#3366ff" } },
  ]);
  welt.ids[`ebene:${frame}`] = welt.ids["f"]!;
  welt.ids[`ebene:${rechteck}`] = welt.ids["r"]!;
});

When("ich die Auswahl mit ⌘D dupliziere", async ({ page }) => {
  await page.locator("main canvas").first().focus().catch(() => undefined);
  await page.keyboard.press(kuerzel("⌘D"));
});

When("ich die Ebene {string} im Frame auswähle", async ({ page, welt }, name: string) => {
  await auswaehlen(page, welt.dateiId!, id(welt, `ebene:${name}`));
});

Then("liegt eine Kopie von {string} 40 px rechts neben dem Original", async ({ moqli, welt }, name: string) => {
  await expect.poll(async () => (await suche(moqli, welt.dateiId!, name, "frame")).length).toBe(2);
  const [a, b] = (await suche(moqli, welt.dateiId!, name, "frame")).sort((x, y) => x.x - y.x);
  expect({ x: b.x, y: b.y }).toEqual({ x: a.x + a.width + 40, y: a.y });
});

Then("liegt die Kopie von {string} an derselben Stelle im Frame", async ({ moqli, welt }, name: string) => {
  await expect.poll(async () => (await suche(moqli, welt.dateiId!, name, "rectangle")).length).toBe(2);
  const [a, b] = await suche(moqli, welt.dateiId!, name, "rectangle");
  expect({ x: b.x, y: b.y }).toEqual({ x: a.x, y: a.y });
});

When("ich in der Instanz von {string} den Text auf der Fläche doppelklicke und durch {string} ersetze", async ({ page, welt }, name: string, text: string) => {
  await auswaehlen(page, welt.dateiId!, `${id(welt, `inst:${name}`)};${id(welt, "k_t")}`);
  // Auswahl in die Mitte der Fläche holen (⇧2), dann dort doppelklicken
  await page.keyboard.press("Shift+Digit2");
  const box = (await page.locator("main canvas").first().boundingBox())!;
  await expect(page.getByRole("button", { name: /^Zoom \d/ })).not.toHaveText("100 %");
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.press(kuerzel("⌘A"));
  await page.keyboard.type(text);
  await page.keyboard.press("Escape");
});

Given("eine Datei mit den Rechtecken {string}", async ({ moqli, welt }, liste: string) => {
  const namen = liste.split(",").map((s) => s.trim());
  await dateiMit(moqli, welt, "Rechtecke", (s) => namen.map((n, i) => ({ op: "create", ref: `r${i}`, type: "rectangle", parent: s, props: { name: n, x: i * 200, y: 0, width: 100, height: 40, fill: "#3366ff" } })));
  namen.forEach((n, i) => { welt.ids[`ebene:${n}`] = welt.ids[`r${i}`]!; });
});

Then("hat das Set {string} die Varianten {string}", async ({ moqli, welt }, name: string, liste: string) => {
  const werte = liste.split(",").map((x) => x.trim());
  await expect.poll(async () => {
    const sets = ((await moqli.ok(moqli.q("list_components", { fileId: welt.dateiId }))) as any[]).filter((c) => c.name === name && c.variants);
    return sets[0]?.variants?.["Eigenschaft 1"];
  }).toEqual(werte);
});

When("ich am Set auf den Griff „Variante hinzufügen“ klicke", async ({ page }) => {
  await page.getByRole("button", { name: "Variante hinzufügen" }).click();
});

When("ich die Ebenen {string} und {string} gemeinsam auswähle", async ({ page, welt }, a: string, b: string) => {
  await auswaehlen(page, welt.dateiId!, id(welt, `ebene:${a}`));
  await page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem", { name: b }).click({ modifiers: ["Shift"] });
  await expect(page.getByText("2 Ebenen ausgewählt")).toBeVisible();
  welt.ids["kontext"] = b;
});

Then("sind {string} und {string} eigene Komponenten", async ({ moqli, welt }, a: string, b: string) => {
  for (const n of [a, b]) await expect.poll(async () => (await suche(moqli, welt.dateiId!, n, "component")).length, n).toBe(1);
});

Then("bietet der Inspektor für die Auswahl „Als Varianten kombinieren“ an", async ({ page }) => {
  await expect(inspektor(page).getByRole("button", { name: "Als Varianten kombinieren" })).toBeVisible();
});

Given("in der Instanz von {string} hat die Ebene {string} eine eigene Kontur und einen eigenen Schatten", async ({ moqli, welt }, name: string, ebene: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: id(welt, `inst:${name}`), props: { layers: { [ebene]: { stroke: { color: "#000000", weight: 2 }, shadow: { y: 4, blur: 4, color: "#00000040" } } } } }]);
});

Then("sind im Inspektor die Abschnitte {string} als überschrieben markiert", async ({ page }, liste: string) => {
  for (const a of liste.split(",").map((s) => s.trim())) {
    await expect(inspektor(page).getByRole("button", { name: `${a} zurücksetzen` })).toBeVisible();
  }
});

When("ich im Inspektor den Abschnitt {string} zurücksetze", async ({ page }, a: string) => {
  await inspektor(page).getByRole("button", { name: `${a} zurücksetzen` }).click();
});

Then("hat {string} in der Instanz keine Kontur mehr, aber weiterhin einen Schatten", async ({ moqli, welt }, ebene: string) => {
  const schatten = async () => kind(await knoten(moqli, welt.dateiId!, id(welt, "inst:Button")), ebene).css["box-shadow"] ?? "";
  await expect.poll(schatten).not.toContain("inset");
  expect(await schatten()).toContain("rgba(0, 0, 0, 0.25)");
});

Given("eine Datei mit dem Rechteck {string}, dem Farbstil {string} und der Farbvariable {string}", async ({ moqli, welt }, rechteck: string, stil: string, variable: string) => {
  await dateiMit(moqli, welt, "Assets", (s) => [
    { op: "style", type: "paint", name: stil, color: "#ff8800" },
    { op: "variables", collection: "Farben", variables: { [variable]: { type: "color", value: "#00aa00" } } },
    { op: "create", ref: "r", type: "rectangle", parent: s, props: { name: rechteck, x: 0, y: 0, width: 100, height: 60, fill: "#cccccc" } },
  ]);
  welt.ids[`ebene:${rechteck}`] = welt.ids["r"]!;
});

Then("stehen im Assets-Panel unter „Diese Datei“ die Gruppen {string} und {string}", async ({ page }, a: string, b: string) => {
  const panel = page.getByRole("complementary").first();
  await expect(panel.getByRole("heading", { name: /^Diese Datei/ })).toBeVisible();
  for (const g of [a, b]) await expect(panel.getByRole("button", { name: new RegExp(`^${g} \\d`) })).toBeVisible();
});

When("ich im Assets-Panel den Farbstil {string} anklicke", async ({ page }, name: string) => {
  const panel = page.getByRole("complementary").first();
  const eintrag = panel.getByRole("button", { name: new RegExp(`^${name}`) });
  if (!(await eintrag.isVisible())) await panel.getByRole("button", { name: /^Farbstile \d/ }).click();
  await eintrag.first().click();
});

When("ich im Assets-Panel die Variable {string} anklicke", async ({ page }, name: string) => {
  const panel = page.getByRole("complementary").first();
  const eintrag = panel.getByRole("button", { name: new RegExp(`^${name}`) });
  if (!(await eintrag.isVisible())) await panel.getByRole("button", { name: /^Variablen · / }).first().click();
  await eintrag.first().click();
});

Then("hat {string} den Füllstil {string}", async ({ moqli, welt }, ebene: string, stil: string) => {
  await expect.poll(async () => (await knoten(moqli, welt.dateiId!, id(welt, `ebene:${ebene}`))).styles?.fill).toBe(stil);
});

Then("ist die Füllung von {string} an die Variable {string} gebunden", async ({ moqli, welt }, ebene: string, variable: string) => {
  await expect.poll(async () => (await knoten(moqli, welt.dateiId!, id(welt, `ebene:${ebene}`))).bindings?.fill).toBe(variable);
});

// ---------- Agenten-Schnittstelle (MCP) ----------

When("ein Agent der Komponente {string} die Beschreibung {string} gibt", async ({ moqli, welt }, name: string, text: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: id(welt, `komp:${name}`), props: { description: text } }]);
});

When("ein Agent die Beschreibung der Komponente {string} entfernt", async ({ moqli, welt }, name: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: id(welt, `komp:${name}`), props: { description: null } }]);
});

async function katalog(moqli: MoqliApi, dateiId: string, name: string, detail = false) {
  const r = await moqli.ok(moqli.q("list_components", { fileId: dateiId, query: name, detail }));
  const liste: any[] = Array.isArray(r) ? r : r.components ?? [];
  const k = liste.find((x) => x.name === name);
  expect(k, `Komponente ${name} fehlt in list_components`).toBeTruthy();
  return k;
}

Then("liefert list_components mit Details für {string} die volle Beschreibung {string}", async ({ moqli, welt }, name: string, text: string) => {
  expect((await katalog(moqli, welt.dateiId!, name, true)).detail?.description).toBe(text);
});

Then("liefert list_components für {string} keine Beschreibung mehr", async ({ moqli, welt }, name: string) => {
  expect((await katalog(moqli, welt.dateiId!, name)).description).toBeUndefined();
});

Then("liefert list_components für {string} die Beschreibung {string}", async ({ moqli, welt }, name: string, text: string) => {
  expect((await katalog(moqli, welt.dateiId!, name)).description).toBe(text);
});
