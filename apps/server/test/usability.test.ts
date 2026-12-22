import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MoqliDocument } from "@moqli/model";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { compactPath, summarizeTask, type TaskResult } from "../src/usability.ts";
import { Client, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const figs = realFigFiles();
const pick = figs.find((f) => f.includes("HR Dashboard")) ?? figs[0];

describe("Usability-Auswertung", () => {
  const task = { id: "a1", title: "Profil öffnen", description: "", start: "s", success: ["z"] };
  const r = (outcome: TaskResult["outcome"], screens: string[], ms: number, misses = 0, rating?: number): TaskResult => ({
    taskId: "a1", outcome, durationMs: ms, path: screens.map((screen, i) => ({ screen, t: i * 100 })),
    clicks: [...Array(misses)].map(() => ({ screen: "s", x: 10, y: 20, t: 5, hit: false })).concat([{ screen: "s", x: 50, y: 60, t: 9, hit: true }]),
    ...(rating ? { rating } : {}),
  });

  it("Erfolg, Median, Fehlklicks, direkte Pfade, SEQ", () => {
    const s = summarizeTask(task, [
      r("success", ["s", "z"], 4000, 0, 7), r("success", ["s", "m", "s", "z"], 9000, 2, 4), r("success", ["s", "s", "z"], 5000, 1, 6),
      r("gave-up", ["s", "m"], 30000, 3, 2), r("timeout", ["s"], 60000, 0),
    ]);
    expect(s).toMatchObject({ attempts: 5, success: 3, gaveUp: 1, timeout: 1, successRate: 0.6, medianMs: 5000, misclicksPerAttempt: 1.2, directRate: 0.4, rating: 4.8 });
    expect(s.paths[0]).toEqual({ screens: ["s", "z"], count: 2, success: 2 });
    expect(s.clicks["s"]).toHaveLength(11);
    expect(compactPath([{ screen: "a" }, { screen: "a" }, { screen: "b" }, { screen: "a" }])).toEqual(["a", "b", "a"]);
    expect(summarizeTask(task, [])).toMatchObject({ attempts: 0, successRate: null, medianMs: null, rating: null });
  });
});

describe.skipIf(!pick)("Usability-Tests über REST, Testlink und MCP", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;
  let frames: string[];

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("App.fig", readFileSync(pick!));
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    file = r.json()[0].id;
    const doc = (await t.services.docs.load(file)).document;
    const page = Object.values(doc.nodes).find((n) => n.type === "page" && Object.values(doc.nodes).some((c) => c.parentId === n.id && c.type === "frame"))!;
    frames = Object.values(doc.nodes).filter((n) => n.parentId === page.id && n.type === "frame").map((n) => n.id).slice(0, 2);
  }, 120_000);
  afterAll(async () => { await t.close(); });

  it("anlegen, freigeben, durchführen, auswerten", async () => {
    const [a, b = a!] = frames as [string, string?];
    const bad = await ctx.owner.post(`/api/files/${file}/usability-tests`, { title: "X", tasks: [{ title: "Y", start: "999:999", success: [a] }] });
    expect(bad.statusCode).toBe(400);
    const created = await ctx.owner.post(`/api/files/${file}/usability-tests`, { title: "Navigation", intro: "Danke!", tasks: [{ title: "Finde B", start: a, success: [b] }] });
    expect(created.statusCode).toBe(201);
    const test = created.json();
    expect(test).toMatchObject({ status: "draft", tasks: [{ id: "a1", start: a }], sessions: 0 });
    expect(test.url).toMatch(/\/t\/[\w-]{20,}$/);

    const anon = new Client(t.app);
    expect((await anon.get(`/api/ut/${test.token}`)).statusCode).toBe(403);
    await ctx.owner.patch(`/api/usability-tests/${test.id}`, { status: "open" });
    const pub = (await anon.get(`/api/ut/${test.token}`)).json();
    expect(pub).toMatchObject({ title: "Navigation", intro: "Danke!", fileId: file, tasks: [{ id: "a1", start: a, success: [b] }] });
    expect(pub.tasks[0].pageId).toBeTruthy();
    // Dokument und Bilder ohne Anmeldung, aber nur über den Testlink
    const doc = await anon.get(`/api/ut/${test.token}/document`);
    expect(doc.statusCode).toBe(200);
    const d = JSON.parse(gunzipSync(doc.rawPayload).toString()) as MoqliDocument;
    expect(d.nodes[a]).toBeTruthy();
    const hash = Object.keys(d.assets)[0];
    if (hash) expect((await anon.get(`/api/ut/${test.token}/assets/${hash}`)).statusCode).toBe(200);
    expect((await anon.get(`/api/files/${file}/document`)).statusCode).toBe(401);
    expect((await anon.get(`/api/ut/falscher-token-123/document`)).statusCode).toBe(404);

    // zwei Testläufe
    for (const [outcome, screens] of [["success", [a, b]], ["gave-up", [a]]] as const) {
      const s = await anon.post(`/api/ut/${test.token}/sessions`, { participant: "P", viewport: { w: 1280, h: 800 } });
      expect(s.statusCode).toBe(201);
      const sid = s.json().id;
      const res = await anon.post(`/api/ut/${test.token}/sessions/${sid}/results`, {
        taskId: "a1", outcome, durationMs: 4200, path: screens.map((screen, i) => ({ screen, t: i * 1000 })),
        clicks: [{ screen: a, x: 10, y: 10, t: 500, hit: false }, { screen: a, x: 100, y: 40, t: 900, hit: true }], rating: outcome === "success" ? 6 : 2, comment: "ok",
      });
      expect(res.statusCode).toBe(200);
      expect((await anon.post(`/api/ut/${test.token}/sessions/${sid}/results`, { taskId: "zz", outcome, durationMs: 1, path: [], clicks: [] })).statusCode).toBe(400);
      expect((await anon.post(`/api/ut/${test.token}/sessions/${sid}/finish`)).statusCode).toBe(200);
      expect((await anon.post(`/api/ut/${test.token}/sessions/${sid}/finish`)).statusCode).toBe(409);
    }

    const results = (await ctx.owner.get(`/api/usability-tests/${test.id}/results`)).json();
    expect(results.sessions).toHaveLength(2);
    expect(results.tasks[0]).toMatchObject({ attempts: 2, success: 1, gaveUp: 1, successRate: 0.5, medianMs: 4200, misclicksPerAttempt: 1, rating: 4 });
    expect(results.tasks[0].clicks[a]).toHaveLength(4);
    const csv = await ctx.owner.get(`/api/usability-tests/${test.id}/results.csv`);
    expect(csv.body).toContain("Finde B;gelöst;4,2;2;1;6;");
    expect(csv.body).not.toContain(`${a} > `);

    // Start und Ziele sind nach Testläufen fest
    const lock = await ctx.owner.patch(`/api/usability-tests/${test.id}`, { tasks: [{ id: "a1", title: "Finde B", start: b, success: [a] }] });
    expect(lock.statusCode).toBe(409);
    expect((await ctx.owner.patch(`/api/usability-tests/${test.id}`, { tasks: [{ id: "a1", title: "Neu", start: a, success: [b] }] })).json().tasks[0].title).toBe("Neu");

    // Neuer Link: alter gilt nicht mehr; beendet → 410
    const rotated = (await ctx.owner.post(`/api/usability-tests/${test.id}/token`)).json();
    expect(rotated.token).not.toBe(test.token);
    expect((await anon.get(`/api/ut/${test.token}`)).statusCode).toBe(404);
    await ctx.owner.patch(`/api/usability-tests/${test.id}`, { status: "closed" });
    expect((await anon.get(`/api/ut/${rotated.token}`)).statusCode).toBe(410);

    // Abfragen (MCP-Definitionen über REST)
    const list = (await ctx.owner.post("/api/q/list_usability_tests", { fileId: file })).json();
    expect(list).toHaveLength(1);
    const r2 = (await ctx.owner.post("/api/q/get_usability_results", { testId: test.id })).json();
    expect(r2.tasks[0].clicks).toBeUndefined();
    expect(r2.tasks[0].attempts).toBe(2);
    const mk = await ctx.owner.post("/api/q/create_usability_test", { fileId: file, title: "Zweiter", tasks: [{ title: "T", start: a, success: [b] }], status: "open" });
    expect(mk.json()).toMatchObject({ status: "open", path: expect.stringMatching(/^\/t\//) });

    expect((await ctx.owner.del(`/api/usability-tests/${test.id}`)).statusCode).toBe(204);
    expect((await ctx.owner.get(`/api/usability-tests/${test.id}`)).statusCode).toBe(404);
  });
});
