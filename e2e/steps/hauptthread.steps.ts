/**
 * Schritte für „21 Leistung – Hauptthread“ (docs/19, Phase 1.2/1.5): synthetischen Testkörper öffnen und dabei lange
 * Aufgaben des Hauptthreads (PerformanceObserver „longtask“, > 50 ms) sammeln. Bericht: Zeit bis zur ersten Darstellung,
 * längste Blockade, Summe und Anzahl langer Aufgaben, Total Blocking Time (Summe der Anteile über 50 ms), JS-Heap und
 * die Messpunkte der Ladeschicht (`performance.measure` mit Präfix „moqli:“). Als Anhang „Leistung“ und als Zeile in
 * reports[/<port>]/leistung.jsonl. Der Testkörper „einer großen Bibliothek“ kommt aus grossdatei.steps.ts.
 */
import type { Page, TestInfo } from "@playwright/test";
import { expect, Given, Then, When, type MoqliApi, type Welt } from "./fixtures.ts";
import { ebenenBaum } from "./ki.steps.ts";
import { PORT } from "../support/konto.ts";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generateBigfile, moqliFile } from "../../tools/bigfile/generate.ts";
import type { MoqliDocument, Node } from "../../packages/model/src/index.ts";

const KNOTEN = Number(process.env["E2E_BIGFILE_KNOTEN"] ?? (process.env["E2E_BIGFILE"] === "1" ? 100_000 : 30_000));
/** Nach der ersten Darstellung so lange weiter messen (Szene, Bilder, Nacharbeiten) */
const NACHLAUF_MS = 2000;

interface Blockaden {
  knoten: number; modus: string; seite: string; seitenKnoten?: number;
  ersteDarstellungMs?: number;
  /** lange Aufgaben bis zur ersten Darstellung bzw. bis Nachlauf-Ende */
  bisDarstellung?: { laengsteMs: number; summeMs: number; anzahl: number; tbtMs: number };
  gesamt?: { laengsteMs: number; summeMs: number; anzahl: number; tbtMs: number };
  aufgaben?: { startMs: number; dauerMs: number }[];
  messpunkte?: { name: string; startMs: number; dauerMs: number }[];
  heapMb?: number; absturz: boolean;
  /** Meldungen des Viewers zum Szenenaufbau */
  konsole?: string[];
}

const MB = (n: number) => Math.round((n / 1048576) * 10) / 10;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Testkörper mit großer sichtbarer Seite: kleine interne Bibliothek, dafür ≈ 9.000 eigene Ebenen auf „Spielwiese“ */
const gross = new Map<number, { bytes: Buffer; seite: string; ersteEbene: string; ersteEbeneId: string; tiefeEbeneId?: string; seitenKnoten: number; knoten: number }>();
// E2E_BIGFILE_GROSSER_FRAME=<n>: erster Bildschirm der Spielwiese mit n Ebenen (Detailstufen messen, Strang AA)
// `huelle`: der ganze Inhalt des ersten Bildschirms liegt in einem einzigen Container „Inhalt“ (Strang AN)
function grosseSeite(riesig = Number(process.env["E2E_BIGFILE_GROSSER_FRAME"] ?? 0), huelle = false) {
  const schluessel = riesig * 2 + (huelle ? 1 : 0);
  const fertig = gross.get(schluessel);
  if (fertig) return fertig;
  const big = generateBigfile({ nodes: KNOTEN, seed: 1, internalShare: 0.1, name: `Große Seite (synthetisch, ${Math.round(KNOTEN / 1000)}k)`, ...(riesig ? { bigScreen: riesig } : {}) });
  const doc: MoqliDocument = big.doc;
  const kinder = new Map<string, Node[]>();
  for (const n of Object.values(doc.nodes)) if (n.parentId) (kinder.get(n.parentId) ?? kinder.set(n.parentId, []).get(n.parentId)!).push(n);
  for (const l of kinder.values()) l.sort((a, b) => (a.position < b.position ? -1 : 1));
  const zaehlen = (id: string): number => (kinder.get(id) ?? []).reduce((a, c) => a + 1 + zaehlen(c.id), 0);
  const seite = kinder.get(doc.rootId)!.find((p) => p.name === "Spielwiese")!;
  let bildschirm = kinder.get(seite.id)![0]!;
  if (huelle) {
    const inhalt: Node = { ...bildschirm, id: "e2e-inhalt", name: "Inhalt", parentId: bildschirm.id, position: "a", transform: [1, 0, 0, 1, 0, 0], fills: [], effects: [], clipsContent: false };
    const alt = kinder.get(bildschirm.id) ?? [];
    for (const k of alt) doc.nodes[k.id] = { ...k, parentId: inhalt.id };
    doc.nodes[inhalt.id] = inhalt;
    kinder.set(inhalt.id, alt.map((k) => doc.nodes[k.id]!));
    kinder.set(bildschirm.id, [inhalt]);
    bildschirm = inhalt;
  }
  // Strang AI: eine Fläche in einem „Bereich“ etwa in der Mitte des ersten Bildschirms (Einzeländerungen im großen Frame)
  const bereiche = (kinder.get(bildschirm.id) ?? []).filter((n) => n.name === "Bereich" && kinder.get(n.id)?.length);
  const tiefe = bereiche.length ? kinder.get(bereiche[Math.floor(bereiche.length / 2)]!.id)![0] : undefined;
  const k = { bytes: Buffer.from(moqliFile(big)), seite: seite.id, ersteEbene: kinder.get(seite.id)![0]!.name, ersteEbeneId: kinder.get(seite.id)![0]!.id, ...(tiefe ? { tiefeEbeneId: tiefe.id } : {}), seitenKnoten: zaehlen(seite.id), knoten: Object.keys(doc.nodes).length };
  gross.set(schluessel, k);
  return k;
}

