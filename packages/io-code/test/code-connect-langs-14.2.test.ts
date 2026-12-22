import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { cleanSnippets, codeConnectSnippet, connectProps, connectCodeComponents, scanReactSource, snippetText, type ConnectLink } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

function makeDoc(): MoqliDocument {
  return {
    modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
    nodes: {
      d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
      set: node("set", "component-set", "p", "a", { name: "Formular/Button", componentProps: [
        { id: "icon", name: "Show Icon", type: "boolean", default: true },
        { id: "lbl", name: "Label", type: "text", default: "OK" },
      ] }),
      v1: node("v1", "component", "set", "a", { name: "Variant=Primary, Disabled=False" }),
      v2: node("v2", "component", "set", "b", { name: "Variant=Secondary, Disabled=True", transform: [1, 0, 0, 1, 0, 40] }),
      star: node("star", "component", "p", "c", { name: "Icons/Star" }),
      screen: node("screen", "frame", "p", "d", { name: "Seite" }),
      i1: node("i1", "instance", "screen", "a", { component: { componentId: "v2", overrides: [], props: { icon: false, lbl: "Speichern" } } }),
      i2: node("i2", "instance", "screen", "b", { component: { componentId: "v1", overrides: [], props: {} } }),
    },
  } as unknown as MoqliDocument;
}

describe("Code Connect je Sprache (Welle 14.2)", () => {
  it("liest Varianten und Eigenschaften mit Standardwerten", () => {
    const props = connectProps(makeDoc(), "set");
    expect(props.map((p) => [p.key, p.kind, p.default])).toEqual([
      ["variant:Variant", "variant", "Primary"], ["variant:Disabled", "variant", "False"],
      ["icon", "boolean", true], ["lbl", "text", "OK"],
    ]);
  });

  it("schreibt ohne Zuordnung nach Namenskonvention in jeder Sprache", () => {
    const doc = makeDoc();
    const i1 = doc.nodes["i1"]!;
    expect(codeConnectSnippet(doc, i1, undefined, "react")!.code).toBe(`<Button\n  variant="Secondary"\n  disabled\n  showIcon={false}\n  label="Speichern"\n/>`);
    expect(codeConnectSnippet(doc, i1, undefined, "swiftui")!.code).toBe(`Button(\n    variant: .secondary,\n    disabled: true,\n    showIcon: false,\n    label: "Speichern"\n)`);
    expect(codeConnectSnippet(doc, i1, undefined, "compose")!.code).toContain(`variant = ButtonVariant.Secondary`);
    const fluent = codeConnectSnippet(doc, i1, undefined, "fluent")!;
    expect(fluent.imports).toEqual([`import { Button } from "@fluentui/react-components";`]);
    expect(fluent.connected).toBe(false);
    // Standardwerte entfallen
    expect(codeConnectSnippet(doc, doc.nodes["i2"]!, undefined, "react-native")!.code).toBe("<Button />");
  });

  it("übernimmt die React-Zuordnung aus „Repo verbinden“ und setzt Inhalte als children", () => {
    const doc = makeDoc();
    const src = `export function Button({ variant = "primary", disabled = false, children }: { variant?: "primary" | "secondary"; disabled?: boolean; children?: React.ReactNode }) { return null; }`;
    const c = connectCodeComponents(doc, scanReactSource(src, "src/Button.tsx")).connections[0]!;
    const link: ConnectLink = { component: c.component, path: c.path, props: c.props };
    const r = codeConnectSnippet(doc, doc.nodes["i1"]!, link, "react")!;
    expect(r.connected).toBe(true);
    expect(r.imports).toEqual([`import { Button } from "src/Button";`]);
    expect(r.code).toBe(`<Button variant="secondary" disabled showIcon={false}>Speichern</Button>`);
    // SwiftUI: Inhalt als Text im Block
    expect(codeConnectSnippet(doc, doc.nodes["i1"]!, link, "swiftui")!.code).toBe(`Button(variant: .secondary, disabled: true, showIcon: false) {\n    Text("Speichern")\n}`);
  });

  it("nimmt eigene Namen, Werte und Vorlagen der Sprache", () => {
    const doc = makeDoc();
    const link: ConnectLink = {
      snippets: {
        swiftui: { component: "PrimaryButton", import: "import DesignSystem", props: { "variant:Variant": { prop: "style", values: { Secondary: ".outline" } }, lbl: { prop: "title" } } },
        compose: { component: "AppButton", template: `AppButton(text = "{{title}}", enabled = !{{disabled}}, style = {{Variant}})`, props: { lbl: { prop: "title" } } },
        fluent: { component: "Button", props: { "variant:Variant": { prop: "appearance", values: { Primary: "primary", Secondary: "outline" } } } },
      },
    };
    const s = codeConnectSnippet(doc, doc.nodes["i1"]!, link, "swiftui")!;
    expect(s.connected).toBe(true);
    expect(s.code).toContain(`style: .outline`);
    expect(s.code).toContain(`title: "Speichern"`);
    expect(snippetText(s).startsWith("import DesignSystem\n\nPrimaryButton(")).toBe(true);
    const k = codeConnectSnippet(doc, doc.nodes["i1"]!, link, "compose")!;
    expect(k.template).toBe(true);
    expect(k.code).toBe(`AppButton(text = "Speichern", enabled = !true, style = AppButtonVariant.Secondary)`);
    expect(codeConnectSnippet(doc, doc.nodes["i1"]!, link, "fluent")!.code).toContain(`appearance="outline"`);
  });

  it("zeigt an einer Komponente selbst nur die Varianten und kennt Einzelkomponenten", () => {
    const doc = makeDoc();
    expect(codeConnectSnippet(doc, doc.nodes["v2"]!, undefined, "react")!.code).toBe(`<Button variant="Secondary" disabled />`);
    expect(codeConnectSnippet(doc, doc.nodes["star"]!, undefined, "swiftui")!.code).toBe("Star()");
    expect(codeConnectSnippet(doc, doc.nodes["screen"]!, undefined, "react")).toBeUndefined();
  });

  it("räumt leere Einträge vor dem Speichern weg", () => {
    expect(cleanSnippets({ react: { component: " ", props: { a: { prop: "" } } } })).toBeUndefined();
    expect(cleanSnippets({ swiftui: { component: " Foo ", props: { a: { prop: "x" }, b: { prop: " " } } } })).toEqual({ swiftui: { component: "Foo", props: { a: { prop: "x" } } } });
  });
});
