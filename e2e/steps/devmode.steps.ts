/**
 * Schritte für den Bereich Dev Mode und Code-Export (features/14-devmode) und gemeinsame Editor-Schritte der
 * Bereiche 14–17 (Testdaten über propose_changes, Arbeitsmodus, Ebenenliste).
 */
import { ADMIN, expect, Given, Then, When } from "./fixtures.ts";
import { abschnittOeffnen, dateiOeffnen, inspektor, modusPerTaste, modusReiter, neueDateiImProjekt, rechteLeiste, ebeneWaehlen } from "../support/devexport.ts";
import { herunterladen } from "../support/dateien.ts";

// ---------- Testdaten ----------

Given("eine Datei mit dem Frame {string} von {int} × {int} Pixeln", async ({ moqli, welt }, name: string, w: number, h: number) => {
  const f = await neueDateiImProjekt(moqli, welt, name);
  const refs = await moqli.aendern(f.id, [{ op: "create", ref: "f", type: "frame", parent: f.seite, props: { name, x: 0, y: 0, width: w, height: h, fill: "#ffffff" } }]);
  welt.ids[`frame:${name}`] = refs["f"]!;
});

Given("im Frame {string} das Rechteck {string} von {int} × {int} Pixeln an der Stelle {int}, {int}", async ({ moqli, welt }, frame: string, name: string, w: number, h: number, x: number, y: number) => {
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "create", ref: "r", type: "rectangle", parent: welt.ids[`frame:${frame}`], props: { name, x, y, width: w, height: h, fill: "#3366ff" } }]);
  welt.ids[`ebene:${name}`] = refs["r"]!;
});

Given("im Frame {string} der Text {string} an der Stelle {int}, {int}", async ({ moqli, welt }, frame: string, text: string, x: number, y: number) => {
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "create", ref: "t", type: "text", parent: welt.ids[`frame:${frame}`], props: { name: text, text, x, y, fontSize: 16, fill: "#111111" } }]);
  welt.ids[`ebene:${text}`] = refs["t"]!;
});

Given("eine Datei mit dem Auto-Layout-Frame {string} und dem Text {string}", async ({ moqli, welt }, name: string, text: string) => {
  const f = await neueDateiImProjekt(moqli, welt, name);
  const refs = await moqli.aendern(f.id, [
    { op: "create", ref: "f", type: "frame", parent: f.seite, props: { name, x: 0, y: 0, width: 120, height: 40, fill: "#0066cc", cornerRadius: 8, autoLayout: { direction: "horizontal", spacing: 8, padding: 12, primarySizing: "hug", counterSizing: "hug" } } },
    { op: "create", ref: "t", type: "text", parent: "$f", props: { name: text, text, fontSize: 16, fill: "#ffffff" } },
  ]);
  welt.ids[`frame:${name}`] = refs["f"]!;
  welt.ids[`ebene:${text}`] = refs["t"]!;
});

Given("eine Datei, die nur die Komponente {string} enthält", async ({ moqli, welt }, name: string) => {
  const f = await neueDateiImProjekt(moqli, welt, name);
  const refs = await moqli.aendern(f.id, [
    { op: "create", ref: "k", type: "component", parent: f.seite, props: { name, x: 0, y: 0, width: 120, height: 40, fill: "#0066cc" } },
  ]);
  welt.ids[`frame:${name}`] = refs["k"]!;
});

Given("die Datei hat die Farbvariable {string} mit dem Wert {string}", async ({ moqli, welt }, name: string, wert: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "variables", collection: "Farben", variables: { [name]: { type: "color", value: wert } } }]);
});

Given("der Frame {string} ist als „Bereit für Entwicklung“ markiert", async ({ moqli, welt }, frame: string) => {
  await moqli.ok(moqli.q("save_version", { fileId: welt.dateiId }));
  await moqli.ok(moqli.q("set_dev_status", { fileId: welt.dateiId, nodeId: welt.ids[`frame:${frame}`], status: "ready" }));
});

