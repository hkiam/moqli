import { describe, expect, it } from "vitest";
import {
  applyPlan, brokenRefs, inlineText, insertMention, isMarkdownFile, markdownFileName, mentionAt, newSpecNode, nodeLink, nodeLinkMarkdown, parseInline, parseMarkdown,
  parseNodeLink, planOps, specOutline, specRefs, specTaskList, specTasks, specTitle, toggleTask, type MoqliDocument, type Node,
} from "../src/index.ts";

const MD = `# Anmeldung

Ziel: **schnell** anmelden mit *E-Mail* und \`Passwort\`.
Zweite Zeile.

## Screens

- [Login](moqli://node/1:2) und [Fehler](moqli://node/9:9)
- Unterpunkt
  - verschachtelt mit [Login](moqli://node/1:2)
1. erster
2. zweiter

## Aufgaben

- [ ] Fehlermeldung bei falschem Passwort
- [x] Link „Passwort vergessen“
- [ ]

| Feld | Pflicht | Länge |
| :--- | :---: | ---: |
| E-Mail | ja | 254 |
| Passwort \\| PIN | ja |

\`\`\`ts
const a = 1;
\`\`\`

> Hinweis: siehe <https://example.org>

---
`;

describe("Spec-Markdown (Welle 10.1)", () => {
  it("zerlegt Überschriften, Absätze, Listen, Aufgaben, Tabellen, Code, Zitate und Linien", () => {
    const b = parseMarkdown(MD);
    expect(b.map((x) => x.t)).toEqual(["heading", "paragraph", "heading", "list", "list", "heading", "list", "table", "code", "quote", "hr"]);
    const p = b[1]!;
    expect(p.t === "paragraph" && p.content.map((x) => x.t)).toEqual(["text", "strong", "text", "em", "text", "code", "text"]);
    expect(p.t === "paragraph" && inlineText(p.content)).toBe("Ziel: schnell anmelden mit E-Mail und Passwort. Zweite Zeile.");
    const list = b[3]!;
    expect(list.t === "list" && list.items[1]!.children?.[0]?.t).toBe("list");
    const ol = b[4]!;
    expect(ol.t === "list" && ol.ordered).toBe(true);
    const tasks = b[6]!;
    expect(tasks.t === "list" && tasks.items.map((i) => i.checked)).toEqual([false, true, false]);
    const table = b[7]!;
    expect(table.t === "table" && table.align).toEqual(["left", "center", "right"]);
    expect(table.t === "table" && table.rows.map((r) => r.map(inlineText))).toEqual([["E-Mail", "ja", "254"], ["Passwort | PIN", "ja", ""]]);
    const code = b[8]!;
    expect(code.t === "code" && [code.lang, code.text]).toEqual(["ts", "const a = 1;"]);
    const q = b[9]!;
    expect(q.t === "quote" && q.blocks[0]!.t === "paragraph" && q.blocks[0]!.content.some((x) => x.t === "link" && x.href === "https://example.org")).toBe(true);
    expect(b[2]!.line).toBe(5);
  });

  it("Inline: Escapes, snake_case, Links mit Klammern im Text", () => {
    expect(inlineText(parseInline("a\\*b\\* snake_case_name"))).toBe("a*b* snake_case_name");
    const l = parseInline("[Seite [neu]](moqli://node/3:4)")[0]!;
    expect(l).toMatchObject({ t: "link", href: "moqli://node/3:4" });
    expect(l.t === "link" && inlineText(l.children)).toBe("Seite [neu]");
    expect(parseInline("zwei  \numbruch").map((x) => x.t)).toEqual(["text", "br", "text"]);
    expect(parseInline("~~weg~~")[0]!.t).toBe("del");
  });

  it("Verweise, Gliederung, Aufgaben, Titel", () => {
    expect(specRefs(MD)).toEqual([{ id: "1:2", label: "Login" }, { id: "9:9", label: "Fehler" }]);
    expect(brokenRefs(MD, (id) => id === "1:2")).toEqual([{ id: "9:9", label: "Fehler" }]);
    expect(specOutline(MD).map((h) => [h.level, h.text])).toEqual([[1, "Anmeldung"], [2, "Screens"], [2, "Aufgaben"]]);
    expect(specTasks(MD)).toEqual({ total: 2, done: 1 });
    expect(specTaskList(MD)[1]).toEqual({ text: "Link „Passwort vergessen“", done: true });
    expect(specTitle(MD)).toBe("Anmeldung");
    expect(specTitle("nur **Text**")).toBe("nur Text");
    expect(specTitle("")).toBeUndefined();
  });

  it("Links auf Ebenen", () => {
    expect(nodeLink("1:2")).toBe("moqli://node/1:2");
    expect(parseNodeLink("moqli://node/1:2")).toBe("1:2");
    expect(parseNodeLink("https://x.de")).toBeUndefined();
    expect(nodeLinkMarkdown("1:2", "Liste [alt]")).toBe("[Liste \\[alt\\]](moqli://node/1:2)");
    expect(specRefs(nodeLinkMarkdown("1:2", "Liste [alt]"))).toEqual([{ id: "1:2", label: "Liste [alt]" }]);
  });

  it("„@“-Erwähnung erkennen und einsetzen", () => {
    const text = "Siehe @Log und mehr";
    const m = mentionAt(text, 10)!;
    expect(m).toEqual({ start: 6, query: "Log" });
    const r = insertMention(text, m, "1:2", "Login");
    expect(r.text).toBe("Siehe [Login](moqli://node/1:2) und mehr");
    expect(r.text.slice(0, r.caret)).toBe("Siehe [Login](moqli://node/1:2)");
    expect(mentionAt("mail@firma.de", 13)).toBeUndefined();
    expect(mentionAt("@", 1)).toEqual({ start: 0, query: "" });
  });

  it("Aufgabe abhaken", () => {
    const md = "- [ ] a\n- [x] b\ntext";
    expect(toggleTask(md, 0, true)).toBe("- [x] a\n- [x] b\ntext");
    expect(toggleTask(md, 1, false)).toBe("- [ ] a\n- [ ] b\ntext");
    expect(toggleTask(md, 2, true)).toBe(md);
  });

  it("Dateinamen", () => {
    expect(markdownFileName("Anmeldung.md")).toBe("Anmeldung");
    expect(isMarkdownFile({ name: "a.MD" })).toBe(true);
    expect(isMarkdownFile({ name: "a.txt", type: "text/markdown" })).toBe(true);
    expect(isMarkdownFile({ name: "a.png", type: "image/png" })).toBe(false);
  });
});

