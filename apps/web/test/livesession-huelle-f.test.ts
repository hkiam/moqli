/**
 * Strang F (ADR 0007 Option F) in der Live-Sitzung des Browsers: Hülle als einfache Objekte (nicht im Arbeits-Doc),
 * Seite einer Hüllenkomponente erst beim ersten Bearbeiten als Y.Doc laden und die Änderung danach anwenden, Komponente
 * zum Einfügen über die Hülle statt über ihre ganze Seite, verlassene Seiten ohne eigene Bearbeitung freigeben,
 * Schalter `moqli.huelle=ydoc` für das bisherige Verhalten. Der Server ist ein Nachbau im Speicher (fetch).
 */
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ComponentUsageIndex, decodeUpdate, fromYDoc, nodesMap, pageClosureOf, readPageNodes, splitToPageDocs, updateNodes, Y,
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
function fakeServer() {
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

describe("LiveSession seitenweise: Hülle als einfache Objekte (Strang F)", () => {
  it("Hülle liegt nicht im Arbeits-Doc, der Spiegel zeigt sie; Bibliotheksseite bleibt ungeladen", async () => {
    const s = await LiveSession.open("F", "A", { pageId: "screen" });
    expect(s.lightPages).toBe(true);
    expect(s.loadedPages()).toEqual(["screen"]);
    expect(s.ydoc.getMap("nodes").has("comp")).toBe(false);
    expect(s.mirror.doc.nodes["comp"]?.name).toBe("Knopf");
    expect(s.mirror.doc.nodes["cr"]).toBeDefined();
    expect(s.isReadOnly("comp")).toBe(true);
    expect(server.pageRequests("lib")).toBe(0);
    s.destroy();
  });

  it("Typ einer Ebene der Hülle ändern (Struktur): Seite wird erst jetzt geladen, Änderung danach angewendet und rückgängig machbar", async () => {
    // Felder allein setzt seit Strang U der Server (livesession-felder-u.test.ts), Umhängen und Anordnen innerhalb der
    // Seite seit Strang AA ebenso; Typwechsel (und neue Ebenen) brauchen weiter die Seite
    const s = await LiveSession.open("F", "A", { pageId: "screen" });
    const events: string[] = [];
    s.onPageEdit = (e) => events.push(`${e.phase}:${e.name}`);
    const rejected: string[] = [];
    s.onReject = (ids) => rejected.push(...ids);
    s.ydoc.transact(() => updateNodes(s.ydoc, { cr: { type: "ellipse" } }, LOCAL), LOCAL);
    // sofort: zurückgenommen, Seite lädt
    expect(s.mirror.doc.nodes["cr"]?.type).toBe("rectangle");
    await until(() => events.includes("ready:Bibliothek"));
    expect(events).toEqual(["loading:Bibliothek", "ready:Bibliothek"]);
    expect(rejected).toEqual([]);
    expect(s.loadedPages().sort()).toEqual(["lib", "screen"]);
    expect(s.isReadOnly("cr")).toBe(false);
    expect(s.mirror.doc.nodes["cr"]?.type).toBe("ellipse");
    await s.flush();
    expect(nodesMap(server.docs.get("page:lib")!).get("cr")!.get("type")).toBe("ellipse");
    expect(server.subscribed()).toContain("page:lib");
    // Rückgängig je Seite: nimmt die Änderung auf der Bibliotheksseite zurück
    s.undo.undo();
    expect(s.mirror.doc.nodes["cr"]?.type).toBe("rectangle");
    await s.flush();
    expect(nodesMap(server.docs.get("page:lib")!).get("cr")!.get("type")).toBe("rectangle");
    s.destroy();
  });

  it("Komponente zum Einfügen kommt über die Hülle (?with=), nicht über ihre Seite", async () => {
    const s = await LiveSession.open("F", "A", { pageId: "screen" });
    expect(s.mirror.doc.nodes["spare"]).toBeUndefined();
    await s.loadNodes("screen", ["spare"], "lib");
    expect(s.mirror.doc.nodes["spare"]?.name).toBe("Reserve");
    expect(s.isReadOnly("spare")).toBe(true);
    expect(server.pageRequests("lib")).toBe(0);
    expect(server.requests.some((r) => r.includes("/closure/screen?with=spare"))).toBe(true);
    // beim Neuladen der Hülle (yclosure) bleibt sie dabei
    s.reloadClosure("screen");
    await until(() => server.requests.filter((r) => r.includes("?with=spare")).length >= 2);
    await new Promise((r) => setTimeout(r, 10));
    expect(s.mirror.doc.nodes["spare"]?.name).toBe("Reserve");
    s.destroy();
  });

  it("verlassene Seiten ohne eigene Bearbeitung werden über dem Budget freigegeben, bearbeitete bleiben", async () => {
    store.set("moqli.seitenbudget", "10");
    const s = await LiveSession.open("F", "A", { pageId: "screen" });
    await s.showPage("play");
    expect(s.loadedPages().sort()).toEqual(["play", "screen"]); // Bildschirm hat 2 Ebenen (≤ 10)
    expect(s.mirror.doc.nodes["p3"]).toBeDefined();
    // zurück: die Spielwiese (30 Ebenen) passt nicht ins Budget
    await s.showPage("screen");
    expect(s.loadedPages()).toEqual(["screen"]);
    expect(s.mirror.doc.nodes["p3"]).toBeUndefined();
    expect(server.subscribed()).toEqual(["head", "page:screen"]);
    // Hülle der aktuellen Seite bleibt
    expect(s.mirror.doc.nodes["comp"]?.name).toBe("Knopf");
    // wieder hin, dort bearbeiten, zurück: bleibt (eigene Schritte)
    await s.showPage("play");
    s.ydoc.transact(() => updateNodes(s.ydoc, { p3: { name: "bearbeitet" } }, LOCAL), LOCAL);
    await s.showPage("screen");
    expect(s.loadedPages().sort()).toEqual(["play", "screen"]);
    await s.flush();
    expect(nodesMap(server.docs.get("page:play")!).get("p3")!.get("name")).toBe("bearbeitet");
    s.destroy();
  });

  it("Schalter moqli.huelle=ydoc: Hülle im Arbeits-Doc, Bearbeiten der Hülle wird abgelehnt, Seiten bleiben", async () => {
    store.set("moqli.huelle", "ydoc");
    store.set("moqli.seitenbudget", "0");
    const s = await LiveSession.open("F", "A", { pageId: "screen" });
    expect(s.lightPages).toBe(false);
    expect(s.ydoc.getMap("nodes").has("comp")).toBe(true);
    const rejected: string[] = [];
    s.onReject = (ids, why) => rejected.push(`${why}:${ids.join(",")}`);
    s.ydoc.transact(() => updateNodes(s.ydoc, { comp: { fills: red } }, LOCAL), LOCAL);
    expect(rejected).toEqual(["readonly:comp"]);
    expect(s.loadedPages()).toEqual(["screen"]);
    // Komponente zum Einfügen: ganze Seite wie bisher
    await s.loadNodes("screen", ["spare"], "lib");
    expect(s.loadedPages().sort()).toEqual(["lib", "screen"]);
    await s.showPage("play");
    await s.showPage("screen");
    expect(s.loadedPages().sort()).toEqual(["lib", "play", "screen"]);
    s.destroy();
  });

  it("Fremde Änderung an der Komponente kommt über die neu geladene Hülle an", async () => {
    const s = await LiveSession.open("F", "A", { pageId: "screen" });
    const before = s.mirror.doc.nodes["comp"];
    updateNodes(server.docs.get("page:lib")!, { comp: { name: "Knopf neu" } }, "other");
    s.reloadClosure("screen");
    await until(() => s.mirror.doc.nodes["comp"]?.name === "Knopf neu");
    expect(s.mirror.doc.nodes["comp"]).not.toBe(before);
    // unveränderte Hüllenknoten behalten ihr Objekt
    const cr = s.mirror.doc.nodes["cr"];
    s.reloadClosure("screen");
    await new Promise((r) => setTimeout(r, 20));
    expect(s.mirror.doc.nodes["cr"]).toBe(cr);
    s.destroy();
  });
});
