/**
 * Schritte für „Angesehene Seiten ohne Seiten-Y.Doc“ (Strang W, docs/19 „Stand Strang W“, MOQLI-T372 … T376): Beim
 * seitenweisen Bearbeiten zeigt der Browser eine Seite zunächst als einfache Objekte (`GET /live/view/<seite>`), das
 * Seiten-Doc (`GET /sync/page:<seite>`) holt er erst, wenn Bearbeiten wahrscheinlich ist (Auswahl, Werkzeug, Änderung).
 * T372 misst JS-Heap (nach Speicherbereinigung) und lange Aufgaben beim Öffnen der großen Seite des Testkörpers aus
 * hauptthread.steps.ts in beiden Modi (`moqli.ansicht`), dazu die Anhängezeit nach dem Auswählen einer Ebene.
 */
import { expect, Then, When } from "./fixtures.ts";
import { ebenenBaum } from "./ki.steps.ts";
import { PORT } from "../support/konto.ts";
import { fuellung, inspektor, knoten, suche } from "../support/komponenten.ts";
import { beobachten, seitenId } from "./seitenweise.steps.ts";
import { heapNachGc } from "./huelle.steps.ts";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const KNOTEN = Number(process.env["E2E_BIGFILE_KNOTEN"] ?? (process.env["E2E_BIGFILE"] === "1" ? 100_000 : 30_000));
const r1 = (n: number) => Math.round(n * 10) / 10;

interface Aufgabe { start: number; dur: number }
const auswerten = (t: Aufgabe[]) => ({
  laengsteMs: r1(t.reduce((a, x) => Math.max(a, x.dur), 0)),
  anzahl: t.length,
  tbtMs: r1(t.reduce((a, x) => a + Math.max(0, x.dur - 50), 0)),
});

interface Ansicht {
  knoten: number; seitenKnoten?: number;
  ersteDarstellungMs: number;
  /** Heap nach Speicherbereinigung nach dem Öffnen bzw. nach dem Anhängen (Auswahl) */
  heapOffenMb: number; heapBearbeitenMb: number;
  oeffnen: ReturnType<typeof auswerten>;
  auswahl: ReturnType<typeof auswerten>;
  /** Seite nach dem Öffnen schon als Seiten-Doc angehängt? */
  angehaengtBeimOeffnen: boolean;
  /** Zeit vom Klick in der Ebenenliste, bis das Seiten-Doc angehängt ist */
  anhaengenNachAuswahlMs: number;
  statistik?: unknown;
  /** Szenenaufbauten (`window.__moqliScene`, Strang AA): nach dem Öffnen und am Ende */
  szeneOffen?: SzenenZaehler; szene?: SzenenZaehler;
}
interface SzenenZaehler { builds: number; updates: number; reused: number; recorded: number; compareMs: number }
const zaehler = () => { const z = (window as unknown as { __moqliScene?: SzenenZaehler }).__moqliScene; return z ? { ...z, compareMs: Math.round(z.compareMs) } : undefined; };

interface Live { stats: unknown; attached(): string[]; viewed(): string[] }
const live = () => (window as unknown as { __moqliLive?: Live }).__moqliLive;

