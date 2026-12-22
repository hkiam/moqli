/**
 * Schritte für „Große Dateien seitenweise ansehen“ (docs/19, Phase 1.1/2.4–2.6, MOQLI-T307 … T314): Viewer mit
 * `?partial=1` bzw. automatisch ab 20.000 Ebenen. Geprüft werden die Anfragen des Browsers (Seitenpakete statt
 * Volldokument), die gezeichneten Pixel einer Instanz und die Hinweise im UI. Testdaten über propose_changes; vor dem
 * Öffnen als Version gespeichert, damit der Viewer nicht automatisch in den Live-Stand wechselt.
 */
import type { Page } from "@playwright/test";
import { expect, Given, Then, When, type MoqliApi, type Welt } from "./fixtures.ts";
import { seitenZeile, zeichenflaeche } from "../support/editor.ts";
import { ebenenBaum } from "./ki.steps.ts";
import { imPlayer, lage, player } from "../support/prototyping.ts";

interface Mitschnitt { urls: string[]; konsole: string[] }

export const mitschnitt = (welt: Welt): Mitschnitt => ((welt as any).seitenweise ??= { urls: [], konsole: [] });

export function beobachten(page: Page, welt: Welt) {
  const m = mitschnitt(welt);
  if ((welt as any).seitenweiseAn) return;
  (welt as any).seitenweiseAn = true;
  page.on("request", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/files/")) m.urls.push(`${r.method()} ${u.pathname}${u.search}${r.postData() ? ` ${r.postData()}` : ""}`); });
  page.on("console", (c) => { if (c.type() === "error") m.konsole.push(c.text()); });
  page.on("pageerror", (e) => m.konsole.push(e.message));
}

export const seitenId = (welt: Welt, name: string) => {
  const id = welt.ids[`seite:${name}`];
  if (!id) throw new Error(`Unbekannte Seite „${name}“`);
  return id;
};

/** Anfragen nach dem Paket einer Seite (GET mit pages=<id>) */
const paketAnfragen = (welt: Welt, seite: string) => {
  const id = encodeURIComponent(seitenId(welt, seite));
  return mitschnitt(welt).urls.filter((u) => u.startsWith("GET ") && u.includes("/package?") && new RegExp(`pages=([^&]*,)?${id}(,|&|$)`).test(u));
};

/** Pixel einer Farbe in einem PNG zählen (Dekodieren im Browser, ohne Zusatzpakete) */
export async function farbPixel(page: Page, png: Buffer, hex: string): Promise<number> {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return page.evaluate(async ({ b64, rgb }) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext("2d")!;
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i]! - rgb[0]!) < 12 && Math.abs(d[i + 1]! - rgb[1]!) < 12 && Math.abs(d[i + 2]! - rgb[2]!) < 12) n++;
    return n;
  }, { b64: png.toString("base64"), rgb });
}

export async function seitenweiseOeffnen(page: Page, welt: Welt, seite: string, zusatz = "&partial=1") {
  beobachten(page, welt);
  await page.goto(`/file/${welt.dateiId}?page=${encodeURIComponent(seitenId(welt, seite))}${zusatz}`);
}

async function inPaketen(moqli: MoqliApi, dateiId: string, gruppen: unknown[][], paket = 500) {
  let ops: unknown[] = [];
  const refs: Record<string, string> = {};
  for (const g of gruppen) {
    if (ops.length + g.length > paket) { Object.assign(refs, await moqli.aendern(dateiId, ops, "Seitenweise-Aufbau")); ops = []; }
    ops.push(...g);
  }
  if (ops.length) Object.assign(refs, await moqli.aendern(dateiId, ops, "Seitenweise-Aufbau"));
  return refs;
}

// ---------- Testdaten ----------

