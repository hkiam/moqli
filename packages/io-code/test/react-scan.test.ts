import { describe, expect, it } from "vitest";
import { scanReactComponents, scanReactSource } from "../src/react-scan.ts";

describe("React-Komponenten einlesen", () => {
  it("liest Props aus Interface, Typ, Inline und forwardRef", () => {
    const src = `
import * as React from "react";
type Size = "s" | "m" | "l";
/** Knopf */
export interface ButtonProps extends BaseProps {
  /** Variante */
  variant?:
    | "primary"
    | "secondary";
  size?: Size;
  disabled?: boolean;
  label: string;
  icon?: React.ReactNode;
  onClick?: (e: React.MouseEvent) => void;
  count?: number;
  style?: React.CSSProperties;
}
interface BaseProps { id?: string }
export function Button({ variant = "primary", size = 'm', disabled = false, ...rest }: ButtonProps) { return <button />; }

type CardProps = { title: string; children?: React.ReactNode; elevated?: boolean };
export const Card = ({ title, elevated = true }: CardProps) => <div />;

export const Input = React.forwardRef<HTMLInputElement, { value?: string; invalid?: boolean }>(function Input(props, ref) { return <input ref={ref} />; });

export const Badge: React.FC<{ tone: "info" | "danger" }> = (props) => <span />;
function Tag(props: { text: string }) { return <i />; }
export { Tag };
function helper() {}
`;
    const comps = scanReactSource(src, "src/ui.tsx");
    expect(comps.map((c) => c.name).sort()).toEqual(["Badge", "Button", "Card", "Input", "Tag"]);
    const b = comps.find((c) => c.name === "Button")!;
    const p = Object.fromEntries(b.props.map((x) => [x.name, x]));
    expect(p.variant).toMatchObject({ type: "enum", values: ["primary", "secondary"], optional: true, default: "primary" });
    expect(p.size).toMatchObject({ type: "enum", values: ["s", "m", "l"], default: "m" });
    expect(p.disabled).toMatchObject({ type: "boolean", default: false });
    expect(p.label).toMatchObject({ type: "string", optional: false });
    expect(p.icon!.type).toBe("node");
    expect(p.onClick!.type).toBe("function");
    expect(p.count!.type).toBe("number");
    expect(p.style!.type).toBe("other");
    expect(p.id!.type).toBe("string"); // geerbt
    const card = comps.find((c) => c.name === "Card")!;
    expect(card.props.map((x) => [x.name, x.type, x.default])).toEqual([["title", "string", undefined], ["children", "node", undefined], ["elevated", "boolean", true]]);
    expect(comps.find((c) => c.name === "Input")!.props.map((x) => x.name)).toEqual(["value", "invalid"]);
    expect(comps.find((c) => c.name === "Badge")!.props[0]).toMatchObject({ name: "tone", type: "enum", values: ["info", "danger"] });
    expect(comps.find((c) => c.name === "Tag")!.props[0]).toMatchObject({ name: "text", type: "string" });
  });

  it("überspringt Stories, Tests und Typdeklarationen", () => {
    const f = (path: string) => ({ path, text: "export function Foo(props: { a: string }) { return null; }" });
    expect(scanReactComponents([f("a/Foo.stories.tsx"), f("a/Foo.test.tsx"), f("a/x.d.ts"), f("a/Foo.tsx")]).map((c) => c.path)).toEqual(["a/Foo.tsx"]);
  });
});
