import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Node } from "@moqli/model";
import { DEFAULT_TEXT_STYLE, FontLibrary } from "@moqli/text";
import { paragraphsIn, textFields } from "../src/textedit.ts";

const req = createRequire(import.meta.url);
const interDir = dirname(req.resolve("@expo-google-fonts/inter/package.json", { paths: [join(import.meta.dirname, "../../server")] }));
const lib = new FontLibrary();
lib.add(readFileSync(join(interDir, "400Regular/Inter_400Regular.ttf")));

const node = (characters: string): Node => ({
  id: "t", type: "text", name: "", parentId: "p", position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 200, y: 20 }, fills: [], effects: [], clipsContent: false, isMask: false,
  text: { characters, autoResize: "height", style: DEFAULT_TEXT_STYLE },
});

describe("Absätze im Editor", () => {
  it("findet Absätze eines Bereichs", () => {
    expect(paragraphsIn("A\nB\nC", 0, 0)).toEqual([0, 0]);
    expect(paragraphsIn("A\nB\nC", 2, 4)).toEqual([1, 2]);
  });

  it("setzt Listen für den Bereich oder den ganzen Text", () => {
    const n = node("A\nB\nC");
    expect(textFields(lib, n, { list: "unordered" }, {}).fields.text?.paragraphs).toEqual([{ list: "unordered" }, { list: "unordered" }, { list: "unordered" }]);
    expect(textFields(lib, n, { list: "ordered", range: [2, 3] }, {}).fields.text?.paragraphs).toEqual([null, { list: "ordered" }]);
    const listed = { ...n, text: { ...n.text!, paragraphs: [{ list: "ordered" as const }] } };
    expect(textFields(lib, listed, { list: null }, {}).fields.text?.paragraphs).toBeUndefined();
  });

  it("übernimmt Kürzen und Absatzabstand und entfernt leere Werte", () => {
    const r = textFields(lib, node("A\nB"), { block: { truncate: true, maxLines: 1, paragraphSpacing: 8 } }, {});
    expect(r.fields.text).toMatchObject({ truncate: true, maxLines: 1, paragraphSpacing: 8 });
    expect(r.fields.size?.y).toBe(19);
    const off = textFields(lib, { ...node("A\nB"), text: r.fields.text! }, { block: { truncate: false, maxLines: undefined } }, {});
    expect(off.fields.text).not.toHaveProperty("truncate");
    expect(off.fields.text).not.toHaveProperty("maxLines");
    expect(off.fields.size?.y).toBe(19 * 2 + 8);
  });
});
