import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { detectFormat, exportTranslations, languageStats, mergeTranslations, parseTranslations } from "../src/index.ts";

const style = { fontFamily: "Inter", fontStyle: "Regular", fontSize: 10, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } };
const node = (id: string, parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (id: string, key: string, characters: string) => node(id, "p", { type: "text", text: { characters, key, autoResize: "width-and-height", style } });
const doc = (): MoqliDocument => ({
  modelVersion: 2, name: "App", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
  languages: { en: { code: "en", name: "Englisch", source: true }, de: { code: "de", name: "Deutsch" }, ar: { code: "ar", name: "Arabisch" } },
  translations: { "login.title": { de: "Anmelden" }, "login": { de: "Login & Co" } },
  nodes: Object.fromEntries([node("d", null, { type: "document" }), node("p", "d", { type: "page" }),
    text("a", "login.title", "Sign in"), text("b", "login.hint", "Use <your> e-mail"), text("c", "login", "Login & more")].map((n) => [n.id, n])),
});

describe("Übersetzungsdateien", () => {
  it("schreibt flaches und verschachteltes JSON und XLIFF; liest sie wieder", () => {
    const d = doc();
    expect(JSON.parse(exportTranslations(d, "en", "json"))).toEqual({ login: "Login & more", "login.hint": "Use <your> e-mail", "login.title": "Sign in" });
    expect(JSON.parse(exportTranslations(d, "de", "json"))).toEqual({ login: "Login & Co", "login.title": "Anmelden" });
    expect(JSON.parse(exportTranslations(d, "de", "json", { fallbackToSource: true }))["login.hint"]).toBe("Use <your> e-mail");
    const nested = exportTranslations(d, "en", "nested");
    expect(JSON.parse(nested)).toEqual({ login: { _: "Login & more", hint: "Use <your> e-mail", title: "Sign in" } });
    expect(detectFormat(nested)).toBe("nested");
    expect(parseTranslations(nested).messages).toEqual(JSON.parse(exportTranslations(d, "en", "json")));
    const xlf = exportTranslations(d, "de", "xliff");
    expect(xlf).toContain(`source-language="en" target-language="de"`);
    expect(xlf).toContain("<source>Use &lt;your&gt; e-mail</source>");
    expect(detectFormat(xlf, "de.xlf")).toBe("xliff");
    expect(parseTranslations(xlf)).toEqual({ lang: "de", messages: { login: "Login & Co", "login.title": "Anmelden" }, warnings: [] });
    expect(() => parseTranslations("[1]", "json")).toThrow(/JSON-Objekt/);
  });

  it("übernimmt Übersetzungen mit Prüfung und zählt den Stand je Sprache", () => {
    const d = doc();
    const r = mergeTranslations(d, "de", { "login.title": "Anmelden", "login.hint": "Mit E-Mail {x}", "neu.key": "Neu", login: "{n, plural, one {#}}" });
    expect(r).toMatchObject({ added: 1, updated: 0, unchanged: 1, unknown: ["neu.key"] });
    expect(r.entries["neu.key"]).toEqual({ de: "Neu" });
    expect(r.entries["login.hint"]).toBeUndefined(); // Platzhalter gibt es in der Quelle nicht → Fehler
    expect(r.problems.map((p) => [p.key, p.severity])).toEqual([["login.hint", "error"], ["login", "error"]]);
    expect(languageStats(d)).toEqual([
      { code: "en", name: "Englisch", source: true, rtl: false, translated: 3, missing: 0 },
      { code: "ar", name: "Arabisch", source: false, rtl: true, translated: 0, missing: 3 },
      { code: "de", name: "Deutsch", source: false, rtl: false, translated: 2, missing: 1 },
    ]);
  });
});
