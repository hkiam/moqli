import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { member, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const req = createRequire(import.meta.url);
const roboto = readFileSync(join(dirname(req.resolve("@expo-google-fonts/roboto/package.json")), "500Medium/Roboto_500Medium.ttf"));

describe("Schriften", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(async () => { await t.close(); });
  const upload = (cookie: string, name: string, bytes: Uint8Array) => {
    const body = multipartBody(name, bytes);
    return t.app.inject({ method: "POST", url: `/api/orgs/${ctx.orgId}/fonts`, headers: { cookie, ...body.headers }, payload: body.payload });
  };

  it("liefert mitgelieferte Schriften als Liste und Datei", async () => {
    const list = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/fonts`)).json();
    expect(list.filter((f: { family: string }) => f.family === "Inter")).toHaveLength(18);
    expect(list.find((f: { id: string }) => f.id === "inter-600-italic")).toMatchObject({ style: "Semi Bold Italic", weight: 600, italic: true, builtin: true });
    const file = await t.app.inject({ method: "GET", url: `/api/orgs/${ctx.orgId}/fonts/inter-400` });
    expect(file.statusCode).toBe(200);
    expect(file.rawPayload.byteLength).toBeGreaterThan(100_000);
  });

  it("nimmt Schriften von Admins an, ersetzt gleiche Schnitte und löscht sie wieder", async () => {
    const r = await upload(ctx.owner.cookie, "Firmenschrift.ttf", roboto);
    expect(r.statusCode).toBe(201);
    const f = r.json()[0];
    expect(f).toMatchObject({ family: "Roboto", style: "Medium", weight: 500, italic: false, builtin: false });
    expect((await upload(ctx.owner.cookie, "Firmenschrift2.ttf", roboto)).statusCode).toBe(201);
    const mine = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/fonts`)).json().filter((x: { builtin: boolean }) => !x.builtin);
    expect(mine).toHaveLength(1);
    expect(mine[0].fileName).toBe("Firmenschrift2.ttf");
    const bytes = await ctx.owner.get(`/api/orgs/${ctx.orgId}/fonts/${mine[0].id}`);
    expect(bytes.rawPayload.byteLength).toBe(roboto.byteLength);
    expect((await t.app.inject({ method: "GET", url: `/api/orgs/${ctx.orgId}/fonts/${mine[0].id}` })).statusCode).toBe(401);
    expect((await ctx.owner.del(`/api/orgs/${ctx.orgId}/fonts/${mine[0].id}`)).statusCode).toBe(200);
    expect((await ctx.owner.get(`/api/orgs/${ctx.orgId}/fonts/${mine[0].id}`)).statusCode).toBe(404);
  });

  it("lehnt Fremdes und Mitglieder ohne Adminrecht ab", async () => {
    expect((await upload(ctx.owner.cookie, "x.woff2", roboto)).statusCode).toBe(415);
    expect((await upload(ctx.owner.cookie, "kaputt.ttf", new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).statusCode).toBe(422);
    const { client: m } = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    expect((await upload(m.cookie, "a.ttf", roboto)).statusCode).toBe(403);
    expect((await m.get(`/api/orgs/${ctx.orgId}/fonts`)).statusCode).toBe(200);
  });
});
