/** Hinweis statt stillem Hängen (docs/19, Phase 6, Strang AB): Warten auf Antwort-Header, Probe gegen Fehlalarm */
import { describe, expect, it } from "vitest";
import { createLoadWatch, createStallWatch } from "../src/loadwatch.ts";

function setup(probe: "hängt" | "antwortet" | "fehler") {
  let t = 0;
  const timers: { at: number; f: () => void }[] = [];
  const loads = createLoadWatch(() => t);
  const changes: boolean[] = [];
  let probes = 0;
  const w = createStallWatch({
    loads, now: () => t, onChange: (v) => changes.push(v),
    probe: (signal) => {
      probes++;
      if (probe === "antwortet") return Promise.resolve();
      if (probe === "fehler") return Promise.reject(new TypeError("offline"));
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("abgebrochen", "AbortError"))));
    },
    setTimeout: (f, ms) => { const h = { at: t + ms, f }; timers.push(h); return h; },
    clearTimeout: (h) => { const i = timers.indexOf(h as never); if (i >= 0) timers.splice(i, 1); },
  });
  /** Zeit vorrücken, fällige Zeitgeber ausführen, sekündlich prüfen */
  const advance = async (ms: number) => {
    const end = t + ms;
    while (t < end) {
      t = Math.min(end, t + 1000);
      for (const h of timers.filter((x) => x.at <= t)) { timers.splice(timers.indexOf(h), 1); h.f(); }
      w.tick();
      for (let i = 0; i < 5; i++) await Promise.resolve();
    }
  };
  return { loads, w, changes, advance, get probes() { return probes; } };
}

describe("createStallWatch", () => {
  it("Anfrage ohne Antwort-Header, Probe bleibt ebenfalls hängen: Hinweis nach ≈ 8 s + Probe", async () => {
    const s = setup("hängt");
    const done = s.loads.begin("/api/files/x/document");
    await s.advance(7000);
    expect(s.w.stalled).toBe(false);
    expect(s.probes).toBe(0);
    await s.advance(1000);
    expect(s.probes).toBe(1);
    expect(s.w.stalled).toBe(false);
    await s.advance(4000);
    expect(s.w.stalled).toBe(true);
    // Header kommen (z. B. andere Tabs geschlossen): Hinweis verschwindet
    done();
    await s.advance(1000);
    expect(s.w.stalled).toBe(false);
    expect(s.changes).toEqual([true, false]);
  });

  it("Server antwortet auf die Probe (rechnet nur lange): kein Hinweis, später erneut prüfen", async () => {
    const s = setup("antwortet");
    s.loads.begin("/api/files/x/pages/p");
    await s.advance(20_000);
    expect(s.w.stalled).toBe(false);
    expect(s.changes).toEqual([]);
    expect(s.probes).toBeGreaterThanOrEqual(2);
    expect(s.probes).toBeLessThanOrEqual(3);
  });

  it("Daten fließen schon (Header da): große Datei lädt lange ohne Hinweis und ohne Probe", async () => {
    const s = setup("hängt");
    const answered = s.loads.begin("/api/files/x/document");
    await s.advance(2000);
    answered();
    await s.advance(60_000);
    expect(s.probes).toBe(0);
    expect(s.w.stalled).toBe(false);
  });

  it("Probe scheitert sofort (offline): kein Hinweis auf zu viele Tabs", async () => {
    const s = setup("fehler");
    s.loads.begin("/api/files/x/document");
    await s.advance(15_000);
    expect(s.w.stalled).toBe(false);
  });

  it("oldest liefert die älteste wartende Anfrage", () => {
    let t = 0;
    const l = createLoadWatch(() => t);
    const a = l.begin("a");
    t = 5;
    l.begin("b");
    expect(l.oldest()?.label).toBe("a");
    a();
    expect(l.oldest()).toEqual({ label: "b", start: 5 });
  });
});
