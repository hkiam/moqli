/**
 * Review-Korrekturen der Synchronisierung im Browser (docs/19 „Stand Review-Korrekturen Browser-Sync“): Abo vor dem
 * Laden, keine freigegebene Ansicht während des Anhängens, eine Abo-Anfrage zur Zeit, ein Wiederholungs-Timer, Server-
 * Vorgänge erst nach den eigenen Änderungen, zurückgehaltene Änderungen (Ansicht als Vergleichsstand, verschobene
 * Ebenen, leere Änderung), Rückgängig bei nicht ladbarer Seite, gezieltes Abgleichen nach Rückgängig.
 * Der Server ist ein Nachbau im Speicher (fetch) mit anhaltbaren Anfragen.
 */
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ComponentUsageIndex, decodeUpdate, encodeUpdate, fromYDoc, moveNodesToPage, nodesMap, pageClosureOf, readPageNodes, readYNode, splitToPageDocs, updateNodes, Y,
  type MoqliDocument, type Node, type NodeId,
} from "@moqli/model";
import { LiveSession, LOCAL } from "../src/livesync.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

function sample(): MoqliDocument {
  const nodes: Record<NodeId, Node> = {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek", internal: true }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    play: node("play", "page", "d", "c", { name: "Spielwiese" }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf" }),
    cr: node("cr", "rectangle", "comp", "a"),
    f: node("f", "frame", "screen", "a"),
    g: node("g", "frame", "screen", "b"),
    inst: node("inst", "instance", "f", "a", { component: { componentId: "comp", overrides: [] } }),
  };
  for (let i = 0; i < 30; i++) nodes[`p${i}`] = node(`p${i}`, "rectangle", "play", `a${String(i).padStart(3, "0")}`);
  return { modelVersion: 1, name: "R", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {}, nodes };
}

type Hold = { match: RegExp; when: "before" | "after"; release: () => void; seen: boolean; gate: Promise<void> };

