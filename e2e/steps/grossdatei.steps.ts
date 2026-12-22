/**
 * Schritte für „21 Leistung – große Bibliothek“ (docs/19, Phase 0.2): synthetischen Testkörper aus tools/bigfile als
 * .moqli hochladen, im Viewer bzw. im gemeinsamen Bearbeiten öffnen, Zeit bis zur ersten Darstellung und JS-Heap
 * (CDP `Performance.getMetrics`) messen und als Anhang „Leistung“ in den Bericht schreiben (HTML-Bericht, Ausgabe in
 * junit.xml) sowie als Zeile in reports[/<port>]/leistung.jsonl (Verlauf, CI-Artefakt). Der Cucumber-JSON-Bericht lässt
 * Anhänge derzeit weg (`skipAttachments` des Reporters).
 *
 * Größe: 30.000 Knoten im Standardlauf, 100.000 mit E2E_BIGFILE=1, beliebig mit E2E_BIGFILE_KNOTEN=<n>.
 * Statt des Testkörpers lässt sich mit E2E_BIGFILE_DATEI=<pfad.moqli> eine echte Datei messen (nur lokal; die Datei
 * bleibt außerhalb des Repos, in den Bericht gehen nur Kennzahlen).
 * Grenzwerte sind vorerst weich (siehe ZIELE): gemessen und protokolliert, das Szenario scheitert nur bei Absturz des
 * Tabs oder wenn keine Darstellung erscheint. Mit dem seitenweisen Laden werden sie zu harten Prüfungen.
 */
import type { CDPSession, Page } from "@playwright/test";
import { expect, Given, Then, When, type Welt } from "./fixtures.ts";
import { ebenenBaum } from "./ki.steps.ts";
import { PORT } from "../support/konto.ts";
import { seitenZeile } from "../support/editor.ts";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { unzipSync } from "fflate";
import { generateBigfile, moqliFile } from "../../tools/bigfile/generate.ts";
import type { MoqliDocument, Node } from "../../packages/model/src/index.ts";

const DATEI = process.env["E2E_BIGFILE_DATEI"];
const KNOTEN = Number(process.env["E2E_BIGFILE_KNOTEN"] ?? (process.env["E2E_BIGFILE"] === "1" ? 100_000 : 30_000));

/** Zielwerte aus docs/19 Abschnitt 4 (typische Seite); noch nicht verbindlich */
const ZIELE = { ersteDarstellungKaltMs: 4000, ersteDarstellungWarmMs: 2000, heapTypischMb: 300, heapGroessteSeiteMb: 800 };

interface Messung {
  knoten: number; modus: "ansehen" | "bearbeiten"; dateiMb: number;
  aufbauMs: number; hochladenMs: number; ersteDarstellungMs?: number;
  heapMb?: number; heapNachGcMb?: number; heapGesamtMb?: number; performanceMemoryMb?: number;
  absturz: boolean; ziele: typeof ZIELE; zielErreicht?: { zeit: boolean; heap: boolean };
  /** Server (GET /api/admin/memory, nur als Administration): Heap nach dem Öffnen und Live-Stand der Datei */
  server?: { heapMb: number; rssMb: number; live?: unknown };
  /** Knotenformat der Seiten-Docs laut Server (`compact1` bzw. `v1`, Strang Z) */
  format?: string;
  /** Bearbeiten der Bibliotheksseite selbst (T380, Strang Z): Laden der Seite, Umbenennen, Speicher in Browser und Server */
  bibliothek?: { knoten: number; ladenMs: number; heapNachGcMb: number; umbenennenMs: number; heapNachAenderungMb: number; serverHeapMb?: number; serverHeapNachRuheMb?: number };
}

const messung = (welt: Welt): Messung => (welt as any).grossdatei;
const MB = (n: number) => Math.round((n / 1048576) * 10) / 10;

