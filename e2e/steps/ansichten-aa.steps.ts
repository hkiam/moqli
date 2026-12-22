/**
 * Schritte für Mode-Ansichten ohne Dokumentkopie (Strang AA, docs/19 „Stand Strang AA“, MOQLI-T384/T385): Die
 * Ansicht in einem anderen Variablen-Mode legt nur eine Überlagerung über die Knotentabelle (viewoverlay.ts) – die
 * Zeichenfläche zeigt die Farben des gewählten Modes, Bearbeiten wirkt weiter auf die Datei, die Datei selbst bekommt
 * keinen festen Mode.
 */
import { expect, Given, Then, When } from "./fixtures.ts";
import { dateiMit, id } from "../support/komponenten.ts";
import { zeichenflaeche } from "../support/editor.ts";
import { farbPixel } from "./seitenweise.steps.ts";
import { lage } from "../support/prototyping.ts";

Given("eine Datei mit dem Frame {string} und dem Rechteck {string}, dessen Farbvariable {string} im Mode {string} {string} und im Mode {string} {string} ist",
  async ({ moqli, welt }, frame: string, rechteck: string, v: string, m1: string, f1: string, m2: string, f2: string) => {
    await dateiMit(moqli, welt, "Modes", (s) => [
      { op: "variables", collection: "Farben", modes: [m1, m2], variables: { [v]: { type: "color", values: { [m1]: f1, [m2]: f2 } } } },
      { op: "create", ref: "f", type: "frame", parent: s, props: { name: frame, x: 0, y: 0, width: 300, height: 200, fill: "#ffffff" } },
      { op: "create", ref: "r", type: "rectangle", parent: "$f", props: { name: rechteck, x: 20, y: 20, width: 160, height: 100, fillVariable: v } },
    ]);
    welt.ids[`ebene:${frame}`] = welt.ids["f"]!;
    welt.ids[`ebene:${rechteck}`] = welt.ids["r"]!;
  });

const werkzeugleiste = (page: import("@playwright/test").Page) => page.getByRole("navigation", { name: "Werkzeugleiste" });

When("ich in der linken Werkzeugleiste unter „Modes“ {string} wähle", async ({ page }, eintrag: string) => {
  await werkzeugleiste(page).getByRole("button", { name: "Modes", exact: true }).click();
  const radio = page.getByRole("menuitemradio", { name: eintrag, exact: true });
  if (await radio.count()) await radio.click(); else await page.getByRole("menuitem", { name: eintrag, exact: true }).click();
  await page.keyboard.press("Escape");
});

Then("zeigt die Zeichenfläche Flächen in {string}", async ({ page }, farbe: string) => {
  await expect.poll(async () => farbPixel(page, await zeichenflaeche(page).screenshot(), farbe), { timeout: 20_000, message: `Pixel in ${farbe}` }).toBeGreaterThan(200);
});

Then("zeigt die Zeichenfläche keine Flächen in {string}", async ({ page }, farbe: string) => {
  await expect.poll(async () => farbPixel(page, await zeichenflaeche(page).screenshot(), farbe), { timeout: 20_000, message: `Pixel in ${farbe}` }).toBeLessThan(20);
});

Then("ist die Modes-Schaltfläche in der linken Werkzeugleiste als aktiv markiert", async ({ page }) => {
  await expect(werkzeugleiste(page).getByRole("button", { name: "Modes", exact: true })).toHaveAttribute("aria-pressed", "true");
});

Then("liegt {string} im Dokument weiter rechts als X {int}", async ({ moqli, welt }, ebene: string, x: number) => {
  await expect.poll(async () => Math.round((await lage(moqli, welt, id(welt, `ebene:${ebene}`))).x), { timeout: 15_000 }).toBeGreaterThan(x);
});

// ---------- Sprachansicht (Texte in einer Übersetzung zeigen, Pfade als Überlagerung) ----------

/** Zahl der Pixel, in denen sich zwei PNGs unterscheiden (Dekodieren im Browser) */
async function unterschied(page: import("@playwright/test").Page, a: Buffer, b: Buffer): Promise<number> {
  return page.evaluate(async ({ a, b }) => {
    const lesen = async (b64: string) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext("2d")!;
      g.drawImage(bmp, 0, 0);
      return g.getImageData(0, 0, bmp.width, bmp.height).data;
    };
    const [x, y] = [await lesen(a), await lesen(b)];
    if (x.length !== y.length) return Number.MAX_SAFE_INTEGER;
    let n = 0;
    for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i]! - y[i]!) + Math.abs(x[i + 1]! - y[i + 1]!) + Math.abs(x[i + 2]! - y[i + 2]!) > 24) n++;
    return n;
  }, { a: a.toString("base64"), b: b.toString("base64") });
}

When("ich mir die Zeichenfläche merke", async ({ page, welt }) => {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(500);
  (welt as any).flaecheVorher = await zeichenflaeche(page).screenshot();
});

When("ich in der linken Werkzeugleiste unter „Sprache“ die Texte in {string} zeige", async ({ page }, code: string) => {
  await werkzeugleiste(page).getByRole("button", { name: /^Sprache/ }).click();
  await page.getByRole("menuitemradio", { name: code === "" ? "Wie im Entwurf" : new RegExp(`\\(${code}\\)$`) }).click();
  await page.keyboard.press("Escape");
});

Then("sieht die Zeichenfläche anders aus als vorher", async ({ page, welt }) => {
  await expect.poll(async () => unterschied(page, (welt as any).flaecheVorher, await zeichenflaeche(page).screenshot()), { timeout: 20_000 }).toBeGreaterThan(50);
});

Then("sieht die Zeichenfläche wieder aus wie vorher", async ({ page, welt }) => {
  await page.mouse.move(2, 2);
  await expect.poll(async () => unterschied(page, (welt as any).flaecheVorher, await zeichenflaeche(page).screenshot()), { timeout: 20_000 }).toBeLessThan(20);
});

Then("zeigt die linke Werkzeugleiste die Sprache {string}", async ({ page }, kuerzel: string) => {
  await expect(werkzeugleiste(page).getByRole("button", { name: `Sprache ${kuerzel}` })).toBeVisible();
});
