/**
 * Strang X (docs/19 Phase 4): Branch und Ableitung anlegen kopieren seitenweise (livecopy.ts) statt das ganze
 * gespeicherte Dokument zu laden. Vergleich mit dem bisherigen Weg (`createFromDocument` mit demselben Live-Stand):
 * Manifest, Seiten- und ext-Blobs, v1-Objekte und Fingerabdruck inhaltsgleich – unverändert, mit Änderungen
 * (auch an Knoten mit Figma-Rohdaten) und ohne v1-Rückfall.
 */
import { randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MODEL_VERSION, type MoqliDocument, type Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { clientDocumentGz } from "../src/documents.ts";
import { gzipDocument, liveCopyStats, liveSnapshot } from "../src/livecopy.ts";
import { gzipSync } from "node:zlib";
import { manifestBlobs, type ManifestV2 } from "../src/storagev2.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 40, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const raw = (k: string) => ({ ext: { figma: { overrideKey: `ok-${k}`, guid: { s: 1, l: k }, raw: { deep: [1, 2, k] } } } });
const glyphs = [{ pathId: "g1", x: 0, y: 0, fontSize: 12 }, { pathId: "g2", x: 7, y: 0, fontSize: 12, char: 1 }];
const text = (id: string, parentId: string, position: string, characters: string, extra: Partial<Node> = {}) => node(id, "text", parentId, position, {
  text: { characters, style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 12, lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } } as Node["text"],
  derived: { text: { glyphs } } as unknown as Node["derived"], ...extra,
});

/** Vollform mit Figma-Rohdaten an mehreren Knoten, Glyphen, Pfaden, losem Knoten */
const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Kopie", rootId: "d", paths: { g1: "M0 0L1 1", g2: "M0 0L2 2", hp: "M1 1" }, assets: {},
  variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!", raw("d")),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek", ...raw("lib") }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    other: node("other", "page", "d", "c", { name: "Weitere" }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf", ...raw("comp") }),
    ct: text("ct", "comp", "a", "OK", raw("ct")),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 }, ...raw("f") }),
    inst: node("inst", "instance", "f", "a", { component: { componentId: "comp", overrides: [] }, ...raw("inst") }),
    t2: text("t2", "f", "b", "Antrag prüfen", raw("t2")),
    o: node("o", "frame", "other", "a", raw("o")),
    t3: text("t3", "o", "a", "Kein Antrag"),
    loose: node("loose", "rectangle", "nirgends", "a", raw("loose")),
  },
});

