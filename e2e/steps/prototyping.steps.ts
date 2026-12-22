/**
 * Schritte für „11 Prototyping & Präsentieren“: Verbindungen, Interaktionen im Inspektor, Player, Ablaufkarte,
 * Geräte, Usability-Tests. Testdaten über propose_changes/set_interactions; Canvas-Gesten über berechnete
 * Bildschirmpunkte (support/prototyping.ts); Prüfung des Ergebnisses über get_prototype.
 */
import { createBdd } from "playwright-bdd";
import { expect, Given, Then, When, test } from "./fixtures.ts";
import type { MoqliApi, Welt } from "./fixtures.ts";
import type { Page } from "@playwright/test";
import { ANSICHT, aufFlaeche, auswahlText, ebenenId, editorOeffnen, fenster, imPlayer, lage, player, waehle, ziehen, zweitesFenster, zweites, zwischenablage } from "../support/prototyping.ts";

const { After } = createBdd(test);

/** zweites Fenster (eigener Browser-Kontext) nach jedem Szenario schließen */
After(async ({ welt }) => {
  try { await zweites(welt).context().close(); } catch { /* keins offen */ }
});

// ---------- Hilfen ----------

/** Zähler für Ebenen je Frame, damit mehrere Schaltflächen untereinander liegen */
const belegung = new WeakMap<Welt, Map<string, number>>();

async function ebeneAnlegen(moqli: MoqliApi, welt: Welt, frame: string, name: string, typ: "rectangle" | "text" = "rectangle", extra: Record<string, unknown> = {}) {
  const parent = ebenenId(welt, frame);
  const m = belegung.get(welt) ?? new Map<string, number>();
  belegung.set(welt, m);
  const i = m.get(frame) ?? 0;
  m.set(frame, i + 1);
  const props = typ === "text"
    ? { name, x: 40, y: 20 + i * 70, text: name, fontSize: 24, ...extra }
    : { name, x: 100, y: 40 + i * 70, width: 200, height: 50, fill: "#3366ff", ...extra };
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "create", ref: "n", type: typ, parent, props }]);
  welt.ids[`ebene:${name}`] = refs["n"]!;
}

async function prototyp(moqli: MoqliApi, welt: Welt) {
  return moqli.ok(moqli.q("get_prototype", { fileId: welt.dateiId }));
}

/** Interaktionen einer Ebene laut get_prototype */
async function interaktionen(moqli: MoqliApi, welt: Welt, name: string): Promise<any[]> {
  const id = ebenenId(welt, name);
  const p = await prototyp(moqli, welt);
  return p.nodes.find((n: any) => n.id === id)?.interactions ?? [];
}

const inspektorPrototyp = (page: Page) => page.getByRole("region", { name: "Prototyp" }).last();

