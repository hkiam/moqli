/**
 * Schritte für den Bereich Prüfmodus und Barrierefreiheit (features/17-pruefmodus): Kontrast und Schnellkorrektur,
 * Sehschwächen-Simulation, Befundleiste, Zielgröße, Fokusreihenfolge, Design-Linter, Kontrastmatrix im Farbstudio,
 * Pseudo-Übersetzung mit Sprachvorschau, Breakpoint-Ansicht und Linter-Regeln über die Schnittstelle.
 * Die linke Werkzeugleiste wird über den sichtbaren Text der Schaltflächen angesprochen (er ist zugleich ihr zugänglicher
 * Name; der Tooltip, z. B. „Sehschwächen simulieren“ für „Sehen“, ist die Beschreibung).
 */
import type { Page } from "@playwright/test";
import { expect, Given, Then, When, type MoqliApi, type Welt } from "./fixtures.ts";
import { abschnittOeffnen, inspektor, inspektorTitel, knotenRoh } from "../support/devexport.ts";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pruefen = (page: Page) => inspektor(page).getByRole("region", { name: "Prüfen" });
const befundLeiste = (page: Page) => page.getByRole("region", { name: "Befunde" });
const werkzeug = (page: Page, text: string) => page.getByRole("navigation", { name: "Werkzeugleiste" }).getByRole("button", { name: text, exact: true });
/** Sprache-Knopf: zeigt die gewählte Sprache als Kürzel, sein Tooltip beginnt immer mit „Sprache“ */
const spracheKnopf = (page: Page) => page.getByRole("navigation", { name: "Werkzeugleiste" }).getByRole("button", { name: /^Sprache/ });
const hex = (c: { r: number; g: number; b: number }) => "#" + [c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");

/** Abschnittsinhalt eines Klappabschnitts: Kopf-Schaltfläche bis zur nächsten Kopf-Schaltfläche (Text der Region) */
async function abschnittText(page: Page, titel: string): Promise<string> {
  await abschnittOeffnen(page, titel);
  const text = await pruefen(page).innerText();
  const start = text.indexOf(titel);
  return start < 0 ? "" : text.slice(start);
}

// ---------- Testdaten ----------

/** Rahmen untereinander anlegen (je Frame fortlaufend) */
const naechstesY = new WeakMap<Welt, number>();

Given("im Frame {string} der Text {string} in der Farbe {string}", async ({ moqli, welt }, frame: string, text: string, farbe: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "create", ref: "t", type: "text", parent: welt.ids[`frame:${frame}`], props: { name: text, text, x: 16, y: 16, fontSize: 14, fill: farbe } }]);
  welt.ids[`ebene:${text}`] = refs["t"]!;
});

Given("im Frame {string} der Rahmen {string} von {int} × {int} Pixeln", async ({ moqli, welt }, frame: string, name: string, w: number, h: number) => {
  const y = naechstesY.get(welt) ?? 60;
  naechstesY.set(welt, y + h + 24);
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "create", ref: "r", type: "frame", parent: welt.ids[`frame:${frame}`], props: { name, x: 16, y, width: w, height: h, fill: "#0066cc" } }]);
  welt.ids[`ebene:${name}`] = refs["r"]!;
});

Given("im Frame {string} eine rote und eine grüne Fläche nebeneinander", async ({ moqli, welt }, frame: string) => {
  await moqli.aendern(welt.dateiId!, [
    { op: "create", ref: "r", type: "rectangle", parent: welt.ids[`frame:${frame}`], props: { name: "Rot", x: 16, y: 16, width: 160, height: 160, fill: "#e00000" } },
    { op: "create", ref: "g", type: "rectangle", parent: welt.ids[`frame:${frame}`], props: { name: "Grün", x: 196, y: 16, width: 160, height: 160, fill: "#00a000" } },
  ]);
});

Given("{string} hat die feste Füllung {string}", async ({ moqli, welt }, ebene: string, farbe: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: welt.ids[`ebene:${ebene}`], props: { fill: farbe } }]);
});

