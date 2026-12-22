import { describe, expect, it } from "vitest";
import type { MoqliDocument, Variable } from "@moqli/model";
import { exportTokens } from "../src/index.ts";

const v = (id: string, name: string, type: Variable["type"], valuesByMode: Record<string, unknown>, collectionId = "c1", codeSyntax?: Record<string, string>): Variable =>
  ({ id, name, type, collectionId, valuesByMode, ...(codeSyntax ? { codeSyntax } : {}) });

const doc = {
  modelVersion: 1, name: "T", rootId: "0:0", nodes: {}, paths: {}, assets: {},
  variableCollections: {
    c1: { id: "c1", name: "Farben", modes: [{ id: "l", name: "Light" }, { id: "d", name: "Dark" }], defaultModeId: "l" },
    c2: { id: "c2", name: "Maße", modes: [{ id: "m", name: "Standard" }] },
  },
  variables: {
    a: v("a", "Brand/Primary", "color", { l: { r: 0, g: 0.4, b: 1, a: 1 }, d: { r: 0.4, g: 0.6, b: 1, a: 1 } }),
    b: v("b", "Text/Link", "color", { l: { alias: "a" }, d: { alias: "a" } }),
    x: v("x", "Fremd", "color", { l: { alias: "ext:123" } }),
    r: v("r", "Radius/Medium", "number", { m: 4 }, "c2"),
    s: v("s", "Spacing/L", "number", { m: 16 }, "c2"),
    o: v("o", "Opacity/Disabled", "number", { m: 0.4 }, "c2"),
    f: v("f", "Font/Family", "string", { m: "Segoe UI" }, "c2"),
    k: v("k", "Alt", "color", { l: { r: 1, g: 0, b: 0, a: 1 } }, "c1", { WEB: "var(--brand-primary)" }),
  },
} satisfies MoqliDocument;

describe("Token-Export", () => {
  it("CSS: Standard-Mode in :root, weitere Modes je Collection, Aliase als var()", () => {
    const r = exportTokens(doc, "css");
    expect(r.text).toContain("--brand-primary: #0066ff;");
    expect(r.text).toContain("--text-link: var(--brand-primary);");
    expect(r.text).toContain('[data-farben="dark"] {\n  --brand-primary: #6699ff;');
    expect(r.text).toContain("--radius-medium: 4px;");
    expect(r.text).toContain("--opacity-disabled: 0.4;");
    expect(r.text).toContain('--font-family: "Segoe UI";');
    expect(r.text).not.toContain("--fremd");
    // gleicher Code-Name, anderer Wert → Warnung; Alias außerhalb der Datei → Warnung
    expect(r.warnings.some((w) => w.startsWith("--brand-primary:"))).toBe(true);
    expect(r.warnings.some((w) => w.startsWith("Fremd:"))).toBe(true);
  });

  it("Tailwind: @theme mit Namensräumen", () => {
    const r = exportTokens(doc, "tailwind");
    expect(r.text).toContain("@theme inline {");
    expect(r.text).toContain("--color-brand-primary: var(--brand-primary);");
    expect(r.text).toContain("--radius-radius-medium: var(--radius-medium);");
    expect(r.text).toContain("--spacing-spacing-l: var(--spacing-l);");
    expect(r.text).not.toMatch(/--\w+-opacity-disabled/);
  });

  it("JSON: W3C-Gruppen, Aliase als Verweis, Modes in $extensions", () => {
    const r = exportTokens(doc, "json");
    const j = JSON.parse(r.text);
    expect(j.Brand.Primary).toMatchObject({ $type: "color", $value: "#0066ff", $extensions: { "app.moqli": { cssVar: "--brand-primary", modes: { Dark: "#6699ff" } } } });
    expect(j.Text.Link.$value).toBe("{Brand.Primary}");
    expect(j.Radius.Medium).toMatchObject({ $type: "dimension", $value: "4px" });
    expect(j.Opacity.Disabled).toMatchObject({ $type: "number", $value: 0.4 });
  });
});
