/**
 * Schritte für Füllung, Kontur und Effekte (05): Farbwähler, Füllungsmenü (Art, Mischmodus), Verläufe, Muster,
 * Farben der Auswahl. Ergebnis über den Live-Stand (get_dump) geprüft.
 */
import { expect, Then, When } from "./fixtures.ts";
import { abschnitt, element, eingeben, erwarteKnoten, esc, hex } from "../support/inspektor.ts";

const MISCH: Record<string, string> = { Normal: "normal", Multiplizieren: "multiply", Abdunkeln: "darken", Aufhellen: "lighten" };

// ---------- Farbwähler ----------

When("ich im Abschnitt {string} auf das Farbfeld klicke", async ({ page }, titel: string) => {
  // das Farbfeld ist der Knopf mit dem Namen des Abschnitts direkt vor dem Hex-Feld
  await (await abschnitt(page, titel)).getByRole("button", { name: titel, exact: true }).first().click();
});

Then("öffnet sich der Farbwähler {string} mit {string} und {string}", async ({ page }, titel: string, flaeche: string, regler: string) => {
  const d = page.getByRole("dialog", { name: titel });
  await expect(d).toBeVisible();
  await expect(d.getByRole("slider", { name: flaeche })).toBeVisible();
  await expect(d.getByRole("slider", { name: regler })).toBeVisible();
});

When("ich im Farbwähler das Format {string} wähle", async ({ page }, format: string) => {
  await page.getByRole("dialog").last().getByRole("combobox", { name: "Format" }).selectOption({ label: format });
});

When("ich im Farbwähler die Werte R {string}, G {string} und B {string} eingebe", async ({ page }, r: string, g: string, b: string) => {
  const d = page.getByRole("dialog").last();
  for (const [k, v] of [["R", r], ["G", g], ["B", b]] as const) await eingeben(await element(d, "textbox", k), v);
});

