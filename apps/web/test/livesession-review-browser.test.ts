/**
 * Review-Korrekturen Browser (docs/19 „Review-Korrekturen Browser (28.11.2026)“), Live-Sitzung:
 * - Befund 1: Wiederverbinden als einziger Zuschauer – erst abonnieren, dann die Ansicht holen (sonst fehlt eine Änderung
 *   dazwischen dauerhaft, wenn der Server ohne Zuschauer nicht weiterzählt).
 * - Befund 2: Abgeben nach der Ruhezeit – ein verspätetes `ydoc` kurz vor dem Abo der Ansicht geht nicht verloren (Abo-
 *   Antwort mit Nummer und Zustandsvektor).
 * - Befund 7: Eine Auswahl auf der Seite verhindert das Abgeben.
 * - Befund 8: Meldung, wenn `/live/info` lange braucht.
 * Server im Speicher wie in livesession-zuschauer-ah.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decodeUpdate, encodeUpdate, nodesMap, readPageNodes, readYNode, setNodeField, splitToPageDocs, Y, type MoqliDocument, type Node, type NodeId } from "@moqli/model";
import { LiveSession, type ViewPatch } from "../src/livesync.ts";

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

/**
 * Server im Speicher mit Knoten-Updates. `oldSeq`: zählt wie der Server vor der Korrektur nur, wenn es Zuschauer gibt.
 * `change` liefert das Update des Seiten-Docs und – nur für abonnierte Zuschauer – das Knoten-Update.
 */
function fakeServer(o: { oldSeq?: boolean } = {}) {
  const p = splitToPageDocs(sample());
  const docs = new Map<string, Y.Doc>([["head", p.head], ...[...p.pages].map(([id, d]) => [`page:${id}`, d] as [string, Y.Doc])]);
  const requests: string[] = [];
  let subscribed: string[] = [];
  const seqs = new Map<string, number>();
  let counter = 1000;
  let viewGate: Promise<void> | undefined;
  let infoGate: Promise<void> | undefined;
  let subGate: Promise<void> | undefined;
  const pages = [...p.pages.keys()].map((id) => ({ id, name: nodesMap(p.head).get(id)!.get("name") as string, internal: false, nodes: nodesMap(p.pages.get(id)!).size }));
  const fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input, "http://moqli.test");
    const path = decodeURIComponent(url.pathname);
    requests.push(`${init.method ?? "GET"} ${path}`);
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
    let m: RegExpExecArray | null;
    if (path.endsWith("/live/info")) { if (infoGate) await infoGate; return json({ paged: 1, viewPatches: 1, baseVersion: 1, changed: false, pages }); }
    if (path.endsWith("/live/subscribe")) {
      subscribed = (JSON.parse(String(init.body)) as { docs: string[] }).docs;
      const list = subscribed;
      // wie der Server: je Ansicht die Nummer, im Übergang dazu der Zustandsvektor des Seiten-Docs
      const views: Record<string, { seq: number; sv?: string }> = {};
      for (const d of list) {
        if (!d.startsWith("view:")) continue;
        const pg = d.slice(5);
        views[pg] = { seq: seqs.get(pg) ?? 0, ...(list.includes(`page:${pg}`) ? { sv: encodeUpdate(Y.encodeStateVector(p.pages.get(pg)!)) } : {}) };
      }
      if (subGate) await subGate;
      return json({ ok: true, views });
    }
    if ((m = /\/live\/view\/(.+)$/.exec(path))) {
      const pg = m[1]!;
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
      Y.applyUpdate(d, decodeUpdate((JSON.parse(String(init.body)) as { update: string }).update), "client");
      return json({ applied: true });
    }
    return new Response("nicht gefunden", { status: 404 });
  };
  const change = (pg: string, fn: (nodes: Y.Map<Y.Map<unknown>>) => void, ids: string[]): { update: string; patch: ViewPatch | undefined } => {
    const d = p.pages.get(pg)!;
    const sv = Y.encodeStateVector(d);
    d.transact(() => fn(nodesMap(d) as Y.Map<Y.Map<unknown>>), "B");
    const viewers = subscribed.includes(`view:${pg}`);
    const update = encodeUpdate(Y.encodeStateAsUpdate(d, sv));
    if (o.oldSeq && !viewers) return { update, patch: undefined };
    const prev = seqs.get(pg) ?? 0;
    const seq = ++counter;
    seqs.set(pg, seq);
    if (!viewers) return { update, patch: undefined };
    const nm = nodesMap(d);
    return { update, patch: { pageId: pg, seq, prev, upsert: ids.filter((id) => nm.has(id)).map((id) => readYNode(nm.get(id)!)), remove: ids.filter((id) => !nm.has(id)) } };
  };
  return {
    requests, fetch, change, subscribed: () => subscribed,
    /** Verbindungsabbruch: der Server vergisst das Abo */
    forget() { subscribed = []; },
    views: (pg: string) => requests.filter((r) => r === `GET /api/files/Z/live/view/${pg}`).length,
    holdViews() { let release!: () => void; viewGate = new Promise((r) => { release = r; }); return () => { viewGate = undefined; release(); }; },
    holdSub() { let release!: () => void; subGate = new Promise((r) => { release = r; }); return () => { subGate = undefined; release(); }; },
    holdInfo() { let release!: () => void; infoGate = new Promise((r) => { release = r; }); return () => { infoGate = undefined; release(); }; },
  };
}

