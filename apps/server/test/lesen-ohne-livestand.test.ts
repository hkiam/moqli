/**
 * Review 28.11.2026: Reine Leseabfragen (`get_dump` erster Abschnitt, `get_node` mit Zielen auf anderen Seiten) dürfen
 * den Live-Stand nicht anlegen bzw. die Datei aufteilen – nur ein geladener oder aktueller seitenweiser Stand wird
 * gelesen, sonst der gespeicherte (wie beim Schriftenbericht in Strang AE).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { generateBigfile, moqliFile } from "../../../tools/bigfile/generate.ts";
import { multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

describe("Leseabfragen legen keinen Live-Stand an", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const upload = async (name: string, nodes: number) => {
    const body = multipartBody(`${name}.moqli`, moqliFile(generateBigfile({ nodes, seed: 5, name })));
    const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: ctx.owner.cookie } });
    expect(up.statusCode, up.body).toBe(201);
    return (up.json() as { id: string }[])[0]!.id;
  };
  const row = (id: string) => t.services.db.one<{ paged: number | null }>("select paged from live_docs where file_id = $1", [id]);

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
  });
  afterAll(async () => { await t.close(); });

  it("get_dump der ganzen Datei: unveränderte Datei bleibt ohne Live-Stand, Ergebnis wie bisher", async () => {
    const id = await upload("Lesen", 2000);
    const r = await ctx.owner.post("/api/q/get_dump", { fileId: id, limit: 50 });
    expect(r.statusCode, r.body.slice(0, 200)).toBe(200);
    expect((r.json() as { nodes: unknown[] }).nodes.length).toBe(50);
    expect(await row(id)).toBeUndefined();
    expect(t.services.live.stats().files.some((f) => f.fileId === id)).toBe(false);
  });

  it("aktueller seitenweiser Stand wird gelesen", async () => {
    const id = await upload("Lesen seitenweise", 2000);
    expect((await ctx.owner.put(`/api/files/${id}/live/format`, { pageDocs: true })).statusCode).toBe(200);
    await t.services.live.unload(id);
    const r = await ctx.owner.post("/api/q/get_dump", { fileId: id, limit: 50 });
    expect(r.statusCode, r.body.slice(0, 200)).toBe(200);
    expect((await row(id))?.paged).toBeTruthy();
  });
});
