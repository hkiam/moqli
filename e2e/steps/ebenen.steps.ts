/**
 * Schritte für Ebenen und Seiten (Bereich 03): Seitenliste (anlegen, umbenennen, sortieren, duplizieren, löschen),
 * Ebenenliste (umbenennen, aus-/einblenden, sperren, ziehen), Gruppieren/Einpacken und Stapel-Umbenennen.
 * Allgemeine Editor-Schritte (Auswahl, Tasten, Inspektor, Lage) stehen in editor.steps.ts.
 */
import { expect, Given, Then, When } from "./fixtures.ts";
import {
  ansichtAuf, Dokument, ebenenliste, ebenenZeile, esc, fenster, imDokument, inspektor, linkeLeiste, menuePunkt, seitenliste,
  seitenZeile, waehleEbenen, zeichenflaeche, ziehe, zoomProzent,
} from "../support/editor.ts";

const liste = (s: string) => s.split(/,| und /).map((x) => x.trim()).filter(Boolean);
const seitenNamen = async (page: import("@playwright/test").Page) =>
  (await seitenliste(page).getByRole("button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.firstElementChild?.textContent ?? e.textContent ?? ""))).map((t) => t.trim());

// ---------- Seitenliste ----------

When("ich in der Seitenliste auf „Neue Seite“ klicke", async ({ page }) => {
  await linkeLeiste(page).getByRole("button", { name: "Neue Seite", exact: true }).click();
});

Then("erscheint in der Seitenliste ein Namensfeld mit dem markierten Vorschlag {string}", async ({ page }, vorschlag: string) => {
  const feld = seitenliste(page).getByRole("textbox", { name: "Seitenname" });
  await expect(feld).toBeFocused();
  await expect(feld).toHaveValue(vorschlag);
  // ganzer Name markiert: Tippen ersetzt ihn
  await expect.poll(() => feld.evaluate((e: HTMLInputElement) => [e.selectionStart, e.selectionEnd])).toEqual([0, vorschlag.length]);
});

When("ich im Namensfeld der Seite {string} eingebe und mit ↩ bestätige", async ({ page }, name: string) => {
  const feld = seitenliste(page).getByRole("textbox", { name: "Seitenname" });
  await feld.pressSequentially(name);
  await feld.press("Enter");
  await expect(feld).toHaveCount(0);
});

When("ich im Namensfeld der Seite {string} eingebe und mit Esc abbreche", async ({ page }, name: string) => {
  const feld = seitenliste(page).getByRole("textbox", { name: "Seitenname" });
  await feld.pressSequentially(name);
  await feld.press("Escape");
  await expect(feld).toHaveCount(0);
});

When("ich in der Seitenliste doppelt auf {string} klicke", async ({ page }, name: string) => {
  await seitenZeile(page, name).dblclick();
});

Then("lauten die Seiten in der Seitenliste {string}", async ({ page }, namen: string) => {
  await expect.poll(async () => (await seitenliste(page).getByRole("button").allInnerTexts()).map((t) => t.split("\n")[0]!.trim())).toEqual(liste(namen));
});

Then("ist in der Seitenliste die Seite {string} geöffnet", async ({ page }, name: string) => {
  await expect(seitenZeile(page, name)).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("navigation", { name: "Pfad" })).toContainText(new RegExp(`/\\s*${esc(name)}$`));
});

Then("ist die Seite leer", async ({ page }) => {
  await expect(ebenenliste(page).getByRole("treeitem")).toHaveCount(0);
});

Then("heißen die Seiten der Datei {string}", async ({ moqli, welt }, namen: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => { expect(d.seiten().map((s) => s.name)).toEqual(liste(namen)); });
});

When("ich die Seite {string} in der Seitenliste über die erste Seite ziehe", async ({ page }, name: string) => {
  const erste = seitenliste(page).getByRole("button").first();
  await seitenZeile(page, name).dragTo(erste, { targetPosition: { x: 20, y: 3 } });
});

When("ich mit der rechten Maustaste auf die Seite {string} klicke", async ({ page }, name: string) => {
  await seitenZeile(page, name).click({ button: "right" });
  await expect(page.getByRole("menu").first()).toBeVisible();
});

