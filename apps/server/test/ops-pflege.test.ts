/**
 * Bibliothekspflege über propose_changes: Seiten umbenennen/sortieren/löschen (mit Schutz), Komponenten-Eigenschaften
 * ändern und löschen, Variablen (Alias, Scopes, codeSyntax, umbenennen, löschen), Zahlen an Variablen binden,
 * Stile anlegen/ändern/löschen, Text-Runs sowie cornerSmoothing und dataRow im Schema.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("propose_changes: Pflege von Bibliotheken", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId = "", page = "";
  const run = (ops: Json[]) => ctx.owner.post("/api/q/propose_changes", { fileId, title: "Pflege", apply: true, screenshot: false, ops });
  const ok = async (ops: Json[]) => { const r = await run(ops); expect(r.statusCode, r.body).toBe(200); return r.json() as Json; };
  const fail = async (ops: Json[], text: string) => { const r = await run(ops); expect(r.statusCode, r.body).toBe(400); expect(r.body).toContain(text); };
  const raw = async (id: string) => ((await ctx.owner.post("/api/q/get_dump", { fileId, nodeId: id, limit: 1 })).json() as Json).nodes[0] as Json;
  const dump = async () => (await ctx.owner.post("/api/q/get_dump", { fileId, limit: 5000 })).json() as Json;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Pflege" })).json() as { id: string; pages: { id: string }[] };
    fileId = file.id; page = file.pages[0]!.id;
  });
  afterAll(() => t.close());

  it("Seiten umbenennen, sortieren und geschützt löschen", async () => {
    const r = await ok([
      { op: "page", ref: "lib", name: "Komponenten" },
      { op: "create", ref: "btn", type: "component", parent: "$lib", props: { name: "Knopf", width: 80, height: 30 } },
      { op: "instance", component: "$btn", parent: page, props: { x: 10 } },
      { op: "page", ref: "leer", name: "Leer" },
    ]);
    const { lib, leer } = r.refs;
    await ok([{ op: "updatePage", id: lib, name: "Bibliothek", index: 0, background: "#eeeeee" }]);
    const d = await dump();
    const pages = d.nodes.filter((n: Json) => n.type === "page");
    expect(pages[0].id).toBe(lib);
    expect(pages[0].name).toBe("Bibliothek");
    expect(pages[0].background).toBeDefined();

    await fail([{ op: "deletePage", id: leer, confirmName: "leer" }], "confirmName");
    await fail([{ op: "deletePage", id: lib, confirmName: "Bibliothek" }], "force: true");
    await ok([{ op: "deletePage", id: leer, confirmName: "Leer" }]);
    expect((await dump()).nodes.some((n: Json) => n.id === leer)).toBe(false);
    await fail([{ op: "update", id: page, props: { name: "x" } }], "Seiten");
    await fail([{ op: "deletePage", id: page, confirmName: "Seite 1" }, { op: "deletePage", id: lib, confirmName: "Bibliothek", force: true }], "letzte Seite");
    await ok([{ op: "deletePage", id: lib, confirmName: "Bibliothek", force: true }]);
    expect((await dump()).nodes.filter((n: Json) => n.type === "page").length).toBe(1);
  });

  it("Komponenten-Eigenschaften ändern und löschen", async () => {
    const r = await ok([
      { op: "create", ref: "c", type: "component", parent: page, props: { name: "Chip", y: 300, width: 100, height: 30 } },
      { op: "create", ref: "l", type: "text", parent: "$c", props: { name: "Label", text: "Chip" } },
      { op: "property", component: "$c", name: "Text", type: "text", bind: "$l" },
      { op: "property", component: "$c", name: "Zeigen", type: "boolean", bind: "$l" },
      { op: "instance", ref: "i", component: "$c", parent: page, props: { y: 400, properties: { Text: "Hallo", Zeigen: false } } },
    ]);
    const { c, l, i } = r.refs;
    await ok([{ op: "updateProperty", component: c, name: "Text", newName: "Beschriftung", default: "Neu", description: "Sichtbarer Text" }]);
    const comp = await raw(c);
    const def = comp.componentProps.find((p: Json) => p.name === "Beschriftung");
    expect(def).toMatchObject({ type: "text", default: "Neu", description: "Sichtbarer Text" });
    expect((await raw(l)).text.characters).toBe("Neu");
    await fail([{ op: "updateProperty", component: c, name: "Beschriftung", newName: "Zeigen" }], "schon");
    await fail([{ op: "updateProperty", component: c, name: "Zeigen", default: "ja" }], "true oder false");

    const zeigen = comp.componentProps.find((p: Json) => p.name === "Zeigen").id as string;
    await ok([{ op: "deleteProperty", component: c, name: "Zeigen" }]);
    expect((await raw(c)).componentProps.map((p: Json) => p.name)).toEqual(["Beschriftung"]);
    expect(Object.values((await raw(l)).propRefs ?? {})).not.toContain(zeigen);
    const inst = await raw(i);
    expect(inst.component.props[zeigen]).toBeUndefined();
    expect(inst.component.props[def.id]).toBe("Hallo");
    await fail([{ op: "deleteProperty", component: c, name: "Gibtsnicht" }], "vorhanden: Beschriftung");
  });

  it("Variablen: Alias, Scopes, codeSyntax, umbenennen, löschen; Zahlen binden", async () => {
    await ok([{ op: "variables", collection: "Abstände", modes: ["Standard"], variables: {
      md: { value: 8, scopes: ["GAP"], codeSyntax: { WEB: "var(--space-md)" } },
      lg: { value: 16 },
      sm: { value: 4, type: "number" },
      alt: { value: 1 },
    } }]);
    await ok([{ op: "variables", collection: "Abstände", variables: { standard: { alias: "Abstände/md" }, lg: { rename: "groß", codeSyntax: { WEB: null } }, alt: { delete: true } } }]);
    let vars = (await dump()).variables as Record<string, Json>;
    const byName = (n: string) => Object.values(vars).find((v) => v.name === n)!;
    expect(byName("md").scopes).toEqual(["GAP"]);
    expect(byName("md").codeSyntax).toEqual({ WEB: "var(--space-md)" });
    expect(byName("groß")).toBeDefined();
    expect(byName("alt")).toBeUndefined();
    expect(Object.values(byName("standard").valuesByMode)[0]).toEqual({ alias: byName("md").id });
    expect(byName("standard").type).toBe("number");
    await fail([{ op: "variables", collection: "Abstände", variables: { md: { scopes: ["ALL_FILLS"] } } }], "passt nicht");
    await fail([{ op: "variables", collection: "Abstände", variables: { md: { alias: "standard" } } }], "Kreis");

    const r = await ok([{ op: "create", ref: "f", type: "frame", parent: page, props: { name: "Karte", y: 600, width: 200, height: 100, autoLayout: { direction: "vertical" },
      bindVariables: { gap: "Abstände/standard", padding: "Abstände/groß", cornerRadius: "Abstände/sm" }, cornerSmoothing: 0.6, dataRow: "liste-1" } }]);
    const f = await raw(r.refs.f);
    expect(f.autoLayout.spacing).toBe(8);
    expect(f.autoLayout.padding).toEqual({ top: 16, right: 16, bottom: 16, left: 16 });
    expect(f.cornerRadius).toBe(4);
    expect(f.cornerSmoothing).toBe(0.6);
    expect(f.dataRow).toBe("liste-1");
    vars = (await dump()).variables;
    expect(f.bindings).toMatchObject({ spacing: byName("standard").id, paddingTop: byName("groß").id, paddingLeft: byName("groß").id, radius: byName("sm").id });
    await fail([{ op: "variables", collection: "Abstände", variables: { sm: { delete: true } } }], "verwendet");
    await fail([{ op: "update", id: r.refs.f, props: { bindVariables: { gap: "Abstände/fehlt" } } }], "nicht gefunden");
    await fail([{ op: "update", id: r.refs.f, props: { bindVariables: { farbe: "Abstände/md" } } }], "lässt sich nicht");
    await ok([{ op: "update", id: r.refs.f, props: { bindVariables: { gap: null } } }]);
    expect((await raw(r.refs.f)).bindings.spacing).toBeUndefined();
  });

  it("Stile anlegen, ändern und löschen; Text-Runs", async () => {
    const r = await ok([
      { op: "style", type: "paint", name: "Marke/Primär", color: "#0055aa" },
      { op: "style", type: "text", name: "Text/Fließtext", text: { fontFamily: "Inter", fontStyle: "Regular", fontSize: 15, lineHeight: 22 } },
      { op: "create", ref: "box", type: "rectangle", parent: page, props: { name: "Fläche", y: 800, width: 40, height: 40, fillStyle: "Marke/Primär" } },
      { op: "create", ref: "txt", type: "text", parent: page, props: { name: "Absatz", y: 900, text: "Hallo Welt", textStyle: "Text/Fließtext" } },
    ]);
    expect(r.styles).toBe(2);
    const box = await raw(r.refs.box);
    expect(box.styleRefs.fill).toBeDefined();
    const txt = await raw(r.refs.txt);
    expect(txt.text.style.fontSize).toBe(15);

    await ok([{ op: "style", type: "paint", name: "Marke/Primär", color: "#ff0000", description: "Hauptfarbe" }]);
    const box2 = await raw(r.refs.box);
    expect(box2.fills[0].color.r).toBeCloseTo(1);
    const styles = (await dump()).styles as Record<string, Json>;
    expect(Object.values(styles).find((s) => s.name === "Marke/Primär")!.description).toBe("Hauptfarbe");
    await fail([{ op: "style", type: "paint", name: "Marke/Primär", delete: true }], "verwendet");
    await ok([{ op: "style", type: "effect", name: "Schatten", from: r.refs.box }, { op: "style", type: "effect", name: "Schatten", delete: true }]);

    await ok([{ op: "update", id: r.refs.txt, props: { runs: [{ start: 0, end: 5, fontWeight: 700, fontStyle: "Bold", fill: "#00ff00" }, { start: 6, end: 10, textDecoration: "underline", link: "https://example.org" }] } }]);
    const runs = (await raw(r.refs.txt)).text.runs as Json[];
    expect(runs.length).toBe(2);
    expect(runs[0]!).toMatchObject({ start: 0, end: 5, style: { fontWeight: 700, fontStyle: "Bold" } });
    expect(runs[0]!.fills[0].color.g).toBeCloseTo(1);
    expect(runs[1]!.style).toMatchObject({ textDecoration: "underline", link: "https://example.org" });
    await fail([{ op: "update", id: r.refs.txt, props: { runs: [{ start: 3, end: 50, fontSize: 20 }] } }], "außerhalb");
    await fail([{ op: "update", id: r.refs.box, props: { runs: [{ start: 0, end: 1, fontSize: 20 }] } }], "nur für Textebenen");
  });
});