/** Server im Speicher: Kopf + Seiten-Docs, Abgleich je Doc, Ansicht, Hülle, Abo, Vorgänge; Anfragen lassen sich anhalten */
function fakeServer() {
  const p = splitToPageDocs(sample());
  const docs = new Map<string, Y.Doc>([["head", p.head], ...[...p.pages].map(([id, d]) => [`page:${id}`, d] as [string, Y.Doc])]);
  const requests: string[] = [];
  /** Reihenfolge, in der der Server Anfragen wirksam verarbeitet */
  const events: string[] = [];
  let subscribed: string[] = [];
  const holds: Hold[] = [];
  const failing: RegExp[] = [];
  let ops = 0;
  let opPages: string[] = ["lib"];
  const pages = [...p.pages.keys()].map((id) => ({ id, name: nodesMap(p.head).get(id)!.get("name") as string, internal: !!nodesMap(p.head).get(id)!.get("internal"), nodes: nodesMap(p.pages.get(id)!).size }));
  const closure = (pageId: NodeId) => {
    const index = ComponentUsageIndex.fromPageDocs(p.pages);
    const read = (pg: NodeId) => { const d = p.pages.get(pg); return d ? { nodes: readPageNodes(d), paths: d.getMap<string>("paths").toJSON() as Record<string, string> } : undefined; };
    return pageClosureOf({ headDoc: fromYDoc(p.head), index, read, pageId });
  };
  const wait = async (key: string, when: "before" | "after") => {
    const h = holds.find((x) => x.when === when && !x.seen && x.match.test(key));
    if (!h) return;
    h.seen = true;
    await h.gate;
  };
  const fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input, "http://moqli.test");
    const path = decodeURIComponent(url.pathname);
    const key = `${init.method ?? "GET"} ${path}`;
    requests.push(`${key}${url.search}`);
    await wait(key, "before");
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    if (failing.some((f) => f.test(key))) return json({ error: "Server nicht erreichbar" }, 500);
    let m: RegExpExecArray | null;
    if (path.endsWith("/live/info")) return json({ paged: 1, baseVersion: 1, changed: false, pages });
    if (path.endsWith("/live/subscribe")) {
      const list = (JSON.parse(String(init.body)) as { docs: string[] }).docs;
      await wait(key, "after");
      subscribed = list;
      events.push(`subscribe ${list.join(",")}`);
      return json({ ok: true });
    }
    if (path.endsWith("/live/ops")) {
      const b = JSON.parse(String(init.body)) as { op: string };
      events.push(`ops ${b.op}`);
      return json({ opId: `op${++ops}`, label: "Vorgang", pages: opPages });
    }
    if ((m = /\/live\/view\/(.+)$/.exec(path))) {
      const d = p.pages.get(m[1]!)!;
      const view = { modelVersion: 9, name: "", rootId: "d", nodes: readPageNodes(d), paths: d.getMap<string>("paths").toJSON() };
      await wait(key, "after");
      return json(view);
    }
    if ((m = /\/closure\/(.+)$/.exec(path))) return json(closure(m[1]!));
    if ((m = /\/sync\/(.+)$/.exec(path))) {
      const d = docs.get(m[1]!)!;
      if ((init.method ?? "GET") === "GET") {
        const sv = url.searchParams.get("sv");
        const u = Y.encodeStateAsUpdate(d, sv ? decodeUpdate(sv) : undefined);
        await wait(key, "after");
        return new Response(u, { status: 200, headers: { "x-moqli-base-version": "1", "x-moqli-changed": "0" } });
      }
      const body = init.body instanceof ArrayBuffer ? gunzipSync(new Uint8Array(init.body)) : decodeUpdate((JSON.parse(String(init.body)) as { update: string }).update);
      await wait(key, "after");
      Y.applyUpdate(d, body, "client");
      events.push(`sync ${m[1]}`);
      return json({ applied: true });
    }
    return new Response("nicht gefunden", { status: 404 });
  };
  /** nächste passende Anfrage anhalten – „before“: bevor der Server sie liest, „after“: Stand gelesen, Antwort steht aus */
  const hold = (match: RegExp, when: "before" | "after" = "before") => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const h: Hold = { match, when, release, seen: false, gate };
    holds.push(h);
    return h;
  };
  /** fremde Änderung an einem Doc des Servers; geht an den Client, wenn er das Doc abonniert hat (wie der Server) */
  const remote = (s: LiveSession, docId: string, change: (d: Y.Doc) => void) => {
    const d = docs.get(docId)!;
    const sv = Y.encodeStateVector(d);
    change(d);
    if (subscribed.includes(docId)) s.applyDoc(docId, encodeUpdate(Y.encodeStateAsUpdate(d, sv)), "B");
  };
  return {
    docs, requests, events, fetch, hold, remote, subscribed: () => subscribed,
    fail: (r: RegExp) => failing.push(r), heal: () => { failing.length = 0; },
    opPages: (l: string[]) => { opPages = l; },
    count: (r: RegExp) => requests.filter((x) => r.test(x)).length,
  };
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

async function until(cond: () => boolean, ms = 3000) {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error("Zeitüberschreitung"); await new Promise((r) => setTimeout(r, 5)); }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const field = (pg: string, id: string, k: string) => { const m = nodesMap(server.docs.get(`page:${pg}`)!).get(id); return m ? (readYNode(m) as unknown as Record<string, unknown>)[k] : undefined; };

