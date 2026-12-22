/**
 * Vom Entwurf zum Code: Komponenten mit Varianten und Eigenschaften werden React-Komponenten mit Props,
 * Bildschirme rufen sie auf (generate_code mit components, export_react_project mit src/components).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Code aus eigenen Komponenten", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: { id: string; pages: { id: string }[] };
  let screen: string;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    file = (await ctx.owner.post("/api/q/create_file", { name: "Code", projectId: ctx.projectId })).json();
    const page = file.pages[0]!.id;
    const ops = [
      { op: "create", ref: "a", type: "component", parent: page, props: { name: "Status=Offen", x: 400, width: 200, height: 40, fill: "#eeeeee", autoLayout: { direction: "horizontal", padding: 8, spacing: 8 } } },
      { op: "create", ref: "t", type: "text", parent: "$a", props: { name: "Titel", text: "Aufgabe" } },
      { op: "property", component: "$a", name: "Titel", type: "text", bind: "$t" },
      { op: "clone", ref: "b", id: "$a", props: { name: "Status=Erledigt", y: 60, fill: "#ccffcc" } },
      { op: "variants", ref: "s", ids: ["$a", "$b"], name: "Aufgabe" },
      { op: "create", ref: "f", type: "frame", parent: page, props: { name: "Liste", width: 320, height: 300, autoLayout: { direction: "vertical", padding: 16, spacing: 8 } } },
      { op: "instance", component: "Aufgabe", parent: "$f", props: { variant: { Status: "Erledigt" }, properties: { Titel: "Milch kaufen" } } },
    ];
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "Liste", apply: true, ops });
    expect(r.statusCode, r.body).toBe(200);
    screen = r.json().refs.f;
  });
  afterAll(() => t.close());

  it("generate_code liefert den Bildschirm und die Komponente mit Props", async () => {
    const r = await ctx.owner.post("/api/q/generate_code", { fileId: file.id, nodeId: screen, styling: "css" });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.body).toContain('<Aufgabe status="Erledigt" titel="Milch kaufen"');
    expect(r.body).toContain("// ---- components/Aufgabe.tsx ----");
    expect(r.body).toContain('status?: "Offen" | "Erledigt";');
    expect(r.body).toContain("{titel}");
    const inline = await ctx.owner.post("/api/q/generate_code", { fileId: file.id, nodeId: screen, styling: "css", components: false });
    expect(inline.body).not.toContain("// ---- components/");
  });

  it("export_react_project legt Komponenten unter src/components ab; das Set ist kein Bildschirm", async () => {
    const r = await ctx.owner.post("/api/q/export_react_project", { fileId: file.id, pageId: file.pages[0]!.id });
    expect(r.statusCode, r.body).toBe(200);
    const p = r.json() as { screens: { name: string }[]; files: Record<string, string> };
    expect(p.screens.map((s) => s.name)).toEqual(["Liste"]);
    expect(Object.keys(p.files)).toContain("src/components/Aufgabe.tsx");
    expect(p.files["src/screens/generated/Liste.tsx"]).toContain('import { Aufgabe } from "../../components/Aufgabe";');
    expect(p.files["src/screens/Liste.tsx"]).toContain('export * from "./generated/Liste";');
    expect(p.files["src/components/Aufgabe.tsx"]).toContain('export * from "./generated/Aufgabe";');
    // Abgleich (npm run moqli:sync): JSON mit Liste der erzeugten Dateien und Herkunft
    const j = await ctx.owner.get(`/api/files/${file.id}/export/react?page=${file.pages[0]!.id}&format=json`);
    expect(j.statusCode, j.body).toBe(200);
    const sync = j.json() as { files: Record<string, string>; generated: string[]; assets: unknown[]; fonts: { path: string; url: string }[] };
    expect(sync.generated).toContain("src/components/generated/Aufgabe.tsx");
    expect(sync.generated).not.toContain("src/components/Aufgabe.tsx");
    expect(JSON.parse(sync.files["moqli.json"]!)).toMatchObject({ fileId: file.id, pageId: file.pages[0]!.id });
    expect(sync.files["package.json"]).toContain('"moqli:sync"');
  });
});