Given("auf derselben Seite der Frame {string} überlappt {string} um {int} × {int} Pixel", async ({ moqli, welt }, name: string, unter: string, w: number, h: number) => {
  // „Start“ aus „eine Datei mit den Frames“ liegt bei 0, 0 und ist 400 × 300 groß
  const roh = await knotenRoh(moqli, welt.dateiId!, welt.ids[`frame:${unter}`]!);
  const breite = roh.size.x as number;
  const x = (roh.transform[4] as number) + breite - w;
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "create", ref: "f", type: "frame", parent: welt.seiteId, props: { name, x, y: roh.transform[5], width: breite, height: h, fill: "#ffffff" } }]);
  welt.ids[`frame:${name}`] = refs["f"]!;
});

Given("im Frame {string} die ausgeblendete Ebene {string}", async ({ moqli, welt }, frame: string, name: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "create", ref: "r", type: "rectangle", parent: welt.ids[`frame:${frame}`], props: { name, x: 16, y: 16, width: 40, height: 40, fill: "#cccccc", visible: false } }]);
  welt.ids[`ebene:${name}`] = refs["r"]!;
});

// ---------- Kontrast ----------

Then("zeigt der Abschnitt „Kontrast“ das Verhältnis {string} mit der Stufe {string}", async ({ page }, verhaeltnis: string, stufe: string) => {
  await expect(pruefen(page).getByRole("button", { name: new RegExp(`^Kontrast ${esc(verhaeltnis)} · ${esc(stufe)}\\b`) })).toBeVisible();
});

Then("steht im Abschnitt „Kontrast“ {string} mit einem APCA-Wert", async ({ page }, text: string) => {
  expect(await abschnittText(page, "Kontrast")).toMatch(new RegExp(`${esc(text)} · APCA Lc \\d+`));
});

Then("nennt der Abschnitt „Kontrast“ die Farben {string} auf {string}", async ({ page }, vorne: string, hinten: string) => {
  await abschnittOeffnen(page, "Kontrast");
  await expect(pruefen(page).locator("code").filter({ hasText: new RegExp(`^${esc(vorne)}$`, "i") }).first()).toBeVisible();
  await expect(pruefen(page).locator("code").filter({ hasText: new RegExp(`^${esc(hinten)}$`, "i") }).first()).toBeVisible();
});

Then("bietet der Abschnitt „Hinweise zur Ebene“ die Korrektur {string} an", async ({ page }, name: string) => {
  await abschnittOeffnen(page, "Hinweise zur Ebene");
  await expect(pruefen(page).getByRole("button", { name, exact: true })).toBeVisible();
});

When("ich im Abschnitt „Hinweise zur Ebene“ auf {string} klicke", async ({ page }, name: string) => {
  await abschnittOeffnen(page, "Hinweise zur Ebene");
  await pruefen(page).getByRole("button", { name, exact: true }).click();
});

Then("hat {string} die Füllung {string}", async ({ moqli, welt }, ebene: string, farbe: string) => {
  await expect.poll(async () => {
    const roh = await knotenRoh(moqli, welt.dateiId!, welt.ids[`ebene:${ebene}`]!);
    return roh.fills?.[0]?.color ? hex(roh.fills[0].color) : undefined;
  }, { timeout: 10_000 }).toBe(farbe.toLowerCase());
});

When("ich ⌘Z drücke", async ({ page }) => {
  // Fokus auf die Fläche, damit das Kürzel nicht in einem Eingabefeld landet
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ControlOrMeta+KeyZ");
});

// ---------- Sehen ----------

When("ich in der linken Werkzeugleiste unter „Sehen“ {string} wähle", async ({ page }, eintrag: string) => {
  await werkzeug(page, "Sehen").click();
  await page.getByRole("menuitemradio", { name: eintrag, exact: true }).click();
  await page.keyboard.press("Escape");
});

