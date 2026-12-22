/**
 * Dev-Mode-Annotationen aus dem .fig-Import: landen in der Tabelle `annotations` (list_annotations), ein erneuter
 * Import (neue Version) ersetzt die übernommenen ohne Duplikate, von Hand angelegte bleiben unberührt.
 * Der .fig-Import selbst ist hier durch eine kleine Kiwi-Nachricht ersetzt (Inhalt der hochgeladenen Bytes = Variante).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { DecodedFig } from "@moqli/io-figma";

const g = (s: number, l: number) => ({ sessionID: s, localID: l });
function variant(v: string): DecodedFig {
  const v2 = v === "v2";
  return {
    archive: { images: new Map(), version: 106 }, schema: {},
    message: {
      nodeChanges: [
        { guid: g(0, 0), type: "DOCUMENT", name: "Doc", annotationCategories: { version: 3, items: [{ id: g(21, 0), preset: "DEVELOPMENT" }, { id: g(21, 4), preset: "NONE", custom: { label: "Prüfen", color: "ORANGE" } }] } },
        { guid: g(0, 1), type: "CANVAS", name: "Seite", parentIndex: { guid: g(0, 0), position: "!" } },
        {
          guid: g(1, 1), type: "FRAME", name: "Karte", parentIndex: { guid: g(0, 1), position: "a" }, size: { x: 100, y: 80 },
          fillPaints: [{ type: "SOLID", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }],
          annotations: [
            { label: `<p><span>Aktion wird </span><b><strong>${v2 ? "deaktiviert" : "ausgeblendet"}</strong></b></p>`, properties: [{ type: "FILL" }, { type: "WIDTH" }], categoryId: g(21, 0) },
            ...(v2 ? [] : [{ label: "<p>nur in v1</p>", properties: [], categoryId: g(21, 4) }]),
          ],
          measurements: [{ id: g(30, 1), fromNode: g(1, 1), toNode: g(1, 2), fromNodeSide: "RIGHT" }],
        },
        {
          guid: g(1, 2), type: "FRAME", name: "Nachbar", parentIndex: { guid: g(0, 1), position: "b" }, size: { x: 50, y: 50 },
          transform: { m00: 1, m01: 0, m02: 140, m10: 0, m11: 1, m12: 0 },
          ...(v2 ? { annotations: [{ label: "neu in v2", properties: [] }] } : {}),
        },
      ],
    },
  } as unknown as DecodedFig;
}

vi.mock("@moqli/io-figma", async (orig) => {
  const m = await orig<typeof import("@moqli/io-figma")>();
  return { ...m, importFig: (bytes: Uint8Array) => m.importDecoded(variant(Buffer.from(bytes).toString("utf8"))) };
});

const { multipartBody, setup, testApp } = await import("./helpers.ts");
const { compactAnnotation } = await import("../src/queries.ts");
type Ann = { id: string; kind: string; address: string; text: string; properties: Record<string, string>; measureTo: { address: string } | null; values: { axis: string; value: number }[]; category: { id: string; name: string } | null; origin: string | null; createdVia: string };

describe("Annotationen aus dem .fig-Import", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId: string;
  const list = async () => (await ctx.owner.get(`/api/files/${fileId}/annotations`)).json() as Ann[];
  const upload = (url: string, bytes: string) => {
    const body = multipartBody("Karte.fig", Buffer.from(bytes));
    return t.app.inject({ method: "POST", url, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
  };

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const r = await upload(`/api/projects/${ctx.projectId}/files`, "v1");
    expect(r.statusCode, r.body).toBe(201);
    fileId = r.json()[0].id as string;
  });
  afterAll(async () => { await t.close(); });

  it("übernimmt Notizen samt Eigenschaften, Kategorie und Maße beim Hochladen", async () => {
    const all = await list();
    expect(all).toHaveLength(3);
    const note = all.find((a) => a.origin === "figma:1:1:0")!;
    expect(note).toMatchObject({ kind: "note", address: "1:1", text: "Aktion wird **ausgeblendet**", category: { id: "development", name: "Entwicklung" }, createdVia: "import" });
    expect(note.properties).toEqual({ width: "100", fill: expect.stringMatching(/ff0000|255, 0, 0/i) });
    expect(all.find((a) => a.origin === "figma:1:1:1")!.category).toMatchObject({ id: "pruefen", name: "Prüfen" });
    const m = all.find((a) => a.kind === "measure")!;
    expect(m).toMatchObject({ address: "1:1", measureTo: { address: "1:2" }, origin: "figma:m:30:1" });
    expect(m.values).toEqual([{ axis: "x", value: 40 }]);
    // für Agenten (list_annotations): Herkunft sichtbar
    expect(compactAnnotation(note as never)).toMatchObject({ source: "figma", text: "Aktion wird **ausgeblendet**", category: "development" });
  });

  it("ersetzt übernommene Annotationen bei einer neuen Version, lässt eigene stehen", async () => {
    const before = await list();
    const own = await ctx.owner.post(`/api/files/${fileId}/annotations`, { address: "1:2", text: "von Hand" });
    expect(own.statusCode, own.body).toBeLessThan(300);
    const r = await upload(`/api/files/${fileId}/versions`, "v2");
    expect(r.statusCode, r.body).toBe(201);
    const after = await list();
    expect(after.map((a) => a.origin ?? a.text).sort()).toEqual(["figma:1:1:0", "figma:1:2:0", "figma:m:30:1", "von Hand"]);
    const note = after.find((a) => a.origin === "figma:1:1:0")!;
    // gleiche Herkunft: gleiche ID, neuer Text
    expect(note.id).toBe(before.find((a) => a.origin === "figma:1:1:0")!.id);
    expect(note.text).toBe("Aktion wird **deaktiviert**");
    expect(after.find((a) => a.text === "von Hand")).toMatchObject({ origin: null, address: "1:2" });
    // noch einmal dieselbe Datei: keine Duplikate
    expect((await upload(`/api/files/${fileId}/versions`, "v2")).statusCode).toBe(201);
    expect(await list()).toHaveLength(4);
  });
});