const base = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: "a", visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {},
  nodes: { "0:0": base("0:0", "document", null), "0:1": base("0:1", "page", "0:0"), "1:1": base("1:1", "frame", "0:1"), s: newSpecNode({ id: "s", parentId: "0:1", position: "b", x: 400, y: 0, markdown: "# Alt\n" }) },
});
let n = 0;
const newId = () => `n${++n}`;

describe("Spec über Befehle (propose_changes, update_spec)", () => {
  it("legt eine Spec auf der Seite an; der Name folgt der Überschrift", () => {
    const plan = planOps(doc(), [{ op: "create", ref: "spec", type: "spec", parent: "0:1", props: { markdown: "# Neu\n\nText", x: 10, y: 20, width: 500 } }], { newId });
    const d = applyPlan(doc(), plan);
    const s = d.nodes[plan.refs["spec"]!]!;
    expect(s).toMatchObject({ type: "spec", name: "Neu", spec: { markdown: "# Neu\n\nText" }, size: { x: 500, y: 640 } });
    expect(s.transform.slice(4)).toEqual([10, 20]);
  });

  it("ändert den Inhalt; Specs nur auf Seiten, markdown nur an Specs", () => {
    const plan = planOps(doc(), [{ op: "update", id: "s", props: { markdown: "# Ganz neu" } }], { newId });
    expect(applyPlan(doc(), plan).nodes["s"]).toMatchObject({ name: "Ganz neu", spec: { markdown: "# Ganz neu" } });
    // eigener Name bleibt
    const d0 = doc(); d0.nodes["s"]!.name = "Meine Spec";
    expect(applyPlan(d0, planOps(d0, [{ op: "update", id: "s", props: { markdown: "# X" } }], { newId })).nodes["s"]!.name).toBe("Meine Spec");
    expect(() => planOps(doc(), [{ op: "create", type: "spec", parent: "1:1" }], { newId })).toThrow(/Seite/);
    expect(() => planOps(doc(), [{ op: "update", id: "1:1", props: { markdown: "x" } }], { newId })).toThrow(/nur an Spec/);
  });
});
