import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { buildDocsPage, connectCodeComponents, docComponents, generateStories, scanReactSource } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

function makeDoc(): MoqliDocument {
  return {
    modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, styles: {},
    variableCollections: { c: { id: "c", name: "Farben", modes: [{ id: "h", name: "Hell" }, { id: "k", name: "Dunkel" }], defaultModeId: "h" } },
    variables: {
      v1: { id: "v1", name: "brand/primary", collectionId: "c", type: "color", valuesByMode: { h: { r: 0, g: 0.4, b: 1, a: 1 }, k: { r: 0.6, g: 0.7, b: 1, a: 1 } } },
      v2: { id: "v2", name: "link", collectionId: "c", type: "color", valuesByMode: { h: { alias: "v1" }, k: { alias: "v1" } } },
    },
    nodes: {
      d: node("d", "document", null, "!"), p: node("p", "page", "d", "a", { name: "Grundlagen" }),
      set: node("set", "component-set", "p", "a", { name: "Formular/Button", ext: { figma: { description: "Primäre Aktion <wichtig>" } }, componentProps: [{ id: "lbl", name: "Label", type: "text", default: "OK" }] }),
      v1n: node("v1n", "component", "set", "a", { name: "Variant=Primary, Size=MD" }),
      v2n: node("v2n", "component", "set", "b", { name: "Variant=Secondary, Size=MD" }),
      hid: node("hid", "component", "p", "b", { name: "_intern" }),
    },
  } as unknown as MoqliDocument;
}
const source = `export function Button({ variant = "primary", label }: { variant?: "primary" | "secondary"; size?: "sm" | "md"; label: string }) { return null }`;

describe("Doku-Seite und Stories", () => {
  it("listet Komponenten mit Varianten, Eigenschaften, Code und Tokens", () => {
    const doc = makeDoc();
    const r = connectCodeComponents(doc, scanReactSource(source, "src/Button.tsx"));
    const codeLinks = Object.fromEntries(r.connections.map((c) => [c.nodeId, { component: c.component, path: c.path, props: c.props }]));
    expect(docComponents(doc).map((c) => c.node.id)).toEqual(["set"]);
    const { html } = buildDocsPage(doc, { title: "Kit <1>", codeLinks, image: (id) => `/img/${id}.png` });
    expect(html).toContain("<title>Kit &lt;1&gt; – Komponenten</title>");
    expect(html).toContain("Primäre Aktion &lt;wichtig&gt;");
    expect(html).toContain('src="/img/set.png"');
    expect(html).toContain("<span>Secondary</span>");
    expect(html).toContain("import { Button } from &quot;./src/Button&quot;;");
    expect(html).toContain("&lt;Button size=&quot;md&quot; label=&quot;OK&quot; /&gt;");
    expect(html).toContain("var(--brand-primary)");
    expect(html).toContain("→ brand/primary");
    expect(html).not.toContain("_intern");
  });

  it("erzeugt Storybook-Stories je Variante", () => {
    const doc = makeDoc();
    const r = connectCodeComponents(doc, scanReactSource(source, "src/Button.tsx"));
    const c = docComponents(doc, { set: { component: "Button", path: "src/Button.tsx", props: r.connections[0]!.props } })[0]!;
    const s = generateStories(doc, c, "Kit")!;
    expect(s.path).toBe("src/Button.stories.tsx");
    expect(s.text).toContain('import { Button } from "./Button";');
    expect(s.text).toContain('title: "Kit/Formular/Button"');
    expect(s.text).toContain('args: { label: "OK" }');
    expect(s.text).toContain('export const PrimaryMD: Story = { args: { variant: "primary", size: "md" } };');
    expect(s.text).toContain('export const SecondaryMD: Story = { args: { variant: "secondary", size: "md" } };');
  });
});