When("ich den Farbwähler schließe", async ({ page }) => {
  // Esc schließt den Farbwähler auch, wenn ein Wertfeld den Fokus hat (übernommene Werte bleiben)
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

// ---------- Füllungen ----------

When("ich im Abschnitt {string} eine weitere Füllung hinzufüge", async ({ page }, titel: string) => {
  // der Knopf „+ Füllung“ steht unter den vorhandenen Füllungen (das Farbfeld davor heißt ebenso)
  await (await abschnitt(page, titel)).getByRole("button", { name: "Füllung", exact: true }).last().click();
});

/** „…“-Menü (Art und Mischmodus) der n-ten Füllung von oben */
const fuellMenue = async (page: import("@playwright/test").Page, n: number) =>
  (await abschnitt(page, "Füllung")).getByRole("button", { name: "Füllung: Art und Mischmodus" }).nth(n - 1);

Then("zeigt der Abschnitt {string} {int} Füllungen, oben die neue mit {string} und Deckkraft {string}", async ({ page }, titel: string, anzahl: number, farbe: string, deckkraft: string) => {
  const a = await abschnitt(page, titel);
  await expect(a.getByRole("button", { name: `${titel}: Art und Mischmodus` })).toHaveCount(anzahl);
  await expect(a.getByRole("textbox", { name: `${titel} (Hex)` }).first()).toHaveValue(farbe);
  await expect(a.getByRole("textbox", { name: "%", exact: true }).first()).toHaveValue(deckkraft);
});

When("ich im Menü der Füllung {int} unter {string} {string} wähle", async ({ page }, n: number, untermenue: string, wert: string) => {
  await (await fuellMenue(page, n)).click();
  await page.getByRole("menuitem", { name: new RegExp(`^${esc(untermenue)}`) }).click();
  await page.getByRole("menuitemradio", { name: wert, exact: true }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
});

When("ich im Menü der Füllung {int} die Art {string} wähle", async ({ page }, n: number, art: string) => {
  await (await fuellMenue(page, n)).click();
  await page.getByRole("menu").getByRole("group", { name: "Art" }).getByRole("menuitemradio", { name: art, exact: true }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
});

Then("zeigt das Menü der Füllung {int} den Mischmodus {string}", async ({ page }, n: number, modus: string) => {
  await (await fuellMenue(page, n)).click();
  await expect(page.getByRole("menuitem", { name: `Mischmodus ${modus}`, exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
});

Then("hat {string} die Füllungen {string} von oben nach unten", async ({ moqli, welt }, name: string, liste: string) => {
  const soll = liste.split(",").map((s) => s.trim().split(" "));
  await erwarteKnoten(moqli, welt, name, (n) => {
    // im Modell liegt die oberste Füllung am Ende der Liste
    const ist = [...(n.fills ?? [])].reverse().map((f: any) => [f.type === "solid" ? hex(f.color) : f.type, f.blendMode ?? "normal"]);
    if (ist.length !== soll.length || soll.some(([h, m], i) => ist[i]![0] !== h || ist[i]![1] !== MISCH[m!])) throw new Error(JSON.stringify(ist));
  });
});

Then("zeigt der Abschnitt {string} {int} Farbstopps", async ({ page }, titel: string, anzahl: number) => {
  await expect((await abschnitt(page, titel)).getByRole("slider", { name: new RegExp(`^${esc(titel)}: Farbstopp \\d+$`) })).toHaveCount(anzahl);
});

Then("hat {string} einen linearen Verlauf mit {int} Farbstopps", async ({ moqli, welt }, name: string, anzahl: number) => {
  await erwarteKnoten(moqli, welt, name, (n) => {
    const f = (n.fills ?? []).find((p: any) => p.type === "linear-gradient");
    if (!f || f.stops?.length !== anzahl) throw new Error(JSON.stringify(f).slice(0, 200));
  });
});

When("ich im Abschnitt {string} die Auswahl {string} auf den Eintrag stelle, der mit {string} beginnt", async ({ page }, titel: string, name: string, anfang: string) => {
  const box = await element(await abschnitt(page, titel), "combobox", name);
  const label = await box.locator("option").filter({ hasText: new RegExp(`^${esc(anfang)}`) }).first().textContent();
  await box.selectOption({ label: label!.trim() });
});

Then("hat {string} eine Musterfüllung aus {string} im Sechseck-Raster", async ({ moqli, welt }, name: string, quelle: string) => {
  const q = (await import("../support/inspektor.ts")).knoten;
  const src = (await q(moqli, welt, quelle))!;
  await erwarteKnoten(moqli, welt, name, (n) => {
    const f = (n.fills ?? []).find((p: any) => p.type === "pattern");
    if (!f) throw new Error(JSON.stringify(n.fills).slice(0, 200));
    if (JSON.stringify(f).indexOf(src.id) < 0) throw new Error(`Quelle fehlt: ${JSON.stringify(f)}`);
    if (!/hex/i.test(JSON.stringify(f))) throw new Error(`kein Sechseck: ${JSON.stringify(f)}`);
  });
});

// ---------- Kontur ----------

Then("hat {string} eine Kontur von {int} px {string} mit dem Strichmuster {string}", async ({ moqli, welt }, name: string, staerke: number, lage: string, muster: string) => {
  const L: Record<string, string> = { innen: "inside", mittig: "center", außen: "outside" };
  const m = muster.split(",").map((s) => Number(s.trim()));
  await erwarteKnoten(moqli, welt, name, (n) => {
    const s = n["stroke"];
    if (!s || s.weight !== staerke || s.align !== L[lage] || JSON.stringify(s.dashes) !== JSON.stringify(m)) throw new Error(JSON.stringify({ ...s, paints: undefined }));
  });
});

Then("hat {string} die Linienenden {string}", async ({ moqli, welt }, name: string, ende: string) => {
  const E: Record<string, string> = { Rund: "round", Eckig: "square", Ohne: "none" };
  await erwarteKnoten(moqli, welt, name, (n) => { if (n["stroke"]?.cap !== E[ende]) throw new Error(`cap ${n["stroke"]?.cap}`); });
});

Then("hat {string} am Anfang die Markierung {string} und am Ende {string}", async ({ moqli, welt }, name: string, anfang: string, ende: string) => {
  const E: Record<string, string> = { Rund: "round", Eckig: "square", Ohne: "none", Kreis: "circle", Raute: "diamond", Pfeil: "arrow-lines", Dreieck: "arrow-equilateral" };
  await erwarteKnoten(moqli, welt, name, (n) => {
    const s = n["stroke"]; const a = s?.ends?.start ?? s?.cap, e = s?.ends?.end ?? s?.cap;
    if (a !== E[anfang] || e !== E[ende]) throw new Error(`Anfang ${a}, Ende ${e}`);
  });
});

Then("hat {string} die Konturstärken oben {int}, rechts {int}, unten {int}, links {int}", async ({ moqli, welt }, name: string, o: number, r: number, u: number, l: number) => {
  await erwarteKnoten(moqli, welt, name, (n) => {
    const s = n["stroke"]?.sides;
    if (!s || s.top !== o || s.right !== r || s.bottom !== u || s.left !== l) throw new Error(JSON.stringify(s));
  });
});

Then("zeigt der Abschnitt {string} die Felder {string}", async ({ page }, titel: string, liste: string) => {
  const a = await abschnitt(page, titel);
  for (const name of liste.split(",").map((s) => s.trim())) await expect(await element(a, "textbox", name)).toBeVisible();
});

// ---------- Effekte ----------

Then("hat {string} den Effekt {string}", async ({ moqli, welt }, name: string, art: string) => {
  const A: Record<string, string> = { Schlagschatten: "drop-shadow", Innenschatten: "inner-shadow", Ebenenunschärfe: "layer-blur", Hintergrundunschärfe: "background-blur" };
  await erwarteKnoten(moqli, welt, name, (n) => {
    const t = (n.effects ?? []).map((e: any) => e.type);
    if (t.length !== 1 || t[0] !== A[art]) throw new Error(`Effekte ${t.join(", ")}`);
  });
});

// ---------- Farben der Auswahl ----------

const auswahlFarbe = async (page: import("@playwright/test").Page, farbe: string) => {
  const a = await abschnitt(page, "Farben der Auswahl");
  const felder = a.getByRole("textbox", { name: /^Farbe \d+ der Auswahl \(Hex\)$/ });
  await expect(felder.first()).toBeVisible();
  for (let i = 0; i < (await felder.count()); i++) if ((await felder.nth(i).inputValue()).toLowerCase() === farbe.toLowerCase()) return felder.nth(i);
  throw new Error(`Farbe ${farbe} nicht in „Farben der Auswahl“`);
};

Then("steht im Abschnitt {string} die Farbe {string} mit der Anzahl {int}", async ({ page }, _titel: string, farbe: string, anzahl: number) => {
  const f = await auswahlFarbe(page, farbe);
  // die Anzahl steht als Text hinter dem Deckkraftfeld der Zeile
  const zeile = f.locator("xpath=ancestor::*[.//text()[normalize-space()!='']][1]");
  await expect(zeile).toHaveText(new RegExp(`%\\s*${anzahl}\\s*$`));
});

When("ich im Abschnitt {string} die Farbe {string} durch {string} ersetze", async ({ page }, _titel: string, farbe: string, neu: string) => {
  await eingeben(await auswahlFarbe(page, farbe), neu);
});

Then("liegt {string} weiterhin bei X {int} und Y {int}", async ({ moqli, welt }, name: string, x: number, y: number) => {
  await erwarteKnoten(moqli, welt, name, (n) => { if (n.transform[4] !== x || n.transform[5] !== y) throw new Error(`bei ${n.transform[4]}, ${n.transform[5]}`); });
});

// ---------- Ebene als Ganzes, Füllung ein/aus ----------

When("ich im Inspektor im Menü {string} {string} wähle", async ({ page }, menue: string, eintrag: string) => {
  const { inspektor } = await import("../support/inspektor.ts");
  await inspektor(page).getByRole("button", { name: menue, exact: true }).click();
  // Das Menü ragt bei weit unten liegenden Abschnitten oben aus dem Fenster: per Tastatur wählen (Fokus + Enter)
  const item = page.getByRole("menuitemradio", { name: eintrag, exact: true }).or(page.getByRole("menuitem", { name: eintrag, exact: true })).first();
  await item.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toHaveCount(0);
});

Then("hat {string} die Deckkraft {int} % und den Mischmodus {string}", async ({ moqli, welt }, name: string, deckkraft: number, modus: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => { if (Math.round(n["opacity"] * 100) !== deckkraft || n["blendMode"] !== MISCH[modus]) throw new Error(`${n["opacity"]} ${n["blendMode"]}`); });
});

Then("ist die Füllung von {string} ausgeblendet", async ({ moqli, welt }, name: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => { const f = n.fills ?? []; if (f.length !== 1 || f[0].visible !== false) throw new Error(JSON.stringify(f)); });
});

Then("hat {string} keine Füllung", async ({ moqli, welt }, name: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => { if ((n.fills ?? []).length) throw new Error(JSON.stringify(n.fills)); });
});
