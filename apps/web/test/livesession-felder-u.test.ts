/**
 * Strang U: Felder von Hüllenknoten (Komponenten nicht geladener Seiten) setzt der Server über `/live/ops` „set-fields“,
 * ohne dass der Browser die Seite lädt. Die Änderung erscheint sofort (Überlagerung) und kommt über die Hülle zurück;
 * „Übertragen“ (Instanz + Hauptkomponente in einer Transaktion) ist ein Rückgängig-Schritt; Fehlschlag setzt die Anzeige
 * zurück. Der Server ist ein Nachbau im Speicher (fetch).
 */
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ComponentUsageIndex, decodeUpdate, fromYDoc, nodesMap, pageClosureOf, readPageNodes, readYNode, setNodeFields, splitToPageDocs, updateNodes, Y,
  type MoqliDocument, type Node, type NodeId,
} from "@moqli/model";
import { LiveSession, LOCAL } from "../src/livesync.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const red = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"];

function sample(): MoqliDocument {
  const nodes: Record<NodeId, Node> = {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek", internal: true }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf" }),
    cr: node("cr", "rectangle", "comp", "a"),
    cb: node("cb", "frame", "comp", "b"),
    f: node("f", "frame", "screen", "a"),
    inst: node("inst", "instance", "f", "a", { opacity: 0.5, component: { componentId: "comp", overrides: [] } }),
  };
  return { modelVersion: 1, name: "U", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {}, nodes };
}

/** Server im Speicher: Kopf + Seiten-Docs, Abgleich je Doc, Hülle, „set-fields“ samt Rückgängig */
function fakeServer() {
  const p = splitToPageDocs(sample());
  const docs = new Map<string, Y.Doc>([["head", p.head], ...[...p.pages].map(([id, d]) => [`page:${id}`, d] as [string, Y.Doc])]);
  const requests: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  const ops = new Map<string, { id: string; fields: Record<string, unknown> }[]>();
  let failNext = false;
  let n = 0;
  const pages = [...p.pages.keys()].map((id) => ({ id, name: nodesMap(p.head).get(id)!.get("name") as string, internal: !!nodesMap(p.head).get(id)!.get("internal"), nodes: nodesMap(p.pages.get(id)!).size }));
  const pageDocOf = (id: string) => [...p.pages.values()].find((d) => nodesMap(d).has(id));
  const apply = (list: { id: string; fields: Record<string, unknown> }[]) => {
    const inverse: { id: string; fields: Record<string, unknown> }[] = [];
    for (const c of list) {
      const d = pageDocOf(c.id)!;
      const cur = readYNode(nodesMap(d).get(c.id)!) as unknown as Record<string, unknown>;
      inverse.push({ id: c.id, fields: Object.fromEntries(Object.keys(c.fields).map((k) => [k, cur[k]])) });
      setNodeFields(d, c.id, c.fields as Partial<Node>, "server");
    }
    const opId = `op${++n}`;
    ops.set(opId, inverse);
    return { opId, label: "Änderung", pages: ["lib"] };
  };
  const closure = (pageId: NodeId) => {
    const index = ComponentUsageIndex.fromPageDocs(p.pages);
    const read = (pg: NodeId) => { const d = p.pages.get(pg); return d ? { nodes: readPageNodes(d), paths: d.getMap<string>("paths").toJSON() as Record<string, string> } : undefined; };
    return pageClosureOf({ headDoc: fromYDoc(p.head), index, read, pageId });
  };
  const fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input, "http://moqli.test");
    const path = decodeURIComponent(url.pathname);
    requests.push(`${init.method ?? "GET"} ${path}${url.search}`);
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    let m: RegExpExecArray | null;
    if (path.endsWith("/live/info")) return json({ paged: 1, baseVersion: 1, changed: false, pages });
    if (path.endsWith("/live/subscribe")) return json({ ok: true });
    if (path.endsWith("/live/ops")) {
      const b = JSON.parse(String(init.body)) as { op: string; opId?: string; nodes?: { id: string; set?: Record<string, unknown>; unset?: string[] }[] };
      bodies.push(b);
      if (failNext) { failNext = false; return json({ error: "Server nicht erreichbar" }, 500); }
      if (b.op === "undo") return json(apply(ops.get(b.opId!)!));
      return json(apply(b.nodes!.map((x) => ({ id: x.id, fields: { ...x.set, ...Object.fromEntries((x.unset ?? []).map((k) => [k, undefined])) } }))));
    }
    if ((m = /\/closure\/(.+)$/.exec(path))) return json(closure(m[1]!));
    if ((m = /\/sync\/(.+)$/.exec(path))) {
      const d = docs.get(m[1]!)!;
      if ((init.method ?? "GET") === "GET") {
        const sv = url.searchParams.get("sv");
        return new Response(Y.encodeStateAsUpdate(d, sv ? decodeUpdate(sv) : undefined), { status: 200, headers: { "x-moqli-base-version": "1", "x-moqli-changed": "0" } });
      }
      const body = init.body instanceof ArrayBuffer ? gunzipSync(new Uint8Array(init.body)) : decodeUpdate((JSON.parse(String(init.body)) as { update: string }).update);
      Y.applyUpdate(d, body, "client");
      return json({ applied: true });
    }
    return new Response("nicht gefunden", { status: 404 });
  };
  return { docs, requests, bodies, fetch, fail: () => { failNext = true; }, pageRequests: (pg: string) => requests.filter((r) => r.startsWith(`GET /api/files/U/sync/page:${pg}`)).length };
}

