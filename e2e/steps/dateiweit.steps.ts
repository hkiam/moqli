/**
 * Schritte für „Große Dateien seitenweise – Funktionen über die ganze Datei“ (docs/19, Phase 2.5, MOQLI-T326 … T336):
 * Komponentenkatalog, Suche, Prüfregeln, Bibliotheksnutzung und Instanzen kommen bei seitenweise geöffneten Dateien
 * vom Server (`/api/files/:id/index/…`), die Versionsansicht lädt Versionspakete (`/versions/:n/package`). Testdaten
 * wie in seitenpakete.steps.ts; vor dem Öffnen als Version gespeichert (die Abfragen rechnen über dem gespeicherten Stand).
 */
import type { Page } from "@playwright/test";
import { expect, Given, Then, When, type MoqliApi, type Welt } from "./fixtures.ts";
import { fenster } from "../support/editor.ts";
import { inspektor } from "../support/devexport.ts";
import { projekt, suche } from "../support/komponenten.ts";
import { mitschnitt, seitenId, seitenweiseOeffnen } from "./seitenweise.steps.ts";
import { ebenenBaum } from "./ki.steps.ts";

const asset = (page: Page, name: string) => page.locator(`[data-asset="${name.replace(/"/g, '\\"')}"]`).first();
const suchFenster = (page: Page) => fenster(page, "Suchen und Ersetzen");
const dateiPruefung = (page: Page) => page.getByTestId("file-lint");
const bib = (page: Page) => page.getByRole("region", { name: "Bibliotheken" }).or(page.getByRole("dialog", { name: "Bibliotheken" }));
const versionsPanel = (page: Page) => page.getByRole("complementary").filter({ has: page.getByRole("heading", { name: "Versionsverlauf", exact: true }) });

/** ID einer Ebene über ihren Namen (genau ein Treffer erwartet) */
async function ebeneId(moqli: MoqliApi, welt: Welt, name: string, typ?: string): Promise<string> {
  const liste = (await suche(moqli, welt.dateiId!, name, typ)).filter((n) => n.name === name);
  expect(liste.length, `Ebene „${name}“`).toBeGreaterThan(0);
  return (liste[0].id ?? liste[0].address) as string;
}

/** Nummer einer gespeicherten Version über ihre Bezeichnung */
async function versionNr(moqli: MoqliApi, welt: Welt, label: string): Promise<number> {
  const liste = (await moqli.ok(moqli.get(`/api/files/${welt.dateiId}/versions`))) as { number: number; label: string | null }[];
  const v = liste.find((x) => x.label === label);
  if (!v) throw new Error(`Keine Version „${label}“`);
  return v.number;
}

const versionsPaketAnfragen = (welt: Welt, nr: number, seite: string) => {
  const id = encodeURIComponent(seitenId(welt, seite));
  return mitschnitt(welt).urls.filter((u) => u.startsWith("GET ") && u.includes(`/versions/${nr}/package?`) && new RegExp(`pages=([^&]*,)?${id}(,|&|$)`).test(u));
};

// ---------- Testdaten ----------

Given("die Ebene {string} wird gelöscht", async ({ moqli, welt }, name: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "delete", id: await ebeneId(moqli, welt, name) }]);
});

Given("auf der Seite {string} liegt ein Rahmen {string}, der wie die Komponente aussieht, aber keine Instanz ist", async ({ moqli, welt }, seite: string, name: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "create", type: "frame", parent: seitenId(welt, seite), props: { name, x: 600, y: 0, width: 120, height: 40, fill: "#0f6cbd" } }]);
});

Given("auf der Seite {string} liegt eine weitere Instanz von {string}", async ({ moqli, welt }, seite: string, komp: string) => {
  // die vorhandene Instanz (auf „Bildschirm“) merken, bevor die weitere entsteht
  welt.ids[`instanz:${komp}`] = await ebeneId(moqli, welt, komp, "instance");
  await moqli.aendern(welt.dateiId!, [{ op: "instance", component: await ebeneId(moqli, welt, komp, "component"), parent: seitenId(welt, seite), props: { x: 600, y: 0 } }]);
});

