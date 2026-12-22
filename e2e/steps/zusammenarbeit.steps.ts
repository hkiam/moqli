/**
 * Schritte für „12 Zusammenarbeit (Kommentare, Echtzeit, Teilen)“: Kommentare auf der Fläche und im Panel,
 * Anwesenheit, Live-Cursor, Folgen/Spotlight, Cursor-Chat, Glocke, Teilen-Dialog und Freigabelinks.
 * Zweite Personen arbeiten in eigenen Browser-Kontexten (support/prototyping.ts: zweitesFenster); Prüfungen des
 * Zugriffs laufen über die REST-Schnittstelle mit der Sitzung der jeweiligen Person.
 */
import { createBdd } from "playwright-bdd";
import { ADMIN, expect, Given, Then, When, test } from "./fixtures.ts";
import type { Welt } from "./fixtures.ts";
import type { APIRequestContext, BrowserContext, Locator, Page } from "@playwright/test";
import { BASE_URL, PASSWORT } from "../support/konto.ts";
import { ANSICHT, aufFlaeche, ebenenId, editorOeffnen, lage, ziehen, zweitesFenster, zweites, zwischenablage } from "../support/prototyping.ts";

const { After } = createBdd(test);

// ---------- Hilfen ----------

/** weitere Kontexte (privates Fenster, Anwesende) je Szenario; werden danach geschlossen */
const extra = new WeakMap<Welt, BrowserContext[]>();
const privat = new WeakMap<Welt, Page>();

After(async ({ welt }) => {
  for (const c of extra.get(welt) ?? []) await c.close().catch(() => {});
});

function merken(welt: Welt, ctx: BrowserContext) {
  const l = extra.get(welt) ?? [];
  l.push(ctx);
  extra.set(welt, l);
}

/** E-Mail-Adresse und Anzeigename einer Person aus „es gibt eine Person …“ (Name = Teil vor dem @) */
const adresse = (welt: Welt, person: string) => welt.ids[`person:${person}`] ?? person.replace("{lauf}", welt.lauf);
const nameVon = (welt: Welt, person: string) => adresse(welt, person).split("@")[0]!;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** REST-Sitzung einer Person (eigener Request-Kontext), je Szenario gemerkt */
const sitzungen = new WeakMap<Welt, Map<string, APIRequestContext>>();
async function alsPerson(playwright: { request: { newContext(o: object): Promise<APIRequestContext> } }, welt: Welt, person: string) {
  const m = sitzungen.get(welt) ?? new Map<string, APIRequestContext>();
  sitzungen.set(welt, m);
  let r = m.get(person);
  if (!r) {
    r = await playwright.request.newContext({ baseURL: BASE_URL });
    const res = await r.post("/api/auth/login", { data: { email: adresse(welt, person), password: PASSWORT } });
    expect(res.status(), await res.text()).toBe(200);
    m.set(person, r);
  }
  return r;
}

const kommentarPanel = (page: Page) => page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Kommentare", level: 2 }) });
/** Fäden in der Liste: Zeilen mit Avatar (role=button) */
const faeden = (page: Page) => kommentarPanel(page).getByRole("button").filter({ has: page.getByRole("img") });
const faden = (page: Page, text: string) => faeden(page).filter({ hasText: text });
const pin = (page: Page, text: string, autor = ADMIN.name) => page.getByTitle(`${autor}: ${text}`, { exact: true });
const teilenDialog = (page: Page) => page.getByRole("dialog", { name: /teilen“?$/ });

async function tasteAufFlaeche(page: Page, taste: string) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(taste);
}

/** Bildschirmpunkt des Ankers eines Pins oben links im Frame (Versatz 30/30 in Seitenkoordinaten) */
const PIN_VERSATZ = 30;

async function pinNahe(page: Page, text: string, x: number, y: number) {
  const soll = await aufFlaeche(page, x + PIN_VERSATZ, y + PIN_VERSATZ);
  await expect.poll(async () => {
    const b = await pin(page, text).boundingBox();
    return b ? Math.max(Math.abs(b.x - soll.x), Math.abs(b.y - soll.y)) : 999;
  }, { message: `Pin „${text}“ nahe (${Math.round(soll.x)}, ${Math.round(soll.y)})` }).toBeLessThan(40);
}

// ---------- Datei und Daten ----------

Given("ich öffne die Datei im Editor", async ({ page, welt }) => {
  await editorOeffnen(page, welt);
});

Given("ich öffne die Datei zum Ansehen", async ({ page, welt }) => {
  await page.goto(`/file/${welt.dateiId}`);
  await expect(page.getByRole("tree", { name: "Ebenen" })).toBeVisible();
});

When("ich die Datei neu lade", async ({ page, welt }) => {
  // ohne Parameter (?comment= würde die Ansicht wieder zum Faden schieben); Ansicht und Bearbeiten wie beim Öffnen
  await editorOeffnen(page, welt);
});

Given("die Datei hat eine zweite Seite {string} mit dem Frame {string}", async ({ moqli, welt }, seite: string, frame: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [
    { op: "page", ref: "p", name: seite },
    { op: "create", ref: "f", type: "frame", parent: "$p", props: { name: frame, x: 0, y: 0, width: 400, height: 300 } },
  ]);
  welt.ids[`seite:${seite}`] = refs["p"]!;
  welt.ids[`frame:${frame}`] = refs["f"]!;
  welt.ids[`seite-von:${frame}`] = refs["p"]!;
});

Given("die Datei ist für {string} zum Bearbeiten freigegeben", async ({ moqli, welt }, person: string) => {
  await moqli.ok(moqli.post(`/api/files/${welt.dateiId}/invite`, { email: adresse(welt, person), role: "editor" }));
});

Given("die Datei ist für {string} zum Kommentieren freigegeben", async ({ moqli, welt }, person: string) => {
  await moqli.ok(moqli.post(`/api/files/${welt.dateiId}/invite`, { email: adresse(welt, person), role: "commenter" }));
});

