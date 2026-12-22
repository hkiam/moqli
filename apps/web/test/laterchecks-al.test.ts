/**
 * Strang AL: Prüfungen großer Frames laufen nach der letzten Änderung in Scheiben (`sliceSteps`) – jede Scheibe eine
 * eigene Aufgabe von höchstens `SLICE_MS`, Abbruch beendet die Schrittfolge.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LATER_MS, MAX_WAIT_MS, SLICE_MS, largeTree, sliceSteps, StepRunner } from "../src/laterchecks.ts";
import type { ResolvedNode } from "@moqli/model";

describe("sliceSteps (Strang AL)", () => {
  let now = 0;
  beforeEach(() => { vi.useFakeTimers(); now = 0; vi.spyOn(performance, "now").mockImplementation(() => now); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  /** Schrittfolge, deren Schritte je `ms` dauern; zählt, wie viele Schritte je Aufgabe liefen */
  function* work(steps: number, ms: number, log: number[]): Generator<void, string> {
    for (let i = 0; i < steps; i++) { now += ms; log.push(i); yield; }
    return "fertig";
  }

  it("wartet erst, rechnet dann in Scheiben von höchstens SLICE_MS und meldet das Ergebnis", () => {
    const log: number[] = [];
    const done = vi.fn();
    sliceSteps(() => work(20, 3, log), done);
    vi.advanceTimersByTime(LATER_MS - 1);
    expect(log.length).toBe(0);
    vi.advanceTimersByTime(1);
    // 3 ms je Schritt: nach 3 Schritten (9 ms ≥ 8 ms) ist die Scheibe voll
    expect(log.length).toBe(Math.ceil(SLICE_MS / 3));
    expect(done).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(log.length).toBe(20);
    expect(done).toHaveBeenCalledWith("fertig");
  });

  it("Abbruch beendet die Schrittfolge, kein Ergebnis", () => {
    const log: number[] = [];
    const done = vi.fn();
    let finished = false;
    const gen = function* () { try { yield* work(50, 4, log); } finally { finished = true; } return "x"; };
    const stop = sliceSteps(gen, done, 0);
    vi.advanceTimersByTime(0);
    expect(log.length).toBe(2);
    stop();
    vi.runAllTimers();
    expect(log.length).toBe(2);
    expect(finished).toBe(true);
    expect(done).not.toHaveBeenCalled();
  });

  it("Fehler beendet die Schrittfolge und wird gemeldet", () => {
    const fail = vi.fn(), done = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    sliceSteps(function* () { yield; throw new Error("kaputt"); }, done, 0, fail);
    vi.runAllTimers();
    expect(done).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledOnce();
  });

  it("StepRunner: begonnene Rechnung läuft zu Ende, die neueste Anfrage folgt; dauernde Änderungen warten höchstens MAX_WAIT_MS", () => {
    const busy: boolean[] = [];
    const r = new StepRunner((b) => busy.push(b));
    const done = vi.fn();
    const log: number[] = [];
    r.run(() => work(10, 3, log), (v) => done("a", v), 0);
    vi.advanceTimersByTime(0); // erste Scheibe: begonnen
    expect(log.length).toBeGreaterThan(0);
    r.run(() => work(2, 1, []), (v) => done("b", v), LATER_MS); // ersetzt die begonnene nicht
    vi.runAllTimers();
    expect(done.mock.calls).toEqual([["a", "fertig"], ["b", "fertig"]]);
    expect(busy.at(-1)).toBe(false);
    // Änderungen alle 100 ms (kürzer als die Wartezeit): ohne Höchstwartezeit nie ein Ergebnis
    done.mockClear();
    for (let i = 0; i < 20 && !done.mock.calls.length; i++) {
      r.run(() => work(1, 1, []), (v) => done(i, v), LATER_MS);
      now += 100;
      vi.advanceTimersByTime(100);
    }
    expect(done).toHaveBeenCalled();
    expect(done.mock.calls[0]![0]).toBeLessThanOrEqual(Math.ceil(MAX_WAIT_MS / 100) + 1);
    r.stop();
  });

  it("largeTree bricht an der Grenze ab", () => {
    const leaf = (): ResolvedNode => ({ address: "x", node: {} as ResolvedNode["node"], children: [] });
    const tree: ResolvedNode = { address: "r", node: {} as ResolvedNode["node"], children: Array.from({ length: 10 }, leaf) };
    expect(largeTree(tree, 11)).toBe(true);
    expect(largeTree(tree, 12)).toBe(false);
  });
});