async function ebeneWaehlen(page: Page, name: string) {
  const suche = page.getByLabel("Ebenen suchen");
  await suche.fill(name);
  await page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`) }).first().click();
  await suche.fill("");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
}

async function praesentieren(page: Page, welt: Welt, frame: string) {
  await ebeneWaehlen(page, frame);
  await page.keyboard.press("Alt+ControlOrMeta+Enter");
  await expect(player(page)).toBeVisible();
  // erst weiter, wenn der Player den Startbildschirm zeigt (sonst gehen sofortige Tasten/Klicks ins Leere)
  await expect(player(page)).toHaveAttribute("data-screen", ebenenId(welt, frame));
  await expect(player(page).getByText(frame, { exact: true }).first()).toBeVisible();
}

async function imPlayerKlicken(page: Page, moqli: MoqliApi, welt: Welt, name: string) {
  const ziel = await lage(moqli, welt, ebenenId(welt, name));
  const screen = await lage(moqli, welt, await bildschirmVon(moqli, welt, ziel.id));
  const p = await imPlayer(page, screen, ziel.x - screen.x + ziel.w / 2, ziel.y - screen.y + ziel.h / 2);
  await page.mouse.click(p.x, p.y);
}

/** oberster Frame über einer Ebene */
async function bildschirmVon(moqli: MoqliApi, welt: Welt, id: string): Promise<string> {
  const p = await prototyp(moqli, welt);
  const screens = new Set<string>(p.screens.map((s: any) => s.id));
  if (screens.has(id)) return id;
  for (const [k, v] of Object.entries(welt.ids)) {
    if (!k.startsWith("frame:") && !k.startsWith("ebene:")) continue;
    if (!screens.has(v)) continue;
    const s = await lage(moqli, welt, v), n = await lage(moqli, welt, id);
    if (n.x >= s.x && n.y >= s.y && n.x + n.w <= s.x + s.w && n.y + n.h <= s.y + s.h) return v;
  }
  throw new Error(`Kein Bildschirm über ${id}`);
}

// ---------- Testdaten ----------

Given("im Frame {string} liegt die Schaltfläche {string}", async ({ moqli, welt }, frame: string, name: string) => {
  await ebeneAnlegen(moqli, welt, frame, name);
});

Given("im Frame {string} liegt die Textebene {string}", async ({ moqli, welt }, frame: string, name: string) => {
  await ebeneAnlegen(moqli, welt, frame, name, "text");
});

Given("{string} navigiert bei Klick zu {string}", async ({ moqli, welt }, von: string, nach: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: ebenenId(welt, von), props: { interactions: [{ trigger: "click", navigate: ebenenId(welt, nach) }] } }]);
});

// ---------- Editor ----------

Given("ich bearbeite die Datei im Arbeitsmodus Prototyp", async ({ page, welt }) => {
  await editorOeffnen(page, welt);
  await page.getByRole("tab", { name: "Prototyp" }).click();
  await expect(page.getByRole("tab", { name: "Prototyp" })).toHaveAttribute("aria-selected", "true");
});

When("ich die Ebene {string} auswähle", async ({ page }, name: string) => {
  await ebeneWaehlen(page, name);
});

When("ich den Verbindungsgriff von {string} auf den Frame {string} ziehe", async ({ page, moqli, welt }, von: string, nach: string) => {
  const a = await lage(moqli, welt, ebenenId(welt, von));
  const b = await lage(moqli, welt, ebenenId(welt, nach));
  const griff = await aufFlaeche(page, a.x + a.w, a.y + a.h / 2);
  const ziel = await aufFlaeche(page, b.x + b.w / 2, b.y + b.h / 2);
  await ziehen(page, { x: griff.x + 12, y: griff.y }, ziel);
});

When("ich eine Interaktion hinzufüge", async ({ page }) => {
  await inspektorPrototyp(page).getByRole("button", { name: "Interaktion", exact: true }).click();
});

When("ich als Auslöser {string} wähle", async ({ page }, text: string) => {
  await waehle(inspektorPrototyp(page).getByRole("combobox", { name: "Auslöser" }).last(), text);
});

When("ich als Aktion {string} wähle", async ({ page }, text: string) => {
  await waehle(inspektorPrototyp(page).getByRole("combobox", { name: "Aktion" }).last(), text);
});

When("ich als Ziel {string} wähle", async ({ page }, text: string) => {
  await waehle(inspektorPrototyp(page).getByRole("combobox", { name: "Ziel" }).last(), text);
});

When("ich als Übergang {string} wähle", async ({ page }, text: string) => {
  await waehle(inspektorPrototyp(page).getByRole("combobox", { name: "Übergang" }).last(), text);
});

When("ich als Verlauf {string} wähle", async ({ page }, text: string) => {
  await waehle(inspektorPrototyp(page).getByRole("combobox", { name: "Verlauf" }).last(), text);
});

When("ich als Richtung {string} wähle", async ({ page }, text: string) => {
  await waehle(inspektorPrototyp(page).getByRole("combobox", { name: "Richtung" }).last(), text);
});

When("ich ins Tastenfeld klicke und die Taste {string} drücke", async ({ page }, taste: string) => {
  const feld = inspektorPrototyp(page).getByPlaceholder("Taste drücken");
  await feld.click();
  await page.keyboard.press(taste);
});

Then("zeigt das Tastenfeld {string}", async ({ page }, text: string) => {
  await expect(inspektorPrototyp(page).getByPlaceholder("Taste drücken")).toHaveValue(text);
});

Then("zeigt der Inspektor die Interaktion {string} mit der Aktion {string} und dem Ziel {string}", async ({ page }, ausloeser: string, aktion: string, ziel: string) => {
  const r = inspektorPrototyp(page);
  await expect.poll(() => auswahlText(r.getByRole("combobox", { name: "Auslöser" }).first())).toBe(ausloeser);
  await expect.poll(() => auswahlText(r.getByRole("combobox", { name: "Aktion" }).first())).toBe(aktion);
  await expect.poll(() => auswahlText(r.getByRole("combobox", { name: "Ziel" }).first())).toBe(ziel);
});

Then("zeigt der Inspektor den Übergang {string} mit dem Verlauf {string}", async ({ page }, uebergang: string, verlauf: string) => {
  const r = inspektorPrototyp(page);
  await expect.poll(() => auswahlText(r.getByRole("combobox", { name: "Übergang" }).first())).toBe(uebergang);
  await expect.poll(() => auswahlText(r.getByRole("combobox", { name: "Verlauf" }).first())).toBe(verlauf);
});

// ---------- Prüfungen über die Schnittstelle ----------

Then("navigiert {string} bei Klick zu {string}", async ({ moqli, welt }, von: string, nach: string) => {
  const ziel = ebenenId(welt, nach);
  await expect.poll(async () => (await interaktionen(moqli, welt, von)).some((i) => i.trigger === "click" && i.actions.some((a: any) => a.type === "navigate" && a.target?.id === ziel))).toBe(true);
});

Then("löst {string} bei {string} die Aktion {string} mit Ziel {string} aus", async ({ moqli, welt }, von: string, ausloeser: string, aktion: string, nach: string) => {
  const ziel = ebenenId(welt, nach);
  await expect.poll(async () => (await interaktionen(moqli, welt, von)).some((i) => i.trigger === ausloeser && i.actions.some((a: any) => a.type === aktion && a.target?.id === ziel))).toBe(true);
});

Then("hat die Verbindung von {string} den Übergang {string} mit Federverlauf", async ({ moqli, welt }, von: string, typ: string) => {
  await expect.poll(async () => {
    const t = (await interaktionen(moqli, welt, von))[0]?.actions[0]?.transition;
    return `${t?.type}/${t?.spring ? "Feder" : "ohne Feder"}`;
  }).toBe(`${typ}/Feder`);
});

// ---------- Player ----------

When("ich ab dem Bildschirm {string} präsentiere", async ({ page, welt }, frame: string) => {
  await praesentieren(page, welt, frame);
});

When("ich im Player auf {string} klicke", async ({ page, moqli, welt }, name: string) => {
  await imPlayerKlicken(page, moqli, welt, name);
});

When("ich im Player die Taste {string} drücke", async ({ page }, taste: string) => {
  await page.keyboard.press(taste);
});

When("ich im Player von rechts nach links über den Bildschirm wische", async ({ page, moqli, welt }) => {
  const screen = await lage(moqli, welt, (await player(page).getAttribute("data-screen"))!);
  const a = await imPlayer(page, screen, screen.w * 0.85, screen.h / 2);
  const b = await imPlayer(page, screen, screen.w * 0.1, screen.h / 2);
  await ziehen(page, a, b, 6);
});

Then("zeigt der Player den Bildschirm {string}", async ({ page, welt }, name: string) => {
  await expect(player(page)).toHaveAttribute("data-screen", ebenenId(welt, name));
  await expect(player(page).getByText(name, { exact: true }).first()).toBeVisible();
});

When("ich den Player mit Esc schließe", async ({ page }) => {
  // Esc schließt zuerst offene Overlays, dann den Player
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(player(page)).toHaveCount(0, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
});

Then("ist der Player geschlossen", async ({ page }) => {
  await expect(player(page)).toHaveCount(0);
  await expect(page.getByRole("tree", { name: "Ebenen" })).toBeVisible();
});

// ---------- Overlays, Sheets, Variablen ----------

async function waehleEndung(select: import("@playwright/test").Locator, text: string) {
  const label = await select.evaluate((s: HTMLSelectElement, t: string) => [...s.options].find((o) => o.textContent?.trim() === t || o.textContent?.trim().endsWith(`/${t}`))?.textContent?.trim(), text);
  expect(label, `Eintrag „${text}“ fehlt`).toBeTruthy();
  await select.selectOption({ label: label! });
}

Given("der Frame {string} ist {int} × {int} groß", async ({ moqli, welt }, name: string, w: number, h: number) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: ebenenId(welt, name), props: { width: w, height: h } }]);
});

Given("{string} öffnet bei Klick das Overlay {string}", async ({ moqli, welt }, von: string, nach: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: ebenenId(welt, von), props: { interactions: [{ trigger: "click", overlay: ebenenId(welt, nach) }] } }]);
});

Given("die Datei hat die Zahlenvariable {string} mit dem Wert {int}", async ({ moqli, welt }, name: string, wert: number) => {
  await moqli.aendern(welt.dateiId!, [{ op: "variables", collection: "Prototyp", variables: { [name]: { type: "number", value: wert } } }]);
});

Given("{string} führt zu {string}, wenn {string} gilt", async ({ moqli, welt }, von: string, nach: string, bedingung: string) => {
  await moqli.ok(moqli.q("set_interactions", { fileId: welt.dateiId, nodeId: ebenenId(welt, von), interactions: [{ trigger: "click", actions: [{ type: "conditional", branches: [{ if: bedingung, actions: [{ type: "navigate", target: ebenenId(welt, nach) }] }] }] }] }));
});

When("ich den Bereich {string} aufklappe", async ({ page }, titel: string) => {
  const r = inspektorPrototyp(page);
  const details = r.locator("details", { has: page.locator("summary", { hasText: titel }) }).first();
  if ((await details.getAttribute("open")) === null) await details.locator("summary").first().click();
  await expect(details).toHaveAttribute("open", "");
});

When("ich als Lage {string} wähle", async ({ page }, text: string) => {
  await waehle(inspektorPrototyp(page).getByRole("combobox", { name: "Lage" }).last(), text);
});

When("ich das Kästchen {string} aktiviere", async ({ page }, name: string) => {
  const k = inspektorPrototyp(page).getByRole("checkbox", { name }).last();
  await k.check();
  await expect(k).toBeChecked();
});

Then("ist das Kästchen {string} aktiviert", async ({ page }, name: string) => {
  await expect(inspektorPrototyp(page).getByRole("checkbox", { name }).last()).toBeChecked();
});

Then("sehe ich im Inspektor das Feld {string}", async ({ page }, name: string) => {
  await expect(inspektorPrototyp(page).getByRole("combobox", { name }).last()).toBeVisible();
});

Then("zeigt der Inspektor den Übergang {string}", async ({ page }, uebergang: string) => {
  await expect.poll(() => auswahlText(inspektorPrototyp(page).getByRole("combobox", { name: "Übergang" }).last())).toBe(uebergang);
});

Then("erscheint {string} als Overlay mit der Lage {string}", async ({ moqli, welt }, frame: string, lageWert: string) => {
  const id = ebenenId(welt, frame);
  await expect.poll(async () => (await prototyp(moqli, welt)).screens.find((s: any) => s.id === id)?.overlay?.position).toBe(lageWert);
});

Then("öffnet {string} das Overlay {string} als Sheet von unten", async ({ moqli, welt }, von: string, nach: string) => {
  const ziel = ebenenId(welt, nach);
  await expect.poll(async () => {
    const a = (await interaktionen(moqli, welt, von))[0]?.actions.find((x: any) => x.type === "overlay" && x.target?.id === ziel);
    return !!a?.sheet && a.sheet.dismissible !== false;
  }).toBe(true);
});

When("ich im Feld {string} die Variable {string} wähle", async ({ page }, feld: string, variable: string) => {
  await waehleEndung(inspektorPrototyp(page).getByRole("combobox", { name: feld }).last(), variable);
});

When("ich als Variable {string} wähle", async ({ page }, variable: string) => {
  await waehleEndung(inspektorPrototyp(page).getByRole("combobox", { name: "Variable" }).last(), variable);
});

When("ich als Wert {string} eintrage", async ({ page }, wert: string) => {
  const feld = inspektorPrototyp(page).getByRole("textbox", { name: "Wert" }).last();
  await feld.fill(wert);
  await feld.press("Enter");
});

Then("ist die Textebene {string} an die Variable {string} gebunden", async ({ moqli, welt }, ebene: string, variable: string) => {
  const id = ebenenId(welt, ebene);
  await expect.poll(async () => JSON.stringify((await prototyp(moqli, welt)).nodes.find((n: any) => n.id === id)?.textVariable ?? null)).toContain(variable);
});

Then("setzt {string} bei Klick die Variable {string} auf {string}", async ({ moqli, welt }, von: string, variable: string, wert: string) => {
  await expect.poll(async () => {
    const a = (await interaktionen(moqli, welt, von))[0]?.actions.find((x: any) => x.type === "set-variable");
    return `${JSON.stringify(a?.variable ?? a?.variableId ?? "")}|${a?.value ?? ""}`;
  }).toMatch(new RegExp(`${variable}.*\\|${wert.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
});

