/**
 * Strang F (ADR 0007 Option F): Der Browser hält die Hülle als einfache Objekte und lädt die Seite einer Hüllenkomponente
 * erst beim ersten Bearbeiten als Y.Doc. Server-Seite: Hülle mit zusätzlichen Teilbäumen (`?with=`), Bearbeiten einer
 * Komponente über die Hülle eines zweiten Clients (Seite erst danach geladen) samt Nachziehen auf einer dritten Seite und
 * Hüllen-Hinweis an andere Clients.
 */
import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DocMirror, encodeUpdate, MODEL_VERSION, PageDocBridge, setMissingNodeSource, setNodeFields, Y,
  type MoqliDocument, type Node,
} from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { setup, testApp, type Client, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const red = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"];

/** Bibliotheksseite (benutzte und unbenutzte Komponente), Bildschirm und weitere Seite mit Instanzen */
const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Hülle", rootId: "d", paths: { p1: "M0 0L5 5" }, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek" }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    other: node("other", "page", "d", "c", { name: "Weitere" }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf", size: { x: 40, y: 20 } }),
    cr: node("cr", "rectangle", "comp", "a"),
    spare: node("spare", "component", "lib", "b", { name: "Reserve" }),
    sv: node("sv", "vector", "spare", "a", { derived: { fillGeometry: [{ pathId: "p1", windingRule: "nonzero" }] } }),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    inst: node("inst", "instance", "f", "a", { size: { x: 40, y: 20 }, component: { componentId: "comp", overrides: [] } }),
    o: node("o", "frame", "other", "a"),
    inst2: node("inst2", "instance", "o", "a", { size: { x: 40, y: 20 }, component: { componentId: "comp", overrides: [] } }),
  },
});

function fakeSse(t: TestApp, fileId: string, clientId: string, userId: string) {
  const events: { event: string; data: Record<string, unknown> }[] = [];
  const res = {
    writeHead() { return res; },
    write(s: string) {
      const m = /^event: (\S+)\ndata: (.*)\n\n$/s.exec(s);
      if (m) events.push({ event: m[1]!, data: JSON.parse(m[2]!) as Record<string, unknown> });
      return true;
    },
    end() {},
    on() { return res; },
  };
  t.services.hub.connect(fileId, clientId, { id: userId, name: "T" }, res as unknown as ServerResponse);
  return { of: (name: string) => events.filter((e) => e.event === name) };
}

/** Browser wie LiveSession (Strang F): Hülle als Überlagerung im Spiegel, Seiten erst beim Bearbeiten als Y.Doc */
async function browser(c: Client, fileId: string, clientId: string, page: string) {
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
  const attempts: Map<string, Partial<Node>>[] = [];
  let mirror: DocMirror | undefined;
  const bridge = new PageDocBridge(work, head, {
    mode: "client",
    onReject: (_ids, why, a) => { if (why === "readonly" && a) attempts.push(a); },
    closureOverlay: (up, rm) => mirror?.setOverlay(up, rm),
  });
  setMissingNodeSource(work, (id) => bridge.readOnlyNode(id));
  const subscribe = () => c.post(`/api/files/${fileId}/live/subscribe`, { clientId, docs: [...docs.keys()] });
  const closure = async (extra: string[] = []) => {
    const r = await c.get(`/api/files/${fileId}/closure/${page}${extra.length ? `?with=${extra.join(",")}` : ""}`);
    expect(r.statusCode, r.body).toBe(200);
    bridge.setClosure(r.json() as { nodes: Node[]; paths: Record<string, string> });
  };
  bridge.addPage(page, await pull(`page:${page}`));
  await closure();
  await subscribe();
  mirror = new DocMirror(work);
  mirror.setOverlay(bridge.closureNodes());
  const push = async () => {
    for (const [docId, us] of outbox) {
      if (!us.length) continue;
      const u = Y.mergeUpdates(us.splice(0));
      const r = await c.post(`/api/files/${fileId}/sync/${encodeURIComponent(docId)}`, { update: encodeUpdate(u), clientId });
      expect(r.statusCode, r.body).toBe(200);
    }
  };
  /** wie LiveSession.editOnPage: Seite als Y.Doc laden, abonnieren, versuchte Änderungen anwenden */
  const editOnPage = async (pg: string) => {
    bridge.addPage(pg, await pull(`page:${pg}`));
    await subscribe();
    const all = attempts.splice(0);
    work.transact(() => { for (const a of all) for (const [id, f] of a) setNodeFields(work, id, f, "local"); }, "local");
  };
  return { docs, work, bridge, mirror: () => mirror!, closure, push, pull, editOnPage, attempts };
}

