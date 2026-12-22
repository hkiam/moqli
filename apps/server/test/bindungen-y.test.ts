/**
 * Strang Y (docs/19, Entscheidung 27.11.2026): Bindungs-Folgen ziehen nur die Knoten nach, die an tatsächlich geänderte
 * Variablen gebunden sind – wie in Figma. Für große Dateien seitenweise, ohne Gesamtsicht.
 *
 * - Variablen über `propose_changes` (Befehl `variables`) ziehen gebundene Werte jetzt nach (vorher gar nicht).
 * - Abgleich im Browser (`POST …/live/bindings` mit `variables`/`collections`), Responsive und Tokens: nur betroffene.
 * - Beabsichtigter Unterschied zu vorher: abweichende Bindungen an andere Variablen (Altbestand, hier „Akzent“ an
 *   „stale“) bleiben unangetastet. Sie meldet die Prüfregel `stale-binding`; `sync_bindings` gleicht sie ausdrücklich ab.
 */
import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MODEL_VERSION, type MoqliDocument, type Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { clearWholeFileIndex } from "../src/wholefileindex.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 40, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const red = { r: 1, g: 0, b: 0, a: 1 }, blue = { r: 0, g: 0, b: 1, a: 1 }, green = { r: 0, g: 1, b: 0, a: 1 };
const bound = (variableId: string, color: typeof red) => [{ type: "solid" as const, color, opacity: 1, visible: true, blendMode: "normal" as const, variable: { variableId } }];
const layout = (spacing: number) => ({ direction: "vertical" as const, spacing, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAlign: "start" as const, counterAlign: "start" as const, primarySizing: "fixed" as const, counterSizing: "fixed" as const, wrap: false });

/**
 * Seiten: Start (Knopf an „Marke“), Weitere (Badge an „Marke“, Altlast „stale“ an „Akzent“: gespeichert blau statt
 * grün), Abstände (Liste an „Abstand“), Ruhe (nur ungebundene Ebenen). Alles andere passt zu den Variablen.
 */
const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Bindungen Y", rootId: "d", paths: {}, assets: {}, styles: {},
  variableCollections: { c: { id: "c", name: "Farben", modes: [{ id: "m", name: "Standard" }], defaultModeId: "m" } },
  variables: {
    "v-brand": { id: "v-brand", name: "Marke", collectionId: "c", type: "color", valuesByMode: { m: red } },
    "v-accent": { id: "v-accent", name: "Akzent", collectionId: "c", type: "color", valuesByMode: { m: green } },
    "v-gap": { id: "v-gap", name: "Abstand", collectionId: "c", type: "number", valuesByMode: { m: 8 } },
  },
  nodes: {
    d: node("d", "document", null, "!"),
    start: node("start", "page", "d", "a", { name: "Start" }),
    other: node("other", "page", "d", "b", { name: "Weitere" }),
    gaps: node("gaps", "page", "d", "c", { name: "Abstände" }),
    calm: node("calm", "page", "d", "d", { name: "Ruhe" }),
    btn: node("btn", "rectangle", "start", "a", { name: "Knopf", fills: bound("v-brand", red) }),
    badge: node("badge", "rectangle", "other", "a", { name: "Badge", fills: bound("v-brand", red) }),
    stale: node("stale", "rectangle", "other", "b", { name: "Altlast", fills: bound("v-accent", blue) }),
    list: node("list", "frame", "gaps", "a", { name: "Liste", size: { x: 100, y: 100 }, bindings: { spacing: "v-gap" }, autoLayout: layout(8) }),
    plain: node("plain", "rectangle", "calm", "a", { name: "Fläche" }),
  },
});

