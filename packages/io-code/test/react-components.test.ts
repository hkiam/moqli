import { describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { buildReactProject, componentFiles, generateComponentParts, generateReactParts, nodeToCss, propIdent, variableCssName } from "../src/index.ts";
import { suggestCodeSyntax, type Variable } from "@moqli/model";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (characters: string) => ({ characters, autoResize: "width-and-height" as const, style: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 14, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } } });
const row = { direction: "horizontal" as const, spacing: 8, padding: { top: 8, right: 8, bottom: 8, left: 8 }, primaryAlign: "start" as const, counterAlign: "center" as const, primarySizing: "fixed" as const, counterSizing: "hug" as const, wrap: false };
const col = { ...row, direction: "vertical" as const };

const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
    set: node("set", "component-set", "p", "a", { name: "Aufgabe", componentProps: [
      { id: "t", name: "✏️ Titel", type: "text", default: "Aufgabe" },
      { id: "h", name: "Titel", type: "boolean", default: true },
      { id: "f", name: "Fällig zeigen", type: "boolean", default: false },
    ] }),
    open: node("open", "component", "set", "a", { name: "Status=Offen, Wichtig=false", size: { x: 300, y: 40 }, autoLayout: row, fills: [{ type: "solid", color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] }),
    ot: node("ot", "text", "open", "a", { name: "Titel", text: text("Aufgabe"), propRefs: { characters: "t", visible: "h" }, layoutChild: { grow: 1, alignSelf: "auto", absolute: false } }),
    of: node("of", "text", "open", "b", { name: "Fällig", text: text("heute"), visible: false, propRefs: { visible: "f" } }),
    done: node("done", "component", "set", "b", { name: "Status=Erledigt, Wichtig=true", size: { x: 300, y: 40 }, autoLayout: row }),
    dt: node("dt", "text", "done", "a", { name: "Titel", text: text("Aufgabe"), propRefs: { characters: "t", visible: "h" } }),
    screen: node("screen", "frame", "p", "b", { name: "Liste", size: { x: 320, y: 400 }, autoLayout: col }),
    i1: node("i1", "instance", "screen", "a", { name: "Aufgabe", size: { x: 300, y: 40 }, component: { componentId: "done", overrides: [], props: { t: "Milch", f: true } }, layoutChild: { grow: 0, alignSelf: "stretch", absolute: false }, cornerRadius: 6, autoLayout: row }),
  },
} as unknown as MoqliDocument);

