/**
 * Zuschauer seitenweise bearbeiteter Dateien (docs/19, Phase 6, Strang AH, MOQLI-T393 … T395, T400): Fremde Änderungen an
 * einer nur angesehenen Seite kommen als geänderte Ebenen (`yview`, Abo `view:<Seite>`), ohne das Seiten-Doc zu laden;
 * angehängte Seiten ohne eigene Änderungen gibt der Browser nach einer Ruhezeit wieder ab (`moqli.ruhezeit`). T395 misst den
 * JS-Heap eines Zuschauer-Tabs der großen Seite mit fremden Änderungen in beiden Modi (`moqli.zuschauer`).
 */
import type { Page } from "@playwright/test";
import { expect, Given, Then, When } from "./fixtures.ts";
import { ebenenBaum } from "./ki.steps.ts";
import { seitenId } from "./seitenweise.steps.ts";
import { heapNachGc } from "./huelle.steps.ts";
import { PORT } from "../support/konto.ts";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const KNOTEN = Number(process.env["E2E_BIGFILE_KNOTEN"] ?? (process.env["E2E_BIGFILE"] === "1" ? 100_000 : 30_000));

interface LiveStats { viewPatches: number; viewReloads: number; released: string[] }
const angehaengt = (page: Page, seite: string) => page.evaluate((id) => {
  const l = (window as unknown as { __moqliLive?: { attached(): string[] } }).__moqliLive;
  return !!l && l.attached().includes(id);
}, seite);
const statistik = (page: Page) => page.evaluate(() => (window as unknown as { __moqliLive?: { stats: LiveStats } }).__moqliLive?.stats);

// ---------- kleine Datei (Testdaten aus huelle.steps.ts) ----------

Given("angesehene Seiten gibt mein Browser nach {int} Sekunden Ruhe wieder ab", async ({ page }, s: number) => {
  await page.addInitScript((v) => { try { localStorage.setItem("moqli.ruhezeit", String(v)); } catch { /* ohne Speicher */ } }, s);
});

Then("hat mein Browser die Änderung als geänderte Ebenen bekommen", async ({ page }) => {
  await expect.poll(async () => (await statistik(page))?.viewPatches ?? 0, { timeout: 15_000 }).toBeGreaterThan(0);
});

Then("hält mein Browser die Seite {string} zum Bearbeiten", async ({ page, welt }, seite: string) => {
  await expect.poll(() => angehaengt(page, seitenId(welt, seite)), { timeout: 15_000 }).toBe(true);
});

Then("gibt mein Browser die Seite {string} nach der Ruhezeit wieder ab", async ({ page, welt }, seite: string) => {
  const id = seitenId(welt, seite);
  await expect.poll(() => angehaengt(page, id), { timeout: 20_000 }).toBe(false);
  expect((await statistik(page))?.released ?? []).toContain(id);
  // weiter sichtbar: als Ansicht
  await expect(ebenenBaum(page)).toBeVisible();
});

Then("hält mein Browser die Seite {string} dafür nicht wieder zum Bearbeiten", async ({ page, welt }, seite: string) => {
  await page.waitForTimeout(1000);
  expect(await angehaengt(page, seitenId(welt, seite))).toBe(false);
});

// ---------- große Seite (Testkörper aus hauptthread.steps.ts) ----------

interface Zuschauer {
  knoten: number; seitenKnoten?: number; aenderungen: number;
  heapOffenMb: number; heapNachMb: number;
  /** Zeit von der Änderung (Antwort des Servers) bis zur Anzeige im Ebenenpanel, je Änderung */
  sichtbarMs: number[];
  angehaengtDanach: boolean;
  statistik?: LiveStats;
}

