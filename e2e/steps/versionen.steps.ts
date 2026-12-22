/**
 * Schritte für Versionen, Branches, Freigaben, Vorschläge und Ableitungen (Bereich „13 Versionen & Branching“).
 *
 * Testdaten entstehen über die REST-Schnittstelle bzw. MCP-Werkzeuge (/api/q): Datei mit Rechteck oder Frame,
 * Änderungen per propose_changes, Versionen per „versions/live“, Branches per create_branch.
 */
import type { Locator, Page } from "@playwright/test";
import { expect, Given, MoqliApi, Then, When, type Welt } from "./fixtures.ts";
import { PASSWORT } from "../support/konto.ts";
import { dateiAnlegen, projektName } from "../support/ablage.ts";

// ---------- Hilfen ----------

const FARBE: Record<string, string> = { rot: "#ff0000", blau: "#0000ff", grün: "#00ff00" };
const farbe = (name: string) => { const c = FARBE[name]; if (!c) throw new Error(`Unbekannte Farbe ${name}`); return c; };

async function dateiFuer(moqli: MoqliApi, welt: Welt, datei: string) {
  const id = welt.ids[`datei:${datei}`];
  if (id) return { id, seite: welt.seiteId! };
  return dateiAnlegen(moqli, welt, "Versionen", datei);
}

/** Füllfarbe einer Ebene (Hex, klein) über das MCP-Werkzeug get_node */
async function fuellung(moqli: MoqliApi, fileId: string, nodeId: string): Promise<string> {
  const r = await moqli.ok(moqli.q("get_node", { fileId, nodeId, depth: 0 }));
  const text = JSON.stringify(r).toLowerCase();
  const hex = text.match(/#[0-9a-f]{6}/);
  return hex ? hex[0] : text.slice(0, 300);
}

async function ebenenName(moqli: MoqliApi, fileId: string, nodeId: string): Promise<string> {
  const r = await moqli.ok(moqli.q("get_node", { fileId, nodeId, depth: 0 }));
  return r.name ?? r.node?.name ?? JSON.stringify(r).slice(0, 200);
}

const aktuelleDateiId = (page: Page) => page.url().split("/file/")[1]!.split(/[?#]/)[0]!;
const pfad = (page: Page) => page.getByRole("navigation", { name: "Pfad" });
const versionsPanel = (page: Page) => page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Versionsverlauf", exact: true }) });
const versionsEintrag = (page: Page, v: string) => versionsPanel(page).getByRole("listitem").filter({ has: page.getByRole("button", { name: `Aktionen für ${v}`, exact: true }) });
const branchPanel = (page: Page) => page.getByRole("region", { name: /^Branch/ });
const werkzeugleiste = (page: Page) => page.getByRole("navigation", { name: "Werkzeugleiste" });
const personName = (welt: Welt, name: string) => `${name} ${welt.lauf}`;

async function editorBereit(page: Page) {
  await expect(pfad(page)).toBeVisible();
}

// ---------- Testdaten ----------

Given("die Datei {string} enthält das Rechteck {string} in {string}", async ({ moqli, welt }, datei: string, rechteck: string, f: string) => {
  const d = await dateiFuer(moqli, welt, datei);
  const refs = await moqli.aendern(d.id, [{ op: "create", ref: "r", type: "rectangle", parent: d.seite, props: { name: rechteck, x: 0, y: 0, width: 200, height: 120, fill: farbe(f) } }]);
  welt.ids[`ebene:${rechteck}`] = refs["r"]!;
});

Given("die Datei {string} enthält den Frame {string}", async ({ moqli, welt }, datei: string, frame: string) => {
  const d = await dateiFuer(moqli, welt, datei);
  const refs = await moqli.aendern(d.id, [{ op: "create", ref: "f", type: "frame", parent: d.seite, props: { name: frame, x: 0, y: 0, width: 390, height: 844 } }]);
  welt.ids[`ebene:${frame}`] = refs["f"]!;
});

Given("das Rechteck {string} ist jetzt {string}", async ({ moqli, welt }, rechteck: string, f: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: welt.ids[`ebene:${rechteck}`], props: { fill: farbe(f) } }]);
});

Given("der Frame {string} wird gelöscht", async ({ moqli, welt }, frame: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "delete", id: welt.ids[`ebene:${frame}`] }]);
});

Given("der Stand ist als Version {string} gespeichert", async ({ moqli, welt }, label: string) => {
  await moqli.ok(moqli.post(`/api/files/${welt.dateiId}/versions/live`, { label }));
});