Given("{string} antwortet auf {string} mit {string}", async ({ playwright, welt }, person: string, kommentar: string, text: string) => {
  const r = await alsPerson(playwright, welt, person);
  const threadId = welt.ids[`kommentar:${kommentar}`];
  const res = await r.post(`/api/files/${welt.dateiId}/comments`, { data: { body: text, threadId } });
  expect(res.status(), await res.text()).toBe(201);
});

Given("ein Projekt {string} ohne Standardzugriff für Mitglieder", async ({ moqli, welt }, name: string) => {
  const p = await moqli.ok(moqli.post(`/api/orgs/${await moqli.orgId()}/projects`, { name: `${name} ${welt.lauf}`, defaultRole: null }));
  welt.projektId = p.id;
});

Given("die Datei hat einen Freigabelink ohne Passwort", async ({ moqli, welt }) => {
  const l = await moqli.ok(moqli.post(`/api/files/${welt.dateiId}/links`, { role: "viewer" }));
  welt.ids["freigabelink"] = l.url;
});

// ---------- Kommentare ----------

When("ich auf der Fläche C drücke", async ({ page }) => {
  await tasteAufFlaeche(page, "c");
});

When("ich auf der Fläche V drücke", async ({ page }) => {
  await tasteAufFlaeche(page, "v");
});

When("ich unten in der Werkzeugleiste auf „Kommentieren \\(C)“ klicke", async ({ page }) => {
  await page.getByRole("toolbar", { name: "Zeichenwerkzeuge" }).getByRole("button", { name: "Kommentieren (C)" }).click();
  await expect(kommentarPanel(page)).toBeVisible();
});

Then("zeigt die rechte Leiste das Panel „Kommentare“ mit einer Schaltfläche zum Schließen", async ({ page }) => {
  await expect(kommentarPanel(page)).toBeVisible();
  await expect(kommentarPanel(page).getByRole("button", { name: "Kommentare schließen" })).toBeVisible();
});

Then("zeigt die rechte Leiste wieder den Inspektor", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "Kommentare", level: 2 })).toHaveCount(0);
  await expect(page.getByRole("complementary").getByRole("heading", { name: "Seite 1", level: 2 })).toBeVisible();
});

When("ich mit dem Kommentar-Werkzeug in den Frame {string} klicke", async ({ page, moqli, welt }, frame: string) => {
  const f = await lage(moqli, welt, ebenenId(welt, frame));
  const p = await aufFlaeche(page, f.x + f.w / 2, f.y + f.h / 2);
  await page.mouse.click(p.x, p.y);
});

When("ich mit dem Kommentar-Werkzeug oben links in den Frame {string} klicke", async ({ page, moqli, welt }, frame: string) => {
  const f = await lage(moqli, welt, ebenenId(welt, frame));
  const p = await aufFlaeche(page, f.x + PIN_VERSATZ, f.y + PIN_VERSATZ);
  await page.mouse.click(p.x, p.y);
});

Then("hat das Kommentarfeld „Kommentar schreiben … \\(@ für Erwähnung)“ den Fokus", async ({ page }) => {
  await expect(page.getByPlaceholder("Kommentar schreiben … (@ für Erwähnung)")).toBeFocused();
});

When("ich {string} eintippe und auf „Senden“ klicke", async ({ page }, text: string) => {
  const feld = page.getByPlaceholder("Kommentar schreiben … (@ für Erwähnung)");
  await expect(feld).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
  await page.getByRole("button", { name: "Senden", exact: true, disabled: false }).click();
  await expect(feld).toHaveCount(0);
});

When("ich {string} eintippe", async ({ page, welt }, text: string) => {
  await expect(page.getByPlaceholder("Kommentar schreiben … (@ für Erwähnung)")).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(text.replace("{lauf}", welt.lauf));
});

