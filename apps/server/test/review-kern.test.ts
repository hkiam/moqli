/**
 * Review-Korrekturen am Server-Live-Kern (docs/19 „Stand Review-Korrekturen Server-Kern“): Vermerk „Index nachholen“
 * über Neustarts und Abstürze, Vorstand im Speicherbudget, Index-Abbilder außerhalb der Reihe je Datei, gemerkter
 * voller Stand großer Seiten, Diff ruhender Seiten im Worker gepackt, Ansicht ohne Seiten-Y.Doc, gemerkte Revision
 * der Abbilder, entprelltes Speichern des Index, Zerlegen mit vielen Clients, begrenzte Merkspeicher.
 */
import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MODEL_VERSION, readPageNodes, setNodeFields, sliceUpdate, Y, type MoqliDocument, type Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { LiveDocs } from "../src/livedoc.ts";
import { BeforeStore } from "../src/liveformat.ts";
import { dormantSync, DormantWorkers, freezeEntry } from "../src/livedormant.ts";
import { docBlobKey, indexBlobKey, indexStaleBlobKey } from "../src/livepaged.ts";
import { abbildConfig, abbildStats } from "../src/livesnapshot.ts";
import type { BlobStore } from "../src/blobs.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

/** Bibliothek mit Komponente, zwei Bildschirme, weitere Seite mit vielen Rahmen */
const sample = (): MoqliDocument => {
  const nodes: Record<string, Node> = {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek" }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    other: node("other", "page", "d", "c", { name: "Weitere" }),
    s2: node("s2", "page", "d", "d", { name: "Zwei" }),
    s3: node("s3", "page", "d", "e", { name: "Drei" }),
    s4: node("s4", "page", "d", "f", { name: "Vier" }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf", size: { x: 40, y: 20 } }),
    cr: node("cr", "rectangle", "comp", "a"),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    g: node("g", "frame", "screen", "b"),
    o: node("o", "frame", "other", "a"),
    f2: node("f2", "frame", "s2", "a"), f3: node("f3", "frame", "s3", "a"), f4: node("f4", "frame", "s4", "a"),
  };
  for (let i = 0; i < 120; i++) nodes[`r${i}`] = node(`r${i}`, "rectangle", "o", `b${String(i).padStart(3, "0")}`, { name: `Rechteck ${i}` });
  return { modelVersion: MODEL_VERSION, name: "Review", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {}, nodes };
};

const canon = (d: unknown) => JSON.parse(JSON.stringify(d, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Internals = any;
const asInstance = { type: "instance", component: { componentId: "comp", overrides: [] } } as Partial<Node>;

describe("Review-Korrekturen Server-Kern", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const p = () => ({ user: { id: ctx.ownerId }, via: "ui" }) as never;

  const createFile = async (doc = sample()) => {
    const fileId = randomUUID();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Review", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: Object.keys(doc.nodes).length, pages: 6, variables: 0, images: 0 },
      pages: ["lib", "screen", "other", "s2", "s3", "s4"].map((id) => ({ id, name: id, internal: false, nodeCount: 1 })),
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    return fileId;
  };
  /** LiveDocs über derselben Datenbank und Ablage (wie nach einem Neustart) */
  const restarted = (extra: Partial<ConstructorParameters<typeof LiveDocs>[0]> = {}) =>
    new LiveDocs({ sql: t.services.db, blobs: t.services.blobs, files: t.services.files, access: t.services.access, hub: t.services.hub, pageDocs: "auto", pageIdleMs: 3600_000, ...extra }) as Internals;
  /** Client einer Seite: Stand holen, Änderung senden */
  const editor = async (l: Internals, fileId: string, pageId: string) => {
    const c = new Y.Doc();
    Y.applyUpdate(c, (await l.syncDoc(p(), fileId, `page:${pageId}`)).update);
    let sv = Y.encodeStateVector(c);
    return {
      c,
      set: async (id: string, fields: Partial<Node>, srv: Internals = l) => {
        setNodeFields(c, id, fields as never);
        const u = Y.encodeStateAsUpdate(c, sv);
        sv = Y.encodeStateVector(c);
        await srv.pushDoc(p(), fileId, `page:${pageId}`, u, "C");
      },
    };
  };
  const staleBlob = async (fileId: string) => {
    const b = await t.services.blobs.get(indexStaleBlobKey(fileId));
    return b ? (JSON.parse(Buffer.from(b).toString("utf8")) as string[]).sort() : undefined;
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto", pageIdleSeconds: 3600 } });
    ctx = await setup(t.app);
  });
  afterAll(async () => { await t.close(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("1: Vermerk „Index nachholen“ bleibt über Neustarts erhalten, auch ohne geladenen Index", async () => {
    const fileId = await createFile();
    // Lauf 1: Seite „other“ bekommt eine Instanz, ruht → Vermerk [other]
    const l1 = restarted();
    // Schreiben ohne geladenen Index (seit Strang AC lädt Schreiben ihn vorher – andere Wege tun es weiterhin nicht)
    l1.indexBeforeWrite = false;
    const a = await editor(l1, fileId, "other");
    await a.set("r1", asInstance);
    expect(l1.loaded.get(fileId).index).toBeUndefined();
    expect(await l1.sleepIdle(0, fileId)).toBe(1);
    expect(await staleBlob(fileId)).toEqual(["other"]);
    // Lauf 2 (Neustart): nur Abgleich und Schreiben auf „screen“, Index nie geladen, „screen“ ruht
    const l2 = restarted();
    l2.indexBeforeWrite = false;
    const b = await editor(l2, fileId, "screen");
    await b.set("g", { name: "neu" });
    expect(l2.loaded.get(fileId).index).toBeUndefined();
    expect(await l2.sleepIdle(0, fileId)).toBe(1);
    expect(await staleBlob(fileId)).toEqual(["other", "screen"]);
    // Lauf 3: Index kennt die Instanz auf „other“
    const l3 = restarted();
    await l3.syncDoc(p(), fileId, "head");
    const ix = await l3.ensureIndex(l3.loaded.get(fileId));
    expect(ix.affectedBy(["comp"]).pages.has("other")).toBe(true);
  });

  it("2: Absturz zwischen Verdichten und Ablegen des Index – Seite ist vorher als „nachholen“ vermerkt", async () => {
    const fileId = await createFile();
    const l = restarted();
    const a = await editor(l, fileId, "other");
    await a.set("r2", asInstance);
    const live = l.loaded.get(fileId);
    await l.ensureIndex(live);
    // „Absturz“ beim Ablegen des Index nach dem Verdichten
    l.saveIndex = async () => { throw new Error("Absturz"); };
    await expect(l.compactDoc(live, live.pages.get("other"))).rejects.toThrow("Absturz");
    expect((await t.services.db.query("select 1 from live_updates where file_id = $1 and doc_id = 'page:other'", [fileId])).length).toBe(0);
    const again = restarted();
    await again.syncDoc(p(), fileId, "head");
    const ix = await again.ensureIndex(again.loaded.get(fileId));
    expect(ix.affectedBy(["comp"]).pages.has("other")).toBe(true);
  });

  it("11: Index neu aufgebaut (ohne abgelegten Index) – Vermerk wird geleert", async () => {
    const fileId = await createFile();
    await t.services.blobs.put(indexStaleBlobKey(fileId), Buffer.from(JSON.stringify(["other", "screen"])), "application/json");
    const l = restarted();
    await l.syncDoc(p(), fileId, "head");
    await t.services.blobs.removePrefix(indexBlobKey(fileId));
    await l.ensureIndex(l.loaded.get(fileId));
    expect(await t.services.blobs.get(indexBlobKey(fileId))).toBeDefined();
    expect(await staleBlob(fileId)).toEqual([]);
  });

  it("9: Index wird entprellt gespeichert, nicht im Antwortpfad", async () => {
    const fileId = await createFile();
    const l = restarted();
    await l.syncDoc(p(), fileId, "head");
    const live = l.loaded.get(fileId);
    await l.ensureIndex(live);
    let saves = 0;
    const orig = l.saveIndex.bind(l);
    l.saveIndex = async (...args: unknown[]) => { saves++; return orig(...args); };
    for (const pg of ["screen", "other", "s2", "s3", "s4"]) {
      const e = await editor(l, fileId, pg);
      await e.set(pg === "screen" ? "g" : pg === "other" ? "o" : `f${pg.slice(1)}`, { name: `neu ${pg}` });
    }
    expect(saves, "kein Speichern im Antwortpfad").toBe(0);
    expect(live.indexStale.size).toBeGreaterThanOrEqual(4);
    await l.flushIndexSave(fileId);
    expect(saves).toBe(1);
    expect(live.indexStale).toBeUndefined();
  });

  it("3: Vorstand zählt zum Speicherbudget und wird unter Druck verworfen", async () => {
    const fileId = await createFile();
    const l = restarted({ budgetBytes: 1 });
    await l.syncDoc(p(), fileId, "head");
    const base = Y.encodeStateAsUpdate((() => { const d = new Y.Doc(); d.getMap("nodes").set("x", new Y.Map()); return d; })());
    await l.before.keep(fileId, "tag", [{ docId: "page:other", raw: { base: gzipSync(base), updates: [] } }]);
    const tr = await l.before.prepare(fileId, "page:other", base);
    expect(tr).toBeTypeOf("function");
    expect(l.before.bytes()).toBeGreaterThan(0);
    l.evict();
    expect(l.before.bytes(), "eben benutzt: bleibt noch").toBeGreaterThan(0);
    const now = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => now() + 5_000);
    l.evict();
    expect(l.before.bytes()).toBe(0);
    await l.before.drop(fileId);
  });

  it("3: Vorstand – Fehlschlag beim Aufbauen nach Ablauf der Merkzeit ohne unbehandelte Ablehnung", async () => {
    vi.useFakeTimers();
    const store = new Map<string, Uint8Array>();
    const blobs = { put: async (k: string, b: Uint8Array) => { store.set(k, b); }, get: async (k: string) => store.get(k), removePrefix: async () => {} } as unknown as BlobStore;
    let fail!: (e: Error) => void;
    const bs = new BeforeStore({ blobs, build: () => new Promise((_res, rej) => { fail = rej; }) });
    await bs.keep("F", "t", [{ docId: "page:x", raw: { base: undefined, updates: [new Uint8Array([0, 0])] } }]);
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    try {
      const prep = bs.prepare("F", "page:x", new Uint8Array([0, 0])).catch((e: unknown) => e);
      for (let i = 0; i < 5; i++) await Promise.resolve();
      await vi.advanceTimersByTimeAsync(121_000);
      fail(new Error("Aufbau gescheitert"));
      expect(await prep).toBeInstanceOf(Error);
      vi.useRealTimers();
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).toEqual([]);
    } finally { process.off("unhandledRejection", onUnhandled); }
  });

  it("12: gemerkte Vorstands-Angaben bleiben begrenzt", async () => {
    const blobs = { get: async () => undefined } as unknown as BlobStore;
    const bs = new BeforeStore({ blobs, build: async () => ({ ydoc: new Y.Doc(), bytes: 0 }) }) as Internals;
    for (let i = 0; i < 5000; i++) await bs.info(`f${i}`);
    expect(bs.infos.size).toBeLessThanOrEqual(1024);
  });

  it("4: Abbilder für den Index entstehen vor der Reihe je Datei (erste Hülle nach einem Neustart)", async () => {
    const fileId = await createFile();
    const was = abbildConfig.minBytes;
    abbildConfig.minBytes = 0;
    try {
      const l1 = restarted();
      const a = await editor(l1, fileId, "other");
      await a.set("r3", asInstance);
      // „Neustart“ ohne Entladen: Seite hat Updates, aber kein Abbild
      const l2 = restarted();
      await l2.syncDoc(p(), fileId, "head");
      let builtInside = -1;
      const orig = l2.loadIndex.bind(l2);
      l2.loadIndex = async (live: unknown) => { const before = abbildStats.built; const r = await orig(live); builtInside = abbildStats.built - before; return r; };
      const builtBefore = abbildStats.built;
      const cl = await l2.closure(p(), fileId, "screen");
      expect(cl.rev).toBeTypeOf("number");
      expect(abbildStats.built - builtBefore, "Abbild wurde erzeugt").toBeGreaterThan(0);
      expect(builtInside, "nicht innerhalb der Reihe je Datei").toBe(0);
      expect((await l2.ensureIndex(l2.loaded.get(fileId))).affectedBy(["comp"]).pages.has("other")).toBe(true);
    } finally { abbildConfig.minBytes = was; }
  });

  it("5: voller Stand großer geladener Seiten aus der Ablage wird gemerkt (bis zur nächsten Änderung)", async () => {
    const fileId = await createFile();
    const l = restarted({ offload: { minGz: 1 << 30, minRaw: 1 } });
    const a = await editor(l, fileId, "other");
    await a.set("r4", { name: "eins" });
    const run = vi.spyOn(l.workers, "run");
    const merges = () => run.mock.calls.filter((c) => (c[0] as { op: string }).op === "merge").length;
    const s1 = await l.syncDoc(p(), fileId, "page:other");
    const s2 = await l.syncDoc(p(), fileId, "page:other");
    expect(merges()).toBe(1);
    expect(Buffer.from(s2.update)).toEqual(Buffer.from(s1.update));
    await a.set("r4", { name: "zwei" });
    const s3 = await l.syncDoc(p(), fileId, "page:other");
    expect(merges()).toBe(2);
    const d = new Y.Doc();
    Y.applyUpdate(d, s3.update);
    expect(readPageNodes(d)["r4"]!.name).toBe("zwei");
  });

  it("6: Diff ruhender Seiten wird im Worker mitgepackt", async () => {
    const src = new Y.Doc();
    const m = src.getMap<string>("x");
    for (let i = 0; i < 2000; i++) m.set(`k${i}`, `Wert ${i} `.repeat(4));
    const state = Y.encodeStateAsUpdate(src);
    const e = { ydoc: src, pending: 0, encoded: state.length, fullCycleCheck: false } as never;
    const d = freezeEntry(e);
    d.gz = gzipSync(state);
    const workers = new DormantWorkers({ worker: false });
    const old = new Y.Doc();
    old.getMap("y").set("a", 1);
    const r = await dormantSync(d, Y.encodeStateVector(old), async () => d.gz!, workers, 4096);
    expect(r.gz, "gepackt aus dem Worker").toBeDefined();
    expect(Buffer.from(gunzipSync(r.gz!))).toEqual(Buffer.from(r.update));
  });

  it("7: Ansicht einer Seite lädt kein Seiten-Y.Doc", async () => {
    const fileId = await createFile();
    const l1 = restarted();
    // Schreiben ohne geladenen Index (seit Strang AC lädt Schreiben ihn vorher – andere Wege tun es weiterhin nicht)
    l1.indexBeforeWrite = false;
    const a = await editor(l1, fileId, "other");
    await a.set("r5", { name: "live geändert" });
    const l = restarted();
    await l.syncDoc(p(), fileId, "head");
    for (const pg of ["other", "screen"]) {
      const v = JSON.parse(gunzipSync(await l.pageView(p(), fileId, pg)).toString("utf8")) as { nodes: Record<string, Node> };
      expect(l.loaded.get(fileId).pages.has(pg), `Seite ${pg} nicht geladen`).toBe(false);
      if (pg === "other") expect(v.nodes["r5"]!.name).toBe("live geändert");
      expect(v.nodes[pg]).toBeUndefined();
      const ref = new Y.Doc();
      Y.applyUpdate(ref, (await l1.syncDoc(p(), fileId, `page:${pg}`)).update);
      const want = readPageNodes(ref);
      delete want[pg];
      expect(canon(v.nodes)).toEqual(canon(want));
    }
    await expect(l.pageView(p(), fileId, "gibtsnicht")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("8: Revision der Abbilder liest den Basisstand nicht bei jedem Zugriff – Schreiben macht sie ungültig", async () => {
    const fileId = await createFile();
    const was = abbildConfig.minBytes;
    abbildConfig.minBytes = 0;
    try {
      const l = restarted();
      const a = await editor(l, fileId, "other");
      await a.set("r6", { name: "vor dem Ruhen" });
      await l.sleepIdle(0, fileId);
      await l.snapshotsSettled();
      const key = docBlobKey(fileId, "page:other");
      const get = vi.spyOn(t.services.blobs, "get");
      const reads = () => get.mock.calls.filter((c) => c[0] === key).length;
      const s1 = await l.snaps.get(fileId, "other");
      const n1 = reads();
      const s2 = await l.snaps.get(fileId, "other");
      expect(s2?.key).toBe(s1?.key);
      expect(reads(), "zweiter Zugriff ohne Lesen des Basisstands").toBe(n1);
      // Schreiben (Aufwachen, Ändern, Verdichten im Ruhen) → neue Revision, Abbild zeigt die Änderung
      await a.set("r6", { name: "nach dem Ruhen" });
      await l.sleepIdle(0, fileId);
      await l.snapshotsSettled();
      const s3 = await l.snaps.get(fileId, "other", { create: true });
      expect(s3?.key).not.toBe(s1?.key);
      expect((await s3!.readAll()).nodes["r6"]!.name).toBe("nach dem Ruhen");
    } finally { abbildConfig.minBytes = was; }
  });

  it("10: Zerlegen mit sehr vielen Clients ergibt denselben Stand", () => {
    // je Client ein eigener Eintrag (wie viele Bearbeitungssitzungen auf einer Seite)
    const base = new Y.Doc();
    for (let i = 0; i < 3000; i++) {
      const c = new Y.Doc();
      c.clientID = 1000 + i;
      c.getMap<string>("m").set(`k${i}`, `Wert ${i}`);
      Y.applyUpdate(base, Y.encodeStateAsUpdate(c));
    }
    const u = Y.encodeStateAsUpdate(base);
    const chunks = sliceUpdate(u, 4096)!;
    expect(chunks.length).toBeGreaterThan(1);
    const d = new Y.Doc();
    for (const c of chunks) Y.applyUpdate(d, c);
    expect(canon(d.getMap("m").toJSON())).toEqual(canon(base.getMap("m").toJSON()));
  });

});