When("ich die Rückfrage mit {string} bestätige", async ({ page }, knopf: string) => {
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).last().getByRole("button", { name: knopf, exact: true }).click();
});

Then("liegt auf der Seite {string} die Ebene {string}", async ({ moqli, welt }, seite: string, ebene: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    const s = d.seite(seite);
    expect(s, `Seite „${seite}“`).toBeTruthy();
    expect(d.kinder(s!.id).map((n) => n.name)).toContain(ebene);
  });
});

// ---------- Ebenenliste ----------

When("ich in der Ebenenliste doppelt auf den Namen {string} klicke", async ({ page }, name: string) => {
  await ebenenZeile(page, name).getByText(name, { exact: true }).dblclick();
});

Then("erscheint in der Ebenenliste ein Namensfeld mit dem markierten Namen {string}", async ({ page }, name: string) => {
  const feld = ebenenliste(page).getByRole("textbox", { name: "Ebenenname" });
  await expect(feld).toBeFocused();
  await expect(feld).toHaveValue(name);
  await expect.poll(() => feld.evaluate((e: HTMLInputElement) => [e.selectionStart, e.selectionEnd])).toEqual([0, name.length]);
});

When("ich im Namensfeld der Ebene {string} eingebe und mit ↩ bestätige", async ({ page }, name: string) => {
  const feld = ebenenliste(page).getByRole("textbox", { name: "Ebenenname" });
  await feld.pressSequentially(name);
  await feld.press("Enter");
  await expect(feld).toHaveCount(0);
});

Then("steht im Inspektor im Feld „Name der Ebene“ {string}", async ({ page }, name: string) => {
  await expect(inspektor(page).getByRole("textbox", { name: "Name der Ebene" })).toHaveValue(name);
});

When("ich in der Ebenenliste in der Zeile {string} auf {string} klicke", async ({ page }, name: string, knopf: string) => {
  const zeile = ebenenZeile(page, name);
  await zeile.hover();
  await zeile.getByRole("button", { name: knopf, exact: true }).click();
});

Then("bietet die Zeile {string} in der Ebenenliste {string} an", async ({ page }, name: string, knopf: string) => {
  const zeile = ebenenZeile(page, name);
  await zeile.hover();
  await expect(zeile.getByRole("button", { name: knopf, exact: true })).toBeVisible();
});

Then("ist die Ebene {string} im Dokument ausgeblendet", async ({ moqli, welt }, name: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => { expect(d.ebene(name).visible).toBe(false); });
});

Then("ist die Ebene {string} im Dokument sichtbar", async ({ moqli, welt }, name: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => { expect(d.ebene(name).visible).toBe(true); });
});

Then("ist die Ebene {string} im Dokument gesperrt", async ({ moqli, welt }, name: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => { expect(d.ebene(name).locked).toBe(true); });
});

When("ich in der Ebenenliste die Zeile {string} auf die obere Hälfte der Zeile {string} ziehe", async ({ page }, von: string, nach: string) => {
  const ziel = ebenenZeile(page, nach);
  await ebenenZeile(page, von).dragTo(ziel, { targetPosition: { x: 40, y: 2 } });
});

Then("steht in der Ebenenliste {string} vor {string}", async ({ page }, a: string, b: string) => {
  await expect.poll(async () => {
    const t = (await ebenenliste(page).getByRole("treeitem").allInnerTexts()).map((x) => x.trim());
    return t.indexOf(a) >= 0 && t.indexOf(a) < t.indexOf(b);
  }).toBe(true);
});

Then("liegt im Dokument {string} vor {string}", async ({ moqli, welt }, a: string, b: string) => {
  // vorn = später gezeichnet
  await imDokument(moqli, welt.dateiId!, (d) => {
    const ea = d.ebene(a), eb = d.ebene(b);
    expect(ea.parentId).toBe(eb.parentId);
    const k = d.kinder(ea.parentId!).map((n) => n.id);
    expect(k.indexOf(ea.id)).toBeGreaterThan(k.indexOf(eb.id));
  });
});

