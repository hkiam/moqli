/**
 * Ladeschicht mit Lade-Worker (docs/19, 1.2): Dokument in Portionen, gleiches Ergebnis wie `migrateDocument`,
 * HTTP-Fehler wie `request`, Rückfall auf den Hauptthread ohne Worker oder wenn der Worker ausfällt.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { migrateDocument, MODEL_VERSION, packGlyphs, type MoqliDocument, type Node } from "@moqli/model";
import { createDocLoader, type DocWorkerIn, type DocWorkerOut } from "../src/docloader.ts";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const glyphs = (s: string) => ({ glyphs: [...s].map((c, i) => ({ pathId: `p${c}`, x: i * 7, y: 12, fontSize: 14 })), layoutSize: { x: s.length * 7, y: 17 } });

function testDoc(n: number): MoqliDocument {
  const nodes: Record<string, Node> = { d: node("d", "document", null), p: node("p", "page", "d") };
  for (let i = 0; i < n; i++) nodes[`t${i}`] = node(`t${i}`, "text", "p", { derived: { text: glyphs(i % 2 ? "OK" : "Ab") } });
  return { modelVersion: MODEL_VERSION, name: "T", rootId: "d", nodes, paths: { pO: "M0 0", pK: "M1 1" }, variables: {}, variableCollections: {}, styles: {}, assets: {} } as MoqliDocument;
}

/** Nachbau des Lade-Workers im Test: antwortet wie docworker.ts (Kopf, Portionen als JSON-Text, fertig) */
function fakeWorker(answer: (m: DocWorkerIn) => DocWorkerOut[] | "crash") {
  const created: string[] = [];
  class FakeWorker {
    onmessage: ((e: MessageEvent<DocWorkerOut>) => void) | null = null;
    onerror: ((e: ErrorEvent) => void) | null = null;
    onmessageerror: (() => void) | null = null;
    constructor(url: URL) { created.push(String(url)); }
    postMessage(m: DocWorkerIn) {
      setTimeout(() => {
        const out = answer(m);
        if (out === "crash") { this.onerror?.({ preventDefault() {} } as ErrorEvent); return; }
        for (const o of out) this.onmessage?.({ data: o } as MessageEvent<DocWorkerOut>);
      }, 0);
    }
    terminate() {}
  }
  vi.stubGlobal("Worker", FakeWorker);
  return created;
}

function wire(m: DocWorkerIn, doc: MoqliDocument): DocWorkerOut[] {
  const packed = JSON.parse(JSON.stringify(packGlyphs(doc))) as MoqliDocument;
  const { nodes, ...head } = packed;
  const ids = Object.keys(nodes);
  const out: DocWorkerOut[] = [{ id: m.id, t: "head", head, total: ids.length }];
  for (let i = 0; i < ids.length; i += m.chunk) out.push({ id: m.id, t: "nodes", json: JSON.stringify(Object.fromEntries(ids.slice(i, i + m.chunk).map((id) => [id, nodes[id]]))) });
  out.push({ id: m.id, t: "done", ms: { fetch: 1, worker: 2 } });
  return out;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("Ladeschicht mit Lade-Worker (docs/19, 1.2)", () => {
  it("ohne Worker: lädt wie bisher im Hauptthread", async () => {
    vi.stubGlobal("Worker", undefined);
    const doc = testDoc(3);
    const fallback = vi.fn(async () => migrateDocument(JSON.parse(JSON.stringify(packGlyphs(doc)))));
    const load = createDocLoader({ fallback, httpError: () => new Error("x") });
    const got = await load({ method: "GET", url: "/api/files/1/document?packed=1" });
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(got).toEqual(doc);
  });

  it("mit Worker: Portionen ergeben dasselbe Dokument wie migrateDocument, geteilte Glyphen über Portionen", async () => {
    const doc = testDoc(25);
    const seen: DocWorkerIn[] = [];
    const created = fakeWorker((m) => { seen.push(m); return wire(m, doc); });
    const fallback = vi.fn(async () => doc);
    const load = createDocLoader({ fallback, httpError: () => new Error("x"), chunk: 4 });
    const got = await load({ method: "POST", url: "/api/files/1/package", body: { pages: ["p"], packed: true } });
    expect(fallback).not.toHaveBeenCalled();
    expect(created).toHaveLength(1);
    expect(created[0]).toMatch(/docworker\.ts$/);
    expect(seen[0]).toMatchObject({ method: "POST", url: "/api/files/1/package", body: { pages: ["p"], packed: true }, chunk: 4 });
    expect(got).toEqual(migrateDocument(JSON.parse(JSON.stringify(packGlyphs(doc)))));
    expect(Object.keys(got.nodes)).toEqual(Object.keys(doc.nodes));
    expect("glyphRuns" in got).toBe(false);
    // t1 und t21 liegen in verschiedenen Portionen
    expect(got.nodes["t1"]!.derived!.text!.glyphs).toBe(got.nodes["t21"]!.derived!.text!.glyphs);
    // ein zweiter Auftrag benutzt denselben Worker
    await load({ method: "GET", url: "/api/files/1/document?packed=1" });
    expect(created).toHaveLength(1);
  });

  it("HTTP-Fehler und Netzfehler kommen wie bei request an", async () => {
    fakeWorker((m) => (m.url.includes("weg")
      ? [{ id: m.id, t: "http", status: 404, statusText: "Not Found", data: { error: "Nicht gefunden" } }]
      : [{ id: m.id, t: "fail", name: "TypeError", message: "Failed to fetch" }]));
    const httpError = vi.fn((_m: string, _u: string, status: number, _s: string, data: { error?: string }) => Object.assign(new Error(data.error), { status }));
    const load = createDocLoader({ fallback: async () => testDoc(1), httpError });
    await expect(load({ method: "GET", url: "/api/files/weg/package?packed=1" })).rejects.toMatchObject({ status: 404, message: "Nicht gefunden" });
    expect(httpError).toHaveBeenCalledWith("GET", "/api/files/weg/package?packed=1", 404, "Not Found", { error: "Nicht gefunden" });
    await expect(load({ method: "GET", url: "/api/files/1/document" })).rejects.toMatchObject({ name: "TypeError", message: "Failed to fetch" });
  });

  it("fällt der Worker aus, lädt der Hauptthread (auch alle weiteren Aufträge)", async () => {
    const created = fakeWorker(() => "crash");
    const doc = testDoc(2);
    const fallback = vi.fn(async () => doc);
    const load = createDocLoader({ fallback, httpError: () => new Error("x") });
    expect(await load({ method: "GET", url: "/a" })).toBe(doc);
    expect(await load({ method: "GET", url: "/b" })).toBe(doc);
    expect(fallback).toHaveBeenCalledTimes(2);
    expect(created).toHaveLength(1);
  });
});
