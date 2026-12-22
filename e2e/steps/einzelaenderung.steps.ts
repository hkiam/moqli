/**
 * Schritte für „21 Leistung – Einzeländerungen auf großen Seiten“ (docs/19, „Stand Einzeländerungen auf großen Seiten“):
 * Testkörper mit sichtbarer Bibliotheksseite (≈ 70 % der Knoten, bei 30k ≈ 21.000, bei 100k ≈ 70.000 Ebenen) im
 * gemeinsamen Bearbeiten öffnen, zur Bibliotheksseite wechseln und dort nacheinander eine Ebene umbenennen, ihre
 * Füllung, ihre Position (X im Inspektor) und ihre Sichtbarkeit ändern. Je Änderung: Zeit bis zur Sendung (POST an
 * `/sync/page:…`) und die langen Aufgaben des Hauptthreads (PerformanceObserver „longtask“) in diesem Abschnitt.
 *
 * Ursachensuche: `E2E_PROFIL=<datei>` schreibt je Änderung ein CPU-Profil (`<datei>-<änderung>.cpuprofile`),
 * `E2E_SPUR=<datei>` einen Chrome-Trace (`<datei>-<änderung>.json`); Web-App dafür mit `npx vite build --minify false`
 * bauen. Größe wie in grossdatei.steps.ts (E2E_BIGFILE=1 → 100.000 Knoten, E2E_BIGFILE_KNOTEN=<n>).
 */
import type { CDPSession, Locator, Page } from "@playwright/test";
import { expect, Given, Then, When, type MoqliApi, type Welt } from "./fixtures.ts";
import { PORT } from "../support/konto.ts";
import { inspektor, inspektorFeld, seitenZeile, zeichenflaeche } from "../support/editor.ts";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generateBigfile, moqliFile } from "../../tools/bigfile/generate.ts";
import type { Node } from "../../packages/model/src/index.ts";

const KNOTEN = Number(process.env["E2E_BIGFILE_KNOTEN"] ?? (process.env["E2E_BIGFILE"] === "1" ? 100_000 : 30_000));
const r1 = (n: number) => Math.round(n * 10) / 10;

interface Aenderung { aenderung: string; bisAbgeschicktMs: number; bisGesendetMs: number; laengsteMs: number; summeMs: number; anzahl: number; aufgaben: number[] }
interface Messung { knoten: number; seitenKnoten: number; ladenMs?: number; aenderungen: Aenderung[] }

let cache: { bytes: Buffer; seite: string; ebene: string; ebeneId: string; seitenKnoten: number; knoten: number } | undefined;
/** Testkörper, dessen Bibliotheksseite sichtbar ist (Seite „Bibliothek“ statt der internen, sonst gleich) */
function testkoerper() {
  if (cache) return cache;
  const big = generateBigfile({ nodes: KNOTEN, seed: 1, name: `Große Bibliothek (synthetisch, ${Math.round(KNOTEN / 1000)}k, Einzeländerungen)` });
  const doc = big.doc;
  const index = new Map<string, Node[]>();
  for (const n of Object.values(doc.nodes) as Node[]) if (n.parentId) (index.get(n.parentId) ?? index.set(n.parentId, []).get(n.parentId)!).push(n);
  for (const l of index.values()) l.sort((a, b) => (a.position < b.position ? -1 : 1));
  const lib = index.get(doc.rootId)!.find((p) => p.internal)!;
  doc.nodes[lib.id] = { ...lib, internal: false, name: "Bibliothek" };
  let anzahl = 0;
  const offen = [lib.id];
  while (offen.length) for (const k of index.get(offen.pop()!) ?? []) { anzahl++; offen.push(k.id); }
  // oberste Ebene der Bibliotheksseite, die in der Ebenenliste zuoberst steht (Liste zeigt die vorderste zuerst)
  const oben = index.get(lib.id)!;
  cache = { bytes: Buffer.from(moqliFile(big)), seite: "Bibliothek", ebene: oben[oben.length - 1]!.name, ebeneId: oben[oben.length - 1]!.id, seitenKnoten: anzahl, knoten: Object.keys(doc.nodes).length };
  return cache;
}