const sehfilter = (page: Page) => page.locator("canvas").evaluateAll((cs) => cs.map((c) => (c as HTMLElement).style.filter).filter(Boolean).join(" "));

Then("ist auf der Zeichenfläche der Filter {string} aktiv", async ({ page }, filter: string) => {
  await expect.poll(() => sehfilter(page)).toContain(`vision-${filter}`);
});

Then("ist „Sehen“ in der linken Werkzeugleiste als aktiv markiert", async ({ page }) => {
  await expect(werkzeug(page, "Sehen")).toHaveAttribute("aria-pressed", "true");
});

Then("ist auf der Zeichenfläche kein Sehfilter aktiv", async ({ page }) => {
  await expect.poll(() => sehfilter(page)).toBe("");
  await expect(werkzeug(page, "Sehen")).toHaveAttribute("aria-pressed", "false");
});

// ---------- Befundleiste ----------

const ausgewaehlt = (page: Page) => inspektor(page).getByRole("heading", { level: 2 }).innerText();
const merkeAuswahl = new WeakMap<Welt, string[]>();

Then("zeigt die Leiste „Befunde“ die Anzahl der „Ebenen mit Befunden“", async ({ page }) => {
  await expect(befundLeiste(page)).toContainText(/\d+\s*Ebenen mit Befunden/);
});

When("ich in der Leiste „Befunde“ auf „Nächster Befund“ klicke", async ({ page }) => {
  await befundLeiste(page).getByRole("button", { name: "Nächster Befund" }).click();
});

When("ich in der Leiste „Befunde“ auf „Vorheriger Befund“ klicke", async ({ page }) => {
  await befundLeiste(page).getByRole("button", { name: "Vorheriger Befund" }).click();
});

Then("zeigt die Leiste „Befunde“ den Zähler {string} und eine Ebene ist ausgewählt", async ({ page, welt }, zaehler: string) => {
  await expect(befundLeiste(page)).toContainText(new RegExp(`· ${esc(zaehler)}\\d+`));
  await expect(inspektor(page).getByRole("heading", { level: 2 })).toBeVisible();
  merkeAuswahl.set(welt, [await ausgewaehlt(page)]);
});

Then("zeigt die Leiste „Befunde“ den Zähler {string} und eine andere Ebene ist ausgewählt", async ({ page, welt }, zaehler: string) => {
  await expect(befundLeiste(page)).toContainText(new RegExp(`· ${esc(zaehler)}\\d+`));
  const erste = merkeAuswahl.get(welt)![0]!;
  await expect(inspektor(page).getByRole("heading", { level: 2 })).not.toHaveText(erste);
});

Then("zeigt die Leiste „Befunde“ den Zähler {string} und die erste Ebene ist wieder ausgewählt", async ({ page, welt }, zaehler: string) => {
  await expect(befundLeiste(page)).toContainText(new RegExp(`· ${esc(zaehler)}\\d+`));
  await expect(inspektorTitel(page, merkeAuswahl.get(welt)![0]!)).toBeVisible();
});

Then("zeigt der Inspektor den Abschnitt „Befunde dieser Ebene“", async ({ page }) => {
  await expect(pruefen(page).getByRole("button", { name: /^Befunde dieser Ebene \d+/ })).toBeVisible();
});

// ---------- Zielgröße ----------

Then("nennt der Abschnitt „Hinweise zur Ebene“ den Befund {string}", async ({ page }, text: string) => {
  expect(await abschnittText(page, "Hinweise zur Ebene")).toContain(text);
});

Then("ist {string} {int} × {int} Pixel groß", async ({ moqli, welt }, ebene: string, w: number, h: number) => {
  await expect.poll(async () => {
    const roh = await knotenRoh(moqli, welt.dateiId!, welt.ids[`ebene:${ebene}`]!);
    return `${roh.size.x} × ${roh.size.y}`;
  }, { timeout: 10_000 }).toBe(`${w} × ${h}`);
});

