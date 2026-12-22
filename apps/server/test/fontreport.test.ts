import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { MoqliDocument, Node } from "@moqli/model";
import { buildSketchFixture } from "../../../packages/io-formats/test/sketch-fixture.ts";
import { fontReport, GoogleFonts } from "../src/fontreport.ts";
import { member, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const req = createRequire(import.meta.url);
const roboto = readFileSync(join(dirname(req.resolve("@expo-google-fonts/roboto/package.json")), "500Medium/Roboto_500Medium.ttf"));

const text = (id: string, family: string, style: string, weight: number, runs?: NonNullable<Node["text"]>["runs"]) => ({
  id, type: "text", text: { characters: "Hallo", style: { fontFamily: family, fontStyle: style, fontWeight: weight }, ...(runs ? { runs } : {}) },
}) as unknown as Node;

describe("Schriftenbericht", () => {
  it("zählt Texte je Familie, erkennt fehlende Familien und Schnitte", () => {
    const doc = { nodes: {
      a: text("a", "Poppins", "Bold", 700), b: text("b", "Poppins", "Regular", 400),
      c: text("c", "Inter", "Regular", 400, [{ start: 0, end: 2, style: { fontFamily: "Inter", fontStyle: "Black Italic", fontWeight: 900 } }]),
      d: text("d", "Roboto", "Light", 300),
      e: { id: "e", type: "frame" } as unknown as Node,
    } } as Pick<MoqliDocument, "nodes">;
    const r = fontReport(doc, [
      { family: "Inter", weight: 400, italic: false, builtin: true },
      { family: "Roboto", weight: 400, italic: false, builtin: false },
    ], { googleFonts: false });
    expect(r.missing).toBe(1);
    expect(r.partial).toBe(2);
    expect(r.families.map((f) => [f.family, f.status, f.texts])).toEqual([["Poppins", "missing", 2], ["Inter", "partial", 1], ["Roboto", "partial", 1]]);
    expect(r.families[1]!.styles).toEqual([{ style: "Regular", weight: 400, italic: false, available: true }, { style: "Black Italic", weight: 900, italic: true, available: false }]);
    expect(r.families[2]!.source).toBe("uploaded");
  });

  it("fragt Google Fonts mit TTF-Kennung und liest die Schnitte", async () => {
    const calls: string[] = [];
    const g = new GoogleFonts("https://g.test", (async (url: string, init?: RequestInit) => {
      calls.push(`${url} ${(init?.headers as Record<string, string> | undefined)?.["user-agent"] ?? ""}`);
      if (url.includes("css2?family=Poppins")) return new Response("@font-face{}");
      if (url.includes("css2?")) return new Response("", { status: 400 });
      if (url.includes("/css?family=Fira+Code:")) return new Response(`@font-face { font-family: 'Fira Code'; font-style: normal; font-weight: 400; src: url(https://g.test/a.ttf) format('truetype'); }
@font-face { font-family: 'Fira Code'; font-style: italic; font-weight: 700; src: url(https://g.test/b.ttf) format('truetype'); }`);
      return new Response(new Uint8Array([1, 2, 3]));
    }) as typeof fetch);
    expect(await g.has("Poppins")).toBe(true);
    expect(await g.has("Segoe UI")).toBe(false);
    expect(calls[1]).toContain("css2?family=Segoe+UI");
    const faces = await g.download("Fira Code");
    expect(faces.map((f) => [f.family, f.weight, f.italic, f.bytes.length])).toEqual([["Fira Code", 400, false, 3], ["Fira Code", 700, true, 3]]);
    expect(calls.find((c) => c.includes("/css?"))).toMatch(/Mozilla\/4\.0/);
  });
});

describe("Schriften einer Datei über REST, MCP und Google Fonts", () => {
  const apps: TestApp[] = [];
  afterEach(async () => { while (apps.length) await apps.pop()!.close(); });

  async function withFile(config = {}, opts = {}) {
    const t = await testApp(config, opts);
    apps.push(t);
    const ctx = await setup(t.app);
    const body = multipartBody("Entwurf.sketch", buildSketchFixture());
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    return { t, ctx, file: r.json()[0].id as string };
  }

  it("Bericht für Lesende, gleich über MCP; Google aus = 403", async () => {
    const { t, ctx, file } = await withFile();
    const r = await ctx.owner.get(`/api/files/${file}/fonts`);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ missing: 0, googleFonts: false, families: [expect.objectContaining({ family: "Inter", status: expect.stringMatching(/available|partial/), source: "builtin" })] });
    const q = await ctx.owner.post("/api/q/get_fonts", { fileId: file, onlyMissing: true });
    expect(q.statusCode, q.body).toBe(200);
    expect(q.json().families.every((f: { status: string }) => f.status !== "available")).toBe(true);
    expect((await ctx.owner.post(`/api/orgs/${ctx.orgId}/fonts/google`, { family: "Roboto" })).statusCode).toBe(403);
    expect((await t.app.inject({ method: "GET", url: `/api/files/${file}/fonts` })).statusCode).toBe(401);
  });

  it("holt eine Familie von Google Fonts als Schriften der Organisation (nur Admins)", async () => {
    const fake = (async (url: string) => url.includes("/css?")
      ? new Response("@font-face { font-family: 'Roboto Flex'; font-style: normal; font-weight: 600; src: url(https://g.test/r.ttf) format('truetype'); }")
      : new Response(new Uint8Array(roboto))) as typeof fetch;
    const { ctx, file } = await withFile({ googleFonts: true, googleFontsBase: "https://g.test" }, { fontFetch: fake });
    const { client: m } = await member((apps[0]!).app, ctx.owner, ctx.orgId, "mia@example.org");
    expect((await m.post(`/api/orgs/${ctx.orgId}/fonts/google`, { family: "Roboto" })).statusCode).toBe(403);
    expect((await ctx.owner.post(`/api/orgs/${ctx.orgId}/fonts/google`, { family: "<script>" })).statusCode).toBe(400);
    const r = await ctx.owner.post(`/api/orgs/${ctx.orgId}/fonts/google`, { family: "Roboto Flex" });
    expect(r.statusCode, r.body).toBe(201);
    // Name und Schnitt aus Googles CSS, nicht aus der (bei variablen Schriften oft verfälschten) Datei
    expect(r.json()).toEqual([expect.objectContaining({ family: "Roboto Flex", weight: 600, style: "Semi Bold", builtin: false, fileName: "RobotoFlex-600.ttf (Google Fonts)" })]);
    const list = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/fonts`)).json();
    expect(list.filter((f: { family: string; builtin: boolean }) => f.family === "Roboto Flex" && !f.builtin)).toHaveLength(1);
    // der Server-Textsatz findet die Familie unter dem gespeicherten Namen
    const lib = await (apps[0]!).services.fonts.library(ctx.orgId, ["Roboto Flex"]);
    expect(lib.resolve("Roboto Flex", "Semi Bold")?.exact).toBe(true);
    expect((await ctx.owner.get(`/api/files/${file}/fonts`)).json().googleFonts).toBe(true);
    const audit = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/audit?action=font.google`)).json();
    expect(Array.isArray(audit) ? audit : audit.entries).toHaveLength(1);
  });
});