Given("der synthetische Testkörper mit sichtbarer großer Bibliotheksseite ist als Datei angelegt", async ({ moqli, welt, $testInfo }) => {
  $testInfo.setTimeout(KNOTEN > 50_000 ? 1_200_000 : 600_000);
  const k = testkoerper();
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E Einzeländerungen ${welt.lauf}`);
  const r = await moqli.ctx.post(`/api/projects/${welt.projektId}/files`, {
    multipart: { file: { name: `einzelaenderungen-${welt.lauf}.moqli`, mimeType: "application/octet-stream", buffer: k.bytes } },
    timeout: 300_000,
  });
  expect(r.status(), await r.text()).toBe(201);
  const [f] = await r.json();
  welt.dateiId = f.id;
  (welt as any).einzel = { knoten: k.knoten, seitenKnoten: k.seitenKnoten, aenderungen: [] } satisfies Messung;
});

When("ich die große Bibliotheksseite im gemeinsamen Bearbeiten öffne", async ({ page, welt }) => {
  const k = testkoerper();
  const m: Messung = (welt as any).einzel;
  await page.addInitScript(() => {
    const w = window as unknown as { __moqliLongTasks: { start: number; dur: number }[] };
    w.__moqliLongTasks = [];
    try {
      new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__moqliLongTasks.push({ start: e.startTime, dur: e.duration }); })
        .observe({ type: "longtask", buffered: true });
    } catch { /* ohne Long-Task-API: keine Werte */ }
  });
  await page.goto(`/file/${welt.dateiId}?edit=1`);
  await expect(page.getByRole("button", { name: "Bearbeiten beenden" })).toBeVisible({ timeout: 600_000 });
  const t = Date.now();
  await seitenZeile(page, k.seite).click();
  await expect(page.locator(`[data-layer-id="${k.ebeneId}"]`)).toBeVisible({ timeout: 600_000 });
  m.ladenMs = Date.now() - t;
  // Szene, Bilder und Nacharbeiten des Seitenwechsels abklingen lassen; das Übersichtsraster füllt sich schrittweise –
  // ohne GPU (Software-WebGL) kostet jedes Bild dabei Sekunden, das gehört zum Laden, nicht zur Einzeländerung
  await page.waitForTimeout(3000);
  await page.waitForFunction(() => ((window as unknown as { __moqliDraw?: { pending: number } }).__moqliDraw?.pending ?? 0) === 0, undefined, { timeout: 300_000, polling: 1000 }).catch(() => {});
});

/** eine Änderung ausführen, bis zur Sendung an den Server warten und die langen Aufgaben dazwischen auswerten */
async function messen(page: Page, cdp: CDPSession, m: Messung, name: string, ausfuehren: () => Promise<void>) {
  const profil = process.env["E2E_PROFIL"], spur = process.env["E2E_SPUR"];
  const datei = (basis: string, endung: string) => basis.replace(new RegExp(`(\\${endung})?$`), `-${name.replace(/\W+/g, "-")}${endung}`);
  if (profil) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 500 }); await cdp.send("Profiler.start"); }
  if (spur) await page.context().browser()!.startTracing(page, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "v8", "blink.user_timing"] });
  const t0 = await page.evaluate(() => performance.now());
  const s = Date.now();
  const istSendung = (r: { method(): string; url(): string }) => r.method() === "POST" && decodeURIComponent(new URL(r.url()).pathname).includes("/sync/page:");
  // abgeschickt (Browser) bzw. bestätigt (Antwort des Servers)
  let bisAbgeschicktMs = -1;
  void page.waitForRequest(istSendung, { timeout: 900_000 }).then(() => { bisAbgeschicktMs = Date.now() - s; }, () => {});
  const gesendet = page.waitForResponse((r) => istSendung(r.request()), { timeout: 900_000 });
  await ausfuehren();
  await (await gesendet).finished();
  const bisGesendetMs = Date.now() - s;
  // Nacharbeiten nach der Sendung (Prüfungen, Ebenenliste) mit erfassen
  await page.waitForTimeout(1500);
  const tasks = (await page.evaluate(() => (window as unknown as { __moqliLongTasks?: { start: number; dur: number }[] }).__moqliLongTasks ?? [])).filter((x) => x.start >= t0);
  if (spur) writeFileSync(datei(spur, ".json"), await page.context().browser()!.stopTracing());
  if (profil) writeFileSync(datei(profil, ".cpuprofile"), JSON.stringify((await cdp.send("Profiler.stop")).profile));
  const a: Aenderung = {
    aenderung: name, bisAbgeschicktMs, bisGesendetMs,
    laengsteMs: r1(tasks.reduce((x, y) => Math.max(x, y.dur), 0)), summeMs: r1(tasks.reduce((x, y) => x + y.dur, 0)), anzahl: tasks.length,
    aufgaben: tasks.map((x) => Math.round(x.dur)).sort((x, y) => y - x).slice(0, 8),
  };
  m.aenderungen.push(a);
  console.log(`[leistung] ${name}: abgeschickt nach ${a.bisAbgeschicktMs} ms, bestätigt nach ${a.bisGesendetMs} ms, längste Aufgabe ${a.laengsteMs} ms, lange Aufgaben ${a.anzahl} / ${a.summeMs} ms (${a.aufgaben.join(", ")})`);
}

When("ich dort eine Ebene umbenenne, ihre Füllung, Position und Sichtbarkeit ändere und die Blockaden je Änderung messe", async ({ page, welt, $testInfo }) => {
  $testInfo.setTimeout($testInfo.timeout + 1_200_000);
  const k = testkoerper();
  const m: Messung = (welt as any).einzel;
  const cdp = await page.context().newCDPSession(page);
  // Playwright-Trace (retain-on-failure) nimmt vor jeder Aktion ein DOM-Abbild im Seiten-Thread auf – bei Tausenden
  // Zeilen ≈ 0,5 s, das wäre in der Messung; für die Messung anhalten, danach wieder aufnehmen
  const tracing = page.context().tracing;
  const traceAus = await tracing.stopChunk().then(() => true, () => false);
  const neu = `${k.ebene} geändert`;
  // Zeile über ihre ID (CSS): Rollen-Abfragen über die ganze Ebenenliste (Tausende Zeilen) kosten im Seiten-Thread selbst
  // Hunderte Millisekunden und fielen sonst in die Messung
  const zeile = page.locator(`[data-layer-id="${k.ebeneId}"]`);
  // Klicks als Ereignis statt mit Trefferprüfung: Playwrights elementsFromPoint über Tausende Zeilen kostet ≈ 80 ms im
  // Seiten-Thread, mitten in der Aufgabe, die das Ereignis verarbeitet
  await messen(page, cdp, m, "umbenennen", async () => {
    await zeile.locator(".name").dispatchEvent("dblclick");
    const feld = zeile.locator('input[aria-label="Ebenenname"]');
    await feld.fill(neu);
    await feld.press("Enter");
  });
  await expect(zeile.locator(".name")).toHaveText(neu);
  // auswählen (Klick in die Zeile) – der Inspektor zeigt dann die Ebene
  await zeile.locator(".name").click();
  // Felder vor der Messung über Rollen suchen und markieren; in der Messung nur noch per CSS ansprechen
  const markieren = async (l: Locator, name: string) => {
    await l.evaluate((el, n) => el.setAttribute("data-e2e-mess", n), name);
    return page.locator(`[data-e2e-mess="${name}"]`);
  };
  const hexRolle = inspektor(page).getByRole("textbox", { name: "Füllung (Hex)" }).first();
  if (await hexRolle.count()) {
    const hex = await markieren(hexRolle, "hex");
    await messen(page, cdp, m, "Füllung", async () => { await hex.fill("12ab34"); await hex.press("Enter"); });
  } else {
    const knopf = await markieren(inspektor(page).getByRole("button", { name: "Füllung", exact: true }).last(), "fuellung");
    await messen(page, cdp, m, "Füllung", async () => { await knopf.dispatchEvent("click"); });
  }
  const x = await markieren(inspektorFeld(page, "X"), "x");
  const alt = Number((await x.inputValue()).replace(",", ".")) || 0;
  await messen(page, cdp, m, "Position", async () => { await x.fill(String(Math.round(alt) + 40)); await x.press("Enter"); });
  await zeile.hover();
  await messen(page, cdp, m, "Sichtbarkeit", async () => {
    await zeile.locator('[aria-label="Ausblenden"]').dispatchEvent("click");
  });
  await cdp.detach().catch(() => {});
  if (traceAus) await tracing.startChunk().catch(() => {});
});

Then("kommt jede Einzeländerung mit höchstens {int} ms längster Blockade an und wird gesendet", async ({ welt, $testInfo }, grenze: number) => {
  const m: Messung = (welt as any).einzel;
  const text = `Einzeländerungen ${m.knoten} Knoten, Bibliotheksseite ${m.seitenKnoten} Ebenen (Seite laden ${m.ladenMs} ms): `
    + m.aenderungen.map((a) => `${a.aenderung} ${a.bisGesendetMs} ms / längste ${a.laengsteMs} ms`).join(", ");
  console.log(`[leistung] ${text}`);
  $testInfo.annotations.push({ type: "leistung", description: text });
  await $testInfo.attach("Leistung", { body: JSON.stringify(m, null, 2), contentType: "application/json" });
  const datei = join(dirname($testInfo.config.configFile ?? "."), PORT === "4810" ? "reports" : `reports/${PORT}`, "leistung.jsonl");
  mkdirSync(dirname(datei), { recursive: true });
  appendFileSync(datei, `${JSON.stringify({ zeit: new Date().toISOString(), szenario: $testInfo.title, ...m })}\n`);
  expect(m.aenderungen.map((a) => a.aenderung)).toEqual(["umbenennen", "Füllung", "Position", "Sichtbarkeit"]);
  // Grenzwert genau mit Grafikkarte (E2E_GPU=1) oder E2E_EINZEL_HART=1; im Standardlauf (Software-WebGL, Suite parallel
  // unter Last) mit fünffacher Reserve – vor der Behebung lagen dort einzelne Aufgaben bei Minuten
  const hart = process.env["E2E_GPU"] === "1" || process.env["E2E_EINZEL_HART"] === "1";
  for (const a of m.aenderungen) {
    expect(a.laengsteMs, `${a.aenderung}: längste Aufgabe`).toBeLessThanOrEqual(hart ? grenze : 5 * grenze);
    expect(a.bisGesendetMs, `${a.aenderung}: bis gesendet`).toBeLessThan(hart ? 10_000 : 30_000);
  }
});

// ---------- Einzeländerungen in einem Bildschirm mit 8.000 Ebenen (Strang AI, docs/19) ----------

/** Zähler der Szene (`__moqliScene`) und der Teilbilder (`__moqliSplit`) */
interface Szenenzaehler { updates: number; recorded: number; reused: number; composed: number; hitsSplit: number }
const szenenzaehler = (page: Page): Promise<Szenenzaehler> => page.evaluate(() => {
  const w = window as unknown as { __moqliScene?: { updates: number }; __moqliSplit?: { recorded: number; reused: number; composed: number; hitsSplit?: number } };
  return { updates: w.__moqliScene?.updates ?? 0, recorded: w.__moqliSplit?.recorded ?? 0, reused: w.__moqliSplit?.reused ?? 0, composed: w.__moqliSplit?.composed ?? 0, hitsSplit: w.__moqliSplit?.hitsSplit ?? 0 };
});
interface Ziehen { bewegungen: number; ms: number; bilder: number; laengstesBildMs: number; verschoben: number }
type MessungAi = Messung & { zaehler?: Record<string, Szenenzaehler>; ziehen?: Ziehen };

/** linke Kante der Ebene auf der Seite (Server-Stand) */
async function seitenX(moqli: MoqliApi, dateiId: string, id: string): Promise<number> {
  const n = await moqli.ok(moqli.q("get_node", { fileId: dateiId, nodeId: id }));
  return n.bounds.pageX as number;
}

When("ich den großen Bildschirm im gemeinsamen Bearbeiten öffne", async ({ page, welt }) => {
  const ebene = welt.ids["tiefe-ebene-id"];
  expect(ebene, "Testkörper ohne Fläche im großen Bildschirm").toBeTruthy();
  const m: MessungAi = { knoten: KNOTEN, seitenKnoten: (welt as any).seitenKnoten ?? 0, aenderungen: [] };
  (welt as any).einzel = m;
  await page.addInitScript(() => {
    const w = window as unknown as { __moqliLongTasks: { start: number; dur: number }[] };
    w.__moqliLongTasks = [];
    try {
      new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__moqliLongTasks.push({ start: e.startTime, dur: e.duration }); })
        .observe({ type: "longtask", buffered: true });
    } catch { /* ohne Long-Task-API: keine Werte */ }
  });
  const t = Date.now();
  // Seite und Ebene über die Adresse: die Fläche ist gleich gewählt, der Inspektor zeigt sie
  await page.goto(`/file/${welt.dateiId}?edit=1&page=${encodeURIComponent(welt.ids["grosse-seite"]!)}&node=${encodeURIComponent(ebene!)}`);
  await expect(page.getByRole("button", { name: "Bearbeiten beenden" })).toBeVisible({ timeout: 600_000 });
  await expect(inspektorFeld(page, "X")).toBeVisible({ timeout: 600_000 });
  m.ladenMs = Date.now() - t;
  await page.waitForTimeout(3000);
  await page.waitForFunction(() => ((window as unknown as { __moqliDraw?: { pending: number } }).__moqliDraw?.pending ?? 0) === 0, undefined, { timeout: 300_000, polling: 1000 }).catch(() => {});
});

When("ich eine Ebene darin umfärbe, verschiebe und mit der Maus ziehe und die Blockaden je Änderung messe", async ({ page, welt, moqli, $testInfo }) => {
  $testInfo.setTimeout($testInfo.timeout + 600_000);
  const m: MessungAi = (welt as any).einzel;
  const ebene = welt.ids["tiefe-ebene-id"]!;
  const cdp = await page.context().newCDPSession(page);
  const tracing = page.context().tracing;
  const traceAus = await tracing.stopChunk().then(() => true, () => false);
  const markieren = async (l: Locator, name: string) => {
    await l.evaluate((el, n) => el.setAttribute("data-e2e-mess", n), name);
    return page.locator(`[data-e2e-mess="${name}"]`);
  };
  try {
    const zaehler: Record<string, Szenenzaehler> = (m.zaehler = { start: await szenenzaehler(page) });
    // Füllung: Hex-Feld, bei an eine Variable gebundener Füllung (kein Hex-Feld) eine weitere Füllung hinzufügen
    await expect(inspektorFeld(page, "X")).toBeVisible();
    const hexRolle = inspektor(page).getByRole("textbox", { name: "Füllung (Hex)" }).first();
    if (await hexRolle.count()) {
      const hex = await markieren(hexRolle, "hex");
      await messen(page, cdp, m, "Füllung", async () => { await hex.fill("12ab34"); await hex.press("Enter"); });
    } else {
      const knopf = await markieren(inspektor(page).getByRole("button", { name: "Füllung", exact: true }).last(), "fuellung");
      await messen(page, cdp, m, "Füllung", async () => { await knopf.dispatchEvent("click"); });
    }
    zaehler["Füllung"] = await szenenzaehler(page);
    const x = await markieren(inspektorFeld(page, "X"), "x");
    const alt = Number((await x.inputValue()).replace(",", ".")) || 0;
    await messen(page, cdp, m, "Position", async () => { await x.fill(String(Math.round(alt) + 40)); await x.press("Enter"); });
    zaehler["Position"] = await szenenzaehler(page);
    // Ziehen: auf die Ebene zoomen (⇧2, sie liegt dann in der Mitte der Zeichenfläche) und mit der Maus in 40 Schritten
    // ziehen; dabei zählt die Seite ihre Bilder (requestAnimationFrame) und das längste davon
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Shift+Digit2");
    await page.waitForTimeout(1500);
    await page.waitForFunction(() => ((window as unknown as { __moqliDraw?: { pending: number } }).__moqliDraw?.pending ?? 0) === 0, undefined, { timeout: 120_000, polling: 500 }).catch(() => {});
    const box = (await zeichenflaeche(page).boundingBox())!;
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const vorher = await seitenX(moqli, welt.dateiId!, ebene);
    await page.evaluate(() => {
      const w = window as unknown as { __e2eBilder?: { n: number; last: number; longest: number; stop: boolean } };
      const b = (w.__e2eBilder = { n: 0, last: performance.now(), longest: 0, stop: false });
      const tick = (t: number) => { b.longest = Math.max(b.longest, t - b.last); b.last = t; b.n++; if (!b.stop) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    const s = Date.now();
    await messen(page, cdp, m, "Ziehen", async () => {
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      for (let i = 1; i <= 40; i++) { await page.mouse.move(cx + i * 3, cy + i * 2); await page.waitForTimeout(12); }
      await page.mouse.up();
    });
    const bilder = await page.evaluate(() => { const b = (window as unknown as { __e2eBilder: { n: number; longest: number; stop: boolean } }).__e2eBilder; b.stop = true; return { n: b.n, longest: b.longest }; });
    zaehler["Ziehen"] = await szenenzaehler(page);
    await expect.poll(() => seitenX(moqli, welt.dateiId!, ebene), { timeout: 30_000 }).not.toBe(vorher);
    m.ziehen = { bewegungen: 40, ms: Date.now() - s, bilder: bilder.n, laengstesBildMs: r1(bilder.longest), verschoben: r1((await seitenX(moqli, welt.dateiId!, ebene)) - vorher) };
    console.log(`[leistung] Ziehen: ${JSON.stringify(m.ziehen)}; Zähler ${JSON.stringify(zaehler)}`);
  } finally {
    await cdp.detach().catch(() => {});
    if (traceAus) await tracing.startChunk().catch(() => {});
  }
});

Then("kommt jede Änderung im großen Bildschirm mit höchstens {int} ms längster Blockade an und wird gesendet", async ({ welt, $testInfo }, grenze: number) => {
  const m: MessungAi = (welt as any).einzel;
  const text = `Einzeländerungen im Bildschirm mit 8.000 Ebenen (${m.knoten} Knoten, Seite ${m.seitenKnoten} Ebenen, laden ${m.ladenMs} ms): `
    + m.aenderungen.map((a) => `${a.aenderung} ${a.bisGesendetMs} ms / längste ${a.laengsteMs} ms`).join(", ") + `; Ziehen ${JSON.stringify(m.ziehen)}`;
  console.log(`[leistung] ${text}`);
  $testInfo.annotations.push({ type: "leistung", description: text });
  await $testInfo.attach("Leistung", { body: JSON.stringify(m, null, 2), contentType: "application/json" });
  const datei = join(dirname($testInfo.config.configFile ?? "."), PORT === "4810" ? "reports" : `reports/${PORT}`, "leistung.jsonl");
  mkdirSync(dirname(datei), { recursive: true });
  appendFileSync(datei, `${JSON.stringify({ zeit: new Date().toISOString(), szenario: $testInfo.title, ...m })}\n`);
  expect(m.aenderungen.map((a) => a.aenderung)).toEqual(["Füllung", "Position", "Ziehen"]);
  // gezogen: die Ebene liegt danach weiter rechts (40 Schritte à 3 px)
  expect(m.ziehen!.verschoben).toBeGreaterThan(10);
  const hart = process.env["E2E_GPU"] === "1" || process.env["E2E_EINZEL_HART"] === "1";
  for (const a of m.aenderungen) {
    expect(a.laengsteMs, `${a.aenderung}: längste Aufgabe`).toBeLessThanOrEqual(hart ? grenze : 5 * grenze);
    expect(a.bisGesendetMs, `${a.aenderung}: bis gesendet`).toBeLessThan(hart ? 10_000 : 30_000);
  }
});

Then("hat die Szene dabei nur Teilbilder des großen Bildschirms neu aufgezeichnet", async ({ welt, $testInfo }) => {
  const z = ((welt as any).einzel as MessungAi).zaehler!;
  const text = `Teilbilder: ${JSON.stringify(z)}`;
  console.log(`[leistung] ${text}`);
  $testInfo.annotations.push({ type: "leistung", description: text });
  // jede Änderung zeichnet wenige Teilbilder neu auf und übernimmt die übrigen (Hunderte)
  for (const [vor, nach] of [["start", "Füllung"], ["Füllung", "Position"], ["Position", "Ziehen"]] as const) {
    const neu = z[nach]!.recorded - z[vor]!.recorded, alt = z[nach]!.reused - z[vor]!.reused, upd = z[nach]!.updates - z[vor]!.updates;
    expect(upd, `${nach}: Aktualisierungen der Szene`).toBeGreaterThan(0);
    expect(alt, `${nach}: übernommene Teilbilder`).toBeGreaterThan(10 * upd);
    expect(neu, `${nach}: neu aufgezeichnete Teilbilder`).toBeLessThan(alt / 4);
  }
});

// ---------- Prüfansicht mit einem Bildschirm aus 8.000 Ebenen (Strang AL, docs/19) ----------

/** Zahl der Ebenen mit Befunden in der Befundleiste (0 ohne Leiste) */
const befundZahl = async (page: Page): Promise<number> => {
  const leiste = page.getByRole("region", { name: "Befunde" });
  if (!(await leiste.count())) return 0;
  return Number(await leiste.locator("strong").first().textContent().catch(() => "0")) || 0;
};

/** Befundzahl, sobald sie sich 3 s nicht mehr ändert (und größer 0 ist) */
async function stabileBefunde(page: Page): Promise<number> {
  let last = -1, since = Date.now();
  const end = Date.now() + 180_000;
  while (Date.now() < end) {
    const n = await befundZahl(page);
    if (n !== last) { last = n; since = Date.now(); } else if (n > 0 && Date.now() - since >= 3000) return n;
    await page.waitForTimeout(250);
  }
  throw new Error(`Befunde nicht stabil (zuletzt ${last})`);
}

When("ich die gewählte Ebene in der Prüfansicht zweimal mit der Pfeiltaste verschiebe und die Blockaden messe", async ({ page, welt, $testInfo }) => {
  $testInfo.setTimeout($testInfo.timeout + 300_000);
  const m: MessungAi = (welt as any).einzel;
  // Befunde der Seite abwarten (in Scheiben gerechnet): Zahl über 3 s unverändert
  (welt as any).befundeVorher = await stabileBefunde(page);
  const cdp = await page.context().newCDPSession(page);
  // Spur-Schnappschüsse (Playwright-Tracing) kosten je Änderung Hunderte ms im Seiten-Thread – beim Messen aus
  const tracing = page.context().tracing;
  const traceAus = await tracing.stopChunk().then(() => true, () => false);
  try {
    for (const name of ["Pfeil 1", "Pfeil 2"]) {
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await messen(page, cdp, m, name, async () => { await page.keyboard.press("ArrowRight"); });
    }
  } finally {
    await cdp.detach().catch(() => {});
    if (traceAus) await tracing.startChunk().catch(() => {});
  }
});

Then("kommt jede Änderung in der Prüfansicht mit höchstens {int} ms längster Blockade an und wird gesendet", async ({ welt, $testInfo }, grenze: number) => {
  const m: MessungAi = (welt as any).einzel;
  const text = `Prüfansicht, Bildschirm mit 8.000 Ebenen (laden ${m.ladenMs} ms): ` + m.aenderungen.map((a) => `${a.aenderung} ${a.bisGesendetMs} ms / längste ${a.laengsteMs} ms (${a.aufgaben.join(", ")})`).join(", ");
  console.log(`[leistung] ${text}`);
  $testInfo.annotations.push({ type: "leistung", description: text });
  expect(m.aenderungen.map((a) => a.aenderung)).toEqual(["Pfeil 1", "Pfeil 2"]);
  const hart = process.env["E2E_GPU"] === "1" || process.env["E2E_EINZEL_HART"] === "1";
  for (const a of m.aenderungen) {
    expect(a.laengsteMs, `${a.aenderung}: längste Aufgabe`).toBeLessThanOrEqual(hart ? grenze : 5 * grenze);
    expect(a.bisGesendetMs, `${a.aenderung}: bis gesendet`).toBeLessThan(hart ? 10_000 : 30_000);
  }
});

Then("zeigt die Befundleiste danach weiter Befunde des großen Bildschirms", async ({ page, welt }) => {
  const vorher: number = (welt as any).befundeVorher;
  // die Befunde stehen durchgehend und sind nach dem Neurechnen wieder vollständig (Verschieben um 2 px ändert sie nicht)
  expect(await befundZahl(page), "Befunde stehen auch direkt nach der Änderung").toBeGreaterThan(0);
  expect(await stabileBefunde(page)).toBe(vorher);
});

// ---------- Detailstufe nach einer Änderung im großen Bildschirm (Strang AM, docs/19) ----------

interface Detailzaehler { recorded: number; groupsRecorded: number; groupsReused: number }
const detailzaehler = (page: Page): Promise<Detailzaehler> => page.evaluate(() => {
  const d = (window as unknown as { __moqliDetail?: Detailzaehler }).__moqliDetail;
  return { recorded: d?.recorded ?? 0, groupsRecorded: d?.groupsRecorded ?? 0, groupsReused: d?.groupsReused ?? 0 };
});
const zeichnetNichts = (page: Page) => page.waitForFunction(() => ((window as unknown as { __moqliDraw?: { pending: number } }).__moqliDraw?.pending ?? 0) === 0, undefined, { timeout: 120_000, polling: 300 }).catch(() => {});

When("ich die Seite so weit verkleinere, dass die vereinfachte Fassung gezeichnet wird, und die gewählte Ebene umfärbe", async ({ page, welt, $testInfo }) => {
  $testInfo.setTimeout($testInfo.timeout + 300_000);
  // alles einpassen, dann mit Strg + Rad weiter heraus, bis die Detailstufen gelten (Zoom ≤ 35 %)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Shift+Digit1");
  await page.waitForTimeout(800);
  const box = (await zeichenflaeche(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const zoom = () => page.evaluate(() => (window as unknown as { __moqliDraw?: { zoom: number } }).__moqliDraw?.zoom ?? 1);
  for (let i = 0; i < 10 && (await zoom()) > 0.3; i++) {
    await page.keyboard.down("Control"); await page.mouse.wheel(0, 300); await page.keyboard.up("Control");
    await page.waitForTimeout(200);
  }
  expect(await zoom(), "Zoom für die Detailstufe").toBeLessThanOrEqual(0.35);
  await expect.poll(async () => (await detailzaehler(page)).recorded, { timeout: 120_000, message: "vereinfachte Fassung aufgezeichnet" }).toBeGreaterThan(0);
  await zeichnetNichts(page);
  const vorher = await detailzaehler(page);
  // Füllung im Inspektor (die Ebene ist weiter gewählt); an eine Variable gebunden: weitere Füllung
  const hex = inspektor(page).getByRole("textbox", { name: "Füllung (Hex)" }).first();
  if (await hex.count()) { await hex.fill("c03a5e"); await hex.press("Enter"); }
  else await inspektor(page).getByRole("button", { name: "Füllung", exact: true }).last().dispatchEvent("click");
  await expect.poll(async () => (await detailzaehler(page)).recorded, { timeout: 120_000, message: "vereinfachte Fassung nach der Änderung" }).toBeGreaterThan(vorher.recorded);
  await zeichnetNichts(page);
  (welt as any).detail = { vorher, nachher: await detailzaehler(page), zoom: await zoom() };
});

Then("setzt sich die vereinfachte Fassung danach aus übernommenen Gruppen zusammen, neu sind nur wenige", async ({ welt, $testInfo }) => {
  const { vorher, nachher, zoom } = (welt as any).detail as { vorher: Detailzaehler; nachher: Detailzaehler; zoom: number };
  const neu = nachher.groupsRecorded - vorher.groupsRecorded, alt = nachher.groupsReused - vorher.groupsReused;
  const text = `Detailstufe nach Einzeländerung (Zoom ${r1(zoom * 100)} %): ${neu} Gruppen neu, ${alt} übernommen, ${nachher.recorded - vorher.recorded} Fassungen`;
  console.log(`[leistung] ${text}`);
  $testInfo.annotations.push({ type: "leistung", description: text });
  // vorher: der ganze Bildschirm vereinfacht neu (≈ 430 Gruppen bzw. ≈ 0,5 s); jetzt nur der Pfad zur geänderten Ebene
  expect(alt).toBeGreaterThan(100);
  expect(neu).toBeLessThan(alt / 10);
});

// ---------- Einzeländerungen, wenn der Inhalt in einem einzigen Container liegt (Strang AN, docs/19) ----------

Then("hat die Szene die Treffer des Containers aufgeteilt, statt sie ganz neu einzusammeln", async ({ welt, $testInfo }) => {
  const z = ((welt as any).einzel as MessungAi).zaehler!;
  const text = `Treffer aufgeteilt: ${JSON.stringify(Object.fromEntries(Object.entries(z).map(([k, v]) => [k, v.hitsSplit])))}`;
  console.log(`[leistung] ${text}`);
  $testInfo.annotations.push({ type: "leistung", description: text });
  // jede Änderung teilt mindestens den Container auf (danach seine Teile auf dem Pfad zur Ebene)
  for (const [vor, nach] of [["start", "Füllung"], ["Füllung", "Position"]] as const) expect(z[nach]!.hitsSplit - z[vor]!.hitsSplit, nach).toBeGreaterThan(0);
});
