/**
 * Schritte für Variablen und Stile (features/09-variablen): Variablenansicht, Bindungs-Popover am Inspektor,
 * Modes, Alias, Formeln, Stile und Design-Tokens. Prüfung über get_variables, list_styles und get_node.
 */
import type { Page } from "@playwright/test";
import { expect, Given, Then, When, type MoqliApi } from "./fixtures.ts";
import { auswaehlen, dateiMit, fuellung, gespeichert, id, inspektor, kind, knoten } from "../support/komponenten.ts";

const ansicht = (page: Page) => page.getByRole("dialog", { name: "Variablen" });

/** Variablen der Datei (get_variables) */
async function variablen(moqli: MoqliApi, dateiId: string): Promise<any[]> {
  const r = await moqli.ok(moqli.q("get_variables", { fileId: dateiId }));
  return Array.isArray(r) ? r : (r.collections ?? []);
}

/** Variable nach Name mit ihrer Collection */
async function variable(moqli: MoqliApi, dateiId: string, name: string): Promise<{ v: any; c: any } | undefined> {
  for (const c of await variablen(moqli, dateiId)) {
    const v = (c.variables ?? []).find((x: any) => x.name === name);
    if (v) return { v, c };
  }
  return undefined;
}

const hex = (c: any) => (c && typeof c === "object" && "r" in c
  ? `#${[c.r, c.g, c.b].map((x: number) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}` : c);

/** Wert im ersten Mode (Farbe als Hex) */
async function wert(moqli: MoqliApi, dateiId: string, name: string, mode?: string): Promise<unknown> {
  const t = await variable(moqli, dateiId, name);
  if (!t) return undefined;
  const mid = mode ? t.c.modes.find((m: any) => m.name === mode)?.id : t.c.modes[0].id;
  return hex(t.v.valuesByMode?.[mid]);
}

/** Zeile einer Variable in der Tabelle */
const zeile = (page: Page, name: string) => ansicht(page).getByRole("row", { name: new RegExp(`^Details zu ${name} `) });

// ---------- Testdaten ----------

Given("eine Datei mit dem Rechteck {string} ohne Variablen", async ({ moqli, welt }, name: string) => {
  await dateiMit(moqli, welt, "Variablen", (s) => [{ op: "create", ref: "r", type: "rectangle", parent: s, props: { name, x: 0, y: 0, width: 120, height: 80, fill: "#cccccc" } }]);
  welt.ids[`ebene:${name}`] = welt.ids["r"]!;
});

Given("eine Datei mit dem Frame {string} und dem Rechteck {string} darin, gebunden an die Farbvariable {string} = {string}", async ({ moqli, welt }, frame: string, rechteck: string, v: string, farbe: string) => {
  await dateiMit(moqli, welt, "Modes", (s) => [
    { op: "variables", collection: "Farben", modes: ["Mode 1"], variables: { [v]: { type: "color", value: farbe } } },
    { op: "create", ref: "f", type: "frame", parent: s, props: { name: frame, x: 0, y: 0, width: 300, height: 200, fill: "#ffffff" } },
    { op: "create", ref: "r", type: "rectangle", parent: "$f", props: { name: rechteck, x: 20, y: 20, width: 100, height: 60, fillVariable: v } },
  ]);
  welt.ids[`ebene:${frame}`] = welt.ids["f"]!;
  welt.ids[`ebene:${rechteck}`] = welt.ids["r"]!;
});

Given("eine Datei mit den Farbvariablen {string} = {string} und {string} = {string}, {string} an das Rechteck {string} gebunden", async ({ moqli, welt }, a: string, fa: string, b: string, fb: string, gebunden: string, rechteck: string) => {
  await dateiMit(moqli, welt, "Alias", (s) => [
    { op: "variables", collection: "Farben", variables: { [a]: { type: "color", value: fa }, [b]: { type: "color", value: fb } } },
    { op: "create", ref: "r", type: "rectangle", parent: s, props: { name: rechteck, x: 0, y: 0, width: 100, height: 60, fillVariable: gebunden } },
  ]);
  welt.ids[`ebene:${rechteck}`] = welt.ids["r"]!;
});

