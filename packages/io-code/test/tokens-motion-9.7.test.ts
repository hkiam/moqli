/**
 * Welle 9.7: Design-Tokens `duration` und `cubicBezier` werden Timing- bzw. Easing-Variablen; Export gibt sie als
 * DTCG-Tokens und CSS-Werte zurück, der Weg Export → Import ergibt dieselben Werte.
 */
import { describe, expect, it } from "vitest";
import type { MoqliDocument, Variable } from "@moqli/model";
import { exportTokens, importTokens } from "../src/index.ts";

let n = 0;
const newId = () => `n${++n}`;
const empty = (): MoqliDocument => ({ modelVersion: 1, name: "T", rootId: "0:0", nodes: {}, paths: {}, assets: {}, variables: {}, variableCollections: {} });
const byName = (vars: Record<string, Variable>, name: string) => Object.values(vars).find((v) => v.name === name)!;

describe("Token-Import: Bewegung", () => {
  const r = importTokens(empty(), {
    motion: {
      duration: { $type: "duration", fast: { $value: "150ms" }, slow: { $value: { value: 0.4, unit: "s" } }, base: { $value: "{motion.duration.fast}" } },
      easing: { $type: "cubicBezier", standard: { $value: [0.2, 0, 0, 1] }, out: { $value: "{motion.easing.standard}" } },
      untyped: { $value: "200ms" },
      curve: { $value: "cubic-bezier(0.4, 0, 1, 1)" },
    },
  }, { newId });
  const m = Object.values(r.collections)[0]!.defaultModeId!;
  it("macht duration zu Timing (ms) und cubicBezier zu Easing", () => {
    expect(r.skipped).toBe(0);
    expect(byName(r.variables, "motion/duration/fast")).toMatchObject({ type: "timing", valuesByMode: { [m]: 150 } });
    expect(byName(r.variables, "motion/duration/slow").valuesByMode[m]).toBe(400);
    expect(byName(r.variables, "motion/easing/standard")).toMatchObject({ type: "easing", valuesByMode: { [m]: [0.2, 0, 0, 1] } });
  });
  it("übernimmt Aliase und erkennt Werte ohne Typ", () => {
    expect(byName(r.variables, "motion/duration/base").valuesByMode[m]).toEqual({ alias: byName(r.variables, "motion/duration/fast").id });
    expect(byName(r.variables, "motion/easing/out")).toMatchObject({ type: "easing", valuesByMode: { [m]: { alias: byName(r.variables, "motion/easing/standard").id } } });
    expect(byName(r.variables, "motion/untyped")).toMatchObject({ type: "timing", valuesByMode: { [m]: 200 } });
    expect(byName(r.variables, "motion/curve")).toMatchObject({ type: "easing", valuesByMode: { [m]: [0.4, 0, 1, 1] } });
  });
  it("exportiert als DTCG und CSS, Export und Import ergeben dieselben Werte", () => {
    const doc: MoqliDocument = { ...empty(), variables: r.variables, variableCollections: r.collections };
    const json = exportTokens(doc, "json").text;
    expect(json).toContain('"$type": "duration"');
    expect(json).toContain('"$type": "cubicBezier"');
    const css = exportTokens(doc, "css").text;
    expect(css).toMatch(/150ms/);
    expect(css).toMatch(/cubic-bezier\(0\.2, 0, 0, 1\)/);
    const back = importTokens(empty(), json, { newId });
    const bm = Object.values(back.collections)[0]!.defaultModeId!;
    expect(byName(back.variables, "motion/duration/slow")).toMatchObject({ type: "timing", valuesByMode: { [bm]: 400 } });
    expect(byName(back.variables, "motion/easing/standard")).toMatchObject({ type: "easing", valuesByMode: { [bm]: [0.2, 0, 0, 1] } });
  });
});