Then("ist in der Ebenenliste die Ebene {string} aufgeklappt mit den Kindern {string}", async ({ page }, name: string, kinder: string) => {
  const zeile = ebenenZeile(page, name);
  if ((await zeile.getAttribute("aria-expanded")) === "false") await zeile.locator("span").first().click();
  await expect(zeile).toHaveAttribute("aria-expanded", "true");
  const ebene = Number(await zeile.getAttribute("aria-level"));
  for (const k of liste(kinder)) await expect(ebenenZeile(page, k)).toHaveAttribute("aria-level", String(ebene + 1));
});

Then("liegen {string} im Dokument in der Ebene {string} vom Typ {string}", async ({ moqli, welt }, namen: string, eltern: string, typ: string) => {
  // Gruppen speichert Moqli als Rahmen ohne Füllung (wie die Gruppe in Figma ohne eigene Gestaltung)
  const t: Record<string, string> = { Gruppe: "frame", Frame: "frame", Section: "section" };
  await imDokument(moqli, welt.dateiId!, (d) => {
    const p = d.ebene(eltern);
    expect(p.type).toBe(t[typ] ?? typ);
    if (typ === "Gruppe") expect(p["fills"] ?? []).toEqual([]);
    for (const n of liste(namen)) expect(d.ebene(n).parentId).toBe(p.id);
  });
});

Then("liegen {string} im Dokument direkt auf der Seite", async ({ moqli, welt }, namen: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => { for (const n of liste(namen)) expect(d.byId(d.ebene(n).parentId!)!.type).toBe("page"); });
});

Then("umschließt die Ebene {string} die Ebenen {string} genau", async ({ moqli, welt }, rahmen: string, namen: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    const r = d.welt(d.ebene(rahmen).id);
    const rs = liste(namen).map((n) => d.welt(d.ebene(n).id));
    expect([r.x, r.y, r.x + r.w, r.y + r.h]).toEqual([Math.min(...rs.map((x) => x.x)), Math.min(...rs.map((x) => x.y)), Math.max(...rs.map((x) => x.x + x.w)), Math.max(...rs.map((x) => x.y + x.h))]);
  });
});

Then("umschließt die Ebene {string} die Ebenen {string} mit Rand", async ({ moqli, welt }, rahmen: string, namen: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    const r = d.welt(d.ebene(rahmen).id);
    const rs = liste(namen).map((n) => d.welt(d.ebene(n).id));
    expect(r.x).toBeLessThan(Math.min(...rs.map((x) => x.x)));
    expect(r.y).toBeLessThan(Math.min(...rs.map((x) => x.y)));
    expect(r.x + r.w).toBeGreaterThan(Math.max(...rs.map((x) => x.x + x.w)));
    expect(r.y + r.h).toBeGreaterThan(Math.max(...rs.map((x) => x.y + x.h)));
  });
});

// ---------- Suchen und Ersetzen / Stapel-Umbenennen ----------

When("ich im Fenster „Suchen und Ersetzen“ die Option {string} wähle", async ({ page }, option: string) => {
  await fenster(page, "Suchen und Ersetzen").getByRole("radio", { name: option }).check();
});

When("ich im Fenster „Suchen und Ersetzen“ im Feld {string} {string} eingebe", async ({ page }, feld: string, wert: string) => {
  await fenster(page, "Suchen und Ersetzen").getByRole("textbox", { name: feld, exact: true }).fill(wert);
});

When("ich im Fenster „Suchen und Ersetzen“ auf {string} klicke", async ({ page }, knopf: string) => {
  await fenster(page, "Suchen und Ersetzen").getByRole("button", { name: knopf, exact: true }).click();
});

Then("zeigt das Fenster „Suchen und Ersetzen“ {string}", async ({ page }, text: string) => {
  await expect(fenster(page, "Suchen und Ersetzen").getByText(text, { exact: true })).toBeVisible();
});

Then("listet das Fenster „Suchen und Ersetzen“ den Treffer {string} mit hervorgehobenem {string}", async ({ page }, text: string, teil: string) => {
  const f = fenster(page, "Suchen und Ersetzen");
  const treffer = f.getByRole("listitem").filter({ hasText: text });
  await expect(treffer).toBeVisible();
  await expect(treffer.locator("mark")).toHaveText(teil);
});

