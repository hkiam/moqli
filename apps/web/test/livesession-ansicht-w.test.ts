/**
 * Strang W in der Live-Sitzung des Browsers: Die gezeigte Seite kommt als einfache Objekte (`/live/view`), ihr Seiten-Doc
 * erst zum Bearbeiten (`prepareEdit` bzw. erste Änderung, die bis dahin zurückgehalten wird); fremde Änderungen an der
 * angesehenen Seite hängen sie an; Schalter `moqli.ansicht=ydoc` und älterer Server ohne `/live/view` wie bisher.
 * Der Server ist ein Nachbau im Speicher (fetch), wie in livesession-huelle-f.test.ts.
 */
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ComponentUsageIndex, decodeUpdate, encodeUpdate, fromYDoc, insertNodes, nodesMap, pageClosureOf, readPageNodes, splitToPageDocs, updateNodes, Y,
  type MoqliDocument, type Node, type NodeId,
} from "@moqli/model";
import { LiveSession, LOCAL } from "../src/livesync.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const red = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"];

/** Bibliothek (benutzte und unbenutzte Komponente), Bildschirm mit Instanz, große Seite „Spielwiese“ */
function sample(): MoqliDocument {
  const nodes: Record<NodeId, Node> = {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek", internal: true }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    play: node("play", "page", "d", "c", { name: "Spielwiese" }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf" }),
    cr: node("cr", "rectangle", "comp", "a"),
    spare: node("spare", "component", "lib", "b", { name: "Reserve" }),
    f: node("f", "frame", "screen", "a"),
    inst: node("inst", "instance", "f", "a", { component: { componentId: "comp", overrides: [] } }),
  };
  for (let i = 0; i < 30; i++) nodes[`p${i}`] = node(`p${i}`, "rectangle", "play", `a${String(i).padStart(3, "0")}`);
  return { modelVersion: 1, name: "F", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {}, nodes };
}

/** Server im Speicher: Kopf + Seiten-Docs, Abgleich je Doc, Hülle (mit ?with=), Abo */
function fakeServer(views = true) {
  const p = splitToPageDocs(sample());
  const docs = new Map<string, Y.Doc>([["head", p.head], ...[...p.pages].map(([id, d]) => [`page:${id}`, d] as [string, Y.Doc])]);
  const requests: string[] = [];
  let subscribed: string[] = [];
  const pages = [...p.pages.keys()].map((id) => ({ id, name: nodesMap(p.head).get(id)!.get("name") as string, internal: !!nodesMap(p.head).get(id)!.get("internal"), nodes: nodesMap(p.pages.get(id)!).size }));
  const closure = (pageId: NodeId, extra: NodeId[]) => {
    const index = ComponentUsageIndex.fromPageDocs(p.pages);
    const read = (pg: NodeId) => { const d = p.pages.get(pg); return d ? { nodes: readPageNodes(d), paths: d.getMap<string>("paths").toJSON() as Record<string, string> } : undefined; };
    return pageClosureOf({ headDoc: fromYDoc(p.head), index, read, pageId, extraRoots: extra });
  };
  const fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input, "http://moqli.test");
    const path = decodeURIComponent(url.pathname);
    requests.push(`${init.method ?? "GET"} ${path}${url.search}`);
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
    let m: RegExpExecArray | null;
    if (path.endsWith("/live/info")) return json({ paged: 1, baseVersion: 1, changed: false, pages });
    if (path.endsWith("/live/subscribe")) { subscribed = (JSON.parse(String(init.body)) as { docs: string[] }).docs; return json({ ok: true }); }
    if ((m = /\/live\/view\/(.+)$/.exec(path))) {
      if (!views) return new Response(JSON.stringify({ error: "Not Found" }), { status: 404, headers: { "content-type": "application/json" } });
      const d = p.pages.get(m[1]!)!;
      return json({ modelVersion: 9, name: "", rootId: "d", nodes: readPageNodes(d), paths: d.getMap<string>("paths").toJSON() });
    }
    if ((m = /\/closure\/(.+)$/.exec(path))) return json(closure(m[1]!, (url.searchParams.get("with") ?? "").split(",").filter(Boolean)));
    if ((m = /\/sync\/(.+)$/.exec(path))) {
      const d = docs.get(m[1]!)!;
      if ((init.method ?? "GET") === "GET") {
        const sv = url.searchParams.get("sv");
        const u = Y.encodeStateAsUpdate(d, sv ? decodeUpdate(sv) : undefined);
        return new Response(u, { status: 200, headers: { "x-moqli-base-version": "1", "x-moqli-changed": "0" } });
      }
      const body = init.body instanceof ArrayBuffer ? gunzipSync(new Uint8Array(init.body)) : decodeUpdate((JSON.parse(String(init.body)) as { update: string }).update);
      Y.applyUpdate(d, body, "client");
      return json({ applied: true });
    }
    return new Response("nicht gefunden", { status: 404 });
  };
  return { p, docs, requests, fetch, subscribed: () => subscribed, pageRequests: (pg: string) => requests.filter((r) => r.startsWith(`GET /api/files/F/sync/page:${pg}`)).length };
}