When("ich der großen Seite im Zuschauermodus {string} zusehe, während eine andere Person {int} Änderungen macht, und den Speicher messe", async ({ page, moqli, welt, $testInfo }, modus: string, n: number) => {
  $testInfo.setTimeout(Math.max($testInfo.timeout, KNOTEN > 50_000 ? 2_400_000 : 900_000));
  const seite = welt.ids["grosse-seite"]!, ebene = welt.ids["erste-ebene-id"]!;
  await page.addInitScript((m) => {
    try { if (m === "Seiten-Doc") localStorage.setItem("moqli.zuschauer", "0"); else localStorage.removeItem("moqli.zuschauer"); } catch { /* ohne Speicher */ }
  }, modus);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await page.goto(`/file/${welt.dateiId}?partial=1&edit=1&page=${encodeURIComponent(seite)}`);
  await expect(ebenenBaum(page).getByText(welt.ids["erste-ebene"]!, { exact: true }).first()).toBeVisible({ timeout: 600_000 });
  await expect(page.getByRole("button", { name: "Bearbeiten beenden" })).toBeVisible({ timeout: 600_000 });
  await expect.poll(() => page.evaluate((id) => !!(window as any).__moqliLive?.viewed().includes(id), seite), { timeout: 300_000 }).toBe(true);
  await page.waitForTimeout(2000);
  const heapOffenMb = await heapNachGc(cdp);
  const sichtbarMs: number[] = [];
  const lauf = ((welt as any).zuschauerLauf = ((welt as any).zuschauerLauf ?? 0) + 1);
  for (let i = 1; i <= n; i++) {
    const name = `Fremd ${lauf}.${i}`;
    await moqli.aendern(welt.dateiId!, [{ op: "update", id: ebene, props: { name } }], "Umbenennen (zweite Person)");
    const t = Date.now();
    await expect(ebenenBaum(page).getByText(name, { exact: true }).first()).toBeVisible({ timeout: 120_000 });
    sichtbarMs.push(Date.now() - t);
    welt.ids["erste-ebene"] = name;
  }
  await page.waitForTimeout(2000);
  const heapNachMb = await heapNachGc(cdp);
  await cdp.detach().catch(() => {});
  const m: Zuschauer = {
    knoten: KNOTEN, seitenKnoten: (welt as any).seitenKnoten, aenderungen: n, heapOffenMb, heapNachMb, sichtbarMs,
    angehaengtDanach: await angehaengt(page, seite), statistik: await statistik(page),
  };
  ((welt as any).zuschauer ??= {})[modus] = m;
  console.log(`[leistung] Zuschauer ${modus}: ${JSON.stringify({ ...m, statistik: undefined })}`);
});

Then("hält der Zuschauer-Tab mit Knoten-Updates kein Seiten-Doc und weniger Speicher als mit Seiten-Doc, und die Messwerte stehen im Bericht", async ({ welt, $testInfo }) => {
  const m = (welt as any).zuschauer as Record<string, Zuschauer>;
  const median = (l: number[]) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)] ?? 0;
  const text = Object.entries(m).map(([k, v]) => `${k}: Heap offen ${v.heapOffenMb} MB → nach ${v.aenderungen} fremden Änderungen ${v.heapNachMb} MB, `
    + `sichtbar nach Median ${median(v.sichtbarMs)} ms (erste ${v.sichtbarMs[0]} ms), Seiten-Doc ${v.angehaengtDanach ? "angehängt" : "nicht angehängt"}`).join("; ");
  console.log(`[leistung] Zuschauer ${KNOTEN} Knoten ${text}`);
  $testInfo.annotations.push({ type: "leistung", description: text });
  await $testInfo.attach("Leistung", { body: JSON.stringify(m, null, 2), contentType: "application/json" });
  const datei = join(dirname($testInfo.config.configFile ?? "."), PORT === "4810" ? "reports" : `reports/${PORT}`, "leistung.jsonl");
  mkdirSync(dirname(datei), { recursive: true });
  appendFileSync(datei, `${JSON.stringify({ zeit: new Date().toISOString(), szenario: $testInfo.title, ...m })}\n`);
  const neu = m["Knoten-Updates"]!, alt = m["Seiten-Doc"]!;
  expect(neu.angehaengtDanach, "Knoten-Updates: Seite bleibt Ansicht").toBe(false);
  expect(neu.statistik?.viewPatches ?? 0, "Knoten-Updates angewandt").toBeGreaterThan(0);
  expect(alt.angehaengtDanach, "Vergleich: fremde Änderung hängt das Seiten-Doc an").toBe(true);
  expect(neu.heapNachMb, "Zuschauer mit Knoten-Updates hält weniger").toBeLessThan(alt.heapNachMb);
});

