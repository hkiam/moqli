import { describe, expect, it } from "vitest";
import { resolveTree, type MoqliDocument, type Node } from "@moqli/model";
import { buildFluentProject, fluentIconName, fluentToken, generateFluent } from "../src/index.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 32 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const text = (characters: string, extra: Record<string, unknown> = {}) => ({ characters, autoResize: "width-and-height" as const, style: { fontFamily: "Segoe UI", fontStyle: "Regular", fontSize: 14, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } }, ...extra });
const col = { direction: "vertical" as const, spacing: 12, padding: { top: 16, right: 16, bottom: 16, left: 16 }, primaryAlign: "start" as const, counterAlign: "start" as const, primarySizing: "fixed" as const, counterSizing: "fixed" as const, wrap: false };
const solid = (variableId?: string) => ({ type: "solid", color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true, blendMode: "normal", ...(variableId ? { variable: { variableId } } : {}) });

const doc = (): MoqliDocument => ({
  modelVersion: 1, name: "T", rootId: "d", paths: {}, assets: {}, styles: {},
  variableCollections: { c: { id: "c", name: "Fluent", modes: [{ id: "m", name: "Light" }], defaultModeId: "m" } },
  variables: {
    bg: { id: "bg", name: "Neutral/Background/1/Rest", collectionId: "c", type: "color", valuesByMode: { m: { r: 1, g: 1, b: 1, a: 1 } } },
    brand: { id: "brand", name: "AcmeBlue/300", collectionId: "c", type: "color", valuesByMode: { m: { r: 0, g: 0.33, b: 0.73, a: 1 } } },
  },
  nodes: {
    d: node("d", "document", null, "!"), p: node("p", "page", "d", "a"),
    bset: node("bset", "component-set", "p", "a", { name: "Button", componentProps: [{ id: "bt", name: "Text#12:0", type: "text", default: "Text" }] }),
    bp: node("bp", "component", "bset", "a", { name: "Layout=Text only, Style=Primary, Size=Medium, State=Rest" }),
    bpt: node("bpt", "text", "bp", "a", { name: "Text", text: text("Text"), propRefs: { characters: "bt" } }),
    bd: node("bd", "component", "bset", "b", { name: "Layout=Text only, Style=Secondary (Default), Size=Small, State=Disabled" }),
    bdt: node("bdt", "text", "bd", "a", { name: "Text", text: text("Text"), propRefs: { characters: "bt" } }),
    iset: node("iset", "component-set", "p", "b", { name: "Input", componentProps: [{ id: "ph", name: "Placeholder text", type: "text", default: "Placeholder text" }] }),
    iv: node("iv", "component", "iset", "a", { name: "Style=Filled darker, Size=Medium (Default), State=Rest" }),
    ivt: node("ivt", "text", "iv", "a", { name: "Placeholder", text: text("Placeholder text"), propRefs: { characters: "ph" } }),
    cset: node("cset", "component-set", "p", "c", { name: "Checkbox" }),
    cv: node("cv", "component", "cset", "a", { name: "Style=Standard, Status=Checked, State=Rest, Theme=Light mode" }),
    cvt: node("cvt", "text", "cv", "a", { name: "Label", text: text("Label") }),
    own: node("own", "component", "p", "d", { name: "Acme/Kopfzeile" }),
    ico: node("ico", "component", "p", "g", { name: "Icons/Person Feedback", size: { x: 20, y: 20 } }),
    icov: node("icov", "vector", "ico", "a", { name: "Shape", size: { x: 16, y: 16 } }),
    sep: node("sep", "component", "p", "h", { name: ".Divider", size: { x: 1, y: 24 } }),
    sepl: node("sepl", "rectangle", "sep", "a", { name: "Line", size: { x: 1, y: 24 } }),
    ownt: node("ownt", "text", "own", "a", { name: "Titel", text: text("Akte") }),
    screen: node("screen", "frame", "p", "e", { name: "Anmelden", size: { x: 360, y: 400 }, autoLayout: col, fills: [solid("bg")] as Node["fills"] }),
    title: node("title", "text", "screen", "a", { name: "Titel", text: text("Willkommen", { key: "login.title", style: { fontFamily: "Segoe UI", fontStyle: "Semibold", fontSize: 28, textAlign: "left", verticalAlign: "top", lineHeight: { value: 0, unit: "auto" }, letterSpacing: { value: 0, unit: "px" } } }), fills: [solid("brand")] as Node["fills"] }),
    mail: node("mail", "instance", "screen", "b", { name: "Input", component: { componentId: "iv", overrides: [], props: { ph: "E-Mail" } } }),
    keep: node("keep", "instance", "screen", "c", { name: "Checkbox", component: { componentId: "cv", overrides: [] } }),
    go: node("go", "instance", "screen", "d", { name: "Button", component: { componentId: "bp", overrides: [], props: { bt: "Anmelden" } } }),
    off: node("off", "instance", "screen", "e", { name: "Button", component: { componentId: "bd", overrides: [], props: { bt: "Später" } } }),
    head: node("head", "instance", "screen", "f", { name: "Kopfzeile", component: { componentId: "own", overrides: [] } }),
    fb: node("fb", "instance", "screen", "g", { name: "Icon", size: { x: 20, y: 20 }, component: { componentId: "ico", overrides: [] } }),
    div: node("div", "instance", "screen", "h", { name: "Divider", size: { x: 1, y: 24 }, component: { componentId: "sep", overrides: [] } }),
  },
} as unknown as MoqliDocument);

