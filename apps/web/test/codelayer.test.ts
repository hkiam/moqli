import { describe, expect, it } from "vitest";
import { compileCode, evaluateCode } from "../src/code-runtime/compile.ts";
import { parsePropValue } from "../src/CodeLayer.tsx";

// Kleine React-Attrappe: jsx() liefert den Elementbaum als Objekt
const jsx = (type: unknown, props: Record<string, unknown>) => ({ type, props });
const modules = { react: { useState: (v: unknown) => [v, () => {}] }, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "F" } };

describe("Laufzeit der Code-Ebenen", () => {
  it("übersetzt TSX und liefert den Standard-Export", () => {
    const Comp = evaluateCode(`import { useState } from "react";\ntype P = { start: number };\nexport default function Z({ start }: P) { const [n] = useState(start); return <b title="x">{n}</b>; }`, modules) as (p: object) => unknown;
    expect(Comp({ start: 4 })).toEqual({ type: "b", props: { title: "x", children: 4 } });
  });

  it("nimmt sonst die erste exportierte Funktion und liefert CSS-Module als Klassennamen", () => {
    const Comp = evaluateCode(`import styles from "./A.module.css";\nexport function A() { return <div className={styles.karte} />; }`, modules) as () => { props: { className: string } };
    expect(Comp().props.className).toBe("karte");
  });

  it("meldet verbotene Importe, fehlende Exporte und Syntaxfehler", () => {
    expect(() => evaluateCode(`import fs from "node:fs";\nexport default () => fs;`, modules)).toThrow(/node:fs.*nicht verfügbar/);
    expect(() => evaluateCode(`const a = 1;`, modules)).toThrow(/Standard-Export/);
    expect(() => compileCode(`export default function () { return <div>; }`)).toThrow();
  });

  it("wandelt Props-Werte um", () => {
    expect([parsePropValue("true"), parsePropValue("false"), parsePropValue("12.5"), parsePropValue("-3"), parsePropValue("Hallo"), parsePropValue("")]).toEqual([true, false, 12.5, -3, "Hallo", ""]);
  });
});