Given("eine Datei {string} mit den Seiten {string} und {string} und einer Instanz von {string} aus der Bibliothek auf {string}", async ({ moqli, welt }, datei: string, s1: string, s2: string, komp: string, ziel: string) => {
  if (ziel !== s2) throw new Error(`Die Instanz liegt auf der zweiten Seite („${s2}“)`);
  const bibId = welt.ids[`bib:${welt.ids["bib:name"]}`]!;
  const f = await moqli.neueDatei(await projekt(moqli, welt), `${datei} ${welt.lauf}`);
  welt.dateiId = f.id;
  await moqli.ok(moqli.q("use_library", { fileId: f.id, library: bibId, enabled: true }));
  const refs = await moqli.aendern(f.id, [
    { op: "page", ref: "p1", name: s1 },
    { op: "create", type: "frame", parent: "$p1", props: { name: "Leer", x: 0, y: 0, width: 390, height: 844, fill: "#ffffff" } },
    { op: "page", ref: "p2", name: s2 },
    { op: "instance", component: komp, parent: "$p2", props: { x: 0, y: 0 } },
  ]);
  welt.ids[`seite:${s1}`] = refs["p1"]!; welt.ids[`seite:${s2}`] = refs["p2"]!;
});

Given("im Bildschirm {string} steht ein Text aus 40-mal {string} und {string} und der Stand ist als Version gespeichert", async ({ moqli, welt }, frame: string, a: string, ende: string) => {
  await moqli.aendern(welt.dateiId!, [{ op: "create", type: "text", parent: await ebeneId(moqli, welt, frame, "frame"), props: { name: "Lang", text: `${a.repeat(40)}${ende}`, x: 10, y: 300 } }]);
  await moqli.ok(moqli.post(`/api/files/${welt.dateiId}/versions/live`, { label: "Langer Text" }));
});

Given("der Server kennt keine dateiweiten Abfragen", async ({ page }) => {
  // wie ein älterer Server: allgemeines 404 der API
  await page.route("**/api/files/*/index/**", (r) => r.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "Nicht gefunden" }) }));
});

// ---------- Bedienung ----------

When("ich im Assets-Panel die Komponente {string} anklicke", async ({ page }, name: string) => {
  await asset(page, name).click();
});

When("ich im Fenster „Suchen und Ersetzen“ den Bereich {string} wähle", async ({ page }, bereich: string) => {
  await suchFenster(page).getByRole("combobox", { name: "Bereich" }).selectOption({ label: bereich });
});

When("ich im Fenster „Suchen und Ersetzen“ den Treffer auf der Seite {string} anklicke", async ({ page }, seite: string) => {
  await suchFenster(page).getByRole("listitem").filter({ hasText: seite }).getByRole("button").first().click();
});

When("ich im Versionsverlauf die Version {string} ansehe", async ({ page }, label: string) => {
  await versionsPanel(page).getByRole("listitem").filter({ hasText: label }).getByRole("button").first().click();
  await expect(page.getByRole("status").filter({ hasText: "schreibgeschützt" })).toBeVisible({ timeout: 30_000 });
});

When("ich in der Leiste „Befunde“ auf „Ganze Datei prüfen …“ klicke", async ({ page }) => {
  await page.getByRole("region", { name: "Befunde" }).getByRole("button", { name: "Ganze Datei prüfen …" }).click();
});

When("ich in „Ganze Datei prüfen“ den Befund auf der Seite {string} anklicke", async ({ page }, seite: string) => {
  await dateiPruefung(page).getByRole("listitem").filter({ hasText: `${seite}` }).locator('button[data-lint-rule="detached-instance"]').first().click();
});

When("ich die Datei seitenweise mit der ausgewählten Instanz von {string} auf {string} öffne", async ({ page, welt }, komp: string, seite: string) => {
  await seitenweiseOeffnen(page, welt, seite, `&partial=1&node=${encodeURIComponent(welt.ids[`instanz:${komp}`]!)}`);
  await expect(ebenenBaum(page)).toBeVisible({ timeout: 30_000 });
});

