/**
 * Schritte für Strang X (docs/19): Server-Vorgänge für Rückgängig überstehen einen Neustart („Ersetzen auf allen Seiten“,
 * „Felder setzen“ beim Übertragen), Branches seitenweise bearbeiteter Dateien entstehen Seite für Seite, Prototyp-Ziele
 * auf anderen Seiten tragen ihren Namen. Die Testdatei entsteht mit „eine Datei mit den Seiten …“ (seitenpakete.steps.ts).
 */
import { expect, Given, Then, When } from "./fixtures.ts";
import { Dokument } from "../support/editor.ts";

const texte = (d: Dokument) => d.nodes.filter((n) => n.type === "text").map((n) => (n as { text?: { characters?: string } }).text?.characters ?? "");

Given("im Rahmen {string} stehen die Texte {string} und {string}", async ({ moqli, welt }, rahmen: string, a: string, b: string) => {
  const parent = (await Dokument.laden(moqli, welt.dateiId!)).ebene(rahmen).id;
  await moqli.aendern(welt.dateiId!, [
    { op: "create", type: "text", parent, props: { name: "Text A", text: a, x: 16, y: 16 } },
    { op: "create", type: "text", parent, props: { name: "Text B", text: b, x: 16, y: 48 } },
  ]);
});

When("ich auf allen Seiten {string} durch {string} ersetze", async ({ moqli, welt }, suche: string, ersatz: string) => {
  const r = await moqli.ok(moqli.post(`/api/files/${welt.dateiId}/live/replace`, { query: suche, target: "text", caseSensitive: true, replacement: ersatz }));
  expect(r.nodes, "ersetzte Texte").toBeGreaterThan(0);
  welt.ids["ersetzen"] = r.opId;
});

When("ich das Ersetzen rückgängig mache", async ({ moqli, welt }) => {
  const r = await moqli.post(`/api/files/${welt.dateiId}/live/replace/undo`, { opId: welt.ids["ersetzen"] });
  expect(r.status, r.text).toBe(200);
});

Then("gibt es im Dokument die Texte {string} und {string}", async ({ moqli, welt }, a: string, b: string) => {
  await expect.poll(async () => texte(await Dokument.laden(moqli, welt.dateiId!)), { timeout: 15_000 }).toEqual(expect.arrayContaining([a, b]));
});

Then("lässt sich das Ersetzen kein zweites Mal rückgängig machen", async ({ moqli, welt }) => {
  const r = await moqli.post(`/api/files/${welt.dateiId}/live/replace/undo`, { opId: welt.ids["ersetzen"] });
  expect(r.status, r.text).toBe(410);
});

When("ich von der Datei einen Branch {string} anlege", async ({ moqli, welt }, titel: string) => {
  const r = await moqli.ok(moqli.q("create_branch", { fileId: welt.dateiId!, title: titel }));
  welt.ids["branch"] = r.branch.id;
});

Then("enthält der Branch die Rahmen {string}, {string} und {string} auf ihren Seiten", async ({ moqli, welt }, a: string, b: string, c: string) => {
  const haupt = await Dokument.laden(moqli, welt.dateiId!);
  const branch = await Dokument.laden(moqli, welt.ids["branch"]!);
  for (const name of [a, b, c]) {
    const x = haupt.ebene(name);
    const y = branch.ebene(name);
    expect(y.id, `${name}: gleiche ID`).toBe(x.id);
    expect(branch.seiteVon(y.id)?.name, `${name}: gleiche Seite`).toBe(haupt.seiteVon(x.id)?.name);
  }
  expect(branch.nodes.length, "gleich viele Ebenen").toBe(haupt.nodes.length);
});

Then("zeigt der Vergleich des Branches keine Änderungen und keine Konflikte", async ({ moqli, welt }) => {
  const r = await moqli.ok(moqli.q("get_branch_diff", { branchId: welt.ids["branch"] }));
  expect(r.branchChanges.nodes).toHaveLength(0);
  expect(r.mainChanges.nodes).toHaveLength(0);
  expect(r.conflicts).toHaveLength(0);
});

When("ich im Branch den Rahmen {string} in {string} umbenenne", async ({ moqli, welt }, alt: string, neu: string) => {
  const id = (await Dokument.laden(moqli, welt.ids["branch"]!)).ebene(alt).id;
  await moqli.aendern(welt.ids["branch"]!, [{ op: "update", id, props: { name: neu } }]);
});

Then("nennt der Vergleich des Branches die geänderte Ebene {string}", async ({ moqli, welt }, name: string) => {
  const r = await moqli.ok(moqli.q("get_branch_diff", { branchId: welt.ids["branch"] }));
  expect(r.branchChanges.nodes.map((n: { name?: string }) => n.name)).toEqual([name]);
  expect(r.conflicts).toHaveLength(0);
});

Then("nennt die Detailansicht des Rahmens {string} das Ziel {string} auf der anderen Seite", async ({ moqli, welt }, rahmen: string, ziel: string) => {
  const r = await moqli.ok(moqli.q("get_node", { fileId: welt.dateiId, nodeId: welt.ids[`frame:${rahmen}`], depth: 0 }));
  expect(JSON.stringify(r.interactions ?? [])).toContain(JSON.stringify(ziel));
});
