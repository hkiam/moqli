/**
 * Schritte für den Editor (Bereich 02: Grundlagen und Navigation) – bewusst allgemein gehalten, damit andere Bereiche
 * sie nutzen können: Testdatei mit Ebenen als Tabelle, Ebenen über die Ebenenliste wählen, Tastenkürzel in
 * Mac-Schreibweise („⇧⌘G“), Zoom, Inspektor-Felder, Zustand über die Schnittstelle prüfen.
 * Gesten auf der Zeichenfläche laufen über berechnete Bildschirmpunkte (support/editor.ts: ansichtAuf).
 */
import type { DataTable } from "playwright-bdd";
import { createBdd } from "playwright-bdd";
import { expect, Given, test, Then, When } from "./fixtures.ts";
import {
  ansichtAuf, Dokument, drueckeKuerzel, ebenenliste, ebenenZeile, esc, farbAbstand, farbeAn, fenster, hexZuRgb, imDokument, inspektor, inspektorFeld,
  linkeLeiste, menuePunkt, meldung, waehleEbenen, zeichenflaeche, ziehe, zoomProzent,
} from "../support/editor.ts";

const TYP: Record<string, string> = { Rechteck: "rectangle", Ellipse: "ellipse", Frame: "frame", Text: "text", Section: "section", Komponente: "component" };
const liste = (s: string) => s.split(/,| und /).map((x) => x.trim().replace(/^„|“$/g, "")).filter(Boolean);
const zahl = (s: string | undefined) => (s === undefined || s === "" ? undefined : Number(s.replace(",", ".")));

// ---------- Tastaturlayout ----------

const { Before } = createBdd(test);
/**
 * Playwright tippt wie auf einer US-Tastatur; der Editor erkennt das Layout sonst am Rechner (z. B. deutsch: „/“ liegt
 * dann auf ⇧7). Szenarien mit Satzzeichen-Kürzeln stellen das Layout deshalb fest auf „US“ (wie im Kürzel-Fenster wählbar).
 */
Before({ tags: "@tastatur-us" }, async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem("moqli.editorPrefs", JSON.stringify({ keyboardLayout: "us" })); } catch { /* ohne Speicher */ } });
});

// ---------- Testdaten ----------

/**
 * Datei mit Ebenen aus einer Tabelle. Spalten: Typ (Rechteck, Ellipse, Frame, Text, Section, Komponente), Name,
 * optional X, Y, B, H, in (Name der Elternebene), Seite (Name; fehlende Seiten werden angelegt), Text, Füllung und Kontur
 * (Hex), Schriftgröße.
 * Reihenfolge der Zeilen = Zeichenreihenfolge (spätere liegen weiter vorn).
 */
Given("eine Datei mit den Ebenen:", async ({ moqli, welt }, tabelle: DataTable) => {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Editor ${welt.lauf}`);
  welt.dateiId = f.id; welt.seiteId = f.seite;
  const zeilen = tabelle.hashes();
  const seiten = new Map<string, string>([["Seite 1", f.seite]]);
  const ops: any[] = [];
  for (const z of zeilen) {
    const s = z["Seite"];
    if (s && !seiten.has(s)) { seiten.set(s, `$s${seiten.size}`); ops.push({ op: "page", ref: `s${seiten.size - 1}`, name: s }); }
  }
  zeilen.forEach((z, i) => {
    const typ = TYP[z["Typ"]!];
    if (!typ) throw new Error(`Unbekannter Typ „${z["Typ"]}“`);
    const parentRow = z["in"] ? zeilen.findIndex((x) => x["Name"] === z["in"]) : -1;
    const parent = parentRow >= 0 ? `$e${parentRow}` : seiten.get(z["Seite"] || "Seite 1")!;
    const props: Record<string, unknown> = { name: z["Name"] };
    const set = (k: string, v: number | undefined) => { if (v !== undefined) props[k] = v; };
    set("x", zahl(z["X"])); set("y", zahl(z["Y"])); set("width", zahl(z["B"])); set("height", zahl(z["H"]));
    if (typ === "text") props["text"] = z["Text"] || z["Name"];
    if (z["Füllung"]) props["fill"] = z["Füllung"];
    if (z["Kontur"]) props["stroke"] = { color: z["Kontur"] };
    set("fontSize", zahl(z["Schriftgröße"]));
    ops.push({ op: "create", ref: `e${i}`, type: typ, parent, props });
  });
  const refs = await moqli.aendern(f.id, ops);
  zeilen.forEach((z, i) => { welt.ids[`ebene:${z["Name"]}`] = refs[`e${i}`]!; });
  for (const [name, ref] of seiten) welt.ids[`seite:${name}`] = ref.startsWith("$") ? refs[ref.slice(1)]! : ref;
});

/** Datei mit mehreren (leeren) Seiten; „Seite 1“ ist immer die erste */
Given("eine Datei mit den Seiten {string}", async ({ moqli, welt }, namen: string) => {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Seiten ${welt.lauf}`);
  welt.dateiId = f.id; welt.seiteId = f.seite;
  const weitere = liste(namen).filter((n) => n !== "Seite 1");
  const refs = await moqli.aendern(f.id, weitere.map((name, i) => ({ op: "page", ref: `s${i}`, name })));
  welt.ids["seite:Seite 1"] = f.seite;
  weitere.forEach((n, i) => { welt.ids[`seite:${n}`] = refs[`s${i}`]!; });
});

/** Neue, leere Dateien öffnen zum Ansehen; Dateien mit Änderungen über die Schnittstelle gleich im Bearbeiten */
Given("der Bearbeitungsmodus ist eingeschaltet", async ({ page }) => {
  const kopf = page.getByRole("toolbar", { name: "Werkzeuge" });
  const beenden = kopf.getByRole("button", { name: "Bearbeiten beenden" });
  const starten = kopf.getByRole("button", { name: "Bearbeiten (gemeinsam, live)" });
  await expect(beenden.or(starten).first()).toBeVisible();
  // Startet das Bearbeiten gerade von selbst (Knopf gesperrt), erst abwarten – sonst träfe der Klick „Bearbeiten beenden“
  await expect(beenden.or(starten).first()).toBeEnabled({ timeout: 30_000 });
  if (await starten.isVisible()) await starten.click();
  await expect(beenden).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("toolbar", { name: "Zeichenwerkzeuge" })).toBeVisible();
});

// ---------- Auswahl ----------

When("ich die Ebene {string} in der Ebenenliste auswähle", async ({ page }, name: string) => {
  await waehleEbenen(page, [name]);
});

Given("die Ebenen {string} sind in der Ebenenliste ausgewählt", async ({ page }, namen: string) => {
  await waehleEbenen(page, liste(namen));
});