Given("die Frames {string} sind als „Bereit für Entwicklung“ markiert", async ({ moqli, welt }, liste: string) => {
  await moqli.ok(moqli.q("save_version", { fileId: welt.dateiId }));
  for (const n of liste.split(",").map((s) => s.trim())) await moqli.ok(moqli.q("set_dev_status", { fileId: welt.dateiId, nodeId: welt.ids[`frame:${n}`], status: "ready" }));
});

Given("danach wurde die Füllung von {string} geändert und eine neue Version gespeichert", async ({ moqli, welt }, ebene: string) => {
  const vorher = await moqli.ok(moqli.get(`/api/files/${welt.dateiId}`));
  welt.ids["version:markiert"] = String(vorher.version ?? vorher.meta?.version);
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: welt.ids[`ebene:${ebene}`], props: { fill: "#cc3300" } }]);
  await moqli.ok(moqli.q("save_version", { fileId: welt.dateiId }));
});

Given("die Datei ist als Version gespeichert", async ({ moqli, welt }) => {
  await moqli.ok(moqli.q("save_version", { fileId: welt.dateiId }));
});

// ---------- Editor ----------

When("ich die Datei im Bearbeiten-Modus öffne", async ({ page, welt }) => {
  await dateiOeffnen(page, welt.dateiId!, "?edit=1");
  await expect(page.getByRole("button", { name: "Bearbeiten beenden" })).toBeVisible();
});

When("ich mit ⌥{int} in den Arbeitsmodus {string} wechsle", async ({ page }, _taste: number, modus: string) => {
  await modusPerTaste(page, modus);
});

When("ich in den Arbeitsmodus {string} wechsle", async ({ page }, modus: string) => {
  await modusReiter(page, modus).click();
  await expect(modusReiter(page, modus)).toHaveAttribute("aria-selected", "true");
});

When("ich in der Ebenenliste {string} anklicke", async ({ page }, name: string) => {
  await ebeneWaehlen(page, name);
});

When("ich Esc drücke", async ({ page }) => {
  await page.keyboard.press("Escape");
});

// ---------- Maße und Code ----------

Then("zeigt das Box-Modell im Inspektor die Größe {string}", async ({ page }, groesse: string) => {
  await expect(inspektor(page).getByRole("button", { name: `Box-Modell ${groesse}` })).toBeVisible();
});

Then("nennt das Box-Modell den Abstand zu {string} mit {int} oben und {int} links", async ({ page }, eltern: string, oben: number, links: number) => {
  await expect(inspektor(page).getByRole("region", { name: "Box-Modell" })).toContainText(new RegExp(`Abstand zu „${eltern}“\\s*${oben}\\s*${links}\\s*Kontur`));
});

const codeBlock = (page: import("@playwright/test").Page) => inspektor(page).locator("section.code pre");