/** Testkörper einmal je Worker erzeugen (gleicher Seed → gleiche Datei) */
let cache: { bytes: Buffer; ersteEbene: string; knoten: number; ms: number } | undefined;
/** Variante mit sichtbarer Bibliotheksseite (T380): Seite „Bibliothek“ statt der internen, sonst gleich */
let cacheSichtbar: { bytes: Buffer; ersteEbene: string; knoten: number; ms: number; bibliothek: { name: string; ebene: string; knoten: number } } | undefined;
function testkoerperSichtbar() {
  if (cacheSichtbar) return cacheSichtbar;
  const t = Date.now();
  const big = generateBigfile({ nodes: KNOTEN, seed: 1, name: `Große Bibliothek (synthetisch, ${Math.round(KNOTEN / 1000)}k, Bibliothek sichtbar)` });
  const doc = big.doc;
  // Kindindex einmal bauen (je Knoten filtern wäre bei 100k quadratisch)
  const index = new Map<string, Node[]>();
  for (const n of Object.values(doc.nodes) as Node[]) if (n.parentId) (index.get(n.parentId) ?? index.set(n.parentId, []).get(n.parentId)!).push(n);
  const kinder = (id: string) => (index.get(id) ?? []).slice().sort((a, b) => (a.position < b.position ? -1 : 1));
  const lib = kinder(doc.rootId).find((p) => p.internal)!;
  doc.nodes[lib.id] = { ...lib, internal: false, name: "Bibliothek" };
  let anzahl = 0;
  const offen = [lib.id];
  while (offen.length) for (const k of index.get(offen.pop()!) ?? []) { anzahl++; offen.push(k.id); }
  const seite = kinder(doc.rootId).find((p) => !p.internal && p.id !== lib.id && kinder(p.id).length) ?? kinder(doc.rootId).find((p) => kinder(p.id).length)!;
  cacheSichtbar = {
    bytes: Buffer.from(moqliFile(big)), ersteEbene: kinder(seite.id)[0]!.name, knoten: Object.keys(doc.nodes).length, ms: Date.now() - t,
    bibliothek: { name: "Bibliothek", ebene: kinder(lib.id)[0]!.name, knoten: anzahl },
  };
  return cacheSichtbar;
}

function testkoerper() {
  if (cache) return cache;
  const t = Date.now();
  let bytes: Buffer, doc: MoqliDocument;
  if (DATEI) {
    bytes = readFileSync(DATEI);
    const gz = unzipSync(bytes, { filter: (f) => f.name === "document.client.json.gz" })["document.client.json.gz"]!;
    doc = JSON.parse(gunzipSync(gz).toString("utf8")) as MoqliDocument;
  } else {
    const big = generateBigfile({ nodes: KNOTEN, seed: 1, name: `Große Bibliothek (synthetisch, ${Math.round(KNOTEN / 1000)}k)` });
    doc = big.doc;
    bytes = Buffer.from(moqliFile(big));
  }
  const kinder = (id: string) => Object.values(doc.nodes).filter((n: Node) => n.parentId === id).sort((a, b) => (a.position < b.position ? -1 : 1));
  // der Viewer öffnet die erste sichtbare Seite
  const seite = kinder(doc.rootId).find((p) => !p.internal && kinder(p.id).length)!;
  cache = { bytes, ersteEbene: kinder(seite.id)[0]!.name, knoten: Object.keys(doc.nodes).length, ms: Date.now() - t };
  return cache;
}

Given("der synthetische Testkörper einer großen Bibliothek ist als Datei angelegt", async ({ moqli, welt, $testInfo }) => {
  await testkoerperAnlegen(moqli, welt, $testInfo, testkoerper());
});

Given("der synthetische Testkörper einer großen Bibliothek ist mit sichtbarer Bibliotheksseite als Datei angelegt", async ({ moqli, welt, $testInfo }) => {
  const k = testkoerperSichtbar();
  await testkoerperAnlegen(moqli, welt, $testInfo, k);
  (welt as any).bibliotheksseite = k.bibliothek;
});