When("ich die große Seite im Ansichtsmodus {string} seitenweise bearbeite, eine Ebene wähle und Speicher und Blockaden messe", async ({ page, welt, $testInfo }, modus: string) => {
  $testInfo.setTimeout(Math.max($testInfo.timeout, KNOTEN > 50_000 ? 2_400_000 : 900_000));
  const seite = welt.ids["grosse-seite"]!;
  // E2E_ANSICHT_NUR=<modus>: nur einen Modus messen (Ursachensuche, z. B. mit E2E_PROFIL)
  const nur = process.env["E2E_ANSICHT_NUR"];
  if (nur && nur !== modus) return;
  await page.addInitScript((m) => {
    try {
      if (m === "ydoc") localStorage.setItem("moqli.ansicht", "ydoc"); else localStorage.removeItem("moqli.ansicht");
      // „objekte am Stück“: Seiten-Doc ohne Abschnitte anhängen (Vergleich für Strang AA, T382)
      if (m === "objekte am Stück") localStorage.setItem("moqli.abschnitte", "0"); else localStorage.removeItem("moqli.abschnitte");
    } catch { /* ohne Speicher */ }
    const w = window as unknown as { __moqliLongTasks: { start: number; dur: number }[] };
    w.__moqliLongTasks = [];
    try {
      new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__moqliLongTasks.push({ start: e.startTime, dur: e.duration }); })
        .observe({ type: "longtask", buffered: true });
    } catch { /* ohne Long-Task-API */ }
  }, modus);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  // E2E_PROFIL=<datei>: CPU-Profil des Hauptthreads (Öffnen bis Anhängen) für die Ursachensuche
  const profil = process.env["E2E_PROFIL"];
  if (profil) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: KNOTEN > 50_000 ? 2000 : 500 }); await cdp.send("Profiler.start"); }
  const start = Date.now();
  await page.goto(`/file/${welt.dateiId}?partial=1&edit=1&page=${encodeURIComponent(seite)}`);
  const erste = ebenenBaum(page).getByText(welt.ids["erste-ebene"]!, { exact: true }).first();
  await expect(erste).toBeVisible({ timeout: 600_000 });
  await expect(page.getByRole("button", { name: "Bearbeiten beenden" })).toBeVisible({ timeout: 600_000 });
  await expect.poll(() => page.evaluate((id) => { const l = (window as any).__moqliLive; return !!l && [...l.attached(), ...l.viewed()].includes(id); }, seite), { timeout: 300_000 }).toBe(true);
  const ersteDarstellungMs = Date.now() - start;
  await page.waitForTimeout(2000);
  const angehaengtBeimOeffnen = await page.evaluate((id) => (window as any).__moqliLive.attached().includes(id) as boolean, seite);
  const bis = await page.evaluate(() => performance.now());
  const szeneOffen = await page.evaluate(zaehler);
  const heapOffenMb = await heapNachGc(cdp);
  // Ebene wählen: Seiten-Doc wird (im neuen Modus) vorab angehängt
  const t0 = Date.now();
  await erste.click();
  await expect.poll(() => page.evaluate((id) => (window as any).__moqliLive.attached().includes(id) as boolean, seite), { timeout: 300_000, intervals: [50] }).toBe(true);
  const anhaengenNachAuswahlMs = Date.now() - t0;
  await page.waitForTimeout(2000);
  const roh = await page.evaluate(() => ({ tasks: (window as any).__moqliLongTasks as Aufgabe[], stats: (window as any).__moqliLive?.stats }));
  const szene = await page.evaluate(zaehler);
  if (profil) writeFileSync(profil.replace(/(\.cpuprofile)?$/, `-${modus}.cpuprofile`), JSON.stringify((await cdp.send("Profiler.stop")).profile));
  const heapBearbeitenMb = await heapNachGc(cdp);
  // E2E_HEAPSNAPSHOT=<ordner>: Heap-Schnappschuss nach dem Anhängen (Suche nach doppelt gehaltenen Knoten)
  const ordner = process.env["E2E_HEAPSNAPSHOT"];
  if (ordner) {
    mkdirSync(ordner, { recursive: true });
    const datei = join(ordner, `ansicht-${modus}-${KNOTEN}.heapsnapshot`);
    writeFileSync(datei, "");
    cdp.on("HeapProfiler.addHeapSnapshotChunk", (e) => { appendFileSync(datei, e.chunk); });
    await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  }
  await cdp.detach().catch(() => {});
  const m: Ansicht = {
    knoten: KNOTEN, seitenKnoten: (welt as any).seitenKnoten, ersteDarstellungMs, heapOffenMb, heapBearbeitenMb,
    oeffnen: auswerten(roh.tasks.filter((t) => t.start < bis)), auswahl: auswerten(roh.tasks.filter((t) => t.start >= bis)),
    angehaengtBeimOeffnen, anhaengenNachAuswahlMs, statistik: roh.stats, ...(szeneOffen ? { szeneOffen } : {}), ...(szene ? { szene } : {}),
  };
  ((welt as any).ansichtW ??= {})[modus] = m;
  console.log(`[leistung] Ansicht ${modus}: ${JSON.stringify({ ...m, statistik: undefined })}`);
  if (modus.startsWith("objekte")) expect(angehaengtBeimOeffnen, "neuer Modus: Seite beim Öffnen nur angesehen").toBe(false);
  else expect(angehaengtBeimOeffnen, "bisher: Seite beim Öffnen angehängt").toBe(true);
});