Given("ich habe die Datei im Bearbeitungsmodus geöffnet", async ({ page, welt }) => {
  await page.goto(`/file/${welt.dateiId}?edit=1`);
  await expect(page.getByRole("button", { name: "Bearbeiten beenden" })).toBeVisible();
});

Given("ich habe die Datei im Modus {string} geöffnet", async ({ page, welt }, modus: string) => {
  await page.goto(`/file/${welt.dateiId}`);
  await editorBereit(page);
  await page.getByRole("tablist", { name: "Arbeitsmodus" }).getByRole("tab", { name: modus, exact: true }).click();
  await expect(page.getByRole("tablist", { name: "Arbeitsmodus" }).getByRole("tab", { name: modus, exact: true })).toHaveAttribute("aria-selected", "true");
});

Given("ich wechsle mit ⌥4 in den Arbeitsmodus „Entwickeln“", async ({ page }) => {
  await editorBereit(page);
  await page.keyboard.press("Alt+4");
  await expect(page.getByRole("tablist", { name: "Arbeitsmodus" }).getByRole("tab", { name: "Entwickeln", exact: true })).toHaveAttribute("aria-selected", "true");
});

Given("{string} darf die Datei bearbeiten", async ({ moqli, welt }, person: string) => {
  const orgId = await moqli.orgId();
  const email = `${person.toLowerCase()}.${welt.lauf}@moqli.test`;
  const r = await moqli.post(`/api/orgs/${orgId}/members`, { email, name: personName(welt, person), role: "member", password: PASSWORT });
  expect([200, 201, 409], r.text).toContain(r.status);
  const members = (await moqli.ok(moqli.get(`/api/orgs/${orgId}/members`))) as { id: string; email: string }[];
  const m = (Array.isArray(members) ? members : (members as any).members).find((x: { email: string }) => x.email === email);
  await moqli.ok(moqli.put(`/api/files/${welt.dateiId}/grants`, { grants: [{ subjectType: "user", subjectId: m.id, role: "editor" }] }));
  welt.ids[`person:${person}`] = email;
});

// ---------- Version speichern ----------

When("ich im Editor ⌘S drücke", async ({ page, moqli, welt }) => {
  welt.ids["version:vorher"] = String((await moqli.ok(moqli.get(`/api/files/${welt.dateiId}`))).version);
  await page.keyboard.press("ControlOrMeta+s");
});

Then("öffnet sich das Feld „Version speichern“ mit dem Platzhalter {string}", async ({ page }, platzhalter: string) => {
  await expect(page.getByRole("textbox", { name: "Version speichern" })).toHaveAttribute("placeholder", platzhalter);
});

When("ich als Bezeichnung der Version {string} eingebe und speichere", async ({ page }, label: string) => {
  await page.getByRole("textbox", { name: "Version speichern" }).fill(label);
  await page.getByRole("dialog").filter({ has: page.getByRole("textbox", { name: "Version speichern" }) }).getByRole("button", { name: "Speichern" }).click();
});

Then("erscheint eine Meldung, die mit {string} beginnt und {string} enthält", async ({ page }, anfang: string, teil: string) => {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await expect(page.getByText(new RegExp(`^${esc(anfang)}.*${esc(teil)}`)).first()).toBeVisible();
});

Then("ist die Versionsnummer der Datei um 1 gestiegen und steht im Kopf", async ({ page, moqli, welt }) => {
  const vorher = Number(welt.ids["version:vorher"]);
  const jetzt = (await moqli.ok(moqli.get(`/api/files/${welt.dateiId}`))).version;
  expect(jetzt).toBe(vorher + 1);
  await expect(pfad(page).getByRole("button", { name: `v${jetzt}`, exact: true })).toBeVisible();
});

Then("ist „Version speichern“ deaktiviert mit dem Hinweis {string}", async ({ page }, hinweis: string) => {
  const knopf = page.getByRole("toolbar", { name: "Werkzeuge" }).getByRole("button", { name: "Version speichern" });
  await expect(knopf).toBeDisabled();
  await expect(knopf).toHaveAttribute("title", hinweis);
});

/**
 * Review-Korrekturen Server-Speichern (Befund 4a): Die Änderung der anderen Person (zweite Verbindung über das MCP) soll
 * während des Speicherns ankommen – seitenweise speichert der Server ohne Sperre, Bearbeiten läuft weiter. Damit das
 * nicht vom Zufall abhängt, hält der Server dieses eine Speichern nach dem Zusammensetzen kurz an
 * (`/api/admin/live/:id/save-pause`); die Änderung kommt in dieser Pause. Die Antwort trägt dann `changed: true`.
 */
