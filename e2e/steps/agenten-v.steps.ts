/**
 * Schritte für „Große Dateien seitenweise – Agenten-Werkzeuge ohne das ganze Dokument“ (docs/19 Phase 4, Strang V):
 * propose_changes, generate_code, inspect_node, get_prototype, Daten, Sprachen und get_dump auf einer seitenweise
 * bearbeiteten Datei. Die Testdatei entsteht mit „eine Datei mit den Seiten …“ (seitenpakete.steps.ts).
 */
import { expect, Given, Then, When } from "./fixtures.ts";
import { Dokument, imDokument } from "../support/editor.ts";

const ebeneId = async (moqli: Parameters<typeof Dokument.laden>[0], dateiId: string, name: string) => (await Dokument.laden(moqli, dateiId)).ebene(name).id;

When("ein Agent auf der Seite {string} einen Rahmen {string} mit dem Text {string} und einer Instanz von {string} anlegt", async ({ moqli, welt }, seite: string, rahmen: string, text: string, komp: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [
    { op: "create", ref: "s", type: "frame", parent: welt.ids[`seite:${seite}`]!, props: { name: rahmen, x: 600, y: 0, width: 375, height: 600, fill: "#ffffff" } },
    { op: "create", ref: "t", type: "text", parent: "$s", props: { name: text, text, x: 16, y: 16 } },
    { op: "instance", ref: "i", component: komp, parent: "$s", props: { x: 16, y: 80 } },
  ], "Bildschirm (Agent)");
  welt.ids[`frame:${rahmen}`] = refs["s"]!;
  welt.ids[`text:${text}`] = refs["t"]!;
  welt.ids[`inst:${rahmen}`] = refs["i"]!;
});

Then("zeigt die Instanz im Rahmen {string} auf die Komponente {string} der Seite {string}", async ({ moqli, welt }, rahmen: string, komp: string, seite: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    const inst = d.byId(welt.ids[`inst:${rahmen}`]!)!;
    expect(inst.parentId).toBe(welt.ids[`frame:${rahmen}`]);
    const c = d.byId(inst["component"].componentId)!;
    expect(c.name).toBe(komp);
    expect(d.seiteVon(c.id)?.name).toBe(seite);
  });
});

Then("liegt der Text {string} im Rahmen {string} auf der Seite {string}", async ({ moqli, welt }, text: string, rahmen: string, seite: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => {
    const t = d.byId(welt.ids[`text:${text}`]!)!;
    expect(t.parentId).toBe(welt.ids[`frame:${rahmen}`]);
    expect(d.seiteVon(t.id)?.name).toBe(seite);
  });
});

Then("meldet der Agent für die Komponente {string} einen Fehler, ohne etwas zu ändern", async ({ moqli, welt }, komp: string) => {
  const vorher = (await Dokument.laden(moqli, welt.dateiId!)).nodes.length;
  const r = await moqli.q("propose_changes", { fileId: welt.dateiId, title: "Fehler", apply: true, screenshot: false, ops: [
    { op: "create", ref: "x", type: "frame", parent: welt.ids["seite:Archiv"], props: { name: "Sollte fehlen", width: 10, height: 10 } },
    { op: "instance", component: komp, parent: "$x" },
  ] });
  expect(r.status, r.text).toBe(400);
  expect(r.text).toContain(komp);
  expect((await Dokument.laden(moqli, welt.dateiId!)).nodes.length).toBe(vorher);
});

Given("der Rahmen {string} führt beim Klick zum Rahmen {string}", async ({ moqli, welt }, von: string, nach: string) => {
  const [a, b] = [await ebeneId(moqli, welt.dateiId!, von), await ebeneId(moqli, welt.dateiId!, nach)];
  welt.ids[`frame:${von}`] = a;
  welt.ids[`frame:${nach}`] = b;
  await moqli.ok(moqli.q("set_interactions", { fileId: welt.dateiId, nodeId: a, interactions: [{ trigger: "click", actions: [{ type: "navigate", target: b }] }] }));
});

When("ich für den Rahmen {string} React-Code erzeuge", async ({ moqli, welt }, rahmen: string) => {
  const id = welt.ids[`frame:${rahmen}`] ?? await ebeneId(moqli, welt.dateiId!, rahmen);
  const r = await moqli.q("generate_code", { fileId: welt.dateiId, nodeId: id, target: "react" });
  expect(r.status, r.text).toBe(200);
  welt.antwort = r;
});

Then("enthält der Code die Komponente {string}", async ({ welt }, komp: string) => {
  expect(welt.antwort!.text).toContain(komp);
});

Then("nennt die Dev-Mode-Ansicht des Rahmens {string} die Interaktion zum Rahmen {string}", async ({ moqli, welt }, rahmen: string, ziel: string) => {
  const r = await moqli.ok(moqli.q("inspect_node", { fileId: welt.dateiId, nodeId: welt.ids[`frame:${rahmen}`] }));
  expect(r.node.name).toBe(rahmen);
  expect(JSON.stringify(r.interactions)).toContain(`"name":"${ziel}"`);
});