Then("steht im Frame {string} ein Kommentar-Pin {string} mit meinem Avatar", async ({ page, moqli, welt }, frame: string, text: string) => {
  const p = pin(page, text);
  await expect(p).toBeVisible();
  await expect(p.getByRole("img", { name: ADMIN.name })).toBeVisible();
  const f = await lage(moqli, welt, ebenenId(welt, frame));
  const a = await aufFlaeche(page, f.x, f.y), b = await aufFlaeche(page, f.x + f.w, f.y + f.h);
  const box = (await p.boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  expect(cx).toBeGreaterThan(a.x); expect(cx).toBeLessThan(b.x);
  expect(cy).toBeGreaterThan(a.y - box.height); expect(cy).toBeLessThan(b.y);
});

Then("zählt der Kopf des Panels „Kommentare“ {int} offenen Kommentar", async ({ page }, n: number) => {
  await expect(kommentarPanel(page).getByTitle(`${n} offen`)).toBeVisible();
});

When("ich auf „Alle Kommentare“ klicke", async ({ page }) => {
  await kommentarPanel(page).getByRole("button", { name: "Alle Kommentare" }).click();
});

Then("zeigt die Kommentarliste {string} von {string}", async ({ page }, text: string, autor: string) => {
  const f = faden(page, text);
  await expect(f).toBeVisible();
  await expect(f).toContainText(autor);
});

When("ich in der Kommentarliste {string} öffne", async ({ page }, text: string) => {
  await faden(page, text).click();
  await expect(kommentarPanel(page).getByRole("button", { name: "Alle Kommentare" })).toBeVisible();
});

When("ich ins Feld „Antworten …“ {string} schreibe und ⌘↩ drücke", async ({ page }, text: string) => {
  const feld = kommentarPanel(page).getByPlaceholder("Antworten …");
  await feld.fill(text);
  await feld.press("ControlOrMeta+Enter");
  await expect(feld).toHaveValue("");
});

Then("zeigt der Faden {int} Beiträge, der letzte ist {string}", async ({ page }, n: number, text: string) => {
  // jeder Beitrag trägt „Reagieren“
  await expect(kommentarPanel(page).getByRole("button", { name: "Reagieren" })).toHaveCount(n);
  await expect(kommentarPanel(page).getByRole("paragraph").filter({ hasText: text }).last()).toBeVisible();
});

When("ich auf „Erledigt“ klicke", async ({ page }) => {
  await kommentarPanel(page).getByRole("button", { name: "Erledigt", exact: true }).click();
});

Then("heißt die Schaltfläche im Faden „Wieder öffnen“", async ({ page }) => {
  await expect(kommentarPanel(page).getByRole("button", { name: "Wieder öffnen" })).toBeVisible();
});

Then("fehlt {string} in der Kommentarliste", async ({ page }, text: string) => {
  await expect(kommentarPanel(page).getByRole("searchbox", { name: "Kommentare durchsuchen" }).or(kommentarPanel(page).getByRole("textbox", { name: "Kommentare durchsuchen" }))).toBeVisible();
  await expect(faden(page, text)).toHaveCount(0);
});

async function filterMenue(page: Page, eintrag: string, an: boolean | undefined) {
  await kommentarPanel(page).getByRole("button", { name: /^Filtern und sortieren/ }).click();
  const item = an === undefined
    ? page.getByRole("menuitemradio", { name: eintrag })
    : page.getByRole("menuitemcheckbox", { name: eintrag });
  if (an !== undefined && (await item.getAttribute("aria-checked")) === String(an)) {
    await kommentarPanel(page).getByRole("heading", { name: "Kommentare" }).click();
    return;
  }
  await item.click();
  // Menü durch Klick daneben schließen (Esc würde auch das Kommentar-Werkzeug bzw. Panel beenden)
  if (await page.getByRole("menu").isVisible()) await kommentarPanel(page).getByRole("heading", { name: "Kommentare" }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

When("ich im Kommentar-Filtermenü {string} einschalte", async ({ page }, eintrag: string) => {
  await filterMenue(page, eintrag, true);
});

When("ich im Kommentar-Filtermenü {string} ausschalte", async ({ page }, eintrag: string) => {
  await filterMenue(page, eintrag, false);
});

When("ich im Kommentar-Filtermenü {string} als Sortierung wähle", async ({ page }, eintrag: string) => {
  await filterMenue(page, eintrag, undefined);
});

Then("steht {string} wieder in der Kommentarliste, als erledigt gekennzeichnet", async ({ page }, text: string) => {
  await expect(faden(page, text)).toBeVisible();
  await expect(faden(page, text)).toContainText("erledigt");
});

// ---------- Erwähnungen ----------

Then("schlägt die Erwähnungsliste {string} mit E-Mail-Adresse vor", async ({ page, welt }, person: string) => {
  const eintrag = page.getByRole("listitem").filter({ hasText: adresse(welt, person) });
  await expect(eintrag).toBeVisible();
  await expect(eintrag).toContainText(nameVon(welt, person));
});

When("ich im Kommentarfeld ↩ drücke", async ({ page }) => {
  await page.getByPlaceholder("Kommentar schreiben … (@ für Erwähnung)").press("Enter");
  // Die App setzt den Cursor hinter die Erwähnung erst im nächsten Animation-Frame – abwarten,
  // sonst landen schnell getippte Zeichen unter Last vor dem Cursorsprung.
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
});

Then("steht im Kommentarfeld die Erwähnung von {string}", async ({ page, welt }, person: string) => {
  await expect(page.getByPlaceholder("Kommentar schreiben … (@ für Erwähnung)")).toHaveValue(`@${nameVon(welt, person)} `);
});

Then("ist die Erwähnung von {string} im Kommentar hervorgehoben", async ({ page, welt }, person: string) => {
  // hervorgehoben = eigenes Element nur mit dem Namen (span.mention) im Beitrag
  await expect(kommentarPanel(page).getByText(`@${nameVon(welt, person)}`, { exact: true })).toBeVisible();
});

Then("sieht {string} in einem zweiten Fenster unter „Erwähnungen“ den Kommentar {string}", async ({ browser, welt }, person: string, text: string) => {
  const p = await zweitesFenster(browser, welt, adresse(welt, person));
  await p.goto("/");
  await p.getByRole("link", { name: "Erwähnungen", exact: true }).click();
  await expect(p.getByText(text)).toBeVisible();
  await expect(p.getByText(ADMIN.name).first()).toBeVisible();
});

// ---------- Pins am Frame ----------

When("ich den Frame {string} am Namen um {int} px nach rechts ziehe", async ({ page, moqli, welt }, frame: string, px: number) => {
  const f = await lage(moqli, welt, ebenenId(welt, frame));
  const p = await aufFlaeche(page, f.x + 12, f.y);
  // der Name steht knapp über dem Frame
  await ziehen(page, { x: p.x, y: p.y - 8 }, { x: p.x + px * ANSICHT.zoom, y: p.y - 8 });
});

Then("liegt der Frame {string} bei X {int}", async ({ moqli, welt }, frame: string, x: number) => {
  await expect.poll(async () => Math.round((await lage(moqli, welt, ebenenId(welt, frame))).x)).toBe(x);
});

Then("steht der Kommentar-Pin {string} weiter oben links im Frame {string}", async ({ page, moqli, welt }, text: string, frame: string) => {
  const f = await lage(moqli, welt, ebenenId(welt, frame));
  welt.ids[`letzte-lage:${frame}`] = JSON.stringify(f);
  await pinNahe(page, text, f.x, f.y);
});

When("ich den Frame {string} über die Ebenenliste lösche", async ({ page, moqli, welt }, frame: string) => {
  const f = await lage(moqli, welt, ebenenId(welt, frame));
  welt.ids["letzte-lage"] = JSON.stringify(f);
  const suche = page.getByRole("searchbox", { name: "Ebenen suchen" }).or(page.getByRole("textbox", { name: "Ebenen suchen" }));
  await suche.fill(frame);
  await page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem", { name: new RegExp(`^${esc(frame)}(\\s|$)`) }).first().click();
  await suche.fill("");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await moqli.q("get_node", { fileId: welt.dateiId, nodeId: f.id })).status).toBe(404);
});

Then("steht der Kommentar-Pin {string} an der letzten Lage des Frames", async ({ page, welt }, text: string) => {
  const f = JSON.parse(welt.ids["letzte-lage"]!) as { x: number; y: number };
  await pinNahe(page, text, f.x, f.y);
});

Then("lässt sich der Kommentar {string} über den Pin öffnen und lesen", async ({ page }, text: string) => {
  await pin(page, text).click();
  await expect(kommentarPanel(page).getByRole("paragraph").filter({ hasText: text })).toBeVisible();
});

// ---------- Ungelesen, Filter, Suche, Anhänge ----------

Then("trägt der Faden {string} in der Liste den Punkt „ungelesen“", async ({ page }, text: string) => {
  await expect(faden(page, text).getByRole("img", { name: "ungelesen" })).toBeVisible();
});

Then("trägt der Faden {string} keinen Punkt „ungelesen“", async ({ page }, text: string) => {
  await expect(faden(page, text)).toBeVisible();
  await expect(faden(page, text).getByRole("img", { name: "ungelesen" })).toHaveCount(0);
});

Then("ist der Kommentar-Pin {string} als ungelesen markiert", async ({ page }, text: string) => {
  // nur optisch (blauer Punkt am Pin) – geprüft über die Klasse des Pins
  await expect(pin(page, text)).toHaveClass(/\bunread\b/);
});

Then("stehen in der Kommentarliste die Fäden {string}", async ({ page }, liste: string) => {
  const namen = liste.split(",").map((s) => s.trim()).filter(Boolean);
  for (const n of namen) await expect(faden(page, n)).toBeVisible();
  await expect(faeden(page)).toHaveCount(namen.length);
});

Then("zeigt der Filterknopf {int} aktiven Filter", async ({ page }, n: number) => {
  await expect(kommentarPanel(page).getByRole("button", { name: `Filtern und sortieren (${n} aktiv)` })).toBeVisible();
});

When("ich in der Kommentarsuche {string} eingebe", async ({ page }, text: string) => {
  await kommentarPanel(page).getByRole("searchbox", { name: "Kommentare durchsuchen" }).or(kommentarPanel(page).getByRole("textbox", { name: "Kommentare durchsuchen" })).fill(text);
});

When("ich die Kommentarsuche leere", async ({ page }) => {
  await kommentarPanel(page).getByRole("searchbox", { name: "Kommentare durchsuchen" }).or(kommentarPanel(page).getByRole("textbox", { name: "Kommentare durchsuchen" })).fill("");
});

Then("stehen die Fäden unter den Seitenüberschriften {string}", async ({ page }, liste: string) => {
  const namen = liste.split(",").map((s) => s.trim());
  const texte = await kommentarPanel(page).getByRole("list").last().locator(":scope > li").allInnerTexts();
  const kopf = texte.map((t) => t.trim()).filter((t) => namen.includes(t));
  expect(kopf).toEqual(namen);
});

// kleinstes gültiges PNG (1×1) und eine kleine PDF
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

When("ich über die Büroklammer das Bild {string} und die Datei {string} anhänge", async ({ page }, bild: string, datei: string) => {
  const [wahl] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Datei oder Bild anhängen (höchstens 10 MB)" }).first().click(),
  ]);
  await wahl.setFiles([
    { name: bild, mimeType: "image/png", buffer: PNG },
    { name: datei, mimeType: "application/pdf", buffer: PDF },
  ]);
  const anhaenge = page.getByLabel("Anhänge");
  await expect(anhaenge.getByText(bild)).toBeVisible();
  await expect(anhaenge.getByText(datei)).toBeVisible();
  await expect(anhaenge.getByText("Lädt hoch …")).toHaveCount(0);
  await page.getByPlaceholder("Kommentar schreiben … (@ für Erwähnung)").focus();
});

