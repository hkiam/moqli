/**
 * Schritte für Auto Layout, Grid, Constraints und Layout-Raster (07). Lage der Kinder und Einstellungen werden über
 * den Live-Stand (get_dump bzw. get_node für Seitenkoordinaten) geprüft.
 */
import { expect, Then, When } from "./fixtures.ts";
import { abschnitt, element, aufBildschirm, aufEbeneZoomen, dump, erwarteKnoten, esc, gemerkteLage, inspektor, knoten, kuerzel, ziehen } from "../support/inspektor.ts";

const liste = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

Then("hat {string} ein Auto Layout {string} mit Abstand {int}", async ({ moqli, welt }, name: string, richtung: string, abstand: number) => {
  const d = richtung === "untereinander" ? "vertical" : "horizontal";
  await erwarteKnoten(moqli, welt, name, (n) => { const al = n["autoLayout"]; if (!al || al.direction !== d || al.spacing !== abstand) throw new Error(JSON.stringify(al)); });
});

Then("hat {string} kein Auto Layout", async ({ moqli, welt }, name: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => { if (n["autoLayout"]) throw new Error(JSON.stringify(n["autoLayout"])); });
});

Then("liegen die Kinder {string} bei X {string} und Y {string}", async ({ moqli, welt }, namen: string, xs: string, ys: string) => {
  const n = liste(namen), x = liste(xs).map(Number), y = liste(ys).map(Number);
  await expect.poll(async () => {
    const alle = await dump(moqli, welt.dateiId!);
    return n.map((name) => { const k = alle.find((a) => a.name === name); return k ? `${name} ${Math.round(k.transform[4]!)}/${Math.round(k.transform[5]!)}` : `${name} fehlt`; }).join(", ");
  }, { timeout: 10_000 }).toBe(n.map((name, i) => `${name} ${x[i]}/${y[i]}`).join(", "));
});

Then("liegen {string} und {string} auf der Seite weiterhin bei X {string} und Y {string}", async ({ moqli, welt }, a: string, b: string, xs: string, ys: string) => {
  const x = liste(xs).map(Number), y = liste(ys).map(Number);
  await expect.poll(async () => {
    const out: string[] = [];
    for (const name of [a, b]) {
      const k = (await knoten(moqli, welt, name))!;
      const r = await moqli.ok(moqli.q("get_node", { fileId: welt.dateiId, nodeId: k.id }));
      out.push(`${name} ${Math.round(r.bounds.pageX)}/${Math.round(r.bounds.pageY)}`);
    }
    return out.join(", ");
  }, { timeout: 10_000 }).toBe(`${a} ${x[0]}/${y[0]}, ${b} ${x[1]}/${y[1]}`);
});

When("ich im Abschnitt {string} im Menü {string} {string} wähle", async ({ page }, titel: string, menue: string, eintrag: string) => {
  await (await abschnitt(page, titel)).getByRole("button", { name: menue, exact: true }).click();
  await page.getByRole("menuitemradio", { name: eintrag, exact: true }).or(page.getByRole("menuitem", { name: eintrag, exact: true })).first().click();
});

Then("steht im Abschnitt {string} der Hinweis {string}", async ({ page }, titel: string, text: string) => {
  await expect((await abschnitt(page, titel)).getByText(new RegExp(`(^|\\s)${esc(text)}(\\s|$)`)).first()).toBeVisible();
});

Then("steht im Abschnitt {string} die Überschrift {string}", async ({ page }, titel: string, text: string) => {
  await expect((await abschnitt(page, titel)).getByRole("heading", { name: text })).toBeVisible();
});

Then("hat {string} ein Layout-Raster mit {int} Spalten", async ({ moqli, welt }, name: string, anzahl: number) => {
  await erwarteKnoten(moqli, welt, name, (n) => { const g = n["layoutGrids"]?.[0]; if (!g || g.pattern !== "columns" || g.count !== anzahl) throw new Error(JSON.stringify(n["layoutGrids"])); });
});