Then("nennt der Prototyp der Seite {string} das Ziel {string}", async ({ moqli, welt }, seite: string, ziel: string) => {
  const r = await moqli.ok(moqli.q("get_prototype", { fileId: welt.dateiId, pageId: welt.ids[`seite:${seite}`] }));
  expect(r.page.name).toBe(seite);
  expect(JSON.stringify(r.nodes)).toContain(`"name":"${ziel}"`);
});

Given("im Rahmen {string} steht ein Text {string}", async ({ moqli, welt }, rahmen: string, text: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [{ op: "create", ref: "t", type: "text", parent: await ebeneId(moqli, welt.dateiId!, rahmen), props: { name: text, text: "?", x: 16, y: 16 } }]);
  welt.ids[`text:${text}`] = refs["t"]!;
  welt.ids[`frame:${rahmen}`] = await ebeneId(moqli, welt.dateiId!, rahmen);
});

When("ich eine Datenquelle {string} mit {string} und {string} anlege und den Text {string} an das Feld {string} des zweiten Datensatzes binde", async ({ moqli, welt }, quelle: string, a: string, b: string, text: string, feld: string) => {
  await moqli.ok(moqli.q("set_data_source", { fileId: welt.dateiId, name: quelle, records: [{ [feld]: a }, { [feld]: b }], images: false, apply: false }));
  const r = await moqli.ok(moqli.q("bind_data", { fileId: welt.dateiId, nodeId: welt.ids[`text:${text}`], binding: { source: quelle, field: feld, record: 1 }, apply: true }));
  expect(r.issues).toEqual([]);
});

Then("steht im Text {string} {string}", async ({ moqli, welt }, text: string, wert: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => { expect(d.byId(welt.ids[`text:${text}`]!)?.["text"]?.characters).toBe(wert); });
});

Then("nennt die Datenquelle {string} {int} gebundene Ebene ohne Bindungsprobleme", async ({ moqli, welt }, quelle: string, anzahl: number) => {
  const r = await moqli.ok(moqli.q("list_data_sources", { fileId: welt.dateiId }));
  const s = (r.sources as { name: string; bindings: number }[]).find((x) => x.name === quelle);
  expect(s?.bindings).toBe(anzahl);
  expect(r.issues).toEqual([]);
});

When("ich die Sprachen {string} und {string} anlege, dem Rahmen {string} Schlüssel gebe und die englische Übersetzung {string} übernehme", async ({ moqli, welt }, l1: string, l2: string, rahmen: string, text: string) => {
  await moqli.ok(moqli.q("set_languages", { fileId: welt.dateiId, add: [{ code: l1 }, { code: l2 }] }));
  const k = await moqli.ok(moqli.q("assign_text_keys", { fileId: welt.dateiId, nodeId: welt.ids[`frame:${rahmen}`] ?? await ebeneId(moqli, welt.dateiId!, rahmen), apply: true }));
  const key = (k.proposals ?? [])[0]?.key as string | undefined;
  expect(key, JSON.stringify(k).slice(0, 300)).toBeTruthy();
  const r = await moqli.ok(moqli.q("set_translations", { fileId: welt.dateiId, lang: l2, messages: { [key!]: text } }));
  expect(r.unknown).toEqual([]);
});

Then("ist für Englisch {int} Schlüssel übersetzt", async ({ moqli, welt }, anzahl: number) => {
  const r = await moqli.ok(moqli.q("list_languages", { fileId: welt.dateiId }));
  const en = (r.languages as { code: string; translated: number }[]).find((l) => l.code === "en");
  expect(en?.translated).toBe(anzahl);
});

When("ich den Rohdump der ganzen Datei in Abschnitten zu {int} Ebenen lese", async ({ moqli, welt }, limit: number) => {
  const nodes: { id: string; name: string }[] = [];
  let cursor: string | null = null;
  let count = 0;
  for (let i = 0; i < 500; i++) {
    const r = await moqli.ok(moqli.q("get_dump", { fileId: welt.dateiId, limit, ...(cursor ? { cursor } : {}) }));
    nodes.push(...r.nodes);
    count = r.nodeCount;
    cursor = r.nextCursor;
    if (!cursor) break;
  }
  (welt as any).dump = { nodes, count };
});

Then("enthält der Rohdump jede Ebene der Datei genau einmal", async ({ moqli, welt }) => {
  const dump = (welt as any).dump as { nodes: { id: string }[]; count: number };
  const alle = await Dokument.laden(moqli, welt.dateiId!);
  expect(dump.nodes.length).toBe(dump.count);
  expect(new Set(dump.nodes.map((n) => n.id)).size).toBe(dump.count);
  expect(dump.nodes.map((n) => n.id)).toEqual(alle.nodes.map((n) => n.id));
});

Then("enthält der Rohdump der Seite {string} die Ebenen {string} und {string}", async ({ moqli, welt }, seite: string, a: string, b: string) => {
  const r = await moqli.ok(moqli.q("get_dump", { fileId: welt.dateiId, pageId: welt.ids[`seite:${seite}`], resolveInstances: true }));
  const namen = (r.nodes as { name: string }[]).map((n) => n.name);
  expect(namen).toEqual(expect.arrayContaining([seite, a, b]));
});