When("ich eine Version speichere, während eine andere Person die Ebene {string} in {string} umbenennt", async ({ page, moqli, welt }, ebene: string, neu: string) => {
  welt.ids["version:vorher"] = String((await moqli.ok(moqli.get(`/api/files/${welt.dateiId}`))).version);
  await moqli.ok(moqli.post(`/api/admin/live/${welt.dateiId}/save-pause`, { ms: 3000 }));
  const antwort = page.waitForResponse((r) => r.url().endsWith(`/api/files/${welt.dateiId}/versions/live`) && r.request().method() === "POST", { timeout: 60_000 });
  const gesendet = page.waitForRequest((r) => r.url().endsWith(`/api/files/${welt.dateiId}/versions/live`) && r.method() === "POST");
  await page.getByRole("toolbar", { name: "Werkzeuge" }).getByRole("button", { name: "Version speichern" }).click();
  await page.getByRole("dialog").filter({ has: page.getByRole("textbox", { name: "Version speichern" }) }).getByRole("button", { name: "Speichern" }).click();
  await gesendet;
  // in der Pause des Servers (nach dem Zusammensetzen, vor dem Anlegen der Version)
  await new Promise((r) => setTimeout(r, 500));
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: welt.ids[`ebene:${ebene}`], props: { name: neu } }], "Umbenennen (andere Person)");
  const r = await antwort;
  expect(r.status()).toBe(201);
  expect(((await r.json()) as { changed?: boolean }).changed, "Die Änderung der anderen Person kam nicht während des Speicherns an").toBe(true);
});

Then("ist „Version speichern“ wieder möglich", async ({ page }) => {
  const knopf = page.getByRole("toolbar", { name: "Werkzeuge" }).getByRole("button", { name: "Version speichern" });
  await expect(knopf).toBeEnabled();
  await expect(knopf).toHaveAttribute("title", "Version speichern");
});

Then("heißt die Ebene {string} in der neuen Version noch {string} und im aktuellen Stand {string}", async ({ moqli, welt }, ebene: string, alt: string, neu: string) => {
  const v = (await moqli.ok(moqli.get(`/api/files/${welt.dateiId}`))).version as number;
  expect(v).toBe(Number(welt.ids["version:vorher"]) + 1);
  const doc = await moqli.ok(moqli.get(`/api/files/${welt.dateiId}/versions/${v}/document`)) as { nodes: Record<string, { name: string }> };
  expect(doc.nodes[welt.ids[`ebene:${ebene}`]!]?.name).toBe(alt);
  expect(await ebenenName(moqli, welt.dateiId!, welt.ids[`ebene:${ebene}`]!)).toBe(neu);
});

// ---------- Versionsverlauf ----------

When("ich den Versionsverlauf über das Hauptmenü „Datei“ › „Versionsverlauf“ öffne", async ({ page }) => {
  await page.getByRole("button", { name: "Hauptmenü" }).click();
  await page.getByRole("menuitem", { name: "Datei", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Versionsverlauf/ }).click();
});

Then("öffnet sich rechts das Panel „Versionsverlauf“", async ({ page }) => {
  await expect(versionsPanel(page)).toBeVisible();
});

Then("öffnet sich rechts das Panel „Versionsverlauf“ mit Einträgen nach Tag", async ({ page }) => {
  await expect(versionsPanel(page)).toBeVisible();
  await expect(versionsPanel(page).getByRole("heading", { level: 3, name: "Heute" })).toBeVisible();
});

Then("trägt die neueste Version das Kennzeichen „aktuell“", async ({ page }) => {
  await expect(versionsPanel(page).getByRole("listitem").first()).toContainText("aktuell");
});

Then("zeigt ein Eintrag im Versionsverlauf die Bezeichnung {string}", async ({ page }, label: string) => {
  await expect(versionsPanel(page).getByRole("listitem").filter({ hasText: label })).toBeVisible();
});

When("ich das Panel „Versionsverlauf“ schließe", async ({ page }) => {
  await versionsPanel(page).getByRole("button", { name: "Versionsverlauf schließen" }).click();
  await expect(versionsPanel(page)).toBeHidden();
});

When("ich im Kopf auf die Versionsnummer klicke", async ({ page }) => {
  await pfad(page).getByRole("button", { name: /^v\d+$/ }).click();
});

Given("ich habe den Versionsverlauf geöffnet", async ({ page }) => {
  await pfad(page).getByRole("button", { name: /^v\d+$/ }).click();
  await expect(versionsPanel(page)).toBeVisible();
});

