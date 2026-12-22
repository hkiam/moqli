/**
 * Kompaktes Knotenformat als Standard (Strang Z, ADR 0007 angenommen): Schalter-Standard, Umstellen bestehender
 * seitenweiser Live-Stände beim Laden, **veraltete Updates offener Tabs** (Stand von vor dem Wechsel) werden über den
 * Vorstand übersetzt statt still verloren, deren Abgleich bekommt 409 „format-changed“, eigener Seed je Wechsel,
 * Umstellen einer Datei über die Verwaltung.
 */
import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc, isCompactDoc, MODEL_VERSION, nodesMap, PageDocBridge, setNodeFields, Y, type MoqliDocument, type Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { LiveDocs } from "../src/livedoc.ts";
import { FORMAT_CHANGED_CODE, isStaleUpdate } from "../src/liveformat.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const red = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"];
const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Wechsel", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"),
    screen: node("screen", "page", "d", "a", { name: "Bildschirm" }),
    other: node("other", "page", "d", "b", { name: "Weitere" }),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    g: node("g", "frame", "screen", "b", { opacity: 0.5 }),
    h: node("h", "rectangle", "f", "a"),
    o: node("o", "frame", "other", "a"),
  },
});

type Srv = LiveDocs;

describe("Kompaktes Format als Standard (Strang Z)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let P: never;

  const createFile = async (doc = sample()) => {
    const fileId = randomUUID();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Wechsel", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: 7, pages: 2, variables: 0, images: 0 },
      pages: [{ id: "screen", name: "Bildschirm", internal: false, nodeCount: 3 }, { id: "other", name: "Weitere", internal: false, nodeCount: 1 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
    await t.services.db.query("update files set page_docs = true where id = $1", [fileId]);
    return fileId;
  };
  /** LiveDocs über derselben Datenbank und Ablage (wie ein Neustart) */
  const server = (compactPages?: boolean) => new LiveDocs({
    sql: t.services.db, blobs: t.services.blobs, files: t.services.files, access: t.services.access, hub: t.services.hub, pageDocs: "auto",
    ...(compactPages === undefined ? {} : { compactPages }),
  });
  /** Tab wie der Browser (Kopf + Seiten hinter der Brücke); Server je Aufruf wählbar (Neustart dazwischen) */
  async function tab(l: Srv, fileId: string, clientId: string, pages: string[], formats = { compact: true }) {
    const docs = new Map<string, Y.Doc>();
    const outbox = new Map<string, Uint8Array[]>();
    const pull = async (srv: Srv, docId: string) => {
      let d = docs.get(docId);
      const fresh = !d;
      if (!d) { d = new Y.Doc(); docs.set(docId, d); }
      const r = await srv.syncDoc(P, fileId, docId as never, Y.encodeStateVector(d), formats);
      Y.applyUpdate(d, r.update, "remote");
      if (fresh) d.on("update", (u: Uint8Array, origin: unknown) => { if (origin !== "remote") { const a = outbox.get(docId) ?? []; a.push(u); outbox.set(docId, a); } });
      return d;
    };
    const head = await pull(l, "head");
    const work = new Y.Doc();
    const bridge = new PageDocBridge(work, head, { mode: "client" });
    for (const p of pages) bridge.addPage(p, await pull(l, `page:${p}`));
    const push = async (srv: Srv) => {
      for (const docId of ["head", ...[...outbox.keys()].filter((k) => k !== "head")]) {
        const us = outbox.get(docId);
        if (!us?.length) continue;
        await srv.pushDoc(P, fileId, docId as never, Y.mergeUpdates(us.splice(0)), clientId, formats);
      }
    };
    return { docs, work, push, pull: (srv: Srv, docId: string) => pull(srv, docId) };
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
  const headClients = async (l: Srv, fileId: string) => {
    const d = new Y.Doc();
    Y.applyUpdate(d, (await l.syncDoc(P, fileId, "head" as never, undefined, { compact: true })).update);
    return new Set(Y.decodeStateVector(Y.encodeStateVector(d)).keys());
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
    P = { user: { id: ctx.ownerId }, via: "ui" } as never;
  });
  afterAll(async () => { await t.close(); });

  it("Schalter: ohne Angabe an, MOQLI_COMPACT_PAGES=0 aus", () => {
    expect(loadConfig({}).memory.compactPages).toBeUndefined();
    expect(loadConfig({ MOQLI_COMPACT_PAGES: "0" }).memory.compactPages).toBe(false);
    expect(loadConfig({ MOQLI_COMPACT_PAGES: "1" }).memory.compactPages).toBe(true);
    expect(loadConfig({ MOQLI_COMPACT_PAGES: "aus" }).memory.compactPages).toBe(false);
  });

  it("alter Tab: Änderungen von vor dem Formatwechsel werden übersetzt, sein Abgleich bekommt 409, Neuladen zeigt alles", async () => {
    const fileId = await createFile();
    const events = sse(fileId);
    // 1. Datei im bisherigen Format, ein Tab arbeitet und sendet erst nach dem Wechsel (z. B. nach einem Neustart)
    const l0 = server(false);
    const old = await tab(l0, fileId, "ALT", ["screen", "other"]);
    expect(isCompactDoc(old.docs.get("page:screen")!)).toBe(false);
    setNodeFields(old.work, "f", { name: "Rahmen neu", fills: red });
    setNodeFields(old.work, "g", { opacity: 1 });
    setNodeFields(old.work, "o", { visible: false });
    setNodeFields(old.work, "screen", { name: "Bildschirm neu" });
    old.work.transact(() => {
      nodesMap(old.work).set("neu", new Y.Map(Object.entries(node("neu", "rectangle", "f", "b", { name: "Neu" }))));
      nodesMap(old.work).delete("h");
    });
    // 2. Neustart mit dem neuen Standard → umgestellt, Vorstand aufgehoben, offene Tabs bekommen reset + format
    const l1 = server(true);
    expect(await l1.info(P, fileId)).toMatchObject({ paged: 1, compactPages: 1 });
    expect(events.some((e) => e.event === "livestate" && e.data["reset"] && e.data["format"] === "compact1")).toBe(true);
    // 3. der Tab sendet seine Änderungen vom alten Stand: werden übersetzt statt verloren
    await old.push(l1);
    await l1.settle(fileId);
    const doc = (await l1.document(fileId)).doc;
    expect(doc.nodes["f"]).toMatchObject({ name: "Rahmen neu", fills: [{ type: "solid" }] });
    expect(doc.nodes["g"]!.opacity).toBe(1);
    expect(doc.nodes["o"]!.visible).toBe(false);
    expect(doc.nodes["screen"]!.name).toBe("Bildschirm neu");
    expect(doc.nodes["neu"]).toMatchObject({ name: "Neu", parentId: "f" });
    expect(doc.nodes["h"]).toBeUndefined();
    // 4. Abgleich des alten Tabs: 409 mit verständlicher Meldung (nicht mischen)
    await expect(old.pull(l1, "page:screen")).rejects.toMatchObject({ statusCode: 409, code: FORMAT_CHANGED_CODE, message: expect.stringContaining("neues Speicherformat") });
    // 5. weitere Änderung desselben Tabs – auch nach einem weiteren Neustart (Vorstand fortgeschrieben und abgelegt)
    setNodeFields(old.work, "f", { name: "Rahmen zweimal" });
    const l1b = server(true);
    await old.push(l1b);
    expect((await l1b.document(fileId)).doc.nodes["f"]!.name).toBe("Rahmen zweimal");
    // 6. frischer Tab sieht alles, kompakt, und kann weiterarbeiten
    const fresh = await tab(l1b, fileId, "NEU", ["screen"]);
    expect(isCompactDoc(fresh.docs.get("page:screen")!)).toBe(true);
    expect(fromYDoc(fresh.work).nodes["neu"]).toMatchObject({ name: "Neu" });
    setNodeFields(fresh.work, "neu", { opacity: 0.25 });
    await fresh.push(l1b);
    expect((await l1b.document(fileId)).doc.nodes["neu"]!.opacity).toBe(0.25);
    // ein aktueller Tab ist nie „veraltet“
    expect(isStaleUpdate(fresh.docs.get("page:screen")!, Y.encodeStateAsUpdate(fresh.docs.get("page:screen")!))).toBe(false);
  });

  it("älterer Client ohne Formatkennung: Änderungen vom alten Stand werden übernommen, danach 409 „neu laden“", async () => {
    const fileId = await createFile();
    const old = await tab(server(false), fileId, "ALT", ["screen"], { compact: false });
    setNodeFields(old.work, "g", { name: "vom alten Client" });
    const l1 = server(true);
    await old.push(l1);
    expect((await l1.document(fileId)).doc.nodes["g"]!.name).toBe("vom alten Client");
    await expect(l1.syncDoc(P, fileId, "page:screen" as never, undefined, { compact: false })).rejects.toMatchObject({ statusCode: 409, code: FORMAT_CHANGED_CODE });
    // nicht veraltet, aber kompakt: weiterhin 409
    await expect(l1.pushDoc(P, fileId, "page:screen" as never, Y.encodeStateAsUpdate(new Y.Doc()), "X", { compact: false })).rejects.toMatchObject({ statusCode: 409, code: FORMAT_CHANGED_CODE });
  });

  it("eigener Seed je Wechsel: hin, zurück, wieder hin ergibt jedes Mal andere Client-IDs; Verwaltung stellt einzeln um", async () => {
    const fileId = await createFile();
    const l = server(true);
    expect(await l.info(P, fileId)).toMatchObject({ compactPages: 1 });
    const k1 = await headClients(l, fileId);
    expect(await l.convertFormat(fileId, false)).toEqual({ paged: true, compactPages: false });
    const v1 = await headClients(l, fileId);
    // Änderung dazwischen
    const c = await tab(l, fileId, "C", ["other"]);
    setNodeFields(c.work, "o", { name: "zwischendurch" });
    await c.push(l);
    expect(await l.convertFormat(fileId, true)).toEqual({ paged: true, compactPages: true });
    const k2 = await headClients(l, fileId);
    const disjoint = (a: Set<number>, b: Set<number>) => ![...a].some((x) => b.has(x));
    expect(disjoint(k1, v1) && disjoint(v1, k2) && disjoint(k1, k2)).toBe(true);
    expect((await l.document(fileId)).doc.nodes["o"]!.name).toBe("zwischendurch");
    // bis zum nächsten Laden bleibt es beim umgestellten Format, danach gilt der Schalter
    await l.unload(fileId);
    expect((await l.info(P, fileId)).compactPages).toBe(1);
  });
});
