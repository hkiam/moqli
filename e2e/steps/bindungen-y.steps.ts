/**
 * Schritte für Strang Y (docs/19): Bindungs-Folgen nur für geänderte Variablen, veraltete gebundene Werte (Altbestand)
 * meldet die Prüfregel „Wert veraltet“ (stale-binding); abgeglichen wird ausdrücklich („Beheben“, sync_bindings).
 *
 * Testdatei: Frame „Karte“ mit „Knopf“ (an „marke“ = #ff0000, passt) und „Altlast“ (an „akzent“ = #00aa00, gespeichert
 * noch blau – wie aus einem älteren Stand). Hochgeladen als .moqli, weil Moqli selbst keinen veralteten Stand mehr
 * erzeugt.
 */
import type { Page } from "@playwright/test";
import { expect, Given, Then, When } from "./fixtures.ts";
import { projekt } from "../support/komponenten.ts";
import { inspektor } from "../support/devexport.ts";
import { moqliFile } from "../../tools/bigfile/generate.ts";
import { MODEL_VERSION, type MoqliDocument, type Node } from "../../packages/model/src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 60 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const farbe = (hex: string) => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255, a: 1 });
const gebunden = (variableId: string, hex: string) => [{ type: "solid" as const, color: farbe(hex), opacity: 1, visible: true, blendMode: "normal" as const, variable: { variableId } }];

function testdatei(name: string): MoqliDocument {
  return {
    modelVersion: MODEL_VERSION, name, rootId: "d", paths: {}, assets: {}, styles: {},
    variableCollections: { c: { id: "c", name: "Farben", modes: [{ id: "m", name: "Mode 1" }], defaultModeId: "m" } },
    variables: {
      "v-marke": { id: "v-marke", name: "marke", collectionId: "c", type: "color", valuesByMode: { m: farbe("#ff0000") } },
      "v-akzent": { id: "v-akzent", name: "akzent", collectionId: "c", type: "color", valuesByMode: { m: farbe("#00aa00") } },
    },
    nodes: {
      d: node("d", "document", null, "!"),
      p: node("p", "page", "d", "a", { name: "Seite 1" }),
      karte: node("karte", "frame", "p", "a", { name: "Karte", size: { x: 375, y: 300 }, fills: [{ type: "solid", color: farbe("#ffffff"), opacity: 1, visible: true, blendMode: "normal" }] }),
      knopf: node("knopf", "rectangle", "karte", "a", { name: "Knopf", transform: [1, 0, 0, 1, 16, 16], fills: gebunden("v-marke", "#ff0000") }),
      altlast: node("altlast", "rectangle", "karte", "b", { name: "Altlast", transform: [1, 0, 0, 1, 16, 100], fills: gebunden("v-akzent", "#0000ff") }),
    },
  };
}

Given("eine Datei mit „Knopf“ an der Farbvariable „marke“ und der Altlast „Altlast“, deren gebundener Wert nicht zu „akzent“ passt", async ({ moqli, welt }) => {
  const pid = await projekt(moqli, welt);
  const r = await moqli.ctx.post(`/api/projects/${pid}/files`, {
    multipart: { file: { name: `Bindungen ${welt.lauf}.moqli`, mimeType: "application/octet-stream", buffer: Buffer.from(moqliFile({ doc: testdatei(`Bindungen ${welt.lauf}`), images: new Map() })) } },
  });
  expect(r.status(), await r.text()).toBe(201);
  const [f] = await r.json();
  welt.dateiId = f.id;
  welt.ids["ebene:Karte"] = "karte";
  welt.ids["ebene:Knopf"] = "knopf";
  welt.ids["ebene:Altlast"] = "altlast";
});

// ---------- Design-Linter (Prüfen) ----------

const pruefen = (page: Page) => inspektor(page).getByRole("region", { name: "Prüfen" });
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const gruppe = (page: Page, titel: string) => pruefen(page).getByRole("group").filter({ hasText: new RegExp(`^\\s*›?\\s*${esc(titel)}`) });
const eintrag = (page: Page, titel: string, ebene: string) => gruppe(page, titel).getByRole("listitem").filter({ has: page.getByRole("button", { name: ebene, exact: true }) });

Then("steht im Design-Linter unter {string} ein Befund für {string} mit {string}", async ({ page }, titel: string, ebene: string, text: string) => {
  const g = gruppe(page, titel);
  await expect(g).toBeVisible();
  if ((await g.getAttribute("open")) === null) await g.getByText(titel, { exact: true }).click();
  await expect(eintrag(page, titel, ebene)).toBeVisible();
  // die Meldung steht als Tooltip an der Gruppe (erste Meldung)
  await expect(g.locator("summary").first()).toHaveAttribute("title", new RegExp(esc(text)));
});

When("ich im Design-Linter unter {string} bei {string} auf „Beheben“ klicke", async ({ page }, titel: string, ebene: string) => {
  await eintrag(page, titel, ebene).getByRole("button").filter({ hasText: /^Beheben/ }).click();
});

Then("steht im Design-Linter unter {string} kein Befund mehr für {string}", async ({ page }, titel: string, ebene: string) => {
  await expect(eintrag(page, titel, ebene)).toHaveCount(0);
});

// ---------- Schnittstelle ----------

When("ein Agent die Farbvariable {string} über propose_changes auf {string} setzt", async ({ moqli, welt }, name: string, wert: string) => {
  const r = await moqli.ok(moqli.q("propose_changes", { fileId: welt.dateiId, title: "Variable ändern", apply: true, screenshot: false, ops: [{ op: "variables", collection: "Farben", variables: { [name]: { value: wert } } }] }));
  (welt as unknown as { antwort: unknown }).antwort = r;
});

Then("meldet die Antwort {int} nachgezogene Ebene(n)", async ({ welt }, n: number) => {
  expect((welt as unknown as { antwort: { boundValues?: { nodes: number } } }).antwort.boundValues?.nodes).toBe(n);
});

When("ein Agent die gebundenen Werte über sync_bindings abgleicht", async ({ moqli, welt }) => {
  (welt as unknown as { antwort: unknown }).antwort = await moqli.ok(moqli.q("sync_bindings", { fileId: welt.dateiId }));
});

Then("meldet der Abgleich {int} geänderte Ebene(n)", async ({ welt }, n: number) => {
  expect((welt as unknown as { antwort: { nodes: number } }).antwort.nodes).toBe(n);
});
