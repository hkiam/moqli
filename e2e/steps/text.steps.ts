/**
 * Schritte für Text (06): Text auf der Fläche schreiben und bearbeiten (Bearbeitungsfeld „Text bearbeiten“),
 * Style Runs, Typografie, Listen, Links, Schriftenbericht. Ergebnis über den Live-Stand (get_dump) geprüft.
 */
import { expect, Then, When } from "./fixtures.ts";
import { abschnitt, aufBildschirm, erwarteKnoten, flaechenMitte, gemerkteLage, inspektor, knoten, type DumpNode } from "../support/inspektor.ts";
import type { Page } from "@playwright/test";

const bearbeitungsfeld = (page: Page) => page.getByRole("textbox", { name: "Text bearbeiten" });

When("ich auf eine freie Stelle der Fläche klicke", async ({ page }) => {
  const m = await flaechenMitte(page);
  await page.mouse.click(m.x - 100, m.y - 100);
  await expect(bearbeitungsfeld(page)).toBeFocused();
});

When("ich auf der Tastatur {string} tippe", async ({ page }, text: string) => {
  await page.keyboard.type(text);
});

When("ich kurz innehalte und danach {string} tippe", async ({ page }, text: string) => {
  // bewusste Pause wie beim echten Schreiben: Eingaben nach einer Pause sollen trotzdem ein Rückgängig-Schritt bleiben
  await page.waitForTimeout(1500);
  await page.keyboard.type(text);
});

Then("ist der ganze Text im Bearbeitungsfeld markiert", async ({ page }) => {
  const feld = bearbeitungsfeld(page);
  await expect(feld).toBeFocused();
  const sel = await feld.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd, el.value.length]);
  expect(sel[0]).toBe(0);
  expect(sel[1]).toBe(sel[2]);
});

When("ich auf der Fläche auf den Text {string} doppelklicke", async ({ page, moqli, welt }, name: string) => {
  const n = (await knoten(moqli, welt, name))!;
  const r = await moqli.ok(moqli.q("get_node", { fileId: welt.dateiId, nodeId: n.id }));
  const p = aufBildschirm(gemerkteLage(welt), r.bounds.pageX + r.bounds.width / 2, r.bounds.pageY + r.bounds.height / 2);
  await page.mouse.dblclick(p.x, p.y);
  await expect(bearbeitungsfeld(page)).toBeFocused();
});

Then("ist das Bearbeitungsfeld noch offen und zeigt {string}", async ({ page }, text: string) => {
  await expect(bearbeitungsfeld(page)).toBeFocused();
  await expect(bearbeitungsfeld(page)).toHaveValue(text);
});

When("ich im Bearbeitungsfeld den ganzen Text durch {string} ersetze", async ({ page }, text: string) => {
  await page.keyboard.press("ControlOrMeta+KeyA");
  await page.keyboard.type(text);
  await expect(bearbeitungsfeld(page)).toHaveValue(text);
});