When("ich die Ebenen {string} in der Ebenenliste auswähle", async ({ page }, namen: string) => {
  await waehleEbenen(page, liste(namen));
});

When("ich die Auswahl aufhebe", async ({ page }) => {
  await zeichenflaeche(page).hover({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Escape");
});

Then("ist in der Ebenenliste die Ebene {string} ausgewählt", async ({ page }, name: string) => {
  await expect(ebenenZeile(page, name)).toHaveAttribute("aria-selected", "true");
});

Then("sind in der Ebenenliste genau die Ebenen {string} ausgewählt", async ({ page }, namen: string) => {
  const soll = liste(namen);
  for (const n of soll) await expect(ebenenZeile(page, n)).toHaveAttribute("aria-selected", "true");
  await expect(ebenenliste(page).getByRole("treeitem", { selected: true })).toHaveCount(soll.length);
});

Then("ist in der Ebenenliste die Ebene {string} nicht ausgewählt", async ({ page }, name: string) => {
  await expect(ebenenZeile(page, name)).toHaveAttribute("aria-selected", "false");
});

// ---------- Tastatur ----------

When("ich die Tasten {string} drücke", async ({ page }, kuerzel: string) => {
  await drueckeKuerzel(page, kuerzel);
});

When("ich auf der Zeichenfläche die Tasten {string} drücke", async ({ page }, kuerzel: string) => {
  // Fokus aus Eingabefeldern und Listen nehmen, ohne die Auswahl zu ändern
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await drueckeKuerzel(page, kuerzel);
});

Then("ist in der Leiste „Zeichenwerkzeuge“ das Werkzeug {string} aktiv", async ({ page }, werkzeug: string) => {
  await expect(page.getByRole("toolbar", { name: "Zeichenwerkzeuge" }).getByRole("button", { name: new RegExp(`^${esc(werkzeug)} \\(`), pressed: true })).toBeVisible();
});

// ---------- Ebenenliste ----------

Then("steht in der Ebenenliste die Ebene {string}", async ({ page }, name: string) => {
  await expect(ebenenZeile(page, name)).toBeVisible();
});

Then("steht in der Ebenenliste keine Ebene {string}", async ({ page }, name: string) => {
  await expect(ebenenZeile(page, name)).toHaveCount(0);
});

Then("steht in der Ebenenliste {int}-mal die Ebene {string}", async ({ page }, n: number, name: string) => {
  await expect(ebenenZeile(page, name)).toHaveCount(n);
});

Then("zeigt die Ebenenliste oben die Ebenen {string}", async ({ page }, namen: string) => {
  const soll = liste(namen);
  await expect.poll(async () => (await ebenenliste(page).getByRole("treeitem", { level: 1 }).allInnerTexts()).map((t) => t.trim()).slice(0, soll.length)).toEqual(soll);
});

// ---------- Zeichenfläche ----------

When("ich mit dem Werkzeug {string} auf der Zeichenfläche eine Form von {int} × {int} px aufziehe", async ({ page }, werkzeug: string, b: number, h: number) => {
  // Werkzeugknopf ist gedrückt (Leiste „Zeichenwerkzeuge“), dann frei auf der Fläche aufziehen
  await expect(page.getByRole("toolbar", { name: "Zeichenwerkzeuge" }).getByRole("button", { name: new RegExp(`^${esc(werkzeug)}\\b`) }).first()).toHaveAttribute("aria-pressed", "true");
  const zoom = (await zoomProzent(page)) / 100;
  const box = (await zeichenflaeche(page).boundingBox())!;
  const x = box.x + box.width / 2 - 150, y = box.y + box.height / 2 - 100;
  await ziehe(page, { x, y }, { x: x + b * zoom, y: y + h * zoom });
});

When("ich auf der Zeichenfläche eine Form von {int} × {int} px aufziehe", async ({ page }, b: number, h: number) => {
  const zoom = (await zoomProzent(page)) / 100;
  const box = (await zeichenflaeche(page).boundingBox())!;
  const x = box.x + box.width / 2 - 150, y = box.y + box.height / 2 - 100;
  await ziehe(page, { x, y }, { x: x + b * zoom, y: y + h * zoom });
});

When("ich die Ebene {string} auf der Zeichenfläche um {int} px nach rechts ziehe", async ({ page, moqli, welt }, name: string, dx: number) => {
  const v = await ansichtAuf(page, moqli, welt.dateiId!, [name]);
  const m = v.mitte(name);
  await ziehe(page, m, { x: m.x + dx * v.zoom, y: m.y });
});

// ---------- Zoom ----------

Then("zeigt die Zoomanzeige {string}", async ({ page }, wert: string) => {
  await expect(page.getByRole("toolbar", { name: "Werkzeuge" }).getByRole("button", { name: `Zoom ${wert}`, exact: true })).toBeVisible();
});

Then("ist der Zoom größer als {int} %", async ({ page }, p: number) => {
  await expect.poll(() => zoomProzent(page)).toBeGreaterThan(p);
});

Then("ist der Zoom kleiner als {int} %", async ({ page }, p: number) => {
  await expect.poll(() => zoomProzent(page)).toBeLessThan(p);
});

When("ich mir den Zoom merke", async ({ page, welt }) => {
  welt.ids["zoom"] = String(await zoomProzent(page));
});

Then("ist der Zoom unverändert", async ({ page, welt }) => {
  await expect.poll(() => zoomProzent(page)).toBe(Number(welt.ids["zoom"]));
});

// ---------- Inspektor ----------

Then("zeigt der Inspektor im Feld {string} den Wert {string}", async ({ page }, feld: string, wert: string) => {
  await expect(inspektorFeld(page, feld)).toHaveValue(wert);
});

Then("zeigt der Inspektor im Feld {string} etwa den Wert {int}", async ({ page }, feld: string, wert: number) => {
  await expect.poll(async () => Math.abs(Number((await inspektorFeld(page, feld).inputValue()).replace(",", ".")) - wert)).toBeLessThanOrEqual(2);
});

When("ich im Inspektor im Feld {string} {string} eingebe", async ({ page }, feld: string, wert: string) => {
  const f = inspektorFeld(page, feld);
  await f.click();
  await f.fill(wert);
  await f.press("Enter");
});

Then("zeigt der Inspektor die Überschrift {string}", async ({ page }, text: string) => {
  await expect(inspektor(page).getByRole("heading", { level: 2, name: text, exact: true })).toBeVisible();
});

When("ich im Inspektor auf {string} klicke", async ({ page }, name: string) => {
  await inspektor(page).getByRole("button", { name: new RegExp(`^${esc(name)}`) }).first().click();
});

// ---------- Zustand über die Schnittstelle ----------

When("ich mir die Lage der Ebene {string} merke", async ({ moqli, welt }, name: string) => {
  const d = await Dokument.laden(moqli, welt.dateiId!);
  const r = d.welt(d.ebene(name).id);
  welt.ids[`lage:${name}`] = JSON.stringify(r);
});

Then("liegt die Ebene {string} wieder an der gemerkten Stelle", async ({ moqli, welt }, name: string) => {
  const alt = JSON.parse(welt.ids[`lage:${name}`]!);
  await imDokument(moqli, welt.dateiId!, (d) => { const r = d.welt(d.ebene(name).id); expect([r.x, r.y]).toEqual([alt.x, alt.y]); });
});

Then("liegt die Ebene {string} etwa {int} px weiter rechts als gemerkt", async ({ moqli, welt }, name: string, dx: number) => {
  const alt = JSON.parse(welt.ids[`lage:${name}`]!);
  await imDokument(moqli, welt.dateiId!, (d) => { const r = d.welt(d.ebene(name).id); expect(Math.abs(r.x - alt.x - dx)).toBeLessThanOrEqual(2); expect(r.y).toBe(alt.y); });
});

Then("hat die Ebene {string} die Lage {int}, {int} und die Größe {int} × {int}", async ({ moqli, welt }, name: string, x: number, y: number, b: number, h: number) => {
  await imDokument(moqli, welt.dateiId!, (d) => { const r = d.welt(d.ebene(name).id); expect([r.x, r.y, r.w, r.h]).toEqual([x, y, b, h]); });
});

Then("hat die Ebene {string} die Breite {int}", async ({ moqli, welt }, name: string, b: number) => {
  await imDokument(moqli, welt.dateiId!, (d) => { expect(d.ebene(name).size.x).toBe(b); });
});

Then("hat die Ebene {string} den X-Wert {int}", async ({ moqli, welt }, name: string, x: number) => {
  await imDokument(moqli, welt.dateiId!, (d) => { expect(d.welt(d.ebene(name).id).x).toBe(x); });
});

Then("gibt es im Dokument {int} Ebenen mit dem Namen {string}", async ({ moqli, welt }, n: number, name: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => { expect(d.alle(name)).toHaveLength(n); });
});

Then("gibt es im Dokument keine Ebene {string}", async ({ moqli, welt }, name: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => { expect(d.alle(name)).toHaveLength(0); });
});

