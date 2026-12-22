/**
 * Strang AH in der Live-Sitzung des Browsers: Zuschauer einer angesehenen Seite bekommen fremde Änderungen als
 * Knoten-Updates (`yview`) – ohne Seiten-Doc; Nummern je Seite erkennen schon enthaltene bzw. verpasste Updates; während
 * die Ansicht lädt, werden sie gesammelt. Angehängte Seiten ohne eigene Änderungen werden nach der Ruhezeit wieder zur
 * Ansicht (ohne Meldung im Spiegel, Abo ohne Lücke). Server im Speicher wie in livesession-ansicht-w.test.ts.
 */
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decodeUpdate, encodeUpdate, fromYDoc, nodesMap, readPageNodes, readYNode, setNodeField, splitToPageDocs, updateNodes, Y, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import { LiveSession, LOCAL, type ViewPatch } from "../src/livesync.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

function sample(): MoqliDocument {
  const nodes: Record<NodeId, Node> = {
    d: node("d", "document", null, "!"),
    screen: node("screen", "page", "d", "a", { name: "Bildschirm" }),
    other: node("other", "page", "d", "b", { name: "Weitere" }),
    f: node("f", "frame", "screen", "a"),
    g: node("g", "frame", "screen", "b"),
    o: node("o", "frame", "other", "a"),
  };
  return { modelVersion: 1, name: "Z", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {}, nodes };
}

/** Server im Speicher mit Knoten-Updates: `change` ändert eine Seite wie ein anderer Client und liefert das `yview` */
function fakeServer() {
  const p = splitToPageDocs(sample());
  const docs = new Map<string, Y.Doc>([["head", p.head], ...[...p.pages].map(([id, d]) => [`page:${id}`, d] as [string, Y.Doc])]);
  const requests: string[] = [];
  let subscribed: string[] = [];
  const seqs = new Map<string, number>();
  let counter = 1000;
  let viewGate: Promise<void> | undefined;
  const pages = [...p.pages.keys()].map((id) => ({ id, name: nodesMap(p.head).get(id)!.get("name") as string, internal: false, nodes: nodesMap(p.pages.get(id)!).size }));
  const fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input, "http://moqli.test");
    const path = decodeURIComponent(url.pathname);
    requests.push(`${init.method ?? "GET"} ${path}`);
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
    let m: RegExpExecArray | null;
    if (path.endsWith("/live/info")) return json({ paged: 1, viewPatches: 1, baseVersion: 1, changed: false, pages });
    if (path.endsWith("/live/subscribe")) {
      subscribed = (JSON.parse(String(init.body)) as { docs: string[] }).docs;
      // wie der Server (Review 28.11.): je Ansicht die Nummer, im Übergang Seiten-Doc → Ansicht dazu der Zustandsvektor
      const views: Record<string, { seq: number; sv?: string }> = {};
      for (const d of subscribed) if (d.startsWith("view:")) {
        const pg = d.slice(5);
        views[pg] = { seq: seqs.get(pg) ?? 0, ...(subscribed.includes(`page:${pg}`) ? { sv: encodeUpdate(Y.encodeStateVector(p.pages.get(pg)!)) } : {}) };
      }
      return json({ ok: true, views });
    }
    if ((m = /\/live\/view\/(.+)$/.exec(path))) {
      const pg = m[1]!;
      // Stand und Nummer beim Lesen (wie der Server in seiner Warteschlange), Antwort ggf. verzögert
      const body = { modelVersion: 9, name: "", rootId: "d", seq: seqs.get(pg) ?? 0, nodes: readPageNodes(p.pages.get(pg)!), paths: {} };
      if (viewGate) await viewGate;
      return json(body);
    }
    if (/\/closure\/(.+)$/.test(path)) return json({ nodes: [], paths: {} });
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
  /** fremde Änderung: Seiten-Doc ändern, Update (für Abonnenten des Docs) und Knoten-Update (für Zuschauer) */
  const change = (pg: string, fn: (nodes: Y.Map<Y.Map<unknown>>) => void, ids: string[]): { update: string; patch: ViewPatch } => {
    const d = p.pages.get(pg)!;
    const sv = Y.encodeStateVector(d);
    d.transact(() => fn(nodesMap(d) as Y.Map<Y.Map<unknown>>), "B");
    const nm = nodesMap(d);
    const prev = seqs.get(pg) ?? 0;
    const seq = ++counter;
    seqs.set(pg, seq);
    const upsert = ids.filter((id) => nm.has(id)).map((id) => readYNode(nm.get(id)!));
    const remove = ids.filter((id) => !nm.has(id));
    return { update: encodeUpdate(Y.encodeStateAsUpdate(d, sv)), patch: { pageId: pg, seq, prev, upsert, remove } };
  };
  return {
    p, docs, requests, fetch, change, subscribed: () => subscribed,
    views: (pg: string) => requests.filter((r) => r === `GET /api/files/Z/live/view/${pg}`).length,
    syncs: (pg: string) => requests.filter((r) => r.startsWith(`GET /api/files/Z/sync/page:${pg}`)).length,
    holdViews() { let release!: () => void; viewGate = new Promise((r) => { release = r; }); return () => { viewGate = undefined; release(); }; },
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

async function until(cond: () => boolean, ms = 2000) {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error("Zeitüberschreitung"); await new Promise((r) => setTimeout(r, 5)); }
}

