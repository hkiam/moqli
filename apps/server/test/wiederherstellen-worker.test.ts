/**
 * Wiederherstellen rechnet wie „Speichern“ im Speicher-Worker (Lastbefund 29.11.2026: im Hauptthread blockierte es den
 * Server bei großen Dateien bis zu 56 s) – Ergebnis gleich dem Weg ohne Worker.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { isLiveParts, saveRun } from "../src/savecompute.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

async function scenario(t: TestApp, ctx: Awaited<ReturnType<typeof setup>>, wholeSaves?: { n: number }) {
  const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Zurück" })).json() as { id: string; pages: { id: string }[] };
  const r = await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "A", apply: true, screenshot: false, ops: [
    { op: "create", ref: "a", type: "frame", parent: file.pages[0]!.id, props: { name: "Vorher", width: 300, height: 100, fill: "#FF0000" } },
  ] });
  const a = r.json().refs.a as string;
  expect((await ctx.owner.post(`/api/files/${file.id}/versions/live`, {})).statusCode).toBeLessThan(300);
  const v = (await ctx.owner.get(`/api/files/${file.id}`)).json().version as number;
  await ctx.owner.post("/api/q/propose_changes", { fileId: file.id, title: "B", apply: true, screenshot: false, ops: [{ op: "update", id: a, props: { name: "Nachher", width: 50 } }] });
  expect((await ctx.owner.post(`/api/files/${file.id}/versions/live`, {})).statusCode).toBeLessThan(300);
  // nur das Wiederherstellen beobachten: speichert es ein ganzes Dokument im Hauptthread?
  const spy = vi.spyOn(t.services.docs, "saveDocumentVersion");
  const res = await ctx.owner.post(`/api/files/${file.id}/versions/${v}/restore`, {});
  if (wholeSaves) wholeSaves.n = spy.mock.calls.filter((c) => !isLiveParts(c[2])).length;
  spy.mockRestore();
  expect(res.statusCode, res.body).toBe(201);
  const { doc } = await t.services.live.document(file.id);
  return { name: doc.nodes[a]!.name, size: doc.nodes[a]!.size, version: (await ctx.owner.get(`/api/files/${file.id}`)).json().version as number };
}

describe("Wiederherstellen im Speicher-Worker", () => {
  let w: TestApp, inline: TestApp;
  let cw: Awaited<ReturnType<typeof setup>>, ci: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => {
    w = await testApp({}, { isolateImports: true }); cw = await setup(w.app);
    inline = await testApp(); ci = await setup(inline.app);
  });
  afterAll(async () => { await w.close(); await inline.close(); });

  it("stellt den alten Stand her, ohne im Hauptthread zu rechnen – gleich dem Weg ohne Worker", async () => {
    const compute = vi.spyOn(saveRun, "compute");
    const retried = saveRun.retried;
    const whole = { n: -1 };
    const viaWorker = await scenario(w, cw, whole);
    expect(compute).not.toHaveBeenCalled();
    expect(whole.n, "ganzes Dokument im Hauptthread gespeichert").toBe(0);
    expect(saveRun.retried).toBe(retried);
    compute.mockRestore();
    expect(viaWorker).toMatchObject({ name: "Vorher", size: { x: 300, y: 100 } });
    expect(viaWorker).toEqual(await scenario(inline, ci));
  }, 120_000);
});