Then("steht im Dokument der Text {string}", async ({ moqli, welt }, text: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => { expect(d.nodes.filter((n) => n.type === "text").map((n) => n["text"]?.characters ?? n["characters"])).toContain(text); });
});

// ---------- Hilfen für Zeichenfläche (gesperrte Ebenen ohne Auswahl ansteuern) ----------

Given("ich mir die Bildschirmlage der Ebene {string} merke", async ({ page, moqli, welt }, name: string) => {
  // ⇧1 passt eine einzelne oberste Ebene mittig ein (höchstens 100 %)
  await zeichenflaeche(page).hover({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Shift+Digit1");
  const d = await Dokument.laden(moqli, welt.dateiId!);
  expect(d.kinder(welt.seiteId!).length).toBe(1);
  const box = (await zeichenflaeche(page).boundingBox())!;
  welt.ids[`schirm:${name}`] = JSON.stringify({ x: box.x + box.width / 2, y: box.y + box.height / 2, zoom: (await zoomProzent(page)) / 100 });
});

When("ich die Ebene {string} an der gemerkten Bildschirmlage um {int} px nach rechts ziehe", async ({ page, welt }, name: string, dx: number) => {
  const m = JSON.parse(welt.ids[`schirm:${name}`]!);
  await ziehe(page, m, { x: m.x + dx * m.zoom, y: m.y });
});



Then("ist in der Seitenliste eine andere Seite als {string} geöffnet", async ({ page }, name: string) => {
  const offen = seitenliste(page).locator("[aria-current=page]");
  await expect(offen).toHaveCount(1);
  await expect(offen).not.toHaveAccessibleName(new RegExp(`^${esc(name)} `));
});

Then("liegt auf der Seite {string} keine Ebene {string}", async ({ moqli, welt }, seite: string, ebene: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    const s = d.seite(seite);
    expect(s, `Seite „${seite}“`).toBeTruthy();
    expect(d.kinder(s!.id).map((n) => n.name)).not.toContain(ebene);
  });
});

// ---------- Doppelklick auf der Fläche: hineingehen, Auswahl im Baum (Rückmeldungen 23.11.2026) ----------

/** Punkt im Kopf der Karte (Seitenkoordinaten; Bildschirm bei 0/0, Inhalt 20/20, Instanz darin 20/20, Kopf 200 × 40, darin
 * der Knopf bei 130/8, 60 × 24 – der Punkt trifft ihn) */
const KOPF_DER_KARTE = { x: 190, y: 70 };

