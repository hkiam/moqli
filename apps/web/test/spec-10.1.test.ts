import { describe, expect, it } from "vitest";
import { newSpecNode, type MoqliDocument, type Node } from "@moqli/model";
import { CODE_TEMPLATE, filterCandidates, insertBlock, prefixLines, refCandidates, specNameAfter, TABLE_TEMPLATE, wrapSelection } from "../src/spec-edit.ts";

describe("Spec-Editor: Textoperationen (Welle 10.1)", () => {
  it("umschließt die Auswahl und entfernt die Auszeichnung wieder", () => {
    const a = wrapSelection("ein Wort hier", 4, 8, "**");
    expect(a).toEqual({ text: "ein **Wort** hier", start: 6, end: 10 });
    expect(wrapSelection(a.text, a.start, a.end, "**")).toEqual({ text: "ein Wort hier", start: 4, end: 8 });
    expect(wrapSelection("x", 1, 1, "*")).toEqual({ text: "x*Text*", start: 2, end: 6 });
  });

  it("setzt Präfixe je Zeile, ersetzt Listen- und Überschriftsarten, schaltet zurück", () => {
    const t = "eins\nzwei\ndrei";
    const r = prefixLines(t, 0, 9, "- ");
    expect(r.text).toBe("- eins\n- zwei\ndrei");
    expect(prefixLines(r.text, 0, 12, "- ").text).toBe(t);
    expect(prefixLines("- eins", 0, 0, "- [ ] ").text).toBe("- [ ] eins");
    expect(prefixLines("# Titel", 3, 3, "## ").text).toBe("## Titel");
  });

  it("fügt Blöcke mit Leerzeilen ein und markiert den Platzhalter", () => {
    const r = insertBlock("Text", 4, TABLE_TEMPLATE, "Spalte");
    expect(r.text).toBe(`Text\n\n${TABLE_TEMPLATE}`);
    expect(r.text.slice(r.start, r.end)).toBe("Spalte");
    const c = insertBlock("a\n\nb", 2, CODE_TEMPLATE, "Code");
    expect(c.text).toBe(`a\n\n${CODE_TEMPLATE}\n\nb`);
  });

  it("Name folgt der Überschrift, solange er nicht eigens vergeben wurde", () => {
    expect(specNameAfter({ name: "Spec", spec: { markdown: "" } }, "# Login")).toBe("Login");
    expect(specNameAfter({ name: "Login", spec: { markdown: "# Login" } }, "# Anmelden")).toBe("Anmelden");
    expect(specNameAfter({ name: "Eigener Name", spec: { markdown: "# Login" } }, "# Anmelden")).toBe("Eigener Name");
  });
});

const node = (id: string, type: Node["type"], parentId: string | null, name = id, position = "a"): Node => ({
  id, type, name, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false,
});

describe("Spec-Editor: „@“-Verweise", () => {
  const doc: MoqliDocument = {
    modelVersion: 1, name: "", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {},
    nodes: {
      d: node("d", "document", null), p: node("p", "page", "d", "Seite"), q: { ...node("q", "page", "d", "Intern", "b"), internal: true },
      f1: node("f1", "frame", "p", "Login"), f2: node("f2", "frame", "p", "Login-Fehler", "b"), t: node("t", "text", "p", "Titel", "c"),
      sec: node("sec", "section", "p", "Flows", "d"), f3: node("f3", "frame", "sec", "Start"), inner: node("inner", "frame", "f1", "Innen"),
      c1: node("c1", "component", "inner", "Button"), x: node("x", "frame", "q", "Versteckt"),
      s: newSpecNode({ id: "s", parentId: "p", position: "e", x: 0, y: 0 }),
    },
  };
  it("bietet oberste Rahmen, Sections, Rahmen in Sections und Komponenten an", () => {
    expect(refCandidates(doc).map((c) => c.id).sort()).toEqual(["c1", "f1", "f2", "f3", "sec"]);
  });
  it("sortiert Treffer am Namensanfang vor Teilstrings, kürzere zuerst", () => {
    const list = refCandidates(doc);
    expect(filterCandidates(list, "log").map((c) => c.name)).toEqual(["Login", "Login-Fehler"]);
    expect(filterCandidates(list, "fehler").map((c) => c.name)).toEqual(["Login-Fehler"]);
    expect(filterCandidates(list, "", 2)).toHaveLength(2);
  });
});