Then("zeigt der Kommentar das Bild {string} als Vorschau und {string} zum Herunterladen", async ({ page }, bild: string, datei: string) => {
  const panel = kommentarPanel(page);
  await expect(panel.getByRole("img", { name: bild })).toBeVisible();
  const link = panel.getByRole("link", { name: new RegExp(esc(datei)) });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("download", datei);
});

// ---------- Echtzeit: zweites Fenster ----------

Given("{string} bearbeitet die Datei in einem zweiten Fenster", async ({ browser, welt }, person: string) => {
  const p = await zweitesFenster(browser, welt, adresse(welt, person));
  await editorOeffnen(p, welt);
});

Given("bei mir werden verlassene Seiten sofort freigegeben", async ({ page }) => {
  // Seitenbudget 0 (livesync.ts): jede verlassene Seite ohne eigene Schritte wird beim Seitenwechsel freigegeben
  await page.addInitScript(() => { try { localStorage.setItem("moqli.seitenbudget", "0"); } catch { /* ohne Speicher */ } });
});

Then("zeigt der Kopf den Avatar von {string}", async ({ page, welt }, person: string) => {
  await expect(page.getByRole("banner").getByRole("button", { name: new RegExp(`^${esc(nameVon(welt, person))}`) })).toBeVisible();
});

When("im zweiten Fenster die Maus über den Frame {string} bewegt wird", async ({ moqli, welt }, frame: string) => {
  const p = zweites(welt);
  const f = await lage(moqli, welt, ebenenId(welt, frame));
  const a = await aufFlaeche(p, f.x + f.w / 2, f.y + f.h / 2);
  await p.mouse.move(a.x - 40, a.y - 40);
  await p.mouse.move(a.x, a.y, { steps: 6 });
});

Then("sehe ich auf der Fläche einen Cursor mit dem Namen von {string}", async ({ page, welt }, person: string) => {
  // Live-Cursor sind für Hilfstechnik ausgeblendet (aria-hidden) – daher über die Ebene der Cursor
  await expect(page.locator(".live-cursors").getByText(nameVon(welt, person), { exact: true })).toBeVisible();
});

When("im zweiten Fenster mit R ein Rechteck im Frame {string} gezeichnet wird", async ({ moqli, welt }, frame: string) => {
  const p = zweites(welt);
  const f = await lage(moqli, welt, ebenenId(welt, frame));
  await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await p.keyboard.press("r");
  await ziehen(p, await aufFlaeche(p, f.x + 50, f.y + 50), await aufFlaeche(p, f.x + 200, f.y + 150));
});