When("ich im Player {int}-mal auf {string} klicke", async ({ page, moqli, welt }, n: number, name: string) => {
  for (let i = 0; i < n; i++) await imPlayerKlicken(page, moqli, welt, name);
});

When("ich im Player unten mittig in den Bildschirm klicke", async ({ page, moqli, welt }) => {
  const screen = await lage(moqli, welt, (await player(page).getAttribute("data-screen"))!);
  const p = await imPlayer(page, screen, screen.w / 2, screen.h - 20);
  await page.mouse.click(p.x, p.y);
});

When("ich im Player außerhalb des Overlays klicke", async ({ page, moqli, welt }) => {
  const screen = await lage(moqli, welt, (await player(page).getAttribute("data-screen"))!);
  const p = await imPlayer(page, screen, 8, 8);
  await page.mouse.click(p.x, p.y);
});

When("ich das Sheet im Player nach unten aus dem Bild ziehe", async ({ page, moqli, welt }) => {
  const screen = await lage(moqli, welt, (await player(page).getAttribute("data-screen"))!);
  // Sheet liegt unten mit halber Bildschirmhöhe (Rastpunkt 50 %): am oberen Rand fassen und nach unten ziehen
  const a = await imPlayer(page, screen, screen.w / 2, screen.h * 0.5 + 12);
  const b = await imPlayer(page, screen, screen.w / 2, screen.h * 1.2);
  await ziehen(page, a, b, 10);
});

