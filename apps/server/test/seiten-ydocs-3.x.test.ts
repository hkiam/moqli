/**
 * Seiten-Y.Docs im Server (docs/19a Phase 3.1–3.6): Abgleich je Doc, Persistenz und Neustart, Umwandlung alter
 * Live-Stände, seitenübergreifende Vorgänge (atomar, Rückgängig), Nachziehen über Seiten, alter /sync über die
 * Gesamtsicht, Änderungssätze (MCP) seitenweise, Speicherbudget.
 */
import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  decodeUpdate, encodeUpdate, fromYDoc, MODEL_VERSION, PageDocBridge, readPageNodes, setNodeFields, Y,
  type MoqliDocument, type Node,
} from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { LiveDocs } from "../src/livedoc.ts";
import { setup, testApp, type Client, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const red = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"];

/** Bibliotheksseite mit Komponente, Bildschirm mit Instanz, weitere Seite */
const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Seiten", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek" }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    other: node("other", "page", "d", "c", { name: "Weitere" }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf", size: { x: 40, y: 20 } }),
    cr: node("cr", "rectangle", "comp", "a"),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    inst: node("inst", "instance", "f", "a", { size: { x: 40, y: 20 }, component: { componentId: "comp", overrides: [] } }),
    g: node("g", "frame", "screen", "b"),
    o: node("o", "frame", "other", "a"),
  },
});

const canon = (d: unknown) => JSON.parse(JSON.stringify(d, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)));

/** SSE-Verbindung ohne HTTP: sammelt Ereignisse */
function fakeSse(t: TestApp, fileId: string, clientId: string, userId: string) {
  const events: { event: string; data: Record<string, unknown> }[] = [];
  const handlers: (() => void)[] = [];
  const res = {
    writeHead() { return res; },
    write(s: string) {
      const m = /^event: (\S+)\ndata: (.*)\n\n$/s.exec(s);
      if (m) events.push({ event: m[1]!, data: JSON.parse(m[2]!) as Record<string, unknown> });
      return true;
    },
    end() { for (const h of handlers) h(); },
    on(ev: string, h: () => void) { if (ev === "close") handlers.push(h); return res; },
  };
  t.services.hub.connect(fileId, clientId, { id: userId, name: "T" }, res as unknown as ServerResponse);
  return { events, close: () => res.end(), of: (name: string) => events.filter((e) => e.event === name) };
}

/** Client wie der Browser im seitenweisen Modus: Kopf + geladene Seiten, Arbeits-Doc über die Brücke */
async function pagedClient(c: Client, fileId: string, clientId: string, pages: string[]) {
  const info = (await c.get(`/api/files/${fileId}/live/info`)).json() as { paged: number; pages: { id: string }[] };
  expect(info.paged).toBe(1);
  const docs = new Map<string, Y.Doc>();
  const outbox = new Map<string, Uint8Array[]>();
  const pull = async (docId: string) => {
    let d = docs.get(docId);
    const fresh = !d;
    if (!d) { d = new Y.Doc(); docs.set(docId, d); }
    const res = await c.req("GET", `/api/files/${fileId}/sync/${encodeURIComponent(docId)}?sv=${encodeURIComponent(encodeUpdate(Y.encodeStateVector(d)))}`);
    expect(res.statusCode, res.body).toBe(200);
    Y.applyUpdate(d, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload, "remote");
    if (fresh) d.on("update", (u: Uint8Array, origin: unknown) => { if (origin !== "remote") { const a = outbox.get(docId) ?? []; a.push(u); outbox.set(docId, a); } });
    return d;
  };
  const head = await pull("head");
  const work = new Y.Doc();
  const rejected: string[] = [];
  const bridge = new PageDocBridge(work, head, { mode: "client", onReject: (ids) => rejected.push(...ids) });
  for (const p of pages) bridge.addPage(p, await pull(`page:${p}`));
  await c.post(`/api/files/${fileId}/live/subscribe`, { clientId, docs: ["head", ...pages.map((p) => `page:${p}`)] });
  const push = async () => {
    const out: Record<string, unknown> = {};
    for (const [docId, us] of outbox) {
      if (!us.length) continue;
      const u = Y.mergeUpdates(us.splice(0));
      const r = await c.post(`/api/files/${fileId}/sync/${encodeURIComponent(docId)}`, { update: encodeUpdate(u), clientId });
      out[docId] = r.statusCode === 200 ? r.json() : r.statusCode;
    }
    return out;
  };
  const pullAll = async () => { for (const id of docs.keys()) await pull(id); };
  const doc = () => fromYDoc(work);
  return { info, docs, head, work, bridge, rejected, push, pull, pullAll, doc };
}