// ---------- Prüfungen (Oberfläche) ----------

Then("listet das Assets-Panel die Komponente {string} mit einem Vorschaubild vom Server", async ({ page }, name: string) => {
  await expect(asset(page, name)).toBeVisible({ timeout: 20_000 });
  const img = asset(page, name).locator("img");
  await expect(img).toHaveAttribute("src", /\/index\/components\/[^/]+\/preview\.png/);
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), { timeout: 20_000 }).toBe(true);
});

Then("listet das Assets-Panel die Komponente {string}", async ({ page }, name: string) => {
  await expect(asset(page, name)).toBeVisible({ timeout: 20_000 });
});

Then("zeigt das Assets-Panel keinen Hinweis auf nur geladene Seiten", async ({ page }) => {
  await expect(page.getByTestId("assets-partial")).toHaveCount(0);
});

Then("zeigt das Assets-Panel den Hinweis auf nur geladene Seiten", async ({ page }) => {
  await expect(page.getByTestId("assets-partial")).toBeVisible({ timeout: 20_000 });
});

Then("sagt das Fenster „Suchen und Ersetzen“, dass die Suche über alle Seiten auf dem Server läuft", async ({ page }) => {
  await expect(suchFenster(page).getByTestId("find-remote")).toBeVisible();
});

Then("listet das Fenster „Suchen und Ersetzen“ einen Treffer auf der Seite {string}", async ({ page }, seite: string) => {
  await expect(suchFenster(page).getByRole("listitem").filter({ hasText: seite }).first()).toBeVisible({ timeout: 20_000 });
});

Then("lädt der Browser die Version {string} seitenweise mit der Seite {string} und nicht ganz", async ({ moqli, welt }, label: string, seite: string) => {
  const nr = await versionNr(moqli, welt, label);
  await expect.poll(() => versionsPaketAnfragen(welt, nr, seite).length, { timeout: 20_000 }).toBe(1);
  expect(mitschnitt(welt).urls.filter((u) => u.includes(`/versions/${nr}/document`))).toEqual([]);
});

Then("lädt der Browser die Seite {string} der Version {string} nach", async ({ moqli, welt }, seite: string, label: string) => {
  const nr = await versionNr(moqli, welt, label);
  await expect.poll(() => versionsPaketAnfragen(welt, nr, seite).length, { timeout: 20_000 }).toBe(1);
});

Then("zeigt „Bibliotheken“ keinen Hinweis auf nur geladene Seiten", async ({ page }) => {
  await expect(bib(page).getByTestId("libs-partial")).toHaveCount(0);
});

Then("listet „Ganze Datei prüfen“ einen Befund auf der Seite {string}", async ({ page }, seite: string) => {
  await expect(dateiPruefung(page).getByRole("listitem").filter({ hasText: seite }).locator('button[data-lint-rule="detached-instance"]').first()).toBeVisible({ timeout: 30_000 });
});

Then("nennt der Inspektor unter „Verwendung“ {string}", async ({ page }, text: string) => {
  await expect(inspektor(page).getByTestId("component-usage")).toContainText(text, { timeout: 20_000 });
});

// ---------- Schnittstelle ----------

interface Katalog { version: number; groups: { id: string; name: string; items: { id: string; name: string; pageId: string }[] }[]; instanceCounts: Record<string, number> }
const katalog = (welt: Welt) => (welt as any).katalog as { json: Katalog; etag: string };
const katalogItem = (welt: Welt, name: string) => {
  const it = katalog(welt).json.groups.flatMap((g) => g.items).find((i) => i.name === name);
  if (!it) throw new Error(`„${name}“ fehlt im Katalog`);
  return it;
};

When("ich den Komponentenkatalog der Datei abrufe", async ({ moqli, welt }) => {
  const r = await moqli.ctx.get(`/api/files/${welt.dateiId}/index/components`);
  expect(r.status(), await r.text()).toBe(200);
  (welt as any).katalog = { json: await r.json(), etag: r.headers()["etag"]! };
  expect(katalog(welt).etag).toBeTruthy();
});

