/**
 * Strang AC (docs/19 Phase 6): Server-Reste.
 *
 * - Erstes Umbenennen auf einer großen Seite: Vorladen beim Anhängen (Seiten-Doc, Index, Zyklenprüfung), Index vor dem
 *   Schreiben (kein ganzes Lesen der gerade geänderten Seite), kein Nachziehen der Instanzen für Felder, die Instanzen
 *   nicht zeigen (Hüllen werden trotzdem neu geladen).
 * - Kreuzseitige Live-Vorgänge: Umkehrung abgelegt, Rückgängig übersteht Entladen/Neustart; ungültig nach Zurücksetzen
 *   und Festschreiben („Seite löschen“).
 * - Abbilder geänderter Seiten: aufgeräumt beim ersten Schreiben einer geladenen Seite und beim Festschreiben, ohne
 *   Wettlauf mit einem gerade entstehenden Abbild.
 */
import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { ServerResponse } from "node:http";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ComponentUsageIndex, encodeUpdate, MODEL_VERSION, readYNode, setNodeFields, Y, type MoqliDocument, type Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { attachPreload, followStats } from "../src/livedoc.ts";
import { liveDir } from "../src/livepaged.ts";
import { abbildBlobKey, abbildConfig, abbildStats, PageSnapshots } from "../src/livesnapshot.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

/** Bibliothek mit Komponente, Bildschirm mit Instanz, weitere Seite mit vielen Rahmen */
const sample = (): MoqliDocument => {
  const nodes: Record<string, Node> = {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek" }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    other: node("other", "page", "d", "c", { name: "Weitere" }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf", size: { x: 40, y: 20 } }),
    cr: node("cr", "rectangle", "comp", "a"),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    inst: node("inst", "instance", "f", "a", { size: { x: 40, y: 20 }, component: { componentId: "comp", overrides: [] } }),
    o: node("o", "frame", "other", "a"),
  };
  for (let i = 0; i < 120; i++) nodes[`r${i}`] = node(`r${i}`, "rectangle", "o", `b${String(i).padStart(3, "0")}`, { name: `Rechteck ${i}` });
  return { modelVersion: MODEL_VERSION, name: "Strang AC", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {}, nodes };
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Internals = any;