const rename = (id: string, name: string) => (n: Y.Map<Y.Map<unknown>>) => setNodeField(n.get(id)!, "name", name);

describe("LiveSession: Zuschauer bekommen Knoten-Updates (Strang AH)", () => {
  it("angesehene Seite als `view:` abonniert; fremde Änderung erscheint ohne Seiten-Doc, nur der Knoten gilt als geändert", async () => {
    const s = await LiveSession.open("Z", "A", { pageId: "screen" });
    expect(server.subscribed().sort()).toEqual(["head", "view:screen"]);
    const changed: string[][] = [];
    s.mirror.subscribe((_d, c) => changed.push([...c]));
    const g = s.mirror.doc.nodes["g"];
    const { update, patch } = server.change("screen", rename("f", "Start"), ["f"]);
    // ein Update des Seiten-Docs (Übergang) hängt nichts an
    s.applyDoc("page:screen", update, "B");
    s.applyViewPatch(patch);
    expect(s.mirror.doc.nodes["f"]?.name).toBe("Start");
    expect(s.mirror.doc.nodes["g"]).toBe(g);
    expect(changed).toEqual([["f"]]);
    expect(s.isAttached("screen")).toBe(false);
    expect(server.syncs("screen")).toBe(0);
    expect(s.stats.viewPatches).toBe(1);
    // gelöscht bzw. neu
    const del = server.change("screen", (n) => n.delete("g"), ["g"]);
    s.applyViewPatch(del.patch);
    expect(s.mirror.doc.nodes["g"]).toBeUndefined();
    s.destroy();
  });

  it("schon enthaltene Updates fallen weg; eine Lücke holt die Ansicht neu", async () => {
    const s = await LiveSession.open("Z", "A", { pageId: "screen" });
    const a = server.change("screen", rename("f", "Eins"), ["f"]);
    const b = server.change("screen", rename("f", "Zwei"), ["f"]);
    // `a` verpasst: `b` passt nicht an den Stand der Ansicht – neu holen (enthält beide)
    s.applyViewPatch(b.patch);
    await until(() => s.mirror.doc.nodes["f"]?.name === "Zwei");
    expect(server.views("screen")).toBe(2);
    expect(s.stats.viewReloads).toBe(1);
    // das verspätete `a` ist älter als die Ansicht: bleibt ohne Wirkung
    s.applyViewPatch(a.patch);
    expect(s.mirror.doc.nodes["f"]?.name).toBe("Zwei");
    const c = server.change("screen", rename("f", "Drei"), ["f"]);
    s.applyViewPatch(c.patch);
    expect(s.mirror.doc.nodes["f"]?.name).toBe("Drei");
    expect(server.views("screen")).toBe(2);
    s.destroy();
  });

  it("Updates, während die Ansicht lädt: gesammelt, danach nur die neueren angewendet", async () => {
    const s = await LiveSession.open("Z", "A", { pageId: "screen" });
    // vor dem Lesen der Ansicht geändert (in ihr enthalten)
    const before = server.change("other", rename("o", "Vorher"), ["o"]);
    const release = server.holdViews();
    const showing = s.showPage("other");
    await until(() => server.views("other") === 1);
    // die Antwort ist gelesen, aber noch unterwegs: dieses Update kommt vorher an
    const late = server.change("other", rename("o", "Später"), ["o"]);
    s.applyViewPatch(before.patch);
    s.applyViewPatch(late.patch);
    expect(s.mirror.doc.nodes["o"]).toBeUndefined();
    release();
    await showing;
    expect(s.mirror.doc.nodes["o"]?.name).toBe("Später");
    expect(s.stats.viewReloads).toBe(0);
    s.destroy();
  });

  it("Seitenwechsel lädt die neue Ansicht als `view:`, Neuladen nach Verbindungsabbruch setzt den Stand neu", async () => {
    const s = await LiveSession.open("Z", "A", { pageId: "screen" });
    await s.showPage("other");
    expect(server.subscribed()).toContain("view:other");
    const missed = server.change("other", rename("o", "Verpasst"), ["o"]);
    void missed;
    await s.pull();
    expect(s.mirror.doc.nodes["o"]?.name).toBe("Verpasst");
    const next = server.change("other", rename("o", "Weiter"), ["o"]);
    s.applyViewPatch(next.patch);
    expect(s.mirror.doc.nodes["o"]?.name).toBe("Weiter");
    s.destroy();
  });
});

