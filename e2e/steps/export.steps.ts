/**
 * Schritte für den Bereich Export (features/15-export): Abschnitt „Export“ im Inspektor, „Datei exportieren“ (⇧⌘E),
 * Kopieren als PNG/SVG, .moqli-Export im Dateibrowser und die Exportsperre für Betrachter.
 * Heruntergeladene Dateien werden geprüft (Name, Format, Pixelmaße, ZIP-Inhalt) – siehe support/dateien.ts.
 */
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { expect, Given, test, Then, When, type Welt } from "./fixtures.ts";
import { abschnittOeffnen, dateiOeffnen, ebenenEintrag, ebeneWaehlen, inspektor, knotenRoh, neueDateiImProjekt } from "../support/devexport.ts";
import { bildMasse, entpacken, formatVon, herunterladen, heruntergeladen as geladen, pdfSeite, svgMasse } from "../support/dateien.ts";
import { BASE_URL, PASSWORT } from "../support/konto.ts";

const letzte = (welt: Welt) => { const g = geladen.get(welt); expect(g, "keine Datei heruntergeladen").toBeTruthy(); return g!; };

const exportAbschnitt = (page: Page) => inspektor(page).locator(".fold").filter({ has: page.getByRole("button", { name: /^Export\b/ }) }).first();
const exportZeilen = (page: Page) => inspektor(page).getByRole("textbox", { name: "Größe (z. B. 2x, 512w, 320h)" });

// ---------- Testdaten ----------

Given("eine Datei mit der Seite {string} und dem Frame {string} mit Export {string}", async ({ moqli, welt }, seite: string, frame: string, exp: string) => {
  const f = await neueDateiImProjekt(moqli, welt, "Export");
  await moqli.aendern(f.id, [
    { op: "updatePage", id: f.seite, name: seite },
    { op: "create", ref: "f", type: "frame", parent: f.seite, props: { name: frame, x: 0, y: 0, width: 200, height: 100, fill: "#3366ff", exportSettings: [exportEinstellung(exp)] } },
  ]);
});

Given("in der Datei die Seite {string} mit dem Frame {string} mit Export {string}", async ({ moqli, welt }, seite: string, frame: string, exp: string) => {
  await moqli.aendern(welt.dateiId!, [
    { op: "page", ref: "p", name: seite },
    { op: "create", ref: "f", type: "frame", parent: "$p", props: { name: frame, x: 0, y: 0, width: 200, height: 100, fill: "#33aa66", exportSettings: [exportEinstellung(exp)] } },
  ]);
});

function exportEinstellung(text: string) {
  const m = /^(\d+(?:\.\d+)?)x (PNG|JPG|WEBP|SVG|PDF)$/i.exec(text);
  if (!m) throw new Error(`Export-Angabe „${text}“ nicht verstanden`);
  return { format: m[2]!.toLowerCase(), constraint: { type: "scale", value: Number(m[1]) }, suffix: "" };
}

Given("eine Datei mit dem Frame {string} mit Schlagschatten", async ({ moqli, welt }, name: string) => {
  const f = await neueDateiImProjekt(moqli, welt, name);
  const refs = await moqli.aendern(f.id, [{ op: "create", ref: "f", type: "frame", parent: f.seite, props: { name, x: 40, y: 40, width: 160, height: 100, fill: "#ffffff", cornerRadius: 12, shadow: { x: 0, y: 4, blur: 12, spread: 0, color: "#00000040" } } }]);
  welt.ids[`frame:${name}`] = refs["f"]!;
});

// ---------- Abschnitt „Export“ ----------

When("ich im Abschnitt „Export“ eine Export-Einstellung hinzufüge", async ({ page }) => {
  await abschnittOeffnen(page, "Export");
  const vorher = await exportZeilen(page).count();
  await inspektor(page).getByRole("button", { name: "Export-Einstellung hinzufügen" }).click();
  await expect(exportZeilen(page)).toHaveCount(vorher + 1);
});

