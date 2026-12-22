import { describe, expect, it } from "vitest";
import { localEntries } from "../src/fonts.ts";

const lf = (family: string, style: string) => ({ family, style, postscriptName: `${family}-${style}`.replace(/\s/g, ""), blob: async () => new Blob() });

describe("Lokale Schriften", () => {
  it("ergänzen den Katalog, ohne Familien der Organisation zu überdecken", () => {
    const org = [{ id: "1", family: "Inter", style: "Regular", weight: 400, italic: false, builtin: true, bytes: 1 }];
    const list = localEntries([lf("Inter", "Bold"), lf("Avenir Next", "Regular"), lf("Avenir Next", "Demi Bold Italic"), lf("Avenir Next", "Bold Condensed"), lf("Avenir Next", "Regular")], org);
    expect(list.map((f) => `${f.family}/${f.style}/${f.weight}/${f.italic}`)).toEqual(["Avenir Next/Regular/400/false", "Avenir Next/Semi Bold Italic/600/true"]);
    expect(list[0]!.id).toBe("local:AvenirNext-Regular");
    expect(list[0]!.local?.postscriptName).toBe("AvenirNext-Regular");
  });
});
