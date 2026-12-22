import { describe, expect, it } from "vitest";
import { importSketch } from "@moqli/io-formats";
import type { MoqliDocument } from "@moqli/model";
import { buildSketchFixture } from "../../io-formats/test/sketch-fixture.ts";
import { buildReactProject, codeLayerFiles, codeLayerFromDesign, codeLayerOf, generateReactParts } from "../src/index.ts";

const base = () => importSketch(buildSketchFixture(), { fileName: "Test.sketch" }).document;
const SOURCE = `import { useState } from "react";\nexport default function Zaehler({ start = 0 }: { start?: number }) {\n  const [n, setN] = useState(start);\n  return <button onClick={() => setN(n + 1)}>{n}</button>;\n}\n`;

describe("Code-Ebenen", () => {
  it("erzeugt den Quelltext aus dem Design (CSS-Modul, Standard-Export)", () => {
    const doc = base();
    const c = codeLayerFromDesign(doc, "MASTER-1");
    expect(c.source).toMatch(/^import styles from "\.\/Button\.module\.css";/);
    expect(c.source).toContain("export function Button()");
    expect(c.source).toContain("export default Button;");
    expect(c.css).toMatch(/^\.button \{\n  position: relative;\n  width: 100%;\n  height: 100%;/);
    expect(codeLayerFiles("Button", c)).toHaveProperty(["Button.module.css"]);
    // vorhandener Code der Ebene zählt beim Neuerzeugen nicht
    const withCode: MoqliDocument = { ...doc, nodes: { ...doc.nodes, "MASTER-1": { ...doc.nodes["MASTER-1"]!, code: { source: SOURCE } } } };
    expect(codeLayerFromDesign(withCode, "MASTER-1").source).not.toContain("Zaehler");
  });

  it("schreibt Code-Ebenen und Instanzen von Code-Komponenten als eigene Komponente in den React-Code", () => {
    const doc = base();
    doc.nodes["MASTER-1"] = { ...doc.nodes["MASTER-1"]!, code: { source: SOURCE, props: { start: 3, label: "Los", aktiv: true } } };
    expect(codeLayerOf(doc, doc.nodes["I-1"]!)?.holder.id).toBe("MASTER-1");
    const parts = generateReactParts(doc, "AB-1", { styling: "css", instances: "component" });
    expect(parts.tsx).toContain(`import Button from "./code/Button";`);
    expect(parts.tsx).toMatch(/<div className=\{styles\.buttonBreit\} data-code-layer="Button breit">\s*<Button start=\{3\} label="Los" aktiv=\{true\} \/>/);
    expect(parts.code).toEqual({ Button: doc.nodes["MASTER-1"]!.code });
    // ohne CSS-Modul: nur die TSX-Datei
    expect(codeLayerFiles("Button", { source: SOURCE })).toEqual({ "Button.tsx": SOURCE });
  });

  it("legt die Code-Ebenen im React-Projekt unter src/code ab", () => {
    const doc = base();
    doc.nodes["MASTER-1"] = { ...doc.nodes["MASTER-1"]!, code: { source: SOURCE.replace("{n}", "<span className={styles.wert}>{n}</span>").replace(/^/, `import styles from "./Zaehler.module.css";\n`), css: ".wert { color: red; }" } };
    const page = Object.values(doc.nodes).find((n) => n.type === "page" && n.name === "Start")!;
    const p = buildReactProject(doc, { pageId: page.id });
    expect(p.files["src/code/Button.tsx"]).toContain("export default function Zaehler");
    expect(p.files["src/code/Zaehler.module.css"]).toBe(".wert { color: red; }\n");
    const screen = Object.entries(p.files).find(([k, v]) => k.startsWith("src/screens/generated/") && v.includes("<Button"))!;
    expect(screen[1]).toContain(`import Button from "../../code/Button";`);
  });
});