const hauptmenueEintrag = async (page: import("@playwright/test").Page, menue: string, eintrag: string) => {
  await page.getByRole("button", { name: "Hauptmenü" }).click();
  await page.getByRole("menuitem", { name: menue, exact: true }).click();
  return page.getByRole("menuitemcheckbox", { name: new RegExp(`^${esc(eintrag)}`) }).or(page.getByRole("menuitem", { name: new RegExp(`^${esc(eintrag)}`) })).first();
};

Then("ist im Hauptmenü {string} der Eintrag {string} angehakt", async ({ page }, menue: string, eintrag: string) => {
  await expect(await hauptmenueEintrag(page, menue, eintrag)).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
});

Then("ist im Hauptmenü {string} der Eintrag {string} nicht angehakt", async ({ page }, menue: string, eintrag: string) => {
  await expect(await hauptmenueEintrag(page, menue, eintrag)).not.toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
});

Then("sind die Layout-Raster laut Werkzeugleiste {string}", async ({ page }, zustand: string) => {
  // Knopf „Raster“ in der linken Werkzeugleiste: Beschreibung (Tooltip) nennt die nächste Aktion, gedrückt = eingeblendet
  const knopf = page.getByRole("navigation", { name: "Werkzeugleiste" }).getByRole("button", { name: "Raster", exact: true });
  if (zustand === "eingeblendet") {
    await expect(knopf).toHaveAccessibleDescription(/^Layout-Raster ausblenden/);
    await expect(knopf).toHaveAttribute("aria-pressed", "true");
  } else {
    await expect(knopf).toHaveAccessibleDescription(/^Layout-Raster anzeigen/);
    await expect(knopf).not.toHaveAttribute("aria-pressed", "true");
  }
});

// ---------- Vorgaben (Hug), Block im Inspektor ----------

When("ich mit dem Textwerkzeug {string} in den Frame {string} schreibe", async ({ page, moqli, welt }, text: string, frame: string) => {
  const k = (await knoten(moqli, welt, frame))!;
  const r = await moqli.ok(moqli.q("get_node", { fileId: welt.dateiId, nodeId: k.id }));
  const p = aufBildschirm(gemerkteLage(welt), r.bounds.pageX + Math.max(r.bounds.width, 1) / 2, r.bounds.pageY + Math.max(r.bounds.height, 1) / 2);
  await kuerzel(page, "T");
  await page.mouse.click(p.x, p.y);
  await expect(page.getByRole("textbox", { name: "Text bearbeiten" })).toBeFocused();
  await page.keyboard.type(text);
  await page.keyboard.press("Escape");
  await erwarteKnoten(moqli, welt, text, (n) => n.parentId === k.id || false, `Text „${text}“ liegt in „${frame}“`);
});

Then("umschließt {string} genau den Text {string} samt Innenabstand", async ({ moqli, welt }, frame: string, text: string) => {
  await expect.poll(async () => {
    const f = (await knoten(moqli, welt, frame))!, t = (await knoten(moqli, welt, text))!;
    const p = f["autoLayout"]?.padding ?? { top: 0, right: 0, bottom: 0, left: 0 };
    const b = Math.round(t.size.x + p.left + p.right), h = Math.round(t.size.y + p.top + p.bottom);
    return `${Math.round(f.size.x)}×${Math.round(f.size.y)} (soll ${b}×${h})`;
  }, { timeout: 10_000 }).toMatch(/^(\d+)×(\d+) \(soll \1×\2\)$/);
});

Then("behält {string} seine Breite und Höhe", async ({ moqli, welt }, name: string) => {
  const vorher = welt.ids[`groesse:${name}`];
  await erwarteKnoten(moqli, welt, name, (n) => { if (`${n.size.x}×${n.size.y}` !== vorher) throw new Error(`${n.size.x}×${n.size.y} statt ${vorher}`); });
});