// ---------- Menüs, Fenster, Meldungen ----------

When("ich im Hauptmenü {string} › {string} wähle", async ({ page }, menue: string, eintrag: string) => {
  await page.getByRole("button", { name: "Hauptmenü" }).click();
  await page.getByRole("menuitem", { name: menue, exact: true }).click();
  await menuePunkt(page, eintrag).click();
});

When("ich mit der rechten Maustaste auf die Ebene {string} in der Ebenenliste klicke", async ({ page }, name: string) => {
  await ebenenZeile(page, name).click({ button: "right" });
});

When("ich im Kontextmenü {string} wähle", async ({ page }, eintrag: string) => {
  await menuePunkt(page, eintrag).click();
});

When("ich im Kontextmenü {string} › {string} wähle", async ({ page }, menue: string, eintrag: string) => {
  await menuePunkt(page, menue).click();
  await menuePunkt(page, eintrag).click();
});

Then("ist im Kontextmenü {string} gesperrt", async ({ page }, eintrag: string) => {
  await expect(menuePunkt(page, eintrag)).toBeDisabled();
});

Then("ist das Fenster {string} geöffnet", async ({ page }, titel: string) => {
  await expect(fenster(page, titel)).toBeVisible();
});

Then("ist das Fenster {string} geschlossen", async ({ page }, titel: string) => {
  await expect(fenster(page, titel)).toHaveCount(0);
});

Then("erscheint im Editor die Meldung {string}", async ({ page }, text: string) => {
  await expect(meldung(page, text)).toBeVisible();
});

Then("erscheint im Editor eine Meldung, die mit {string} beginnt", async ({ page }, text: string) => {
  await expect(meldung(page, new RegExp(`^${esc(text)}`))).toBeVisible();
});

Then("erscheint im Editor eine Meldung mit {string}", async ({ page }, text: string) => {
  await expect(meldung(page, text)).toBeVisible();
});

// ---------- Ansicht: Lage auf der Zeichenfläche ----------

type Ansicht = { punkt(x: number, y: number): { x: number; y: number }; zoom: number };
/** zuletzt eingestellte Ansicht je Szenario (Seitenkoordinaten → Bildschirm) */
const ansichten = new WeakMap<object, Ansicht>();
const ansicht = (welt: object) => { const a = ansichten.get(welt); if (!a) throw new Error("Zuerst die Ansicht einstellen („die Zeichenfläche zeigt …“)"); return a; };
async function mitteVon(moqli: Parameters<typeof Dokument.laden>[0], dateiId: string, a: Ansicht, name: string) {
  const d = await Dokument.laden(moqli, dateiId);
  const r = d.welt(d.ebene(name).id);
  return a.punkt(r.x + r.w / 2, r.y + r.h / 2);
}

Given("die Zeichenfläche zeigt die Ebenen {string} groß", async ({ page, moqli, welt }, namen: string) => {
  const v = await ansichtAuf(page, moqli, welt.dateiId!, liste(namen));
  ansichten.set(welt, v);
  await page.keyboard.press("Escape");
  await expect(ebenenliste(page).getByRole("treeitem", { selected: true })).toHaveCount(0);
});

/** „Alles zeigen“ (⇧1): Inhalt der Seite mittig, 40 px Rand, höchstens 100 % */
async function allesZeigen(page: import("@playwright/test").Page, moqli: Parameters<typeof Dokument.laden>[0], welt: { dateiId?: string; seiteId?: string }) {
  const d = await Dokument.laden(moqli, welt.dateiId!);
  const seite = welt.seiteId ?? d.seiten()[0]!.id;
  const rs = d.kinder(seite).map((n) => d.welt(n.id));
  const x0 = Math.min(...rs.map((r) => r.x)), y0 = Math.min(...rs.map((r) => r.y));
  const x1 = Math.max(...rs.map((r) => r.x + r.w)), y1 = Math.max(...rs.map((r) => r.y + r.h));
  const box = (await zeichenflaeche(page).boundingBox())!;
  const zoom = Math.min((box.width - 80) / (x1 - x0), (box.height - 80) / (y1 - y0), 1);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return { zoom, punkt: (x: number, y: number) => ({ x: box.x + box.width / 2 + (x - cx) * zoom, y: box.y + box.height / 2 + (y - cy) * zoom }) };
}

Then("zeigt die Zeichenfläche den ganzen Inhalt der Seite", async ({ page, moqli, welt }) => {
  const a = await allesZeigen(page, moqli, welt);
  await expect.poll(async () => Math.abs((await zoomProzent(page)) - Math.round(a.zoom * 100))).toBeLessThanOrEqual(1);
  ansichten.set(welt, a);
});