describe("Komponenten als React-Komponenten", () => {
  it("Props aus Varianten, Text und Boolean; Boolean-Achse wird boolean; Namenskonflikt → show…", () => {
    const c = generateComponentParts(doc(), "set");
    expect(c.name).toBe("Aufgabe");
    expect(c.props).toEqual([
      { name: "status", type: '"Offen" | "Erledigt"', default: "Offen" },
      { name: "wichtig", type: "boolean", default: false },
      { name: "titel", type: "string", default: "Aufgabe" },
      { name: "showTitel", type: "boolean", default: true },
      { name: "faelligZeigen", type: "boolean", default: false },
    ]);
    expect(c.tsx).toContain('export function Aufgabe({ status = "Offen", wichtig = false, titel = "Aufgabe", showTitel = true, faelligZeigen = false, className, ...rest }: AufgabeProps)');
    expect(c.tsx).toContain('if (status === "Erledigt" && wichtig) {');
    expect(c.tsx).toMatch(/\{showTitel && \(\n\s+<p className=\{styles\.titel\d*\}>\{titel\}<\/p>/);
    // ausgeblendete, aber an eine Eigenschaft gebundene Ebene bleibt im Code (bedingt)
    expect(c.tsx).toMatch(/\{faelligZeigen && \(\n\s+<p className=\{styles\.faellig\d*|\{faelligZeigen && \(\n\s+<p className=\{styles\.fällig/);
    expect(c.tsx).toContain("{...rest}");
  });

  it("Aufruf mit abweichenden Props und Lage im Elternrahmen, Abweichungen an der Wurzel als Klasse", () => {
    const parts = generateReactParts(doc(), "screen", { styling: "css", instances: "component", instanceLayout: true, componentImport: (c) => `./components/${c}` });
    expect(parts.tsx).toMatch(/<Aufgabe status="Erledigt" wichtig titel="Milch" faelligZeigen className=\{styles\.aufgabe\d*\} \/>/);
    expect(parts.css).toMatch(/\.aufgabe\d*\.aufgabe\d* \{\n  position: relative;\n  align-self: stretch;\n  border-radius: 6px;\n  width: auto;\n\}/);
    expect(parts.css).not.toMatch(/\.aufgabe \{/);
    expect(parts.components).toEqual(["set"]);
    expect(parts.tsx).toContain('import { Aufgabe } from "./components/Aufgabe";');
  });

  it("Instanzen mit Overrides im Inneren werden ausgeschrieben", () => {
    const d = doc();
    d.nodes["i1"] = { ...d.nodes["i1"]!, component: { ...d.nodes["i1"]!.component!, overrides: [{ path: ["dt"], props: { fills: [] } }] } };
    const parts = generateReactParts(d, "screen", { styling: "css", instances: "component", instanceLayout: true });
    expect(parts.tsx).not.toContain("<Aufgabe");
    expect(parts.components).toEqual([]);
  });

  it("Dateien für Komponenten samt verschachtelten; Projekt mit src/components, Sets sind keine Bildschirme", () => {
    const f = componentFiles(doc(), ["set"]);
    expect(Object.keys(f.files)).toEqual(["components/Aufgabe.tsx", "components/Aufgabe.module.css"]);
    const p = buildReactProject(doc(), { pageId: "p" });
    expect(p.screens.map((s) => s.name)).toEqual(["Liste"]);
    expect(p.components.map((c) => c.name)).toEqual(["Aufgabe"]);
    expect(p.files["src/screens/generated/Liste.tsx"]).toContain('import { Aufgabe } from "../../components/Aufgabe";');
    expect(p.files["src/screens/Liste.tsx"]).toContain('export * from "./generated/Liste";');
    expect(p.files["src/components/Aufgabe.tsx"]).toContain('export * from "./generated/Aufgabe";');
    expect(p.generated).toContain("src/components/generated/Aufgabe.tsx");
    expect(p.generated).not.toContain("src/components/Aufgabe.tsx");
    expect(JSON.parse(p.files["moqli.json"]!).pageId).toBe("p");
    expect(p.files["src/moqli/runtime.css"]).toContain("box-sizing: border-box");
  });

  it("Bezeichner, Mindestmaße, Konturen je Seite, Ersatzschrift", () => {
    expect(propIdent("① table-row")).toBe("tableRow");
    expect(propIdent("default")).toBe("defaultProp");
    // Umlaute in Variablennamen ausgeschrieben statt zerstückelt („Fläche“ → flaeche, nicht fl-che)
    const v = { id: "v", name: "Text/Sekundär Fläche", type: "color", collectionId: "c", valuesByMode: {} } as unknown as Variable;
    expect(variableCssName(v)).toBe("--text-sekundaer-flaeche");
    expect(suggestCodeSyntax(v)["WEB"]).toBe("var(--text-sekundaer-flaeche)");
    expect(propIdent("Größe")).toBe("groesse");
    const n = node("x", "frame", null, "a", { sizeLimits: { minHeight: 48 }, stroke: { paints: [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }], weight: 1, align: "inside", join: "miter", cap: "none" }, ext: { figma: { borderStrokeWeightsIndependent: true, borderBottomWeight: 2 } } } as Partial<Node>);
    const css = nodeToCss(doc(), n, { isRoot: true });
    expect(css["min-height"]).toBe("48px");
    expect(css["box-shadow"]).toBe("inset 0 -2px 0 #ff0000");
    // Modellfeld `stroke.sides` (im Editor gesetzt) hat Vorrang vor den Figma-Rohdaten
    const m = { ...n, stroke: { ...n.stroke!, align: "center" as const, sides: { top: 1, right: 0, bottom: 3, left: 0 } } };
    const css2 = nodeToCss(doc(), m, { isRoot: true });
    expect(css2["border-width"]).toBe("1px 0px 3px 0px");
    expect(css2["border-style"]).toBe("solid");
    expect(nodeToCss(doc(), doc().nodes["ot"]!)["font-family"]).toBe('"Inter", sans-serif');
  });

  it("Hover, Gedrückt und Fokus werden Pseudoklassen statt Varianten", () => {
    const d = doc();
    const fill = (r: number) => [{ type: "solid", color: { r, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }];
    Object.assign(d.nodes, {
      bset: node("bset", "component-set", "p", "c", { name: "Button" }),
      b1: node("b1", "component", "bset", "a", { name: "Typ=Primär, Zustand=Standard", autoLayout: row, fills: fill(0.2) as never }),
      b1t: node("b1t", "text", "b1", "a", { name: "Label", text: text("OK") }),
      b2: node("b2", "component", "bset", "b", { name: "Typ=Primär, Zustand=Hover", autoLayout: row, fills: fill(0.4) as never }),
      b2t: node("b2t", "text", "b2", "a", { name: "Label", text: { ...text("OK"), style: { ...text("OK").style, textDecoration: "underline" } } }),
      b3: node("b3", "component", "bset", "c", { name: "Typ=Primär, Zustand=Gedrückt", autoLayout: row, fills: fill(0.6) as never }),
      b3t: node("b3t", "text", "b3", "a", { name: "Label", text: text("OK") }),
      b4: node("b4", "component", "bset", "d", { name: "Typ=Primär, Zustand=Disabled", autoLayout: row, fills: fill(0.9) as never }),
      b4t: node("b4t", "text", "b4", "a", { name: "Label", text: text("OK") }),
      bi: node("bi", "instance", "screen", "b", { name: "Button", component: { componentId: "b2", overrides: [], props: {} }, autoLayout: row }),
    });
    const c = generateComponentParts(d, "bset");
    expect(c.props).toEqual([{ name: "typ", type: '"Primär"', default: "Primär" }, { name: "zustand", type: '"Standard" | "Disabled"', default: "Standard" }]);
    expect(c.css).toMatch(/\.typPrimärZustandStandard:hover \{\n  background: #660000;\n\}/);
    expect(c.css).toMatch(/\.typPrimärZustandStandard:hover \.label \{\n  text-decoration: underline;\n\}/);
    expect(c.css).toMatch(/\.typPrimärZustandStandard:active \{\n  background: #990000;\n\}/);
    expect(c.tsx).toContain('if (zustand === "Disabled") {');
    expect(c.tsx).not.toContain("Hover");
    // Instanz im Hover-Zustand ruft den Ruhezustand auf
    const parts = generateReactParts(d, "screen", { styling: "css", instances: "component", instanceLayout: true });
    expect(parts.tsx).toMatch(/<Button( className=\{styles\.button\d*\})? \/>/);
    const tw = generateComponentParts(d, "bset", { styling: "tailwind" });
    expect(tw.tsx).toContain("hover:bg-[#660000]");
    expect(tw.tsx).toContain("group-hover:underline");
  });

  it("Gleichartige Instanzen im Auto Layout werden eine Liste aus Daten", () => {
    const d = doc();
    d.nodes["i2"] = { ...d.nodes["i1"]!, id: "i2", position: "b", component: { componentId: "done", overrides: [], props: { t: "Brot" } } };
    d.nodes["i3"] = { ...d.nodes["i1"]!, id: "i3", position: "c", component: { componentId: "done", overrides: [], props: {} } };
    const parts = generateReactParts(d, "screen", { styling: "css", instances: "component", instanceLayout: true, lists: true, componentImport: (c) => `./components/${c}` });
    expect(parts.tsx).toContain('import { Aufgabe, type AufgabeProps } from "./components/Aufgabe";');
    expect(parts.tsx).toContain('const AUFGABE_ITEMS: AufgabeProps[] = [\n  { status: "Erledigt", wichtig: true, titel: "Milch", faelligZeigen: true },\n  { status: "Erledigt", wichtig: true, titel: "Brot" },\n  { status: "Erledigt", wichtig: true },\n];');
    expect(parts.tsx).toContain("export function Liste({ aufgabeItems = AUFGABE_ITEMS }: ListeProps = {})");
    expect(parts.tsx).toMatch(/\{aufgabeItems\.map\(\(item, i\) => \(\n\s+<Aufgabe key=\{i\} \{\.\.\.item\} className=\{styles\.aufgabe\d*\} \/>\n\s+\)\)\}/);
    expect(parts.css!.match(/\.aufgabe\d*\.aufgabe/g)).toHaveLength(1);
  });

  it("Ebenen nur im Zustand (Tönung bei Hover) und Boolean „focus“ erscheinen per Pseudoklasse", () => {
    const d = doc();
    Object.assign(d.nodes, {
      kset: node("kset", "component-set", "p", "c", { name: "Knopf", componentProps: [{ id: "fo", name: "focus", type: "boolean", default: false }] }),
      k1: node("k1", "component", "kset", "a", { name: "state=default", autoLayout: row }),
      k1t: node("k1t", "text", "k1", "a", { name: "Label", text: text("OK") }),
      k1f: node("k1f", "rectangle", "k1", "b", { name: "Ring", visible: false, propRefs: { visible: "fo" } }),
      k2: node("k2", "component", "kset", "b", { name: "state=hover", autoLayout: row }),
      k2s: node("k2s", "rectangle", "k2", "a", { name: "Tönung", opacity: 0.08, layoutChild: { grow: 0, alignSelf: "auto", absolute: true } }),
      k2t: node("k2t", "text", "k2", "b", { name: "Label", text: text("OK") }),
    });
    const c = generateComponentParts(d, "kset");
    expect(c.props).toEqual([]);
    expect(c.tsx).toContain("tabIndex={0} {...rest}");
    expect(c.tsx).toMatch(/<div className=\{styles\.toenung|<div className=\{styles\.tönung/);
    expect(c.css).toMatch(/:not\(:hover\) \.t\S*nung \{\n  display: none;\n\}/);
    expect(c.css).toMatch(/:not\(:focus-visible\) \.ring \{\n  display: none;\n\}/);
    const tw = generateComponentParts(d, "kset", { styling: "tailwind" });
    expect(tw.tsx).toContain("group-[:not(:hover)]:hidden");
  });

  it("Instance-Swap-Eigenschaft wird Prop vom Typ Komponente; Aufruf übergibt die getauschte Komponente", () => {
    const d = doc();
    Object.assign(d.nodes, {
      pfeil: node("pfeil", "component", "p", "d", { name: "Icon Pfeil", size: { x: 16, y: 16 } }),
      iset: node("iset", "component-set", "p", "e", { name: "Icon Haken" }),
      h1: node("h1", "component", "iset", "a", { name: "Größe=16", size: { x: 16, y: 16 } }),
      h2: node("h2", "component", "iset", "b", { name: "Größe=24", size: { x: 24, y: 24 } }),
      btn: node("btn", "component", "p", "f", { name: "Knopf", autoLayout: row, componentProps: [{ id: "ic", name: "↳ Icon", type: "instance-swap", default: "pfeil" }] }),
      bicon: node("bicon", "instance", "btn", "a", { name: "Icon", size: { x: 16, y: 16 }, component: { componentId: "pfeil", overrides: [], props: {} }, propRefs: { swap: "ic" } }),
      kb: node("kb", "instance", "screen", "b", { name: "Knopf", component: { componentId: "btn", overrides: [], props: { ic: "h2" } }, autoLayout: row }),
    });
    const c = generateComponentParts(d, "btn");
    expect(c.props).toContainEqual(expect.objectContaining({ name: "icon", type: "ComponentType<{ className?: string }>", component: "IconPfeil" }));
    expect(c.tsx).toContain("icon: IconComponent = IconPfeil");
    expect(c.tsx).toMatch(/<IconComponent( className=\{styles\.\w+\})? \/>/);
    expect(c.tsx).toContain('import { IconPfeil } from "./IconPfeil";');
    expect(c.components).toContain("pfeil");
    const parts = generateReactParts(d, "screen", { styling: "css", instances: "component", instanceLayout: true, componentImport: (x) => `./components/${x}` });
    expect(parts.tsx).toContain('<Knopf icon={(p) => <IconHaken groesse="24" {...p} />}');
    expect(parts.tsx).toContain('import { IconHaken } from "./components/IconHaken";');
    expect(parts.components).toContain("iset");
  });

  it("Verschachtelte Instanz mit Eigenschaften nach außen: Prop der äußeren Komponente, Aufruf übergibt die Werte", () => {
    const d = doc();
    Object.assign(d.nodes, {
      knopf: node("knopf", "component", "p", "d", { name: "Knopf", autoLayout: row, componentProps: [{ id: "kl", name: "Beschriftung", type: "text", default: "OK" }, { id: "kd", name: "Deaktiviert", type: "boolean", default: false }] }),
      kt: node("kt", "text", "knopf", "a", { name: "Text", text: text("OK"), propRefs: { characters: "kl" } }),
      dialog: node("dialog", "component", "p", "e", { name: "Dialog", autoLayout: col }),
      dk: node("dk", "instance", "dialog", "a", { name: "Bestätigen", exposed: true, component: { componentId: "knopf", overrides: [], props: {} }, autoLayout: row }),
      di: node("di", "instance", "screen", "b", { name: "Dialog", component: { componentId: "dialog", overrides: [{ path: ["dk"], props: { componentProps: { kl: "Speichern", kd: true } } }], props: {} }, autoLayout: col }),
    });
    const c = generateComponentParts(d, "dialog");
    expect(c.props).toContainEqual({ name: "bestaetigenProps", type: "Partial<ComponentProps<typeof Knopf>>", nested: "Bestätigen" });
    expect(c.tsx).toContain('import type { HTMLAttributes, ComponentProps } from "react";');
    expect(c.tsx).toMatch(/<Knopf \{\.\.\.bestaetigenProps\}/);
    const parts = generateReactParts(d, "screen", { styling: "css", instances: "component", instanceLayout: true, componentImport: (x) => `./components/${x}` });
    expect(parts.tsx).toContain('<Dialog bestaetigenProps={{ beschriftung: "Speichern", deaktiviert: true }}');
  });

  it("Gleich aufgebaute Zeilen mit verschiedenen Texten werden eine Liste aus Daten", () => {
    const d = doc();
    const cellRow = (id: string, pos: string, a: string, b: string) => ({
      [id]: node(id, "frame", "screen", pos, { name: `${pos === "c" ? "①" : "②"} Zeile`, autoLayout: row, size: { x: 300, y: 30 } }),
      [`${id}a`]: node(`${id}a`, "text", id, "a", { name: "Name", text: text(a) }),
      [`${id}b`]: node(`${id}b`, "text", id, "b", { name: "Wert", text: text(b) }),
      [`${id}c`]: node(`${id}c`, "text", id, "c", { name: "Einheit", text: text("kg") }),
    });
    Object.assign(d.nodes, cellRow("z1", "c", "Äpfel", "3"), cellRow("z2", "d", "Birnen", "5"));
    const parts = generateReactParts(d, "screen", { styling: "css", instances: "component", instanceLayout: true, lists: true });
    expect(parts.tsx).toContain('const ZEILE_ITEMS: { name: string; wert: string }[] = [\n  { name: "Äpfel", wert: "3" },\n  { name: "Birnen", wert: "5" },\n];');
    expect(parts.tsx).toMatch(/\{zeileItems\.map\(\(item, i\) => \(\n\s+<div className=\{styles\.zeile\d*\} key=\{i\} data-layer="① Zeile">\n\s+<p className=\{styles\.name\d*\}>\{item\.name\}<\/p>\n\s+<p className=\{styles\.wert\d*\}>\{item\.wert\}<\/p>\n\s+<p className=\{styles\.einheit\d*\}>kg<\/p>/);
    expect(parts.css!.match(/\.einheit\d* \{/g)).toHaveLength(1);
  });

  it("Listen in Komponenten: Daten als Prop mit dem Entwurf als Standard", () => {
    const d = doc();
    Object.assign(d.nodes, {
      tab: node("tab", "component", "p", "g", { name: "Tabelle", autoLayout: col }),
      r1: node("r1", "frame", "tab", "a", { name: "Zeile", autoLayout: row }),
      r1t: node("r1t", "text", "r1", "a", { name: "Zelle", text: text("A") }),
      r2: node("r2", "frame", "tab", "b", { name: "Zeile", autoLayout: row }),
      r2t: node("r2t", "text", "r2", "a", { name: "Zelle", text: text("B") }),
    });
    const c = generateComponentParts(d, "tab");
    expect(c.tsx).toContain('const ZEILE_ITEMS: { zelle: string }[] = [\n  { zelle: "A" },\n  { zelle: "B" },\n];');
    expect(c.tsx).toContain("zeileItems?: { zelle: string }[];");
    expect(c.tsx).toContain("export function Tabelle({ zeileItems, className, ...rest }: TabelleProps)");
    expect(c.tsx).toContain("{(zeileItems ?? ZEILE_ITEMS).map((item, i) => (");
  });

  it("„Wechseln zu“ an Instanzen: Props über useVariant, Varianten und ihre Interaktionen als Daten", () => {
    const d = doc();
    const click = (target: string) => ({ interactions: [{ trigger: "click", actions: [{ type: "change-to", target }] }] });
    d.nodes["open"] = { ...d.nodes["open"]!, prototype: click("done") } as never;
    d.nodes["done"] = { ...d.nodes["done"]!, prototype: click("open") } as never;
    d.nodes["i1"] = { ...d.nodes["i1"]!, component: { componentId: "open", overrides: [], props: { t: "Milch" } } };
    const p = buildReactProject(d, { pageId: "p" });
    const screen = p.files["src/screens/generated/Liste.tsx"]!;
    expect(screen).toContain('import { useVariant } from "../../moqli/runtime";');
    expect(screen).toContain("const vp = useVariant();");
    expect(screen).toMatch(/<Aufgabe \{\.\.\.vp\("i1", \{ titel: "Milch" \}\)\} className=\{styles\.\w+\} data-moqli="i1" data-moqli-click="" \/>/);
    const data = JSON.parse(p.files["src/prototype.json"]!);
    expect(data.hosts.i1.component).toBe("open");
    expect(data.variantProps).toEqual({ open: { status: "Offen", wichtig: false }, done: { status: "Erledigt", wichtig: true } });
    expect(data.variantInteractions.done[0].actions[0]).toMatchObject({ type: "change-to", target: "open" });
    expect(p.warnings.join(" ")).not.toContain("Variante wechseln");
    expect(p.files["src/moqli/runtime.tsx"]).toContain("export function useVariant()");
  });

  it("Drei gleiche Platzhalterzeilen werden eine Liste mit allen Texten als Feldern", () => {
    const d = doc();
    for (const k of [1, 2, 3]) Object.assign(d.nodes, {
      [`q${k}`]: node(`q${k}`, "frame", "screen", `c${k}`, { name: "Zeile", autoLayout: row }),
      [`q${k}a`]: node(`q${k}a`, "text", `q${k}`, "a", { name: "Zelldaten", text: text("Zelldaten") }),
      [`q${k}b`]: node(`q${k}b`, "text", `q${k}`, "b", { name: "Betrag", text: text("123") }),
    });
    const parts = generateReactParts(d, "screen", { styling: "css", instances: "component", instanceLayout: true, lists: true });
    expect(parts.tsx).toContain('const ZEILE_ITEMS: { feld1: string; betrag: string }[] = [');
    expect(parts.tsx).toContain('{ feld1: "Zelldaten", betrag: "123" },');
  });

  it("Abwechselnde Zeilen (gestreift) werden eine Liste mit zwei Vorlagen", () => {
    const d = doc();
    const fill = (r: number) => [{ type: "solid", color: { r, g: r, b: r, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }];
    for (const k of [1, 2, 3, 4]) Object.assign(d.nodes, {
      [`s${k}`]: node(`s${k}`, "frame", "screen", `c${k}`, { name: "Zeile", autoLayout: row, fills: fill(k % 2 ? 1 : 0.9) as never }),
      [`s${k}a`]: node(`s${k}a`, "text", `s${k}`, "a", { name: "Name", text: text(`N${k}`) }),
    });
    const parts = generateReactParts(d, "screen", { styling: "css", instances: "component", instanceLayout: true, lists: true });
    expect(parts.tsx).toContain('{ name: "N1" },\n  { name: "N2" },\n  { name: "N3" },\n  { name: "N4" },');
    expect(parts.tsx).toMatch(/\{zeileItems\.map\(\(item, i\) => \(\n\s+i % 2 === 0 \? \(\n\s+<div className=\{styles\.zeile\d*\} key=\{i\}/);
    expect(parts.css!.match(/background: #e6e6e6/g)).toHaveLength(1);
  });
});