const store = new Map<string, string>();
let server: ReturnType<typeof fakeServer>;
const realFetch = globalThis.fetch;
const install = (s: ReturnType<typeof fakeServer>) => { server = s; (globalThis as { fetch: unknown }).fetch = s.fetch; };
beforeEach(() => {
  install(fakeServer());
  store.clear();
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

describe("Review-Korrekturen Browser: Live-Sitzung", () => {
  it("Befund 1: Wiederverbinden als einziger Zuschauer – Änderung zwischen Ansicht und Abo geht nicht verloren", async () => {
    install(fakeServer({ oldSeq: true }));
    const s = await LiveSession.open("Z", "A", { pageId: "screen" });
    expect(server.subscribed()).toContain("view:screen");
    // Verbindungsabbruch: der Server vergisst das Abo; beim Wiederverbinden holt die Sitzung den Stand
    server.forget();
    const release = server.holdViews();
    const pulling = s.pull();
    await until(() => server.views("screen") === 2);
    // Änderung, nachdem der Server die Ansicht gelesen hat (die Antwort ist noch unterwegs)
    const between = server.change("screen", rename("g", "Dazwischen"), ["g"]);
    if (between.patch) s.applyViewPatch(between.patch);
    release();
    await pulling;
    const next = server.change("screen", rename("f", "Danach"), ["f"]);
    expect(next.patch).toBeDefined();
    s.applyViewPatch(next.patch!);
    await until(() => s.mirror.doc.nodes["f"]?.name === "Danach");
    await until(() => s.mirror.doc.nodes["g"]?.name === "Dazwischen");
    // abonniert wurde vor dem Lesen der Ansicht
    const i = server.requests.lastIndexOf("POST /api/files/Z/live/subscribe"), v = server.requests.lastIndexOf("GET /api/files/Z/live/view/screen");
    expect(i).toBeLessThan(v);
    s.destroy();
  });

  it("Befund 2: Abgeben nach der Ruhezeit – verspätetes `ydoc` kurz vor dem Abo der Ansicht geht nicht verloren", async () => {
    store.set("moqli.ruhezeit", "60");
    const s = await LiveSession.open("Z", "A", { pageId: "screen" });
    await s.prepareEdit("screen");
    expect(s.isAttached("screen")).toBe(true);
    expect(server.subscribed()).not.toContain("view:screen");
    // fremde Änderung, solange nur das Seiten-Doc abonniert ist – ihr `ydoc` ist noch unterwegs
    const late = server.change("screen", rename("g", "Fremd"), ["g"]);
    expect(late.patch).toBeUndefined();
    const released = await s.releaseIdle(Date.now() + 61_000);
    // das verspätete Update kommt erst jetzt an, danach die nächste Änderung (an beide Abos verteilt)
    s.applyDoc("page:screen", late.update, "B");
    const next = server.change("screen", rename("f", "Weiter"), ["f"]);
    s.applyDoc("page:screen", next.update, "B");
    if (next.patch) s.applyViewPatch(next.patch);
    await until(() => s.mirror.doc.nodes["f"]?.name === "Weiter");
    expect(s.mirror.doc.nodes["g"]?.name).toBe("Fremd");
    // erst nicht abgegeben (Doc ohne die Änderung), beim nächsten Mal schon – ohne Neuladen der Ansicht
    expect(released).toEqual([]);
    expect(await s.releaseIdle(Date.now() + 61_000)).toEqual(["screen"]);
    expect(s.isAttached("screen")).toBe(false);
    const after = server.change("screen", rename("g", "Später"), ["g"]);
    s.applyViewPatch(after.patch!);
    expect(s.mirror.doc.nodes["g"]?.name).toBe("Später");
    expect(s.mirror.doc.nodes["f"]?.name).toBe("Weiter");
    expect(s.stats.viewReloads).toBe(0);
    expect(server.views("screen")).toBe(1);
    s.destroy();
  });

  it("Befund 2: Knoten-Updates während des Übergangs werden nach dem Abhängen angewendet", async () => {
    store.set("moqli.ruhezeit", "60");
    const s = await LiveSession.open("Z", "A", { pageId: "screen" });
    await s.prepareEdit("screen");
    const release = server.holdSub();
    const releasing = s.releaseIdle(Date.now() + 61_000);
    // Abo der Ansicht steht beim Server, die Antwort ist noch unterwegs; die Änderung kommt über beide Wege
    await until(() => server.subscribed().includes("view:screen"));
    const c = server.change("screen", rename("f", "Mitten"), ["f"]);
    s.applyViewPatch(c.patch!);
    release();
    expect(await releasing).toEqual(["screen"]);
    // das `ydoc` dazu kommt verspätet und wird verworfen – das Knoten-Update trägt die Änderung
    s.applyDoc("page:screen", c.update, "B");
    expect(s.mirror.doc.nodes["f"]?.name).toBe("Mitten");
    const d = server.change("screen", rename("g", "Danach"), ["g"]);
    s.applyViewPatch(d.patch!);
    expect(s.mirror.doc.nodes["g"]?.name).toBe("Danach");
    expect(s.stats.viewReloads).toBe(0);
    s.destroy();
  });

  it("Befund 7: Eine Auswahl auf der Seite verhindert das Abgeben; danach beginnt die Ruhezeit neu", async () => {
    store.set("moqli.ruhezeit", "60");
    const s = await LiveSession.open("Z", "A", { pageId: "screen" });
    await s.prepareEdit("screen");
    s.setSelection("screen");
    expect(await s.releaseIdle(Date.now() + 3_600_000)).toEqual([]);
    expect(s.isAttached("screen")).toBe(true);
    s.setSelection(undefined);
    expect(await s.releaseIdle(Date.now() + 30_000)).toEqual([]);
    expect(await s.releaseIdle(Date.now() + 61_000)).toEqual(["screen"]);
    s.destroy();
  });

  it("Folgefehler: Ansicht über den Lade-Weg des Editors (`api.liveView`) behält die Nummer `seq`", async () => {
    const { api } = await import("../src/api.ts");
    server.change("screen", rename("f", "Vorher"), ["f"]);
    const v = await api.liveView("Z", "screen");
    expect(v?.seq).toBe(1001);
    expect(v?.nodes["f"]?.name).toBe("Vorher");
  });

  it("Befund 8: braucht `/live/info` lange, meldet die Sitzung „wird vorbereitet“ – sonst nicht", async () => {
    const calls: string[] = [];
    expect(await LiveSession.slowInfo("Z", () => calls.push("schnell"), 50)).toMatchObject({ paged: 1 });
    expect(calls).toEqual([]);
    const release = server.holdInfo();
    const info = LiveSession.slowInfo("Z", () => calls.push("langsam"), 20);
    await until(() => calls.length > 0);
    release();
    expect(await info).toMatchObject({ paged: 1 });
    expect(calls).toEqual(["langsam"]);
    // auch beim Öffnen
    const release2 = server.holdInfo();
    let prepared = 0;
    const opening = LiveSession.open("Z", "A", { pageId: "screen", onPreparing: () => { prepared++; } });
    await new Promise((r) => setTimeout(r, 1700));
    release2();
    (await opening).destroy();
    expect(prepared).toBe(1);
  });
});