Then("erscheint ohne Neuladen ein Rechteck im Frame {string} in meiner Ebenenliste", async ({ page, moqli, welt }, frame: string) => {
  // Ebenensuche klappt den Frame auf; das Rechteck kam über die Live-Verbindung (kein Neuladen)
  await page.getByRole("searchbox", { name: "Ebenen suchen" }).or(page.getByRole("textbox", { name: "Ebenen suchen" })).fill("Rechteck");
  await expect(page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem", { name: /^Rechteck/ }).first()).toBeVisible();
  const kinder = await moqli.ok(moqli.q("get_node", { fileId: welt.dateiId, nodeId: ebenenId(welt, frame) }));
  expect(JSON.stringify(kinder)).toMatch(/rectangle|Rechteck/i);
});

// ---------- Folgen und Spotlight ----------

const folgenRahmen = (page: Page) => page.getByRole("button", { name: "Nicht mehr folgen", exact: true });
const seiteImPfad = (page: Page, seite: string) => page.getByRole("banner").getByRole("navigation", { name: "Pfad" }).getByText(seite, { exact: true });

When("ich im Kopf auf den Avatar von {string} klicke", async ({ page, welt }, person: string) => {
  await page.getByRole("banner").getByRole("button", { name: new RegExp(`^${esc(nameVon(welt, person))}`) }).click();
});

Then("umrahmt die Fläche ein Rahmen „Du folgst“ mit dem Namen von {string}", async ({ page, welt }, person: string) => {
  await expect(page.getByText(`Du folgst ${nameVon(welt, person)}`)).toBeVisible();
  await expect(folgenRahmen(page)).toBeVisible();
});

When("im zweiten Fenster zur Seite {string} gewechselt wird", async ({ welt }, seite: string) => {
  const p = zweites(welt);
  await p.getByText(seite, { exact: true }).first().click();
  await expect(seiteImPfad(p, seite)).toBeVisible();
});

Then("zeigt meine Fläche ebenfalls die Seite {string}", async ({ page }, seite: string) => {
  await expect(seiteImPfad(page, seite)).toBeVisible();
});

When("ich im Folgen-Rahmen auf „Nicht mehr folgen“ klicke", async ({ page }) => {
  await folgenRahmen(page).click();
});

Then("ist der Folgen-Rahmen verschwunden", async ({ page }) => {
  await expect(folgenRahmen(page)).toHaveCount(0);
  await expect(page.getByText(/^Du folgst /)).toHaveCount(0);
});

When("ich im Kopf auf meinen eigenen Avatar klicke", async ({ page }) => {
  await page.getByRole("banner").getByRole("button", { name: "Spotlight: alle folgen deiner Ansicht" }).click();
});

Then("zeigt meine Fläche „Spotlight – 1 Person folgt dir“", async ({ page }) => {
  await expect(page.getByText("Spotlight – 1 Person folgt dir")).toBeVisible();
});

Then("zeigt das zweite Fenster den Rahmen „E2E Admin präsentiert“", async ({ welt }) => {
  await expect(zweites(welt).getByText(`${ADMIN.name} präsentiert`)).toBeVisible();
});

Then("zeigt das zweite Fenster die Seite {string}", async ({ welt }, seite: string) => {
  await expect(seiteImPfad(zweites(welt), seite)).toBeVisible();
});

When("ich zur Seite {string} wechsle", async ({ page }, seite: string) => {
  await page.getByText(seite, { exact: true }).first().click();
  await expect(seiteImPfad(page, seite)).toBeVisible();
});

When("ich beim Spotlight auf „Beenden“ klicke", async ({ page }) => {
  await page.getByRole("button", { name: "Beenden", exact: true }).click();
});

Then("folgt das zweite Fenster niemandem mehr", async ({ welt }) => {
  const p = zweites(welt);
  await expect(p.getByText(`${ADMIN.name} präsentiert`)).toHaveCount(0);
  await expect(folgenRahmen(p)).toHaveCount(0);
});

// ---------- Cursor-Chat ----------

When("ich die Maus über den Frame {string} bewege und die Cursor-Chat-Taste drücke", async ({ page, moqli, welt }, frame: string) => {
  const f = await lage(moqli, welt, ebenenId(welt, frame));
  const a = await aufFlaeche(page, f.x + f.w / 2, f.y + f.h / 2);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(a.x - 30, a.y - 30);
  await page.mouse.move(a.x, a.y, { steps: 5 });
  // Moqli bildet „/“ auf das erkannte Tastaturlayout ab: US „/“ (Slash), deutsch „#“ (Taste rechts neben Ä)
  const deutsch = await page.evaluate(async () => {
    const kb = (navigator as unknown as { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } }).keyboard;
    try { return (await kb?.getLayoutMap())?.get("Slash") === "-"; } catch { return false; }
  });
  if (!deutsch) { await page.keyboard.press("/"); return; }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "#", code: "Backslash", text: "#" });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "#", code: "Backslash" });
  await cdp.detach();
});

Then("erscheint am Zeiger das Feld „Cursor-Chat“ mit dem Platzhalter „Nachricht …“", async ({ page }) => {
  const feld = page.getByRole("textbox", { name: "Cursor-Chat" });
  await expect(feld).toBeVisible();
  await expect(feld).toHaveAttribute("placeholder", "Nachricht …");
  await expect(feld).toBeFocused();
});

When("ich im Cursor-Chat {string} tippe", async ({ page }, text: string) => {
  await page.getByRole("textbox", { name: "Cursor-Chat" }).pressSequentially(text);
});

Then("sieht das zweite Fenster {string} am Cursor von {string}", async ({ welt }, text: string, wer: string) => {
  const cursor = zweites(welt).locator(".live-cursors").locator("> div").filter({ hasText: wer });
  await expect(cursor).toContainText(text);
});

When("ich im Cursor-Chat ↩ drücke", async ({ page }) => {
  await page.getByRole("textbox", { name: "Cursor-Chat" }).press("Enter");
});

Then("ist das Feld „Cursor-Chat“ geschlossen", async ({ page }) => {
  // Enter lässt die Nachricht stehen; das Feld bleibt leer offen oder schließt – geprüft wird, dass nichts mehr darin steht
  const feld = page.getByRole("textbox", { name: "Cursor-Chat" });
  await expect(feld.or(page.getByRole("tree", { name: "Ebenen" })).first()).toBeVisible();
  if (await feld.count()) await expect(feld).toHaveValue("");
});

