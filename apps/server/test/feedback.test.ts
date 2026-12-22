import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mcp, member, setup, testApp, type TestApp } from "./helpers.ts";

// kleinstes gültiges PNG (1 × 1)
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("Rückmeldungen", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  it("sammelt Rückmeldungen mit Kontext; Administration holt sie per REST und MCP ab", async () => {
    const m = await member(t.app, ctx.owner, ctx.orgId, "mia@example.org");
    // ohne Anmeldung nicht
    expect((await t.app.inject({ method: "POST", url: "/api/feedback", payload: { kind: "bug", title: "x" } })).statusCode).toBe(401);
    // ungültiges Bild
    expect((await m.client.post("/api/feedback", { kind: "bug", title: "x", screenshot: "data:image/png;base64,AAAA" })).statusCode).toBe(400);

    const sent = await m.client.post("/api/feedback", {
      kind: "bug", title: "Label überdeckt Kopfzeile", description: "Hinter den Checkboxen steht „La“.",
      context: { url: "/file/x", fileId: "00000000-0000-0000-0000-000000000000", page: "Große Testdatei", selection: ["200:14091"] },
      log: [{ at: "2026-11-17T10:00:00Z", level: "error", message: "Boom" }],
      screenshot: PNG,
    });
    expect(sent.statusCode).toBe(201);
    const id = sent.json().id as string;
    await m.client.post("/api/feedback", { kind: "feature", title: "Dunkles Thema" });

    // Mitglieder sehen nur ihre eigenen, nicht die Liste aller
    expect((await m.client.get("/api/feedback")).statusCode).toBe(403);
    expect((await m.client.get("/api/feedback/mine")).json()).toHaveLength(2);
    expect((await m.client.get(`/api/feedback/${id}`)).statusCode).toBe(200);

    // Administration
    const list = (await ctx.owner.get("/api/feedback?status=open")).json();
    expect(list.map((f: { title: string }) => f.title)).toEqual(["Dunkles Thema", "Label überdeckt Kopfzeile"]);
    expect((await ctx.owner.get("/api/feedback?kind=bug")).json()).toHaveLength(1);
    const item = (await ctx.owner.get(`/api/feedback/${id}`)).json();
    expect(item).toMatchObject({ kind: "bug", status: "new", hasScreenshot: true, file: null, author: { name: "mia" } });
    expect(item.context.selection).toEqual(["200:14091"]);
    expect(item.log[0].message).toBe("Boom");
    const shot = await ctx.owner.get(`/api/feedback/${id}/screenshot`);
    expect(shot.headers["content-type"]).toBe("image/png");

    // per MCP abholen und erledigen; Lese-Token darf abholen, aber nicht ändern
    const ro = (await ctx.owner.post("/api/me/tokens", { name: "lesen", scopes: ["read"] })).json().token as string;
    const rw = (await ctx.owner.post("/api/me/tokens", { name: "agent", scopes: ["read", "write"] })).json().token as string;
    const call = async (token: string, name: string, args: unknown) => (await mcp(t.app, token, "tools/call", { name, arguments: args })).json().result;
    const listed = await call(ro, "list_feedback", { kind: "bug" });
    expect(JSON.parse(listed.content[0].text)[0].id).toBe(id);
    const got = await call(ro, "get_feedback", { id });
    expect(got.content[0].type).toBe("image");
    expect(JSON.parse(got.content[1].text).title).toBe("Label überdeckt Kopfzeile");
    expect((await call(ro, "update_feedback", { id, status: "done" })).isError).toBe(true);
    const done = await call(rw, "update_feedback", { id, status: "done", resolution: "Behoben in 4e615a2" });
    expect(JSON.parse(done.content[0].text)).toMatchObject({ status: "done", resolution: "Behoben in 4e615a2", handledBy: { name: "Olga Owner" } });

    // die meldende Person sieht den Stand
    expect((await m.client.get("/api/feedback/mine")).json().find((f: { id: string }) => f.id === id).status).toBe("done");
    expect((await ctx.owner.get("/api/feedback?status=open")).json()).toHaveLength(1);
    // Mitglieder per MCP: kein Zugriff
    const mt = (await m.client.post("/api/me/tokens", { name: "x" })).json().token as string;
    expect((await call(mt, "list_feedback", {})).isError).toBe(true);

    // löschen (Administration), samt Bild
    expect((await m.client.del(`/api/feedback/${id}`)).statusCode).toBe(403);
    expect((await ctx.owner.del(`/api/feedback/${id}`)).statusCode).toBe(204);
    expect((await ctx.owner.get(`/api/feedback/${id}`)).statusCode).toBe(404);
  });
});