When("ich im Versionsverlauf im Menü von {string} {string} wähle", async ({ page }, v: string, eintrag: string) => {
  await versionsPanel(page).getByRole("button", { name: `Aktionen für ${v}`, exact: true }).click();
  await page.getByRole("menuitem", { name: eintrag, exact: true }).click();
});

When("ich im Versionsverlauf im Menü von {string} {string} wähle und {string} eingebe", async ({ page }, v: string, eintrag: string, text: string) => {
  await versionsPanel(page).getByRole("button", { name: `Aktionen für ${v}`, exact: true }).click();
  await page.getByRole("menuitem", { name: eintrag, exact: true }).click();
  const feld = versionsPanel(page).getByRole("textbox", { name: "Bezeichnung der Version" });
  await feld.fill(text);
  await feld.press("Enter");
});

Then("fragt Moqli {string}", async ({ page }, titel: string) => {
  await expect(page.getByRole("alertdialog", { name: titel })).toBeVisible();
});

When("ich die Wiederherstellung bestätige", async ({ page }) => {
  const d = page.getByRole("alertdialog");
  await d.getByRole("button", { name: "Wiederherstellen", exact: true }).click();
  await expect(d).toBeHidden();
});

Then("ist der Frame {string} wieder in der Datei", async ({ page, moqli, welt }, frame: string) => {
  await expect.poll(async () => JSON.stringify(await moqli.ok(moqli.q("get_file_outline", { fileId: welt.dateiId! })))).toContain(`"name":"${frame}"`);
  await expect(page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem", { name: frame })).toBeVisible();
});

Then("stehen die Versionen {string} im Versionsverlauf", async ({ page }, liste: string) => {
  for (const v of liste.split(",").map((s) => s.trim())) await expect(versionsEintrag(page, v)).toBeVisible();
});

Then("steht die Version {string} im Versionsverlauf", async ({ page }, v: string) => {
  await expect(versionsEintrag(page, v)).toBeVisible();
});

When("ich als ältere Version {string} und als neuere Version {string} wähle", async ({ page }, alt: string, neu: string) => {
  await versionsPanel(page).getByRole("combobox", { name: "Ältere Version" }).selectOption(alt.slice(1));
  await versionsPanel(page).getByRole("combobox", { name: "Neuere Version" }).selectOption(neu.slice(1));
});

Then("listet der Versionsvergleich die Ebene {string}", async ({ page }, ebene: string) => {
  await expect(versionsPanel(page).getByRole("button", { name: new RegExp(`\\b${ebene}\\b.*Vergleichen$`) }).first()).toBeVisible();
});

Then("zeigt der Versionsvergleich den Hinweis {string}", async ({ page }, hinweis: string) => {
  await expect(versionsPanel(page).getByText(hinweis, { exact: true })).toBeVisible();
});

When("ich den Versionsvergleich schließe", async ({ page }) => {
  await versionsPanel(page).getByRole("button", { name: "Schließen", exact: true }).click();
});

Then("ist der Versionsvergleich ausgeblendet", async ({ page }) => {
  await expect(versionsPanel(page).getByRole("combobox", { name: "Ältere Version" })).toHaveCount(0);
  await expect(versionsPanel(page).getByRole("button", { name: "Zwei Versionen vergleichen" })).toBeVisible();
});

When("ich im Versionsverlauf auf {string} klicke", async ({ page }, v: string) => {
  await versionsEintrag(page, v).getByRole("button").first().click();
});

const versionsLeiste = (page: Page) => page.getByRole("status").filter({ hasText: "schreibgeschützt" });

Then("zeigt die Fläche {string} schreibgeschützt mit der Leiste {string}", async ({ page }, v: string, knoepfe: string) => {
  await expect(versionsLeiste(page)).toContainText(v);
  for (const k of knoepfe.split(",").map((s) => s.trim())) await expect(versionsLeiste(page).getByRole("button", { name: k, exact: true })).toBeVisible();
});

When("ich die Ansicht der Version mit Esc verlasse", async ({ page }) => {
  await page.keyboard.press("Escape");
});

Then("ist wieder der aktuelle Stand zu sehen", async ({ page }) => {
  await expect(versionsLeiste(page)).toHaveCount(0);
});

Then("heißt der Eintrag {string} im Versionsverlauf {string}", async ({ page }, v: string, label: string) => {
  await expect(versionsEintrag(page, v).getByRole("strong")).toHaveText(label);
});

Then("entsteht im selben Projekt eine neue Datei, deren Rechteck {string} {string} ist", async ({ moqli, welt }, rechteck: string, f: string) => {
  let kopie = "";
  await expect.poll(async () => {
    const liste = (await moqli.ok(moqli.get(`/api/files?projectId=${welt.projektId}`))) as { id: string }[];
    kopie = liste.find((x) => x.id !== welt.dateiId)?.id ?? "";
    return kopie;
  }).not.toBe("");
  expect(await fuellung(moqli, kopie, welt.ids[`ebene:${rechteck}`]!)).toBe(farbe(f));
});

Then("ist das Rechteck {string} wieder {string}", async ({ moqli, welt }, rechteck: string, f: string) => {
  await expect.poll(() => fuellung(moqli, welt.dateiId!, welt.ids[`ebene:${rechteck}`]!)).toBe(farbe(f));
});

// ---------- Branches ----------

When("ich in der Werkzeugleiste links auf „Branches“ klicke", async ({ page }) => {
  await werkzeugleiste(page).getByRole("button", { name: /^Branches/ }).click();
});

Then("öffnet sich das Branch-Panel {string}", async ({ page }, titel: string) => {
  await expect(page.getByRole("region", { name: titel, exact: true })).toBeVisible();
});

Then("öffnet sich das Branch-Panel {string} mit dem Status {string}", async ({ page }, titel: string, status: string) => {
  const r = page.getByRole("region", { name: titel, exact: true });
  await expect(r).toBeVisible();
  await expect(r.getByText(status, { exact: true }).first()).toBeVisible();
});

When("ich als Titel des Branches {string} eingebe und Enter drücke", async ({ page }, titel: string) => {
  const feld = page.getByRole("textbox", { name: "Titel des Branches" });
  await feld.fill(titel);
  await feld.press("Enter");
});

const branchKennzeichen = (page: Page) => pfad(page).getByRole("button", { name: /^Branch von/ });

Then("zeigt der Editor die Branch-Datei mit dem Kennzeichen {string} im Kopf", async ({ page, welt }, text: string) => {
  await expect(page).not.toHaveURL(new RegExp(`/file/${welt.dateiId}`));
  await expect(branchKennzeichen(page)).toHaveText(text);
});

When("ich im Kopf auf das Branch-Kennzeichen klicke", async ({ page }) => {
  await branchKennzeichen(page).click();
});

Given("ich habe über das Branch-Kennzeichen das Branch-Panel geöffnet", async ({ page }) => {
  await branchKennzeichen(page).click();
  await expect(branchPanel(page)).toBeVisible();
});

Given("es gibt den Branch {string}, in dem das Rechteck {string} {string} ist", async ({ moqli, welt }, titel: string, rechteck: string, f: string) => {
  const r = await moqli.ok(moqli.q("create_branch", { fileId: welt.dateiId!, title: titel }));
  const id = r.branch?.id ?? r.id ?? r.fileId;
  welt.ids[`branch:${titel}`] = id;
  welt.ids["branch"] = id;
  await moqli.aendern(id, [{ op: "update", id: welt.ids[`ebene:${rechteck}`], props: { fill: farbe(f) } }]);
});

Given("ich habe den Branch im Editor geöffnet", async ({ page, welt }) => {
  await page.goto(`/file/${welt.ids["branch"]}`);
  await expect(branchKennzeichen(page)).toBeVisible();
});

When("ich den Branch-Reiter {string} wähle", async ({ page }, reiter: string) => {
  await branchPanel(page).getByRole("tab", { name: reiter, exact: true }).click();
});

Then("zeigt der Branch-Reiter {string} den Eintrag {string} mit dem Kennzeichen {string} und dem Feld {string}", async ({ page }, reiter: string, ebene: string, kennz: string, feld: string) => {
  const p = branchPanel(page);
  await expect(p.getByRole("tab", { name: reiter, exact: true })).toHaveAttribute("aria-selected", "true");
  const eintrag = p.getByRole("listitem").filter({ has: page.getByRole("button", { name: ebene, exact: true }) });
  await expect(eintrag).toContainText(kennz);
  await expect(eintrag).toContainText(feld);
});

Then("meldet der Branch-Reiter {string} {string}", async ({ page }, reiter: string, text: string) => {
  await branchPanel(page).getByRole("tab", { name: reiter, exact: true }).click();
  await expect(branchPanel(page).getByText(text, { exact: true })).toBeVisible();
});

Then("ist die Branch-Schaltfläche {string} deaktiviert", async ({ page }, knopf: string) => {
  await expect(branchPanel(page).getByRole("button", { name: knopf, exact: true })).toBeDisabled();
});

When("ich als Kommentar zum Review {string} eingebe", async ({ page }, text: string) => {
  await branchPanel(page).getByRole("textbox", { name: "Kommentar zum Review" }).fill(text);
});

Then("lautet der Status im Branch-Panel {string}", async ({ page }, status: string) => {
  await expect(branchPanel(page).getByText(status, { exact: true }).first()).toBeVisible();
});

Then("lautet der Status im Branch-Panel {string} mit dem Hinweis auf die neue Version der Hauptdatei", async ({ page }, status: string) => {
  await expect(branchPanel(page).getByText(status, { exact: true }).first()).toBeVisible();
  await expect(branchPanel(page).getByText(/als Version v\d+ der Hauptdatei/)).toBeVisible();
});

When("ich im Branch-Panel auf {string} klicke", async ({ page }, knopf: string) => {
  await branchPanel(page).getByRole("button", { name: knopf, exact: true }).first().click();
});

Then("fragt Moqli, ob der Branch in die Hauptdatei übernommen werden soll", async ({ page }) => {
  await expect(page.getByRole("alertdialog", { name: /übernehmen\?$/ })).toBeVisible();
});

When("ich das Zusammenführen bestätige", async ({ page }) => {
  const d = page.getByRole("alertdialog", { name: /übernehmen\?$/ });
  await d.getByRole("button", { name: "Zusammenführen", exact: true }).click();
  await expect(d).toBeHidden();
});

Then("ist in der Hauptdatei das Rechteck {string} {string}", async ({ page, moqli, welt }, rechteck: string, f: string) => {
  await expect(page).toHaveURL(new RegExp(`/file/${welt.dateiId}`));
  await expect(branchKennzeichen(page)).toHaveCount(0);
  await expect.poll(() => fuellung(moqli, welt.dateiId!, welt.ids[`ebene:${rechteck}`]!)).toBe(farbe(f));
});

When("ich in der Branch-Liste den Branch {string} öffne", async ({ page }, titel: string) => {
  await page.getByRole("region", { name: "Branches", exact: true }).getByRole("button", { name: new RegExp(`^${titel} ·`) }).click();
  await expect(branchKennzeichen(page)).toBeVisible();
  await branchKennzeichen(page).click();
  await expect(branchPanel(page)).toBeVisible();
});

Then("steht {string} unter {string} mit einem Knopf zum Bildvergleich", async ({ page }, gruppe: string, reiter: string) => {
  await expect(branchPanel(page).getByRole("tab", { name: new RegExp(`^${reiter}`) })).toHaveAttribute("aria-selected", "true");
  await expect(branchPanel(page).getByRole("button", { name: `${gruppe}: Bilder vergleichen` })).toBeVisible();
});

When("ich den Bildvergleich für {string} öffne", async ({ page }, gruppe: string) => {
  await branchPanel(page).getByRole("button", { name: `${gruppe}: Bilder vergleichen` }).click();
});

/** Bildvergleich öffnet als Seitenpanel (Region „Ebene: vorher ↔ nachher“) */
const bildvergleich = (page: Page): Locator => page.getByRole("region", { name: /↔/ });

Then("zeigt der Bildvergleich vorher und nachher mit Schieber und Differenz", async ({ page }) => {
  const d = bildvergleich(page);
  await expect(d).toBeVisible();
  await expect(d.getByRole("img")).toHaveCount(2, { timeout: 20_000 });
  await expect(d.getByRole("button", { name: "Schieber" })).toBeEnabled();
  await d.getByRole("button", { name: "Differenz" }).click();
  await expect(d.getByRole("button", { name: "Differenz" })).toHaveAttribute("aria-pressed", "true");
});

When("ich den Bildvergleich schließe", async ({ page }) => {
  await bildvergleich(page).getByRole("button", { name: "Schließen" }).first().click();
  await expect(bildvergleich(page)).toBeHidden();
});

When("ich {string} als Prüfende wähle und auf {string} klicke", async ({ page, welt }, person: string, knopf: string) => {
  await personHaken(branchPanel(page), personName(welt, person)).check();
  await branchPanel(page).getByRole("button", { name: knopf, exact: true }).click();
});

Then("meldet Moqli, dass die prüfende Person die Anfrage in der Glocke sieht und keine E-Mail verschickt wurde", async ({ page }) => {
  await expect(page.getByText("Review angefragt – die prüfende Person sieht die Anfrage in der Glocke und am Branch (E-Mail-Versand ist nicht eingerichtet)").first()).toBeVisible();
});

async function alsPerson(playwright: Parameters<typeof MoqliApi.anmelden>[0], welt: Welt, person: string) {
  const mail = welt.ids[`person:${person}`]!;
  welt.personen[mail] ??= await MoqliApi.anmelden(playwright, mail, PASSWORT);
  return welt.personen[mail]!;
}

Then("zählt die Glocke von {string} eine Review-Anfrage", async ({ playwright, welt }, person: string) => {
  const ctx = await alsPerson(playwright, welt, person);
  const r = await (await ctx.get("/api/me/notifications")).json();
  const liste = (Array.isArray(r) ? r : r.items ?? r.notifications ?? []) as Record<string, unknown>[];
  const offen = liste.filter((n) => /review/i.test(JSON.stringify(n)) && !n["readAt"] && !n["read"]);
  expect(offen.length, JSON.stringify(r).slice(0, 600)).toBe(1);
});

Then("trägt der Branch {string} in der Branch-Liste von {string} das Kennzeichen {string}", async ({ page, context, welt }, titel: string, person: string, kennz: string) => {
  await context.clearCookies();
  const r = await page.request.post("/api/auth/login", { data: { email: welt.ids[`person:${person}`], password: PASSWORT } });
  expect(r.status(), await r.text()).toBe(200);
  await page.goto(`/file/${welt.dateiId}`);
  await editorBereit(page);
  await werkzeugleiste(page).getByRole("button", { name: /^Branches/ }).click();
  const eintrag = page.getByRole("region", { name: "Branches", exact: true }).getByRole("button", { name: new RegExp(`^${titel} ·`) });
  await expect(eintrag).toContainText(kennz);
});

// ---------- Freigaben ----------

Given("ich habe in der Ebenenliste den Frame {string} ausgewählt", async ({ page }, frame: string) => {
  await page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem", { name: frame }).click();
  await expect(page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem", { name: frame })).toHaveAttribute("aria-selected", "true");
});

/** Abschnitte der Entwickeln-Übersicht liegen gemeinsam in der rechten Seitenleiste */
const abschnitt = (page: Page, titel: string) => page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: new RegExp(`^${titel}`) }) });

