/**
 * Review-Korrekturen Browser (28.11.2026), Befund 3: Wird eine große Seite in Portionen angehängt (Strang AD) und
 * währenddessen abgehängt – z. B. weil jemand anderes sie löscht –, darf die Sitzung sie nicht weiter als geladen
 * führen (keine Hülle, keine Ansicht, Fehler an den Aufrufer). Pausen zwischen den Portionen sind hier anhaltbar.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeUpdate, encodeUpdate, nodesMap, readPageNodes, splitToPageDocs, Y, type MoqliDocument, type Node, type NodeId } from "@moqli/model";

const pauses: { gate: Promise<void> | undefined; waiting: number } = { gate: undefined, waiting: 0 };
vi.mock("../src/syncloader.ts", async (orig) => {
  const m = await orig<typeof import("../src/syncloader.ts")>();
  return { ...m, yieldToMain: async () => { pauses.waiting++; if (pauses.gate) await pauses.gate; } };
});
const { LiveSession } = await import("../src/livesync.ts");
const { SYNC_SLICED_MIN_NODES } = await import("../src/syncloader.ts");

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

function sample(): MoqliDocument {
  const nodes: Record<NodeId, Node> = {
    d: node("d", "document", null, "!"),
    screen: node("screen", "page", "d", "a", { name: "Bildschirm" }),
    big: node("big", "page", "d", "b", { name: "Groß" }),
    f: node("f", "frame", "screen", "a"),
  };
  for (let i = 0; i < SYNC_SLICED_MIN_NODES + 100; i++) nodes[`r${i}`] = node(`r${i}`, "rectangle", "big", `a${String(i).padStart(5, "0")}`);
  return { modelVersion: 1, name: "P", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {}, nodes };
}

function fakeServer() {
  const p = splitToPageDocs(sample());
  const docs = new Map<string, Y.Doc>([["head", p.head], ...[...p.pages].map(([id, d]) => [`page:${id}`, d] as [string, Y.Doc])]);
  const requests: string[] = [];
  const pages = [...p.pages.keys()].map((id) => ({ id, name: nodesMap(p.head).get(id)!.get("name") as string, internal: false, nodes: nodesMap(p.pages.get(id)!).size }));
  const fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input, "http://moqli.test");
    const path = decodeURIComponent(url.pathname);
    requests.push(`${init.method ?? "GET"} ${path}`);
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
    let m: RegExpExecArray | null;
    if (path.endsWith("/live/info")) return json({ paged: 1, viewPatches: 1, baseVersion: 1, changed: false, pages });
    if (path.endsWith("/live/subscribe")) return json({ ok: true, views: {} });
    if ((m = /\/live\/view\/(.+)$/.exec(path))) return json({ modelVersion: 9, name: "", rootId: "d", seq: 0, nodes: readPageNodes(p.pages.get(m[1]!)!), paths: {} });
    if (/\/closure\/(.+)$/.test(path)) return json({ nodes: [], paths: {} });
    if ((m = /\/sync\/(.+)$/.exec(path))) {
      const d = docs.get(m[1]!)!;
      const sv = url.searchParams.get("sv");
      return new Response(Y.encodeStateAsUpdate(d, sv ? decodeUpdate(sv) : undefined), { status: 200, headers: { "x-moqli-base-version": "1", "x-moqli-changed": "0" } });
    }
    return new Response("nicht gefunden", { status: 404 });
  };
  /** Seite im Kopf löschen (wie ein anderer Client); liefert das Update */
  const deletePage = (pg: string) => {
    const sv = Y.encodeStateVector(p.head);
    p.head.transact(() => nodesMap(p.head).delete(pg), "B");
    return encodeUpdate(Y.encodeStateAsUpdate(p.head, sv));
  };
  return { fetch, requests, deletePage };
}

const realFetch = globalThis.fetch;
let server: ReturnType<typeof fakeServer>;
beforeEach(() => {
  server = fakeServer();
  (globalThis as { fetch: unknown }).fetch = server.fetch;
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
});
afterEach(() => {
  (globalThis as { fetch: unknown }).fetch = realFetch;
  delete (globalThis as { localStorage?: unknown }).localStorage;
  vi.restoreAllMocks();
});

async function until(cond: () => boolean, ms = 4000) {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error("Zeitüberschreitung"); await new Promise((r) => setTimeout(r, 5)); }
}

describe("Review-Korrekturen Browser: Anhängen in Portionen", () => {
  it("Befund 3: Seite währenddessen gelöscht – Sitzung führt sie nicht weiter als geladen", async () => {
    const s = await LiveSession.open("P", "A", { pageId: "screen" });
    await s.showPage("big");
    expect(s.hasPage("big")).toBe(true);
    expect(s.isAttached("big")).toBe(false);
    // jede Portion nur ein Knoten (Uhr springt), Pausen anhalten
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 100));
    let release!: () => void;
    pauses.gate = new Promise((r) => { release = r; });
    pauses.waiting = 0;
    let failed: Error | undefined;
    const attach = (s as unknown as { attachPage(pg: string): Promise<void> }).attachPage("big").catch((e: Error) => { failed = e; });
    await until(() => pauses.waiting > 0);
    // jemand anderes löscht die Seite, während sie in Portionen angehängt wird
    s.applyDoc("head", server.deletePage("big"), "B");
    pauses.gate = undefined;
    release();
    await attach;
    const closures = (s as unknown as { closures: Map<string, unknown> }).closures;
    expect(failed?.message).toMatch(/gibt es inzwischen nicht mehr/);
    expect(s.hasPage("big")).toBe(false);
    expect(s.loadedPages()).not.toContain("big");
    expect(closures.has("big")).toBe(false);
    s.destroy();
  });
});