describe("Abo der Seiten-Docs (Befunde 1, 2, 11)", () => {
  it("Seitenwechsel während des Anhängens: die angehängte Seite bleibt abonniert", async () => {
    store.set("moqli.seitenbudget", "0");
    const s = await LiveSession.open("R", "A", { pageId: "screen" });
    const h = server.hold(/^GET .*\/sync\/page:screen$/, "after");
    const attach = s.prepareEdit("screen");
    await until(() => h.seen);
    await s.showPage("play");
    h.release();
    await attach;
    await until(() => s.isAttached("screen"));
    await sleep(20);
    expect(server.subscribed()).toContain("page:screen");
    // fremde Änderung kommt an
    server.remote(s, "page:screen", (d) => updateNodes(d, { g: { name: "Von B" } }, "other"));
    expect(s.mirror.doc.nodes["g"]?.name).toBe("Von B");
    s.destroy();
  });

  it("Anhängen ohne Ansicht (Schalter moqli.ansicht=ydoc): erst abonnieren, dann laden – nichts geht verloren", async () => {
    store.set("moqli.ansicht", "ydoc");
    const s = await LiveSession.open("R", "A", { pageId: "screen" });
    const h = server.hold(/^GET .*\/sync\/page:play$/, "after");
    const shown = s.showPage("play");
    await until(() => h.seen);
    // der Stand ist gelesen, die Antwort unterwegs – jetzt ändert jemand anderes die Seite
    server.remote(s, "page:play", (d) => updateNodes(d, { p3: { name: "Von B" } }, "other"));
    h.release();
    await shown;
    expect(s.mirror.doc.nodes["p3"]?.name).toBe("Von B");
    s.destroy();
  });

  it("Ansicht lädt: fremde Änderung dazwischen hängt die Seite danach an", async () => {
    store.set("moqli.seitenbudget", "100000");
    const s = await LiveSession.open("R", "A", { pageId: "screen" });
    const h = server.hold(/^GET .*\/live\/view\/play$/, "after");
    const shown = s.showPage("play");
    await until(() => h.seen);
    // Ansicht ist gelesen, die Antwort unterwegs – jetzt ändert jemand anderes die Seite (schon abonniert)
    expect(server.subscribed()).toContain("page:play");
    server.remote(s, "page:play", (d) => updateNodes(d, { p3: { name: "Von B" } }, "other"));
    h.release();
    await shown;
    await until(() => s.mirror.doc.nodes["p3"]?.name === "Von B");
    expect(s.isAttached("play")).toBe(true);
    s.destroy();
  });

  it("zwei Seitenwechsel kurz nacheinander: eine Abo-Anfrage zur Zeit, die neueste Liste gewinnt", async () => {
    store.set("moqli.seitenbudget", "0");
    const s = await LiveSession.open("R", "A", { pageId: "screen" });
    const h = server.hold(/live\/subscribe/, "after");
    const a = s.showPage("play");
    await until(() => h.seen);
    const b = s.showPage("lib");
    await sleep(30);
    h.release();
    await Promise.all([a, b]);
    await sleep(30);
    expect(s.loadedPages()).toEqual(["lib"]);
    expect(server.subscribed()).toEqual(["head", "page:lib"]);
    s.destroy();
  });
});