Then("ist die Ebene {string} auf der Zeichenfläche mit {string} gefüllt", async ({ page, moqli, welt }, name: string, hex: string) => {
  const p = await mitteVon(moqli, welt.dateiId!, ansicht(welt), name);
  await expect.poll(async () => farbAbstand(await farbeAn(page, p), hexZuRgb(hex))).toBeLessThanOrEqual(6);
});

Then("zeigt die Zeichenfläche in der Mitte der Ebene {string} den Seitenhintergrund {string}", async ({ page, moqli, welt }, name: string, hex: string) => {
  const p = await mitteVon(moqli, welt.dateiId!, ansicht(welt), name);
  await expect.poll(async () => farbAbstand(await farbeAn(page, p), hexZuRgb(hex))).toBeLessThanOrEqual(6);
});

When("ich die Zeichenfläche mit gedrückter Leertaste um {int} px nach links ziehe", async ({ page }, dx: number) => {
  const box = (await zeichenflaeche(page).boundingBox())!;
  const von = { x: box.x + box.width / 2 + 150, y: box.y + 80 };
  await page.mouse.move(von.x, von.y);
  await page.keyboard.down("Space");
  await ziehe(page, von, { x: von.x - dx, y: von.y });
  await page.keyboard.up("Space");
});

Then("liegt die Ebene {string} auf der Zeichenfläche {int} px weiter links mit der Füllung {string}", async ({ page, moqli, welt }, name: string, dx: number, hex: string) => {
  const p = await mitteVon(moqli, welt.dateiId!, ansicht(welt), name);
  await expect.poll(async () => farbAbstand(await farbeAn(page, { x: p.x - dx, y: p.y }), hexZuRgb(hex))).toBeLessThanOrEqual(6);
});

When("ich mit der rechten Maustaste auf eine leere Stelle der Zeichenfläche klicke", async ({ page }) => {
  const box = (await zeichenflaeche(page).boundingBox())!;
  await page.mouse.click(box.x + 30, box.y + box.height - 30, { button: "right" });
  await expect(page.getByRole("menu").first()).toBeVisible();
});

// ---------- Ansicht: Lineale, Umriss, Befehlspalette ----------

Then("sind die Lineale eingeblendet", async ({ page }) => {
  // Lineale sind auf die Zeichenfläche gemalt; der Zustand steht je Browser im Speicher
  await expect.poll(() => page.evaluate(() => localStorage.getItem("moqli.rulers"))).toBe("1");
});

Then("sind die Lineale ausgeblendet", async ({ page }) => {
  await expect.poll(() => page.evaluate(() => localStorage.getItem("moqli.rulers") ?? "0")).toBe("0");
});

Given("die Lineale sind ausgeblendet", async ({ page }) => {
  // Standard in einem frischen Browser
  await expect.poll(() => page.evaluate(() => localStorage.getItem("moqli.rulers") ?? "0")).toBe("0");
});

const RULER = 18;
When("ich vom oberen Lineal eine Hilfslinie {int} px nach unten in die Zeichenfläche ziehe", async ({ page, welt }, dy: number) => {
  const box = (await zeichenflaeche(page).boundingBox())!;
  const x = box.x + box.width / 2 + 200;
  await ziehe(page, { x, y: box.y + RULER / 2 }, { x, y: box.y + RULER / 2 + dy });
  welt.ids["hilfslinie"] = String(box.y + RULER / 2 + dy);
});

When("ich die Hilfslinie zurück auf das obere Lineal ziehe", async ({ page, welt }) => {
  const box = (await zeichenflaeche(page).boundingBox())!;
  const x = box.x + box.width / 2 + 200;
  await ziehe(page, { x, y: Number(welt.ids["hilfslinie"]) }, { x, y: box.y + RULER / 2 });
});

Then("hat die Seite eine waagerechte Hilfslinie", async ({ moqli, welt }) => {
  await imDokument(moqli, welt.dateiId!, (d) => { const g = d.byId(welt.seiteId!)!["guides"] ?? []; expect(g.map((x: { axis: string }) => x.axis)).toEqual(["y"]); });
});

Then("hat die Seite keine Hilfslinie", async ({ moqli, welt }) => {
  await imDokument(moqli, welt.dateiId!, (d) => { expect(d.byId(welt.seiteId!)!["guides"] ?? []).toEqual([]); });
});

When("ich die Befehlspalette mit ⌘K öffne", async ({ page }) => {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ControlOrMeta+KeyK");
  await expect(page.getByRole("dialog", { name: "Aktionen" }).getByRole("combobox", { name: "Befehl" })).toBeFocused();
});

When("ich in der Befehlspalette {string} tippe", async ({ page }, text: string) => {
  await page.getByRole("dialog", { name: "Aktionen" }).getByRole("combobox", { name: "Befehl" }).fill(text);
});

Then("bietet die Befehlspalette als ersten Eintrag {string} mit dem Kürzel {string} an", async ({ page }, eintrag: string, kuerzel: string) => {
  await expect(page.getByRole("dialog", { name: "Aktionen" }).getByRole("option").first()).toHaveAccessibleName(`${eintrag} ${kuerzel}`);
});

Then("zeigt die Befehlspalette {string}", async ({ page }, text: string) => {
  await expect(page.getByRole("dialog", { name: "Aktionen" }).getByText(text)).toBeVisible();
});

Then("ist die Befehlspalette geschlossen", async ({ page }) => {
  await expect(page.getByRole("dialog", { name: "Aktionen" })).toHaveCount(0);
});

When("ich das Hauptmenü öffne", async ({ page }) => {
  await page.getByRole("button", { name: "Hauptmenü" }).click();
});

Then("enthält das Hauptmenü die Einträge {string}", async ({ page }, namen: string) => {
  const menue = page.getByRole("menu").first();
  for (const n of liste(namen)) await expect(menue.getByRole("menuitem", { name: n, exact: true }).or(menue.getByRole("menuitemcheckbox", { name: n, exact: true }))).toBeVisible();
});

Then("zeigt das Untermenü {string} den Eintrag {string} mit dem Kürzel {string}", async ({ page }, menue: string, eintrag: string, kuerzel: string) => {
  await page.getByRole("menuitem", { name: menue, exact: true }).click();
  const unter = page.getByRole("menu", { name: menue });
  // Einträge mit Häkchen (Umriss-Ansicht, Lineale …) sind Menü-Kontrollkästchen
  await expect(unter.getByRole("menuitem", { name: `${eintrag} ${kuerzel}`, exact: true }).or(unter.getByRole("menuitemcheckbox", { name: `${eintrag} ${kuerzel}`, exact: true }))).toBeVisible();
});