Given("eine Datei mit den Zahlvariablen {string} = {int} und {string} = {int}", async ({ moqli, welt }, a: string, wa: number, b: string, wb: number) => {
  await dateiMit(moqli, welt, "Formeln", () => [{ op: "variables", collection: "Zahlen", variables: { [a]: { type: "number", value: wa }, [b]: { type: "number", value: wb } } }]);
});

Given("eine Datei mit dem Auto-Layout-Frame {string} mit zwei Kindern und der Zahlvariable {string} = {int}", async ({ moqli, welt }, frame: string, v: string, w: number) => {
  await dateiMit(moqli, welt, "Abstand", (s) => [
    { op: "variables", collection: "Zahlen", variables: { [v]: { type: "number", value: w } } },
    { op: "create", ref: "f", type: "frame", parent: s, props: { name: frame, x: 0, y: 0, width: 300, height: 100, fill: "#ffffff", autoLayout: { direction: "horizontal", spacing: 8 } } },
    { op: "create", ref: "a", type: "rectangle", parent: "$f", props: { name: "Eins", width: 40, height: 40, fill: "#3366ff" } },
    { op: "create", ref: "b", type: "rectangle", parent: "$f", props: { name: "Zwei", width: 40, height: 40, fill: "#3366ff" } },
  ]);
  welt.ids[`ebene:${frame}`] = welt.ids["f"]!;
});

Given("eine Datei mit dem Frame {string} mit dem Rechteck {string} und der Wahrheitswert-Variable {string} = {word}", async ({ moqli, welt }, frame: string, rechteck: string, v: string, w: string) => {
  await dateiMit(moqli, welt, "Sichtbarkeit", (s) => [
    { op: "variables", collection: "Schalter", variables: { [v]: { type: "boolean", value: w === "wahr" } } },
    { op: "create", ref: "f", type: "frame", parent: s, props: { name: frame, x: 0, y: 0, width: 300, height: 200, fill: "#ffffff" } },
    { op: "create", ref: "r", type: "rectangle", parent: "$f", props: { name: rechteck, x: 20, y: 20, width: 100, height: 60, fill: "#ff8800" } },
  ]);
  welt.ids[`ebene:${frame}`] = welt.ids["f"]!;
  welt.ids[`ebene:${rechteck}`] = welt.ids["r"]!;
});

Given("eine Datei mit dem Frame {string}, der Zahlvariable {string} = {int} und der Farbvariable {string} = {string}", async ({ moqli, welt }, frame: string, z: string, zw: number, f: string, fw: string) => {
  await dateiMit(moqli, welt, "Radius", (s) => [
    { op: "variables", collection: "Tokens", variables: { [z]: { type: "number", value: zw }, [f]: { type: "color", value: fw } } },
    { op: "create", ref: "f", type: "frame", parent: s, props: { name: frame, x: 0, y: 0, width: 300, height: 200, fill: "#ffffff" } },
  ]);
  welt.ids[`ebene:${frame}`] = welt.ids["f"]!;
});

// ---------- Variablenansicht ----------

When("ich die Bearbeitung einschalte", async ({ page }) => {
  const leiste = page.getByRole("toolbar", { name: "Werkzeuge" });
  const an = leiste.getByRole("button", { name: "Bearbeiten beenden" });
  // erst warten, bis der Editor seinen Modus zeigt; ein Klick während des Ladens kann verpuffen – dann erneut
  await expect(leiste.getByRole("button", { name: /^Bearbeiten/ }).first()).toBeVisible();
  await expect(async () => {
    if (!(await an.isVisible())) await leiste.getByRole("button", { name: "Bearbeiten (gemeinsam, live)" }).click({ timeout: 2000 });
    await expect(an).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 15_000 });
});

When("ich die Variablenansicht öffne", async ({ page }) => {
  await page.getByRole("navigation", { name: "Werkzeugleiste" }).getByRole("button", { name: "Variablen", exact: true }).click();
  await expect(ansicht(page)).toBeVisible();
});