Then("folgen im Abschnitt {string} aufeinander {string}", async ({ page }, titel: string, namen: string) => {
  // Reihenfolge im Dokument (= Lese- und Tab-Reihenfolge), nicht die Bildschirmlage: Ausrichtung und Abstand stehen nebeneinander
  const a = await abschnitt(page, titel);
  const griffe = [];
  for (const name of liste(namen)) {
    const el = a.getByRole("button", { name, exact: true }).or(a.getByRole("combobox", { name, exact: true })).or(a.getByRole("textbox", { name, exact: true })).first();
    await expect(el).toBeVisible();
    griffe.push(await el.elementHandle());
  }
  const folge = await page.evaluate((els) => els.slice(1).map((e, i) => !!(els[i]!.compareDocumentPosition(e!) & Node.DOCUMENT_POSITION_FOLLOWING)), griffe);
  expect(folge, `Reihenfolge ${namen}`).toEqual(folge.map(() => true));
});

Then("hat {string} ein Auto Layout {string} mit festem Abstand {int}", async ({ moqli, welt }, name: string, richtung: string, abstand: number) => {
  const d = richtung === "untereinander" ? "vertical" : "horizontal";
  await erwarteKnoten(moqli, welt, name, (n) => { const al = n["autoLayout"]; if (!al || al.direction !== d || al.spacing !== abstand || al.primaryAlign === "space-between") throw new Error(JSON.stringify(al)); });
});

Then("zeigt im Abschnitt {string} das Feld {string} die aktuelle Breite von {string}", async ({ page, moqli, welt }, titel: string, feld: string, name: string) => {
  const n = (await knoten(moqli, welt, name))!;
  await expect(await element(await abschnitt(page, titel), "textbox", feld)).toHaveValue(String(Math.round(n.size.x)));
});

Then("zeigt der Abschnitt {string} einen Knopf zum Entfernen von {string}", async ({ page }, titel: string, feld: string) => {
  await expect((await abschnitt(page, titel)).getByRole("button", { name: new RegExp(`${esc(feld)}.*entfernen|entfernen.*${esc(feld)}`) })).toBeVisible();
});

Then("zeigt der Abschnitt {string} die Einstellungen {string}", async ({ page }, titel: string, namen: string) => {
  const a = await abschnitt(page, titel);
  for (const name of liste(namen)) await expect(a.getByText(name, { exact: true }).first()).toBeVisible();
});

When("ich im Abschnitt {string} die Einstellung {string} einschalte", async ({ page }, titel: string, name: string) => {
  const a = await abschnitt(page, titel);
  const el = a.getByRole("checkbox", { name, exact: true }).or(a.getByRole("switch", { name, exact: true })).or(a.getByRole("button", { name, exact: true })).first();
  await el.click();
});

Then("nennt der Knopf {string} die abweichende Einstellung {string}", async ({ page }, knopf: string, einstellung: string) => {
  const k = inspektor(page).getByRole("button", { name: new RegExp(`^${esc(knopf)}`) }).first();
  await expect(k).toHaveAttribute("title", new RegExp(esc(einstellung)));
});

// ---------- Griffe auf der Fläche ----------

When("ich mit ⇧2 auf die Ebene {string} zoome und mit ⇧0 auf 100 % stelle", async ({ page, moqli, welt }, name: string) => {
  const lage = await aufEbeneZoomen(page, moqli, welt, name, false);
  await kuerzel(page, "⇧0");
  await expect(page.getByRole("button", { name: "Zoom 100 %" })).toBeVisible();
  welt.ids["lage"] = JSON.stringify({ ...lage, zoom: 1 });
});

const seitenBox = async (moqli: import("./fixtures.ts").MoqliApi, welt: import("./fixtures.ts").Welt, name: string) => {
  const k = (await knoten(moqli, welt, name))!;
  return (await moqli.ok(moqli.q("get_node", { fileId: welt.dateiId, nodeId: k.id }))).bounds as { pageX: number; pageY: number; width: number; height: number };
};