async function testkoerperAnlegen(moqli: any, welt: Welt, $testInfo: { setTimeout(ms: number): void }, k: { bytes: Buffer; ersteEbene: string; knoten: number; ms: number }) {
  $testInfo.setTimeout(KNOTEN > 50_000 || DATEI ? 900_000 : 300_000);
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E Große Bibliothek ${welt.lauf}`);
  const t = Date.now();
  const r = await moqli.ctx.post(`/api/projects/${welt.projektId}/files`, {
    multipart: { file: { name: `${DATEI ? "messdatei" : "grosse-bibliothek"}-${welt.lauf}.moqli`, mimeType: "application/octet-stream", buffer: k.bytes } },
    timeout: 300_000,
  });
  expect(r.status(), await r.text()).toBe(201);
  const [f] = await r.json();
  welt.dateiId = f.id;
  welt.ids["erste-ebene"] = k.ersteEbene;
  (welt as any).grossdatei = { knoten: k.knoten, modus: "ansehen", dateiMb: MB(k.bytes.length), aufbauMs: k.ms, hochladenMs: Date.now() - t, absturz: false, ziele: ZIELE } satisfies Messung;
}

async function oeffnen(page: Page, welt: Welt, modus: Messung["modus"]) {
  const m = messung(welt);
  m.modus = modus;
  page.on("crash", () => { m.absturz = true; });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const start = Date.now();
  await page.goto(`/file/${welt.dateiId}${modus === "bearbeiten" ? "?edit=1" : ""}`);
  // erste Darstellung: Fläche gezeichnet und oberste Ebene der Startseite im Ebenenpanel
  await expect(page.locator("main.stage canvas").first()).toBeVisible({ timeout: 600_000 });
  await expect(ebenenBaum(page).getByText(welt.ids["erste-ebene"]!, { exact: true }).first()).toBeVisible({ timeout: 600_000 });
  if (modus === "bearbeiten") await expect(page.getByRole("button", { name: "Bearbeiten beenden" })).toBeVisible({ timeout: 600_000 });
  m.ersteDarstellungMs = Date.now() - start;
  await heapMessen(cdp, page, m);
  (welt as any).cdp = cdp;
}

async function heapMessen(cdp: CDPSession, page: Page, m: Messung) {
  const wert = async (name: string) => ((await cdp.send("Performance.getMetrics")).metrics.find((x) => x.name === name)?.value ?? 0);
  m.heapMb = MB(await wert("JSHeapUsedSize"));
  m.heapGesamtMb = MB(await wert("JSHeapTotalSize"));
  m.performanceMemoryMb = MB(await page.evaluate(() => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0));
  await cdp.send("HeapProfiler.collectGarbage");
  m.heapNachGcMb = MB(await wert("JSHeapUsedSize"));
}

When("ich den Testkörper im Viewer öffne und die Zeit bis zur ersten Darstellung messe", async ({ page, welt }) => {
  await oeffnen(page, welt, "ansehen");
});

When("ich den Testkörper im gemeinsamen Bearbeiten öffne und die Zeit bis zur ersten Darstellung messe", async ({ page, welt }) => {
  await oeffnen(page, welt, "bearbeiten");
});

/**
 * T380 (Strang Z): Bibliotheksseite selbst bearbeiten – Seite wechseln (lädt ihr Seiten-Doc in den Browser), eine Ebene
 * umbenennen, Speicher nach Speicherbereinigung in Browser und Server; nach der Ruhezeit des Servers noch einmal.
 */
When("ich zur Bibliotheksseite wechsle, dort eine Ebene umbenenne und den Speicher messe", async ({ page, welt, moqli, $testInfo }) => {
  $testInfo.setTimeout(Math.max($testInfo.timeout, 900_000));
  const m = messung(welt);
  const b = (welt as any).bibliotheksseite as { name: string; ebene: string; knoten: number };
  const cdp = (welt as any).cdp as CDPSession;
  const gc = async () => { await cdp.send("HeapProfiler.collectGarbage"); await cdp.send("HeapProfiler.collectGarbage"); return MB((await cdp.send("Performance.getMetrics")).metrics.find((x) => x.name === "JSHeapUsedSize")?.value ?? 0); };
  const serverHeap = async () => { const r = await moqli.get("/api/admin/memory"); return r.status === 200 ? MB((r.json as { process: { heapUsed: number } }).process.heapUsed) : undefined; };
  const info = await moqli.get(`/api/files/${welt.dateiId}/live/info`);
  m.format = info.json?.compactPages === 1 ? "compact1" : "v1";
  let t = Date.now();
  // Strang W: zum Ansehen kommt die Seite als Objekte über /live/view/, das Seiten-Doc erst zum Bearbeiten
  const doc = page.waitForResponse((r) => r.request().method() === "GET" && /\/sync\/page:|\/live\/view\//.test(decodeURIComponent(new URL(r.url()).pathname)), { timeout: 600_000 });
  await seitenZeile(page, b.name).click();
  await (await doc).finished();
  const zeile = ebenenBaum(page).getByRole("treeitem").filter({ hasText: b.ebene }).first();
  await expect(zeile).toBeVisible({ timeout: 600_000 });
  const ladenMs = Date.now() - t;
  const heapNachGcMb = await gc();
  t = Date.now();
  await zeile.getByText(b.ebene, { exact: true }).dblclick();
  const feld = ebenenBaum(page).getByRole("textbox", { name: "Ebenenname" });
  await feld.fill(`${b.ebene} geändert`);
  const gesendet = page.waitForResponse((r) => r.request().method() === "POST" && decodeURIComponent(new URL(r.url()).pathname).includes("/sync/page:"), { timeout: 600_000 });
  await feld.press("Enter");
  await (await gesendet).finished();
  const umbenennenMs = Date.now() - t;
  const heapNachAenderungMb = await gc();
  const serverHeapMb = await serverHeap();
  m.bibliothek = { knoten: b.knoten, ladenMs, heapNachGcMb, umbenennenMs, heapNachAenderungMb, ...(serverHeapMb !== undefined ? { serverHeapMb } : {}) };
  // Server nach der Ruhezeit (MOQLI_PAGE_IDLE_S, für Messläufe z. B. 5 s): ruhende Seiten-Docs nur kodiert
  const ruhe = Number(process.env["E2E_RUHE_S"] ?? 0);
  if (ruhe > 0) {
    await page.waitForTimeout(ruhe * 1000 + 20_000);
    const nach = await serverHeap();
    if (nach !== undefined) m.bibliothek.serverHeapNachRuheMb = nach;
  }
});

Then("erscheint die erste Seite des Testkörpers ohne Absturz des Tabs", async ({ page, welt }) => {
  const m = messung(welt);
  expect(m.absturz, "Browser-Tab ist abgestürzt").toBe(false);
  expect(page.isClosed()).toBe(false);
  await expect(ebenenBaum(page).getByRole("treeitem").first()).toBeVisible();
});

Then("stehen Zeit bis zur ersten Darstellung und JS-Heap im Bericht", async ({ moqli, welt, $testInfo }) => {
  const m = messung(welt);
  const mem = await moqli.get("/api/admin/memory");
  if (mem.status === 200) {
    const j = mem.json as { process: { heapUsed: number; rss: number }; live: { files?: { fileId: string }[] } };
    m.server = { heapMb: MB(j.process.heapUsed), rssMb: MB(j.process.rss), live: j.live.files?.find((f) => f.fileId === welt.dateiId) };
  }
  // weich: nur protokollieren (Ziele aus docs/19 Abschnitt 4, Startseite = typische Seite)
  m.zielErreicht = { zeit: (m.ersteDarstellungMs ?? Infinity) <= ZIELE.ersteDarstellungKaltMs, heap: (m.heapNachGcMb ?? Infinity) <= ZIELE.heapTypischMb };
  const bib = m.bibliothek ? `; Bibliotheksseite (${m.bibliothek.knoten} Ebenen, ${m.format}): laden ${m.bibliothek.ladenMs} ms, Heap nach GC ${m.bibliothek.heapNachGcMb} MB, umbenennen ${m.bibliothek.umbenennenMs} ms, danach ${m.bibliothek.heapNachAenderungMb} MB, Server ${m.bibliothek.serverHeapMb ?? "–"} MB${m.bibliothek.serverHeapNachRuheMb !== undefined ? ` (nach Ruhe ${m.bibliothek.serverHeapNachRuheMb} MB)` : ""}` : "";
  const text = `${DATEI ? "Messdatei" : "Große Bibliothek"} ${m.knoten} Knoten (${m.modus}): erste Darstellung ${m.ersteDarstellungMs} ms, JS-Heap ${m.heapMb} MB (nach GC ${m.heapNachGcMb} MB), .moqli ${m.dateiMb} MB, Hochladen ${m.hochladenMs} ms${m.server ? `, Server-Heap ${m.server.heapMb} MB` : ""}${bib}`;
  console.log(`[leistung] ${text}`);
  $testInfo.annotations.push({ type: "leistung", description: text });
  await $testInfo.attach("Leistung", { body: JSON.stringify(m, null, 2), contentType: "application/json" });
  const datei = join(dirname($testInfo.config.configFile ?? "."), PORT === "4810" ? "reports" : `reports/${PORT}`, "leistung.jsonl");
  mkdirSync(dirname(datei), { recursive: true });
  appendFileSync(datei, `${JSON.stringify({ zeit: new Date().toISOString(), szenario: $testInfo.title, ...m })}\n`);
  expect(m.ersteDarstellungMs).toBeGreaterThan(0);
  expect(m.heapMb).toBeGreaterThan(0);
  await (welt as any).cdp?.detach().catch(() => {});
});