Then("nennt der Katalog {string} und {string} auf der Seite {string}", async ({ welt }, a: string, b: string, seite: string) => {
  for (const n of [a, b]) expect(katalogItem(welt, n).pageId).toBe(seitenId(welt, seite));
});

Then("zählt der Katalog {int} Instanz von {string}", async ({ welt }, anzahl: number, name: string) => {
  expect(katalog(welt).json.instanceCounts[katalogItem(welt, name).id] ?? 0).toBe(anzahl);
});

Then("liefert die Vorschau von {string} ein PNG", async ({ moqli, welt }, name: string) => {
  const r = await moqli.ctx.get(`/api/files/${welt.dateiId}/index/components/${encodeURIComponent(katalogItem(welt, name).id)}/preview.png`);
  expect(r.status()).toBe(200);
  expect(r.headers()["content-type"]).toBe("image/png");
  expect((await r.body()).subarray(1, 4).toString()).toBe("PNG");
});

Then("antwortet der Katalog beim erneuten Abruf mit demselben ETag mit 304", async ({ moqli, welt }) => {
  const r = await moqli.ctx.get(`/api/files/${welt.dateiId}/index/components`, { headers: { "if-none-match": katalog(welt).etag } });
  expect(r.status()).toBe(304);
});

When("ich über die Schnittstelle in Ebenennamen nach {string} suche", async ({ moqli, welt }, q: string) => {
  welt.antwort = await moqli.get(`/api/files/${welt.dateiId}/index/search?${new URLSearchParams({ q, target: "names" })}`);
  expect(welt.antwort.status, welt.antwort.text).toBe(200);
});

Then("liegt der Treffer {string} auf der Seite {string}", async ({ welt }, name: string, seite: string) => {
  const hits = welt.antwort!.json.hits as { name: string; pageId: string }[];
  expect(hits.filter((h) => h.name === name).map((h) => h.pageId)).toEqual([seitenId(welt, seite)]);
});

When("ich über die Schnittstelle mit dem regulären Ausdruck {string} in Texten suche", async ({ moqli, welt }, q: string) => {
  const t0 = Date.now();
  welt.antwort = await moqli.get(`/api/files/${welt.dateiId}/index/search?${new URLSearchParams({ q, target: "text", regex: "1" })}`);
  welt.ids["dauer"] = String(Date.now() - t0);
});

Then("bricht der Server die Suche nach wenigen Sekunden mit dem Hinweis {string} ab", async ({ welt }, hinweis: string) => {
  expect(welt.antwort!.status, welt.antwort!.text).toBe(422);
  expect(welt.antwort!.text).toContain(hinweis);
  expect(Number(welt.ids["dauer"])).toBeLessThan(10_000);
});

When("ich das Seitenpaket der Seite {string} aus der Version {string} abrufe", async ({ moqli, welt }, seite: string, label: string) => {
  const nr = await versionNr(moqli, welt, label);
  const r = await moqli.ctx.get(`/api/files/${welt.dateiId}/versions/${nr}/package?pages=${encodeURIComponent(seitenId(welt, seite))}`);
  expect(r.status(), await r.text()).toBe(200);
  (welt as any).versionsPaket = await r.json();
});

Then("enthält das Versionspaket die Ebene {string} und nur die Seite {string}", async ({ welt }, name: string, seite: string) => {
  const pkg = (welt as any).versionsPaket as { nodes: Record<string, { name: string }>; partial?: { pages: string[] } };
  expect(Object.values(pkg.nodes).map((n) => n.name)).toContain(name);
  expect(pkg.partial?.pages).toEqual([seitenId(welt, seite)]);
});

Then("enthält das aktuelle Seitenpaket der Seite {string} die Ebene {string} nicht mehr", async ({ moqli, welt }, seite: string, name: string) => {
  const r = await moqli.ctx.get(`/api/files/${welt.dateiId}/package?pages=${encodeURIComponent(seitenId(welt, seite))}`);
  expect(r.status()).toBe(200);
  const pkg = (await r.json()) as { nodes: Record<string, { name: string }> };
  expect(Object.values(pkg.nodes).map((n) => n.name)).not.toContain(name);
});

