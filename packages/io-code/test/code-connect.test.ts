import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { connectCodeComponents, generateReact, scanReactSource } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});

const source = `
import type { ReactNode } from "react";
export interface ButtonProps {
  variant?: "primary" | "secondary";
  size?: "sm" | "md";
  disabled?: boolean;
  showIcon?: boolean;
  label: string;
  onClick?: () => void;
}
export function Button({ variant = "primary", size = "md", disabled = false, showIcon = true, label }: ButtonProps) { return null; }
export const Card = ({ title, children }: { title?: string; children?: ReactNode }) => null;
export function Unused() { return null; }
`;

function makeDoc(): MoqliDocument {
  return {
    modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
    nodes: {
      d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
      set: node("set", "component-set", "p", "a", { name: "Formular/Button", componentProps: [
        { id: "icon", name: "Show Icon", type: "boolean", default: true },
        { id: "lbl", name: "Label", type: "text", default: "OK" },
      ] }),
      v1: node("v1", "component", "set", "a", { name: "Variant=Primary, Size=MD, Disabled=False" }),
      v2: node("v2", "component", "set", "b", { name: "Variant=Secondary, Size=SM, Disabled=True" }),
      card: node("card", "component", "p", "b", { name: "Card", componentProps: [{ id: "body", name: "Inhalt", type: "slot", default: "" }, { id: "t", name: "Title", type: "text", default: "Titel" }] }),
      slot: node("slot", "frame", "card", "a", { propRefs: { slot: "body" } }),
      lone: node("lone", "component", "p", "c", { name: "Badge" }),
      screen: node("screen", "frame", "p", "d", { name: "Seite" }),
      i1: node("i1", "instance", "screen", "a", { component: { componentId: "v2", overrides: [], props: { icon: false, lbl: "Speichern" } } }),
      i2: node("i2", "instance", "screen", "b", { component: { componentId: "card", overrides: [], props: { t: "Hallo" } } }),
      a: node("a", "rectangle", "i2", "a", { name: "Bild", slotOf: "body" }),
    },
  } as unknown as MoqliDocument;
}

describe("Repo verbinden", () => {
  it("ordnet Komponenten und Eigenschaften den Props zu", () => {
    const doc = makeDoc();
    const report = connectCodeComponents(doc, scanReactSource(source, "src/ui.tsx"));
    expect(report.unconnected.map((u) => u.name)).toEqual(["Badge"]);
    expect(report.unused).toEqual(["Unused"]);
    const btn = report.connections.find((c) => c.component === "Button")!;
    expect(btn.path).toBe("src/ui.tsx");
    expect(btn.props["variant:Variant"]).toMatchObject({ prop: "variant", values: { Primary: "primary", Secondary: "secondary" }, default: "primary" });
    expect(btn.props["variant:Size"]?.values).toEqual({ MD: "md", SM: "sm" });
    expect(btn.props["variant:Disabled"]).toMatchObject({ prop: "disabled", boolean: true, values: { False: "false", True: "true" } });
    expect(btn.props.icon).toMatchObject({ prop: "showIcon", kind: "boolean" });
    expect(btn.props.lbl).toMatchObject({ prop: "label", kind: "text" });
    expect(btn.missing).toEqual([]);
    const card = report.connections.find((c) => c.component === "Card")!;
    expect(card.props.body).toMatchObject({ prop: "children", kind: "slot" });
    expect(card.props.t).toMatchObject({ prop: "title", kind: "text" });
  });

  it("schreibt mit der Zuordnung echte Props", () => {
    const doc = makeDoc();
    const report = connectCodeComponents(doc, scanReactSource(source, "src/ui.tsx"));
    const codeLinks = Object.fromEntries(report.connections.map((c) => [c.nodeId, { component: c.component, path: c.path, props: c.props }]));
    const code = generateReact(doc, "screen", { styling: "tailwind", instances: "component", codeLinks });
    expect(code).toMatch(/<Button variant="secondary" size="sm" disabled showIcon=\{false\} label="Speichern"/);
    expect(code).toMatch(/<Card title="Hallo"[^>]*>\n\s+<div [^>]*data-layer="Bild" \/>\n\s+<\/Card>/);
  });
});