Then("hält der Browser beim Öffnen im Ansichtsmodus {string} weniger als im Modus {string} und die Messwerte stehen im Bericht", async ({ welt, $testInfo }, neu: string, alt: string) => {
  const m = (welt as any).ansichtW as Record<string, Ansicht>;
  const text = Object.entries(m).map(([k, v]) => `${k}: erste Darstellung ${v.ersteDarstellungMs} ms, Heap offen ${v.heapOffenMb} MB → bearbeiten ${v.heapBearbeitenMb} MB, `
    + `längste Blockade öffnen ${v.oeffnen.laengsteMs} ms (TBT ${v.oeffnen.tbtMs}), nach Auswahl ${v.auswahl.laengsteMs} ms (TBT ${v.auswahl.tbtMs}), angehängt nach ${v.anhaengenNachAuswahlMs} ms`).join("; ");
  console.log(`[leistung] Ansicht ${KNOTEN} Knoten ${text}`);
  $testInfo.annotations.push({ type: "leistung", description: text });
  await $testInfo.attach("Leistung", { body: JSON.stringify(m, null, 2), contentType: "application/json" });
  const datei = join(dirname($testInfo.config.configFile ?? "."), PORT === "4810" ? "reports" : `reports/${PORT}`, "leistung.jsonl");
  mkdirSync(dirname(datei), { recursive: true });
  appendFileSync(datei, `${JSON.stringify({ zeit: new Date().toISOString(), szenario: $testInfo.title, ...m })}\n`);
  expect(m[neu]!.heapOffenMb, "Objekte: beim Öffnen weniger Heap als mit Seiten-Y.Doc").toBeLessThan(m[alt]!.heapOffenMb);
});

Then("hängt der Browser die große Seite in Abschnitten an, und die Messwerte stehen im Bericht", async ({ welt, $testInfo }) => {
  const m = (welt as any).ansichtW as Record<string, Ansicht>;
  const seite = welt.ids["grosse-seite"]!;
  const teile = (a?: Ansicht) => ((a?.statistik as { sliced?: { docId: string; chunks: number; applyMs: number; longestMs: number }[] } | undefined)?.sliced ?? []).find((x) => x.docId === `page:${seite}`);
  const mit = teile(m["objekte"]), ohne = teile(m["objekte am Stück"]);
  const text = Object.entries(m).map(([k, v]) => `${k}: längste Blockade nach Auswahl ${v.auswahl.laengsteMs} ms (TBT ${v.auswahl.tbtMs}), angehängt nach ${v.anhaengenNachAuswahlMs} ms, Heap ${v.heapBearbeitenMb} MB`).join("; ")
    + (mit ? `; Abschnitte ${mit.chunks}, anwenden ${mit.applyMs} ms, längster Abschnitt ${mit.longestMs} ms` : "");
  console.log(`[leistung] Anhängen ${KNOTEN} Knoten: ${text}`);
  $testInfo.annotations.push({ type: "leistung", description: text });
  await $testInfo.attach("Leistung", { body: JSON.stringify(m, null, 2), contentType: "application/json" });
  expect(mit?.chunks ?? 0, "Seiten-Doc in mehreren Abschnitten angehängt").toBeGreaterThan(1);
  expect(ohne, "Schalter moqli.abschnitte=0: am Stück").toBeUndefined();
  expect(mit!.longestMs, "kein Abschnitt blockiert lange").toBeLessThan(250);
});