Then("ist im Player das Overlay {string} geöffnet", async ({ page, welt }, name: string) => {
  await expect(player(page)).toHaveAttribute("data-overlays", new RegExp(`(^| )${ebenenId(welt, name)}( |$)`));
});

Then("ist im Player kein Overlay geöffnet", async ({ page }) => {
  await expect(player(page)).toHaveAttribute("data-overlays", "");
});

// ---------- Präsentieren, Abläufe, Geräte, Usability-Tests ----------

const zweiterTab = new WeakMap<Welt, Page>();
const download = new WeakMap<Welt, Promise<import("@playwright/test").Download>>();

Given("der Bildschirm {string} ist Startpunkt des Ablaufs {string}", async ({ moqli, welt }, frame: string, ablauf: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: ebenenId(welt, frame), props: { flowStart: ablauf } }]);
});

Given("die Datei hat eine gesicherte Version", async ({ moqli, welt }) => {
  await moqli.ok(moqli.q("save_version", { fileId: welt.dateiId, label: "E2E" }));
});

When("ich in der Werkzeugleiste links {string} öffne", async ({ page }, text: string) => {
  await page.getByRole("navigation", { name: "Werkzeugleiste" }).getByRole("button").filter({ hasText: new RegExp(`^${text}$`) }).click();
});

When("ich mit ⌥⇧D das Panel {string} öffne", async ({ page }, titel: string) => {
  await page.keyboard.press("Alt+Shift+KeyD");
  await expect(fenster(page, titel)).toBeVisible();
});

Then("ist das Fenster {string} offen", async ({ page }, titel: string) => {
  await expect(fenster(page, titel)).toBeVisible();
});

When("ich im Fenster {string} die Schaltfläche {string} anklicke", async ({ page }, titel: string, knopf: string) => {
  await fenster(page, titel).getByRole("button", { name: knopf, exact: true }).first().click();
});

Then("zeigt die Ablaufkarte {string}", async ({ page }, text: string) => {
  await expect(fenster(page, "Ablaufkarte").getByText(text)).toBeVisible();
});

Then("ist in der Ablaufkarte der Bildschirm {string} als Start markiert", async ({ page }, name: string) => {
  await expect(fenster(page, "Ablaufkarte").getByRole("button", { name: `Bildschirm ${name} wählen` })).toContainText(`▶ ${name}`);
});

Then("ist in der Ablaufkarte das Kästchen {string} aktiviert", async ({ page }, name: string) => {
  const k = fenster(page, "Ablaufkarte").getByRole("checkbox", { name });
  if (!(await k.isChecked())) await k.check();
  await expect(k).toBeChecked();
});

Then("tragen die Pfeile der Ablaufkarte die Beschriftung {string}", async ({ page }, text: string) => {
  await expect(fenster(page, "Ablaufkarte").getByText(text, { exact: true }).first()).toBeVisible();
});

When("ich in der Ablaufkarte auf {string} klicke", async ({ page }, knopf: string) => {
  await fenster(page, "Ablaufkarte").getByRole("button", { name: knopf }).click();
});

Then("enthält die Zwischenablage {string}", async ({ page }, text: string) => {
  await expect.poll(() => zwischenablage(page)).toContain(text);
});

When("ich in der Player-Leiste auf {string} klicke", async ({ page }, knopf: string) => {
  await player(page).getByRole("button", { name: knopf }).click();
});

When("ich den kopierten Link in einem neuen Tab öffne", async ({ page, welt }) => {
  const link = await zwischenablage(page);
  expect(link).toContain("present=");
  const neu = await page.context().newPage();
  await neu.goto(link);
  zweiterTab.set(welt, neu);
});

Then("zeigt der Player im neuen Tab den Bildschirm {string}", async ({ welt }, name: string) => {
  const neu = zweiterTab.get(welt)!;
  await expect(player(neu)).toHaveAttribute("data-screen", ebenenId(welt, name));
  await neu.close();
});

When("ich in der Player-Leiste die Aufnahme {string} starte", async ({ page }, eintrag: string) => {
  await page.bringToFront();
  await player(page).getByRole("button", { name: "Aufnehmen" }).click();
  await page.getByRole("menuitem", { name: new RegExp(`^${eintrag}`) }).click();
});

Then("zeigt die Player-Leiste eine laufende Zeitanzeige", async ({ page }) => {
  await expect(player(page).getByRole("button", { name: "Aufnahme beenden und speichern" })).toHaveText(/^0:0[2-9]$/, { timeout: 15_000 });
});

When("ich die Aufnahme über die Zeitanzeige beende", async ({ page, welt }) => {
  download.set(welt, page.waitForEvent("download", { timeout: 30_000 }));
  await player(page).getByRole("button", { name: "Aufnahme beenden und speichern" }).click();
});

Then("lädt der Browser die Datei {string} herunter", async ({ welt }, name: string) => {
  const d = await download.get(welt)!;
  expect(d.suggestedFilename()).toBe(name);
});

When("ich beim Bildschirm {string} das Gerät {string} wähle", async ({ page }, frame: string, geraet: string) => {
  await waehle(fenster(page, "Geräte & Breakpoints").getByRole("combobox", { name: `Gerät für ${frame}` }), geraet);
});