describe("Strang X: Branch und Ableitung seitenweise kopieren", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const p = () => ({ user: { id: ctx.ownerId, email: "owner@example.org", name: "Olga Owner", isAdmin: false, disabled: false }, via: "session" }) as never;

  const createFile = async () => {
    const fileId = randomUUID();
    const doc = sample();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Kopie", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: Object.keys(doc.nodes).length, pages: 3, variables: 0, images: 0 },
      pages: [{ id: "lib", name: "Bibliothek", internal: false, nodeCount: 2 }, { id: "screen", name: "Bildschirm", internal: false, nodeCount: 3 }, { id: "other", name: "Weitere", internal: false, nodeCount: 2 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: clientDocumentGz(doc) });
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    return fileId;
  };
  const apply = async (fileId: string, ops: unknown[]) => {
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Ändern", apply: true, screenshot: false, ops });
    expect(r.statusCode, r.body).toBe(200);
    await t.services.live.settle(fileId);
  };
  const gun = (b: Uint8Array | undefined) => (b ? gunzipSync(b).toString("utf8") : undefined);
  const shape = (m: ManifestV2) => { const { v1: _v1, ...rest } = m; return JSON.stringify(rest); };
  /** inhaltlich: Schlüssel sortiert, leere Tabellen weggelassen (Reihenfolge der Knoten bleibt) */
  const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted) : v && typeof v === "object"
    ? Object.fromEntries(Object.entries(v).filter(([, x]) => !(x && typeof x === "object" && !Array.isArray(x) && !Object.keys(x).length)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v;
  const content = (s: string | undefined) => { if (!s) return s; const o = JSON.parse(s) as Record<string, unknown>; delete o["keys"]; delete o["v1"]; return JSON.stringify(sorted(o)); };

  /** unverändert: neue Datei ist inhaltlich der gespeicherte Stand der Quelle (Objekte übernommen) */
  const compareClone = async (fromId: string) => {
    const snap = await liveSnapshot(t.services.live, fromId);
    const a = await t.services.docs.createFromLive(fromId, ctx.projectId, ctx.ownerId, "A", snap);
    const b = await t.services.docs.createFromDocument(fromId, ctx.projectId, ctx.ownerId, "B", snap.doc);
    expect(content(JSON.stringify(await t.services.files.readManifest(a.id)))).toBe(content(JSON.stringify(await t.services.files.readManifest(b.id))));
    expect(shape((await t.services.files.readManifest(a.id))!)).toBe(shape((await t.services.files.readManifest(fromId))!));
    for (const read of [(id: string) => t.services.files.readDocument(id), (id: string) => t.services.files.readClientDocument(id)]) {
      expect(content(gun(await read(a.id)))).toBe(content(gun(await read(b.id))));
    }
    expect(content(gun(await t.services.files.readRaw(a.id, "digest.json.gz")))).toBe(content(gun(await t.services.files.readRaw(b.id, "digest.json.gz"))));
    return { a, b, snap };
  };

  /** neue Datei auf beiden Wegen anlegen und alle Objekte vergleichen (byte-gleich entpackt) */
  const compare = async (fromId: string) => {
    const snap = await liveSnapshot(t.services.live, fromId);
    const a = await t.services.docs.createFromLive(fromId, ctx.projectId, ctx.ownerId, "A", snap);
    const b = await t.services.docs.createFromDocument(fromId, ctx.projectId, ctx.ownerId, "B", snap.doc);
    const ma = (await t.services.files.readManifest(a.id))!, mb = (await t.services.files.readManifest(b.id))!;
    expect(shape(ma)).toBe(shape(mb));
    const blobs = manifestBlobs(ma);
    for (const sha of blobs.pages) expect(gunzipSync((await t.services.files.blobs.get(`files/${a.id}/v2/pages/${sha}.ndjson.gz`))!).toString(), sha).toBe(gunzipSync((await t.services.files.blobs.get(`files/${b.id}/v2/pages/${sha}.ndjson.gz`))!).toString());
    for (const sha of blobs.ext) expect(gunzipSync((await t.services.files.blobs.get(`files/${a.id}/v2/ext/${sha}.json.gz`))!).toString(), sha).toBe(gunzipSync((await t.services.files.blobs.get(`files/${b.id}/v2/ext/${sha}.json.gz`))!).toString());
    expect(gun(await t.services.files.readRaw(a.id, "digest.json.gz"))).toBe(gun(await t.services.files.readRaw(b.id, "digest.json.gz")));
    for (const name of ["document.json.gz", "document.client.json.gz"] as const) {
      const x = await t.services.files.readRaw(a.id, name), y = await t.services.files.readRaw(b.id, name);
      expect(!!x, name).toBe(!!y);
      if (x && y) expect(gun(x), name).toBe(gun(y));
    }
    // gelesen wie jede Datei: Voll- und Client-Form gleich
    expect(gun(await t.services.files.readDocument(a.id))).toBe(gun(await t.services.files.readDocument(b.id)));
    expect(gun(await t.services.files.readClientDocument(a.id))).toBe(gun(await t.services.files.readClientDocument(b.id)));
    return { a, b, snap };
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
  });
  afterAll(async () => { await t.close(); });

  it("unverändert: alle Seiten als Blobs übernommen, v1-Objekte unverändert", async () => {
    const fileId = await createFile();
    const before = { ...liveCopyStats };
    const { snap } = await compareClone(fileId);
    expect(snap.clean?.pages.size).toBe(3);
    expect(liveCopyStats.pagesReused - before.pagesReused).toBe(3);
    expect(liveCopyStats.pagesWritten - before.pagesWritten).toBe(0);
    expect(liveCopyStats.v1Copied - before.v1Copied).toBe(1);
  });

  it("mit Änderungen (Knoten mit Rohdaten, neue Ebene, Seite umbenannt): geänderte Seiten zerlegt, v1 gestreamt", async () => {
    const fileId = await createFile();
    await apply(fileId, [
      { op: "update", id: "t2", props: { name: "Geändert", text: "Neuer Text" } },
      { op: "update", id: "f", props: { name: "Rahmen neu" } },
      { op: "create", parent: "o", type: "rectangle", props: { name: "Neu" } },
    ]);
    const before = { ...liveCopyStats };
    const { snap } = await compare(fileId);
    expect(snap.clean?.pages.has("lib")).toBe(true);
    expect(liveCopyStats.pagesReused - before.pagesReused).toBe(1);
    expect(liveCopyStats.pagesWritten - before.pagesWritten).toBe(2);
    expect(liveCopyStats.v1Streamed - before.v1Streamed).toBe(1);
  });

  it("ohne v1-Rückfall: nur Ablage v2", async () => {
    const fileId = await createFile();
    await apply(fileId, [{ op: "update", id: "t3", props: { text: "Anders" } }]);
    const files = t.services.files as unknown as { v1Compat: boolean };
    files.v1Compat = false;
    try {
      const { a } = await compare(fileId);
      expect(await t.services.files.readRaw(a.id, "document.json.gz")).toBeUndefined();
    } finally { files.v1Compat = true; }
  });

  it("Branch und Ableitung anlegen gehen den seitenweisen Weg; Inhalt wie die Hauptdatei", async () => {
    const fileId = await createFile();
    await apply(fileId, [{ op: "update", id: "t2", props: { text: "Im Branch sichtbar" } }]);
    const before = liveCopyStats.copies;
    const br = await t.services.branches.create(p(), fileId, { title: "X" });
    const dv = await t.services.derivations.create(p(), fileId, { projectId: ctx.projectId, name: "X abgeleitet" });
    expect(liveCopyStats.copies - before).toBe(2);
    for (const id of [br.id, dv.fileId]) {
      const d = (await t.services.live.document(id)).doc;
      expect(d.nodes["t2"]!.text!.characters).toBe("Im Branch sichtbar");
      expect(Object.keys(d.nodes).sort()).toEqual(Object.keys(sample().nodes).sort());
      // Figma-Rohdaten der Quelle bleiben in der Vollform
      const full = JSON.parse(gun(await t.services.files.readDocument(id))!) as MoqliDocument;
      expect(full.nodes["t2"]!.ext?.figma?.["raw"]).toEqual({ deep: [1, 2, "t2"] });
    }
    // Merge-Vorschau des Branches ohne Änderungen: nichts zu übernehmen
    const pv = await t.services.branches.preview(p(), br.id);
    expect(pv.conflicts).toEqual([]);
  });

  it("Review-Korrektur (Befund 14): v1 gestreamt liest jeden ext-Blob höchstens zweimal (Seitenknoten im Kopf gemerkt)", async () => {
    const nodes: Record<string, Node> = { d: node("d", "document", null, "!", raw("d")) };
    const pages = [];
    for (let i = 0; i < 6; i++) {
      const pg = `p${i}`;
      nodes[pg] = node(pg, "page", "d", String.fromCharCode(97 + i), { name: pg, ...raw(pg) });
      nodes[`f${i}`] = node(`f${i}`, "frame", pg, "a", raw(`f${i}`));
      pages.push({ id: pg, name: pg, internal: false, nodeCount: 1 });
    }
    const doc: MoqliDocument = { modelVersion: MODEL_VERSION, name: "Sechs", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {}, nodes };
    const fileId = randomUUID();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Sechs", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 }, stats: { nodes: 13, pages: 6, variables: 0, images: 0 }, pages,
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: clientDocumentGz(doc) });
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    await apply(fileId, [{ op: "update", id: "f1", props: { name: "neu" } }, { op: "update", id: "f4", props: { name: "neu" } }]);
    const spy = vi.spyOn(t.services.files, "readV2Ext");
    try {
      const before = liveCopyStats.v1Streamed;
      await compare(fileId);
      expect(liveCopyStats.v1Streamed - before).toBe(1);
      // nur der Weg über createFromLive liest ext-Blobs der Quelle
      const per = new Map<string, number>();
      for (const c of spy.mock.calls) if (c[0] === fileId) per.set(c[1], (per.get(c[1]) ?? 0) + 1);
      expect(Math.max(...per.values()), JSON.stringify([...per.values()])).toBeLessThanOrEqual(2);
    } finally { spy.mockRestore(); }
  });

  it("gzipDocument schreibt dasselbe wie gzipSync(JSON.stringify(…))", async () => {
    const d = { ...sample(), extra: undefined, glyphRuns: [[["g", 1, 2, 3]]] } as unknown as MoqliDocument;
    expect(gunzipSync(await gzipDocument(d)).toString()).toBe(JSON.stringify(d));
  });
});