When("ich im Abschnitt „Export“ die Größe {string} eintrage", async ({ page }, groesse: string) => {
  // Die neue Zeile wird nach dem Hinzufügen einmal neu gezeichnet (Bestätigung aus dem gemeinsamen Dokument);
  // eine Eingabe in genau diesem Moment geht verloren – Menschen tippen nicht so schnell, daher bei Bedarf wiederholen.
  await expect(async () => {
    const feld = exportZeilen(page).last();
    await feld.fill(groesse);
    await feld.press("Enter");
    await expect(exportZeilen(page).last()).toHaveValue(groesse, { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
});

When("ich im Abschnitt „Export“ das Format {string} wähle", async ({ page }, format: string) => {
  await inspektor(page).getByRole("combobox", { name: "Format" }).last().selectOption({ label: format });
});

When("ich im Abschnitt „Export“ die Ebene exportiere", async ({ page, welt }) => {
  const knopf = inspektor(page).getByRole("button", { name: / exportieren$/ }).first();
  geladen.set(welt, await herunterladen(page, () => knopf.click()));
});

Then("ist der Abschnitt „Export“ leer und bietet „Export-Einstellung hinzufügen“ an", async ({ page }) => {
  await abschnittOeffnen(page, "Export");
  await expect(inspektor(page).getByRole("button", { name: "Export-Einstellung hinzufügen" })).toBeVisible();
  await expect(exportZeilen(page)).toHaveCount(0);
  await expect(inspektor(page).getByText("Mit „+“ eine Export-Einstellung hinzufügen.")).toBeVisible();
});

Then("steht im Abschnitt „Export“ eine Einstellung mit Größe {string} und Format {string}", async ({ page }, groesse: string, format: string) => {
  await abschnittOeffnen(page, "Export");
  await expect(exportZeilen(page).first()).toHaveValue(groesse);
  const auswahl = inspektor(page).getByRole("combobox", { name: "Format" }).first();
  await expect(auswahl.locator("option:checked")).toHaveText(format);
});

Then("steht im Abschnitt „Export“ eine zweite Zeile mit Größe {string} und Suffix {string}", async ({ page }, groesse: string, suffix: string) => {
  await expect(exportZeilen(page)).toHaveCount(2);
  await expect(exportZeilen(page).nth(1)).toHaveValue(groesse);
  await expect(inspektor(page).getByRole("textbox", { name: "Suffix" }).nth(1)).toHaveValue(suffix);
});

Then("lautet die Zusammenfassung des Abschnitts „Export“ {string}", async ({ page }, text: string) => {
  await expect(inspektor(page).getByRole("button", { name: `Export ${text}` })).toBeVisible();
});

Then("hat der Frame {string} die gespeicherte Export-Einstellung {string}", async ({ moqli, welt }, frame: string, text: string) => {
  const soll = exportEinstellung(text);
  await expect.poll(async () => {
    const es = (await knotenRoh(moqli, welt.dateiId!, welt.ids[`frame:${frame}`]!)).exportSettings;
    return es?.map((e: { format: string; constraint: { value: number } }) => `${e.constraint.value}x ${e.format}`).join(", ");
  }, { timeout: 15_000 }).toBe(`${soll.constraint.value}x ${soll.format}`);
});

Then("steht im Abschnitt „Export“ der Hinweis {string}", async ({ page }, text: string) => {
  await expect(inspektor(page).getByText(text, { exact: true })).toBeVisible();
});

Then("steht im Abschnitt „Export“ ein Hinweis, der mit {string} beginnt", async ({ page }, text: string) => {
  await expect(inspektor(page).getByText(new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`))).toBeVisible();
});

// ---------- Heruntergeladene Dateien ----------

Then("lädt der Browser die exportierte Datei {string} herunter", async ({ welt }, name: string) => {
  expect(letzte(welt).name).toBe(name);
});

Then("ist das Bild {int} × {int} Pixel groß", async ({ welt }, b: number, h: number) => {
  const m = bildMasse(letzte(welt).daten);
  expect([m.breite, m.hoehe]).toEqual([b, h]);
});

Then("ist die Datei im Format {string} {int} × {int} groß", async ({ welt }, format: string, b: number, h: number) => {
  const d = letzte(welt).daten;
  const f = format.toLowerCase();
  expect(formatVon(d)).toBe(f);
  if (f === "svg") expect(svgMasse(d)).toEqual({ breite: b, hoehe: h });
  else if (f === "pdf") { const s = pdfSeite(d); expect(s.breite / s.hoehe).toBeCloseTo(b / h, 2); }
  else {
    const m = bildMasse(d);
    expect([m.breite, m.hoehe]).toEqual([b, h]);
    if (f === "jpg") expect(m.alpha).toBe(false);
  }
});

Then("lädt der Browser eine ZIP-Datei herunter, deren Name auf {string} endet", async ({ welt }, ende: string) => {
  expect(letzte(welt).name.endsWith(ende), letzte(welt).name).toBe(true);
});

Then("enthält das ZIP {string} mit {int} × {int} und {string} mit {int} × {int} Pixeln", async ({ welt }, a: string, ab: number, ah: number, b: string, bb: number, bh: number) => {
  const inhalt = entpacken(letzte(welt).daten);
  expect(Object.keys(inhalt).sort()).toEqual([a, b].sort());
  expect(bildMasse(inhalt[a]!)).toMatchObject({ breite: ab, hoehe: ah });
  expect(bildMasse(inhalt[b]!)).toMatchObject({ breite: bb, hoehe: bh });
});

Then("lädt der Browser eine Datei mit der Endung {string} herunter", async ({ welt }, endung: string) => {
  expect(letzte(welt).name.endsWith(endung), letzte(welt).name).toBe(true);
});

// ---------- Datei exportieren (⇧⌘E) ----------

// „Datei exportieren“ ist ein andockbares Fenster: als Bereich neben der Fläche oder als Dialog
const fenster = (page: Page, name: string) => page.getByRole("dialog", { name }).or(page.getByRole("region", { name })).first();
const exportDialog = (page: Page) => fenster(page, "Datei exportieren");

When("ich ⇧⌘E drücke", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+Shift+KeyE");
});

When("ich im Hauptmenü unter {string} den Eintrag {string} wähle", async ({ page }, menue: string, eintrag: string) => {
  await page.getByRole("button", { name: "Hauptmenü" }).click();
  await page.getByRole("menuitem", { name: menue, exact: true }).click();
  await page.getByRole("menuitem", { name: new RegExp(`^${eintrag}`) }).click();
});

Then("öffnet sich der Dialog {string}", async ({ page }, titel: string) => {
  await expect(fenster(page, titel)).toBeVisible();
});

Then("listet er unter {string} {string} mit {string} und unter {string} {string} mit {string}", async ({ page }, s1: string, e1: string, x1: string, s2: string, e2: string, x2: string) => {
  const d = exportDialog(page);
  for (const [s, e, x] of [[s1, e1, x1], [s2, e2, x2]] as const) {
    const teil = d.locator("section").filter({ has: page.getByRole("checkbox", { name: s }) });
    await expect(teil.getByRole("checkbox", { name: e, exact: true })).toBeChecked();
    await expect(teil).toContainText(x);
  }
});

Then("heißt die Schaltfläche im Dialog {string}", async ({ page }, name: string) => {
  await expect(exportDialog(page).getByRole("button", { name, exact: true })).toBeVisible();
});

When("ich im Dialog „Datei exportieren“ das Kästchen bei {string} abwähle", async ({ page }, ebene: string) => {
  await exportDialog(page).getByRole("checkbox", { name: ebene, exact: true }).uncheck();
});

When("ich im Dialog „Datei exportieren“ das Kästchen bei {string} wieder anwähle", async ({ page }, ebene: string) => {
  await exportDialog(page).getByRole("checkbox", { name: ebene, exact: true }).check();
});

When("ich im Dialog „Datei exportieren“ auf {string} klicke", async ({ page, welt }, name: string) => {
  geladen.set(welt, await herunterladen(page, () => exportDialog(page).getByRole("button", { name, exact: true }).click()));
});

Then("lädt der Browser ein ZIP mit je einem Ordner pro Seite herunter", async ({ welt }) => {
  const g = letzte(welt);
  expect(g.name).toMatch(/\.zip$/);
  const ordner = [...new Set(Object.keys(entpacken(g.daten)).map((k) => k.split("/")[0]))].sort();
  expect(ordner).toEqual(["Seite 1", "Seite 2"]);
});

Then("zeigt der Dialog „Datei exportieren“ {string}", async ({ page }, text: string) => {
  await expect(exportDialog(page).getByText(text).first()).toBeVisible();
});

// ---------- Kopieren als Bild ----------

When("ich ⇧⌘C drücke", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.keyboard.press("ControlOrMeta+Shift+KeyC");
});

Then("liegt in der Zwischenablage ein PNG der Karte in doppelter Auflösung", async ({ page, welt, moqli }) => {
  const groesse = await page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    const blob = await items[0]!.getType("image/png");
    const bmp = await createImageBitmap(blob);
    return [bmp.width, bmp.height];
  });
  const n = await moqli.ok(moqli.q("get_node", { fileId: welt.dateiId, nodeId: welt.ids["frame:Karte"] }));
  const w = n.size?.x ?? n.width ?? n.node?.width, h = n.size?.y ?? n.height ?? n.node?.height;
  expect(groesse).toEqual([w * 2, h * 2]);
});

When("ich in der Ebenenliste mit rechts auf {string} klicke und {string} › {string} wähle", async ({ page, context }, ebene: string, menue: string, eintrag: string) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await ebenenEintrag(page, ebene).click({ button: "right" });
  await page.getByRole("menuitem", { name: menue, exact: true }).click();
  await page.getByRole("menuitem", { name: new RegExp(`^${eintrag}`) }).click();
});

Then("enthält die Zwischenablage Text, der mit {string} beginnt", async ({ page }, anfang: string) => {
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`^\\s*(<\\?xml[^>]*>\\s*)?${anfang}`));
});

// ---------- .moqli-Export im Dateibrowser ----------

Given("ich habe das Projekt der Datei im Dateibrowser geöffnet", async ({ page, welt }) => {
  await page.goto(`/project/${welt.projektId}`);
  await expect(page.getByRole("listbox", { name: "Dateien" })).toBeVisible();
});

const dateiName = async (welt: Welt, moqli: { ok(p: Promise<unknown>): Promise<any>; get(p: string): Promise<any> }) => (await moqli.ok(moqli.get(`/api/files/${welt.dateiId}`))).name as string;

When("ich mit rechts auf die Dateikarte der Datei klicke und {string} › {string} wähle", async ({ page, welt, moqli }, menue: string, eintrag: string) => {
  const name = await dateiName(welt, moqli);
  await page.getByRole("listbox", { name: "Dateien" }).getByRole("option", { name, exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: menue, exact: true }).click();
  geladen.set(welt, await herunterladen(page, () => page.getByRole("menuitem", { name: eintrag, exact: true }).click()));
});

When("ich die heruntergeladene Datei über „Importieren“ in das Projekt hochlade", async ({ page, welt }) => {
  const g = letzte(welt);
  const [wahl] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Importieren" }).click()]);
  await wahl.setFiles({ name: g.name, mimeType: "application/zip", buffer: g.daten });
  // eine einzelne Datei öffnet sich nach dem Import von selbst
  await page.waitForURL(/\/file\//, { timeout: 30_000 });
  welt.ids["datei:importiert"] = /\/file\/([^/?]+)/.exec(page.url())![1]!;
});

Then("entsteht eine neue Datei mit denselben Seiten und Ebenen wie die exportierte", async ({ moqli, welt }) => {
  const neu = welt.ids["datei:importiert"]!;
  expect(neu).not.toBe(welt.dateiId);
  const umriss = async (id: string) => {
    const r = await moqli.ok(moqli.q("get_file_outline", { fileId: id }));
    return JSON.stringify(r.pages ?? r, (k, v) => (k === "id" || k === "fileId" ? undefined : v));
  };
  expect(await umriss(neu)).toBe(await umriss(welt.dateiId!));
});

// ---------- Exportsperre für Betrachter ----------

const sitzungen = new WeakMap<Welt, { ctx: BrowserContext; page: Page }>();
const { After } = createBdd(test);
// zweite Browsersitzung nach dem Szenario schließen (nicht über welt.personen: deren dispose() auf ctx.request
// lässt die nächste Szenario-Schnittstelle im selben Worker scheitern)
After(async ({ welt }) => { await sitzungen.get(welt)?.ctx.close(); });

Given("die Person {string} hat auf die Datei das Recht „Ansehen“", async ({ moqli, welt }, email: string) => {
  const adresse = email.replace("{lauf}", welt.lauf);
  const orgId = await moqli.orgId();
  const p = await moqli.ok(moqli.post(`/api/orgs/${orgId}/members`, { email: adresse, name: "Betrachtung", role: "guest", password: PASSWORT }));
  await moqli.ok(moqli.put(`/api/files/${welt.dateiId}/grants`, { grants: [{ subjectType: "user", subjectId: p.id, role: "viewer" }] }));
  welt.ids[`person:${email}`] = adresse;
});

When("ich den Teilen-Dialog öffne", async ({ page }) => {
  await page.getByRole("button", { name: "Teilen", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

When("ich den Schalter {string} ausschalte", async ({ page }, name: string) => {
  const s = page.getByRole("dialog").getByRole("switch", { name });
  await expect(s).toBeChecked();
  await s.click();
  await expect(s).not.toBeChecked();
});

When("ich den Schalter {string} wieder einschalte", async ({ page }, name: string) => {
  const s = page.getByRole("dialog").getByRole("switch", { name });
  await s.click();
  await expect(s).toBeChecked();
});

async function zweiteSitzung(browser: Browser, welt: Welt, email: string) {
  const vorhanden = sitzungen.get(welt);
  if (vorhanden) return vorhanden;
  const ctx = await browser.newContext({ baseURL: BASE_URL, locale: "de-DE", viewport: { width: 1600, height: 900 } });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
  const r = await ctx.request.post("/api/auth/login", { data: { email: welt.ids[`person:${email}`], password: PASSWORT } });
  expect(r.status(), await r.text()).toBe(200);
  const s = { ctx, page: await ctx.newPage() };
  sitzungen.set(welt, s);
  return s;
}

When("{string} die Datei öffnet und {string} auswählt", async ({ browser, welt }, email: string, ebene: string) => {
  const { page } = await zweiteSitzung(browser, welt, email);
  await dateiOeffnen(page, welt.dateiId!);
  await ebeneWaehlen(page, ebene);
});

Then("ist für {string} im Hauptmenü unter {string} der Eintrag {string} gesperrt", async ({ browser, welt }, email: string, menue: string, eintrag: string) => {
  const { page } = await zweiteSitzung(browser, welt, email);
  await page.getByRole("button", { name: "Hauptmenü" }).click();
  await page.getByRole("menuitem", { name: menue, exact: true }).click();
  await expect(page.getByRole("menuitem", { name: new RegExp(`^${eintrag}`) })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
});

Then("erzeugt ⇧⌘C für {string} keine Meldung {string}", async ({ browser, welt }, email: string, text: string) => {
  const { page } = await zweiteSitzung(browser, welt, email);
  await page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem").first().click();
  await page.keyboard.press("ControlOrMeta+Shift+KeyC");
  // kurze Gegenprobe: die Erfolgsmeldung käme sofort
  await expect(page.getByText(text)).toHaveCount(0, { timeout: 3_000 });
});

Then("verweigert der Server {string} den Export der Design-Tokens", async ({ browser, welt }, email: string) => {
  const { ctx } = await zweiteSitzung(browser, welt, email);
  const r = await ctx.request.get(`/api/files/${welt.dateiId}/tokens?format=css`);
  expect(r.status(), await r.text()).toBe(403);
});