When("ich im Bearbeitungsfeld nur das Wort {string} markiere", async ({ page }, wort: string) => {
  // per Tastatur wie ein Mensch: an den Wortanfang und mit ⇧→ über das Wort
  const feld = bearbeitungsfeld(page);
  const wert = await feld.inputValue();
  const start = wert.indexOf(wort);
  expect(start, `„${wort}“ im Text`).toBeGreaterThanOrEqual(0);
  await page.keyboard.press("ControlOrMeta+ArrowUp");
  await page.keyboard.press("Home");
  for (let i = 0; i < start; i++) await page.keyboard.press("ArrowRight");
  for (let i = 0; i < wort.length; i++) await page.keyboard.press("Shift+ArrowRight");
  expect(await feld.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(wort);
});

Then("ist das Bearbeitungsfeld auf der Fläche geschlossen", async ({ page }) => {
  await expect(bearbeitungsfeld(page)).toHaveCount(0);
});

// ---------- Inspektor ----------

Then("zeigt der Abschnitt {string} die Schrift {string}", async ({ page }, titel: string, schrift: string) => {
  await expect((await abschnitt(page, titel)).getByRole("button", { name: `Schrift: ${schrift}`, exact: true })).toBeVisible();
});

Then("öffnet sich der Dialog {string} mit dem Feld {string}", async ({ page }, titel: string, feld: string) => {
  const d = page.getByRole("dialog", { name: titel });
  await expect(d).toBeVisible();
  await expect(d.getByRole("textbox", { name: feld }).or(d.getByLabel(feld)).first()).toBeVisible();
});

When("ich im Dialog {string} eingebe und auf {string} klicke", async ({ page }, wert: string, knopf: string) => {
  const d = page.getByRole("dialog").last();
  await d.getByRole("textbox").first().fill(wert);
  await d.getByRole("button", { name: knopf, exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

When("ich über das Hauptmenü {string} › {string} aufrufe", async ({ page }, menue: string, eintrag: string) => {
  await page.getByRole("button", { name: "Hauptmenü" }).click();
  await page.getByRole("menuitem", { name: menue, exact: true }).click();
  await page.getByRole("menuitem", { name: eintrag, exact: true }).click();
});

Then("erscheint der Dialog {string}", async ({ page }, titel: string) => {
  await expect(page.getByRole("dialog", { name: titel })).toBeVisible();
});

Then("steht im Dialog {string}", async ({ page }, text: string) => {
  await expect(page.getByRole("dialog").last().getByText(text)).toBeVisible();
});

Then("steht im Dialog {string} mit {string}", async ({ page }, text: string, wert: string) => {
  const d = page.getByRole("dialog").last();
  await expect(d.getByText(text)).toBeVisible();
  await expect(d.getByText(new RegExp(`${text}[\\s\\S]*${wert}`)).or(d.getByText(wert)).first()).toBeVisible();
});

When("ich im Dialog auf {string} klicke", async ({ page }, knopf: string) => {
  await page.getByRole("dialog").last().getByRole("button", { name: knopf, exact: true }).first().click();
});

Then("ist kein Dialog mehr offen", async ({ page }) => {
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

Then("zeigt im Abschnitt {string} das Feld {string} den ganzen Absatz von {string}", async ({ page, moqli, welt }, titel: string, feld: string, name: string) => {
  const n = (await knoten(moqli, welt, name))!;
  await expect((await abschnitt(page, titel)).getByRole("textbox", { name: feld, exact: true })).toHaveValue(n["text"].characters);
});

// ---------- Live-Stand ----------

const text = (n: DumpNode) => n["text"] as { characters: string; style: any; runs?: any[]; paragraphs?: any[]; truncate?: boolean; maxLines?: number; autoResize: string };

Then("hat die Textebene {string} den Inhalt {string}", async ({ moqli, welt }, name: string, inhalt: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => { if (text(n)?.characters !== inhalt) throw new Error(`Inhalt „${text(n)?.characters}“`); });
});

Then("ist in der Textebene {string} nur {string} im Schnitt {string}", async ({ moqli, welt }, name: string, wort: string, schnitt: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => {
    const t = text(n); const s = t.characters.indexOf(wort);
    const runs = (t.runs ?? []).filter((r: any) => r.style?.fontStyle === schnitt);
    if (t.style.fontStyle === schnitt || runs.length !== 1 || runs[0].start !== s || runs[0].end !== s + wort.length) throw new Error(JSON.stringify(t.runs));
  });
});

Then("hat die Textebene {string} die Größe {int}, die Zeilenhöhe {int} % und die Laufweite {int} %", async ({ moqli, welt }, name: string, groesse: number, zeile: number, laufweite: number) => {
  await erwarteKnoten(moqli, welt, name, (n) => {
    const s = text(n).style;
    if (s.fontSize !== groesse || s.lineHeight?.unit !== "percent" || s.lineHeight?.value !== zeile || s.letterSpacing?.unit !== "percent" || s.letterSpacing?.value !== laufweite) throw new Error(JSON.stringify({ fontSize: s.fontSize, lineHeight: s.lineHeight, letterSpacing: s.letterSpacing }));
  });
});

Then("wird die Textebene {string} in Großbuchstaben und unterstrichen dargestellt", async ({ moqli, welt }, name: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => { const s = text(n).style; if (s.textCase !== "upper" || s.textDecoration !== "underline") throw new Error(JSON.stringify(s)); });
});

Then("wird die Textebene {string} normal geschrieben und unterstrichen dargestellt", async ({ moqli, welt }, name: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => { const s = text(n).style; if (s.textCase || s.textDecoration !== "underline") throw new Error(JSON.stringify(s)); });
});

Then("hat die Textebene {string} feste Größe {int} × {int}, Blocksatz und steht unten", async ({ moqli, welt }, name: string, b: number, h: number) => {
  await erwarteKnoten(moqli, welt, name, (n) => {
    const t = text(n);
    if (t.autoResize !== "none" || n.size.x !== b || n.size.y !== h || t.style.textAlign !== "justify" || t.style.verticalAlign !== "bottom") throw new Error(JSON.stringify({ autoResize: t.autoResize, size: n.size, style: t.style }));
  });
});

Then("wird die Textebene {string} nach {int} Zeilen mit Auslassungszeichen gekürzt", async ({ moqli, welt }, name: string, zeilen: number) => {
  await erwarteKnoten(moqli, welt, name, (n) => { const t = text(n); if (!t.truncate || t.maxLines !== zeilen) throw new Error(JSON.stringify({ truncate: t.truncate, maxLines: t.maxLines })); });
  // gesetzter Text: Glyphen liegen auf höchstens so vielen Zeilen
  const r = await moqli.ok(moqli.q("get_dump", { fileId: welt.dateiId, nodeId: (await knoten(moqli, welt, name))!.id, derived: true }));
  const glyphen = r.nodes[0]?.derived?.text?.glyphs as { y: number }[] | undefined;
  if (glyphen?.length) expect(new Set(glyphen.map((g) => Math.round(g.y))).size).toBeLessThanOrEqual(zeilen);
});

Then("ist die Textebene {string} eine Aufzählung", async ({ moqli, welt }, name: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => { const p = text(n).paragraphs ?? []; if (p.length < 3 || p.some((x: any) => x?.list !== "unordered")) throw new Error(JSON.stringify(p)); });
});

Then("ist die Textebene {string} eine Nummerierung", async ({ moqli, welt }, name: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => { const p = text(n).paragraphs ?? []; if (p.length < 3 || p.some((x: any) => x?.list !== "ordered")) throw new Error(JSON.stringify(p)); });
});

Then("hat die Textebene {string} den Link {string}", async ({ page, moqli, welt }, name: string, link: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => { if (text(n).style.link !== link) throw new Error(`Link ${text(n).style.link}`); });
  await expect(inspektor(page).getByRole("button", { name: "Link", exact: true })).toHaveAttribute("title", `Link: ${link}`);
});