describe("Strang Y: Bindungs-Folgen nur für betroffene Variablen", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const createFile = async (paged = true) => {
    const doc = sample();
    const fileId = randomUUID();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Bindungen Y", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: Object.keys(doc.nodes).length, pages: 4, variables: 3, images: 0 },
      pages: [{ id: "start", name: "Start", internal: false, nodeCount: 1 }, { id: "other", name: "Weitere", internal: false, nodeCount: 2 },
        { id: "gaps", name: "Abstände", internal: false, nodeCount: 1 }, { id: "calm", name: "Ruhe", internal: false, nodeCount: 1 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
    if (paged) await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    return fileId;
  };
  const q = async (name: string, input: Record<string, unknown>) => {
    const r = await ctx.owner.post(`/api/q/${name}`, input);
    expect(r.statusCode, `${name}: ${r.body}`).toBe(200);
    return r.json() as Record<string, unknown>;
  };
  const doc = async (fileId: string) => (await t.services.live.document(fileId)).doc;
  const color = (d: MoqliDocument, id: string) => (d.nodes[id]!.fills[0] as { color: unknown }).color;
  const written = async (fileId: string) => (await t.services.db.query<{ doc_id: string }>("select distinct doc_id from live_updates where file_id = $1", [fileId])).map((x) => x.doc_id).sort();
  const brandBlue = { op: "variables", collection: "Farben", variables: { Marke: { value: "#0000ff" } } };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
  });
  afterAll(async () => { clearWholeFileIndex(); await t.close(); });

  for (const paged of [true, false]) {
    it(`propose_changes variables zieht die gebundenen Ebenen nach – Altlast bleibt (${paged ? "seitenweise" : "eine Datei"})`, async () => {
      const fileId = await createFile(paged);
      const r = await q("propose_changes", { fileId, title: "Marke blau", apply: true, screenshot: false, ops: [brandBlue] });
      expect(r["boundValues"]).toEqual({ nodes: 2, pages: 2 });
      const d = await doc(fileId);
      expect(color(d, "btn")).toEqual(blue);
      expect(color(d, "badge")).toEqual(blue);
      // beabsichtigter Unterschied: die Altlast an „Akzent“ zog bisher bei jeder Variablenänderung still mit
      expect(color(d, "stale")).toEqual(blue);
      expect(d.variables["v-accent"]!.valuesByMode["m"]).toEqual(green);
      if (paged) {
        // nur Kopf und die Seiten der gebundenen Ebenen geschrieben, ohne Gesamtsicht
        expect(await written(fileId)).toEqual(["head", "page:other", "page:start"]);
        expect(t.services.live.stats().files.find((f) => f.fileId === fileId)?.paged?.full).toBe(false);
      }
      // nur Name geändert: nichts zieht nach
      const renamed = await q("propose_changes", { fileId, title: "Umbenennen", apply: true, screenshot: false, ops: [{ op: "variables", collection: "Farben", variables: { Abstand: { rename: "Lücke" } } }] });
      expect(renamed["boundValues"]).toBeUndefined();
    });
  }

  it("Abgleich aus dem Browser: nur an die genannten Variablen gebundene Ebenen; ohne Angabe wie bisher alle", async () => {
    const fileId = await createFile();
    // Abstand geändert, Seite „Abstände“ ist im Browser geladen: nichts auf dem Server zu tun
    expect((await ctx.owner.post(`/api/files/${fileId}/live/bindings`, { skip: ["gaps"], variables: ["v-gap"] })).json()).toEqual({ nodes: 0, texts: 0, pages: [] });
    // Marke genannt: die Altlast an „Akzent“ bleibt
    expect((await ctx.owner.post(`/api/files/${fileId}/live/bindings`, { skip: [], variables: ["v-brand"] })).json()).toMatchObject({ nodes: 0 });
    expect(color(await doc(fileId), "stale")).toEqual(blue);
    expect(await written(fileId)).toEqual([]);
    // Akzent genannt: die daran gebundene Ebene zieht nach
    const r = (await ctx.owner.post(`/api/files/${fileId}/live/bindings`, { skip: ["start"], variables: ["v-accent"] })).json() as { nodes: number; pages: string[] };
    expect(r).toMatchObject({ nodes: 1, pages: ["other"] });
    expect(color(await doc(fileId), "stale")).toEqual(green);
    expect(await written(fileId)).toEqual(["page:other"]);
  });

  it("ältere Clients ohne Angabe und `all`: alle gebundenen Werte abgleichen", async () => {
    const fileId = await createFile();
    expect(((await ctx.owner.post(`/api/files/${fileId}/live/bindings`, { skip: ["start"] })).json() as { nodes: number }).nodes).toBe(1);
    expect(color(await doc(fileId), "stale")).toEqual(green);
  });

  it("Prüfregel stale-binding meldet die Altlast, sync_bindings gleicht sie ausdrücklich ab", async () => {
    const fileId = await createFile();
    const lint = await q("lint_file", { fileId });
    const issues = (lint["issues"] as { rule: string; address: string; message: string; fixes?: { kind: string }[] }[]).filter((i) => i.rule === "stale-binding");
    expect(issues.map((i) => i.address)).toEqual(["stale"]);
    expect(issues[0]!.message).toContain("„Akzent“");
    expect(issues[0]!.fixes?.[0]?.kind).toBe("sync-bindings");
    expect(await q("sync_bindings", { fileId })).toEqual({ nodes: 1, texts: 0, pages: ["other"] });
    expect(color(await doc(fileId), "stale")).toEqual(green);
    const again = await q("lint_file", { fileId });
    expect((again["issues"] as { rule: string }[]).filter((i) => i.rule === "stale-binding")).toEqual([]);
  });

  it("Responsive und Tokens ziehen nur die an geänderte Variablen gebundenen Ebenen nach", async () => {
    const fileId = await createFile();
    await q("set_breakpoints", { fileId, points: [{ name: "S", minWidth: 0 }, { name: "L", minWidth: 1024 }] });
    await q("set_breakpoint_value", { fileId, nodeId: "list", field: "spacing", breakpoint: "L", value: 24 });
    expect(color(await doc(fileId), "stale")).toEqual(blue);
    const r = await ctx.owner.post(`/api/files/${fileId}/tokens?collection=Farben`, { Marke: { $type: "color", $value: "#0000ff" } });
    expect(r.statusCode, r.body).toBe(200);
    const d = await doc(fileId);
    expect(color(d, "btn")).toEqual(blue);
    expect(color(d, "badge")).toEqual(blue);
    expect(color(d, "stale")).toEqual(blue);
    // Seite ohne Bindungen nie geschrieben
    expect(await written(fileId)).not.toContain("page:calm");
  });
});