Then("nennt der Inspektor keinen Befund {string} mehr", async ({ page }, text: string) => {
  await expect(pruefen(page)).not.toContainText(text);
});

// ---------- Fokusreihenfolge ----------

When("ich im Inspektor den Abschnitt „Fokusreihenfolge“ öffne", async ({ page }) => {
  await abschnittOeffnen(page, "Fokusreihenfolge");
});

const fokusStopps = (page: Page) => pruefen(page).getByRole("listitem").filter({ has: page.getByRole("button", { name: / nach oben$/ }) });

async function fokusListe(page: Page) {
  const zeilen = await fokusStopps(page).all();
  return Promise.all(zeilen.map((z) => z.getByRole("button").first().innerText()));
}

Then("listet die Fokusreihenfolge {string} mit dem Hinweis {string}", async ({ page }, liste: string, hinweis: string) => {
  await expect(pruefen(page)).toContainText(hinweis);
  await expect.poll(() => fokusListe(page)).toEqual(liste.split(",").map((s) => s.trim()));
});

Then("listet die Fokusreihenfolge {string}", async ({ page }, liste: string) => {
  await expect.poll(() => fokusListe(page)).toEqual(liste.split(",").map((s) => s.trim()));
});

When("ich in der Fokusreihenfolge auf {string} klicke", async ({ page }, name: string) => {
  await pruefen(page).getByRole("button", { name, exact: true }).click();
});

When("ich in der Fokusreihenfolge auf „So festlegen“ klicke", async ({ page }) => {
  await pruefen(page).getByRole("button", { name: "So festlegen", exact: true }).click();
});

When("ich in der Fokusreihenfolge auf „Festlegung entfernen“ klicke", async ({ page }) => {
  await pruefen(page).getByRole("button", { name: "Festlegung entfernen", exact: true }).click();
});

Then("erscheint eine Meldung, die mit {string} beginnt", async ({ page }, text: string) => {
  await expect(page.getByText(new RegExp(`^${esc(text)}`)).first()).toBeVisible();
});

// ---------- Design-Linter ----------

When("ich im Inspektor den Abschnitt „Design-Linter“ öffne", async ({ page }) => {
  await abschnittOeffnen(page, "Design-Linter");
});

const linterGruppe = (page: Page, titel: string) => pruefen(page).getByRole("group").filter({ hasText: new RegExp(`^\\s*›?\\s*${esc(titel)}`) });
const linterEintrag = (page: Page, titel: string, ebene: string) =>
  linterGruppe(page, titel).getByRole("listitem").filter({ has: page.getByRole("button", { name: ebene, exact: true }) });

Then("steht im Design-Linter unter „Ohne Token“ ein Befund für {string}", async ({ page }, ebene: string) => {
  const gruppe = linterGruppe(page, "Ohne Token");
  await expect(gruppe).toBeVisible();
  if ((await gruppe.getAttribute("open")) === null) await gruppe.getByText("Ohne Token", { exact: true }).click();
  await expect(linterEintrag(page, "Ohne Token", ebene)).toBeVisible();
});

When("ich im Design-Linter bei {string} auf „Beheben“ klicke", async ({ page }, ebene: string) => {
  await linterEintrag(page, "Ohne Token", ebene).getByRole("button").filter({ hasText: /^Beheben/ }).click();
});

Then("ist die Füllung von {string} jetzt an die Variable {string} gebunden", async ({ moqli, welt }, ebene: string, variable: string) => {
  const r = await moqli.ok(moqli.q("get_dump", { fileId: welt.dateiId, nodeId: welt.ids[`ebene:${ebene}`], limit: 1 }));
  const id = Object.values(r.variables as Record<string, { id: string; name: string }>).find((v) => v.name === variable)?.id;
  expect(id, "Variable fehlt").toBeTruthy();
  await expect.poll(async () => JSON.stringify((await knotenRoh(moqli, welt.dateiId!, welt.ids[`ebene:${ebene}`]!)).fills), { timeout: 10_000 }).toContain(id!);
});