describe("Senden (Befunde 3, 4, 5)", () => {
  it("Server-Vorgang erst, wenn die eigene Änderung angekommen ist", async () => {
    const s = await LiveSession.open("R", "A", { pageId: "screen" });
    await s.prepareEdit("screen");
    const h = server.hold(/^POST .*\/sync\/page:screen$/, "after");
    s.ydoc.transact(() => updateNodes(s.ydoc, { f: { name: "Neu" } }, LOCAL), LOCAL);
    const sent = s.flush();
    await until(() => h.seen);
    const op = s.crossPage({ op: "move", from: "screen", to: "play", items: [{ id: "f" }] });
    await sleep(20);
    h.release();
    await Promise.all([sent, op]);
    const i = server.events.indexOf("sync page:screen"), j = server.events.indexOf("ops move");
    expect(i).toBeGreaterThanOrEqual(0);
    expect(i).toBeLessThan(j);
    s.destroy();
  });

  it("Server-Vorgang wartet auch auf eine zurückgehaltene Änderung (Seite hängt noch an)", async () => {
    const s = await LiveSession.open("R", "A", { pageId: "screen" });
    const h = server.hold(/^GET .*\/sync\/page:screen$/, "before");
    s.ydoc.transact(() => updateNodes(s.ydoc, { g: { name: "Neu" } }, LOCAL), LOCAL);
    await until(() => h.seen);
    const op = s.crossPage({ op: "move", from: "screen", to: "play", items: [{ id: "f" }] });
    await sleep(20);
    expect(server.events).not.toContain("ops move");
    h.release();
    await op;
    expect(server.events.indexOf("sync page:screen")).toBeLessThan(server.events.indexOf("ops move"));
    expect(field("screen", "g", "name")).toBe("Neu");
    s.destroy();
  });

  it("Senden scheitert: Server-Vorgang unterbleibt mit Fehler, kein Dauerfeuer", async () => {
    const s = await LiveSession.open("R", "A", { pageId: "screen" });
    await s.prepareEdit("screen");
    server.fail(/^POST .*\/sync\//);
    s.ydoc.transact(() => updateNodes(s.ydoc, { f: { name: "Neu" } }, LOCAL), LOCAL);
    await expect(s.crossPage({ op: "move", from: "screen", to: "play", items: [{ id: "f" }] })).rejects.toThrow(/noch nicht beim Server/);
    expect(server.count(/^POST .*\/live\/ops/)).toBe(0);
    expect(server.count(/^POST .*\/sync\//)).toBeLessThanOrEqual(2);
    expect(s.state).toBe("offline");
    s.destroy();
  });

  it("wiederholte flush-Aufrufe bei Fehlern: ein einziger Wiederholungs-Timer", async () => {
    const s = await LiveSession.open("R", "A", { pageId: "screen" });
    await s.prepareEdit("screen");
    server.fail(/^POST .*\/sync\//);
    s.ydoc.transact(() => updateNodes(s.ydoc, { f: { name: "Neu" } }, LOCAL), LOCAL);
    for (let i = 0; i < 5; i++) await s.flush();
    const after = server.count(/^POST .*\/sync\//);
    expect(after).toBeLessThanOrEqual(5);
    await sleep(1600);
    expect(server.count(/^POST .*\/sync\//) - after).toBeLessThanOrEqual(1);
    // wieder erreichbar: der Timer bzw. das nächste flush bringt die Änderung an
    server.heal();
    await s.flush();
    expect(field("screen", "f", "name")).toBe("Neu");
    expect(s.state).toBe("synced");
    s.destroy();
  });

  it("zurückgehaltene Änderung, die nach dem Anhängen nichts mehr ändert: Zustand wird „gespeichert“", async () => {
    const s = await LiveSession.open("R", "A", { pageId: "screen" });
    const h = server.hold(/^GET .*\/sync\/page:screen$/, "before");
    s.ydoc.transact(() => updateNodes(s.ydoc, { f: { name: "Neu" } }, LOCAL), LOCAL);
    s.ydoc.transact(() => updateNodes(s.ydoc, { f: { name: "f" } }, LOCAL), LOCAL);
    expect(s.state).toBe("saving");
    h.release();
    await until(() => s.isAttached("screen"));
    await until(() => s.state === "synced", 1000);
    expect(s.pending).toBe(false);
    s.destroy();
  });
});

describe("Zurückgehaltene Änderungen an angesehenen Seiten (Befunde 6, 7, 8)", () => {
  it("Ebene inzwischen auf eine andere Seite verschoben: nicht zurückschreiben, als „crosspage“ melden", async () => {
    const s = await LiveSession.open("R", "A", { pageId: "screen" });
    const rejected: string[] = [];
    s.onReject = (ids, reason) => rejected.push(`${reason}:${ids.join(",")}`);
    // jemand anderes verschiebt g auf „Spielwiese“ (die Ansicht kennt das noch nicht)
    const src = server.docs.get("page:screen")!, dst = server.docs.get("page:play")!;
    moveNodesToPage(src, dst, [{ id: "g", parentId: "play", position: "z" }]);
    s.ydoc.transact(() => updateNodes(s.ydoc, { g: { name: "Lokal" } }, LOCAL), LOCAL);
    await until(() => s.isAttached("screen"));
    await s.flush();
    expect(nodesMap(src).get("g") && !src.getMap("moved").has("g")).toBe(false);
    expect(field("play", "g", "name")).toBe("g");
    expect(s.ydoc.getMap("nodes").has("g")).toBe(false);
    expect(rejected).toEqual(["crosspage:g"]);
    s.destroy();
  });

  it("Ansicht neu geholt, während eine Änderung zurückgehalten wird: fremde Felder bleiben erhalten", async () => {
    const s = await LiveSession.open("R", "A", { pageId: "screen" });
    const h = server.hold(/^GET .*\/sync\/page:screen$/, "before");
    s.ydoc.transact(() => updateNodes(s.ydoc, { f: { opacity: 0.3 } }, LOCAL), LOCAL);
    await until(() => h.seen);
    // jemand anderes benennt f um; die Ansicht wird neu geholt (z. B. nach Verbindungsabbruch)
    updateNodes(server.docs.get("page:screen")!, { f: { name: "Von B" } }, "other");
    await s.pull();
    h.release();
    await until(() => s.isAttached("screen"));
    await s.flush();
    expect(field("screen", "f", "opacity")).toBe(0.3);
    expect(field("screen", "f", "name")).toBe("Von B");
    s.destroy();
  });

  it("Rückgängig, wenn die Seite der zurückgehaltenen Änderung nicht lädt: kein älterer Schritt, Fehler gemeldet", async () => {
    const s = await LiveSession.open("R", "A", { pageId: "screen" });
    const errors: string[] = [];
    s.onUndoError = (e) => errors.push(e.message);
    s.onPageEdit = () => {};
    // älterer Schritt: Seitenname (Kopf)
    s.ydoc.transact(() => updateNodes(s.ydoc, { screen: { name: "Umbenannt" } }, LOCAL), LOCAL);
    s.undo.stopCapturing();
    await s.flush();
    server.fail(/^GET .*\/sync\/page:screen/);
    s.ydoc.transact(() => updateNodes(s.ydoc, { f: { name: "Neu" } }, LOCAL), LOCAL);
    s.undo.undo();
    await until(() => errors.length > 0);
    expect(errors[0]).toMatch(/Seite ließ sich nicht laden/);
    expect(s.mirror.doc.nodes["screen"]?.name).toBe("Umbenannt");
    s.destroy();
  });
});

describe("„Übertragen“, während die Instanz-Änderung zurückgehalten wird", () => {
  it("Instanz und Hauptkomponente bleiben ein Rückgängig-Schritt", async () => {
    const s = await LiveSession.open("R", "A", { pageId: "screen" });
    const h = server.hold(/^GET .*\/sync\/page:screen$/, "before");
    const red = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"];
    s.ydoc.transact(() => updateNodes(s.ydoc, { inst: { opacity: 0.5 }, comp: { fills: red } }, LOCAL), LOCAL);
    await until(() => h.seen);
    h.release();
    await until(() => server.events.includes("ops set-fields"));
    expect(field("screen", "inst", "opacity")).toBe(0.5);
    expect(s.undo.undoStack.length).toBe(1);
    s.undo.undo();
    await until(() => server.events.includes("ops undo"));
    await s.flush();
    expect(field("screen", "inst", "opacity")).toBe(1);
    s.destroy();
  });
});

describe("Rückgängig eines Server-Vorgangs (Befund 12)", () => {
  it("gleicht nur die betroffenen Seiten ab, nicht alle Ansichten", async () => {
    store.set("moqli.seitenbudget", "100000");
    const s = await LiveSession.open("R", "A", { pageId: "screen" });
    await s.showPage("play");
    expect(s.loadedPages().sort()).toEqual(["play", "screen"]);
    server.opPages(["lib"]);
    await s.crossPage({ op: "move-component", from: "lib", to: "lib", componentId: "comp" });
    const views = server.count(/\/live\/view\//);
    s.undo.undo();
    await until(() => server.events.includes("ops undo"));
    await sleep(30);
    expect(server.count(/\/live\/view\//)).toBe(views);
    s.destroy();
  });
});