/**
 * Personen-Haken in Prüfenden-Listen. Die Kästchen haben derzeit keinen zugänglichen Namen (UX-Befund),
 * daher über die Beschriftung der Fluent-Checkbox.
 */
const personHaken = (bereich: Locator, name: string) => bereich.locator(".fui-Checkbox").filter({ hasText: name }).getByRole("checkbox");

When("ich im Abschnitt „Freigaben“ auf {string} klicke", async ({ page }, knopf: string) => {
  await page.getByRole("button", { name: knopf, exact: true }).click();
});

Then("öffnet sich der Dialog „Freigabe anfordern“ mit dem Titel {string}", async ({ page }, titel: string) => {
  const d = page.getByRole("region", { name: "Freigabe anfordern", exact: true });
  await expect(d).toBeVisible();
  await expect(d.getByRole("textbox", { name: /^Titel/ })).toHaveValue(titel);
});

When("ich unter „Prüfende Personen“ {string} anhake", async ({ page, welt }, person: string) => {
  const d = page.getByRole("region", { name: "Freigabe anfordern", exact: true });
  await d.getByRole("checkbox", { name: new RegExp(`^${personName(welt, person)} \\(`) }).check();
});

When("ich die Freigabe anfordere", async ({ page }) => {
  const d = page.getByRole("region", { name: "Freigabe anfordern", exact: true });
  await d.getByRole("button", { name: "Anfordern" }).click();
  await expect(d).toBeHidden();
});