describe("LiveSession: angehängte Seite nach der Ruhezeit wieder ansehen (Strang AH)", () => {
  it("ohne eigene Änderungen: Seiten-Doc frei, Spiegel meldet nichts, Abo ohne Lücke, fremde Änderungen als Knoten-Updates", async () => {
    store.set("moqli.ruhezeit", "60");
    const s = await LiveSession.open("Z", "A", { pageId: "screen" });
    await s.prepareEdit("screen");
    expect(s.isAttached("screen")).toBe(true);
    expect(server.subscribed()).toContain("page:screen");
    let gemeldet = 0;
    s.mirror.subscribe((_d, c) => { gemeldet += c.size; });
    const f = s.mirror.doc.nodes["f"];
    // vor der Ruhezeit bleibt sie
    expect(await s.releaseIdle(Date.now() + 30_000)).toEqual([]);
    expect(await s.releaseIdle(Date.now() + 61_000)).toEqual(["screen"]);
    expect(s.isAttached("screen")).toBe(false);
    expect(s.hasPage("screen")).toBe(true);
    expect(s.ydoc.getMap("nodes").has("f")).toBe(false);
    expect(s.mirror.doc.nodes["f"]).toBe(f);
    expect(gemeldet).toBe(0);
    await until(() => !server.subscribed().includes("page:screen"));
    expect(server.subscribed()).toContain("view:screen");
    // erstes Knoten-Update nach dem Abhängen gilt, das nächste muss anschließen
    const a = server.change("screen", rename("f", "Fremd"), ["f"]);
    s.applyViewPatch(a.patch);
    expect(s.mirror.doc.nodes["f"]?.name).toBe("Fremd");
    expect(s.stats.released).toEqual(["screen"]);
    // eigene Änderung danach: wie bei einer angesehenen Seite zurückgehalten, angehängt und gespeichert
    s.ydoc.transact(() => updateNodes(s.ydoc, { g: { name: "Eigen" } }, LOCAL), LOCAL);
    expect(s.mirror.doc.nodes["g"]?.name).toBe("Eigen");
    await until(() => s.isAttached("screen"));
    await s.flush();
    const pg = nodesMap(server.docs.get("page:screen")!);
    expect(readYNode(pg.get("g")!).name).toBe("Eigen");
    expect(readYNode(pg.get("f")!).name).toBe("Fremd");
    s.destroy();
  });

  it("mit eigenen Änderungen (Rückgängig-Schritte) bzw. Ruhezeit 0 bleibt die Seite angehängt", async () => {
    store.set("moqli.ruhezeit", "60");
    const s = await LiveSession.open("Z", "A", { pageId: "screen" });
    await s.prepareEdit("screen");
    s.ydoc.transact(() => updateNodes(s.ydoc, { f: { name: "Eigen" } }, LOCAL), LOCAL);
    await s.flush();
    expect(await s.releaseIdle(Date.now() + 3_600_000)).toEqual([]);
    expect(s.isAttached("screen")).toBe(true);
    s.destroy();
    store.set("moqli.ruhezeit", "0");
    const t = await LiveSession.open("Z", "B", { pageId: "screen" });
    await t.prepareEdit("screen");
    expect(await t.releaseIdle(Date.now() + 3_600_000)).toEqual([]);
    t.destroy();
  });

  it("älterer Server ohne Knoten-Updates: wie bisher (`page:`-Abo, fremde Änderung hängt an, keine Freigabe)", async () => {
    const plain = server.fetch;
    (globalThis as { fetch: unknown }).fetch = async (input: string, init?: RequestInit) => {
      const r = await plain(input, init);
      if (!input.includes("/live/info")) return r;
      const j = await r.json() as Record<string, unknown>;
      delete j["viewPatches"];
      return new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } });
    };
    const s = await LiveSession.open("Z", "A", { pageId: "screen" });
    expect(server.subscribed().sort()).toEqual(["head", "page:screen"]);
    const { update, patch } = server.change("screen", rename("f", "Alt"), ["f"]);
    s.applyViewPatch(patch);
    expect(s.mirror.doc.nodes["f"]?.name).toBe("f");
    s.applyDoc("page:screen", update, "B");
    await until(() => s.isAttached("screen") && s.mirror.doc.nodes["f"]?.name === "Alt");
    expect(await s.releaseIdle(Date.now() + 3_600_000)).toEqual([]);
    s.destroy();
    void fromYDoc;
  });
});