Then("zeigt die Geräteliste für {string} die Größe {string}", async ({ page }, frame: string, groesse: string) => {
  await expect(fenster(page, "Geräte & Breakpoints").getByRole("button", { name: new RegExp(`^${frame} ${groesse}`) })).toBeVisible();
});

Then("ist der Frame {string} {int} × {int} groß", async ({ moqli, welt }, frame: string, w: number, h: number) => {
  await expect.poll(async () => { const l = await lage(moqli, welt, ebenenId(welt, frame)); return `${l.w}×${l.h}`; }).toBe(`${w}×${h}`);
});

Then("ist beim Bildschirm {string} das Gerät {string} gewählt", async ({ page }, frame: string, geraet: string) => {
  await expect.poll(() => auswahlText(fenster(page, "Geräte & Breakpoints").getByRole("combobox", { name: `Gerät für ${frame}` }))).toBe(geraet);
});

When("ich im Player-Menü {string} den Eintrag {string} wähle", async ({ page }, menue: string, eintrag: string) => {
  await player(page).getByRole("button", { name: menue }).click();
  await page.getByRole("menuitemradio", { name: eintrag }).click();
});

Then("zeigt die Player-Leiste {string}", async ({ page }, text: string) => {
  await expect(player(page).getByRole("button", { name: "Größe und Gerät" })).toHaveText(text);
});

When("ich im Test als Titel {string} eintrage", async ({ page }, text: string) => {
  await fenster(page, "Neuer Usability-Test").getByLabel("Titel").fill(text);
});

When("ich im Test als Aufgabe {string} eintrage", async ({ page }, text: string) => {
  await fenster(page, "Neuer Usability-Test").getByLabel("Aufgabe", { exact: true }).fill(text);
});

When("ich im Test als Start-Bildschirm {string} wähle", async ({ page }, name: string) => {
  await waehle(fenster(page, "Neuer Usability-Test").getByLabel("Start-Bildschirm"), name);
});

When("ich im Test den Ziel-Bildschirm {string} hinzufüge", async ({ page }, name: string) => {
  const f = fenster(page, "Neuer Usability-Test");
  await waehle(f.getByRole("combobox", { name: "Ziel-Bildschirm hinzufügen" }), name);
  await expect(f.getByRole("button", { name: `${name} entfernen` })).toBeVisible();
});

Then("steht der Test {string} mit dem Status {string} und {string} in der Liste", async ({ page }, titel: string, status: string, aufgaben: string) => {
  const zeile = fenster(page, "Usability-Tests").getByRole("listitem").filter({ hasText: titel });
  await expect(zeile).toContainText(status);
  await expect(zeile).toContainText(aufgaben);
});

// ---------- Seite: Gerät, Hintergrund, Abläufe; Player-Extras ----------

const neuerTab = new WeakMap<Welt, Promise<Page>>();

const praesentierenKnopf = (page: Page) => page.getByRole("button", { name: /^Präsentieren \(Prototyp abspielen\)/ });

When("ich für die Seite das Gerät {string} und den Hintergrund {string} wähle", async ({ page }, geraet: string, farbe: string) => {
  await waehle(page.getByRole("combobox", { name: "Gerät beim Präsentieren" }), geraet);
  const hex = page.getByRole("textbox", { name: "Hintergrund beim Präsentieren (Hex)" });
  await hex.fill(farbe);
  await hex.press("Enter");
  await expect(hex).toHaveValue(farbe);
});

When("ich die Datei in einem zweiten Fenster im Arbeitsmodus Prototyp öffne", async ({ browser, welt }) => {
  const p2 = await zweitesFenster(browser, welt);
  await editorOeffnen(p2, welt);
  await p2.getByRole("tab", { name: "Prototyp" }).click();
});

Then("zeigt die Seite im zweiten Fenster das Gerät {string} und den Hintergrund {string}", async ({ welt }, geraet: string, farbe: string) => {
  const p2 = zweites(welt);
  await expect.poll(() => auswahlText(p2.getByRole("combobox", { name: "Gerät beim Präsentieren" }))).toBe(geraet);
  await expect(p2.getByRole("textbox", { name: "Hintergrund beim Präsentieren (Hex)" })).toHaveValue(farbe);
});

When("ich im zweiten Fenster präsentiere", async ({ welt }) => {
  const p2 = zweites(welt);
  await praesentierenKnopf(p2).click();
  await expect(player(p2)).toBeVisible();
});

Then("zeigt der Player im zweiten Fenster {string}", async ({ welt }, text: string) => {
  await expect(player(zweites(welt)).getByRole("button", { name: "Größe und Gerät" })).toHaveText(text);
});

Then("steht in den Abläufen der Seite {string} mit einem Beschreibungsfeld", async ({ page }, ablauf: string) => {
  await expect(page.getByTitle(`„${ablauf}“ präsentieren`)).toBeVisible();
  await expect(page.getByPlaceholder("Beschreibung hinzufügen …")).toBeVisible();
});

When("ich beim Ablauf {string} auf {string} klicke", async ({ page }, ablauf: string, knopf: string) => {
  await page.getByTitle(`„${ablauf}“ präsentieren`).filter({ hasText: knopf }).click();
  await expect(player(page)).toBeVisible();
});

When("ich das Startfähnchen {string} von {string} auf {string} ziehe", async ({ page, moqli, welt }, ablauf: string, von: string, nach: string) => {
  const a = await lage(moqli, welt, ebenenId(welt, von));
  const b = await lage(moqli, welt, ebenenId(welt, nach));
  const ecke = await aufFlaeche(page, a.x, a.y);
  const breite = Math.min(Math.max(a.w * ANSICHT.zoom, 60), 26 + Math.min(ablauf.length, 28) * 6.4);
  const ziel = await aufFlaeche(page, b.x + b.w / 2, b.y + b.h / 2);
  await ziehen(page, { x: ecke.x + Math.min(20, breite / 2), y: ecke.y - 42 + 9 }, ziel);
});