Then("steht im Abschnitt „Freigaben“ {string} mit dem Status {string}", async ({ page }, titel: string, status: string) => {
  const eintrag = abschnitt(page, "Freigaben").getByRole("listitem").filter({ hasText: titel });
  await expect(eintrag).toContainText(status);
});

// ---------- Vorschläge ----------

Given("ein Agent hat über MCP den Vorschlag {string} eingereicht, der {string} in {string} umbenennt", async ({ moqli, welt }, titel: string, alt: string, neu: string) => {
  await moqli.ok(moqli.q("propose_changes", { fileId: welt.dateiId!, title: titel, apply: false, screenshot: false, ops: [{ op: "update", id: welt.ids[`ebene:${alt}`], props: { name: neu } }] }));
  welt.ids[`ebene:${neu}`] = welt.ids[`ebene:${alt}`]!;
});

const vorschlag = (page: Page, titel: string) => abschnitt(page, "Vorschläge").getByRole("listitem").filter({ hasText: titel });

Then("zeigt der Abschnitt „Vorschläge“ den Eintrag {string}", async ({ page }, titel: string) => {
  await expect(vorschlag(page, titel)).toBeVisible();
});

Then("heißt die Ebene in der Datei weiterhin {string}", async ({ moqli, welt }, name: string) => {
  expect(await ebenenName(moqli, welt.dateiId!, welt.ids[`ebene:${name}`]!)).toBe(name);
});

