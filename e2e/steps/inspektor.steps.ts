/**
 * Gemeinsame Editor-Schritte für Formen, Gestaltung, Text und Auto Layout: Ebenen über propose_changes anlegen,
 * Datei im Bearbeitungsmodus öffnen, Ebenen im Ebenenpanel wählen, Tastenkürzel, Felder und Auswahlen im Inspektor.
 * Der Zustand danach wird – wo es um das Ergebnis geht – über get_dump (Live-Stand) geprüft.
 */
import type { DataTable } from "playwright-bdd";
import { expect, Given, Then, When } from "./fixtures.ts";
import { abschnitt, dump, ebeneImBaum, ebeneWaehlen, eingeben, element, erwarteKnoten, esc, flaeche, hex, inspektor, kopfzeile, kuerzel } from "../support/inspektor.ts";

const ART: Record<string, string> = { Rechteck: "rectangle", Ellipse: "ellipse", Frame: "frame", Text: "text", Komponente: "component" };

/** Zahl oder leer */
const zahl = (v: string | undefined) => (v === undefined || v.trim() === "" ? undefined : Number(v.replace(",", ".")));

Given("auf der Seite liegen die Ebenen", async ({ moqli, welt }, tabelle: DataTable) => {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  if (!welt.dateiId) {
    const f = await moqli.neueDatei(welt.projektId, `Gestaltung ${welt.lauf}`);
    welt.dateiId = f.id; welt.seiteId = f.seite;
  }
  const ops: unknown[] = [];
  const zeilen = tabelle.hashes();
  zeilen.forEach((z, i) => {
    const name = z["Ebene"]!;
    const props: Record<string, unknown> = { name };
    for (const [spalte, feldname] of [["X", "x"], ["Y", "y"], ["B", "width"], ["H", "height"], ["Radius", "cornerRadius"], ["Größe", "fontSize"]] as const) {
      const v = zahl(z[spalte]); if (v !== undefined) props[feldname] = v;
    }
    if (z["Füllung"]) props["fill"] = z["Füllung"] === "keine" ? null : z["Füllung"];
    if (z["Text"]) props["text"] = z["Text"].replaceAll("\\n", "\n");
    if (z["Kontur"]) { const m = /(\d+)\s*px\s*(#[0-9a-f]{6})?/i.exec(z["Kontur"])!; props["stroke"] = { color: m[2] ?? "#000000", weight: Number(m[1]) }; }
    if (z["Schatten"] === "ja") props["shadow"] = { x: 0, y: 4, blur: 4, spread: 0, color: "#00000040" };
    if (z["Gerät"]) props["device"] = { profile: z["Gerät"] };
    if (z["Größenmodus"]) props["autoResize"] = { "Feste Größe": "none", "Automatische Höhe": "height", "Automatische Breite": "width-and-height" }[z["Größenmodus"]];
    if (z["Auto Layout"]) {
      const [richtung, ...rest] = z["Auto Layout"].split(",").map((s) => s.trim());
      const al: Record<string, unknown> = { direction: richtung === "untereinander" ? "vertical" : "horizontal" };
      for (const r of rest) {
        const [k, v] = r.split(" ");
        if (k === "Abstand") al["spacing"] = Number(v);
        if (k === "Innen") al["padding"] = Number(v);
        if (k === "fest") { al["primarySizing"] = "fixed"; al["counterSizing"] = "fixed"; }
      }
      props["autoLayout"] = al;
    }
    const eltern = z["In"] ? `$e${zeilen.findIndex((y) => y["Ebene"] === z["In"])}` : welt.seiteId!;
    ops.push({ op: "create", ref: `e${i}`, type: ART[z["Art"] ?? "Rechteck"] ?? "rectangle", parent: eltern, props });
  });
  const refs = await moqli.aendern(welt.dateiId!, ops);
  zeilen.forEach((z, i) => { welt.ids[`ebene:${z["Ebene"]}`] = refs[`e${i}`]!; });
  // Ausgangsgrößen merken (für „behält seine Größe“)
  for (const n of await dump(moqli, welt.dateiId!)) if (zeilen.some((z) => z["Ebene"] === n.name)) welt.ids[`groesse:${n.name}`] = `${n.size.x}×${n.size.y}`;
});

When("ich die Datei zum Gestalten öffne", async ({ page, welt }) => {
  await page.goto(`/file/${welt.dateiId}?edit=1`);
  await expect(page.getByRole("button", { name: "Bearbeiten beenden" })).toBeVisible({ timeout: 30_000 });
  await expect(flaeche(page)).toBeVisible();
});

When("ich im Ebenenpanel {string} auswähle", async ({ page }, name: string) => {
  await ebeneWaehlen(page, name);
});

When("ich im Ebenenpanel zusätzlich {string} auswähle", async ({ page }, name: string) => {
  await ebeneWaehlen(page, name, true);
});

When("ich im Editor die Tasten {string} drücke", async ({ page }, k: string) => {
  await kuerzel(page, k);
});

Then("ist im Ebenenpanel die Ebene {string} ausgewählt", async ({ page }, name: string) => {
  await expect(await ebeneImBaum(page, name)).toHaveAttribute("aria-selected", "true");
});

Then("gibt es im Ebenenpanel die Ebene {string}", async ({ page }, name: string) => {
  await expect(await ebeneImBaum(page, name)).toBeVisible();
});

Then("gibt es im Ebenenpanel keine Ebene {string}", async ({ page }, name: string) => {
  await expect(page.getByRole("tree", { name: "Ebenen" }).getByText(name, { exact: true })).toHaveCount(0);
});

// ---------- Inspektor ----------

When("ich im Abschnitt {string} in das Feld {string} {string} eingebe", async ({ page }, titel: string, name: string, wert: string) => {
  await eingeben(await element(await abschnitt(page, titel), "textbox", name), wert);
});

When("ich im Abschnitt {string} auf {string} klicke", async ({ page }, titel: string, name: string) => {
  await (await abschnitt(page, titel)).getByRole("button", { name, exact: true }).first().click();
});

When("ich in der Kopfzeile des Abschnitts {string} auf {string} klicke", async ({ page }, titel: string, name: string) => {
  // Knöpfe in der Kopfzeile (z. B. „+“) liegen neben dem Aufklappknopf
  const kopf = kopfzeile(page, titel);
  await kopf.locator("xpath=..").getByRole("button", { name, exact: true }).click();
});

When("ich im Abschnitt {string} die Auswahl {string} auf {string} stelle", async ({ page }, titel: string, name: string, wert: string) => {
  await (await element(await abschnitt(page, titel), "combobox", name)).selectOption({ label: wert });
});

Then("zeigt im Abschnitt {string} das Feld {string} den Wert {string}", async ({ page }, titel: string, name: string, wert: string) => {
  await expect(await element(await abschnitt(page, titel), "textbox", name)).toHaveValue(wert);
});

Then("zeigt im Abschnitt {string} die Auswahl {string} den Eintrag {string}", async ({ page }, titel: string, name: string, wert: string) => {
  const box = await element(await abschnitt(page, titel), "combobox", name);
  await expect(box.locator("option:checked")).toHaveText(wert);
});

Then("zeigt die Kopfzeile des Abschnitts {string} {string}", async ({ page }, titel: string, text: string) => {
  await expect(kopfzeile(page, titel)).toContainText(text);
});

Then("ist im Abschnitt {string} der Schalter {string} gedrückt", async ({ page }, titel: string, name: string) => {
  await expect((await abschnitt(page, titel)).getByRole("button", { name, exact: true }).first()).toHaveAttribute("aria-pressed", "true");
});

Then("ist im Abschnitt {string} der Schalter {string} nicht gedrückt", async ({ page }, titel: string, name: string) => {
  await expect((await abschnitt(page, titel)).getByRole("button", { name, exact: true }).first()).not.toHaveAttribute("aria-pressed", "true");
});

Then("zeigt der Inspektor kein Feld {string}", async ({ page }, name: string) => {
  await expect(inspektor(page).getByRole("textbox", { name: new RegExp(`^${esc(name)}(\\s|$)`) })).toHaveCount(0);
});

Then("ist im Inspektor das Kontrollkästchen {string} angehakt", async ({ page }, name: string) => {
  await expect(inspektor(page).getByRole("checkbox", { name, exact: true })).toBeChecked();
});

When("ich im Inspektor das Kontrollkästchen {string} anhake", async ({ page }, name: string) => {
  const box = inspektor(page).getByRole("checkbox", { name, exact: true });
  await box.click();
  await expect(box).toBeChecked();
});

Then("zeigt der Abschnitt {string} die Schaltfläche {string}", async ({ page }, titel: string, name: string) => {
  await expect((await abschnitt(page, titel)).getByRole("button", { name, exact: true }).first()).toBeVisible();
});

Then("öffnet sich der Dialog {string} mit dem Wert {string}", async ({ page }, titel: string, wert: string) => {
  const d = page.getByRole("dialog", { name: titel });
  await expect(d).toBeVisible();
  await expect(d.getByRole("textbox").first()).toHaveValue(wert);
});

Then("hat die Ebene {string} die Füllung {string}", async ({ moqli, welt }, name: string, farbe: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => {
    const f = (n.fills ?? []).filter((p: any) => p.visible !== false);
    const h = f[0]?.type === "solid" ? hex(f[0].color) : f[0]?.type;
    if (h !== farbe.toLowerCase()) throw new Error(`Füllung ${h}`);
  });
});

Then("zeigt im Abschnitt {string} das Feld {string} etwa den Wert {int}", async ({ page }, titel: string, name: string, wert: number) => {
  const f = await element(await abschnitt(page, titel), "textbox", name);
  await expect.poll(async () => Math.abs(Number((await f.inputValue()).replace(",", ".")) - wert) <= 2, { message: `${name} ≈ ${wert}` }).toBe(true);
});

When("ich im Kontextmenü der Ebene {string} unter {string} {string} wähle", async ({ page }, ebene: string, menue: string, eintrag: string) => {
  const e = await ebeneImBaum(page, ebene);
  await e.getByText(ebene, { exact: true }).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: menue, exact: true }).click();
  await page.getByRole("menuitem", { name: new RegExp(`^${eintrag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }).click();
});

Then("enthält das Kontextmenü der Ebene {string} unter {string} den Eintrag {string}", async ({ page }, ebene: string, menue: string, eintrag: string) => {
  const e = await ebeneImBaum(page, ebene);
  await e.getByText(ebene, { exact: true }).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: menue, exact: true }).click();
  await expect(page.getByRole("menuitem", { name: new RegExp(`^${eintrag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
});