When("ich das Menü schließe", async ({ page }) => {
  for (let i = 0; i < 3 && await page.getByRole("menu").count(); i++) await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
});

Then("zeigt die Zeichenfläche im überlappenden Bereich von {string} und {string} die Farbe {string}", async ({ page, moqli, welt }, a: string, b: string, hex: string) => {
  const d = await Dokument.laden(moqli, welt.dateiId!);
  const ra = d.welt(d.ebene(a).id), rb = d.welt(d.ebene(b).id);
  const x0 = Math.max(ra.x, rb.x), x1 = Math.min(ra.x + ra.w, rb.x + rb.w), y0 = Math.max(ra.y, rb.y), y1 = Math.min(ra.y + ra.h, rb.y + rb.h);
  expect(x1 > x0 && y1 > y0, "Die Ebenen überlappen sich").toBe(true);
  // etwas zur Mitte beider Ebenen hin, damit Rundungen (Ellipse) sicher getroffen werden
  const p = ansicht(welt).punkt(x0 + (x1 - x0) * 0.7, y0 + (y1 - y0) * 0.7);
  await expect.poll(async () => farbAbstand(await farbeAn(page, p), hexZuRgb(hex))).toBeLessThanOrEqual(6);
});

// ---------- Anordnen ----------

When("ich mir die Lage der Ebenen {string} merke", async ({ moqli, welt }, namen: string) => {
  const d = await Dokument.laden(moqli, welt.dateiId!);
  for (const n of liste(namen)) welt.ids[`lage:${n}`] = JSON.stringify(d.welt(d.ebene(n).id));
});

Then("liegen die Ebenen {string} wieder an den gemerkten Stellen", async ({ moqli, welt }, namen: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    for (const n of liste(namen)) { const alt = JSON.parse(welt.ids[`lage:${n}`]!); const r = d.welt(d.ebene(n).id); expect([n, r.x, r.y]).toEqual([n, alt.x, alt.y]); }
  });
});

Then("haben die Ebenen {string} im Dokument denselben X-Wert", async ({ moqli, welt }, namen: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => { expect(new Set(liste(namen).map((n) => d.welt(d.ebene(n).id).x)).size).toBe(1); });
});

Then("stehen die Ebenen {string} mit gleichen Abständen in einer Reihe oder Spalte", async ({ moqli, welt }, namen: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    const rs = liste(namen).map((n) => d.welt(d.ebene(n).id));
    const reihe = new Set(rs.map((r) => r.y)).size === 1, spalte = new Set(rs.map((r) => r.x)).size === 1;
    expect(reihe || spalte, "in einer Reihe oder Spalte").toBe(true);
    const s = [...rs].sort((a, b) => (reihe ? a.x - b.x : a.y - b.y));
    const gaps = s.slice(1).map((r, i) => (reihe ? r.x - s[i]!.x - s[i]!.w : r.y - s[i]!.y - s[i]!.h));
    expect(new Set(gaps).size, `Abstände ${gaps.join(", ")}`).toBe(1);
  });
});

// Intelligente Auswahl: pinker Griff in der Lücke zweier aufgeräumter Ebenen (Zeiger wird zum Doppelpfeil)
Then("zeigt die Fläche bei der Auswahl {string} in der Lücke zwischen {string} und {string} einen Abstandsgriff", async ({ page, moqli, welt }, namen: string, a: string, b: string) => {
  const v = await ansichtAuf(page, moqli, welt.dateiId!, liste(namen));
  const ra = v.d.welt(v.d.ebene(a).id), rb = v.d.welt(v.d.ebene(b).id);
  const oben = Math.max(ra.y, rb.y), unten = Math.min(ra.y + ra.h, rb.y + rb.h);
  const p = v.punkt((ra.x + ra.w + rb.x) / 2, unten > oben ? (oben + unten) / 2 : ra.y + ra.h / 2);
  await page.mouse.move(p.x, p.y - 40);
  await page.mouse.move(p.x, p.y, { steps: 4 });
  await expect.poll(() => zeichenflaeche(page).evaluate((e) => (e as HTMLElement).style.cursor)).toBe("ew-resize");
  welt.ids["abstandsgriff"] = JSON.stringify({ x: p.x, y: p.y, zoom: v.zoom });
});

When("ich den Abstandsgriff um {int} px nach rechts ziehe", async ({ page, welt }, px: number) => {
  const g = JSON.parse(welt.ids["abstandsgriff"]!) as { x: number; y: number; zoom: number };
  await ziehe(page, g, { x: g.x + px * g.zoom, y: g.y });
});

Then("liegen die Ebenen {string} um {int} px weiter rechts als gemerkt", async ({ moqli, welt }, namen: string, px: number) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    for (const n of liste(namen)) { const alt = JSON.parse(welt.ids[`lage:${n}`]!); const r = d.welt(d.ebene(n).id); expect([n, Math.round(r.x - alt.x), r.y]).toEqual([n, px, alt.y]); }
  });
});

Then("haben die Ebenen {string} gleiche waagerechte Abstände", async ({ moqli, welt }, namen: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    const s = liste(namen).map((n) => d.welt(d.ebene(n).id)).sort((a, b) => a.x - b.x);
    const gaps = s.slice(1).map((r, i) => Math.round(r.x - s[i]!.x - s[i]!.w));
    expect(new Set(gaps).size, `Abstände ${gaps.join(", ")}`).toBe(1);
  });
});

Then("zeigt der Inspektor im Kopf {string}", async ({ page }, text: string) => {
  await expect(inspektor(page).getByText(text, { exact: true }).first()).toBeVisible();
});

// ---------- Fenster (Dialog oder angedocktes Panel) ----------

When("ich im Fenster {string} im Feld {string} {string} eingebe", async ({ page }, titel: string, feld: string, wert: string) => {
  await fenster(page, titel).getByRole("textbox", { name: feld, exact: true }).fill(wert);
});

When("ich im Fenster {string} auf {string} klicke", async ({ page }, titel: string, knopf: string) => {
  await fenster(page, titel).getByRole("button", { name: new RegExp(`^${esc(knopf)}`) }).first().click();
});

Then("zeigt das Fenster {string} die Schaltfläche {string}", async ({ page }, titel: string, knopf: string) => {
  await expect(fenster(page, titel).getByRole("button", { name: new RegExp(`^${esc(knopf)}`) }).first()).toBeVisible();
});

Then("ist im Fenster {string} die Option {string} gewählt", async ({ page }, titel: string, option: string) => {
  await expect(fenster(page, titel).getByRole("radio", { name: option })).toBeChecked();
});

// ---------- Tastaturkürzel-Fenster ----------

const kuerzelZeile = (page: import("@playwright/test").Page, befehl: string) =>
  fenster(page, "Tastaturkürzel").getByRole("listitem").filter({ has: page.getByText(befehl, { exact: true }) });