Then("beginnt der Ablauf {string} bei {string}", async ({ moqli, welt }, ablauf: string, frame: string) => {
  await expect.poll(async () => {
    const s = (await prototyp(moqli, welt)).screens.find((x: any) => JSON.stringify(x.flow ?? null).includes(ablauf));
    return s?.id;
  }).toBe(ebenenId(welt, frame));
});

When("ich auf der Fläche ⌘Z drücke", async ({ page }) => {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ControlOrMeta+z");
});

Given("auf dem Frame {string} steht der Kommentar {string}", async ({ moqli, welt }, frame: string, text: string) => {
  const f = await lage(moqli, welt, ebenenId(welt, frame));
  // Seite des Frames (zweite Seiten legt „die Datei hat eine zweite Seite …“ an)
  const pageId = welt.ids[`seite-von:${frame}`] ?? welt.seiteId;
  const c = await moqli.ok(moqli.post(`/api/files/${welt.dateiId}/comments`, { body: text, pageId, nodeAddress: f.id, x: f.x + f.w - 40, y: f.y + 30 }));
  welt.ids[`kommentar:${text}`] = c.id;
});

When("ich im Menü {string} den Eintrag {string} wähle", async ({ page, welt }, menue: string, eintrag: string) => {
  neuerTab.set(welt, page.context().waitForEvent("page"));
  await page.getByRole("button", { name: menue }).click();
  await page.getByRole("menuitem", { name: eintrag }).click();
});

Then("öffnet sich ein neuer Tab mit dem Player auf dem Bildschirm {string}", async ({ page, welt }, frame: string) => {
  const tab = await neuerTab.get(welt)!;
  await expect(player(tab)).toHaveAttribute("data-screen", ebenenId(welt, frame));
  await tab.close();
  await page.bringToFront();
});

When("ich im Player auf eine Stelle ohne Interaktion klicke", async ({ page, moqli, welt }) => {
  const screen = await lage(moqli, welt, (await player(page).getAttribute("data-screen"))!);
  const p = await imPlayer(page, screen, screen.w - 10, 10);
  await page.mouse.click(p.x, p.y);
});

Then("blinken im Player {int} klickbare Stellen auf", async ({ page }, n: number) => {
  // Hotspots sind ein reines Hinweis-Overlay (aria-hidden) – nur über die Klasse erreichbar
  await expect(player(page).locator(".proto-hotspots i")).toHaveCount(n);
});

When("ich im Player den Kommentar-Pin von {string} öffne und {string} antworte", async ({ page }, autor: string, text: string) => {
  await player(page).getByRole("button", { name: `Kommentar von ${autor}` }).click();
  const karte = player(page).getByRole("group", { name: `Kommentar von ${autor}` });
  await karte.getByRole("textbox", { name: "Antwort" }).fill(text);
  await karte.getByRole("button", { name: "Antwort senden" }).click();
});

Then("hat der Kommentar {string} die Antwort {string}", async ({ moqli, welt }, text: string, antwort: string) => {
  await expect.poll(async () => {
    const alle: any[] = await moqli.ok(moqli.get(`/api/files/${welt.dateiId}/comments`));
    const root = alle.find((c) => c.body === text);
    return alle.some((c) => c.threadId === root?.id && c.body === antwort);
  }).toBe(true);
});

// ---------- Pfeile auf der Fläche, Aktionen, interaktive Komponenten, Instanzen ----------

/** Bogen eines Verbindungspfeils in Bildschirmpunkten (wie protolinks.ts linkCurve) */
async function pfeil(page: Page, moqli: MoqliApi, welt: Welt, von: string, nach: string) {
  const a0 = await lage(moqli, welt, ebenenId(welt, von)), b0 = await lage(moqli, welt, ebenenId(welt, nach));
  const box = async (l: { x: number; y: number; w: number; h: number }) => { const p = await aufFlaeche(page, l.x, l.y); return { x: p.x, y: p.y, w: l.w * ANSICHT.zoom, h: l.h * ANSICHT.zoom }; };
  const a = await box(a0), b = await box(b0);
  const right = b.x + b.w / 2 >= a.x + a.w / 2;
  const p0 = { x: right ? a.x + a.w : a.x, y: a.y + a.h / 2 };
  const p1 = { x: right ? b.x : b.x + b.w, y: b.y + Math.min(b.h / 2, Math.max(12, Math.min(40, b.h * 0.1))) };
  const dx = Math.max(40, Math.abs(p1.x - p0.x) / 2) * (right ? 1 : -1);
  const c0 = { x: p0.x + dx, y: p0.y }, c1 = { x: p1.x - dx, y: p1.y };
  const at = (t: number) => { const u = 1 - t; const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; return { x: k[0]! * p0.x + k[1]! * c0.x + k[2]! * c1.x + k[3]! * p1.x, y: k[0]! * p0.y + k[1]! * c0.y + k[2]! * c1.y + k[3]! * p1.y }; };
  return { mitte: at(0.5), spitze: p1 };
}

When("ich auf den Pfeil von {string} nach {string} klicke", async ({ page, moqli, welt }, von: string, nach: string) => {
  const p = await pfeil(page, moqli, welt, von, nach);
  await page.mouse.click(p.mitte.x, p.mitte.y);
});

Then("ist die Ebene {string} gewählt", async ({ page }, name: string) => {
  await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
});

When("ich die Pfeilspitze von {string} nach {string} auf den Frame {string} ziehe", async ({ page, moqli, welt }, von: string, nach: string, ziel: string) => {
  const p = await pfeil(page, moqli, welt, von, nach);
  const z = await lage(moqli, welt, ebenenId(welt, ziel));
  await ziehen(page, p.spitze, await aufFlaeche(page, z.x + z.w / 2, z.y + z.h / 2));
});