describe("Fluent UI 2", () => {
  it("ordnet Variablen den Fluent-Tokens zu", () => {
    expect(fluentToken({ name: "Neutral/Background/1/Rest" })).toBe("colorNeutralBackground1");
    expect(fluentToken({ name: "Neutral/Foreground/2/Hover" })).toBe("colorNeutralForeground2Hover");
    expect(fluentToken({ name: "Brand/Background/1/Rest" })).toBe("colorBrandBackground");
    expect(fluentToken({ name: "Brand/Background/1/Hover" })).toBe("colorBrandBackgroundHover");
    expect(fluentToken({ name: "Horizontal/L" })).toBe("spacingHorizontalL");
    expect(fluentToken({ name: "Vertical/S Nudge" })).toBe("spacingVerticalSNudge");
    expect(fluentToken({ name: "x", codeSyntax: { WEB: "var(--colorNeutralStroke1)" } })).toBe("colorNeutralStroke1");
    expect(fluentToken({ name: "AcmeBlue/300" })).toBeUndefined();
    expect(fluentToken({ name: "Success/Background/3/Rest" })).toBe("colorStatusSuccessBackground3");
    expect(fluentIconName("ic_fluent_add_24_regular")).toBe("AddRegular");
    expect(fluentIconName("Person Feedback")).toBe("PersonFeedbackRegular");
    expect(fluentIconName("Delete")).toBe("DeleteRegular");
    expect(fluentIconName("ic_fluent_mail_20_filled")).toBe("MailFilled");
  });

  it("Instanzen des Kits werden Fluent-Komponenten, Ebenen mit makeStyles und tokens, Texte mit Schlüssel über t()", () => {
    const d = doc();
    const r = generateFluent(d, resolveTree(d, "screen")!, { notes: { go: ["Anforderung: Anmelden"] } });
    expect(r.name).toBe("Anmelden");
    expect(r.tsx).toContain('import { Button, Checkbox, Divider, Input, makeStyles, Text, tokens } from "@fluentui/react-components";');
    expect(r.tsx).toContain('import { useTranslation } from "react-i18next";');
    expect(r.tsx).toContain('<Input appearance="filled-darker" placeholder="E-Mail" />');
    expect(r.tsx).toContain('<Checkbox label="Label" defaultChecked />');
    expect(r.tsx).toContain('<Button appearance="primary">Anmelden</Button>');
    expect(r.tsx).toContain('<Button size="small" disabled>Später</Button>');
    expect(r.tsx).toContain("{/* Anforderung: Anmelden */}");
    expect(r.tsx).toMatch(/<Text size=\{700\} weight="semibold" className=\{styles\.titel\}>\{t\("login\.title"\)\}<\/Text>/);
    expect(r.tsx).toContain("backgroundColor: tokens.colorNeutralBackground1,");
    expect(r.tsx).toMatch(/color: "var\(--acmeblue-300, #[0-9a-f]{6}\)"/);
    expect(r.tsx).toContain("rowGap:");
    expect(r.tsx).not.toMatch(/\bpadding: /);
    // eigene Komponente ohne Fluent-Entsprechung bleibt als Ebenen erhalten
    expect(r.tsx).toContain("{/* Acme/Kopfzeile */}");
    // Symbol-Instanz → @fluentui/react-icons, Trenner → Divider
    expect(r.tsx).toContain('import { PersonFeedbackRegular } from "@fluentui/react-icons";');
    expect(r.tsx).toContain("<PersonFeedbackRegular />");
    // Länge aus dem Entwurf, sonst streckt sich der senkrechte Trenner über die ganze Spalte
    expect(r.tsx).toContain('<Divider vertical style={{ height: "24px", flexGrow: 0 }} />');
    expect(r.mapped).toBe(6);
    expect(r.unmapped).toEqual(["Acme/Kopfzeile"]);
    expect(r.customTokens).toEqual(["--acmeblue-300"]);
    expect(r.warnings.join(" ")).toContain("--acmeblue-300");
  });

  it("Komponenten mit Code-Link werden importiert statt ausgeschrieben (auch vor dem Kit)", () => {
    const d = doc();
    (d.nodes["own"] as Node).componentProps = [{ id: "ot", name: "Titel#1:0", type: "text", default: "Akte" }] as Node["componentProps"];
    (d.nodes["ownt"] as Node).propRefs = { characters: "ot" };
    (d.nodes["head"] as Node).component!.props = { ot: "Vorgang" };
    const r = generateFluent(d, resolveTree(d, "screen")!, {
      codeLinks: {
        own: { component: "AcmeKopfzeile", path: "src/acme/AcmeKopfzeile.tsx" },
        sep: { component: "AcmeTrenner", path: "src/acme/AcmeKopfzeile.tsx" },
        bset: { component: "AcmeButton", path: "@acme/ui", props: { "variant:Style": { prop: "kind", kind: "variant", values: { Primary: "primary", "Secondary (Default)": "secondary" }, default: "secondary" }, bt: { prop: "children", kind: "text" } } },
      },
    });
    expect(r.tsx).toContain('import { AcmeKopfzeile, AcmeTrenner } from "src/acme/AcmeKopfzeile";');
    expect(r.tsx).toContain("<AcmeTrenner />");
    expect(r.tsx).toContain('import { AcmeButton } from "@acme/ui";');
    expect(r.tsx).toContain('<AcmeKopfzeile titel="Vorgang" />');
    expect(r.tsx).toContain('<AcmeButton kind="primary">Anmelden</AcmeButton>');
    expect(r.tsx).toContain("<AcmeButton>Später</AcmeButton>");
    expect(r.tsx).not.toContain("{/* Acme/Kopfzeile */}");
    expect(r.tsx).not.toMatch(/import \{[^}]*\bButton\b[^}]*\} from "@fluentui/);
    expect(r.unmapped).toEqual([]);
    expect(r.linked).toEqual({ AcmeButton: "@acme/ui", AcmeKopfzeile: "src/acme/AcmeKopfzeile.tsx", AcmeTrenner: "src/acme/AcmeKopfzeile.tsx" });
  });

  it("Trenner auf „Füllen“ bleibt flexibel, waagerechte bekommen ihre Breite", () => {
    const d = doc();
    (d.nodes["div"] as Node).layoutChild = { grow: 1, alignSelf: "auto", absolute: false };
    d.nodes["hsep"] = node("hsep", "component", "p", "i", { name: "Separator", size: { x: 200, y: 1 } });
    d.nodes["hdiv"] = node("hdiv", "instance", "screen", "i", { name: "Separator", size: { x: 200, y: 1 }, component: { componentId: "hsep", overrides: [] } });
    const r = generateFluent(d, resolveTree(d, "screen")!);
    expect(r.tsx).toContain("<Divider vertical />");
    expect(r.tsx).toContain('<Divider style={{ width: "200px", flexGrow: 0 }} />');
  });

  it("Seite als Fluent-Projekt: Bildschirme, Navigation aus Klicks, Sprachen, PWA", () => {
    const d = doc();
    d.nodes["detail"] = node("detail", "frame", "p", "f", { name: "Übersicht", size: { x: 360, y: 640 }, autoLayout: col });
    d.nodes["back"] = node("back", "text", "detail", "a", { name: "Zurück", text: text("Zurück"), prototype: { interactions: [{ trigger: "click", actions: [{ type: "back" }] }] } } as Partial<Node>);
    (d.nodes["go"] as Node).prototype = { interactions: [{ trigger: "click", actions: [{ type: "navigate", target: "detail" }] }] };
    (d.nodes["screen"] as Node).prototype = { start: { name: "Anmelden" } } as Node["prototype"];
    d.languages = { de: { code: "de", name: "Deutsch", source: true, position: "a" }, en: { code: "en", name: "English", position: "b" } } as MoqliDocument["languages"];
    d.translations = { "login.title": { en: "Welcome" } };
    const p = buildFluentProject(d, { pageId: "p" });
    expect(p.screens.map((s) => [s.component, s.path])).toEqual([["Anmelden", "anmelden"], ["Uebersicht", "uebersicht"]]);
    expect(p.start).toBe("screen");
    const login = p.files["src/screens/Anmelden.tsx"]!;
    expect(login).toContain('import { useNav } from "../nav";');
    expect(login).toContain("const nav = useNav();");
    expect(login).toContain('<Button onClick={() => { nav.go("uebersicht"); }} appearance="primary">Anmelden</Button>');
    expect(login).toContain('maxWidth: "360px"');
    expect(login).toContain('minHeight: "100dvh"');
    expect(p.files["src/screens/Uebersicht.tsx"]).toContain('onClick={() => { nav.back(); }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); nav.back(); } }}');
    expect(p.files["src/App.tsx"]).toContain('"uebersicht": Uebersicht,');
    expect(p.files["src/App.tsx"]).toContain('const START = "anmelden";');
    expect(JSON.parse(p.files["src/locales/de.json"]!)).toEqual({ "login.title": "Willkommen" });
    expect(JSON.parse(p.files["src/locales/en.json"]!)).toEqual({ "login.title": "Welcome" });
    expect(p.files["src/i18n.ts"]).toContain("keySeparator: false");
    expect(p.files["src/tokens.css"]).toContain("--acmeblue-300");
    expect(JSON.parse(p.files["package.json"]!).dependencies).toMatchObject({ "@fluentui/react-components": expect.any(String), "react-i18next": expect.any(String) });
    expect(p.files["public/manifest.webmanifest"]).toContain('"display": "standalone"');
    expect(p.files["README.md"]).toContain("`#/uebersicht` – Übersicht");
    // Ziel auf einer anderen Seite kommt mit; Linie als Kontur statt Platzhalter
    d.nodes["p2"] = node("p2", "page", "d", "b");
    d.nodes["sec"] = node("sec", "section", "p2", "a", { name: "Entwurf 1" });
    d.nodes["help"] = node("help", "frame", "sec", "a", { name: "Hilfe", size: { x: 360, y: 640 } });
    d.nodes["rule"] = node("rule", "line", "help", "a", { name: "Line 1", size: { x: 200, y: 0 }, stroke: { paints: [solid("brand")], weight: 1, align: "center", join: "miter", cap: "none" } } as Partial<Node>);
    (d.nodes["back"] as Node).prototype = { interactions: [{ trigger: "click", actions: [{ type: "navigate", target: "help" }] }] };
    const q = buildFluentProject(d, { pageId: "p" });
    expect(q.screens.map((s) => s.path)).toEqual(["anmelden", "uebersicht", "hilfe"]);
    expect(q.files["src/screens/Uebersicht.tsx"]).toContain('nav.go("hilfe")');
    expect(q.warnings.join(" ")).toContain("Aus anderen Seiten übernommen");
    expect(q.files["src/screens/Hilfe.tsx"]).toMatch(/borderTopColor: "var\(--acmeblue-300, #[0-9a-f]{6}\)"/);
    expect(q.files["src/screens/Hilfe.tsx"]).toContain('role="presentation"');
    expect(q.warnings.join(" ")).not.toContain("ist eine Form");
  });

  it("ohne i18n nur Literale", () => {
    const d = doc();
    const r = generateFluent(d, resolveTree(d, "screen")!, { i18n: "off" });
    expect(r.tsx).not.toContain("useTranslation");
    expect(r.tsx).toContain(">Willkommen</Text>");
  });
});