Given("eine Datei mit dem Bildschirm {string} auf der Seite {string} und dem Bildschirm {string} auf der Seite {string}", async ({ moqli, welt }, a: string, sa: string, b: string, sb: string) => {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Seitenweise ${welt.lauf}`);
  welt.dateiId = f.id;
  const refs = await moqli.aendern(f.id, [
    { op: "page", ref: "p1", name: sa },
    { op: "create", ref: "a", type: "frame", parent: "$p1", props: { name: a, x: 0, y: 0, width: 390, height: 844, fill: "#ffffff" } },
    { op: "page", ref: "p2", name: sb },
    { op: "create", ref: "b", type: "frame", parent: "$p2", props: { name: b, x: 0, y: 0, width: 390, height: 844, fill: "#ffffff" } },
  ]);
  welt.ids[`seite:${sa}`] = refs["p1"]!; welt.ids[`seite:${sb}`] = refs["p2"]!;
  welt.ids[`frame:${a}`] = refs["a"]!; welt.ids[`frame:${b}`] = refs["b"]!;
});

Given("im Bildschirm {string} führt die Schaltfläche {string} bei Klick zu {string}", async ({ moqli, welt }, frame: string, name: string, ziel: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "create", ref: "n", type: "rectangle", parent: welt.ids[`frame:${frame}`], props: { name, x: 95, y: 400, width: 200, height: 60, fill: "#3366ff" } }]);
  welt.ids[`ebene:${name}`] = refs["n"]!;
  await moqli.aendern(welt.dateiId!, [{ op: "update", id: refs["n"], props: { interactions: [{ trigger: "click", navigate: welt.ids[`frame:${ziel}`] }] } }]);
});

Given("eine Datei mit {int} Seiten zu je {int} Bildschirmen mit je {int} Ebenen und Instanzen einer Komponente von einer eigenen Seite", async ({ moqli, welt, $testInfo }, seiten: number, frames: number, kinder: number) => {
  $testInfo.setTimeout(Math.max(120_000, seiten * frames * kinder * 15));
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Seitenweise groß ${welt.lauf}`);
  welt.dateiId = f.id;
  const kopf = await moqli.aendern(f.id, [
    { op: "page", ref: "lib", name: "Bausteine" },
    { op: "create", ref: "k", type: "component", parent: "$lib", props: { name: "Kachel", x: 0, y: 0, width: 300, height: 120, fill: "#c50f1f" } },
    ...Array.from({ length: seiten }, (_, i) => ({ op: "page", ref: `p${i}`, name: `Teil ${i + 1}` })),
  ]);
  welt.ids["seite:Bausteine"] = kopf["lib"]!;
  for (let i = 0; i < seiten; i++) welt.ids[`seite:Teil ${i + 1}`] = kopf[`p${i}`]!;
  const gruppen: unknown[][] = [];
  const spalten = Math.ceil(Math.sqrt(frames));
  for (let s = 0; s < seiten; s++) {
    for (let i = 0; i < frames; i++) {
      const ref = `f${s}_${i}`;
      const g: unknown[] = [{ op: "create", ref, type: "frame", parent: kopf[`p${s}`], props: { name: `T${s + 1} Bildschirm ${i + 1}`, x: (i % spalten) * 500, y: Math.floor(i / spalten) * 900, width: 400, height: 800, fill: "#ffffff" } }];
      g.push({ op: "instance", component: kopf["k"], parent: `$${ref}`, props: { x: 50, y: 20 } });
      for (let k = 1; k < kinder; k++) g.push({ op: "create", type: "rectangle", parent: `$${ref}`, props: { name: `E ${s + 1}.${i + 1}.${k}`, x: 10 + (k % 5) * 76, y: 160 + Math.floor(k / 5) * 60, width: 66, height: 50, fill: "#e0e0e0" } });
      gruppen.push(g);
    }
  }
  await inPaketen(moqli, f.id, gruppen);
});

Given("der Server kennt keine Seitenpakete", async ({ page }) => {
  // wie ein älterer Server: allgemeines 404 der API für den Paket-Endpunkt
  await page.route("**/api/files/*/package**", (r) => r.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "Nicht gefunden" }) }));
});

Given("die Verbindung bricht beim Laden der Seite ab", async ({ page }) => {
  await page.route("**/api/files/*/package**", (r) => r.abort("connectionreset"));
});

// ---------- Öffnen und Bedienen ----------

When("ich die Datei seitenweise auf der Seite {string} öffne", async ({ page, welt }, seite: string) => {
  await seitenweiseOeffnen(page, welt, seite);
  await expect(ebenenBaum(page)).toBeVisible({ timeout: 30_000 });
});

When("ich die Datei seitenweise auf der Seite {string} öffnen will", async ({ page, welt }, seite: string) => {
  await seitenweiseOeffnen(page, welt, seite);
});

When("ich die Datei ohne Zusatz auf der Seite {string} öffne", async ({ page, welt }, seite: string) => {
  await seitenweiseOeffnen(page, welt, seite, "");
  await expect(ebenenBaum(page)).toBeVisible({ timeout: 60_000 });
});

When("ich in der Seitenliste die Seite {string} öffne", async ({ page }, seite: string) => {
  await seitenZeile(page, seite).click();
});