Given("eine Datei mit dem Bildschirm {string}, darin eine Instanz {string} mit Kopf und Titel, und {int} weiteren Ebenen", async ({ moqli, welt }, schirm: string, instanz: string, anzahl: number) => {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Doppelklick ${welt.lauf}`);
  welt.dateiId = f.id; welt.seiteId = f.seite;
  const s = f.seite;
  const refs = await moqli.aendern(f.id, [
    // verschachtelte Instanz: „Knopf“ liegt im Kopf der Karte (Adressen „Instanz;Kopf/Knopf/Grund“)
    { op: "create", ref: "kn", type: "component", parent: s, props: { name: "Knopf", x: 600, y: 200, width: 60, height: 24, fill: "#ffffff" } },
    { op: "create", ref: "kng", type: "rectangle", parent: "$kn", props: { name: "Grund", x: 0, y: 0, width: 60, height: 24, fill: "#ffcc00" } },
    { op: "create", ref: "k", type: "component", parent: s, props: { name: "Karte", x: 600, y: 0, width: 200, height: 120, fill: "#ffffff" } },
    { op: "create", ref: "kk", type: "frame", parent: "$k", props: { name: "Kopf", x: 0, y: 0, width: 200, height: 40, fill: "#3366ff" } },
    { op: "create", ref: "kt", type: "text", parent: "$kk", props: { name: "Titel", text: "Titel", x: 10, y: 10, fontSize: 14 } },
    { op: "instance", ref: "kki", component: "$kn", parent: "$kk", props: { x: 130, y: 8 } },
    { op: "create", ref: "kf", type: "rectangle", parent: "$k", props: { name: "Fläche", x: 0, y: 40, width: 200, height: 80, fill: "#eeeeee" } },
    { op: "create", ref: "b", type: "frame", parent: s, props: { name: schirm, x: 0, y: 0, width: 400, height: 400, fill: "#f5f5f5" } },
    { op: "create", ref: "bi", type: "frame", parent: "$b", props: { name: "Inhalt", x: 20, y: 20, width: 260, height: 360, fill: "#ffffff" } },
    { op: "instance", ref: "i", component: "$k", parent: "$bi", props: { name: instanz, x: 20, y: 20 } },
    { op: "create", ref: "bs", type: "frame", parent: "$b", props: { name: "Seitenleiste", x: 290, y: 20, width: 90, height: 360, fill: "#dddddd" } },
    // weitere oberste Ebenen: stehen in der Liste über dem Bildschirm, die Liste muss also scrollen
    ...Array.from({ length: anzahl }, (_, n) => ({ op: "create", ref: `r${n}`, type: "rectangle", parent: s, props: { name: `Füller ${n + 1}`, x: 1000, y: n * 30, width: 20, height: 20, fill: "#999999" } })),
  ]);
  Object.assign(welt.ids, refs);
  welt.ids[`ebene:${schirm}`] = refs["b"]!;
});

When("ich die Ebenenliste nach oben scrolle", async ({ page }) => {
  await ebenenliste(page).evaluate((el) => { el.scrollTop = 0; });
  await expect.poll(() => ebenenliste(page).evaluate((el) => el.scrollTop)).toBe(0);
});

Given("ich den Bildschirm {string} auf der Fläche einpasse", async ({ page, moqli, welt }, name: string) => {
  const a = await ansichtAuf(page, moqli, welt.dateiId!, [name]);
  const r = a.d.welt(a.d.ebene(name).id);
  // Umrechnung Seite → Bildschirm für spätere Klicks (die Mitte des Bildschirms liegt in der Mitte der Fläche)
  welt.ids["schirm:einpassung"] = JSON.stringify({ zoom: a.zoom, mx: a.box.x + a.box.width / 2, my: a.box.y + a.box.height / 2, cx: r.x + r.w / 2, cy: r.y + r.h / 2 });
});

When("ich in der Ebenenliste {string} und dazu {string} wähle", async ({ page }, a: string, b: string) => {
  const zu = ebenenliste(page).locator("[role=treeitem][aria-level='1'][aria-expanded=false]").filter({ hasText: "Start" });
  if (await zu.count()) await zu.locator(".twisty").click();
  await waehleEbenen(page, [a, b]);
});

When("ich auf der Fläche auf den Kopf der Karte doppelklicke", async ({ page, welt }) => {
  const m = JSON.parse(welt.ids["schirm:einpassung"]!);
  await page.mouse.dblclick(m.mx + (KOPF_DER_KARTE.x - m.cx) * m.zoom, m.my + (KOPF_DER_KARTE.y - m.cy) * m.zoom);
});

Then("ist in der Ebenenliste {string} gewählt, sichtbar und auf Ebene {int}", async ({ page }, name: string, ebene: number) => {
  const gewaehlt = ebenenliste(page).getByRole("treeitem", { selected: true });
  await expect(gewaehlt).toHaveCount(1);
  await expect(gewaehlt).toHaveAccessibleName(new RegExp(`^${esc(name)}( |$)`));
  await expect(gewaehlt).toHaveAttribute("aria-level", String(ebene));
  await expect(gewaehlt).toBeInViewport({ ratio: 1 });
});

Then("ist in der Ebenenliste die Instanz {string} aufgeklappt mit {string} und {string}", async ({ page }, name: string, a: string, b: string) => {
  const zeile = ebenenliste(page).locator("[role=treeitem].t-instance").filter({ hasText: name });
  await expect(zeile).toHaveAttribute("aria-expanded", "true");
  const ebene = Number(await zeile.getAttribute("aria-level"));
  for (const k of [a, b]) await expect(ebenenliste(page).locator(`[role=treeitem][aria-level='${ebene + 1}']`).filter({ hasText: k })).toHaveCount(1);
});
