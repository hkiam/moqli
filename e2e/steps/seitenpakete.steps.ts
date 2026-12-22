/**
 * Schritte für die Seiten-API (ADR 0006, docs/19 Phase 2.3): Seitenpakete über GET /api/files/:id/package laden und
 * prüfen. Die Testdatei entsteht über propose_changes; das Paket liest wie /document den gespeicherten Stand.
 */
import { expect, Given, Then, When, type Welt } from "./fixtures.ts";

interface Paket { nodes: Record<string, { id: string; name: string; type: string; parentId: string | null }>; partial?: { pages: string[]; nodeCounts?: Record<string, number> } }

const paketVon = (welt: Welt) => (welt as any).paket as { json: Paket; etag: string; url: string };

Given("eine Datei mit den Seiten {string}, {string} und {string}, in der {string} eine Instanz von {string} zeigt", async ({ moqli, welt }, s1: string, s2: string, s3: string, ziel: string, komp: string) => {
  if (ziel !== s2) throw new Error(`Die Instanz liegt auf der zweiten Seite („${s2}“)`);
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Seitenpaket ${welt.lauf}`);
  welt.dateiId = f.id;
  const refs = await moqli.aendern(f.id, [
    { op: "page", ref: "p1", name: s1 },
    { op: "create", ref: "k", type: "component", parent: "$p1", props: { name: komp, x: 0, y: 0, width: 120, height: 40, fill: "#0f6cbd" } },
    { op: "create", ref: "u", type: "component", parent: "$p1", props: { name: "Unbenutzt", x: 200, y: 0, width: 120, height: 40 } },
    { op: "page", ref: "p2", name: s2 },
    { op: "create", ref: "f", type: "frame", parent: "$p2", props: { name: "Start", x: 0, y: 0, width: 390, height: 844 } },
    { op: "instance", ref: "i", component: "$k", parent: "$f", props: { x: 20, y: 20 } },
    { op: "page", ref: "p3", name: s3 },
    { op: "create", ref: "a", type: "frame", parent: "$p3", props: { name: "Alt", x: 0, y: 0, width: 390, height: 844 } },
  ]);
  welt.ids[`seite:${s1}`] = refs["p1"]!;
  welt.ids[`seite:${s2}`] = refs["p2"]!;
  welt.ids[`seite:${s3}`] = refs["p3"]!;
  welt.ids["ebene:Unbenutzt"] = refs["u"]!;
});

When("ich das Seitenpaket der Seite {string} lade", async ({ moqli, welt }, seite: string) => {
  const url = `/api/files/${welt.dateiId}/package?pages=${encodeURIComponent(welt.ids[`seite:${seite}`]!)}&packed=1`;
  const r = await moqli.ctx.get(url);
  expect(r.status(), await r.text()).toBe(200);
  (welt as any).paket = { json: (await r.json()) as Paket, etag: r.headers()["etag"]!, url };
  expect(paketVon(welt).etag).toBeTruthy();
  expect(paketVon(welt).json.partial?.pages).toEqual([welt.ids[`seite:${seite}`]]);
});

Then("enthält das Seitenpaket die Ebenen {string} und {string}", async ({ welt }, a: string, b: string) => {
  const namen = Object.values(paketVon(welt).json.nodes).map((n) => n.name);
  expect(namen).toEqual(expect.arrayContaining([a, b]));
  // die Hülle enthält nur Benutztes
  expect(paketVon(welt).json.nodes[welt.ids["ebene:Unbenutzt"]!]).toBeUndefined();
});

Then("enthält das Seitenpaket keine Ebene der Seite {string}", async ({ welt }, seite: string) => {
  const id = welt.ids[`seite:${seite}`]!;
  const nodes = Object.values(paketVon(welt).json.nodes);
  expect(nodes.find((n) => n.id === id), "der Seitenknoten selbst gehört zum Kopf").toBeTruthy();
  expect(nodes.filter((n) => n.parentId === id)).toEqual([]);
});

Then("nennt das Seitenpaket alle Seiten der Datei mit ihrer Ebenenzahl", async ({ moqli, welt }) => {
  const meta = await moqli.ok(moqli.get(`/api/files/${welt.dateiId}`));
  const erwartet = Object.fromEntries((meta.pages as { id: string; nodeCount: number }[]).map((p) => [p.id, p.nodeCount]));
  for (const s of Object.keys(welt.ids).filter((k) => k.startsWith("seite:"))) expect(erwartet[welt.ids[s]!]).toBeDefined();
  expect(paketVon(welt).json.partial?.nodeCounts).toEqual(erwartet);
  expect(meta.stats.nodes).toBeGreaterThan(0);
});

When("ich dasselbe Seitenpaket mit seinem ETag erneut anfrage", async ({ moqli, welt }) => {
  const p = paketVon(welt);
  const r = await moqli.ctx.get(p.url, { headers: { "if-none-match": p.etag } });
  (welt as any).paketStatus = r.status();
});

Then("meldet der Server, dass sich das Seitenpaket nicht geändert hat", async ({ welt }) => {
  expect((welt as any).paketStatus).toBe(304);
});
