import { afterEach, describe, expect, it, vi } from "vitest";
import { sliceUpdate, Y } from "@moqli/model";
import { applyChunks, fetchSliced } from "../src/syncloader.ts";

/** Seiten-Doc-ähnlicher Stand: viele Knoten als verschachtelte Maps */
function bigDoc(n: number): Y.Doc {
  const d = new Y.Doc();
  const nodes = d.getMap<Y.Map<unknown>>("nodes");
  d.transact(() => {
    for (let i = 0; i < n; i++) {
      const m = new Y.Map<unknown>();
      nodes.set(`n${i}`, m);
      m.set("name", `Ebene ${i} ${"x".repeat(40)}`);
      m.set("parentId", i ? `n${i - 1}` : "p");
      m.set("size", { x: i, y: 2 * i });
    }
  });
  nodes.delete("n3");
  return d;
}

describe("Seiten-Doc in Abschnitten anhängen (Strang AA)", () => {
  it("Abschnitte nacheinander mit Pausen ergeben denselben Stand", async () => {
    const src = bigDoc(3000);
    const u = Y.encodeStateAsUpdate(src);
    const chunks = sliceUpdate(u, 16 * 1024)!;
    expect(chunks.length).toBeGreaterThan(5);
    const d = new Y.Doc();
    let events = 0;
    d.on("update", () => { events++; });
    const r = await applyChunks(d, [...chunks], "load", 0);
    expect(events).toBe(chunks.length);
    expect(r.longestMs).toBeLessThanOrEqual(r.applyMs);
    expect(d.getMap("nodes").size).toBe(2999);
    expect(Y.encodeStateVector(d)).toEqual(Y.encodeStateVector(src));
    expect((d.getMap("nodes").get("n10") as Y.Map<unknown>).get("size")).toEqual({ x: 10, y: 20 });
  });

  it("ohne Worker (Tests, ältere Umgebungen) lädt der Aufrufer am Stück", async () => {
    expect(await fetchSliced("/api/files/x/sync/page:p", {})).toBeUndefined();
  });

  describe("Worker antwortet nicht (Absturz ohne error-Ereignis, Antwort nicht übertragbar)", () => {
    /** Worker, der Aufträge annimmt und nie antwortet */
    class SilentWorker {
      static last: SilentWorker | undefined;
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      onmessageerror: ((e: MessageEvent) => void) | null = null;
      posted = 0;
      terminated = false;
      constructor() { SilentWorker.last = this; }
      postMessage() { this.posted++; }
      terminate() { this.terminated = true; }
    }
    const g = globalThis as { Worker?: unknown; location?: unknown };
    afterEach(() => { vi.useRealTimers(); delete g.Worker; delete g.location; vi.resetModules(); });
    const fresh = async () => {
      vi.resetModules();
      g.Worker = SilentWorker;
      g.location = { href: "http://moqli.test/" };
      return import("../src/syncloader.ts");
    };

    it("Zeitlimit: Auftrag endet ohne Ergebnis (Aufrufer lädt am Stück), Worker wird beendet", async () => {
      vi.useFakeTimers();
      const m = await fresh();
      let done: unknown = "offen";
      void m.fetchSliced("/api/files/x/sync/page:p", {}).then((r) => { done = r; });
      expect(SilentWorker.last?.posted).toBe(1);
      await vi.advanceTimersByTimeAsync(m.SYNC_WORKER_TIMEOUT_MS - 1);
      expect(done).toBe("offen");
      await vi.advanceTimersByTimeAsync(1);
      expect(done).toBeUndefined();
      expect(SilentWorker.last?.terminated).toBe(true);
      // danach ohne Worker
      expect(await m.fetchSliced("/api/files/x/sync/page:p", {})).toBeUndefined();
    });

    it("messageerror: offene Aufträge enden ohne Ergebnis", async () => {
      const m = await fresh();
      const p = m.fetchSliced("/api/files/x/sync/page:p", {});
      SilentWorker.last!.onmessageerror?.(new MessageEvent("messageerror"));
      expect(await p).toBeUndefined();
    });
  });
});
