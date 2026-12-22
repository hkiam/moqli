/**
 * Agenten binden Farbvariablen eingebundener Bibliotheken per Name (fillVariable/strokeVariable): Der Änderungssatz
 * übernimmt die Variable samt Collection aus der Bibliothek, wie es instance-Befehle für Komponenten tun.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc } from "@moqli/model";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Farbvariablen aus Bibliotheken", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const propose = (fileId: string, ops: unknown[], apply = true) => ctx.owner.post("/api/q/propose_changes", { fileId, title: "Test", apply, screenshot: false, ops });

  it("übernimmt Variablen per Name, Collection/Name und in Overrides; Unbekanntes bleibt ein Fehler", async () => {
    const lib = await newFile("Tokens");
    const r0 = await propose(lib.id, [{ op: "variables", collection: "Color", modes: ["Light", "Dark"], variables: {
      "Neutral/Background/1/Rest": { type: "color", values: { Light: "#ffffff", Dark: "#292929" } },
      "Neutral/Stroke/2/Rest": { type: "color", values: { Light: "#e0e0e0", Dark: "#525252" } },
      "Brand/Background/1/Rest": { type: "color", values: { Light: "#0f6cbd", Dark: "#115ea3" } },
    } }]);
    expect(r0.statusCode, r0.body).toBe(200);
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);

    const app = await newFile("App");
    expect((await ctx.owner.put(`/api/files/${app.id}/libraries/${lib.id}`, {})).statusCode).toBe(204);
    const r = await propose(app.id, [
      { op: "create", ref: "card", type: "frame", parent: app.pages[0]!.id, props: { name: "Karte", width: 200, height: 80, fillVariable: "Neutral/Background/1/Rest", stroke: { color: "#000000", weight: 1 }, strokeVariable: "Color/Neutral/Stroke/2/Rest" } },
    ]);
    expect(r.statusCode, r.body).toBe(200);
    const live = fromYDoc((await t.services.live.snapshot(app.id)).ydoc);
    const card = live.nodes[r.json().refs.card]!;
    const fill = card.fills[0] as { variable?: { variableId: string } };
    const v = live.variables[fill.variable!.variableId]!;
    expect(v.name).toBe("Neutral/Background/1/Rest");
    expect(live.variableCollections[v.collectionId]).toMatchObject({ name: "Color" });
    const stroke = card.stroke!.paints[0] as { variable?: { variableId: string } };
    expect(live.variables[stroke.variable!.variableId]!.name).toBe("Neutral/Stroke/2/Rest");
    // nur das Gebrauchte wird übernommen
    expect(Object.values(live.variables).some((x) => x.name === "Brand/Background/1/Rest")).toBe(false);

    // Vorschlag ohne apply: Vorschau ok, Übernahme erst beim Annehmen
    const draft = await propose(app.id, [{ op: "create", type: "rectangle", parent: app.pages[0]!.id, props: { name: "Marke", width: 10, height: 10, fillVariable: "Brand/Background/1/Rest" } }], false);
    expect(draft.statusCode, draft.body).toBe(200);

    const bad = await propose(app.id, [{ op: "create", type: "rectangle", parent: app.pages[0]!.id, props: { name: "x", width: 10, height: 10, fillVariable: "Gibt/Es/Nicht" } }]);
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain("Gibt/Es/Nicht");

    // gleicher Name lokal und aus der Bibliothek: klare Meldung mit IDs statt „nicht gefunden“
    expect((await propose(app.id, [{ op: "variables", collection: "Eigene", variables: { "Neutral/Background/1/Rest": { type: "color", value: "#fefefe" } } }])).statusCode).toBe(200);
    const amb = await propose(app.id, [{ op: "create", type: "rectangle", parent: app.pages[0]!.id, props: { name: "y", width: 10, height: 10, fillVariable: "Neutral/Background/1/Rest" } }]);
    expect(amb.statusCode).toBe(400);
    expect(amb.body).toContain("mehrdeutig");
    expect(amb.body).toContain("Eigene/Neutral/Background/1/Rest");
    // mit Collection/Name eindeutig
    expect((await propose(app.id, [{ op: "create", type: "rectangle", parent: app.pages[0]!.id, props: { name: "z", width: 10, height: 10, fillVariable: "Eigene/Neutral/Background/1/Rest" } }])).statusCode).toBe(200);
  }, 60_000);
});