Then("steht im Design-Linter kein Befund mehr für {string}", async ({ page }, ebene: string) => {
  await expect(linterEintrag(page, "Ohne Token", ebene)).toHaveCount(0);
});

// ---------- Farbstudio ----------

When("ich in der linken Werkzeugleiste auf {string} klicke", async ({ page }, text: string) => {
  await werkzeug(page, text).click();
});

const farbstudio = (page: Page) => page.getByRole("region", { name: "Farbstudio" }).or(page.getByRole("dialog", { name: "Farbstudio" })).first();

When("ich im Farbstudio den Reiter {string} wähle", async ({ page }, reiter: string) => {
  await farbstudio(page).getByRole("tab", { name: reiter }).click();
});

Then("zeigt die Kontrastmatrix für {string} auf {string} das Verhältnis {string}", async ({ page }, vorne: string, hinten: string, wert: string) => {
  const tabelle = farbstudio(page).getByRole("table");
  const spalten = await tabelle.getByRole("row").first().getByRole("columnheader").allInnerTexts();
  const index = spalten.findIndex((s) => s.trim() === hinten);
  expect(index, `Spalte „${hinten}“`).toBeGreaterThan(0);
  const zeile = tabelle.getByRole("row").filter({ has: page.getByRole("rowheader", { name: vorne, exact: true }).or(page.getByRole("columnheader", { name: vorne, exact: true })) }).last();
  await expect(zeile.getByRole("cell").nth(index - 1)).toHaveText(wert);
});

Then("nennt der Hinweis über der Kontrastmatrix {string}", async ({ page }, text: string) => {
  await expect(farbstudio(page)).toContainText(new RegExp(`\\d+ ${esc(text)}`));
});

When("ich in der Kontrastmatrix „Nur Probleme“ anhake", async ({ page }) => {
  await farbstudio(page).getByRole("checkbox", { name: "Nur Probleme" }).check();
});

Then("zeigt die Kontrastmatrix die Zeilen {string} und nicht mehr {string}", async ({ page }, liste: string, weg: string) => {
  const kopf = (n: string) => farbstudio(page).getByRole("table").getByRole("rowgroup").last().getByRole("row").filter({ has: page.getByRole("rowheader", { name: n, exact: true }).or(page.getByRole("columnheader", { name: n, exact: true })) });
  for (const n of liste.split(",").map((s) => s.trim())) await expect(kopf(n)).toHaveCount(1);
  await expect(kopf(weg)).toHaveCount(0);
});

// ---------- Übersetzung ----------

When("ich im Abschnitt „Übersetzung“ die vorgeschlagenen Schlüssel festlege", async ({ page }) => {
  await abschnittOeffnen(page, "Übersetzung");
  await pruefen(page).getByRole("button", { name: /^Schlüssel festlegen/ }).click();
  await expect(pruefen(page)).toContainText(/(\d+) von \1 Texten mit festem Schlüssel/);
});

When("ich in der linken Werkzeugleiste unter „Sprache“ {string} wähle", async ({ page }, eintrag: string) => {
  await spracheKnopf(page).click();
  await page.getByRole("menuitem", { name: eintrag, exact: true }).click();
});

const uebersetzungen = (page: Page) => page.getByRole("region", { name: "Übersetzungen" }).or(page.getByRole("dialog", { name: "Übersetzungen" })).first();

When("ich in den Übersetzungen die Sprache {string} hinzufüge", async ({ page }, code: string) => {
  const sprachen = uebersetzungen(page).getByRole("region", { name: "Sprachen" });
  await sprachen.getByRole("combobox", { name: "Sprachcode" }).fill(code);
  await sprachen.getByRole("button", { name: "Sprache", exact: true }).first().click();
});

Then("steht in den Übersetzungen {string} als {string}", async ({ page }, code: string, rolle: string) => {
  const sprachen = uebersetzungen(page).getByRole("region", { name: "Sprachen" });
  await expect(sprachen.getByRole("listitem").filter({ hasText: new RegExp(`^${esc(code)}\\b`) })).toContainText(rolle);
});