Then("enthält der Code im Format {string} die Angaben {string} und {string}", async ({ page }, format: string, a: string, b: string) => {
  await expect(inspektor(page).getByRole("tablist", { name: "Code-Format" }).getByRole("tab", { name: format, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(codeBlock(page)).toContainText(a);
  await expect(codeBlock(page)).toContainText(b);
});

When("ich im Abschnitt „Code“ den Reiter {string} wähle", async ({ page }, reiter: string) => {
  await inspektor(page).getByRole("tablist", { name: "Code-Format" }).getByRole("tab", { name: reiter, exact: true }).click();
});

Then("zeigt der Code eine React-Komponente und das Feld „Styling“ steht auf {string}", async ({ page }, wert: string) => {
  await expect(codeBlock(page)).toContainText(/export (default )?function|=>\s*\(/);
  await expect(codeBlock(page)).toContainText("className=");
  await expect(inspektor(page).getByRole("combobox", { name: "Styling" })).toHaveValue(wert === "Tailwind" ? "tailwind" : "css");
});

When("ich im Abschnitt „Code“ das Styling {string} wähle", async ({ page }, wert: string) => {
  await inspektor(page).getByRole("combobox", { name: "Styling" }).selectOption({ label: wert });
});

Then("verwendet der Code CSS-Module statt Tailwind-Klassen", async ({ page }) => {
  await expect(codeBlock(page)).toContainText(/styles\.|\.module\.css/);
  await expect(codeBlock(page)).not.toContainText(/className="[^"]*\b(flex|px-\d|bg-)/);
});

Then("enthält der angezeigte Code {string}", async ({ page }, text: string) => {
  await expect(codeBlock(page)).toContainText(text);
});

When("ich im Abschnitt „Code“ auf „Kopieren“ klicke", async ({ page, context, welt }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  welt.ids["code:angezeigt"] = (await codeBlock(page).textContent()) ?? "";
  await inspektor(page).locator("section.code").getByRole("button", { name: "Kopieren" }).click();
});

Then("liegt der angezeigte Code in der Zwischenablage", async ({ page, welt }) => {
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(welt.ids["code:angezeigt"]);
});

// ---------- Status und Übersicht ----------

const uebersicht = (page: import("@playwright/test").Page) => rechteLeiste(page);
const statusGruppe = (page: import("@playwright/test").Page) => uebersicht(page).getByRole("group", { name: "Entwicklungsstatus" });

When("ich in der Entwickeln-Übersicht den Status {string} setze", async ({ page }, status: string) => {
  await statusGruppe(page).getByRole("button", { name: status, exact: true }).click();
});

Then("ist in der Entwickeln-Übersicht der Status {string} gedrückt", async ({ page }, status: string) => {
  await expect(statusGruppe(page).getByRole("button", { name: status, exact: true })).toHaveAttribute("aria-pressed", "true");
});

When("ich die Übersicht „Für Entwicklung“ öffne", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Für Entwicklung" }).click();
  await expect(page.getByRole("heading", { name: "Für Entwicklung" }).first()).toBeVisible();
});

Then("listet die Übersicht unter „Bereit“ den Frame {string} mit dem Text {string}", async ({ page }, frame: string, text: string) => {
  const filter = page.getByRole("button", { name: /^Bereit/ }).or(page.getByRole("tab", { name: /^Bereit/ })).or(page.getByRole("radio", { name: /^Bereit/ })).first();
  if (await filter.isVisible()) await filter.click();
  const eintrag = page.getByRole("main").getByText(frame, { exact: true }).first();
  await expect(eintrag).toBeVisible();
  await expect(page.getByRole("main")).toContainText(text);
});

Then("steht in der Entwickeln-Übersicht, dass sich das Design seit der Markierung geändert hat", async ({ page, welt }) => {
  await expect(uebersicht(page).getByText(`Das Design hat sich seit Version ${welt.ids["version:markiert"]} geändert – Umsetzung prüfen.`)).toBeVisible();
});

Then("öffnet sich der Vergleich der markierten mit der neuen Version für {string}", async ({ page, welt }, frame: string) => {
  const v = Number(welt.ids["version:markiert"]);
  const vergleich = page.getByRole("region", { name: `${frame}: v${v} ↔ v${v + 1}` });
  await expect(vergleich).toBeVisible();
  await expect(vergleich.getByRole("img", { name: `${frame} in v${v}` })).toBeVisible();
});

// ---------- Fokusansicht ----------

When("ich in der Entwickeln-Übersicht auf „Fokusansicht“ klicke", async ({ page }) => {
  await uebersicht(page).getByRole("button", { name: "Fokusansicht", exact: true }).click();
});

const fokusLeiste = (page: import("@playwright/test").Page) => page.getByRole("toolbar", { name: "Fokusansicht" });

Then("zeigt die Leiste der Fokusansicht {string} mit {string} und {string}", async ({ page }, name: string, status: string, zaehler: string) => {
  const leiste = fokusLeiste(page);
  await expect(leiste).toBeVisible();
  await expect(leiste.getByRole("button", { name: "Datei" })).toBeVisible();
  await expect(leiste.getByText(name, { exact: true })).toBeVisible();
  await expect(leiste).toContainText(status);
  await expect(leiste).toContainText(zaehler);
});

When("ich in der Fokusansicht auf „Nächste Ebene“ klicke", async ({ page }) => {
  await fokusLeiste(page).getByRole("button", { name: "Nächste Ebene" }).click();
});

Then("ist die Fokusansicht beendet", async ({ page }) => {
  await expect(fokusLeiste(page)).toHaveCount(0);
  await expect(page.getByRole("tree", { name: "Ebenen" })).toBeVisible();
});

// ---------- Annotationen ----------

When("ich im Abschnitt „Annotationen“ die Notiz {string} mit der Eigenschaft {string} anhefte", async ({ page }, text: string, eigenschaft: string) => {
  await abschnittOeffnen(page, "Annotationen");
  await inspektor(page).getByRole("button", { name: "Notiz", exact: true }).click();
  await inspektor(page).getByRole("textbox", { name: "Notiz" }).fill(text);
  await inspektor(page).getByRole("group", { name: "Eigenschaften anheften" }).getByRole("button", { name: eigenschaft, exact: true }).click();
  await inspektor(page).getByRole("button", { name: "Anheften" }).click();
});

Then("zeigt der Abschnitt „Annotationen“ die Notiz {string} mit dem Wert für {string} und dem Namen der Administration", async ({ page }, text: string, eigenschaft: string) => {
  const eintrag = inspektor(page).locator("ul.annotation-list > li").filter({ hasText: text });
  await expect(eintrag).toBeVisible();
  await expect(eintrag.getByRole("term")).toHaveText(eigenschaft);
  await expect(eintrag.getByRole("definition")).toHaveText(/\d/);
  await expect(eintrag).toContainText(ADMIN.name);
});

When("ich im Abschnitt „Annotationen“ auf „Maß zu …“ klicke", async ({ page }) => {
  await abschnittOeffnen(page, "Annotationen");
  await inspektor(page).getByRole("button", { name: "Maß zu …" }).click();
});

When("ich für das Maß in der Ebenenliste {string} anklicke", async ({ page }, name: string) => {
  await page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem", { name, exact: true }).first().click();
});

Then("zeigt der Abschnitt „Annotationen“ ein Maß {string} zu {string}", async ({ page }, mass: string, ziel: string) => {
  await abschnittOeffnen(page, "Annotationen");
  const eintrag = inspektor(page).locator("ul.annotation-list > li").filter({ hasText: mass });
  await expect(eintrag).toContainText(new RegExp(`\\d+ ${mass} zu „${ziel}“`));
});

Then("sind an {string} eine Notiz und ein Maß als Annotationen gespeichert", async ({ moqli, welt }, ebene: string) => {
  const r = await moqli.ok(moqli.q("list_annotations", { fileId: welt.dateiId }));
  const liste: any[] = r.annotations ?? r.items ?? r;
  const an = liste.filter((a) => a.nodeId === welt.ids[`ebene:${ebene}`] || a.address === welt.ids[`ebene:${ebene}`]);
  expect(an.map((a) => a.kind).sort(), JSON.stringify(liste)).toEqual(["measure", "note"]);
});

// ---------- Design-Tokens ----------

const tokenAbschnitt = (page: import("@playwright/test").Page) => uebersicht(page).locator("section").filter({ has: page.getByRole("heading", { name: /^Design-Tokens/ }) });

Then("zeigt der Abschnitt „Design-Tokens“ die Anzahl der Tokens", async ({ page }) => {
  await expect(uebersicht(page).getByRole("heading", { name: /^Design-Tokens\s*\d+/ })).toBeVisible();
});

When("ich bei den Design-Tokens das Format {string} wähle und auf „Laden“ klicke", async ({ page, welt }, format: string) => {
  const abschnitt = tokenAbschnitt(page);
  await abschnitt.getByRole("combobox").first().selectOption({ label: format });
  const datei = await herunterladen(page, () => abschnitt.getByRole("link", { name: "Laden" }).click());
  welt.ids["download:name"] = datei.name;
  welt.ids["download:text"] = datei.daten.toString("utf8");
});

Then("lädt der Browser eine CSS-Datei mit der Variablen {string} herunter", async ({ welt }, variable: string) => {
  expect(welt.ids["download:name"]).toMatch(/\.css$/);
  expect(welt.ids["download:text"]).toContain(`${variable}:`);
});

When("ich bei den Design-Tokens auf „Kopieren“ klicke", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await tokenAbschnitt(page).getByRole("button", { name: "Kopieren" }).click();
});

// ---------- Code-Ebene ----------

const codeEbeneAbschnitt = (page: import("@playwright/test").Page) => inspektor(page);

When("ich im Abschnitt „Code-Ebene“ auf „In Code-Ebene umwandeln“ klicke", async ({ page }) => {
  await abschnittOeffnen(page, "Code-Ebene");
  await inspektor(page).getByRole("button", { name: "In Code-Ebene umwandeln" }).click();
});

Then("öffnet sich der Dialog {string} mit den Reitern {string}", async ({ page }, titel: string, reiter: string) => {
  const dialog = page.getByRole("dialog", { name: titel });
  await expect(dialog).toBeVisible();
  for (const r of reiter.split(",").map((s) => s.trim())) await expect(dialog.getByRole("tab", { name: r })).toBeVisible();
});

Then("meldet die Vorschau im Dialog {string}", async ({ page }, status: string) => {
  await expect(page.getByRole("dialog").getByText(status, { exact: true })).toBeVisible({ timeout: 20_000 });
});

When("ich im Dialog der Code-Ebene auf „Übernehmen“ klicke", async ({ page }) => {
  await page.getByRole("dialog").getByRole("button", { name: "Übernehmen" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

Then("zeigt der Abschnitt „Code-Ebene“ die Schaltflächen {string}", async ({ page }, liste: string) => {
  for (const b of liste.split(",").map((s) => s.trim())) await expect(codeEbeneAbschnitt(page).getByRole("button", { name: b, exact: true })).toBeVisible();
});

Then("ist {string} als Code-Ebene gespeichert", async ({ moqli, welt }, frame: string) => {
  await expect.poll(async () => (await moqli.q("get_code_layer", { fileId: welt.dateiId, nodeId: welt.ids[`frame:${frame}`] })).status, { timeout: 15_000 }).toBe(200);
});

When("ich im Abschnitt „Code-Ebene“ auf „Ausprobieren“ klicke", async ({ page }) => {
  await codeEbeneAbschnitt(page).getByRole("button", { name: "Ausprobieren", exact: true }).click();
});

Then("heißt die Schaltfläche im Abschnitt „Code-Ebene“ jetzt {string}", async ({ page }, name: string) => {
  await expect(codeEbeneAbschnitt(page).getByRole("button", { name, exact: true })).toBeVisible();
});

// ---------- Code-Verknüpfung ----------

When("ich im Formular „Mit Code verknüpfen“ die Komponente {string} und den Pfad {string} eintrage", async ({ page }, komponente: string, pfad: string) => {
  const formular = uebersicht(page).locator("form").filter({ has: page.getByRole("textbox", { name: "Komponente" }) });
  await formular.getByRole("textbox", { name: "Komponente" }).fill(komponente);
  await formular.getByRole("textbox", { name: "Pfad" }).fill(pfad);
});

Then("steht in der Entwickeln-Übersicht unter „Code“ der Hinweis {string}", async ({ page }, text: string) => {
  await expect(uebersicht(page).getByText(text)).toBeVisible();
});

Then("steht in der Entwickeln-Übersicht unter „Code“ {string} mit dem Pfad {string}", async ({ page }, komponente: string, pfad: string) => {
  await expect(uebersicht(page).locator(".code-link")).toContainText(komponente);
  await expect(uebersicht(page).locator(".code-link")).toContainText(pfad);
});