When("ich im Fenster „Tastaturkürzel“ in der Zeile {string} auf „Kürzel hinzufügen“ klicke", async ({ page }, befehl: string) => {
  await kuerzelZeile(page, befehl).getByRole("button", { name: "Kürzel hinzufügen" }).click();
});

Then("zeigt im Fenster „Tastaturkürzel“ die Zeile {string} den Hinweis {string}", async ({ page }, befehl: string, text: string) => {
  await expect(kuerzelZeile(page, befehl).getByText(text)).toBeVisible();
});

Then("zeigt im Fenster „Tastaturkürzel“ die Zeile {string} genau die Kürzel {string}", async ({ page }, befehl: string, kuerzel: string) => {
  await expect.poll(async () => (await kuerzelZeile(page, befehl).locator("kbd").allInnerTexts()).map((t) => t.trim())).toEqual(liste(kuerzel));
});

// ---------- Arbeitsmodus und rechte Leiste ----------

Then("ist der Arbeitsmodus {string} aktiv", async ({ page }, modus: string) => {
  await expect(page.getByRole("tablist", { name: "Arbeitsmodus" }).getByRole("tab", { name: modus, exact: true })).toHaveAttribute("aria-selected", "true");
});

Then("zeigt die rechte Leiste die Überschrift {string}", async ({ page }, titel: string) => {
  await expect(inspektor(page).getByRole("heading", { name: titel, exact: true })).toBeVisible();
});

Then("zeigt die rechte Leiste das Panel {string} mit Schließen-Knopf", async ({ page }, titel: string) => {
  await expect(inspektor(page).getByRole("heading", { name: titel, exact: true, level: 2 })).toBeVisible();
  await expect(inspektor(page).getByRole("button", { name: `${titel} schließen` })).toBeVisible();
});

Then("zeigt die rechte Leiste kein Panel {string}", async ({ page }, titel: string) => {
  await expect(inspektor(page).getByRole("heading", { name: titel, exact: true, level: 2 })).toHaveCount(0);
});

// ---------- Frame-Vorlagen ----------

const vorlagen = (page: import("@playwright/test").Page) => inspektor(page).getByRole("region", { name: "Frame-Vorlagen" });

When("ich in den Frame-Vorlagen nach {string} suche", async ({ page }, text: string) => {
  await inspektor(page).getByRole("searchbox", { name: "Vorlagen durchsuchen" }).fill(text);
});

Then("bieten die Frame-Vorlagen genau {string} an", async ({ page }, namen: string) => {
  // Name und Maße stehen in getrennten Elementen; Leerraum dazwischen ist egal
  await expect(vorlagen(page).getByRole("button")).toHaveText(liste(namen).map((n) => new RegExp(`^\\s*${esc(n).replace(/ /g, "\\s*")}\\s*$`)));
});

When("ich in den Frame-Vorlagen die Ausrichtung {string} wähle", async ({ page }, ausrichtung: string) => {
  await inspektor(page).getByRole("group", { name: "Ausrichtung" }).getByRole("button", { name: ausrichtung, exact: true }).click();
});

When("ich in den Frame-Vorlagen auf {string} klicke", async ({ page }, name: string) => {
  await vorlagen(page).getByRole("button", { name: new RegExp(`^${esc(name)} \\d`) }).first().click();
});

Then("hat die Ebene {string} die Größe {int} × {int}", async ({ moqli, welt }, name: string, b: number, h: number) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    const n = d.ebene(name);
    expect([Math.round(n.size.x), Math.round(n.size.y)]).toEqual([b, h]);
  });
});

// ---------- Zoom-Menü ----------

When("ich auf die Zoomanzeige klicke", async ({ page }) => {
  await page.getByRole("button", { name: /^Zoom \d+ %$/ }).click();
});

Then("enthält das Zoom-Menü die Einträge {string}", async ({ page }, eintraege: string) => {
  const menue = page.getByRole("menu").last();
  for (const e of liste(eintraege)) { const re = new RegExp(`^${esc(e)}(\\s|$)`); await expect(menue.getByRole("menuitem", { name: re }).or(menue.getByRole("menuitemcheckbox", { name: re }))).toBeVisible(); }
});

When("ich im Zoom-Menü {string} eingebe und mit ↩ bestätige", async ({ page }, wert: string) => {
  const feld = page.getByRole("textbox", { name: "Zoom in Prozent" });
  await feld.fill(wert);
  await feld.press("Enter");
});

// ---------- Kontextmenü auf der Zeichenfläche ----------

When("ich mit der rechten Maustaste auf der Zeichenfläche auf die Ebene {string} klicke", async ({ page, moqli, welt }, name: string) => {
  const p = await mitteVon(moqli, welt.dateiId!, ansicht(welt), name);
  await page.mouse.click(p.x, p.y, { button: "right" });
});

Then("listet das Untermenü {string} die Ebenen {string}", async ({ page }, menue: string, namen: string) => {
  await menuePunkt(page, menue).click();
  const unter = page.getByRole("menu").last();
  await expect.poll(async () => (await unter.getByRole("menuitem").or(unter.getByRole("menuitemcheckbox")).allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim()))
    .toEqual(liste(namen));
});

When("ich im geöffneten Untermenü {string} wähle", async ({ page }, eintrag: string) => {
  await menuePunkt(page, eintrag).click();
});

Then("bietet die Meldung im Editor die Schaltfläche {string} an", async ({ page }, knopf: string) => {
  await expect(page.getByRole("button", { name: knopf, exact: true }).last()).toBeVisible();
});

Then("zeigt die Zeichenfläche in der Mitte die Farbe {string}", async ({ page }, hex: string) => {
  const box = (await zeichenflaeche(page).boundingBox())!;
  const p = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await expect.poll(async () => farbAbstand(await farbeAn(page, p), hexZuRgb(hex))).toBeLessThanOrEqual(6);
});

// ---------- Werkzeugleiste: Gruppenmenüs und Aufziehen um Ebenen ----------

When("ich in der Leiste „Zeichenwerkzeuge“ das Menü {string} öffne", async ({ page }, gruppe: string) => {
  await page.getByRole("toolbar", { name: "Zeichenwerkzeuge" }).getByRole("button", { name: gruppe, exact: true }).click();
});

Then("enthält das geöffnete Menü die Einträge {string}", async ({ page }, eintraege: string) => {
  for (const e of liste(eintraege)) await expect(menuePunkt(page, e)).toBeVisible();
});

Then("steht neben den Zeichenwerkzeugen die Schaltfläche {string}", async ({ page }, knopf: string) => {
  // Name = sichtbarer Text, der Tooltip („Aktionen: Befehle suchen …“) ist die Beschreibung
  await expect(page.getByRole("button", { name: knopf, exact: true }).first()).toBeVisible();
});

