/**
 * Schritte für „Seitenweise bearbeiten – Komponenten anderer Seiten ohne deren Seite im Browser“ (Strang F, ADR 0007
 * Option F, MOQLI-T354 … T357): Die Hülle (Komponenten anderer Seiten) hält der Browser als einfache Objekte; geladen
 * zum Bearbeiten ist eine Seite genau dann, wenn der Browser ihr Seiten-Doc über `GET /sync/page:<id>` holt.
 * T357 misst den JS-Heap beim seitenweisen Bearbeiten des großen Testkörpers in beiden Modi (`moqli.huelle`).
 */
import type { CDPSession, Page } from "@playwright/test";
import { expect, Given, Then, When, type Welt } from "./fixtures.ts";
import { seitenZeile } from "../support/editor.ts";
import { fuellung, id, inspektor, knoten } from "../support/komponenten.ts";
import { zweitesFenster, zweites } from "../support/prototyping.ts";
import { PORT } from "../support/konto.ts";
import { beobachten, mitschnitt, seitenId } from "./seitenweise.steps.ts";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// ---------- Testdaten ----------

Given("eine seitenweise bearbeitete Datei mit der Komponente {string} auf der Seite {string} und Instanzen auf {string} und {string}", async ({ moqli, welt }, komp: string, lib: string, s1: string, s2: string) => {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Hülle ${welt.lauf}`);
  welt.dateiId = f.id;
  const refs = await moqli.aendern(f.id, [
    { op: "page", ref: "pl", name: lib },
    { op: "create", ref: "k", type: "component", parent: "$pl", props: { name: komp, x: 0, y: 0, width: 120, height: 40, fill: "#0f6cbd" } },
    { op: "create", ref: "u", type: "component", parent: "$pl", props: { name: "Unbenutzt", x: 200, y: 0, width: 120, height: 40, fill: "#107c10" } },
    { op: "page", ref: "p1", name: s1 },
    { op: "create", ref: "f1", type: "frame", parent: "$p1", props: { name: "Start", x: 0, y: 0, width: 390, height: 844, fill: "#ffffff" } },
    { op: "instance", ref: "i1", component: "$k", parent: "$f1", props: { x: 20, y: 20 } },
    { op: "page", ref: "p2", name: s2 },
    { op: "instance", ref: "i2", component: "$k", parent: "$p2", props: { x: 0, y: 0 } },
  ]);
  welt.ids[`seite:${lib}`] = refs["pl"]!;
  welt.ids[`seite:${s1}`] = refs["p1"]!;
  welt.ids[`seite:${s2}`] = refs["p2"]!;
  welt.ids[`komp:${komp}`] = refs["k"]!;
  welt.ids[`inst:${komp}`] = refs["i1"]!;
  welt.ids[`inst:${komp}@${s2}`] = refs["i2"]!;
  const info = await moqli.ok(moqli.put(`/api/files/${f.id}/live/format`, { pageDocs: true }));
  expect(info.paged).toBe(1);
});

// ---------- Bedienen ----------

/** Editor mit ausgewählter Ebene öffnen und den gemeinsamen Bearbeiten-Modus sicherstellen */
async function bearbeiten(page: Page, dateiId: string, pageId: string, nodeId: string) {
  // seitenweise: Seite mitgeben (der Knoten liegt erst nach dem Laden seiner Seite im Browser)
  await page.goto(`/file/${dateiId}?page=${encodeURIComponent(pageId)}&node=${encodeURIComponent(nodeId)}`);
  await expect(page.getByRole("tree", { name: "Ebenen" })).toBeVisible({ timeout: 30_000 });
  const beenden = page.getByRole("button", { name: "Bearbeiten beenden" });
  const starten = page.getByRole("button", { name: "Bearbeiten (gemeinsam, live)" });
  try { await expect(beenden).toBeVisible({ timeout: 8_000 }); return; } catch { /* nicht von selbst gestartet */ }
  await expect(starten).toBeEnabled({ timeout: 15_000 });
  await starten.click();
  await expect(beenden).toBeVisible({ timeout: 30_000 });
}

When("ich die Datei mit ausgewählter Instanz von {string} auf der Seite {string} bearbeite", async ({ page, welt }, komp: string, seite: string) => {
  beobachten(page, welt);
  await bearbeiten(page, welt.dateiId!, seitenId(welt, seite), id(welt, seite === "Bildschirm" ? `inst:${komp}` : `inst:${komp}@${seite}`));
  await expect(inspektor(page)).toBeVisible();
});

When("eine zweite Person die Komponente {string} in einem zweiten Fenster in {string} umbenennt", async ({ browser, welt }, komp: string, neu: string) => {
  const p = await zweitesFenster(browser, welt);
  await bearbeiten(p, welt.dateiId!, seitenId(welt, "Bibliothek"), id(welt, `komp:${komp}`));
  const baum = p.getByRole("tree", { name: "Ebenen" });
  await baum.getByRole("treeitem", { name: new RegExp(`^${komp}\\b`) }).first().getByText(komp, { exact: true }).dblclick();
  const feld = baum.getByRole("textbox", { name: "Ebenenname" });
  await feld.fill(neu);
  await feld.press("Enter");
  await expect(feld).toHaveCount(0);
});

// ---------- Prüfungen ----------

Then("nennt der Instanz-Abschnitt die Hauptkomponente {string}", async ({ page }, name: string) => {
  // Name der Hauptkomponente steht unter „Instanz“ (aus der Hülle, wenn ihre Seite nicht geladen ist)
  await expect(inspektor(page).getByText(name, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
});

/** Hat der Browser das Seiten-Doc der Seite geholt (= zum Bearbeiten geladen)? */
const seiteGeladen = (welt: Welt, seite: string) => {
  const pfad = `/sync/page:${seitenId(welt, seite)}`;
  return mitschnitt(welt).urls.some((u) => u.startsWith("GET ") && decodeURIComponent(u.split(" ")[1]!.split("?")[0]!).endsWith(pfad));
};

Then("hat mein Browser die Seite {string} nicht zum Bearbeiten geladen", async ({ page, welt }, seite: string) => {
  // laufende Abgleiche abwarten, dann darf keine Anfrage nach dem Seiten-Doc dabei gewesen sein
  await expect(page.getByRole("status", { name: "Alle Änderungen gespeichert" })).toBeVisible({ timeout: 15_000 });
  expect(seiteGeladen(welt, seite), `Seiten-Doc von „${seite}“ geladen`).toBe(false);
});

Then("hat mein Browser die Seite {string} zum Bearbeiten geladen", async ({ welt }, seite: string) => {
  await expect.poll(() => seiteGeladen(welt, seite), { timeout: 15_000 }).toBe(true);
});

Then("ist die Hauptkomponente {string} im Dokument {string} gefüllt", async ({ moqli, welt }, komp: string, hex: string) => {
  await expect.poll(async () => fuellung(await knoten(moqli, welt.dateiId!, id(welt, `komp:${komp}`))), { timeout: 15_000 }).toBe(hex);
});

Then("ist die Instanz von {string} auf der Seite {string} im Dokument {string} gefüllt", async ({ moqli, welt }, komp: string, seite: string, hex: string) => {
  await expect.poll(async () => fuellung(await knoten(moqli, welt.dateiId!, id(welt, `inst:${komp}@${seite}`))), { timeout: 15_000 }).toBe(hex);
});

Then("sieht die zweite Person die Hauptkomponente {string} rot gefüllt", async ({ welt }, _komp: string) => {
  const p = zweites(welt);
  await expect(inspektor(p).getByRole("textbox", { name: "Füllung (Hex)" })).toHaveValue(/ff0000/i, { timeout: 15_000 });
});

// ---------- T357: Speicher beim seitenweisen Bearbeiten des großen Testkörpers ----------

interface Schritt { schritt: string; heapNachGcMb: number }
/** wie grossdatei.steps.ts: 30.000 Knoten, 100.000 mit E2E_BIGFILE=1 */
const KNOTEN = Number(process.env["E2E_BIGFILE_KNOTEN"] ?? (process.env["E2E_BIGFILE"] === "1" ? 100_000 : 30_000));
const MB = (n: number) => Math.round((n / 1048576) * 10) / 10;

export async function heapNachGc(cdp: CDPSession): Promise<number> {
  const wert = async () => ((await cdp.send("Performance.getMetrics")).metrics.find((x) => x.name === "JSHeapUsedSize")?.value ?? 0);
  // so lange bereinigen, bis der Wert steht (Freigaben laufen teils erst nach dem nächsten Task)
  let vorher = Infinity;
  for (let i = 0; i < 8; i++) {
    await cdp.send("HeapProfiler.collectGarbage");
    const v = await wert();
    if (Math.abs(v - vorher) < 2 * 1048576) return MB(v);
    vorher = v;
    await new Promise((r) => setTimeout(r, 500));
  }
  return MB(vorher);
}

const pfadZeigt = (page: Page, seite: string) => page.getByRole("banner").getByRole("navigation", { name: "Pfad" }).getByText(seite, { exact: true });

When("ich den Testkörper im Modus {string} seitenweise bearbeite, zur Seite {string} und zurück wechsle und den Speicher messe", async ({ page, welt, $testInfo }, modus: string, seite: string) => {
  $testInfo.setTimeout(Math.max($testInfo.timeout, 900_000));
  // bisher: Hülle und verlassene Seiten als Y.Doc (Schalter), neu: Strang F. Im kleinen Standard-Testkörper (30k) ist
  // die Spielwiese kleiner als das Ebenen-Budget (5.000) – dort mit kleinerem Budget, damit die Freigabe greift.
  const budget = KNOTEN >= 80_000 ? "" : "1000";
  await page.addInitScript(([m, b]) => {
    try {
      if (m === "bisher") localStorage.setItem("moqli.huelle", "ydoc"); else localStorage.removeItem("moqli.huelle");
      if (b) localStorage.setItem("moqli.seitenbudget", b); else localStorage.removeItem("moqli.seitenbudget");
    } catch { /* ohne Speicher */ }
  }, [modus, budget] as const);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await page.goto(`/file/${welt.dateiId}?edit=1`);
  await expect(page.getByRole("button", { name: "Bearbeiten beenden" })).toBeVisible({ timeout: 600_000 });
  const schritte: Schritt[] = [{ schritt: "Bearbeiten beginnen", heapNachGcMb: await heapNachGc(cdp) }];
  // geöffnet ist die Seite, wenn ihr Seiten-Doc da ist und die Ebenenliste sie zeigt
  // (Strang W: zum Ansehen kommt die Seite als Objekte über /live/view/, das Seiten-Doc erst zum Bearbeiten)
  const doc = page.waitForResponse((r) => r.request().method() === "GET" && /\/sync\/page:|\/live\/view\//.test(decodeURIComponent(new URL(r.url()).pathname)), { timeout: 300_000 });
  await seitenZeile(page, seite).click();
  await expect(pfadZeigt(page, seite)).toBeVisible({ timeout: 120_000 });
  await (await doc).finished();
  await expect(page.getByRole("tree", { name: "Ebenen" }).getByRole("treeitem").first()).toBeVisible({ timeout: 120_000 });
  await page.waitForTimeout(1000);
  schritte.push({ schritt: `„${seite}“ geöffnet`, heapNachGcMb: await heapNachGc(cdp) });
  const zurueck = "Titelseite";
  await seitenZeile(page, zurueck).click();
  await expect(pfadZeigt(page, zurueck)).toBeVisible({ timeout: 120_000 });
  schritte.push({ schritt: "zurück", heapNachGcMb: await heapNachGc(cdp) });
  // Heap-Schnappschuss nach dem Zurückwechseln (Suche nach Haltern der verlassenen Seite): E2E_HEAPSNAPSHOT=<ordner>
  const ordner = process.env["E2E_HEAPSNAPSHOT"];
  if (ordner) {
    mkdirSync(ordner, { recursive: true });
    const teile: string[] = [];
    cdp.on("HeapProfiler.addHeapSnapshotChunk", (e) => { teile.push(e.chunk); });
    await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
    writeFileSync(join(ordner, `huelle-${modus}-${KNOTEN}.heapsnapshot`), teile.join(""));
  }
  await cdp.detach().catch(() => {});
  ((welt as any).huelle ??= {})[modus] = { knoten: KNOTEN, seitenbudget: budget || 5000, schritte };
});

Then("hält der Browser im Modus {string} nach dem Zurückwechseln weniger als im Modus {string} und der Speicher steht im Bericht", async ({ welt, $testInfo }, neu: string, alt: string) => {
  const m = (welt as any).huelle as Record<string, { schritte: Schritt[] }>;
  const text = Object.entries(m).map(([k, v]) => `${k}: ${v.schritte.map((s) => `${s.schritt} ${s.heapNachGcMb} MB`).join(" → ")}`).join("; ");
  console.log(`[leistung] Hülle/Seitenfreigabe ${text}`);
  $testInfo.annotations.push({ type: "leistung", description: text });
  await $testInfo.attach("Leistung", { body: JSON.stringify(m, null, 2), contentType: "application/json" });
  const datei = join(dirname($testInfo.config.configFile ?? "."), PORT === "4810" ? "reports" : `reports/${PORT}`, "leistung.jsonl");
  mkdirSync(dirname(datei), { recursive: true });
  appendFileSync(datei, `${JSON.stringify({ zeit: new Date().toISOString(), szenario: $testInfo.title, ...m })}\n`);
  const zurueck = (k: string) => m[k]!.schritte.at(-1)!.heapNachGcMb;
  const offen = (k: string) => m[k]!.schritte[1]!.heapNachGcMb;
  expect(zurueck(neu), "neu: nach dem Zurückwechseln weniger als bisher").toBeLessThan(zurueck(alt));
  expect(zurueck(neu), "neu: verlassene große Seite freigegeben").toBeLessThan(offen(neu));
});