When("ich in den Übersetzungen auf „Pseudo-Übersetzung“ klicke", async ({ page }) => {
  await uebersetzungen(page).getByRole("button", { name: "Pseudo-Übersetzung", exact: true }).click();
});

When("ich die Übersetzungen schließe", async ({ page }) => {
  await uebersetzungen(page).getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(uebersetzungen(page)).toHaveCount(0);
});

Then("zeigt die Sprachvorschau {string} mit den Sprachen {string}", async ({ page }, frame: string, liste: string) => {
  const gruppe = page.getByRole("group", { name: "Sprachen" });
  await expect(page.getByText("Sprachvorschau", { exact: true })).toBeVisible();
  await expect(gruppe.locator("xpath=..")).toContainText(frame);
  for (const s of liste.split(",").map((x) => x.trim())) await expect(gruppe.getByRole("checkbox", { name: s, exact: true })).toBeChecked();
});

// ---------- Breakpoints ----------

const breitenFeld = (page: Page) => page.getByRole("textbox", { name: "Breiten in Pixeln" });
const bpLeiste = (page: Page) => breitenFeld(page).locator("xpath=ancestor::div[1]");

Then("öffnet sich die Leiste „Breakpoints“ für {string}", async ({ page }, frame: string) => {
  await expect(breitenFeld(page)).toBeVisible();
  await expect(bpLeiste(page)).toContainText("Breakpoints");
  await expect(bpLeiste(page)).toContainText(frame);
});

When("ich in der Leiste „Breakpoints“ die Breiten {string} eintrage", async ({ page }, breiten: string) => {
  await breitenFeld(page).fill(breiten);
});

Then("zeigt die Breakpoint-Ansicht {string} in den Breiten {string}", async ({ page }, _frame: string, liste: string) => {
  for (const b of liste.split(",").map((s) => s.trim())) await expect(page.getByText(new RegExp(`^${b} × \\d+`)).first()).toBeVisible();
});

Then("meldet die Leiste „Breakpoints“ die Überläufe", async ({ page }) => {
  await expect(bpLeiste(page)).toContainText(/Keine Überläufe|\d+ Überl(a|ä)uf/);
});

When("ich in der Leiste „Breakpoints“ auf „Schließen“ klicke", async ({ page }) => {
  await bpLeiste(page).getByRole("button", { name: "Schließen", exact: true }).click();
});

Then("ist die Breakpoint-Ansicht beendet", async ({ page }) => {
  await expect(breitenFeld(page)).toHaveCount(0);
});

// ---------- Linter über die Schnittstelle ----------

const linterErgebnis = new WeakMap<Welt, { rule: string; name: string; message: string; fixes?: { label: string }[] }[]>();

When("ich die Datei über die Schnittstelle prüfen lasse", async ({ moqli, welt }) => {
  const r = await moqli.ok((moqli as MoqliApi).q("lint_file", { fileId: welt.dateiId }));
  linterErgebnis.set(welt, r.issues);
});

const befund = (welt: Welt, ebene: string, regel: string) => linterErgebnis.get(welt)!.find((i) => i.name === ebene && i.rule === regel);

Then("meldet der Linter für {string} die Regel {string} mit {string}", async ({ welt }, ebene: string, regel: string, text: string) => {
  const b = befund(welt, ebene, regel);
  expect(b, JSON.stringify(linterErgebnis.get(welt))).toBeTruthy();
  expect(b!.message).toContain(text);
  welt.ids["linter:letzte"] = `${ebene}|${regel}`;
});

Then("bietet er dafür die Korrektur {string} an", async ({ welt }, label: string) => {
  const [ebene, regel] = welt.ids["linter:letzte"]!.split("|") as [string, string];
  expect(befund(welt, ebene, regel)!.fixes?.map((f) => f.label)).toContain(label);
});