When("ich die Variablenansicht schließe", async ({ page }) => {
  await ansicht(page).getByRole("button", { name: "Variablen schließen" }).click();
  await expect(ansicht(page)).toHaveCount(0);
});

Then("zeigt die Variablenansicht den Leerzustand mit {string} und {string}", async ({ page }, a: string, b: string) => {
  await expect(ansicht(page).getByRole("heading", { name: "Noch keine Variablen" })).toBeVisible();
  await expect(ansicht(page).getByRole("button", { name: a })).toBeVisible();
  await expect(ansicht(page).getByRole("button", { name: b })).toBeVisible();
});

When("ich in der Variablenansicht eine Variable vom Typ {string} anlege", async ({ page }, typ: string) => {
  await ansicht(page).getByRole("button", { name: "Variable anlegen" }).first().click();
  await page.getByRole("menuitem", { name: new RegExp(`^${typ}`) }).click();
});

Then("gibt es die Collection {string} mit der Farbvariable {string}", async ({ page, moqli, welt }, coll: string, name: string) => {
  await expect(ansicht(page).getByRole("table", { name: `Variablen in ${coll}` })).toBeVisible();
  await expect(zeile(page, name)).toBeVisible();
  await expect.poll(async () => (await variable(moqli, welt.dateiId!, name))?.v.type).toBe("color");
});

Then("gibt es die Collection {string} mit der Zahlvariable {string}", async ({ page, moqli, welt }, coll: string, name: string) => {
  await expect(ansicht(page).getByRole("table", { name: `Variablen in ${coll}` })).toBeVisible();
  await expect(zeile(page, name)).toBeVisible();
  await expect.poll(async () => (await variable(moqli, welt.dateiId!, name))?.c.name).toBe(coll);
});

When("ich in der Variablenansicht den Wert von {string} auf {string} setze", async ({ page }, name: string, w: string) => {
  const feld = zeile(page, name).getByRole("textbox", { name: /^(Farbe \(Hex\)|Zahl|Text)$/ }).first();
  await feld.fill(w);
  await feld.press("Enter");
});

When("ich in der Variablenansicht den Wert von {string} im Mode {string} auf {string} setze", async ({ page }, name: string, mode: string, w: string) => {
  const tabelle = ansicht(page).getByRole("table").first();
  const namen = await tabelle.getByRole("columnheader").evaluateAll((ths) => ths.map((th) => `${(th as HTMLElement).innerText} ${[...th.querySelectorAll("input")].map((i) => i.value).join(" ")}`.trim()));
  const spalte = namen.findIndex((t) => t.startsWith(mode));
  expect(spalte, namen.join("|")).toBeGreaterThan(0);
  const feld = zeile(page, name).getByRole("cell").nth(spalte).getByRole("textbox").first();
  await feld.fill(w);
  await feld.press("Enter");
});

Then("hat die Variable {string} den Wert {int}", async ({ moqli, welt }, name: string, w: number) => {
  await expect.poll(() => wert(moqli, welt.dateiId!, name)).toBe(w);
});

When("ich in der Variablenansicht einen Mode hinzufüge", async ({ page }) => {
  await ansicht(page).getByRole("button", { name: "Mode hinzufügen" }).click();
});

Then("hat die Collection {string} die Modes {string}", async ({ moqli, welt }, coll: string, liste: string) => {
  await expect.poll(async () => (await variablen(moqli, welt.dateiId!)).find((c) => c.name === coll)?.modes.map((m: any) => m.name).join(", ")).toBe(liste);
});

When("ich in der Variablenansicht {string} als Alias auf {string} setze", async ({ page }, name: string, ziel: string) => {
  await zeile(page, name).getByRole("button", { name: "Alias: auf andere Variable verweisen" }).click();
  await page.getByRole("option", { name: new RegExp(ziel) }).first().click();
});

Then("verweist {string} auf {string}", async ({ page, moqli, welt }, name: string, ziel: string) => {
  const t = await variable(moqli, welt.dateiId!, ziel);
  await expect.poll(async () => JSON.stringify((await variable(moqli, welt.dateiId!, name))?.v.valuesByMode)).toContain(t!.v.id);
  await expect(zeile(page, name).getByRole("button", { name: ziel })).toBeVisible();
});

