/** Der Skill „designset-agent“ kommt als MCP-Prompt mit Modus und als Resources; die Hinweise des Servers verweisen darauf. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadSkill, skillPromptText } from "../src/mcp.ts";
import { mcp, setup, testApp, type TestApp } from "./helpers.ts";

const SKILL_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../../skills/designset-agent");
/** Obergrenze je Prompt-Text (Zeichen) – der Prompt soll das Kontextfenster nicht sprengen */
const PROMPT_LIMIT = 100_000;

describe("MCP-Skill designset-agent", () => {
  let t: TestApp;
  let token: string;
  beforeAll(async () => {
    t = await testApp();
    const ctx = await setup(t.app);
    token = (await ctx.owner.post("/api/me/tokens", { name: "Agent", scopes: ["read", "write"] })).json().token as string;
  });
  afterAll(() => t.close());

  it("Skill-Datei ohne Kopfzeilen; Standardmodus hängt die bisherigen Referenzen an", () => {
    const s = loadSkill("designset-agent")!;
    expect(s.description).toMatch(/nachfragen statt nachbauen/);
    for (const ausloeser of ["bau Screen X", "Klickprototyp", "stimmt die Umsetzung"]) expect(s.description).toContain(ausloeser);
    expect(s.body).not.toMatch(/^---/);
    expect(s.text).toContain("## Drei Regeln");
    expect(s.text).toContain("Fehlt ein Muster: nachfragen");
    expect(s.text).toContain("<!-- references/sichten-bauen.md -->");
    expect(loadSkill("gibt-es-nicht")).toBeUndefined();
  });

  it("jede Referenz existiert, ist einem Modus zugeordnet oder verlinkt, und kein Modus-Prompt sprengt das Limit", () => {
    const s = loadSkill("designset-agent")!;
    const modi = JSON.parse(readFileSync(join(SKILL_DIR, "modi.json"), "utf8")) as { standard: string; modi: Record<string, { referenzen: string[] }> };
    expect(modi.modi[modi.standard]).toBeDefined();
    const zugeordnet = new Set<string>();
    for (const [name, m] of Object.entries(modi.modi)) {
      for (const r of m.referenzen) {
        expect(s.files.has(r), `${name}: ${r}`).toBe(true);
        zugeordnet.add(r);
      }
      const text = skillPromptText(s, name);
      expect(text.length, `Modus ${name}`).toBeLessThan(PROMPT_LIMIT);
      for (const r of m.referenzen) expect(text).toContain(`<!-- ${r} -->`);
    }
    // jede Datei unter references/ ist in SKILL.md verlinkt (also auffindbar) – und jeder Link zeigt auf eine vorhandene Datei
    const links = new Set([...s.body.matchAll(/\]\((references\/[\w.-]+\.md)\)/g)].map((x) => x[1]!));
    for (const p of s.files.keys()) if (p.startsWith("references/")) expect(links.has(p), p).toBe(true);
    for (const l of links) expect(s.files.has(l), l).toBe(true);
    expect(zugeordnet.has("references/moqli-lesen.md")).toBe(true);
    expect(() => skillPromptText(s, "gibt-es-nicht")).toThrow(/Unbekannter Modus.*sichten-bauen/);
  });

  it("als Prompt abrufbar, mit Auftrag und Modus; Referenzen als Resources", async () => {
    const init = await mcp(t.app, token, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.json().result.instructions).toContain("Prompt „designset-agent“");
    const list = (await mcp(t.app, token, "prompts/list", {})).json().result.prompts as { name: string; arguments: { name: string }[] }[];
    const p = list.find((x) => x.name === "designset-agent")!;
    expect(p.arguments.map((a) => a.name).sort()).toEqual(["auftrag", "modus"]);

    const got = (await mcp(t.app, token, "prompts/get", { name: "designset-agent", arguments: { auftrag: "Screen 02 auf DataGrid in Box umstellen" } })).json().result;
    const text = got.messages[0].content.text as string;
    expect(text).toContain("Fehlt ein Muster: nachfragen");
    expect(text).toMatch(/## Auftrag\nScreen 02/);

    const review = (await mcp(t.app, token, "prompts/get", { name: "designset-agent", arguments: { modus: "lesen", auftrag: "Lies die Maße von Screen 02" } })).json().result;
    const rt = review.messages[0].content.text as string;
    expect(rt).toContain("<!-- references/moqli-lesen.md -->");
    expect(rt).not.toContain("<!-- references/sichten-bauen.md -->");
    expect(rt).toContain("skill://designset-agent/references/sichten-bauen.md");

    const falsch = (await mcp(t.app, token, "prompts/get", { name: "designset-agent", arguments: { modus: "quatsch" } })).json();
    expect(JSON.stringify(falsch)).toMatch(/Unbekannter Modus/);

    const res = (await mcp(t.app, token, "resources/list", {})).json().result.resources as { uri: string; mimeType: string }[];
    const uris = res.map((r) => r.uri);
    expect(uris).toContain("skill://designset-agent/SKILL.md");
    expect(uris).toContain("skill://designset-agent/references/umsetzung-pruefen.md");
    const read = (await mcp(t.app, token, "resources/read", { uri: "skill://designset-agent/references/moqli-lesen.md" })).json().result;
    expect(read.contents[0].text).toContain("# Moqli lesen");
    expect(read.contents[0].mimeType).toBe("text/markdown");
  });
});
