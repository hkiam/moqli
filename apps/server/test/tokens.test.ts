import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc } from "@moqli/model";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { member, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const figs = realFigFiles();
const pick = figs.find((f) => f.includes("HR Dashboard")) ?? figs[0];

describe.skipIf(!pick)("Token-Import per REST", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("App.fig", readFileSync(pick!));
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    file = r.json()[0].id;
  }, 120_000);
  afterAll(async () => { await t.close(); });

  it("übernimmt Tokens in den Live-Stand, mit Probelauf und Modes", async () => {
    const tokens = { color: { $type: "color", brand: { $value: "#0066ff" }, link: { $value: "{color.brand}" } } };
    const dry = await ctx.owner.post(`/api/files/${file}/tokens?dryRun=1`, tokens);
    expect(dry.statusCode, dry.body).toBe(200);
    expect(dry.json()).toMatchObject({ created: 2, updated: 0, collections: 1, dryRun: true });
    const live = async () => fromYDoc((await t.services.live.snapshot(file)).ydoc);
    expect(Object.values((await live()).variables).some((v) => v.name === "color/brand")).toBe(false);

    expect((await ctx.owner.post(`/api/files/${file}/tokens`, tokens)).json()).toMatchObject({ created: 2, dryRun: false });
    const dark = await ctx.owner.post(`/api/files/${file}/tokens?mode=Dunkel`, { color: { brand: { $type: "color", $value: "#99bbff" } } });
    expect(dark.json()).toMatchObject({ created: 0, updated: 1 });
    const doc = await live();
    const c = Object.values(doc.variableCollections).find((x) => x.name === "Tokens")!;
    expect(c.modes.map((m) => m.name)).toEqual(["Standard", "Dunkel"]);
    const brand = Object.values(doc.variables).find((v) => v.name === "color/brand")!;
    expect(brand.valuesByMode[c.modes[1]!.id]).toMatchObject({ r: 0.6 });
  }, 60_000);

  it("liefert ein Style-Dictionary-Paket als ZIP", async () => {
    const r = await t.app.inject({ method: "GET", url: `/api/files/${file}/tokens?format=style-dictionary`, headers: { cookie: ctx.owner.cookie } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers["content-type"]).toBe("application/zip");
    const { unzipSync, strFromU8 } = await import("fflate");
    const files = unzipSync(new Uint8Array(r.rawPayload));
    const names = Object.keys(files);
    expect(names.some((n) => n.endsWith("/config.mjs")), names.join(",")).toBe(true);
    expect(names.some((n) => n.endsWith("/themes.json"))).toBe(true);
    const pkg = JSON.parse(strFromU8(files[names.find((n) => n.endsWith("/package.json"))!]!));
    expect(pkg.devDependencies["style-dictionary"]).toBeTruthy();
  }, 60_000);

  it("verbindet eingelesene React-Komponenten mit den Komponenten der Datei", async () => {
    const { docComponents } = await import("@moqli/io-code");
    const doc = (await t.services.docs.load(file)).document;
    const comp = docComponents(doc)[0]?.node;
    expect(comp).toBeTruthy();
    const name = comp!.name.split("/").at(-1)!.replace(/[^a-zA-Z0-9]/g, "") || "X";
    const components = [{ name, path: "src/ui.tsx", props: [] }, { name: "GibtEsNicht", path: "src/x.tsx", props: [] }];
    const dry = await ctx.owner.post(`/api/files/${file}/code-components`, { components, dryRun: true });
    expect(dry.statusCode, dry.body).toBe(200);
    expect(dry.json().connections.some((c: { nodeId: string }) => c.nodeId === comp!.id)).toBe(true);
    expect(dry.json().unused).toContain("GibtEsNicht");
    expect((await ctx.owner.get(`/api/files/${file}/dev`)).json().some((i: { nodeId: string }) => i.nodeId === comp!.id)).toBe(false);
    const real = await ctx.owner.post(`/api/files/${file}/code-components`, { components, repo: "acme/ui" });
    expect(real.statusCode, real.body).toBe(200);
    const item = (await ctx.owner.get(`/api/files/${file}/dev`)).json().find((i: { nodeId: string }) => i.nodeId === comp!.id);
    expect(item.code).toMatchObject({ component: name, path: "src/ui.tsx", repo: "acme/ui", props: {} });
    expect((await ctx.owner.post(`/api/files/${file}/code-components`, { components: [{ name: "" }] })).statusCode).toBe(400);
  }, 60_000);

  it("liefert die Doku-Seite als HTML und als Paket", async () => {
    const r = await t.app.inject({ method: "GET", url: `/api/files/${file}/docs`, headers: { cookie: ctx.owner.cookie } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers["content-type"]).toContain("text/html");
    expect(r.body).toContain("Komponenten</title>");
    const img = /src="(\/api\/files\/[^"]+render\.png[^"]*)"/.exec(r.body);
    expect(img).toBeTruthy();
    const png = await t.app.inject({ method: "GET", url: img![1]!.replace(/&amp;/g, "&"), headers: { cookie: ctx.owner.cookie } });
    expect(png.statusCode).toBe(200);
    expect(png.headers["content-type"]).toBe("image/png");
    const z = await t.app.inject({ method: "GET", url: `/api/files/${file}/docs?format=zip`, headers: { cookie: ctx.owner.cookie } });
    expect(z.statusCode, z.body).toBe(200);
    const { unzipSync, strFromU8 } = await import("fflate");
    const files = unzipSync(new Uint8Array(z.rawPayload));
    const names = Object.keys(files);
    const index = names.find((n) => n.endsWith("-doku/index.html"))!;
    expect(index).toBeTruthy();
    expect(names.some((n) => n.includes("/bilder/") && n.endsWith(".png"))).toBe(true);
    expect(strFromU8(files[index]!)).toContain('src="bilder/');
    // verbundene Komponente (aus dem vorigen Test) bekommt Stories
    expect(names.some((n) => n.endsWith(".stories.tsx")), names.filter((n) => !n.includes("/bilder/")).join(",")).toBe(true);
    expect((await t.app.inject({ method: "GET", url: `/api/files/${file}/docs?format=pdf`, headers: { cookie: ctx.owner.cookie } })).statusCode).toBe(400);
  }, 120_000);

  it("Git-Sync: pull schreibt nur Geändertes, push übernimmt Tokens", async () => {
    const { mkdtemp, readFile: rf, writeFile: wf, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { tokensPull, tokensPush } = await import("../src/tokensync.ts");
    // fetch über die Test-App, angemeldet mit einem echten Zugriffstoken (wie in der CI)
    const token = (await ctx.owner.post("/api/me/tokens", { name: "ci", scopes: ["read", "write"] })).json().token as string;
    const f = (async (url: string, init: RequestInit = {}) => {
      const u = new URL(url);
      const r = await t.app.inject({ method: (init.method ?? "GET") as "GET", url: u.pathname + u.search, headers: init.headers as Record<string, string>, ...(init.body ? { payload: String(init.body) } : {}) });
      return new Response(r.statusCode === 204 ? null : new Uint8Array(r.rawPayload), { status: r.statusCode, headers: r.headers as Record<string, string> });
    }) as unknown as typeof fetch;
    const target = { server: "http://moqli.test/", file, token, fetch: f };
    const dir = await mkdtemp(join(tmpdir(), "moqli-sync-"));
    try {
      const a = await tokensPull(target, dir, "json");
      expect(a.changed).toEqual([join(dir, "tokens.json")]);
      expect(a.count).toBeGreaterThan(0);
      expect((await tokensPull(target, dir, "json")).changed).toEqual([]);
      const sd = await tokensPull(target, join(dir, "sd"), "style-dictionary");
      expect(sd.changed.some((c) => c.endsWith(join("sd", "config.mjs")))).toBe(true);
      // im Repo geändert und zurückgespielt
      await wf(join(dir, "neu.json"), JSON.stringify({ sync: { $type: "color", farbe: { $value: "#123456" } } }));
      expect(await tokensPush(target, join(dir, "neu.json"), { dryRun: true })).toMatchObject({ created: 1, dryRun: true });
      expect(await tokensPush(target, join(dir, "neu.json"))).toMatchObject({ created: 1, dryRun: false });
      expect((await tokensPull(target, dir, "json")).changed).toHaveLength(1);
      expect(await rf(join(dir, "tokens.json"), "utf8")).toContain("123456");
      await wf(join(dir, "kaputt.json"), "{");
      await expect(tokensPush(target, join(dir, "kaputt.json"))).rejects.toThrow("kein gültiges JSON");
      await expect(tokensPull({ ...target, file: "00000000-0000-0000-0000-000000000000" }, dir)).rejects.toThrow(/Server: 404/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, 60_000);

  it("prüft Rechte und Eingaben", async () => {
    const viewer = (await member(t.app, ctx.owner, ctx.orgId, "gast2@example.org", "guest")).client;
    expect([403, 404]).toContain((await viewer.post(`/api/files/${file}/tokens`, { a: { $value: 1 } })).statusCode);
    const bad = await ctx.owner.post(`/api/files/${file}/tokens`, { x: { $type: "shadow", $value: {} } });
    expect(bad.json()).toMatchObject({ created: 0, skipped: 1 });
  }, 60_000);
});