Then("heißt die Ebene in der Datei jetzt {string}", async ({ moqli, welt }, name: string) => {
  await expect.poll(() => ebenenName(moqli, welt.dateiId!, welt.ids[`ebene:${name}`]!)).toBe(name);
});

When("ich in der Entwickeln-Übersicht beim Vorschlag {string} auf {string} klicke", async ({ page }, titel: string, knopf: string) => {
  await vorschlag(page, titel).getByRole("button", { name: knopf, exact: true }).click();
});

Then("zeigt die Ebenenliste die vorgeschlagene Ebene {string}", async ({ page }, name: string) => {
  await expect(page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem", { name })).toBeVisible();
});

Then("heißt die Schaltfläche beim Vorschlag {string} jetzt {string}", async ({ page }, titel: string, knopf: string) => {
  await expect(vorschlag(page, titel).getByRole("button", { name: knopf, exact: true })).toBeVisible();
});

Then("ist der Vorschlag {string} nicht mehr unter den offenen Vorschlägen", async ({ page }, titel: string) => {
  await expect(vorschlag(page, titel).getByRole("button", { name: "Annehmen" })).toHaveCount(0);
});

// ---------- Ableitung ----------

/** „Baukasten – Ableitung“ → „Baukasten <lauf> – Ableitung“ */
const ableitungsName = (welt: Welt, name: string) => { const [basis, ...rest] = name.split(" – "); return [projektName(welt, basis!), ...rest].join(" – "); };

When("ich den vorgeschlagenen Namen {string} mit „Ableiten“ bestätige", async ({ page, welt }, name: string) => {
  const d = page.getByRole("dialog").or(page.getByRole("alertdialog")).filter({ hasText: "ableiten" }).first();
  await expect(d.getByRole("textbox")).toHaveValue(ableitungsName(welt, name));
  await d.getByRole("button", { name: "Ableiten", exact: true }).click();
});

Then("erscheint eine Meldung mit {string} und {string}", async ({ page, welt }, name: string, wort: string) => {
  await expect(page.getByText(ableitungsName(welt, name)).filter({ hasText: wort }).first()).toBeVisible();
});

Then("ist die Projektansicht von {string} geöffnet", async ({ page, welt }, name: string) => {
  await expect(page.getByRole("heading", { level: 1, name: new RegExp(`^${ableitungsName(welt, name)}`) })).toBeVisible();
});

When("ich darin die Datei {string} öffne", async ({ page }, datei: string) => {
  await page.getByRole("listbox", { name: "Dateien" }).getByRole("option", { name: datei, exact: true }).dblclick();
  await editorBereit(page);
});

When("ich in der Werkzeugleiste links auf „Ableitung“ klicke", async ({ page }) => {
  await werkzeugleiste(page).getByRole("button", { name: "Ableitung", exact: true }).click();
});

Then("öffnet sich der Dialog „Ableitung“ mit {string} und den Abschnitten {string}", async ({ page }, text: string, liste: string) => {
  const d = page.getByRole("region", { name: "Ableitung", exact: true });
  await expect(d).toBeVisible();
  await expect(d.getByText(text)).toBeVisible();
  for (const h of liste.split(",").map((s) => s.trim())) await expect(d.getByRole("heading", { name: h })).toBeVisible();
});

// ---------- Zusammenführen in eine Bibliothek (T420) ----------

Given("die Hauptdatei ist als Bibliothek veröffentlicht", async ({ moqli, welt }) => {
  await moqli.aendern(welt.dateiId!, [{ op: "variables", collection: "Farben", variables: { marke: { type: "color", value: "#3366ff" } } }]);
  await moqli.ok(moqli.q("publish_library", { fileId: welt.dateiId!, description: "Erste Fassung" }));
});

Then("weist das Branch-Panel darauf hin, dass die Änderungen erst nach dem Veröffentlichen ankommen", async ({ page }) => {
  await expect(branchPanel(page).getByText(/Die Hauptdatei ist eine Bibliothek \(v1\).*erst bei den verwendenden Dateien an/)).toBeVisible();
});

Then("ist in der Hauptdatei der Bereich „Bibliotheken“ offen", async ({ page, welt }) => {
  await expect(page).toHaveURL(new RegExp(`/file/${welt.dateiId}\\?panel=libraries`));
  await expect(page.getByRole("tab", { name: "Diese Datei veröffentlichen" })).toBeVisible();
});