When("ich auf der Zeichenfläche einen Rahmen um die Ebenen {string} aufziehe", async ({ page, moqli, welt }, namen: string) => {
  const a = ansicht(welt);
  const d = await Dokument.laden(moqli, welt.dateiId!);
  const rs = liste(namen).map((n) => d.welt(d.ebene(n).id));
  const x0 = Math.min(...rs.map((r) => r.x)) - 30, y0 = Math.min(...rs.map((r) => r.y)) - 30;
  const x1 = Math.max(...rs.map((r) => r.x + r.w)) + 30, y1 = Math.max(...rs.map((r) => r.y + r.h)) + 30;
  await ziehe(page, a.punkt(x0, y0), a.punkt(x1, y1));
});

// ---------- Zeichenfläche: Klicken und Ziehen an Seitenkoordinaten ----------

When("ich auf der Zeichenfläche von {int}, {int} nach {int}, {int} ziehe", async ({ page, welt }, x0: number, y0: number, x1: number, y1: number) => {
  const a = ansicht(welt);
  await ziehe(page, a.punkt(x0, y0), a.punkt(x1, y1));
});

When("ich auf der Zeichenfläche bei {int}, {int} klicke", async ({ page, welt }, x: number, y: number) => {
  const p = ansicht(welt).punkt(x, y);
  await page.mouse.click(p.x, p.y);
});


// ---------- Inspektor: Abschnitte, Drehen, Mischmodus, Zahlenfelder ----------

Then("zeigt der Inspektor die Abschnitte {string} in dieser Reihenfolge", async ({ page }, namen: string) => {
  // Abschnittsköpfe sind aufklappbare Schaltflächen; ihr Name beginnt mit dem Titel (dahinter eine Kurzfassung)
  const koepfe = (await inspektor(page).locator("button[aria-expanded]").evaluateAll((els) => els.map((e) => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim())));
  const soll = liste(namen);
  // hinter dem Titel steht ggf. die Kurzfassung („Position0, 0“, „Füllung#ffffff“) – kein weiterer Buchstabe
  const pos = soll.map((t) => koepfe.findIndex((k) => k.startsWith(t) && !/[A-Za-zÄÖÜäöüß]/.test(k.charAt(t.length))));
  expect(pos.every((i) => i >= 0), `Abschnitte gefunden: ${koepfe.join(" | ")}`).toBe(true);
  expect([...pos].sort((a, b) => a - b)).toEqual(pos);
});

Then("ist die Ebene {string} im Dokument um 90° im Uhrzeigersinn gedreht", async ({ moqli, welt }, name: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    const t = (d.ebene(name) as any).transform as number[];
    expect(Math.round(Math.atan2(t[1]!, t[0]!) * 180 / Math.PI)).toBe(90);
  });
});

Then("ist die Ebene {string} im Dokument nicht gedreht", async ({ moqli, welt }, name: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    const t = (d.ebene(name) as any).transform as number[];
    expect(Math.round(Math.atan2(t[1]!, t[0]!) * 180 / Math.PI)).toBe(0);
  });
});

When("ich im Inspektor den Mischmodus der Ebene auf {string} stelle", async ({ page }, modus: string) => {
  await inspektor(page).getByRole("button", { name: /^Mischmodus der Ebene/ }).click();
  await page.getByRole("menuitemradio", { name: modus, exact: true }).click({ timeout: 10_000 });
});

Then("nennt der Inspektor als Mischmodus der Ebene {string}", async ({ page }, modus: string) => {
  await expect(inspektor(page).getByRole("button", { name: `Mischmodus der Ebene: ${modus}` })).toBeVisible();
});

Then("hat die Ebene {string} im Dokument den Mischmodus {string}", async ({ moqli, welt }, name: string, modus: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => expect((d.ebene(name) as any).blendMode).toBe(modus));
});

Then("zeigt der Inspektor im Feld {string} den Platzhalter {string}", async ({ page }, feld: string, text: string) => {
  await expect(inspektorFeld(page, feld)).toHaveValue("");
  await expect(inspektorFeld(page, feld)).toHaveAttribute("placeholder", text);
});

When("ich im Inspektor den Feldnamen {string} um {int} px nach rechts ziehe", async ({ page }, feld: string, dx: number) => {
  const box = (await inspektor(page).getByText(feld, { exact: true }).first().boundingBox())!;
  const von = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await ziehe(page, von, { x: von.x + dx, y: von.y }, { schritte: 10 });
});

// ---------- Inspektor: Schrift ----------

When("ich im Inspektor die Schriftwahl öffne", async ({ page }) => {
  await inspektor(page).getByRole("button", { name: /^Schrift: / }).click();
});

Then("hat in der Schriftwahl das Suchfeld {string} den Fokus", async ({ page }, name: string) => {
  await expect(page.getByRole("dialog", { name: "Schrift" }).getByRole("combobox", { name })).toBeFocused();
});

Then("gliedert sich die Schriftliste in {string}", async ({ page }, gruppen: string) => {
  const box = page.getByRole("dialog", { name: "Schrift" }).getByRole("listbox", { name: "Schrift" });
  for (const g of liste(gruppen)) await expect(box.getByText(g, { exact: true })).toBeVisible();
});

When("ich in der Schriftwahl {string} tippe und mit ↩ bestätige", async ({ page }, text: string) => {
  await page.keyboard.type(text);
  await expect(page.getByRole("dialog", { name: "Schrift" }).getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Enter");
});

Then("steht in der Schriftliste {string} als erster Eintrag unter „Zuletzt verwendet“", async ({ page }, schrift: string) => {
  const box = page.getByRole("dialog", { name: "Schrift" }).getByRole("listbox", { name: "Schrift" });
  await expect.poll(async () => (await box.innerText()).split("\n").map((t) => t.trim()).filter(Boolean).slice(0, 2)).toEqual(["Zuletzt verwendet", schrift]);
});

Then("hat der Text {string} im Dokument die Schrift {string}", async ({ moqli, welt }, name: string, schrift: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => expect((d.ebene(name) as any).text.style.fontFamily).toBe(schrift));
});

When("ich im Inspektor die Einheit der Laufweite auf {string} umschalte", async ({ page }, einheit: string) => {
  await inspektor(page).getByRole("button", { name: new RegExp(`^Einheit der Laufweite: .*wechseln zu ${esc(einheit)}$`) }).click();
});

Then("hat der Text {string} im Dokument die Laufweite {string}", async ({ moqli, welt }, name: string, wert: string) => {
  const [zahlText, einheit] = wert.split(" ");
  await imDokument(moqli, welt.dateiId!, (d) => {
    const ls = (d.ebene(name) as any).text.style.letterSpacing;
    expect(ls.unit).toBe(einheit === "%" ? "percent" : "px");
    expect(ls.value).toBeCloseTo(Number(zahlText!.replace(",", ".")), 2);
  });
});

