/**
 * Wartezeitmessung für Seiten-Abschnitte (Sync-Worker), Bilder und den Lade-Worker (docs/19, Phase 6, Strang AH):
 * Übertragungen mit eigenem Rumpf zählen bis zu den Headern als wartend, danach bis zum Ende als eigene belegte
 * Verbindung; viele eigene Übertragungen (langsame Leitung, viele Bilder) lösen keinen Hinweis auf andere Tabs aus.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLoadWatch, createStallWatch, OWN_BUSY, watchedBytes } from "../src/loadwatch.ts";

function setup() {
  let t = 0;
  const timers: { at: number; f: () => void }[] = [];
  const loads = createLoadWatch(() => t);
  const changes: boolean[] = [];
  const w = createStallWatch({
    loads, now: () => t, onChange: (v) => changes.push(v),
    // Probe bleibt hängen (steht hinter belegten Verbindungen an)
    probe: (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("abgebrochen", "AbortError")))),
    setTimeout: (f, ms) => { const h = { at: t + ms, f }; timers.push(h); return h; },
    clearTimeout: (h) => { const i = timers.indexOf(h as never); if (i >= 0) timers.splice(i, 1); },
  });
  const advance = async (ms: number) => {
    const end = t + ms;
    while (t < end) {
      t = Math.min(end, t + 1000);
      for (const h of timers.filter((x) => x.at <= t)) { timers.splice(timers.indexOf(h), 1); h.f(); }
      w.tick();
      for (let i = 0; i < 5; i++) await Promise.resolve();
    }
  };
  return { loads, w, changes, advance };
}

describe("Übertragungen mit eigenem Rumpf (Strang AH)", () => {
  it("Seiten-Abschnitt wartet auf Header, Probe hängt: Hinweis; Header da: Hinweis weg, Rumpf zählt nicht als Warten", async () => {
    const s = setup();
    const tr = s.loads.transfer("/api/files/x/sync/page:p");
    await s.advance(12_000);
    expect(s.w.stalled).toBe(true);
    tr.headers();
    expect(s.loads.streaming()).toBe(1);
    await s.advance(30_000);
    expect(s.w.stalled).toBe(false);
    tr.done();
    expect(s.loads.streaming()).toBe(0);
    expect(s.changes).toEqual([true, false]);
  });

  it("viele eigene Bilder über eine langsame Leitung: andere Anfragen warten hinter ihnen – kein Hinweis", async () => {
    const s = setup();
    // fünf Bilder belegen die Verbindungen (Header da, Daten fließen langsam), weitere Bilder und das Dokument warten
    const flowing = Array.from({ length: 5 }, (_, i) => s.loads.transfer(`/api/files/x/assets/${i}`));
    for (const f of flowing) f.headers();
    s.loads.transfer("/api/files/x/assets/6");
    s.loads.begin("/api/files/x/document");
    await s.advance(30_000);
    expect(s.loads.streaming()).toBeGreaterThanOrEqual(OWN_BUSY);
    expect(s.w.stalled).toBe(false);
    expect(s.changes).toEqual([]);
  });

  it("andere Tabs halten die Verbindungen (höchstens eine eigene Übertragung fließt): Hinweis", async () => {
    const s = setup();
    const one = s.loads.transfer("/api/files/x/assets/1");
    one.headers();
    s.loads.transfer("/api/files/x/assets/2");
    await s.advance(13_000);
    expect(s.w.stalled).toBe(true);
  });

  it("eigene Last endet, Anfrage wartet weiter und die Probe hängt: Hinweis bei der nächsten Probe", async () => {
    const s = setup();
    const flowing = Array.from({ length: 3 }, (_, i) => s.loads.transfer(`/api/files/x/assets/${i}`));
    for (const f of flowing) f.headers();
    s.loads.begin("/api/files/x/document");
    await s.advance(13_000);
    expect(s.w.stalled).toBe(false);
    for (const f of flowing) f.done();
    await s.advance(13_000);
    expect(s.w.stalled).toBe(true);
  });

  it("done ohne Header (Fehler, Abbruch) und doppelte Meldungen bleiben folgenlos", () => {
    const loads = createLoadWatch(() => 0);
    const a = loads.transfer("/a");
    a.done();
    a.headers();
    a.done();
    expect(loads.oldest()).toBeUndefined();
    expect(loads.streaming()).toBe(0);
  });
});

describe("watchedBytes", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("meldet Header und Ende; HTTP-Fehler ergeben undefined", async () => {
    const loads = createLoadWatch(() => 0);
    let during: { waiting: boolean; streaming: number } | undefined;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      during = { waiting: !!loads.oldest(), streaming: loads.streaming() };
      return url.endsWith("/fehlt")
        ? new Response("nicht da", { status: 404 })
        : { ok: true, status: 200, arrayBuffer: async () => { during = { waiting: !!loads.oldest(), streaming: loads.streaming() }; return new Uint8Array([1, 2, 3]).buffer; } } as unknown as Response;
    }));
    const bytes = await watchedBytes("/api/files/x/assets/h", undefined, loads);
    expect([...bytes!]).toEqual([1, 2, 3]);
    // beim Lesen des Rumpfs: nicht mehr wartend, aber eigene belegte Verbindung
    expect(during).toEqual({ waiting: false, streaming: 1 });
    expect(loads.streaming()).toBe(0);
    expect(await watchedBytes("/api/files/x/assets/fehlt", undefined, loads)).toBeUndefined();
    expect(loads.oldest()).toBeUndefined();
    expect(loads.streaming()).toBe(0);
  });

  it("Netzfehler: wirft, die Messung ist trotzdem beendet", async () => {
    const loads = createLoadWatch(() => 0);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    await expect(watchedBytes("/x", undefined, loads)).rejects.toThrow("offline");
    expect(loads.oldest()).toBeUndefined();
  });
});