const store = new Map<string, string>();
let server: ReturnType<typeof fakeServer>;
const realFetch = globalThis.fetch;
beforeEach(() => {
  server = fakeServer();
  store.clear();
  (globalThis as { fetch: unknown }).fetch = server.fetch;
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
});
afterEach(() => {
  (globalThis as { fetch: unknown }).fetch = realFetch;
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

/** warten, bis eine Bedingung gilt (Laden und Senden laufen asynchron) */
async function until(cond: () => boolean, ms = 2000) {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error("Zeitüberschreitung"); await new Promise((r) => setTimeout(r, 5)); }
}

describe("LiveSession seitenweise: angesehene Seite als einfache Objekte (Strang W)", () => {
  it("Seite wird angesehen ohne Seiten-Doc; Ebenen bearbeitbar, Abo schließt sie ein", async () => {
    const s = await LiveSession.open("F", "A", { pageId: "screen" });
    expect(s.lightView).toBe(true);
    expect(server.pageRequests("screen")).toBe(0);
    expect(s.hasPage("screen")).toBe(true);
    expect(s.isAttached("screen")).toBe(false);
    expect(s.loadedPages()).toEqual(["screen"]);
    expect(s.ydoc.getMap("nodes").has("f")).toBe(false);
    expect(s.mirror.doc.nodes["f"]?.type).toBe("frame");
    expect(s.mirror.doc.nodes["comp"]?.name).toBe("Knopf");
    expect(s.isReadOnly("f")).toBe(false);
    expect(s.isReadOnly("comp")).toBe(true);
    expect(server.subscribed()).toEqual(["head", "page:screen"]);
    s.destroy();
  });

  it("prepareEdit hängt das Seiten-Doc an, ohne dass der Spiegel Knoten als geändert meldet", async () => {
    const s = await LiveSession.open("F", "A", { pageId: "screen" });
    const f = s.mirror.doc.nodes["f"];
    const doc = s.mirror.doc;
    let gemeldet = 0;
    s.mirror.subscribe((_d, c) => { gemeldet += c.size; });
    await s.prepareEdit();
    expect(server.pageRequests("screen")).toBe(1);
    expect(s.isAttached("screen")).toBe(true);
    expect(s.ydoc.getMap("nodes").has("f")).toBe(true);
    expect(s.mirror.doc.nodes["f"]).toEqual(f);
    expect(gemeldet).toBe(0);
    expect(s.mirror.doc).toBe(doc);
    expect(s.stats.attachMs.at(-1)?.deferred).toBe(false);
    s.destroy();
  });

  it("erste Änderung vor dem Anhängen: sofort sichtbar, danach gespeichert, ein Rückgängig-Schritt", async () => {
    const s = await LiveSession.open("F", "A", { pageId: "screen" });
    s.ydoc.transact(() => updateNodes(s.ydoc, { f: { name: "Neu" } }, LOCAL), LOCAL);
    s.ydoc.transact(() => insertNodes(s.ydoc, [node("r", "rectangle", "f", "z")], LOCAL), LOCAL);
    expect(s.mirror.doc.nodes["f"]?.name).toBe("Neu");
    expect(s.mirror.doc.nodes["r"]?.parentId).toBe("f");
    expect(s.state).toBe("saving");
    expect(s.pending).toBe(true);
    await until(() => s.isAttached("screen"));
    await s.flush();
    const pg = nodesMap(server.docs.get("page:screen")!);
    expect(pg.get("f")!.get("name")).toBe("Neu");
    expect(pg.has("r")).toBe(true);
    expect(s.stats.attachMs.at(-1)?.deferred).toBe(true);
    s.undo.undo();
    await s.flush();
    expect(pg.get("f")!.get("name")).toBe("f");
    expect(pg.has("r")).toBe(false);
    s.destroy();
  });

  it("Rückgängig vor dem Anhängen wartet, bis die Änderung in ihrem Seiten-Doc steht", async () => {
    const s = await LiveSession.open("F", "A", { pageId: "screen" });
    s.ydoc.transact(() => updateNodes(s.ydoc, { f: { name: "Neu" } }, LOCAL), LOCAL);
    s.undo.undo();
    await until(() => s.isAttached("screen"));
    await until(() => s.mirror.doc.nodes["f"]?.name === "f");
    await s.flush();
    expect(nodesMap(server.docs.get("page:screen")!).get("f")!.get("name")).toBe("f");
    s.destroy();
  });

  it("fremde Änderung an der angesehenen Seite hängt sie an und zeigt die Änderung", async () => {
    const s = await LiveSession.open("F", "A", { pageId: "screen" });
    const d = server.docs.get("page:screen")!;
    const sv = Y.encodeStateVector(d);
    updateNodes(d, { f: { name: "Von B" } }, "other");
    s.applyDoc("page:screen", encodeUpdate(Y.encodeStateAsUpdate(d, sv)), "B");
    await until(() => s.isAttached("screen"));
    expect(s.mirror.doc.nodes["f"]?.name).toBe("Von B");
    s.destroy();
  });

  it("Seitenwechsel: verlassene Ansicht über dem Budget wird freigegeben, neue Seite wieder als Ansicht", async () => {
    store.set("moqli.seitenbudget", "0");
    const s = await LiveSession.open("F", "A", { pageId: "screen" });
    await s.showPage("play");
    expect(s.loadedPages()).toEqual(["play"]);
    expect(s.isAttached("play")).toBe(false);
    expect(s.mirror.doc.nodes["f"]).toBeUndefined();
    expect(s.mirror.doc.nodes["p3"]).toBeDefined();
    expect(server.subscribed()).toEqual(["head", "page:play"]);
    expect(server.pageRequests("play")).toBe(0);
    s.destroy();
  });

  it("Schalter moqli.ansicht=ydoc bzw. Server ohne /live/view: Seite gleich mit Seiten-Doc", async () => {
    store.set("moqli.ansicht", "ydoc");
    const a = await LiveSession.open("F", "A", { pageId: "screen" });
    expect(a.lightView).toBe(false);
    expect(a.isAttached("screen")).toBe(true);
    a.destroy();
    store.delete("moqli.ansicht");
    server = fakeServer(false);
    (globalThis as { fetch: unknown }).fetch = server.fetch;
    const b = await LiveSession.open("F", "A", { pageId: "screen" });
    expect(b.isAttached("screen")).toBe(true);
    expect(server.pageRequests("screen")).toBe(1);
    b.destroy();
  });
});