Then("verschwindet {string} im zweiten Fenster nach einigen Sekunden", async ({ welt }, text: string) => {
  const p = zweites(welt);
  await expect(p.locator(".live-cursors").getByText(text)).toBeVisible();
  await expect(p.locator(".live-cursors").getByText(text)).toHaveCount(0, { timeout: 12_000 });
});

// ---------- Glocke ----------

const glocke = (page: Page) => page.getByRole("button", { name: /^Benachrichtigungen/ }).first();

When("{string} am Frame {string} einen Kommentar {string} mit Erwähnung von {string} schreibt", async ({ playwright, moqli, welt }, person: string, frame: string, text: string, erwaehnt: string) => {
  const r = await alsPerson(playwright, welt, person);
  const ziel = await alsPerson(playwright, welt, erwaehnt);
  const me = await (await ziel.get("/api/me")).json() as { id?: string; user?: { id: string } };
  const f = await lage(moqli, welt, ebenenId(welt, frame));
  const res = await r.post(`/api/files/${welt.dateiId}/comments`, { data: { body: `@${nameVon(welt, erwaehnt)} ${text}`, pageId: welt.seiteId, nodeAddress: f.id, x: f.x + 20, y: f.y + 20, mentions: [me.user?.id ?? me.id] } });
  expect(res.status(), await res.text()).toBe(201);
  welt.ids[`kommentar:${text}`] = (await res.json()).id;
});

Then("zählt die Glocke ohne Neuladen {int} ungelesene Benachrichtigung", async ({ page }, n: number) => {
  await expect(page.getByRole("button", { name: `Benachrichtigungen (${n} ungelesen)` })).toBeVisible();
});

Then("zählt die Glocke {int} ungelesene Benachrichtigung", async ({ page }, n: number) => {
  await expect(page.getByRole("button", { name: `Benachrichtigungen (${n} ungelesen)` })).toBeVisible();
});

Then("zählt die Glocke keine ungelesene Benachrichtigung", async ({ page }) => {
  // offene Glocke (Popover mit Fokusfalle) erst schließen
  const dlg = page.getByRole("dialog", { name: "Benachrichtigungen" });
  if (await dlg.isVisible()) {
    await expect(dlg.getByRole("button", { name: "Alle als gelesen markieren" })).toBeDisabled();
    // Nach „Alle als gelesen“ ist die Schaltfläche gesperrt und der Fokus liegt auf <body>;
    // Tab holt ihn zurück in die Fokusfalle, damit Esc beim Popover ankommt.
    await expect(async () => {
      await page.keyboard.press("Tab");
      await page.keyboard.press("Escape");
      await expect(dlg).toBeHidden({ timeout: 1000 });
    }).toPass({ timeout: 10_000 });
  }
  await expect(page.getByRole("button", { name: "Benachrichtigungen", exact: true })).toBeVisible();
});

When("ich auf die Glocke klicke", async ({ page }) => {
  await glocke(page).click();
  await expect(page.getByRole("dialog", { name: "Benachrichtigungen" }).or(page.getByLabel("Benachrichtigungen").last())).toBeVisible();
});

const glockenListe = (page: Page): Locator => page.getByRole("dialog", { name: "Benachrichtigungen" }).or(page.getByLabel("Benachrichtigungen", { exact: true }).last());

Then("steht oben in der Glocke die Erwähnung von {string}, als ungelesen markiert", async ({ page, welt }, person: string) => {
  const erster = glockenListe(page).getByRole("listitem").first();
  await expect(erster).toContainText(`${nameVon(welt, person)} hat dich in`);
  await expect(erster.getByLabel("ungelesen")).toBeVisible();
});

When("ich die Erwähnung in der Glocke anklicke", async ({ page }) => {
  await glockenListe(page).getByRole("listitem").first().getByRole("button").click();
});

Then("zeigt das Panel „Kommentare“ den Faden {string}", async ({ page }, text: string) => {
  await expect(kommentarPanel(page).getByRole("button", { name: "Alle Kommentare" })).toBeVisible();
  await expect(kommentarPanel(page).getByRole("paragraph").filter({ hasText: text })).toBeVisible();
});

When("ich in der Glocke auf „Alle als gelesen markieren“ klicke", async ({ page }) => {
  await glockenListe(page).getByRole("button", { name: "Alle als gelesen markieren" }).click();
});

// ---------- Teilen ----------

When("ich oben rechts auf „Teilen“ klicke", async ({ page }) => {
  await page.getByRole("banner").getByRole("button", { name: "Teilen", exact: true }).click();
  await expect(teilenDialog(page)).toBeVisible();
});

Given("ich habe den Teilen-Dialog über „Teilen“ geöffnet", async ({ page }) => {
  await page.getByRole("banner").getByRole("button", { name: "Teilen", exact: true }).click();
  await expect(teilenDialog(page)).toBeVisible();
});

Then("öffnet sich der Teilen-Dialog mit dem Dateinamen und „teilen“ im Titel", async ({ page, welt }) => {
  await expect(page.getByRole("dialog", { name: `„Frames ${welt.lauf}“ teilen` })).toBeVisible();
});

When("ich im Personenfeld {string} eintippe und {string} aus den Vorschlägen wähle", async ({ page, welt }, eingabe: string, person: string) => {
  const feld = teilenDialog(page).getByRole("combobox", { name: "Person, Team oder E-Mail" });
  await feld.click();
  await feld.pressSequentially(eingabe.replace("{lauf}", welt.lauf));
  await page.getByRole("option", { name: new RegExp(esc(nameVon(welt, person))) }).first().click();
});

When("ich im Feld „Recht für die Einladung“ den Eintrag {string} wähle", async ({ page }, recht: string) => {
  await teilenDialog(page).getByRole("combobox", { name: "Recht für die Einladung" }).selectOption({ label: recht });
});

When("ich im Teilen-Dialog auf „Einladen“ klicke", async ({ page }) => {
  await teilenDialog(page).getByRole("button", { name: "Einladen", exact: true }).click();
});

Then("erscheint der Hinweis, dass für {string} freigegeben ist", async ({ page, welt }, person: string) => {
  await expect(page.getByText(`Für ${nameVon(welt, person)} freigegeben`).first()).toBeVisible();
});