describe("Seiten-Y.Docs im Server (Phase 3.1–3.6)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;

  const createFile = async (doc = sample(), nodes = 10) => {
    const fileId = randomUUID();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Seiten", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes, pages: 3, variables: 0, images: 0 },
      pages: [{ id: "lib", name: "Bibliothek", internal: false, nodeCount: 2 }, { id: "screen", name: "Bildschirm", internal: false, nodeCount: 3 }, { id: "other", name: "Weitere", internal: false, nodeCount: 1 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
    return fileId;
  };
  /** neue LiveDocs-Instanz über derselben Datenbank und Ablage (wie nach einem Neustart) */
  const restarted = (opts: Partial<ConstructorParameters<typeof LiveDocs>[0]> = {}) => new LiveDocs({
    sql: t.services.db, blobs: t.services.blobs, files: t.services.files, access: t.services.access, hub: t.services.hub, pageDocs: "auto", ...opts,
  });

  beforeAll(async () => {
    // Schwelle: „auto“ (Dateien hier sind klein → Schalter je Datei bzw. Knotenangabe ≥ 20.000)
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
  });
  afterAll(async () => { await t.close(); });

  it("Schwelle: kleine Dateien bleiben beim bisherigen Pfad, große (≥ 20.000 Ebenen) werden seitenweise", async () => {
    const small = await createFile();
    expect((await ctx.owner.get(`/api/files/${small}/live/info`)).json()).toMatchObject({ paged: 0 });
    expect((await ctx.owner.get(`/api/files/${small}/sync/head`)).statusCode).toBe(409);
    const big = await createFile(sample(), 25_000);
    const info = (await ctx.owner.get(`/api/files/${big}/live/info`)).json();
    expect(info).toMatchObject({ paged: 1, changed: false });
    expect(info.pages.map((p: { id: string }) => p.id)).toEqual(["lib", "screen", "other"]);
    expect(info.pages[1].nodes).toBe(3);
    // Schalter je Datei geht vor der Grenze
    expect((await ctx.owner.put(`/api/files/${big}/live/format`, { pageDocs: false })).json()).toMatchObject({ paged: 0 });
    expect((await ctx.owner.put(`/api/files/${small}/live/format`, { pageDocs: true })).json()).toMatchObject({ paged: 1 });
  });

  it("Abgleich je Doc: Seite lädt nur ihre Knoten, Änderungen gehen an Abonnenten, Hülle liefert die Komponente", async () => {
    const fileId = await createFile();
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    const sseA = fakeSse(t, fileId, "A", ctx.ownerId), sseB = fakeSse(t, fileId, "B", ctx.ownerId), sseC = fakeSse(t, fileId, "C", ctx.ownerId);
    const a = await pagedClient(ctx.owner, fileId, "A", ["screen"]);
    const b = await pagedClient(ctx.owner, fileId, "B", ["screen"]);
    const c = await pagedClient(ctx.owner, fileId, "C", ["other"]);
    expect(Object.keys(a.doc().nodes).sort()).toEqual(["d", "f", "g", "inst", "lib", "other", "screen"]);
    const clo = (await ctx.owner.get(`/api/files/${fileId}/closure/screen`)).json() as { nodes: Node[] };
    expect(clo.nodes.map((n) => n.id).sort()).toEqual(["comp", "cr"]);

    setNodeFields(a.work, "f", { name: "Rahmen neu" });
    expect(await a.push()).toEqual({ "page:screen": { applied: true } });
    const sent = sseB.of("ydoc");
    expect(sent.at(-1)!.data).toMatchObject({ docId: "page:screen", clientId: "A" });
    expect(sseC.of("ydoc").filter((e) => e.data["docId"] === "page:screen")).toHaveLength(0); // nicht abonniert
    expect(sseA.of("yupdate")).toHaveLength(0);
    // B wendet das verteilte Update an
    Y.applyUpdate(b.docs.get("page:screen")!, decodeUpdate(sent.at(-1)!.data["update"] as string), "remote");
    expect(b.doc().nodes["f"]!.name).toBe("Rahmen neu");
    // Seitenname (Kopf) geht an alle
    setNodeFields(c.work, "other", { name: "Weitere neu" });
    await c.push();
    expect(sseA.of("ydoc").at(-1)!.data["docId"]).toBe("head");
    await a.pullAll();
    expect(a.doc().nodes["other"]!.name).toBe("Weitere neu");
    // schreibgeschützt: Hülle nicht im Arbeits-Doc; Ebene auf andere Seite ziehen lehnt die Brücke ab
    setNodeFields(a.work, "g", { parentId: "other" } as Partial<Node>);
    expect(a.rejected).toContain("g");
    expect(a.doc().nodes["g"]!.parentId).toBe("screen");
    for (const s of [sseA, sseB, sseC]) s.close();
  });

  it("Konvergenz: drei Clients auf derselben Seite, gleichzeitige Änderungen", async () => {
    const fileId = await createFile();
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    const cs = [await pagedClient(ctx.owner, fileId, "K1", ["screen", "other"]), await pagedClient(ctx.owner, fileId, "K2", ["screen"]), await pagedClient(ctx.owner, fileId, "K3", ["screen", "lib"])];
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let round = 0; round < 15; round++) {
      for (const [i, c] of cs.entries()) {
        const id = ["f", "g", "inst"][rnd(3)]!;
        setNodeFields(c.work, id, { name: `${id}-${round}-${i}`, opacity: rnd(10) / 10 });
        if (rnd(4) === 0) setNodeFields(c.work, "g", { parentId: rnd(2) ? "f" : "screen" } as Partial<Node>);
      }
      await Promise.all(cs.map((c) => c.push()));
      for (const c of cs) await c.pullAll();
    }
    const screen = (c: (typeof cs)[number]) => canon(readPageNodes(c.docs.get("page:screen")!));
    expect(screen(cs[1]!)).toEqual(screen(cs[0]!));
    expect(screen(cs[2]!)).toEqual(screen(cs[0]!));
    // Server-Stand gleich
    const live = (await t.services.live.document(fileId)).doc;
    for (const id of ["f", "g", "inst"]) expect(live.nodes[id]).toEqual(cs[0]!.doc().nodes[id]);
  });

  it("Persistenz und Neustart: Basisstände je Doc plus Updates ergeben denselben Stand; Version setzt zusammen", async () => {
    const fileId = await createFile();
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    const a = await pagedClient(ctx.owner, fileId, "P", ["screen", "other"]);
    setNodeFields(a.work, "o", { name: "O neu" });
    setNodeFields(a.work, "screen", { name: "Bildschirm neu" });
    await a.push();
    const before = canon((await t.services.live.document(fileId)).doc);
    const rows = await t.services.db.query<{ doc_id: string }>("select doc_id from live_updates where file_id = $1 order by seq", [fileId]);
    expect(new Set(rows.map((r) => r.doc_id))).toEqual(new Set(["page:other", "head"]));
    const l2 = restarted();
    expect(canon((await l2.document(fileId)).doc)).toEqual(before);
    expect(await l2.dirty(fileId)).toBe(true);
    // Version aus Kopf + Seiten (v2 schreibt nur geänderte Seiten)
    const r = await l2.commit({ user: { id: ctx.ownerId } as never, via: "ui" } as never, fileId, (doc) => t.services.roundtrip.saveDocumentVersion({ user: { id: ctx.ownerId }, via: "ui" } as never, fileId, doc, "Test"), true);
    expect(r.version).toBe(2);
    const saved = (await t.services.docs.load(fileId)).document;
    expect(saved.nodes["o"]!.name).toBe("O neu");
    expect(saved.nodes["screen"]!.name).toBe("Bildschirm neu");
    expect((await t.services.db.query("select 1 from live_updates where file_id = $1", [fileId])).length).toBe(0);
    // nach dem Festschreiben: neuer Neustart lädt denselben Stand, Basisversion 2
    const l3 = restarted();
    expect(canon((await l3.document(fileId)).doc)).toEqual(canon((await l2.document(fileId)).doc));
  });

  it("Umwandlung eines alten Live-Stands mit ungespeicherten Änderungen (idempotent) und Rückweg", async () => {
    const fileId = await createFile();
    // alter Pfad: ein Y.Doc, Änderung über /sync
    const ydoc = new Y.Doc();
    const res = await ctx.owner.req("GET", `/api/files/${fileId}/sync`);
    Y.applyUpdate(ydoc, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload);
    const sv = Y.encodeStateVector(ydoc);
    setNodeFields(ydoc, "o", { name: "ungespeichert" });
    expect((await ctx.owner.post(`/api/files/${fileId}/sync`, { update: encodeUpdate(Y.encodeStateAsUpdate(ydoc, sv)) })).json()).toEqual({ applied: true });
    const sse = fakeSse(t, fileId, "M", ctx.ownerId);
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    expect(sse.of("livestate").some((e) => e.data["reset"] && e.data["paged"])).toBe(true);
    const blobs: string[] = [];
    for await (const k of t.services.blobs.list(`files/${fileId}/live/`)) blobs.push(k.split("/").pop()!);
    expect(blobs.sort()).toEqual(["head.yjs.gz", "index.json.gz", `page-${Buffer.from("lib").toString("base64url")}.yjs.gz`, `page-${Buffer.from("other").toString("base64url")}.yjs.gz`, `page-${Buffer.from("screen").toString("base64url")}.yjs.gz`].sort());
    const doc = (await t.services.live.document(fileId)).doc;
    expect(doc.nodes["o"]!.name).toBe("ungespeichert");
    expect(await t.services.live.dirty(fileId)).toBe(true);
    // erneut laden (Neustart) wandelt nicht noch einmal um, Stand bleibt
    expect(canon((await restarted().document(fileId)).doc)).toEqual(canon(doc));
    // Rückweg: Schalter aus → wieder ein Y.Doc, Änderung bleibt
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: false });
    expect((await t.services.live.document(fileId)).doc.nodes["o"]!.name).toBe("ungespeichert");
    const left: string[] = [];
    for await (const k of t.services.blobs.list(`files/${fileId}/live/`)) left.push(k);
    expect(left).toEqual([]);
    sse.close();
  });

  it("alter /sync: Gesamtsicht liefert die ganze Datei, Änderungen landen in Kopf und Seiten; früherer Aufbau → 409", async () => {
    const fileId = await createFile();
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    const p = await pagedClient(ctx.owner, fileId, "N", ["other"]);
    const old = new Y.Doc();
    const res = await ctx.owner.req("GET", `/api/files/${fileId}/sync`);
    Y.applyUpdate(old, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload);
    expect(canon(fromYDoc(old))).toEqual(canon((await t.services.live.document(fileId)).doc));
    const sv = Y.encodeStateVector(old);
    setNodeFields(old, "o", { name: "vom alten Client" });
    expect((await ctx.owner.post(`/api/files/${fileId}/sync`, { update: encodeUpdate(Y.encodeStateAsUpdate(old, sv)) })).json()).toEqual({ applied: true });
    await p.pullAll();
    expect(p.doc().nodes["o"]!.name).toBe("vom alten Client");
    // seitenweiser Client ändert → alter Client bekommt es über /sync
    setNodeFields(p.work, "o", { name: "vom neuen Client" });
    await p.push();
    const r2 = await ctx.owner.req("GET", `/api/files/${fileId}/sync?sv=${encodeURIComponent(encodeUpdate(Y.encodeStateVector(old)))}`);
    Y.applyUpdate(old, r2.headers["content-encoding"] === "gzip" ? gunzipSync(r2.rawPayload) : r2.rawPayload);
    expect(fromYDoc(old).nodes["o"]!.name).toBe("vom neuen Client");
    // Neustart: Gesamtsicht neu aufgebaut, alter Zustandsvektor passt nicht mehr
    const l2 = restarted();
    await expect(l2.sync({ user: { id: ctx.ownerId }, via: "ui" } as never, fileId, Y.encodeStateVector(old))).rejects.toMatchObject({ statusCode: 409 });
  });

  it("seitenübergreifend: Ebene verschieben atomar, späte Änderung eines anderen Clients folgt, Rückgängig", async () => {
    const fileId = await createFile();
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    const stale = await pagedClient(ctx.owner, fileId, "S", ["screen"]);
    const r = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "move", from: "screen", to: "other", items: [{ id: "g" }] });
    expect(r.statusCode, r.body).toBe(200);
    const op = r.json() as { opId: string; label: string; pages: string[] };
    expect(op.label).toBe("Verschieben auf Seite „Weitere“");
    let doc = (await t.services.live.document(fileId)).doc;
    expect(doc.nodes["g"]!.parentId).toBe("other");
    // gleichzeitige Änderung an g auf der alten Seite (Client hat die Verschiebung noch nicht) → wird weitergeleitet
    setNodeFields(stale.work, "g", { name: "spät" });
    await stale.push();
    doc = (await t.services.live.document(fileId)).doc;
    expect(doc.nodes["g"]).toMatchObject({ parentId: "other", name: "spät" });
    // alles in einer Transaktion: beide Seiten haben Updates
    const rows = await t.services.db.query<{ doc_id: string }>("select distinct doc_id from live_updates where file_id = $1", [fileId]);
    expect(new Set(rows.map((x) => x.doc_id))).toEqual(new Set(["page:screen", "page:other", "head"]));
    // Rückgängig
    expect((await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: op.opId })).statusCode).toBe(200);
    doc = (await t.services.live.document(fileId)).doc;
    expect(doc.nodes["g"]).toMatchObject({ parentId: "screen", name: "spät" });
    expect((await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: op.opId })).statusCode).toBe(409);
    // gleichzeitig zwei Vorgänge: nacheinander abgearbeitet, Stand gültig
    const [m1, m2] = await Promise.all([
      ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "move", from: "screen", to: "other", items: [{ id: "f" }] }),
      ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "move", from: "screen", to: "lib", items: [{ id: "f" }] }),
    ]);
    expect([m1.statusCode, m2.statusCode].sort()).toEqual([200, 409]);
    doc = (await t.services.live.document(fileId)).doc;
    expect(["other", "lib"]).toContain(doc.nodes["f"]!.parentId);
    expect(doc.nodes["inst"]!.parentId).toBe("f");
    // ungültig: Seite gibt es nicht
    expect((await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "move", from: "screen", to: "nix", items: [{ id: "g" }] })).statusCode).toBe(404);
  });

  it("Seite duplizieren (Instanzen behalten Original), löschen und wiederherstellen", async () => {
    const fileId = await createFile();
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    const dup = (await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "duplicate-page", pageId: "screen" })).json() as { pageId: string; opId: string };
    let doc = (await t.services.live.document(fileId)).doc;
    const pages = Object.values(doc.nodes).filter((n) => n.type === "page").sort((x, y) => (x.position < y.position ? -1 : 1)).map((n) => n.name);
    expect(pages).toEqual(["Bibliothek", "Bildschirm", "Bildschirm (Kopie)", "Weitere"]);
    const copyInst = Object.values(doc.nodes).find((n) => n.type === "instance" && n.id !== "inst")!;
    expect(copyInst.component!.componentId).toBe("comp");
    const info = (await ctx.owner.get(`/api/files/${fileId}/live/info`)).json() as { pages: { id: string; nodes: number }[] };
    expect(info.pages.find((p) => p.id === dup.pageId)!.nodes).toBe(3);
    const del = (await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "delete-page", pageId: "other" })).json() as { opId: string };
    doc = (await t.services.live.document(fileId)).doc;
    expect(doc.nodes["other"]).toBeUndefined();
    expect(doc.nodes["o"]).toBeUndefined();
    await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: del.opId });
    doc = (await t.services.live.document(fileId)).doc;
    expect(doc.nodes["o"]!.parentId).toBe("other");
    // Neustart: wiederhergestellte und duplizierte Seite sind da
    const again = (await restarted().document(fileId)).doc;
    expect(canon(again)).toEqual(canon(doc));
  });

  it("Nachziehen über Seiten: Komponente ändern → Instanz auf ungeladener Seite folgt, Hüllen-Hinweis an Abonnenten", async () => {
    const fileId = await createFile();
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    const l2 = t.services.live;
    await l2.unload(fileId); // wie nach einem Neustart: keine Seite geladen
    {
      const sse = fakeSse(t, fileId, "W", ctx.ownerId);
      const watcher = await pagedClient(ctx.owner, fileId, "W", ["screen"]);
      // Seite „screen“ aus dem Speicher: Nachziehen muss sie laden
      const lib = await pagedClient(ctx.owner, fileId, "L", ["lib"]);
      setNodeFields(lib.work, "comp", { fills: red });
      await lib.push();
      await l2.settle(fileId);
      expect(sse.of("yclosure").some((e) => e.data["pageId"] === "screen")).toBe(true);
      const doc = (await l2.document(fileId)).doc;
      expect(doc.nodes["inst"]!.fills).toEqual(red);
      await watcher.pullAll();
      expect(watcher.doc().nodes["inst"]!.fills).toEqual(red);
      sse.close();
    }
  });

  it("Änderungssätze (propose_changes) schreiben nur Kopf und betroffene Seiten", async () => {
    const fileId = await createFile();
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    const r = await t.services.changeSets.proposeApplied({ user: { id: ctx.ownerId }, via: "mcp" } as never, fileId, {
      title: "Test", ops: [{ op: "update", id: "o", props: { name: "per MCP" } }, { op: "create", parent: "o", type: "rectangle", props: { name: "Neu" } }] as never,
    });
    expect(r.changeSet.status).toBe("applied");
    const doc = (await t.services.live.document(fileId)).doc;
    expect(doc.nodes["o"]!.name).toBe("per MCP");
    expect(Object.values(doc.nodes).some((n) => n.name === "Neu" && n.parentId === "o")).toBe(true);
    const rows = await t.services.db.query<{ doc_id: string }>("select distinct doc_id from live_updates where file_id = $1", [fileId]);
    expect(rows.map((x) => x.doc_id).sort()).toEqual(["page:other"]);
    // keine Gesamtsicht nötig
    expect(t.services.live.stats().files.find((f) => f.fileId === fileId)?.paged?.full).toBe(false);
  });

  it("leere Seiten: laden, Hülle, abgleichen", async () => {
    const d = sample();
    delete d.nodes["o"];
    const fileId = await createFile(d);
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    const c = await pagedClient(ctx.owner, fileId, "E", ["other"]);
    expect((await ctx.owner.get(`/api/files/${fileId}/closure/other`)).statusCode).toBe(200);
    expect(c.doc().nodes["other"]).toBeDefined();
    // neue leere Seite per Änderungssatz, danach im Browser öffnen
    const r = await t.services.changeSets.proposeApplied({ user: { id: ctx.ownerId }, via: "mcp" } as never, fileId, { title: "S", ops: [{ op: "page", ref: "p", name: "Entwürfe" }] as never });
    const pid = (r.plan.created[0] as Node).id;
    const c2 = await pagedClient(ctx.owner, fileId, "E2", [pid]);
    expect(c2.doc().nodes[pid]!.name).toBe("Entwürfe");
  });

  it("neue Datei aus Moqli (global eingeschaltet): Seite anlegen, Bearbeiten öffnen", async () => {
    const t2 = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "on" } });
    try {
      const c2 = await setup(t2.app);
      const f = (await c2.owner.post(`/api/projects/${c2.projectId}/files/new`, { name: "Neu" })).json() as { id: string; pages: { id: string }[] };
      const r = await c2.owner.post("/api/q/propose_changes", { fileId: f.id, title: "S", apply: true, screenshot: false, ops: [{ op: "page", ref: "s0", name: "Entwürfe" }] });
      expect(r.statusCode, r.body).toBe(200);
      const info = (await c2.owner.get(`/api/files/${f.id}/live/info`)).json();
      expect(info.pages.map((p: { name: string }) => p.name)).toEqual(["Seite 1", "Entwürfe"]);
      const c = await pagedClient(c2.owner, f.id, "N", [f.pages[0]!.id]);
      expect(Object.values(c.doc().nodes).filter((n) => n.type === "page")).toHaveLength(2);
    } finally { await t2.close(); }
  });

  it("Änderungssatz legt eine neue Seite samt Inhalt an (neues Seiten-Doc), Stand übersteht den Neustart", async () => {
    const fileId = await createFile();
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    const r = await t.services.changeSets.proposeApplied({ user: { id: ctx.ownerId }, via: "mcp" } as never, fileId, {
      title: "Neu", ops: [{ op: "page", ref: "p", name: "Neue Seite" }, { op: "create", ref: "x", type: "frame", parent: "$p", props: { name: "Inhalt", width: 10, height: 10 } }] as never,
    });
    expect(r.changeSet.status).toBe("applied");
    const doc = (await t.services.live.document(fileId)).doc;
    const page = Object.values(doc.nodes).find((n) => n.name === "Neue Seite")!;
    expect(Object.values(doc.nodes).find((n) => n.name === "Inhalt")!.parentId).toBe(page.id);
    expect(canon((await restarted().document(fileId)).doc)).toEqual(canon(doc));
    // Gesamtsicht ebenso (alter Abgleich)
    const snap = fromYDoc((await t.services.live.snapshot(fileId)).ydoc);
    expect(snap.nodes[Object.values(doc.nodes).find((n) => n.name === "Inhalt")!.id]).toBeDefined();
  });

  it("Änderungssatz an einer Komponente: Instanzen auf anderen Seiten ziehen nach", async () => {
    const fileId = await createFile();
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    await t.services.changeSets.proposeApplied({ user: { id: ctx.ownerId }, via: "mcp" } as never, fileId, {
      title: "Rot", ops: [{ op: "update", id: "comp", props: { fill: "#ff0000" } }] as never,
    });
    await t.services.live.settle(fileId);
    const doc = (await t.services.live.document(fileId)).doc;
    expect(doc.nodes["comp"]!.fills).toHaveLength(1);
    expect(doc.nodes["inst"]!.fills).toEqual(doc.nodes["comp"]!.fills);
  });

  it("Speicherbudget: nicht abonnierte Seiten und die Gesamtsicht werden verdrängt, Stand bleibt", async () => {
    const fileId = await createFile();
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    const l = restarted({ budgetBytes: 1 });
    const p = { user: { id: ctx.ownerId }, via: "ui" } as never;
    const before = canon((await l.document(fileId)).doc);
    // ohne Verbindungen darf alles gehen; mit Verbindung bleiben Kopf und abonnierte Seiten
    const sse = fakeSse(t, fileId, "Z", ctx.ownerId);
    await l.subscribe(p, fileId, "Z", ["head", "page:screen"]);
    // Seite als Y.Doc laden (weder Abgleich – ruhende Seiten, Strang G – noch Hülle – Strang T – laden sie noch)
    await l.closure(p, fileId, "screen");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const li = l as any;
    await li.serial(fileId, async () => li.pageEntry(await li.openPaged(fileId), "screen"));
    expect((await l.syncDoc(p, fileId, "page:screen")).update.length).toBeGreaterThan(2);
    await new Promise((r) => setTimeout(r, 5));
    const st = l.stats().files.find((f) => f.fileId === fileId)!;
    expect(st.paged!.pages).toBe(1);
    expect(canon((await l.document(fileId)).doc)).toEqual(before);
    sse.close();
  });
});