describe("Strang AC – erstes Schreiben auf großen Seiten", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const live = () => t.services.live as Internals;
  const preload = { ...attachPreload };

  const createFile = async () => {
    const doc = sample();
    const fileId = randomUUID();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "AC", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: Object.keys(doc.nodes).length, pages: 3, variables: 0, images: 0 },
      pages: [{ id: "lib", name: "Bibliothek", internal: false, nodeCount: 2 }, { id: "screen", name: "Bildschirm", internal: false, nodeCount: 2 }, { id: "other", name: "Weitere", internal: false, nodeCount: 121 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    return fileId;
  };
  const pull = async (fileId: string, docId: string, headers: Record<string, string> = {}, d = new Y.Doc()) => {
    const res = await ctx.owner.req("GET", `/api/files/${fileId}/sync/${encodeURIComponent(docId)}?sv=${encodeURIComponent(encodeUpdate(Y.encodeStateVector(d)))}`, undefined, headers);
    expect(res.statusCode, res.body).toBe(200);
    Y.applyUpdate(d, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload, "remote");
    return d;
  };
  const push = async (fileId: string, docId: string, d: Y.Doc, fn: () => void) => {
    const sv = Y.encodeStateVector(d);
    fn();
    const r = await ctx.owner.post(`/api/files/${fileId}/sync/${encodeURIComponent(docId)}`, { update: encodeUpdate(Y.encodeStateAsUpdate(d, sv)), clientId: "c1" });
    expect(r.statusCode, r.body).toBe(200);
  };
  const fresh = async (fileId: string) => {
    await t.services.live.unload(fileId);
    expect((await ctx.owner.get(`/api/files/${fileId}/live/info`)).statusCode).toBe(200);
    return live().loaded.get(fileId);
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
  });
  const minBytes = abbildConfig.minBytes;
  afterEach(() => { Object.assign(attachPreload, preload); abbildConfig.minBytes = minBytes; });
  afterAll(async () => { await t?.close(); });

  it("Anhängen einer großen ruhenden Seite lädt danach Seiten-Doc und Index vor, mit voller Zyklenprüfung", async () => {
    const fileId = await createFile();
    attachPreload.minBytes = 0;
    // Browser (kompaktes Format, leerer Zustandsvektor): vorgeladen
    let l = await fresh(fileId);
    const n0 = attachPreload.loaded;
    await pull(fileId, "page:other");
    await t.services.live.settle(fileId);
    expect(l.pages.has("other"), "Seite vorgeladen").toBe(true);
    expect(l.index, "Index geladen").toBeDefined();
    expect(l.pages.get("other").fullCycleCheck, "Zyklen schon geprüft").toBe(false);
    expect(attachPreload.loaded).toBe(n0 + 1);
    // nicht vorgeladen: Nachholen mit Zustandsvektor, älterer Client, abgeschaltet, kleine Seite
    for (const [label, run] of [
      ["Nachholen", async () => {
        attachPreload.on = false;
        const d = await pull(fileId, "page:other");
        attachPreload.on = true;
        await pull(fileId, "page:other", {}, d);
      }],
      ["älterer Client", async () => { await pull(fileId, "page:other", { "x-moqli-formats": "" }).catch(() => undefined); }],
      ["abgeschaltet", async () => { attachPreload.on = false; await pull(fileId, "page:other"); attachPreload.on = true; }],
      ["kleine Seite", async () => { attachPreload.minBytes = 1 << 30; await pull(fileId, "page:other"); attachPreload.minBytes = 0; }],
    ] as const) {
      l = await fresh(fileId);
      await run();
      await t.services.live.settle(fileId);
      expect(l.pages.has("other"), `${label}: nicht vorgeladen`).toBe(false);
    }
  });

  it("Schreiben lädt den Index vorher; Umbenennen einer Komponente zieht keine Instanzen nach, Hüllen schon", async () => {
    const fileId = await createFile();
    const l = await fresh(fileId);
    const events: string[] = [];
    const res = { writeHead() { return res; }, write(s: string) { const m = /^event: (\S+)\n/.exec(s); if (m) events.push(m[1]!); return true; }, end() {}, on() { return res; } };
    t.services.hub.connect(fileId, "c2", { id: ctx.ownerId, name: "T" }, res as unknown as ServerResponse);
    expect((await ctx.owner.post(`/api/files/${fileId}/live/subscribe`, { clientId: "c2", docs: ["head", "page:screen"] })).statusCode).toBe(200);
    const lib = await pull(fileId, "page:lib");
    expect(l.index, "Index noch nicht geladen").toBeUndefined();
    const setPage = vi.spyOn(ComponentUsageIndex.prototype, "setPage");
    const s0 = { ...followStats };
    try {
      await push(fileId, "page:lib", lib, () => setNodeFields(lib, "comp", { name: "Knopf neu" }, "local"));
      await t.services.live.settle(fileId);
      expect(l.index, "Index geladen").toBeDefined();
      expect(setPage, "geänderte Seite nicht ganz neu gelesen").not.toHaveBeenCalled();
      expect(l.index.pageOf("comp")).toBe("lib");
      expect(followStats.skipped - s0.skipped, "Nachziehen entfällt").toBe(1);
      expect(followStats.runs - s0.runs).toBe(0);
      expect(l.pages.has("screen"), "Seite mit Instanz nicht geladen").toBe(false);
      expect(events, "Hülle der Seite mit Instanz neu laden").toContain("yclosure");
      // sichtbare Änderung: Instanz folgt (Deckkraft)
      await push(fileId, "page:lib", lib, () => setNodeFields(lib, "comp", { opacity: 0.4 }, "local"));
      await t.services.live.settle(fileId);
      expect(followStats.runs - s0.runs).toBe(1);
      const screen = await pull(fileId, "page:screen");
      expect(readYNode(screen.getMap<Y.Map<unknown>>("nodes").get("inst")!).opacity).toBe(0.4);
      // Kind der Komponente umbenennen: ebenfalls ohne Nachziehen
      await push(fileId, "page:lib", lib, () => setNodeFields(lib, "cr", { name: "Fläche" }, "local"));
      await t.services.live.settle(fileId);
      expect(followStats.skipped - s0.skipped).toBe(2);
    } finally {
      setPage.mockRestore();
      t.services.hub.disconnect(fileId);
    }
  });

  const ops = (fileId: string, body: Record<string, unknown>) => ctx.owner.post(`/api/files/${fileId}/live/ops`, body);
  const nodesOf = async (fileId: string) => (await t.services.live.document(fileId)).doc.nodes;
  const stored = async (fileId: string) => {
    const keys: string[] = [];
    for await (const k of t.services.blobs.list(`${liveDir(fileId)}ops/`)) keys.push(k.slice(k.lastIndexOf("/") + 1));
    return keys;
  };
  const principal = () => ({ user: { id: ctx.ownerId }, via: "ui" }) as never;

  it("kreuzseitige Vorgänge: Rückgängig übersteht das Entladen (Verschieben, Seite duplizieren, Seite löschen)", async () => {
    const fileId = await createFile();
    const move = await ops(fileId, { op: "move", from: "other", to: "screen", items: [{ id: "o" }] });
    expect(move.statusCode, move.body).toBe(200);
    const dup = (await ops(fileId, { op: "duplicate-page", pageId: "screen" })).json() as { opId: string; pageId: string };
    const del = (await ops(fileId, { op: "delete-page", pageId: "lib" })).json() as { opId: string };
    const moveId = (move.json() as { opId: string }).opId;
    expect(await stored(fileId)).toEqual(expect.arrayContaining([`crosspage-${moveId}.json.gz`, `crosspage-${dup.opId}.json.gz`, `crosspage-restore-${del.opId}.json.gz`]));
    // wie nach einem Neustart: Live-Stand nicht im Speicher
    await t.services.live.unload(fileId);
    let u = await ops(fileId, { op: "undo", opId: del.opId });
    expect(u.statusCode, u.body).toBe(200);
    expect((await nodesOf(fileId))["comp"]!.parentId).toBe("lib");
    await t.services.live.unload(fileId);
    u = await ops(fileId, { op: "undo", opId: dup.opId });
    expect(u.statusCode, u.body).toBe(200);
    expect((await nodesOf(fileId))[dup.pageId]).toBeUndefined();
    await t.services.live.unload(fileId);
    u = await ops(fileId, { op: "undo", opId: moveId });
    expect(u.statusCode, u.body).toBe(200);
    const nodes = await nodesOf(fileId);
    expect(nodes["o"]!.parentId).toBe("other");
    expect(nodes["r5"]!.parentId).toBe("o");
    // verbraucht: kein zweites Mal, weder aus dem Speicher noch aus der Ablage
    expect((await ops(fileId, { op: "undo", opId: moveId })).statusCode).toBe(409);
    await t.services.live.unload(fileId);
    expect((await ops(fileId, { op: "undo", opId: moveId })).statusCode).toBe(409);
    // verbrauchte Umkehrungen entfernt (abgelegt sind nur die neuen der Rückgängig-Schritte, fürs Wiederholen)
    const left = await stored(fileId);
    for (const id of [moveId, dup.opId, del.opId]) expect(left.some((k) => k.includes(id))).toBe(false);
    expect(left.filter((k) => k.endsWith(".json.gz"))).toHaveLength(3);
  });

  it("kreuzseitige Vorgänge: ungültig nach Zurücksetzen; „Seite löschen“ verfällt beim Festschreiben", async () => {
    const fileId = await createFile();
    const move = (await ops(fileId, { op: "move", from: "other", to: "screen", items: [{ id: "o" }] })).json() as { opId: string };
    await t.services.live.reset(fileId);
    expect((await ops(fileId, { op: "undo", opId: move.opId })).statusCode, "nach Zurücksetzen (im Speicher)").toBe(409);
    await t.services.live.unload(fileId);
    expect((await ops(fileId, { op: "undo", opId: move.opId })).statusCode, "nach Zurücksetzen (Ablage)").toBe(409);
    const del = (await ops(fileId, { op: "delete-page", pageId: "other" })).json() as { opId: string };
    const move2 = (await ops(fileId, { op: "move", from: "screen", to: "lib", items: [{ id: "f" }] })).json() as { opId: string };
    await t.services.live.commit(principal(), fileId, (doc) => t.services.roundtrip.saveDocumentVersion(principal(), fileId, doc, "AC"), true);
    expect(await stored(fileId)).not.toContain(`crosspage-restore-${del.opId}.json.gz`);
    await t.services.live.unload(fileId);
    expect((await ops(fileId, { op: "undo", opId: del.opId })).statusCode, "gelöschte Seite endgültig weg").toBe(409);
    // Verschieben gilt wie im Speicher weiter
    const u = await ops(fileId, { op: "undo", opId: move2.opId });
    expect(u.statusCode, u.body).toBe(200);
    expect((await nodesOf(fileId))["f"]!.parentId).toBe("screen");
  });

  it("Abbilder: aufgeräumt beim ersten Schreiben einer geladenen Seite und beim Festschreiben", async () => {
    abbildConfig.minBytes = 0;
    const fileId = await createFile();
    const key = abbildBlobKey(fileId, "other");
    // geänderte Seite wird entladen → Abbild entsteht
    let d = await pull(fileId, "page:other");
    await push(fileId, "page:other", d, () => setNodeFields(d, "r1", { name: "eins" }, "local"));
    await t.services.live.unload(fileId);
    await t.services.live.snapshotsSettled();
    expect(await t.services.blobs.get(key), "Abbild nach dem Entladen").toBeDefined();
    // erneut laden und schreiben: Abbild überholt → weg
    const n0 = abbildStats.dropped;
    d = await pull(fileId, "page:other");
    await push(fileId, "page:other", d, () => setNodeFields(d, "r2", { name: "zwei" }, "local"));
    await t.services.live.snapshotsSettled();
    expect(await t.services.blobs.get(key), "nach dem ersten Schreiben aufgeräumt").toBeUndefined();
    expect(abbildStats.dropped).toBe(n0 + 1);
    // weiteres Schreiben räumt nicht erneut auf
    await push(fileId, "page:other", d, () => setNodeFields(d, "r3", { name: "drei" }, "local"));
    await t.services.live.snapshotsSettled();
    expect(abbildStats.dropped).toBe(n0 + 1);
    // Lesen nach dem Aufräumen: richtiger Stand
    await t.services.live.unload(fileId);
    await t.services.live.snapshotsSettled();
    expect((await nodesOf(fileId))["r3"]!.name).toBe("drei");
    expect(await t.services.blobs.get(key), "neues Abbild nach dem Entladen").toBeDefined();
    // Festschreiben: alle Abbilder weg
    await t.services.live.commit(principal(), fileId, (doc) => t.services.roundtrip.saveDocumentVersion(principal(), fileId, doc, "AC"), true);
    await t.services.live.snapshotsSettled();
    expect(await t.services.blobs.get(key), "nach dem Festschreiben").toBeUndefined();
    expect((await nodesOf(fileId))["r2"]!.name).toBe("zwei");
  });

  it("Abbilder: ein während des Aufräumens entstehendes Abbild wird nicht abgelegt", async () => {
    abbildConfig.minBytes = 0;
    const fileId = await createFile();
    const d = await pull(fileId, "page:other");
    await push(fileId, "page:other", d, () => setNodeFields(d, "r1", { name: "eins" }, "local"));
    await t.services.live.unload(fileId);
    await t.services.live.snapshotsSettled();
    const key = abbildBlobKey(fileId, "other");
    for (const drop of ["Seite", "Datei"] as const) {
      await t.services.blobs.removePrefix(key);
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      let started!: () => void;
      const running = new Promise<void>((r) => { started = r; });
      const real = live().snaps as PageSnapshots;
      const snaps = new PageSnapshots({
        sql: live().d.sql, blobs: t.services.blobs,
        run: async (task) => { started(); await gate; return (real as Internals).d.run(task); },
      });
      const built = snaps.get(fileId, "other", { create: true });
      await running;
      await (drop === "Seite" ? snaps.drop(fileId, "other") : snaps.dropAll(fileId));
      release();
      expect(await built, `${drop}: Leser bekommt sein Abbild`).toBeDefined();
      expect(await t.services.blobs.get(key), `${drop}: nicht abgelegt`).toBeUndefined();
      // danach wieder normal
      expect(await snaps.get(fileId, "other", { create: true })).toBeDefined();
      expect(await t.services.blobs.get(key)).toBeDefined();
    }
  });
});