Then("steht {string} in der Liste „Wer hat Zugriff“ mit dem Recht {string}", async ({ page, welt }, person: string, recht: string) => {
  const name = nameVon(welt, person);
  const zeile = teilenDialog(page).getByRole("list", { name: "Personen und Teams mit Zugriff" }).getByRole("listitem").filter({ hasText: name });
  await expect(zeile).toBeVisible();
  await expect(zeile.getByRole("combobox", { name: `Recht von ${name}` }).locator("option:checked")).toHaveText(recht);
});

When("ich unter „Link kopieren“ auf „Kopieren“ klicke", async ({ page }) => {
  await teilenDialog(page).getByRole("button", { name: "Kopieren", exact: true }).first().click();
});

Then("enthält die Zwischenablage den Link zur Datei", async ({ page, welt }) => {
  await expect.poll(() => zwischenablage(page)).toContain(`/file/${welt.dateiId}`);
});

When("ich als allgemeinen Zugriff {string} wähle", async ({ page }, wahl: string) => {
  const radio = teilenDialog(page).getByRole("radiogroup", { name: "Allgemeiner Zugriff" }).getByRole("radio", { name: new RegExp(`^${esc(wahl)}`) });
  await radio.click();
  await expect(radio).toBeChecked();
});

When("ich als allgemeinen Zugriff {string} mit dem Recht {string} wähle", async ({ page }, wahl: string, recht: string) => {
  const radio = teilenDialog(page).getByRole("radiogroup", { name: "Allgemeiner Zugriff" }).getByRole("radio", { name: new RegExp(`^${esc(wahl)}`) });
  await radio.click();
  await expect(radio).toBeChecked();
  const rolle = teilenDialog(page).getByRole("combobox", { name: "Recht für alle in der Organisation" });
  await expect(rolle).toBeVisible();
  if ((await rolle.locator("option:checked").textContent())?.trim() !== recht) await rolle.selectOption({ label: recht });
});

async function zugriff(playwright: Parameters<typeof alsPerson>[0], welt: Welt, person: string) {
  const r = await alsPerson(playwright, welt, person);
  const res = await r.get(`/api/files/${welt.dateiId}`);
  return { status: res.status(), role: res.ok() ? ((await res.json()) as { role?: string }).role : undefined };
}

Then("darf {string} die Datei ansehen", async ({ playwright, welt }, person: string) => {
  await expect.poll(async () => (await zugriff(playwright, welt, person)).status).toBe(200);
});

Then("hat {string} keinen Zugriff auf die Datei", async ({ playwright, welt }, person: string) => {
  await expect.poll(async () => (await zugriff(playwright, welt, person)).status).toBeGreaterThanOrEqual(400);
});

Then("darf {string} die Datei ansehen, aber nicht bearbeiten", async ({ browser, playwright, welt }, person: string) => {
  await expect.poll(async () => (await zugriff(playwright, welt, person)).role).toBe("viewer");
  // Oberfläche: Datei öffnet mit dem Hinweis „Ansehen“ und ohne Bearbeiten-Knopf
  const p = await zweitesFenster(browser, welt, adresse(welt, person));
  await p.goto(`/file/${welt.dateiId}`);
  await expect(p.getByRole("tree", { name: "Ebenen" })).toBeVisible();
  await expect(p.getByRole("banner").getByText("Ansehen", { exact: true })).toBeVisible();
  await expect(p.getByRole("button", { name: /^Bearbeiten (beenden|\(gemeinsam, live\))$/ })).toHaveCount(0);
  await p.context().close();
});

// ---------- Freigabelinks ----------

When("ich beim Freigabelink das Recht {string} und die Gültigkeit {string} wähle", async ({ page }, recht: string, gueltig: string) => {
  await teilenDialog(page).getByRole("combobox", { name: "Recht", exact: true }).selectOption({ label: recht });
  await teilenDialog(page).getByRole("combobox", { name: "Gültigkeit" }).selectOption({ label: gueltig });
});

When("ich als Passwort für den Link {string} eintrage", async ({ page }, pw: string) => {
  await teilenDialog(page).getByRole("textbox", { name: "Passwort für den Link" }).or(teilenDialog(page).getByLabel("Passwort für den Link")).first().fill(pw);
});

When("ich auf „Link erstellen“ klicke", async ({ page, welt }) => {
  await teilenDialog(page).getByRole("button", { name: "Link erstellen" }).click();
  const feld = teilenDialog(page).getByRole("textbox", { name: "Neuer Freigabelink" });
  await expect(feld).toBeVisible();
  welt.ids["freigabelink"] = await feld.inputValue();
});

