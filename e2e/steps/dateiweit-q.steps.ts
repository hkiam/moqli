/**
 * Schritte für Strang Q (docs/19): Listen über die ganze Datei bei seitenweise geöffneten großen Dateien – Dev-Mode-
 * Assets, Ziele im Prototyp-Editor, Bildschirme für Usability-Tests, Musterquellen samt Lösch-Hinweis und der Abgleich
 * gebundener Variablenwerte auf nicht geladenen Seiten. Testdaten wie in seitenpakete.steps.ts („Bausteine“ mit den
 * Komponenten „Knopf“ und „Unbenutzt“, „Bildschirm“ mit Frame „Start“, „Archiv“ mit Frame „Alt“).
 */
import type { Page } from "@playwright/test";
import { expect, Given, Then, When, type MoqliApi, type Welt } from "./fixtures.ts";
import { fenster } from "../support/editor.ts";
import { suche } from "../support/komponenten.ts";
import { dump, knoten } from "../support/inspektor.ts";
import { seitenId } from "./seitenweise.steps.ts";

const assetListe = (page: Page) => page.locator("section.asset-list");
const inspektorPrototyp = (page: Page) => page.getByRole("region", { name: "Prototyp" }).last();

async function ebeneMitNamen(moqli: MoqliApi, welt: Welt, name: string, typ?: string): Promise<string> {
  const liste = (await suche(moqli, welt.dateiId!, name, typ)).filter((n) => n.name === name);
  expect(liste.length, `Ebene „${name}“`).toBeGreaterThan(0);
  return (liste[0].id ?? liste[0].address) as string;
}

// ---------- Testdaten ----------

Given("auf der Seite {string} liegt das graue Rechteck {string}", async ({ moqli, welt }, seite: string, name: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "create", ref: "r", type: "rectangle", parent: seitenId(welt, seite), props: { name, x: 600, y: 0, width: 200, height: 120, fill: "#d9d9d9" } }]);
  welt.ids[`ebene:${name}`] = refs["r"]!;
});

Given("auf der Seite {string} liegt das Rechteck {string}, gebunden an die Farbvariable {string} = {string}", async ({ moqli, welt }, seite: string, name: string, v: string, farbe: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [
    { op: "variables", collection: "Farben", variables: { [v]: { type: "color", value: farbe } } },
    { op: "create", ref: "r", type: "rectangle", parent: seitenId(welt, seite), props: { name, x: 600, y: 0, width: 100, height: 60, fillVariable: v } },
  ]);
  welt.ids[`ebene:${name}`] = refs["r"]!;
});

// ---------- Dev Mode: Assets ----------

Then("nennt die Asset-Liste {string} von der nicht geladenen Seite {string}", async ({ page, welt }, name: string, seite: string) => {
  const zeile = assetListe(page).locator(`li[data-asset-page="${seitenId(welt, seite)}"]`).filter({ has: page.getByRole("button", { name, exact: true }) });
  await expect(zeile).toBeVisible({ timeout: 20_000 });
  await expect(zeile.locator(".asset-thumb.away")).toBeVisible();
  await expect(assetListe(page).getByTestId("dev-assets-whole")).toContainText("einer Seite, die nicht geladen ist");
  await expect(assetListe(page).getByTestId("dev-assets-partial")).toHaveCount(0);
});

Then("sagt die Asset-Liste, dass sie nur Assets der geladenen Seiten kennt", async ({ page }) => {
  await expect(assetListe(page).getByTestId("dev-assets-partial")).toBeVisible({ timeout: 20_000 });
  await expect(assetListe(page).getByTestId("dev-assets-whole")).toHaveCount(0);
});

// ---------- Prototyp-Ziele ----------

Then("sagt der Prototyp-Inspektor, dass das Ziel auf der nicht geladenen Seite {string} liegt", async ({ page }, seite: string) => {
  await expect(inspektorPrototyp(page).getByTestId("proto-target-away")).toContainText(`Ziel auf der Seite „${seite}“ (nicht geladen)`);
});

Then("bietet der Prototyp-Inspektor als Ziel {string} unter {string} an", async ({ page }, ziel: string, gruppe: string) => {
  const box = inspektorPrototyp(page).getByRole("combobox", { name: "Ziel" }).last();
  await expect(box.locator(`optgroup[label="${gruppe}"] option`, { hasText: ziel })).toHaveCount(1, { timeout: 20_000 });
});