When("ich die Datei seitenweise ab dem Bildschirm {string} präsentiere", async ({ page, welt }, frame: string) => {
  beobachten(page, welt);
  const seite = Object.entries(welt.ids).find(([k]) => k.startsWith("seite:"))![1];
  await page.goto(`/file/${welt.dateiId}?page=${encodeURIComponent(seite)}&present=${encodeURIComponent(welt.ids[`frame:${frame}`]!)}&partial=1`);
  await expect(player(page)).toHaveAttribute("data-screen", welt.ids[`frame:${frame}`]!, { timeout: 30_000 });
});

When("ich im seitenweise geladenen Player auf {string} klicke", async ({ page, moqli, welt }, name: string) => {
  const ziel = await lage(moqli, welt, welt.ids[`ebene:${name}`]!);
  const screen = await lage(moqli, welt, (await player(page).getAttribute("data-screen"))!);
  const p = await imPlayer(page, screen, ziel.x - screen.x + ziel.w / 2, ziel.y - screen.y + ziel.h / 2);
  await page.mouse.click(p.x, p.y);
});

When("ich das Bearbeiten in der seitenweise geladenen Datei einschalte", async ({ page }) => {
  await page.getByRole("button", { name: "Bearbeiten (gemeinsam, live)" }).click();
  await expect(page.getByRole("button", { name: "Bearbeiten beenden" })).toBeVisible({ timeout: 30_000 });
});

When("ich das Bearbeiten beende", async ({ page }) => {
  await page.getByRole("button", { name: "Bearbeiten beenden" }).click();
  await expect(page.getByRole("button", { name: "Bearbeiten (gemeinsam, live)" })).toBeVisible();
});

// ---------- Prüfungen ----------

Then("hat der Browser nur das Seitenpaket der Seite {string} geladen und nicht das ganze Dokument", async ({ welt }, seite: string) => {
  await expect.poll(() => paketAnfragen(welt, seite).length).toBe(1);
  expect(mitschnitt(welt).urls.filter((u) => /\/document(\?|$)/.test(u.split(" ")[1]!))).toEqual([]);
});

Then("lädt der Browser das Seitenpaket der Seite {string} nach", async ({ welt }, seite: string) => {
  await expect.poll(() => paketAnfragen(welt, seite).length).toBe(1);
});

Then("wurde das Seitenpaket der Seite {string} nur einmal geladen", async ({ welt }, seite: string) => {
  expect(paketAnfragen(welt, seite).length).toBe(1);
});

Then("wurde das Seitenpaket der Seite {string} nicht geladen", async ({ welt }, seite: string) => {
  expect(paketAnfragen(welt, seite)).toEqual([]);
});

Then("zeigt das Ebenenpanel die Ebene {string}", async ({ page }, name: string) => {
  await expect(ebenenBaum(page).getByText(name, { exact: true }).first()).toBeVisible({ timeout: 20_000 });
});

Then("zeigt die Fläche die Instanz von {string} in ihrer Farbe", async ({ page }, komp: string) => {
  const farbe = komp === "Knopf" ? "#0f6cbd" : "#c50f1f";
  await expect.poll(async () => farbPixel(page, await zeichenflaeche(page).screenshot(), farbe), { timeout: 20_000, message: `Pixel der Instanz von „${komp}“` }).toBeGreaterThan(20);
});

Then("sehe ich den Hinweis, dass die Datei seitenweise geladen ist", async ({ page }) => {
  await expect(page.getByText(/Große Datei: seitenweise geladen/).first()).toBeVisible({ timeout: 20_000 });
});

Then("zeigt der Player den Bildschirm {string} der anderen Seite", async ({ page, welt }, name: string) => {
  await expect(player(page)).toHaveAttribute("data-screen", welt.ids[`frame:${name}`]!, { timeout: 20_000 });
  // nachgeladen per POST (Ziel auf einer noch nicht geladenen Seite)
  expect(mitschnitt(welt).urls.some((u) => u.startsWith("POST ") && u.includes("/package") && u.includes(welt.ids[`frame:${name}`]!))).toBe(true);
});

Then("zeigt die Browser-Konsole beim seitenweisen Laden keine Fehler", async ({ welt }) => {
  expect(mitschnitt(welt).konsole.filter((t) => !/favicon|ResizeObserver/.test(t))).toEqual([]);
});

Then("sehe ich die Schaltfläche „Zur Übersicht“", async ({ page }) => {
  await expect(page.getByRole("button", { name: "Zur Übersicht" })).toBeVisible();
});
