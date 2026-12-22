/**
 * Kompakte Seiten-Docs im Server (Strang R, ADR 0007 – angenommen, Standard seit Strang Z; Schalter MOQLI_COMPACT_PAGES
 * bzw. Option `compactPages`): Aufteilen im kompakten Format, Abgleich und Konvergenz zweier Clients über die Brücke,
 * Schutz älterer Clients (409), Umwandlung bestehender seitenweiser Live-Stände hin und zurück samt ungespeicherter
 * Änderungen, Festschreiben.
 */
import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  fromYDoc, isCompactDoc, MODEL_VERSION, nodesMap, PageDocBridge, setNodeFields, Y,
  type MoqliDocument, type Node,
} from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { LiveDocs } from "../src/livedoc.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Kompakt", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek" }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    other: node("other", "page", "d", "c", { name: "Weitere" }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf", size: { x: 40, y: 20 } }),
    cr: node("cr", "rectangle", "comp", "a", { fills: [{ type: "solid", color: { r: 0, g: 0, b: 1, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"] }),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    inst: node("inst", "instance", "f", "a", { size: { x: 40, y: 20 }, component: { componentId: "comp", overrides: [] } }),
    g: node("g", "frame", "screen", "b", { opacity: 0.5 }),
    o: node("o", "frame", "other", "a"),
  },
});
const canon = (d: unknown) => JSON.parse(JSON.stringify(d, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)));

describe("Kompakte Seiten-Docs im Server (Strang R)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let P: never;

  const createFile = async (doc = sample()) => {
    const fileId = randomUUID();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Kompakt", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: 10, pages: 3, variables: 0, images: 0 },
      pages: [{ id: "lib", name: "Bibliothek", internal: false, nodeCount: 2 }, { id: "screen", name: "Bildschirm", internal: false, nodeCount: 3 }, { id: "other", name: "Weitere", internal: false, nodeCount: 1 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
    await t.services.db.query("update files set page_docs = true where id = $1", [fileId]);
    return fileId;
  };
  /** LiveDocs über derselben Datenbank und Ablage (wie ein Neustart), Schalter wählbar */
  const server = (compactPages: boolean) => new LiveDocs({
    sql: t.services.db, blobs: t.services.blobs, files: t.services.files, access: t.services.access, hub: t.services.hub, pageDocs: "auto", compactPages,
  });
  /** Client wie der Browser (Kopf + Seiten hinter der Brücke), direkt gegen LiveDocs */
  async function client(l: LiveDocs, fileId: string, clientId: string, pages: string[]) {
    const docs = new Map<string, Y.Doc>();
    const outbox = new Map<string, Uint8Array[]>();
    const pull = async (docId: string) => {
      let d = docs.get(docId);
      const fresh = !d;
      if (!d) { d = new Y.Doc(); docs.set(docId, d); }
      const r = await l.syncDoc(P, fileId, docId as never, Y.encodeStateVector(d), { compact: true });
      Y.applyUpdate(d, r.update, "remote");
      if (fresh) d.on("update", (u: Uint8Array, origin: unknown) => { if (origin !== "remote") { const a = outbox.get(docId) ?? []; a.push(u); outbox.set(docId, a); } });
      return d;
    };
    const head = await pull("head");
    const work = new Y.Doc();
    const bridge = new PageDocBridge(work, head, { mode: "client" });
    for (const p of pages) bridge.addPage(p, await pull(`page:${p}`));
    const push = async () => {
      for (const [docId, us] of outbox) {
        if (!us.length) continue;
        await l.pushDoc(P, fileId, docId as never, Y.mergeUpdates(us.splice(0)), clientId, { compact: true });
      }
    };
    const pullAll = async () => { for (const id of docs.keys()) await pull(id); };
    return { docs, work, push, pullAll };
  }
  function sse(fileId: string) {
    const events: { event: string; data: Record<string, unknown> }[] = [];
    const res = {
      writeHead() { return res; },
      write(s: string) { const m = /^event: (\S+)\ndata: (.*)\n\n$/s.exec(s); if (m) events.push({ event: m[1]!, data: JSON.parse(m[2]!) as Record<string, unknown> }); return true; },
      end() {}, on() { return res; },
    };
    t.services.hub.connect(fileId, `S${randomUUID()}`, { id: ctx.ownerId, name: "T" }, res as unknown as ServerResponse);
    return events;
  }

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
    P = { user: { id: ctx.ownerId }, via: "ui" } as never;
  });
  afterAll(async () => { await t.close(); });

  it("Schalter an: Seiten-Docs kompakt, Kopf nicht; zwei Clients konvergieren; älterer Client bekommt 409", async () => {
    const fileId = await createFile();
    const l = server(true);
    expect(await l.info(P, fileId)).toMatchObject({ paged: 1, compactPages: 1 });
    const a = await client(l, fileId, "A", ["screen"]);
    const b = await client(l, fileId, "B", ["screen", "other"]);
    const page = a.docs.get("page:screen")!;
    expect(isCompactDoc(page)).toBe(true);
    expect(isCompactDoc(a.docs.get("head")!)).toBe(false);
    expect(nodesMap(page).get("f")!.has("id") || nodesMap(page).get("f")!.has("visible")).toBe(false);
    expect(canon(fromYDoc(a.work).nodes["f"])).toEqual(canon(sample().nodes["f"]));
    // gleichzeitig: verschiedene Felder desselben Knotens, Standardwert gegen Wert, verschiedene Knoten
    setNodeFields(a.work, "f", { name: "von A", opacity: 0.3 });
    setNodeFields(b.work, "f", { fills: [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"] });
    setNodeFields(a.work, "g", { opacity: 1 });
    setNodeFields(b.work, "g", { opacity: 0.8 });
    setNodeFields(b.work, "o", { visible: false });
    await a.push(); await b.push();
    await a.pullAll(); await b.pullAll();
    const fa = fromYDoc(a.work).nodes, fb = fromYDoc(b.work).nodes;
    expect(fa["f"]).toEqual(fb["f"]);
    expect(fa["f"]).toMatchObject({ name: "von A", opacity: 0.3, fills: [{ type: "solid" }] });
    expect(fa["g"]!.opacity).toBe(0.8);
    const server1 = (await l.document(fileId)).doc;
    expect(server1.nodes["f"]).toEqual(fa["f"]);
    expect(server1.nodes["o"]!.visible).toBe(false);
    // älterer Client (ohne x-moqli-formats): Seiten-Docs nicht, Kopf schon
    await expect(l.syncDoc(P, fileId, "page:screen" as never, undefined, { compact: false })).rejects.toMatchObject({ statusCode: 409 });
    await expect(l.pushDoc(P, fileId, "page:screen" as never, Y.encodeStateAsUpdate(new Y.Doc()), "X", { compact: false })).rejects.toMatchObject({ statusCode: 409 });
    expect((await l.syncDoc(P, fileId, "head" as never, undefined, { compact: false })).update.length).toBeGreaterThan(0);
    // neue Seite (Kopf) bekommt ein kompaktes Seiten-Doc
    setNodeFields(a.work, "d", { name: "Kompakt" });
    a.work.transact(() => { nodesMap(a.work).set("neu", new Y.Map(Object.entries(node("neu", "page", "d", "z")))); });
    await a.push();
    const neu = new Y.Doc();
    Y.applyUpdate(neu, (await l.syncDoc(P, fileId, "page:neu" as never, undefined, { compact: true })).update);
    expect(isCompactDoc(neu)).toBe(true);
  });

  it("Umwandlung hin und zurück: ungespeicherte Änderungen bleiben, Clients werden zurückgesetzt, Festschreiben gleich", async () => {
    const fileId = await createFile();
    const events = sse(fileId);
    // 1. bisheriges Format, Änderung ungespeichert
    const l0 = server(false);
    expect(await l0.info(P, fileId)).toMatchObject({ paged: 1 });
    expect((await l0.info(P, fileId)).compactPages).toBeUndefined();
    const c0 = await client(l0, fileId, "C0", ["screen", "other"]);
    expect(isCompactDoc(c0.docs.get("page:screen")!)).toBe(false);
    setNodeFields(c0.work, "o", { name: "ungespeichert", opacity: 0.4 });
    await c0.push();
    const before = canon((await l0.document(fileId)).doc);
    // 2. Neustart mit Schalter an → neu aufgeteilt, kompakt, Stand gleich
    const l1 = server(true);
    expect(await l1.info(P, fileId)).toMatchObject({ paged: 1, compactPages: 1, changed: true });
    expect(events.some((e) => e.event === "livestate" && e.data["reset"])).toBe(true);
    expect(canon((await l1.document(fileId)).doc)).toEqual(before);
    const c1 = await client(l1, fileId, "C1", ["screen", "other"]);
    expect(isCompactDoc(c1.docs.get("page:other")!)).toBe(true);
    expect(fromYDoc(c1.work).nodes["o"]).toMatchObject({ name: "ungespeichert", opacity: 0.4 });
    // Client mit dem Stand des alten Formats passt nicht mehr: anderer Seed → andere Client-IDs
    const oldIds = new Set(Y.decodeStateVector(Y.encodeStateVector(c0.docs.get("page:other")!)).keys());
    const newIds = new Set(Y.decodeStateVector(Y.encodeStateVector(c1.docs.get("page:other")!)).keys());
    expect([...oldIds].some((id) => newIds.has(id))).toBe(false);
    setNodeFields(c1.work, "g", { visible: false });
    await c1.push();
    // erneuter Neustart mit gleichem Schalter: keine weitere Umwandlung
    expect(canon((await server(true).document(fileId)).doc)).toEqual(canon((await l1.document(fileId)).doc));
    // 3. Rückweg: Schalter aus → bisheriges Format, beide Änderungen da
    const l2 = server(false);
    expect((await l2.info(P, fileId)).compactPages).toBeUndefined();
    const doc2 = (await l2.document(fileId)).doc;
    expect(doc2.nodes["o"]).toMatchObject({ name: "ungespeichert", opacity: 0.4 });
    expect(doc2.nodes["g"]!.visible).toBe(false);
    const c2 = await client(l2, fileId, "C2", ["screen"]);
    expect(isCompactDoc(c2.docs.get("page:screen")!)).toBe(false);
    expect(canon({ ...doc2, nodes: { ...doc2.nodes, g: { ...doc2.nodes["g"]!, visible: true } } })).toEqual(before);
    // Festschreiben aus dem kompakten Stand ergibt dieselbe Version wie aus dem bisherigen
    const l3 = server(true);
    const r = await l3.commit(P, fileId, (doc) => t.services.roundtrip.saveDocumentVersion(P, fileId, doc, "Kompakt"), true);
    expect(r.version).toBe(2);
    const saved = (await t.services.docs.load(fileId)).document;
    expect(saved.nodes["o"]).toMatchObject({ name: "ungespeichert", opacity: 0.4 });
    expect(saved.nodes["g"]!.visible).toBe(false);
    expect(canon(saved.nodes)).toEqual(canon(doc2.nodes));
  });
});