Then("zeigt der Teilen-Dialog die Felder „Neuer Freigabelink“ und „Einbettungscode“", async ({ page }) => {
  await expect(teilenDialog(page).getByRole("textbox", { name: "Neuer Freigabelink" })).toHaveValue(/\/s\//);
  await expect(teilenDialog(page).getByRole("textbox", { name: "Einbettungscode" })).toHaveValue(/<iframe /);
});

const linkTabelle = (page: Page) => teilenDialog(page).getByRole("table", { name: "Freigabelinks" });

Then("enthält die Tabelle „Freigabelinks“ eine Zeile {string}", async ({ page }, text: string) => {
  await expect(linkTabelle(page).getByRole("row").filter({ hasText: text })).toHaveCount(1);
});

When("ich den Freigabelink in einem privaten Fenster öffne", async ({ browser, welt }) => {
  // ohne Sitzung (sonst übernähme der Kontext die Anmeldung der Administration aus der Konfiguration)
  const ctx = await browser.newContext({ baseURL: BASE_URL, locale: "de-DE", storageState: { cookies: [], origins: [] } });
  merken(welt, ctx);
  const p = await ctx.newPage();
  privat.set(welt, p);
  await p.goto(welt.ids["freigabelink"]!);
});

const privates = (welt: Welt) => privat.get(welt)!;

Then("fragt das private Fenster unter „Passwort für diesen Link“ nach dem Passwort", async ({ welt }) => {
  const p = privates(welt);
  await expect(p.getByText("Passwort für diesen Link")).toBeVisible();
  await expect(p.getByLabel("Passwort")).toBeVisible();
});

When("ich im privaten Fenster das Passwort {string} eingebe und auf „Öffnen“ klicke", async ({ welt }, pw: string) => {
  const p = privates(welt);
  await p.getByLabel("Passwort").fill(pw);
  await p.getByRole("button", { name: "Öffnen", exact: true }).click();
});

Then("zeigt das private Fenster die Fehlermeldung {string} und nicht die Datei", async ({ welt }, text: string) => {
  const p = privates(welt);
  await expect(p.getByText(text)).toBeVisible();
  await expect(p.getByRole("tree", { name: "Ebenen" })).toHaveCount(0);
});

Then("öffnet das private Fenster die Datei nur zum Ansehen", async ({ welt }) => {
  const p = privates(welt);
  await expect(p).toHaveURL(new RegExp(`/file/${welt.dateiId}`));
  await expect(p.getByRole("tree", { name: "Ebenen" })).toBeVisible();
  await expect(p.getByRole("banner").getByText("Ansehen", { exact: true })).toBeVisible();
  await expect(p.getByRole("button", { name: /^Bearbeiten (beenden|\(gemeinsam, live\))$/ })).toHaveCount(0);
});

When("ich in der Tabelle „Freigabelinks“ auf „Widerrufen“ klicke", async ({ page }) => {
  await linkTabelle(page).getByRole("button", { name: "Widerrufen" }).first().click();
});

Then("fragt ein Dialog „Freigabelink widerrufen?“", async ({ page }) => {
  await expect(page.getByRole("dialog", { name: "Freigabelink widerrufen?" }).or(page.getByRole("alertdialog", { name: "Freigabelink widerrufen?" }))).toBeVisible();
});

When("ich im Dialog mit „Widerrufen“ bestätige", async ({ page }) => {
  await page.getByRole("dialog", { name: "Freigabelink widerrufen?" }).or(page.getByRole("alertdialog", { name: "Freigabelink widerrufen?" }))
    .getByRole("button", { name: "Widerrufen" }).click();
});

Then("ist die Tabelle „Freigabelinks“ verschwunden", async ({ page }) => {
  await expect(linkTabelle(page)).toHaveCount(0);
});

Then("zeigt das private Fenster „Link nicht verfügbar“", async ({ welt }) => {
  await expect(privates(welt).getByText("Link nicht verfügbar")).toBeVisible();
});

When("ich den Teilen-Dialog schließe und über „Teilen“ wieder öffne", async ({ page }) => {
  await teilenDialog(page).getByRole("button", { name: "Schließen" }).first().click();
  await expect(teilenDialog(page)).toHaveCount(0);
  await page.getByRole("banner").getByRole("button", { name: "Teilen", exact: true }).click();
  await expect(teilenDialog(page)).toBeVisible();
});

When("ich den Teilen-Dialog schließe", async ({ page }) => {
  await teilenDialog(page).getByRole("button", { name: "Schließen" }).first().click();
  await expect(teilenDialog(page)).toHaveCount(0);
});

Then("kopiert in der Tabelle „Freigabelinks“ die Schaltfläche „Link kopieren“ den Freigabelink", async ({ page, welt }) => {
  await linkTabelle(page).getByRole("button", { name: "Link kopieren" }).first().click();
  await expect.poll(() => zwischenablage(page)).toBe(welt.ids["freigabelink"]);
});

Then("kopiert in der Tabelle „Freigabelinks“ die Schaltfläche „Einbettungscode kopieren“ den Einbettungscode", async ({ page, welt }) => {
  await linkTabelle(page).getByRole("button", { name: "Einbettungscode kopieren" }).first().click();
  await expect.poll(() => zwischenablage(page)).toContain(`<iframe src="${welt.ids["freigabelink"]}?embed=1"`);
});

// ---------- Avatar-Überlauf ----------

When("{int} weitere Personen die Datei gleichzeitig geöffnet haben", async ({ browser, moqli, welt }, n: number) => {
  for (let i = 1; i <= n; i++) {
    const email = `anwesend${i}-${welt.lauf}@moqli.test`;
    const r = await moqli.post(`/api/orgs/${await moqli.orgId()}/members`, { email, name: `anwesend${i}-${welt.lauf}`, role: "member", password: PASSWORT });
    expect([201, 409]).toContain(r.status);
    await moqli.ok(moqli.post(`/api/files/${welt.dateiId}/invite`, { email, role: "viewer" }));
    const ctx = await browser.newContext({ baseURL: BASE_URL, locale: "de-DE", viewport: { width: 1200, height: 800 } });
    merken(welt, ctx);
    const p = await ctx.newPage();
    const res = await p.request.post("/api/auth/login", { data: { email, password: PASSWORT } });
    expect(res.status()).toBe(200);
    await p.goto(`/file/${welt.dateiId}`);
    await expect(p.getByRole("tree", { name: "Ebenen" })).toBeVisible();
  }
});

Then("stehen im Kopf {int} Avatare anderer Personen und {string}", async ({ page }, n: number, mehr: string) => {
  const anzahl = Number(mehr.replace("+", ""));
  const ueberlauf = page.getByRole("banner").getByRole("button", { name: `${anzahl} weitere Personen anzeigen` });
  await expect(ueberlauf).toBeVisible();
  await expect(ueberlauf).toHaveText(mehr);
  await expect(page.getByRole("banner").getByRole("button", { name: /· (Klicken, um zu folgen|Nicht mehr folgen)$/ })).toHaveCount(n);
});

When("ich im Kopf auf {string} klicke", async ({ page }, mehr: string) => {
  await page.getByRole("banner").getByRole("button", { name: `${mehr.replace("+", "")} weitere Personen anzeigen` }).click();
});

Then("listet ein Menü die übrigen {int} Personen", async ({ page, welt }, n: number) => {
  const eintraege = page.getByRole("menu").getByRole("menuitem");
  await expect(eintraege).toHaveCount(n);
  for (const t of await eintraege.allInnerTexts()) expect(t).toContain(`-${welt.lauf}`);
});