When("ich in der Variablenansicht den Alias von {string} entferne", async ({ page }, name: string) => {
  await zeile(page, name).getByRole("button", { name: "Alias entfernen" }).click();
});

Then("hat {string} wieder einen eigenen Farbwert", async ({ moqli, welt }, name: string) => {
  await expect.poll(async () => String(await wert(moqli, welt.dateiId!, name))).toMatch(/^#[0-9a-f]{6}$/);
});

When("ich in der Variablenansicht bei {string} die Formel {string} eingebe", async ({ page }, name: string, formel: string) => {
  const feld = zeile(page, name).getByRole("textbox").first();
  await feld.fill(formel);
  await feld.press("Enter");
});

Then("zeigt die Variablenansicht bei {string} das Ergebnis {string}", async ({ page }, name: string, ergebnis: string) => {
  await expect(zeile(page, name).getByText(ergebnis, { exact: true })).toBeVisible();
});

// ---------- Binden im Inspektor ----------

When("ich im Inspektor beim Feld {string} die Variable {string} binde", async ({ page }, feld: string, name: string) => {
  await inspektor(page).getByRole("button", { name: `${feld}: Variable binden` }).click();
  await page.getByRole("combobox", { name: /suchen$/ }).last().fill(name);
  await page.keyboard.press("Enter");
});

When("ich im Inspektor am Feld {string} das Bindungs-Popover öffne", async ({ page }, feld: string) => {
  await inspektor(page).getByRole("button", { name: `${feld}: Variable binden` }).click();
});

Then("zeigt das Bindungs-Popover {string} mit dem Wert {string} und nicht {string}", async ({ page }, name: string, w: string, nicht: string) => {
  const liste = page.getByRole("listbox").last();
  await expect(liste.getByRole("option", { name: new RegExp(name) })).toContainText(w);
  await expect(liste.getByRole("option", { name: new RegExp(nicht) })).toHaveCount(0);
});

When("ich im Bindungs-Popover Enter drücke", async ({ page }) => {
  await page.keyboard.press("Enter");
});

When("ich im Inspektor die Bindung am Feld {string} löse", async ({ page }, feld: string) => {
  await inspektor(page).getByRole("button", { name: new RegExp(`^${feld}: `) }).first().click();
  await page.getByRole("button", { name: "Variable lösen" }).last().click();
});

Then("ist {string} von {string} an die Variable {string} gebunden", async ({ moqli, welt }, feld: string, ebene: string, v: string) => {
  await expect.poll(async () => (await knoten(moqli, welt.dateiId!, id(welt, `ebene:${ebene}`))).bindings?.[feld]).toBe(v);
});

Then("ist {string} von {string} nicht mehr gebunden", async ({ moqli, welt }, feld: string, ebene: string) => {
  await expect.poll(async () => (await knoten(moqli, welt.dateiId!, id(welt, `ebene:${ebene}`))).bindings?.[feld]).toBeUndefined();
});

Then("hat {string} die Füllfarbe {string}", async ({ moqli, welt }, ebene: string, farbe: string) => {
  await expect.poll(async () => fuellung(await knoten(moqli, welt.dateiId!, id(welt, `ebene:${ebene}`)))).toContain(farbe);
});

Then("haben die Kinder von {string} {int} px Abstand", async ({ moqli, welt }, ebene: string, px: number) => {
  await expect.poll(async () => {
    const n = await knoten(moqli, welt.dateiId!, id(welt, `ebene:${ebene}`));
    const [a, b] = n.children;
    return b.bounds.x - (a.bounds.x + a.bounds.width);
  }).toBe(px);
});

Then("hat {string} den Eckenradius {int}", async ({ moqli, welt }, ebene: string, r: number) => {
  await expect.poll(async () => (await knoten(moqli, welt.dateiId!, id(welt, `ebene:${ebene}`))).css?.["border-radius"]).toContain(`${r}px`);
});

When("ich im Inspektor für die Collection {string} den Mode {string} wähle", async ({ page }, coll: string, mode: string) => {
  await inspektor(page).getByRole("combobox", { name: `Variablen-Mode ${coll}` }).selectOption({ label: mode });
});

When("ich im Inspektor für die Collection {string} den automatischen Mode wähle", async ({ page }, coll: string) => {
  await inspektor(page).getByRole("combobox", { name: `Variablen-Mode ${coll}` }).selectOption({ index: 0 });
});

Then("nutzt {string} für die Collection {string} den Mode {string}", async ({ moqli, welt }, ebene: string, coll: string, mode: string) => {
  await expect.poll(async () => JSON.stringify((await knoten(moqli, welt.dateiId!, id(welt, `ebene:${ebene}`))).modes ?? null)).toContain(mode);
  void coll;
});

Then("nutzt {string} für die Collection {string} keinen festen Mode mehr", async ({ moqli, welt }, ebene: string, coll: string) => {
  await expect.poll(async () => JSON.stringify((await knoten(moqli, welt.dateiId!, id(welt, `ebene:${ebene}`))).modes?.[coll] ?? null)).toBe("null");
});

Then("steht im Inspektor bei „Sichtbar, wenn“ {string}", async ({ page }, text: string) => {
  await expect(inspektor(page).locator(".visible-when")).toContainText(text);
});

Then("ist {string} ausgeblendet und an {string} gebunden", async ({ moqli, welt }, ebene: string, v: string) => {
  await expect.poll(async () => {
    const n = await knoten(moqli, welt.dateiId!, id(welt, `ebene:${ebene}`));
    return `${n.visible === false || n.hidden === true}|${n.bindings?.visible ?? ""}`;
  }).toBe(`true|${v}`);
});

When("ich die ausgeblendete Ebene {string} in der Ebenenliste auswähle", async ({ page }, name: string) => {
  await page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem", { name }).click();
  await expect(inspektor(page)).toBeVisible({ timeout: 5_000 });
});

When("ich in den Arbeitsmodus „Prototyp“ wechsle", async ({ page }) => {
  await gespeichert(page);
  await page.getByRole("tab", { name: "Prototyp" }).click();
});

Then("gibt es im Inspektor kein Feld „Sichtbar, wenn“", async ({ page }) => {
  await expect(page.getByText("Sichtbar, wenn")).toHaveCount(0);
});

void kind;

// ---------- Stile (stile.feature) ----------

/** Stile-Bereich (angedockt als Region oder als Dialog) */
const stile = (page: Page) => page.getByRole("region", { name: "Stile" }).or(page.getByRole("dialog", { name: "Stile" }));

async function stilListe(moqli: MoqliApi, dateiId: string): Promise<any[]> {
  const r = await moqli.ok(moqli.q("list_styles", { fileId: dateiId }));
  return r.styles ?? r;
}

Given("eine Datei mit den blauen Rechtecken {string}", async ({ moqli, welt }, liste: string) => {
  const namen = liste.split(",").map((s) => s.trim());
  await dateiMit(moqli, welt, "Stile", (s) => namen.map((n, i) => ({ op: "create", ref: `r${i}`, type: "rectangle", parent: s, props: { name: n, x: i * 200, y: 0, width: 100, height: 60, fill: "#3366ff" } })));
  namen.forEach((n, i) => { welt.ids[`ebene:${n}`] = welt.ids[`r${i}`]!; });
});

Given("eine Datei mit den Farbstilen {string}", async ({ moqli, welt }, liste: string) => {
  const namen = liste.split(",").map((s) => s.trim());
  await dateiMit(moqli, welt, "Stilbaum", () => namen.map((n, i) => ({ op: "style", type: "paint", name: n, color: ["#3366ff", "#ff8800", "#888888", "#00aa00"][i % 4] })));
});

When("ich im Inspektor über „Stil für Füllung“ {string} wähle", async ({ page }, eintrag: string) => {
  await inspektor(page).getByRole("button", { name: "Stil für Füllung" }).click();
  await page.getByRole("menuitem", { name: eintrag }).click();
});

Then("zeigt die Füllung den verknüpften Stil {string}", async ({ page }, name: string) => {
  await expect(inspektor(page).getByRole("button", { name: `Füllung: Stil „${name}“ bearbeiten` })).toBeVisible();
});

When("ich die Stile öffne", async ({ page }) => {
  await page.getByRole("navigation", { name: "Werkzeugleiste" }).getByRole("button", { name: "Stile", exact: true }).click();
  await expect(stile(page).getByRole("navigation", { name: "Stilarten" })).toBeVisible();
});

When("ich die Stile schließe", async ({ page }) => {
  await stile(page).getByRole("button", { name: "Schließen" }).first().click();
  await expect(page.getByRole("navigation", { name: "Stilarten" })).toHaveCount(0);
});

When("ich die Stile öffne und die Farbe des Stils {string} auf {string} setze", async ({ page }, name: string, farbe: string) => {
  await page.getByRole("navigation", { name: "Werkzeugleiste" }).getByRole("button", { name: "Stile", exact: true }).click();
  const s = stile(page);
  await s.getByRole("tree", { name: "Stile" }).getByRole("treeitem", { name: name.split("/").pop()! }).click();
  const feld = s.getByRole("textbox", { name: /\(Hex\)$/ }).first();
  await feld.fill(farbe);
  await feld.press("Enter");
});

When("ich an der Füllung im Inspektor den Stil löse", async ({ page }) => {
  await inspektor(page).getByRole("button", { name: "Füllung: Stil lösen" }).click();
});

Then("hat {string} keinen Füllstil mehr", async ({ moqli, welt }, ebene: string) => {
  await expect.poll(async () => (await knoten(moqli, welt.dateiId!, id(welt, `ebene:${ebene}`))).styles?.fill).toBeUndefined();
});

When("ich in den Stilen die Art {string} wähle und einen Stil anlege", async ({ page }, art: string) => {
  const s = stile(page);
  await s.getByRole("navigation", { name: "Stilarten" }).getByRole("button", { name: new RegExp(`^${art} \\d`) }).click();
  await s.getByRole("button", { name: "Stil", exact: true }).click();
});

Then("steht in den Stilen der Stil {string}", async ({ page }, name: string) => {
  await expect(stile(page).getByRole("tree", { name: "Stile" }).getByRole("treeitem", { name: name.split("/").pop()! })).toBeVisible();
});

Then("zeigt die Art {string} in den Stilen die Anzahl {int}", async ({ page }, art: string, n: number) => {
  await expect(stile(page).getByRole("navigation", { name: "Stilarten" }).getByRole("button", { name: `${art} ${n}` })).toBeVisible();
});

Then("gibt es in der Datei einen Stil {string} vom Typ {string}", async ({ moqli, welt }, name: string, typ: string) => {
  await expect.poll(async () => (await stilListe(moqli, welt.dateiId!)).find((s) => s.name === name)?.type).toBe(typ);
});

Then("zeigen die Stile die Ordner {string}", async ({ page }, liste: string) => {
  const baum = stile(page).getByRole("tree", { name: "Stile" });
  for (const o of liste.split(",").map((s) => s.trim())) await expect(baum.getByRole("treeitem", { name: new RegExp(`^${o} \\d`) })).toBeVisible();
});

When("ich in den Stilen den Ordner {string} in {string} umbenenne", async ({ page }, alt: string, neu: string) => {
  const baum = stile(page).getByRole("tree", { name: "Stile" });
  await baum.getByRole("treeitem", { name: new RegExp(`^${alt} \\d`) }).dblclick();
  const f = stile(page).getByRole("textbox", { name: "Ordnername" });
  await f.fill(neu);
  await f.press("Enter");
});

Then("gibt es in der Datei die Farbstile {string}", async ({ moqli, welt }, liste: string) => {
  const soll = liste.split(",").map((s) => s.trim()).sort();
  await expect.poll(async () => (await stilListe(moqli, welt.dateiId!)).map((s) => s.name).sort()).toEqual(soll);
});

// ---------- Design-Tokens und Regelwerk (tokens.feature) ----------

Given("eine Token-Datei {string} mit der Farbe {string} = {string}", async ({ welt }, datei: string, pfad: string, farbe: string) => {
  const json: Record<string, unknown> = {};
  let ziel: any = json;
  const teile = pfad.split(".");
  teile.forEach((t, i) => { ziel = ziel[t] = i === teile.length - 1 ? { $type: "color", $value: farbe } : {}; });
  welt.ids[`tokens:${datei}`] = JSON.stringify(json);
});

Given("eine Token-Datei {string} mit der Dauer {string} = {string} und der Kurve {string} = {string}", async ({ welt }, datei: string, dPfad: string, dauer: string, kPfad: string, kurve: string) => {
  const [d1, d2] = dPfad.split("."); const [k1, k2] = kPfad.split(".");
  const json = {
    [d1!]: { [d2!]: { $type: "duration", $value: dauer } },
    [k1!]: { [k2!]: { $type: "cubicBezier", $value: kurve.split(",").map((x) => Number(x.trim())) } },
  };
  welt.ids[`tokens:${datei}`] = JSON.stringify(json);
});

When("ich in der Variablenansicht die Tokens aus {string} importiere", async ({ page, welt }, datei: string) => {
  const wahl = page.waitForEvent("filechooser");
  await ansicht(page).getByRole("button", { name: "Tokens importieren" }).first().click();
  await (await wahl).setFiles({ name: datei, mimeType: "application/json", buffer: Buffer.from(id(welt, `tokens:${datei}`)) });
});

Then("fragt Moqli „„farben.tokens.json“ importieren?“ mit {string}", async ({ page }, text: string) => {
  const d = page.getByRole("alertdialog", { name: "„farben.tokens.json“ importieren?" });
  await expect(d).toBeVisible();
  await expect(d).toContainText(text);
});

When("ich den Import bestätige", async ({ page }) => {
  await page.getByRole("alertdialog").getByRole("button", { name: "Importieren" }).click();
});

Then("gibt es eine Farbvariable mit {string} und dem Wert {string}", async ({ moqli, welt }, teil: string, farbe: string) => {
  await expect.poll(async () => {
    for (const c of await variablen(moqli, welt.dateiId!)) for (const v of c.variables) if (v.name.includes(teil)) return hex(Object.values(v.valuesByMode)[0]);
    return undefined;
  }).toBe(farbe);
});

Then("gibt es eine Variable {string} vom Typ {string} mit dem Wert {int}", async ({ moqli, welt }, teil: string, typ: string, w: number) => {
  await expect.poll(async () => {
    for (const c of await variablen(moqli, welt.dateiId!)) for (const v of c.variables) if (v.name.endsWith(teil)) return `${v.type}:${JSON.stringify(Object.values(v.valuesByMode)[0])}`;
    return undefined;
  }).toBe(`${typ}:${w}`);
});

Then("gibt es eine Variable {string} vom Typ {string}", async ({ moqli, welt }, teil: string, typ: string) => {
  await expect.poll(async () => {
    for (const c of await variablen(moqli, welt.dateiId!)) for (const v of c.variables) if (v.name.endsWith(teil)) return v.type;
    return undefined;
  }).toBe(typ);
});

Then("zeigt die Variablenansicht bei {string} den Wert {string} in ms", async ({ page }, name: string, w: string) => {
  const z = ansicht(page).getByRole("row", { name: new RegExp(`Details zu (.*/)?${name} `) });
  await expect(z.getByRole("textbox").first()).toHaveValue(w);
  await expect(z).toContainText("ms");
});

When("ich unter „Design-Tokens“ das Format {string} lade", async ({ page, welt }, format: string) => {
  await page.getByRole("combobox", { name: "Format", exact: true }).selectOption({ label: format });
  const laden = page.waitForEvent("download");
  await page.getByRole("link", { name: "Laden" }).or(page.getByRole("button", { name: "Laden" })).first().click();
  const d = await laden;
  welt.ids["download:name"] = d.suggestedFilename();
  const pfad = await d.path();
  welt.ids["download:inhalt"] = (await import("node:fs")).readFileSync(pfad, "utf8");
});

Then("lädt der Browser eine JSON-Datei herunter", async ({ welt }) => {
  expect(welt.ids["download:name"]).toMatch(/\.json$/);
  expect(() => JSON.parse(welt.ids["download:inhalt"]!)).not.toThrow();
});

Then("enthält die Datei die Farbvariable {string} mit {string} {string} und {string} {string}", async ({ welt }, name: string, k1: string, v1: string, k2: string, v2: string) => {
  const json = JSON.parse(welt.ids["download:inhalt"]!);
  const finde = (o: any): any => {
    if (!o || typeof o !== "object") return undefined;
    if (o[name] && typeof o[name] === "object" && "$value" in o[name]) return o[name];
    for (const x of Object.values(o)) { const r = finde(x); if (r) return r; }
    return undefined;
  };
  const t = finde(json);
  expect(t, welt.ids["download:inhalt"]!.slice(0, 400)).toBeTruthy();
  expect(String(t[k1]).toLowerCase()).toBe(v1);
  expect(String(t[k2]).toLowerCase()).toContain(v2);
});

When("ich in der Verwaltung den Bereich {string} und den Reiter {string} öffne", async ({ page }, bereich: string, reiter: string) => {
  await page.getByRole("link", { name: "Verwaltung" }).click();
  await page.getByRole("tab", { name: bereich }).click();
  await page.getByRole("tab", { name: reiter }).click();
});

When("ich für die Prüfregel {string} die Schwere {string} wähle", async ({ page }, regel: string, schwere: string) => {
  await page.getByRole("combobox", { name: `Schwere: ${regel}` }).selectOption({ label: schwere });
});

When("ich die Verwaltungsseite neu lade", async ({ page }) => {
  await page.reload();
});

Then("hat die Prüfregel {string} die Schwere {string}", async ({ page }, regel: string, schwere: string) => {
  const s = page.getByRole("combobox", { name: `Schwere: ${regel}` });
  await expect(s.locator("option:checked")).toHaveText(schwere);
});

When("ich für die Prüfregel {string} wieder den Standard wähle und speichere", async ({ page }, regel: string) => {
  await page.getByRole("combobox", { name: `Schwere: ${regel}` }).selectOption({ index: 0 });
  await page.getByRole("button", { name: "Regelwerk speichern" }).click();
});

// ---------- Agenten-Schnittstelle (MCP) ----------

Given("eine Datei mit der Collection {string} mit den Modes {string} und dem Frame {string}, dessen Füllung an {string} \\(Hell {string}, Dunkel {string}) gebunden ist", async ({ moqli, welt }, collection: string, modes: string, frame: string, variable: string, hell: string, dunkel: string) => {
  await dateiMit(moqli, welt, "Modes", (s) => [
    { op: "variables", collection, modes: modes.split(",").map((m) => m.trim()), variables: { [variable]: { type: "color", values: { Hell: hell, Dunkel: dunkel } } } },
    { op: "create", ref: "f", type: "frame", parent: s, props: { name: frame, x: 0, y: 0, width: 200, height: 120, fillVariable: variable } },
  ]);
  welt.ids[`ebene:${frame}`] = welt.ids["f"]!;
});

When("ein Agent dem Frame {string} für {string} den Mode {string} zuweist", async ({ moqli, welt }, frame: string, collection: string, mode: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: id(welt, `ebene:${frame}`), props: { modes: { [collection]: mode } } }]);
});

When("ein Agent den Mode von {string} für {string} wieder erben lässt", async ({ moqli, welt }, frame: string, collection: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: id(welt, `ebene:${frame}`), props: { modes: { [collection]: null } } }]);
});

Then("liefert get_node für {string} die Modes {string}", async ({ moqli, welt }, frame: string, erwartet: string) => {
  const n = await knoten(moqli, welt.dateiId!, id(welt, `ebene:${frame}`));
  expect(Object.entries(n.modes ?? {}).map(([c, m]) => `${c}=${m}`).join(", ")).toBe(erwartet);
});

Then("liefert get_node für {string} keine Modes mehr", async ({ moqli, welt }, frame: string) => {
  const n = await knoten(moqli, welt.dateiId!, id(welt, `ebene:${frame}`));
  expect(n.modes ?? {}).toEqual({});
});