let server: ReturnType<typeof fakeServer>;
const realFetch = globalThis.fetch;
beforeEach(() => {
  server = fakeServer();
  (globalThis as { fetch: unknown }).fetch = server.fetch;
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
});
afterEach(() => {
  (globalThis as { fetch: unknown }).fetch = realFetch;
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

async function until(cond: () => boolean, ms = 2000) {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error("Zeitüberschreitung"); await new Promise((r) => setTimeout(r, 5)); }
}
const libField = (id: string, k: string) => nodesMap(server.docs.get("page:lib")!).get(id)!.get(k);

describe("LiveSession seitenweise: Felder der Hülle setzt der Server (Strang U)", () => {
  it("Feld einer Hüllenkomponente: sofort sichtbar, Server setzt es, Seite bleibt ungeladen; Rückgängig/Wiederholen", async () => {
    const s = await LiveSession.open("U", "A", { pageId: "screen" });
    const events: string[] = [];
    s.onServerEdit = (e) => events.push(`${e.phase}:${e.name}:${e.joined}`);
    s.onPageEdit = (e) => events.push(`seite:${e.phase}`);
    s.ydoc.transact(() => updateNodes(s.ydoc, { comp: { fills: red } }, LOCAL), LOCAL);
    // sofort in der Überlagerung, nicht im Arbeits-Doc
    expect(s.mirror.doc.nodes["comp"]?.fills).toEqual(red);
    expect(s.ydoc.getMap("nodes").has("comp")).toBe(false);
    expect(s.pending).toBe(true);
    await until(() => events.length > 0);
    expect(events).toEqual(["saved:Bibliothek:false"]);
    expect(libField("comp", "fills")).toEqual(red);
    expect(server.pageRequests("lib")).toBe(0);
    expect(s.loadedPages()).toEqual(["screen"]);
    expect(s.undo.undoStack.length).toBe(1);
    expect(s.mirror.doc.nodes["comp"]?.fills).toEqual(red);
    // Rückgängig: Server setzt zurück, Hülle kommt neu
    s.undo.undo();
    await until(() => (libField("comp", "fills") as unknown[]).length === 0 && s.mirror.doc.nodes["comp"]?.fills.length === 0);
    s.undo.redo();
    await until(() => (libField("comp", "fills") as unknown[]).length === 1 && s.mirror.doc.nodes["comp"]?.fills.length === 1);
    expect(server.bodies.map((b) => b["op"])).toEqual(["set-fields", "undo", "undo"]);
    expect(server.pageRequests("lib")).toBe(0);
    s.destroy();
  });

  it("„Übertragen“: Instanz (eigene Seite) und Hauptkomponente (Server) sind ein Rückgängig-Schritt", async () => {
    const s = await LiveSession.open("U", "A", { pageId: "screen" });
    const events: string[] = [];
    s.onServerEdit = (e) => events.push(`${e.phase}:${e.joined}`);
    s.undo.stopCapturing();
    s.ydoc.transact(() => updateNodes(s.ydoc, { inst: { opacity: 1 }, comp: { opacity: 0.5 } }, LOCAL), LOCAL);
    s.undo.stopCapturing();
    expect(s.undo.undoStack.length).toBe(1);
    await until(() => events.length > 0);
    expect(events).toEqual(["saved:true"]);
    expect(libField("comp", "opacity")).toBe(0.5);
    await s.flush();
    expect(nodesMap(server.docs.get("page:screen")!).get("inst")!.get("opacity")).toBe(1);
    // ein Schritt nimmt beides zurück
    s.undo.undo();
    expect(s.undo.undoStack.length).toBe(0);
    expect(s.mirror.doc.nodes["inst"]?.opacity).toBe(0.5);
    await until(() => libField("comp", "opacity") === 1);
    await s.flush();
    expect(nodesMap(server.docs.get("page:screen")!).get("inst")!.get("opacity")).toBe(0.5);
    // Wiederholen ebenso
    s.undo.redo();
    expect(s.mirror.doc.nodes["inst"]?.opacity).toBe(1);
    await until(() => libField("comp", "opacity") === 0.5);
    expect(server.pageRequests("lib")).toBe(0);
    s.destroy();
  });

  it("Strang AA: Kind der Hüllenkomponente umhängen und anordnen setzt der Server, ohne die Seite zu laden", async () => {
    const s = await LiveSession.open("U", "A", { pageId: "screen" });
    const events: string[] = [];
    s.onServerEdit = (e) => events.push(`${e.phase}:${e.name}`);
    s.onPageEdit = (e) => events.push(`seite:${e.phase}`);
    s.ydoc.transact(() => updateNodes(s.ydoc, { cr: { parentId: "cb", position: "c" } }, LOCAL), LOCAL);
    expect(s.mirror.doc.nodes["cr"]?.parentId).toBe("cb");
    await until(() => events.length > 0);
    expect(events).toEqual(["saved:Bibliothek"]);
    expect(libField("cr", "parentId")).toBe("cb");
    expect(server.bodies[0]).toMatchObject({ op: "set-fields", nodes: [{ id: "cr", set: { parentId: "cb", position: "c" } }] });
    expect(server.pageRequests("lib")).toBe(0);
    s.undo.undo();
    await until(() => libField("cr", "parentId") === "comp" && s.mirror.doc.nodes["cr"]?.parentId === "comp");
    // Elternknoten auf einer anderen Seite: weiter über das Laden der Seite
    s.ydoc.transact(() => updateNodes(s.ydoc, { cr: { parentId: "f" } }, LOCAL), LOCAL);
    await until(() => events.includes("seite:loading"));
    expect(server.bodies.filter((b) => b["op"] === "set-fields").length).toBe(1);
    s.destroy();
  });

  it("Fehlschlag: Anzeige zurück, Meldung, kein Rückgängig-Schritt", async () => {
    const s = await LiveSession.open("U", "A", { pageId: "screen" });
    const events: string[] = [];
    s.onServerEdit = (e) => events.push(`${e.phase}:${e.message ?? ""}`);
    server.fail();
    s.ydoc.transact(() => updateNodes(s.ydoc, { comp: { fills: red } }, LOCAL), LOCAL);
    expect(s.mirror.doc.nodes["comp"]?.fills).toEqual(red);
    await until(() => events.length > 0);
    expect(events[0]).toBe("failed:Änderung auf der Seite „Bibliothek“ ließ sich nicht speichern: Server nicht erreichbar");
    expect(s.mirror.doc.nodes["comp"]?.fills).toEqual([]);
    expect(s.undo.undoStack.length).toBe(0);
    expect(s.pending).toBe(false);
    s.destroy();
  });

  it("schnelle Folge (Regler): zusammengefasst, ein Rückgängig-Schritt; Pfade neuer Werte werden mitgeschickt", async () => {
    const s = await LiveSession.open("U", "A", { pageId: "screen" });
    s.ydoc.getMap<string>("paths").set("pz", "M0 0L1 1");
    for (const o of [0.9, 0.8, 0.7, 0.6]) s.ydoc.transact(() => updateNodes(s.ydoc, { cr: { opacity: o } }, LOCAL), LOCAL);
    s.ydoc.transact(() => updateNodes(s.ydoc, { cr: { derived: { fillGeometry: [{ pathId: "pz", windingRule: "nonzero" }] } } as Partial<Node> }, LOCAL), LOCAL);
    expect(s.mirror.doc.nodes["cr"]?.opacity).toBe(0.6);
    await until(() => !s.pending);
    const sets = server.bodies.filter((b) => b["op"] === "set-fields");
    expect(sets.length).toBeLessThanOrEqual(2);
    expect(libField("cr", "opacity")).toBe(0.6);
    expect(sets.some((b) => (b["paths"] as Record<string, string> | undefined)?.["pz"] === "M0 0L1 1")).toBe(true);
    expect(s.undo.undoStack.length).toBe(1);
    s.undo.undo();
    await until(() => libField("cr", "opacity") === 1);
    s.destroy();
  });
});