// ---------- Inspektor ohne Auswahl: Seite ----------

Then("hat die Seite im Dokument den Hintergrund {string}", async ({ moqli, welt }, hex: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    const c = (d.byId(welt.seiteId!) as any).background;
    expect(c, "Seite hat keinen eigenen Hintergrund").toBeTruthy();
    const ist = [c.r, c.g, c.b].map((v: number) => Math.round(v * 255));
    expect(ist).toEqual(hexZuRgb(hex));
  });
});

Then("zeigt die Zeichenfläche an einer leeren Stelle die Farbe {string}", async ({ page }, hex: string) => {
  const box = (await zeichenflaeche(page).boundingBox())!;
  const p = { x: box.x + 40, y: box.y + 40 };
  await expect.poll(async () => farbAbstand(await farbeAn(page, p), hexZuRgb(hex))).toBeLessThanOrEqual(6);
});

/** zuletzt heruntergeladene Datei je Szenario */
const downloads = new WeakMap<object, Buffer>();

When("ich im Inspektor auf {string} klicke und den Download abwarte", async ({ page, welt }, knopf: string) => {
  const [dl] = await Promise.all([page.waitForEvent("download"), inspektor(page).getByRole("button", { name: knopf, exact: true }).click()]);
  const pfad = await dl.path();
  downloads.set(welt, (await import("node:fs")).readFileSync(pfad!));
});

Then("ist der Download ein PNG-Bild von mindestens {int} × {int} px", async ({ welt }, b: number, h: number) => {
  const buf = downloads.get(welt)!;
  expect(buf.subarray(1, 4).toString("latin1")).toBe("PNG");
  expect(buf.readUInt32BE(16)).toBeGreaterThanOrEqual(b);
  expect(buf.readUInt32BE(20)).toBeGreaterThanOrEqual(h);
});

// ---------- Text- und Gestaltungskürzel (Zustand im Dokument) ----------

Then("ist der Text {string} im Dokument {string} ausgerichtet", async ({ moqli, welt }, name: string, art: string) => {
  const map: Record<string, string> = { linksbündig: "left", zentriert: "center", rechtsbündig: "right", "im Blocksatz": "justified" };
  await imDokument(moqli, welt.dateiId!, (d) => expect((d.ebene(name) as any).text.style.textAlign).toBe(map[art] ?? art));
});

Then("ist der Text {string} im Dokument eine Aufzählungsliste", async ({ moqli, welt }, name: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => expect(((d.ebene(name) as any).text.paragraphs ?? []).some((p: any) => p.list === "unordered")).toBe(true));
});

Then("hat der Text {string} im Dokument die Schriftgröße {int}", async ({ moqli, welt }, name: string, groesse: number) => {
  await imDokument(moqli, welt.dateiId!, (d) => expect((d.ebene(name) as any).text.style.fontSize).toBe(groesse));
});

Then("hat die Ebene {string} im Dokument die Deckkraft {int} %", async ({ moqli, welt }, name: string, prozent: number) => {
  await imDokument(moqli, welt.dateiId!, (d) => expect(Math.round(((d.ebene(name) as any).opacity ?? 1) * 100)).toBe(prozent));
});

const hexVon = (c: { r: number; g: number; b: number }) => `#${[c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;

Then("hat die Ebene {string} im Dokument die Füllfarbe {string} und die Konturfarbe {string}", async ({ moqli, welt }, name: string, fuellung: string, kontur: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    const n = d.ebene(name) as any;
    expect(hexVon(n.fills[0].color)).toBe(fuellung.toLowerCase());
    expect(hexVon(n.stroke.paints[0].color)).toBe(kontur.toLowerCase());
  });
});

// ---------- Bilder platzieren und KI-Chat ----------

const dateiauswahl = new WeakMap<object, { accept: string | null }>();

When("ich auf der Zeichenfläche die Tasten {string} drücke und die Dateiauswahl abbreche", async ({ page, welt }, kuerzel: string) => {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const [fc] = await Promise.all([page.waitForEvent("filechooser"), drueckeKuerzel(page, kuerzel)]);
  dateiauswahl.set(welt, { accept: await fc.element().getAttribute("accept") });
  // Abbrechen: keine Datei setzen
});

Then("hat sich die Dateiauswahl für Bilder geöffnet", async ({ welt }) => {
  expect(dateiauswahl.get(welt)?.accept ?? "").toMatch(/image/);
});

Then("zeigt die linke Leiste den {string}", async ({ page }, titel: string) => {
  await expect(page.getByRole("complementary", { name: titel }).getByRole("heading", { name: titel })).toBeVisible();
});

// ---------- Einstellungen der Arbeitsfläche (je Browser) ----------

When("ich auf der Kontoseite unter „Arbeitsfläche“ {string} einschalte", async ({ page }, name: string) => {
  const schalter = page.getByRole("switch", { name }).or(page.getByRole("checkbox", { name })).first();
  await schalter.check();
  await expect(schalter).toBeChecked();
});

When("ich auf der Kontoseite unter „Arbeitsfläche“ im Feld {string} {string} eingebe", async ({ page }, feld: string, wert: string) => {
  const f = page.getByLabel(feld, { exact: true });
  await f.fill(wert);
  await f.press("Tab");
});

When("ich mit dem Mausrad über der Zeichenfläche nach oben drehe", async ({ page }) => {
  const box = (await zeichenflaeche(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -300);
});

Then("ist der Zoom größer als gemerkt", async ({ page, welt }) => {
  await expect.poll(() => zoomProzent(page)).toBeGreaterThan(Number(welt.ids["zoom"]));
});

// ---------- Ebenenleiste: Suche und Zuklappen ----------

When("ich in der Ebenenleiste nach {string} suche", async ({ page }, text: string) => {
  await linkeLeiste(page).getByRole("textbox", { name: "Ebenen suchen" }).fill(text);
});

Then("zeigt die Ebenenleiste den Treffer {string} mit dem Pfad {string}", async ({ page }, name: string, pfad: string) => {
  // dahinter ggf. die Knöpfe der Zeile („Sperren“, „Ausblenden“)
  await expect(ebenenliste(page).getByRole("treeitem", { name: new RegExp(`^${esc(name)} ${esc(pfad)}( |$)`) })).toBeVisible();
});

Then("ist in der Ebenenliste keine Ebene aufgeklappt", async ({ page }) => {
  await expect(ebenenliste(page).getByRole("treeitem", { expanded: true })).toHaveCount(0);
});

Then("ist in der Ebenenliste die Ebene {string} aufgeklappt", async ({ page }, name: string) => {
  await expect(ebenenZeile(page, name)).toHaveAttribute("aria-expanded", "true");
});