Then("hat der Browser die große Seite dabei höchstens einmal ganz aufgebaut", async ({ welt, $testInfo }) => {
  const m = (welt as any).ansichtW as Record<string, Ansicht>;
  for (const [k, v] of Object.entries(m)) {
    const text = `${k}: Szene nach dem Öffnen ${JSON.stringify(v.szeneOffen)}, am Ende ${JSON.stringify(v.szene)}`;
    console.log(`[leistung] Szenenaufbau ${KNOTEN} Knoten ${text}`);
    $testInfo.annotations.push({ type: "leistung", description: text });
    // E2E_SZENE_NEU=1 schaltet das Weiterverwenden zum Vergleich ab
    if (process.env["E2E_SZENE_NEU"] !== "1") expect(v.szene?.builds, "ganze Aufbauten der Seite (Version, Live-Stand, Hülle, Anhängen)").toBe(1);
  }
});

// ---------- kleine Datei (Testdaten aus huelle.steps.ts) ----------

When("ich die seitenweise bearbeitete Datei auf der Seite {string} ohne Auswahl bearbeite", async ({ page, welt }, seite: string) => {
  beobachten(page, welt);
  await page.goto(`/file/${welt.dateiId}?page=${encodeURIComponent(seitenId(welt, seite))}&edit=1`);
  await expect(ebenenBaum(page)).toBeVisible({ timeout: 30_000 });
  const beenden = page.getByRole("button", { name: "Bearbeiten beenden" });
  try { await expect(beenden).toBeVisible({ timeout: 8_000 }); } catch {
    await page.getByRole("button", { name: "Bearbeiten (gemeinsam, live)" }).click();
    await expect(beenden).toBeVisible({ timeout: 30_000 });
  }
});

When("das Laden einer Seite zum Bearbeiten dauert {int} Sekunden", async ({ page }, s: number) => {
  await page.route((u) => decodeURIComponent(u.pathname).includes("/sync/page:"), async (r) => {
    if (r.request().method() === "GET") await new Promise((ok) => setTimeout(ok, s * 1000));
    await r.continue();
  });
});

When("eine andere Person den Bildschirm {string} in {string} umbenennt", async ({ moqli, welt }, alt: string, neu: string) => {
  const id = await bildschirm(moqli, welt.dateiId!, alt);
  await moqli.aendern(welt.dateiId!, [{ op: "update", id, props: { name: neu } }], "Umbenennen (zweite Person)");
});

async function bildschirm(moqli: Parameters<typeof knoten>[0], dateiId: string, name: string): Promise<string> {
  const treffer = (await suche(moqli, dateiId, name, "frame")).find((n: any) => n.name === name);
  if (!treffer) throw new Error(`Bildschirm „${name}“ nicht gefunden`);
  return treffer.id;
}

Then("ist der Bildschirm {string} im Dokument {string} gefüllt", async ({ moqli, welt }, name: string, hex: string) => {
  const id = await bildschirm(moqli, welt.dateiId!, name);
  await expect.poll(async () => fuellung(await knoten(moqli, welt.dateiId!, id)), { timeout: 15_000 }).toBe(hex);
});

Then("zeigt der Inspektor sofort die Füllung {string} und die Statusanzeige „Speichert …“", async ({ page }, hex: string) => {
  await expect(inspektor(page).getByRole("textbox", { name: "Füllung (Hex)" })).toHaveValue(new RegExp(hex, "i"), { timeout: 1_000 });
  await expect(page.getByText("Speichert …").first()).toBeVisible({ timeout: 2_000 });
});