When("ich auf der Fläche die Lücke zwischen {string} und {string} um {int} px nach rechts ziehe", async ({ page, moqli, welt }, a: string, b: string, px: number) => {
  const ba = await seitenBox(moqli, welt, a), bb = await seitenBox(moqli, welt, b);
  const lage = gemerkteLage(welt);
  const p = aufBildschirm(lage, (ba.pageX + ba.width + bb.pageX) / 2, ba.pageY + ba.height / 2);
  await page.mouse.move(p.x, p.y - 20);
  await page.mouse.move(p.x, p.y, { steps: 4 });
  await ziehen(page, p, { x: p.x + px * lage.zoom, y: p.y });
});

When("ich auf der Fläche mit gedrückter ⌥-Taste den linken Innenabstand von {string} um {int} px nach rechts ziehe", async ({ page, moqli, welt }, name: string, px: number) => {
  const f = await seitenBox(moqli, welt, name);
  const k = (await knoten(moqli, welt, name))!;
  const links = k["autoLayout"]?.padding?.left ?? 0;
  const lage = gemerkteLage(welt);
  const p = aufBildschirm(lage, f.pageX + links / 2, f.pageY + f.height / 2);
  await page.mouse.move(p.x + 20, p.y);
  await page.mouse.move(p.x, p.y, { steps: 4 });
  await ziehen(page, p, { x: p.x + px * lage.zoom, y: p.y }, ["Alt"]);
});

Then("hat {string} links und rechts den Innenabstand {int}", async ({ moqli, welt }, name: string, wert: number) => {
  await erwarteKnoten(moqli, welt, name, (n) => { const p = n["autoLayout"]?.padding; if (p?.left !== wert || p?.right !== wert) throw new Error(JSON.stringify(p)); });
});

When("ich auf der Fläche {string} hinter {string} ziehe", async ({ page, moqli, welt }, a: string, b: string) => {
  const ba = await seitenBox(moqli, welt, a), bb = await seitenBox(moqli, welt, b);
  const lage = gemerkteLage(welt);
  const von = aufBildschirm(lage, ba.pageX + ba.width / 2, ba.pageY + ba.height / 2);
  const nach = aufBildschirm(lage, bb.pageX + bb.width * 0.9, bb.pageY + bb.height / 2);
  await ziehen(page, von, nach);
});

Then("ist die Reihenfolge in {string} {string}", async ({ moqli, welt }, eltern: string, namen: string) => {
  await expect.poll(async () => {
    const alle = await dump(moqli, welt.dateiId!);
    const e = alle.find((n) => n.name === eltern)!;
    return alle.filter((n) => n.parentId === e.id).sort((x, y) => (x["position"] < y["position"] ? -1 : 1)).map((n) => n.name).join(", ");
  }, { timeout: 10_000 }).toBe(liste(namen).join(", "));
});

When("ich im Abschnitt {string} im Größenverhalten {string} die Grenze {string} hinzufüge", async ({ page, moqli, welt }, titel: string, achse: string, grenze: string) => {
  const ebene = await page.getByRole("complementary").getByRole("heading", { level: 2 }).last().innerText();
  const n = (await knoten(moqli, welt, ebene))!;
  welt.ids[`vorher:${ebene}`] = `${n.size.x}×${n.size.y}`;
  await (await element(await abschnitt(page, titel), "combobox", `${achse}: Größenverhalten`)).selectOption({ label: `${grenze} hinzufügen` });
});

Then("bleibt die Größe von {string} dabei unverändert", async ({ moqli, welt }, name: string) => {
  const vorher = welt.ids[`vorher:${name}`];
  await erwarteKnoten(moqli, welt, name, (n) => { if (`${n.size.x}×${n.size.y}` !== vorher) throw new Error(`${n.size.x}×${n.size.y} statt ${vorher}`); });
});