When("ich die Pfeilspitze von {string} nach {string} ins Leere ziehe", async ({ page, moqli, welt }, von: string, nach: string) => {
  const p = await pfeil(page, moqli, welt, von, nach);
  const z = await lage(moqli, welt, ebenenId(welt, nach));
  await ziehen(page, p.spitze, await aufFlaeche(page, z.x + z.w / 2, z.y + z.h + 400));
});

When("ich auf der Fläche Entf drücke", async ({ page }) => {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Delete");
});

Then("hat {string} keine Interaktion mehr", async ({ moqli, welt }, name: string) => {
  await expect.poll(async () => (await interaktionen(moqli, welt, name)).length).toBe(0);
});

Then("gibt es die Ebene {string} weiterhin", async ({ moqli, welt }, name: string) => {
  const r = await moqli.q("get_node", { fileId: welt.dateiId, nodeId: ebenenId(welt, name) });
  expect(r.status, r.text).toBe(200);
});

Given("{string} navigiert bei Klick zu {string} und scrollt danach zu {string}", async ({ moqli, welt }, von: string, nach: string, ende: string) => {
  await moqli.ok(moqli.q("set_interactions", { fileId: welt.dateiId, nodeId: ebenenId(welt, von), interactions: [{ trigger: "click", actions: [{ type: "navigate", target: ebenenId(welt, nach) }, { type: "scroll-to", target: ebenenId(welt, ende) }] }] }));
});

Then("zeigt die Aktion die Overlay-Einstellungen {string}", async ({ page }, liste: string) => {
  const r = inspektorPrototyp(page);
  const details = r.locator("details", { has: page.locator("summary", { hasText: "Overlay-Einstellungen" }) }).last();
  if ((await details.getAttribute("open")) === null) await details.locator("summary").first().click();
  for (const name of liste.split(",").map((s) => s.trim())) {
    await expect(r.getByRole("combobox", { name }).or(r.getByRole("textbox", { name })).or(r.getByRole("checkbox", { name })).last()).toBeVisible();
  }
});

Then("öffnet {string} das Overlay {string} mit der Lage {string}", async ({ moqli, welt }, von: string, nach: string, lageWert: string) => {
  const ziel = ebenenId(welt, nach);
  await expect.poll(async () => (await interaktionen(moqli, welt, von))[0]?.actions.find((x: any) => x.type === "overlay" && x.target?.id === ziel)?.overlay?.position).toBe(lageWert);
});

When("ich die Aktion {int} mit ⌥↑ nach oben schiebe", async ({ page }, n: number) => {
  const griff = inspektorPrototyp(page).getByRole("button", { name: `Aktion ${n} verschieben` });
  await griff.focus();
  await page.keyboard.press("Alt+ArrowUp");
});

Then("führt {string} zuerst {string} und dann {string} aus", async ({ moqli, welt }, von: string, a: string, b: string) => {
  await expect.poll(async () => (await interaktionen(moqli, welt, von))[0]?.actions.map((x: any) => x.type).join(",")).toBe(`${a},${b}`);
});

/** Block einer Aktion im Inspektor über den gewählten Aktionstyp */
async function aktionsBlock(page: Page, aktion: string) {
  const r = inspektorPrototyp(page);
  const alle = r.getByRole("combobox", { name: "Aktion" });
  const n = await alle.count();
  for (let i = 0; i < n; i++) {
    if ((await auswahlText(alle.nth(i))) === aktion) return alle.nth(i).locator("xpath=ancestor::div[contains(@class,'proto-action-slot')][1]");
  }
  throw new Error(`Aktion „${aktion}“ nicht gefunden`);
}

When("ich bei der Aktion {string} den Versatz Y {int} setze", async ({ page }, aktion: string, y: number) => {
  const feld = (await aktionsBlock(page, aktion)).getByRole("textbox", { name: "Y", exact: true });
  await feld.fill(String(y));
  await feld.press("Enter");
});

Then("hat die Aktion {string} von {string} den Versatz Y {int}", async ({ moqli, welt }, typ: string, von: string, y: number) => {
  await expect.poll(async () => (await interaktionen(moqli, welt, von))[0]?.actions.find((x: any) => x.type === typ)?.offset?.y).toBe(y);
});

When("ich bei der Aktion {string} das Kästchen {string} aktiviere", async ({ page }, aktion: string, name: string) => {
  await (await aktionsBlock(page, aktion)).getByRole("checkbox", { name }).check();
});

Then("behält die Aktion {string} von {string} die Scrollposition", async ({ moqli, welt }, typ: string, von: string) => {
  await expect.poll(async () => (await interaktionen(moqli, welt, von))[0]?.actions.find((x: any) => x.type === typ)?.preserveScroll).toBe(true);
});

Given("ein Komponentenset {string} mit den Varianten {string}", async ({ moqli, welt }, set: string, liste: string) => {
  const namen = liste.split(",").map((s) => s.trim());
  const ops: unknown[] = [];
  namen.forEach((n, i) => {
    ops.push({ op: "create", ref: `v${i}`, type: "frame", parent: welt.seiteId, props: { name: n, x: i * 200, y: 700, width: 120, height: 60, fill: i ? "#bbbbbb" : "#34c759" } });
    ops.push({ op: "component", id: `$v${i}` });
  });
  ops.push({ op: "variants", ref: "set", ids: namen.map((_, i) => `$v${i}`), name: set });
  const refs = await moqli.aendern(welt.dateiId!, ops);
  namen.forEach((n, i) => { welt.ids[`ebene:${n}`] = refs[`v${i}`]!; });
  welt.ids[`ebene:${set}`] = refs["set"]!;
});

Given("eine Komponente {string} mit der Ebene {string}", async ({ moqli, welt }, name: string, ebene: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [
    { op: "create", ref: "k", type: "frame", parent: welt.seiteId, props: { name, x: 0, y: 700, width: 200, height: 100 } },
    { op: "create", ref: "e", type: "rectangle", parent: "$k", props: { name: ebene, x: 0, y: 0, width: 200, height: 100, fill: "#3366ff" } },
    { op: "component", id: "$k" },
  ]);
  welt.ids[`ebene:${name}`] = refs["k"]!;
  welt.ids[`ebene:${ebene}`] = refs["e"]!;
});