Given("der synthetische Testkörper mit einer großen Seite ist als Datei angelegt", async ({ moqli, welt, $testInfo }) => {
  await grosseSeiteAnlegen(moqli, welt, $testInfo);
});

// Strang AG: erster Bildschirm mit 8.000 Ebenen – dort greifen die Detailstufen und ihr erstes Aufzeichnen
Given("der synthetische Testkörper mit einem Bildschirm aus 8.000 Ebenen ist als Datei angelegt", async ({ moqli, welt, $testInfo }) => {
  await grosseSeiteAnlegen(moqli, welt, $testInfo, 8000);
});

// Strang AN: derselbe Bildschirm, sein Inhalt aber in einem einzigen Container (häufiger Aufbau echter Entwürfe)
Given("der synthetische Testkörper mit einem Bildschirm aus 8.000 Ebenen in einem einzigen Container ist als Datei angelegt", async ({ moqli, welt, $testInfo }) => {
  await grosseSeiteAnlegen(moqli, welt, $testInfo, 8000, true);
});

async function grosseSeiteAnlegen(moqli: MoqliApi, welt: Welt, $testInfo: TestInfo, riesig?: number, huelle = false) {
  $testInfo.setTimeout(KNOTEN > 50_000 ? 900_000 : 300_000);
  const k = grosseSeite(riesig, huelle);
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E Große Seite ${welt.lauf}`);
  const r = await moqli.ctx.post(`/api/projects/${welt.projektId}/files`, {
    multipart: { file: { name: `grosse-seite-${welt.lauf}.moqli`, mimeType: "application/octet-stream", buffer: k.bytes } },
    timeout: 300_000,
  });
  expect(r.status(), await r.text()).toBe(201);
  const [f] = await r.json();
  welt.dateiId = f.id;
  welt.ids["erste-ebene"] = k.ersteEbene;
  welt.ids["grosse-seite"] = k.seite;
  welt.ids["erste-ebene-id"] = k.ersteEbeneId;
  if (k.tiefeEbeneId) welt.ids["tiefe-ebene-id"] = k.tiefeEbeneId;
  (welt as any).seitenKnoten = k.seitenKnoten;
}

/** Beobachter für lange Aufgaben vor dem Laden der Seite einhängen */
async function beobachten(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __moqliLongTasks: { start: number; dur: number }[] };
    w.__moqliLongTasks = [];
    try {
      new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__moqliLongTasks.push({ start: e.startTime, dur: e.duration }); })
        .observe({ type: "longtask", buffered: true });
    } catch { /* ohne Long-Task-API: keine Werte */ }
  });
}

function auswerten(tasks: { start: number; dur: number }[]) {
  return {
    laengsteMs: r1(tasks.reduce((a, t) => Math.max(a, t.dur), 0)),
    summeMs: r1(tasks.reduce((a, t) => a + t.dur, 0)),
    anzahl: tasks.length,
    tbtMs: r1(tasks.reduce((a, t) => a + Math.max(0, t.dur - 50), 0)),
  };
}

async function oeffnenUndMessen(page: Page, welt: Welt, modus: string, adresse: string, seite: string) {
  const m: Blockaden = { knoten: 0, modus, seite, absturz: false };
  (welt as any).blockaden = m;
  // für „erscheint die erste Seite des Testkörpers ohne Absturz des Tabs“ (grossdatei.steps.ts)
  (welt as any).grossdatei = m;
  page.on("crash", () => { m.absturz = true; });
  // Szenenaufbau meldet der Viewer in der Konsole („Seite aufgebaut: … ms“)
  const konsole: string[] = (m.konsole = []);
  page.on("console", (c) => { if (/^Seite aufgebaut|^moqli:/.test(c.text())) konsole.push(c.text()); });
  await beobachten(page);
  // E2E_DOCWORKER=clone|0: Übertragungsart des Lade-Workers vergleichen (Entwicklungsschalter, docloader.ts)
  const art = process.env["E2E_DOCWORKER"];
  if (art) await page.addInitScript((a) => { try { localStorage.setItem("moqli.docworker", a); } catch { /* egal */ } }, art);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  // E2E_PROFIL=<datei>: CPU-Profil des Hauptthreads (Chrome DevTools, „Load profile“) für die Ursachensuche
  const profil = process.env["E2E_PROFIL"];
  if (profil) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 500 }); await cdp.send("Profiler.start"); }
  // E2E_SPUR=<datei>: Chrome-Trace (devtools.timeline) für die Ursachensuche nativer Arbeit (JSON, Layout, GC)
  const spur = process.env["E2E_SPUR"];
  if (spur) await page.context().browser()!.startTracing(page, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "v8", "blink.user_timing"] });
  const start = Date.now();
  await page.goto(adresse);
  await expect(page.locator("main.stage canvas").first()).toBeVisible({ timeout: 600_000 });
  await expect(ebenenBaum(page).getByText(welt.ids["erste-ebene"]!, { exact: true }).first()).toBeVisible({ timeout: 600_000 });
  m.ersteDarstellungMs = Date.now() - start;
  const bis = await page.evaluate(() => performance.now());
  await page.waitForTimeout(NACHLAUF_MS);
  const roh = await page.evaluate(() => ({
    tasks: (window as unknown as { __moqliLongTasks?: { start: number; dur: number }[] }).__moqliLongTasks ?? [],
    marks: performance.getEntriesByType("measure").filter((e) => e.name.startsWith("moqli:")).map((e) => ({ name: e.name, startMs: Math.round(e.startTime), dauerMs: Math.round(e.duration) })),
  }));
  m.bisDarstellung = auswerten(roh.tasks.filter((t) => t.start < bis));
  m.gesamt = auswerten(roh.tasks);
  m.aufgaben = roh.tasks.map((t) => ({ startMs: Math.round(t.start), dauerMs: Math.round(t.dur) })).sort((a, b) => b.dauerMs - a.dauerMs).slice(0, 12);
  m.messpunkte = roh.marks;
  if (spur) writeFileSync(spur.replace(/(\.json)?$/, `-${modus.replace(/\W+/g, "-")}.json`), await page.context().browser()!.stopTracing());
  if (profil) {
    const { profile } = await cdp.send("Profiler.stop");
    writeFileSync(profil.replace(/(\.cpuprofile)?$/, `-${modus.replace(/\W+/g, "-")}.cpuprofile`), JSON.stringify(profile));
  }
  m.heapMb = MB((await cdp.send("Performance.getMetrics")).metrics.find((x) => x.name === "JSHeapUsedSize")?.value ?? 0);
  await cdp.detach().catch(() => {});
}

When("ich den Testkörper ganz geladen im Viewer öffne und die Blockaden des Hauptthreads messe", async ({ page, welt }) => {
  await oeffnenUndMessen(page, welt, "ganz", `/file/${welt.dateiId}?partial=0`, "erste Seite");
});

When("ich die große Seite des Testkörpers seitenweise öffne und die Blockaden des Hauptthreads messe", async ({ page, welt }) => {
  await oeffnenUndMessen(page, welt, "seitenweise", `/file/${welt.dateiId}?partial=1&page=${encodeURIComponent(welt.ids["grosse-seite"]!)}`, "Spielwiese");
  (welt as any).blockaden.seitenKnoten = (welt as any).seitenKnoten;
});

When("ich den Testkörper ohne Web Worker ganz geladen im Viewer öffne und die Blockaden des Hauptthreads messe", async ({ page, welt }) => {
  // wie ein Browser bzw. eine Umgebung ohne Worker: die Ladeschicht fällt auf den Hauptthread zurück
  await page.addInitScript(() => { Object.defineProperty(window, "Worker", { value: undefined, configurable: true, writable: true }); });
  await oeffnenUndMessen(page, welt, "ganz, ohne Worker", `/file/${welt.dateiId}?partial=0`, "erste Seite");
});

Then("stehen Zeit bis zur ersten Darstellung und längste Blockade des Hauptthreads im Bericht", async ({ welt, $testInfo }) => {
  const m: Blockaden = (welt as any).blockaden;
  m.knoten = KNOTEN;
  const text = `Hauptthread ${m.knoten} Knoten (${m.modus}, ${m.seite}${m.seitenKnoten ? `, ${m.seitenKnoten} Ebenen` : ""}): erste Darstellung ${m.ersteDarstellungMs} ms, `
    + `längste Blockade ${m.gesamt?.laengsteMs} ms (bis Darstellung ${m.bisDarstellung?.laengsteMs} ms), lange Aufgaben ${m.gesamt?.anzahl} / ${m.gesamt?.summeMs} ms, TBT ${m.gesamt?.tbtMs} ms, JS-Heap ${m.heapMb} MB`;
  console.log(`[leistung] ${text}`);
  if (m.messpunkte?.length) console.log(`[leistung] Messpunkte: ${m.messpunkte.map((p) => `${p.name} ${p.dauerMs} ms @${p.startMs}`).join(", ")}`);
  if (m.konsole?.length) console.log(`[leistung] Konsole: ${m.konsole.join(" | ")}`);
  console.log(`[leistung] längste Aufgaben: ${m.aufgaben?.map((a) => `${a.dauerMs}@${a.startMs}`).join(", ")}`);
  $testInfo.annotations.push({ type: "leistung", description: text });
  await $testInfo.attach("Leistung", { body: JSON.stringify(m, null, 2), contentType: "application/json" });
  const datei = join(dirname($testInfo.config.configFile ?? "."), PORT === "4810" ? "reports" : `reports/${PORT}`, "leistung.jsonl");
  mkdirSync(dirname(datei), { recursive: true });
  appendFileSync(datei, `${JSON.stringify({ zeit: new Date().toISOString(), szenario: $testInfo.title, ...m })}\n`);
  expect(m.ersteDarstellungMs).toBeGreaterThan(0);
});

Then("hat der Lade-Worker das Dokument geladen", async ({ welt }) => {
  const m: Blockaden = (welt as any).blockaden;
  expect(m.messpunkte?.some((p) => p.name.startsWith("moqli:dokument-worker")), JSON.stringify(m.messpunkte)).toBe(true);
  expect(m.messpunkte?.some((p) => p.name.startsWith("moqli:dokument-hauptthread"))).toBe(false);
});

Then("hat der Hauptthread das Dokument ohne Worker geladen", async ({ welt }) => {
  const m: Blockaden = (welt as any).blockaden;
  expect(m.messpunkte?.some((p) => p.name.startsWith("moqli:dokument-hauptthread")), JSON.stringify(m.messpunkte)).toBe(true);
  expect(m.messpunkte?.some((p) => p.name.startsWith("moqli:dokument-worker"))).toBe(false);
});

// ---------- Zoomen, Verschieben und Neuzeichnen großer Seiten (Strang P, docs/19 „Stand Zeichnen“) ----------

/** Zustand der Zeichenfläche (CanvasView setzt `__moqliDraw`): Zoom, ausstehende Übersichtsbilder, Zeichenzeit */
interface Zeichenstand { ms: number; zoom: number; pending?: number; images?: number; mode?: string }
interface Bedienung extends ReturnType<typeof auswerten> {
  aufgaben: { startMs: number; dauerMs: number }[];
  schritte: { schritt: string; ms: number; zoom?: number }[];
  vorher?: Zeichenstand; nachher?: Zeichenstand;
  /** langsame Bilder der Zeichenfläche (> 50 ms, `__moqliSlowDraws`) */
  langsameBilder?: unknown[];
}

async function zeichenstand(page: Page): Promise<Zeichenstand | undefined> {
  return page.evaluate(() => (window as unknown as { __moqliDraw?: Zeichenstand }).__moqliDraw);
}

/** warten, bis die Zeichenfläche nichts mehr nachzeichnet (ohne Zähler: feste Wartezeit) */
async function nachgezeichnet(page: Page, maxMs = 8000) {
  const ende = Date.now() + maxMs;
  await page.waitForTimeout(300);
  while (Date.now() < ende) {
    const z = await zeichenstand(page);
    if (z?.pending === undefined) { await page.waitForTimeout(1500); return; }
    if (z.pending === 0) return;
    await page.waitForTimeout(100);
  }
}

When("ich die große Seite verkleinere, vergrößere, verschiebe und neu zeichnen lasse und die Blockaden dabei messe", async ({ page, welt, $testInfo }) => {
  $testInfo.setTimeout($testInfo.timeout + 300_000);
  const m: Blockaden & { bedienung?: Bedienung } = (welt as any).blockaden;
  const flaeche = page.locator("main.stage canvas").first();
  const box = (await flaeche.boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await nachgezeichnet(page);
  const vorher = await zeichenstand(page);
  const t0 = await page.evaluate(() => performance.now());
  const schritte: Bedienung["schritte"] = [];
  // E2E_BILDER=<ordner>: Zeichenfläche nach jedem Schritt sofort und nach dem Nachzeichnen ablegen (Sichtprüfung)
  const bilder = process.env["E2E_BILDER"];
  const schritt = async (name: string, f: () => Promise<void>) => {
    const s = Date.now();
    await f();
    schritte.push({ schritt: name, ms: Date.now() - s, zoom: (await zeichenstand(page))?.zoom });
    if (bilder) {
      mkdirSync(bilder, { recursive: true });
      const datei = name.replace(/\W+/g, "-");
      await flaeche.screenshot({ path: join(bilder, `${datei}-sofort.png`) });
      await nachgezeichnet(page);
      await flaeche.screenshot({ path: join(bilder, `${datei}-fertig.png`) });
    }
  };
  await page.mouse.move(cx, cy);
  // Strg + Rad zoomt um den Zeiger (wie Zwei-Finger-Spreizen); Pausen wie bei einer echten Bedienung. Ohne E2E_GPU
  // (Software-WebGL, Volllauf) dauert jedes Bild mit neuen Rasterkacheln Sekunden im GPU-Prozess: dort dieselben Wege
  // in wenigen größeren Schritten (Messwerte taugen dann ohnehin nicht zum Vergleich)
  const gpu = process.env["E2E_GPU"] === "1";
  // mit E2E_BILDER: Zeichenfläche festhalten, während eine Detailstufe schrittweise entsteht (Strang AG, Sichtprüfung)
  let aufnahmen = 0;
  const rad = async (dx0: number, dy0: number, strg: boolean, n0: number) => {
    const n = gpu ? n0 : Math.min(n0, 2), dx = (dx0 * n0) / n, dy = (dy0 * n0) / n;
    for (let i = 0; i < n; i++) {
      if (strg) await page.keyboard.down("Control");
      await page.mouse.wheel(dx, dy);
      if (strg) await page.keyboard.up("Control");
      await page.waitForTimeout(60);
      if (bilder && aufnahmen < 4 && (await page.evaluate(() => (window as unknown as { __moqliDraw?: { recording?: number } }).__moqliDraw?.recording ?? 0))) {
        mkdirSync(bilder, { recursive: true });
        await flaeche.screenshot({ path: join(bilder, `aufzeichnen-${++aufnahmen}.png`) });
      }
    }
  };
  await schritt("vergrößern", () => rad(0, -25, true, 10));
  await schritt("verschieben", () => rad(300, 200, false, 8));
  await schritt("verkleinern", () => rad(0, 25, true, 14));
  await schritt("vergrößern 2", () => rad(0, -25, true, 6));
  await schritt("Fenstergröße", async () => {
    const vp = page.viewportSize()!;
    await page.setViewportSize({ width: vp.width - 200, height: vp.height });
    await page.waitForTimeout(300);
    await page.setViewportSize(vp);
  });
  await schritt("einpassen", async () => { await page.keyboard.press("Shift+1"); });
  await nachgezeichnet(page);
  const roh = await page.evaluate(() => (window as unknown as { __moqliLongTasks?: { start: number; dur: number }[] }).__moqliLongTasks ?? []);
  const tasks = roh.filter((t) => t.start >= t0);
  m.bedienung = {
    ...auswerten(tasks),
    aufgaben: tasks.map((t) => ({ startMs: Math.round(t.start - t0), dauerMs: Math.round(t.dur) })).sort((a, b) => b.dauerMs - a.dauerMs).slice(0, 12),
    schritte, vorher, nachher: await zeichenstand(page),
    langsameBilder: await page.evaluate(() => (window as unknown as { __moqliSlowDraws?: { at: number }[] }).__moqliSlowDraws ?? []).then((l) => l.filter((d) => d.at >= t0)),
  };
});

Then("stehen die Blockaden beim Zoomen, Verschieben und Neuzeichnen im Bericht", async ({ welt, $testInfo }) => {
  const m: Blockaden & { bedienung?: Bedienung } = (welt as any).blockaden;
  const b = m.bedienung!;
  const text = `Bedienung große Seite (${m.seitenKnoten ?? "?"} Ebenen): längste Blockade ${b.laengsteMs} ms, lange Aufgaben ${b.anzahl} / ${b.summeMs} ms, TBT ${b.tbtMs} ms`;
  console.log(`[leistung] ${text}`);
  console.log(`[leistung] Schritte: ${JSON.stringify(b.schritte)}; vorher ${JSON.stringify(b.vorher)}, nachher ${JSON.stringify(b.nachher)}`);
  console.log(`[leistung] längste Aufgaben (Bedienung): ${b.aufgaben.map((a) => `${a.dauerMs}@${a.startMs}`).join(", ")}`);
  if (b.langsameBilder?.length) console.log(`[leistung] langsame Bilder: ${JSON.stringify(b.langsameBilder)}`);
  $testInfo.annotations.push({ type: "leistung", description: text });
  await $testInfo.attach("Leistung Bedienung", { body: JSON.stringify(b, null, 2), contentType: "application/json" });
  const datei = join(dirname($testInfo.config.configFile ?? "."), PORT === "4810" ? "reports" : `reports/${PORT}`, "leistung.jsonl");
  mkdirSync(dirname(datei), { recursive: true });
  appendFileSync(datei, `${JSON.stringify({ zeit: new Date().toISOString(), szenario: `${$testInfo.title} (Bedienung)`, ...b })}\n`);
});

Then("zeigt die Zeichenfläche den Inhalt der großen Seite", async ({ page }) => {
  // nach dem Einpassen: das Bild hat Inhalt (viele verschiedene Farben), ist also weder leer noch nur Platzhalter
  const flaeche = page.locator("main.stage canvas").first();
  await expect.poll(async () => {
    const buf = await flaeche.screenshot();
    return page.evaluate(async (b64) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height).data;
      const farben = new Set<number>();
      for (let i = 0; i < d.length; i += 4 * 7) farben.add(((d[i]! >> 3) << 10) | ((d[i + 1]! >> 3) << 5) | (d[i + 2]! >> 3));
      return farben.size;
    }, buf.toString("base64"));
  }, { timeout: 15_000 }).toBeGreaterThan(40);
});

// ---------- Erstes Aufzeichnen einer Detailstufe schrittweise (Strang AG, docs/19) ----------

Then("wurde die vereinfachte Fassung des großen Bildschirms schrittweise aufgezeichnet, ohne lange Blockade", async ({ page, welt, $testInfo }) => {
  const d = await page.evaluate(() => (window as unknown as { __moqliDetail?: { recorded: number; steps: number; longestStepMs: number; aborted: number; recordMs: number } }).__moqliDetail);
  const b = ((welt as any).blockaden as Blockaden & { bedienung?: Bedienung }).bedienung!;
  const text = `Detailstufen: ${d?.recorded ?? 0} aufgezeichnet in ${d?.steps ?? 0} Schritten (zusammen ${Math.round(d?.recordMs ?? 0)} ms, längster Schritt ${r1(d?.longestStepMs ?? 0)} ms, abgebrochen ${d?.aborted ?? 0}); längste Aufgabe beim Bedienen ${b.laengsteMs} ms`;
  console.log(`[leistung] ${text}`);
  $testInfo.annotations.push({ type: "leistung", description: text });
  expect(d, "keine Detailstufe aufgezeichnet").toBeDefined();
  expect(d!.recorded).toBeGreaterThan(0);
  // mehrere Schritte je Aufzeichnung, jeder im Zeitbudget eines Bildes (24 ms, Spielraum für Last)
  expect(d!.steps).toBeGreaterThan(d!.recorded);
  expect(d!.longestStepMs).toBeLessThan(150);
  // Grenze nur mit Grafikkarte (Software-WebGL blockiert jedes Bild mit neuen Kacheln im „Commit“); gemessen ≤ 75 ms,
  // vorher 0,6–1,1 s am Stück – die Grenze lässt Spielraum für Rechnerlast (einzelne Ausreißer ≈ 300 ms bei Last 30)
  if (process.env["E2E_GPU"] === "1") expect(b.laengsteMs).toBeLessThan(500);
});
