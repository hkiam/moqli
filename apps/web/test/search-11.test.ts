/** Suche über Dateien, Projekte und Personen (Welle 11.1): Treffer und Entprellung */
import { describe, expect, it } from "vitest";
import { createSearcher, personHref, searchHits, shouldSearch, type SearchResult } from "../src/searchsource.ts";

const result: SearchResult = {
  files: [{ id: "f1", name: "Kasse", projectId: "p1", project: "Shop", updatedAt: "2026-11-01T00:00:00Z", version: 2 }],
  projects: [{ id: "p1", name: "Shop", orgId: "o", fileCount: 1 }],
  people: [{ id: "u1", name: "Mia Muster", email: "mia@example.org" }],
};

/** Zeitgeber zum Weiterschalten von Hand */
function fakeTimers() {
  let pending: { fn: () => void; at: number }[] = [];
  let now = 0;
  return {
    set: (fn: () => void, ms: number) => { const t = { fn, at: now + ms }; pending.push(t); return t; },
    clear: (h: unknown) => { pending = pending.filter((t) => t !== h); },
    tick(ms: number) { now += ms; const due = pending.filter((t) => t.at <= now); pending = pending.filter((t) => t.at > now); for (const t of due) t.fn(); },
  };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("searchHits", () => {
  it("Dateien, Projekte, Personen in fester Reihenfolge mit Zielen", () => {
    expect(searchHits(result)).toEqual([
      { kind: "file", id: "f1", label: "Kasse", detail: "Shop", href: "/file/f1" },
      { kind: "project", id: "p1", label: "Shop", detail: "1 Datei", href: "/project/p1" },
      { kind: "person", id: "u1", label: "Mia Muster", detail: "mia@example.org", href: personHref("u1", "Mia Muster") },
    ]);
    expect(personHref("u1", "Mia Muster")).toBe("/?person=u1&name=Mia%20Muster");
    expect(searchHits(undefined)).toEqual([]);
  });
  it("erst ab zwei Zeichen", () => {
    expect(shouldSearch(" a ")).toBe(false);
    expect(shouldSearch("ab")).toBe(true);
  });
});

describe("createSearcher", () => {
  it("entprellt: nur die letzte Eingabe fragt den Server", async () => {
    const t = fakeTimers();
    const asked: string[] = [];
    const got: (string | undefined)[] = [];
    const s = createSearcher(async (q) => { asked.push(q); return result; }, (q, r) => got.push(r ? q : undefined), 200, t);
    s.run("ka"); t.tick(100); s.run("kas"); t.tick(100); s.run("kass"); t.tick(200);
    await flush();
    expect(asked).toEqual(["kass"]);
    expect(got).toEqual(["kass"]);
  });
  it("verwirft ältere Antworten und bricht sie ab", async () => {
    const t = fakeTimers();
    const signals: AbortSignal[] = [];
    let release!: (r: SearchResult) => void;
    const got: string[] = [];
    const s = createSearcher((q, signal) => { signals.push(signal); return q === "alt" ? new Promise<SearchResult>((r) => { release = r; }) : Promise.resolve(result); }, (q, r) => { if (r) got.push(q); }, 10, t);
    s.run("alt"); t.tick(10);
    s.run("neu"); t.tick(10);
    release(result);
    await flush();
    expect(signals[0]!.aborted).toBe(true);
    expect(got).toEqual(["neu"]);
  });
  it("zu kurze Eingabe meldet sofort leer; Fehler kommen an", async () => {
    const t = fakeTimers();
    const calls: [string, boolean, string | undefined][] = [];
    const s = createSearcher(async () => { throw new Error("kaputt"); }, (q, r, e) => calls.push([q, !!r, e]), 10, t);
    s.run("k");
    s.run("kaputt"); t.tick(10);
    await flush();
    expect(calls).toEqual([["k", false, undefined], ["kaputt", false, "kaputt"]]);
  });
});