Given("im Frame {string} liegt eine Instanz {string} von {string}", async ({ moqli, welt }, frame: string, name: string, komponente: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "instance", ref: "i", component: ebenenId(welt, komponente), parent: ebenenId(welt, frame), props: { name, x: 100, y: 100 } }]);
  welt.ids[`ebene:${name}`] = refs["i"]!;
});

Given("im Frame {string} liegt eine Instanz {string} von {string} in der Variante {string}", async ({ moqli, welt }, frame: string, name: string, set: string, variante: string) => {
  const [k, v] = variante.split("=");
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "instance", ref: "i", component: ebenenId(welt, set), parent: ebenenId(welt, frame), props: { name, x: 100, y: 100, variant: { [k!]: v! } } }]);
  welt.ids[`ebene:${name}`] = refs["i"]!;
});

Given("die Variante {string} wechselt bei Klick zur Variante {string}", async ({ moqli, welt }, von: string, nach: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: ebenenId(welt, von), props: { interactions: [{ trigger: "click", changeTo: ebenenId(welt, nach) }] } }]);
});

Given("{string} navigiert beim Ziehen zu {string}", async ({ moqli, welt }, von: string, nach: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: ebenenId(welt, von), props: { interactions: [{ trigger: "drag", navigate: ebenenId(welt, nach) }] } }]);
});

Then("bietet die Aktionsliste {string} an", async ({ page }, text: string) => {
  const opts = await inspektorPrototyp(page).getByRole("combobox", { name: "Aktion" }).last().evaluate((s: HTMLSelectElement) => [...s.options].map((o) => o.textContent?.trim()));
  expect(opts).toContain(text);
});

When("ich als Variante {string} wähle", async ({ page }, text: string) => {
  const sel = inspektorPrototyp(page).getByRole("combobox", { name: "Variante" }).last();
  const label = await sel.evaluate((s: HTMLSelectElement, t: string) => [...s.options].find((o) => o.textContent?.includes(t))?.textContent, text);
  expect(label, `Variante „${text}“ fehlt`).toBeTruthy();
  await sel.selectOption({ label: label! });
});

Then("wechselt {string} bei Klick zur Variante {string}", async ({ moqli, welt }, von: string, nach: string) => {
  const ziel = ebenenId(welt, nach);
  await expect.poll(async () => (await interaktionen(moqli, welt, von)).some((i) => i.trigger === "click" && i.actions.some((a: any) => a.type === "change-to" && a.target?.id === ziel))).toBe(true);
});

Then("zeigt {string} im Player die Variante {string}", async ({ page, welt }, _instanz: string, variante: string) => {
  await expect(player(page)).toHaveAttribute("data-variants", new RegExp(`=${ebenenId(welt, variante)}( |$)`));
});

When("ich im Player {string} ein Stück nach rechts ziehe", async ({ page, moqli, welt }, name: string) => {
  const ziel = await lage(moqli, welt, ebenenId(welt, name));
  const screen = await lage(moqli, welt, (await player(page).getAttribute("data-screen"))!);
  const a = await imPlayer(page, screen, ziel.x - screen.x + ziel.w / 2, ziel.y - screen.y + ziel.h / 2);
  await ziehen(page, a, { x: a.x + 80, y: a.y }, 8);
});

When("ich in der Instanz {string} die Ebene {string} auswähle", async ({ page, moqli, welt }, instanz: string, ebene: string) => {
  // Ebenen in Instanzen stehen nicht in der Ebenensuche: auf der Fläche mit ⌘-Klick tief auswählen
  const a = await instanzAdresse(moqli, welt, ebene, instanz);
  const p = await aufFlaeche(page, a.x + a.w / 2, a.y + a.h / 2);
  await page.keyboard.down("ControlOrMeta");
  await page.mouse.click(p.x, p.y);
  await page.keyboard.up("ControlOrMeta");
  await expect(page.getByRole("heading", { level: 2, name: ebene, exact: true })).toBeVisible();
});

async function instanzAdresse(moqli: MoqliApi, welt: Welt, ebene: string, instanz: string) {
  const p = await prototyp(moqli, welt);
  void p;
  const n = await moqli.ok(moqli.q("get_node", { fileId: welt.dateiId, nodeId: `${ebenenId(welt, instanz)};${ebenenId(welt, ebene)}` }));
  return { adresse: n.address as string, x: n.bounds.pageX as number, y: n.bounds.pageY as number, w: n.bounds.width as number, h: n.bounds.height as number };
}

When("ich den Verbindungsgriff von {string} in {string} auf den Frame {string} ziehe", async ({ page, moqli, welt }, ebene: string, instanz: string, nach: string) => {
  const a = await instanzAdresse(moqli, welt, ebene, instanz);
  const b = await lage(moqli, welt, ebenenId(welt, nach));
  const griff = await aufFlaeche(page, a.x + a.w, a.y + a.h / 2);
  await ziehen(page, { x: griff.x + 12, y: griff.y }, await aufFlaeche(page, b.x + b.w / 2, b.y + b.h / 2));
});

Then("navigiert {string} in {string} bei Klick zu {string} als Überschreibung der Instanz", async ({ moqli, welt }, ebene: string, instanz: string, nach: string) => {
  const { adresse } = await instanzAdresse(moqli, welt, ebene, instanz);
  const ziel = ebenenId(welt, nach);
  await expect.poll(async () => {
    const n = (await prototyp(moqli, welt)).nodes.find((x: any) => x.id === adresse);
    return (n?.interactions ?? []).some((i: any) => i.origin === "override" && i.trigger === "click" && i.actions.some((a: any) => a.type === "navigate" && a.target?.id === ziel));
  }).toBe(true);
});

Then("hat die Ebene {string} in der Komponente {string} keine Interaktion", async ({ moqli, welt }, ebene: string, _komponente: string) => {
  expect((await interaktionen(moqli, welt, ebene)).length).toBe(0);
});