describe("Strang F: Hülle als einfache Objekte, Seite erst beim Bearbeiten laden", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;

  const createFile = async () => {
    const fileId = randomUUID();
    const doc = sample();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Hülle", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: 12, pages: 3, variables: 0, images: 0 },
      pages: [{ id: "lib", name: "Bibliothek", internal: true, nodeCount: 4 }, { id: "screen", name: "Bildschirm", internal: false, nodeCount: 2 }, { id: "other", name: "Weitere", internal: false, nodeCount: 2 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
    await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    return fileId;
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
  });
  afterAll(async () => { await t.close(); });

  it("Hülle mit ?with=: unbenutzte Komponente einer anderen Seite samt Teilbaum und Pfaden, ohne ihre Seite zu abonnieren", async () => {
    const fileId = await createFile();
    const plain = (await ctx.owner.get(`/api/files/${fileId}/closure/screen`)).json() as { nodes: Node[]; paths: Record<string, string> };
    expect(plain.nodes.map((n) => n.id).sort()).toEqual(["comp", "cr"]);
    const more = (await ctx.owner.get(`/api/files/${fileId}/closure/screen?with=spare`)).json() as { nodes: Node[]; paths: Record<string, string> };
    expect(more.nodes.map((n) => n.id).sort()).toEqual(["comp", "cr", "spare", "sv"]);
    expect(more.paths["p1"]).toBe("M0 0L5 5");
    // unbekannte IDs schaden nicht, zu viele bzw. zu lange werden abgelehnt
    expect((await ctx.owner.get(`/api/files/${fileId}/closure/screen?with=gibtsnicht`)).json().nodes.map((n: Node) => n.id).sort()).toEqual(["comp", "cr"]);
    expect((await ctx.owner.get(`/api/files/${fileId}/closure/screen?with=${Array.from({ length: 201 }, (_, i) => `x${i}`).join(",")}`)).statusCode).toBe(400);
  });

  it("Browser: Hülle nicht im Arbeits-Doc; Komponente über die Hülle ändern lädt erst dann ihre Seite, Instanzen anderer Seiten folgen", async () => {
    const fileId = await createFile();
    const sse = fakeSse(t, fileId, "B", ctx.ownerId);
    const a = await browser(ctx.owner, fileId, "A", "screen");
    const b = await browser(ctx.owner, fileId, "B", "screen");
    expect(a.docs.has("page:lib")).toBe(false);
    expect(a.work.getMap("nodes").has("comp")).toBe(false);
    expect(a.mirror().doc.nodes["comp"]?.name).toBe("Knopf");
    // A ändert die Hauptkomponente (z. B. „Übertragen“): erst zurückgenommen, Seite noch nicht geladen
    setNodeFields(a.work, "comp", { fills: red }, "local");
    expect(a.mirror().doc.nodes["comp"]?.fills).toEqual([]);
    expect(a.attempts).toHaveLength(1);
    expect(a.docs.has("page:lib")).toBe(false);
    // jetzt die Seite laden und anwenden
    await a.editOnPage("lib");
    expect(a.docs.has("page:lib")).toBe(true);
    expect(a.mirror().doc.nodes["comp"]?.fills).toEqual(red);
    await a.push();
    await t.services.live.settle(fileId);
    const doc = (await t.services.live.document(fileId)).doc;
    expect(doc.nodes["comp"]!.fills).toEqual(red);
    // Instanz auf der nicht geladenen Seite „other“ folgt (Server) – und die auf „screen“ ebenso
    expect(doc.nodes["inst2"]!.fills).toEqual(red);
    expect(doc.nodes["inst"]!.fills).toEqual(red);
    // B (nur Bildschirm, Hülle als Objekte) bekommt den Hinweis, lädt die Hülle neu und sieht die neue Komponente
    expect(sse.of("yclosure").some((e) => e.data["pageId"] === "screen")).toBe(true);
    await b.closure();
    await b.pull("page:screen");
    expect(b.mirror().doc.nodes["comp"]?.fills).toEqual(red);
    expect(b.mirror().doc.nodes["inst"]?.fills).toEqual(red);
    expect(b.docs.has("page:lib")).toBe(false);
  });

  it("Browser: Komponente zum Einfügen kommt über die Hülle, Instanz auf der eigenen Seite bleibt nach dem Neuladen der Hülle sichtbar", async () => {
    const fileId = await createFile();
    const a = await browser(ctx.owner, fileId, "A", "screen");
    expect(a.mirror().doc.nodes["spare"]).toBeUndefined();
    await a.closure(["spare"]);
    expect(a.mirror().doc.nodes["spare"]?.name).toBe("Reserve");
    expect(a.mirror().doc.nodes["sv"]).toBeDefined();
    expect(a.docs.has("page:lib")).toBe(false);
    // Instanz einfügen (eigene Seite) und senden: danach gehört „spare“ auch ohne ?with= zur Hülle
    a.work.transact(() => {
      a.work.getMap("nodes").set("inst3", (() => { const m = new Y.Map<unknown>(); for (const [k, v] of Object.entries(node("inst3", "instance", "f", "b", { component: { componentId: "spare", overrides: [] } }))) m.set(k, v); return m; })());
    }, "local");
    await a.push();
    const plain = (await ctx.owner.get(`/api/files/${fileId}/closure/screen`)).json() as { nodes: Node[] };
    expect(plain.nodes.map((n) => n.id)).toContain("spare");
  });
});