Then("sagt der Prototyp-Inspektor, dass nur Ziele der geladenen Seiten zur Wahl stehen", async ({ page }) => {
  await expect(inspektorPrototyp(page).getByTestId("proto-targets-partial")).toBeVisible({ timeout: 20_000 });
  await expect(inspektorPrototyp(page).getByRole("combobox", { name: "Ziel" }).last().locator("option", { hasText: "Alt" })).toHaveCount(0);
});

Then("navigiert {string} laut Server bei Klick zum Bildschirm {string}", async ({ moqli, welt }, von: string, nach: string) => {
  const ziel = (await knoten(moqli, welt, nach))!.id;
  await expect.poll(async () => {
    const n = await knoten(moqli, welt, von);
    const s = JSON.stringify(n?.interactions ?? n?.prototype ?? n ?? {});
    return s.includes(ziel) && /navigate/.test(s);
  }, { timeout: 15_000 }).toBe(true);
});

// ---------- Usability-Tests ----------

Then("bietet der neue Usability-Test {string} unter {string} als Bildschirm an", async ({ page }, name: string, gruppe: string) => {
  const box = fenster(page, "Neuer Usability-Test").getByLabel("Start-Bildschirm");
  await expect(box.locator(`optgroup[label="${gruppe}"] option`, { hasText: name })).toHaveCount(1, { timeout: 20_000 });
});

Then("hat der gespeicherte Usability-Test {string} den Start {string} und das Ziel {string}", async ({ moqli, welt }, titel: string, start: string, ziel: string) => {
  const ids = { start: (await knoten(moqli, welt, start))!.id, ziel: (await knoten(moqli, welt, ziel))!.id };
  await expect.poll(async () => {
    const tests = (await moqli.ok(moqli.get(`/api/files/${welt.dateiId}/usability-tests`))) as { title: string; tasks: { start: string; success: string[] }[] }[];
    const t = tests.find((x) => x.title === titel);
    return t ? `${t.tasks[0]?.start === ids.start}/${t.tasks[0]?.success.includes(ids.ziel)}` : "fehlt";
  }).toBe("true/true");
});

// ---------- Musterquellen ----------

Then("sagt die Füllung, dass die Musterquelle auf der nicht geladenen Seite {string} liegt", async ({ page }, seite: string) => {
  await expect(page.getByTestId("pattern-source-away")).toContainText(`auf der Seite „${seite}“, die nicht geladen ist`);
});

Then("füllt laut Server ein Muster aus {string} die Ebene {string}", async ({ moqli, welt }, quelle: string, name: string) => {
  const src = (await knoten(moqli, welt, quelle))!.id;
  await expect.poll(async () => {
    const n = await knoten(moqli, welt, name);
    return (n?.fills ?? []).some((p: { type: string; sourceId?: string }) => p.type === "pattern" && p.sourceId === src);
  }, { timeout: 15_000 }).toBe(true);
});

// ---------- Variablen ----------

Then("hat laut Server die Ebene {string} die Füllfarbe {string}", async ({ moqli, welt }, name: string, farbe: string) => {
  const id = welt.ids[`ebene:${name}`]!;
  await expect.poll(async () => {
    const n = (await dump(moqli, welt.dateiId!)).find((x) => x.id === id);
    const c = n?.fills?.[0]?.color as { r: number; g: number; b: number } | undefined;
    return c ? "#" + [c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("") : undefined;
  }, { timeout: 20_000 }).toBe(farbe.toLowerCase());
});

// ---------- Schnittstelle ----------

When("ich die Bildschirme aller Seiten über die Schnittstelle abrufe", async ({ moqli, welt }) => {
  (welt as unknown as { liste: unknown }).liste = await moqli.ok(moqli.get(`/api/files/${welt.dateiId}/index/frames`));
});

Then("nennt die Bildschirmliste {string} auf der Seite {string}", async ({ welt }, name: string, seite: string) => {
  const liste = (welt as unknown as { liste: { pages: { name: string; frames: { name: string }[] }[] } }).liste;
  expect(liste.pages.find((p) => p.name === seite)?.frames.map((f) => f.name)).toContain(name);
});

When("ich die Musterquellen aller Seiten über die Schnittstelle abrufe", async ({ moqli, welt }) => {
  (welt as unknown as { liste: unknown }).liste = await moqli.ok(moqli.get(`/api/files/${welt.dateiId}/index/patterns`));
});

Then("nennt die Musterliste {string} als Quelle auf der Seite {string}", async ({ welt }, quelle: string, seite: string) => {
  const liste = (welt as unknown as { liste: { pages: { name: string; sources: { name: string }[] }[] } }).liste;
  expect(liste.pages.find((p) => p.name === seite)?.sources.map((s) => s.name)).toContain(quelle);
});
