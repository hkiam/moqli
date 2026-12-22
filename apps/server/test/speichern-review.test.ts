/**
 * Review-Korrekturen „Version speichern ohne Sperre“ (docs/19, 28.11.2026): Während des Speicherns darf der Live-Stand
 * weder Seiten verlieren (Verdrängen, Ruhen) noch ersetzt werden (Entladen, Formatwechsel), ohne dass die Datenbank
 * nachgeführt wird. Ein Abbruch zwischen „Version angelegt“ und Abschluss verliert keine bestätigten Änderungen.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { runSave, saveRun } from "../src/savecompute.ts";
import { SAVE_FAILED_MESSAGE } from "../src/documents.ts";
import { generateBigfile, moqliFile } from "../../../tools/bigfile/generate.ts";
import { multipartBody, setup, testApp, type TestApp } from "./helpers.ts";
import type { MoqliDocument, Node } from "@moqli/model";

type Priv = {
  loaded: Map<string, { kind: string; pages: Map<string, unknown>; dormant?: Map<string, unknown> }>;
  shrink: (fileId: string, live: unknown, need: number) => number;
  evict: () => void;
};

describe("Version speichern ohne Sperre: Review-Korrekturen", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId = "";
  let p: never;
  let pa: Node, pb: Node;
  let tops: (pid: string) => Node[];

  const set = (id: string, name: string) => ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id, set: { name } }] });
  const priv = () => t.services.live as unknown as Priv;
  const nameIn = async (id: string) => (await t.services.live.document(fileId)).doc.nodes[id]?.name;
  const versions = async () => (await t.services.files.versions(fileId)).length;

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
    p = { user: { id: ctx.ownerId, email: "owner@example.org", name: "Olga Owner", isAdmin: false, disabled: false }, via: "session" } as never;
    const body = multipartBody("review.moqli", moqliFile(generateBigfile({ nodes: 3000, seed: 11, name: "Review" })));
    const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: ctx.owner.cookie } });
    expect(up.statusCode, up.body).toBe(201);
    fileId = (up.json() as { id: string }[])[0]!.id;
    expect((await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true })).statusCode).toBe(200);
    const doc: MoqliDocument = (await t.services.live.document(fileId)).doc;
    tops = (pid: string) => Object.values(doc.nodes).filter((n) => n.parentId === pid).sort((a, b) => (a.id < b.id ? -1 : 1));
    [pa, pb] = Object.values(doc.nodes).filter((n) => n.type === "page" && tops(n.id).length >= 3).sort((a, b) => (a.id < b.id ? -1 : 1)) as [Node, Node];
    expect(pb).toBeTruthy();
  });
  afterAll(async () => { await t.close(); });
  // jeder Fall beginnt mit einem gespeicherten, ungeänderten Stand
  beforeEach(async () => {
    if (await t.services.live.dirty(fileId)) await t.services.live.commit(p, fileId, (d) => t.services.roundtrip.saveDocumentVersion(p, fileId, d, "Vorher"));
  });

  it("Befund 1: Seite mit ungespeicherten Änderungen wird während des Speicherns nicht verdrängt und verliert nichts", async () => {
    const a = tops(pa.id)[0]!;
    const a2 = tops(pa.id)[1]!;
    const b = tops(pb.id)[0]!;
    expect((await set(a.id, "B1 vor dem Speichern")).statusCode).toBe(200);
    // Nutzer arbeitet auf Seite B weiter; A ist nicht abonniert und hat ausstehende Updates
    expect((await set(b.id, "B1 auf Seite B")).statusCode).toBe(200);
    let freed = -1;
    await t.services.live.commit(p, fileId, async (d) => {
      const live = priv().loaded.get(fileId)!;
      // Speicherdruck mitten im Speichern
      freed = priv().shrink(fileId, live, Number.MAX_SAFE_INTEGER);
      priv().evict();
      return t.services.roundtrip.saveDocumentVersion(p, fileId, d, "B1");
    });
    expect(freed).toBe(0);
    expect(await t.services.live.dirty(fileId)).toBe(false);
    // A erneut bearbeiten (lädt ihr Seiten-Doc) – der Stand vor dem Speichern muss erhalten sein
    expect((await set(a2.id, "B1 danach")).statusCode).toBe(200);
    expect(await nameIn(a.id)).toBe("B1 vor dem Speichern");
    await t.services.live.unload(fileId);
    expect(await nameIn(a.id)).toBe("B1 vor dem Speichern");
    expect(await nameIn(a2.id)).toBe("B1 danach");
  });

  it("Befund 1: nicht neu geschriebene Docs behalten ihre Updates (nur Docs mit neuer Basis werden geleert)", async () => {
    const a = tops(pa.id)[2]!;
    expect((await set(a.id, "B1b vor dem Speichern")).statusCode).toBe(200);
    // Seite A tritt hinter dem Rücken des Speicherns aus dem Speicher (wie früher durch `shrink`)
    await t.services.live.commit(p, fileId, async (d) => {
      const live = priv().loaded.get(fileId)!;
      const pid = pa.id;
      (live.pages.get(pid) as { ydoc: { destroy(): void } } | undefined)?.ydoc.destroy();
      live.pages.delete(pid);
      return t.services.roundtrip.saveDocumentVersion(p, fileId, d, "B1b");
    });
    expect((await set(tops(pa.id)[1]!.id, "B1b danach")).statusCode).toBe(200);
    expect(await nameIn(a.id)).toBe("B1b vor dem Speichern");
  });

  it("Befund 2: Entladen während des Speicherns wartet; Änderungen währenddessen bleiben und die Basis ist die neue Version", async () => {
    const b = tops(pb.id)[1]!;
    const a = tops(pa.id)[0]!;
    expect((await set(a.id, "B2 vor dem Speichern")).statusCode).toBe(200);
    let unloading: Promise<void> | undefined;
    let during = 0;
    const saved = await t.services.live.commit(p, fileId, async (d) => {
      unloading = t.services.live.unload(fileId);
      await new Promise((r) => setTimeout(r, 20));
      during = (await set(b.id, "B2 während des Speicherns")).statusCode;
      return t.services.roundtrip.saveDocumentVersion(p, fileId, d, "B2");
    });
    await unloading;
    expect(during).toBe(200);
    const row = await t.services.db.one<{ base_version: number; changed: boolean }>("select base_version, changed from live_docs where file_id = $1", [fileId]);
    expect(row).toEqual({ base_version: saved.version, changed: true });
    expect(await nameIn(b.id)).toBe("B2 während des Speicherns");
    await t.services.live.unload(fileId);
    expect(await nameIn(b.id)).toBe("B2 während des Speicherns");
    expect(await t.services.live.dirty(fileId)).toBe(true);
  });

  it("Befund 2: Formatwechsel während des Speicherns wartet auf das Ende", async () => {
    const b = tops(pb.id)[2]!;
    expect((await set(b.id, "B2f vor dem Speichern")).statusCode).toBe(200);
    let converting: Promise<unknown> | undefined;
    const saved = await t.services.live.commit(p, fileId, async (d) => {
      converting = t.services.live.convertFormat(fileId, false);
      await new Promise((r) => setTimeout(r, 20));
      return t.services.roundtrip.saveDocumentVersion(p, fileId, d, "B2f");
    });
    await converting;
    const row = await t.services.db.one<{ base_version: number; changed: boolean }>("select base_version, changed from live_docs where file_id = $1", [fileId]);
    expect(row).toEqual({ base_version: saved.version, changed: false });
    expect(await nameIn(b.id)).toBe("B2f vor dem Speichern");
    await t.services.live.unload(fileId);
  });

  it("Befund 2: Wird der Stand dennoch ersetzt, folgt die Basis in der Datenbank der neuen Version", async () => {
    const b = tops(pb.id)[0]!;
    expect((await set(b.id, "B2e vor dem Speichern")).statusCode).toBe(200);
    const saved = await t.services.live.commit(p, fileId, async (d) => {
      // Stand ohne Warten ersetzen (wie ein künftiger Pfad, der das Festhalten nicht beachtet)
      const l = priv() as unknown as { docs: Map<string, unknown>; loaded: Map<string, unknown> };
      l.docs.delete(fileId);
      l.loaded.delete(fileId);
      return t.services.roundtrip.saveDocumentVersion(p, fileId, d, "B2e");
    });
    const row = await t.services.db.one<{ base_version: number; changed: boolean }>("select base_version, changed from live_docs where file_id = $1", [fileId]);
    expect(row).toEqual({ base_version: saved.version, changed: true });
    expect(await nameIn(b.id)).toBe("B2e vor dem Speichern");
  });

  it("Befund 3: Abbruch nach dem Anlegen der Version verliert keine Änderungen, die währenddessen bestätigt wurden", async () => {
    const b = tops(pb.id)[1]!;
    const a = tops(pa.id)[1]!;
    expect((await set(a.id, "B3 vor dem Speichern")).statusCode).toBe(200);
    let version = 0;
    let row: unknown;
    await expect(t.services.live.commit(p, fileId, async (d) => {
      expect((await set(b.id, "B3 während des Speicherns")).statusCode).toBe(200);
      const r = await t.services.roundtrip.saveDocumentVersion(p, fileId, d, "B3");
      version = r.version;
      // in derselben Transaktion wie die Version: Basis des Live-Stands ist die neue Version (geändert, Liste unbekannt)
      row = await t.services.db.one("select base_version, changed from live_docs where file_id = $1", [fileId]);
      throw new Error("Absturz nach addVersion");
    })).rejects.toThrow("Absturz");
    expect(row).toEqual({ base_version: version, changed: true });
    // wie nach einem Neustart
    await t.services.live.unload(fileId);
    expect(await nameIn(b.id)).toBe("B3 während des Speicherns");
    expect(await nameIn(a.id)).toBe("B3 vor dem Speichern");
    expect(await t.services.live.dirty(fileId)).toBe(true);
    const info = (await ctx.owner.get(`/api/files/${fileId}/live/info`)).json() as { baseVersion: number };
    expect(info.baseVersion).toBe(version);
  });

  it("Befund 4a: Antwort von „Version speichern“ meldet Änderungen, die während des Speicherns kamen", async () => {
    const b = tops(pb.id)[2]!;
    expect((await set(b.id, "B4a vor")).statusCode).toBe(200);
    const rt = t.services.roundtrip as unknown as { saveDocumentVersion: (...a: unknown[]) => Promise<unknown> };
    const orig = rt.saveDocumentVersion.bind(rt);
    rt.saveDocumentVersion = async (...a: unknown[]) => { await set(b.id, "B4a während"); return orig(...a); };
    try {
      const r = await ctx.owner.post(`/api/files/${fileId}/versions/live`, {});
      expect(r.statusCode, r.body).toBe(201);
      expect((r.json() as { changed: boolean }).changed).toBe(true);
    } finally { rt.saveDocumentVersion = orig; }
    const r2 = await ctx.owner.post(`/api/files/${fileId}/versions/live`, {});
    expect(r2.statusCode, r2.body).toBe(201);
    expect((r2.json() as { changed: boolean }).changed).toBe(false);
  });

  it("ohne Änderungen legt der automatische Stand keine identische Version an", async () => {
    const before = await versions();
    // Datenbank meint „geändert“, der Live-Stand weiß es besser
    await t.services.live.document(fileId);
    await t.services.db.query("update live_docs set changed = true, last_user = $2, last_change = now() - interval '1 hour' where file_id = $1", [fileId, ctx.ownerId]);
    await t.services.autosave.run({ idleMs: 0, maxMs: 0 });
    expect(await versions()).toBe(before);
    expect(await t.services.live.dirty(fileId)).toBe(false);
  });
});

describe("Speicher-Worker: Grenze, Wiederholung, verständliche Meldung (Befund 4b/4c)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId = "";
  const abort = new URL("./fixtures/saveworker-abbruch.ts", import.meta.url);
  const orig = { ...saveRun };
  afterEach(() => { Object.assign(saveRun, { max: orig.max, workerUrl: undefined, compute: orig.compute }); });

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } }, { saveWorker: true });
    ctx = await setup(t.app);
    const body = multipartBody("worker.moqli", moqliFile(generateBigfile({ nodes: 1500, seed: 5, name: "Worker" })));
    const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: ctx.owner.cookie } });
    expect(up.statusCode, up.body).toBe(201);
    fileId = (up.json() as { id: string }[])[0]!.id;
    expect((await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true })).statusCode).toBe(200);
  });
  afterAll(async () => { await t.close(); });

  const frame = async () => Object.values((await t.services.live.document(fileId)).doc.nodes).find((n) => n.type === "frame")!;
  const rename = async (id: string, name: string) => expect((await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id, set: { name } }] })).statusCode).toBe(200);

  it("bricht der Worker ab, wird einmal ohne Worker gerechnet – die Version entsteht", async () => {
    const f = await frame();
    await rename(f.id, "4c Wiederholung");
    saveRun.workerUrl = abort;
    const retried = saveRun.retried;
    const r = await ctx.owner.post(`/api/files/${fileId}/versions/live`, { label: "4c" });
    expect(r.statusCode, r.body).toBe(201);
    expect(saveRun.retried).toBe(retried + 1);
    expect((await t.services.docs.load(fileId)).document.nodes[f.id]!.name).toBe("4c Wiederholung");
    expect(await t.services.live.dirty(fileId)).toBe(false);
  });

  it("scheitert auch die Wiederholung: 503 mit verständlichem Text, Live-Stand unverändert, erneutes Speichern klappt", async () => {
    const f = await frame();
    await rename(f.id, "4c bleibt");
    const before = (await t.services.files.get(fileId))!.version;
    saveRun.workerUrl = abort;
    saveRun.compute = async () => { throw new Error("Rechenfehler mit Betriebsdetails"); };
    const r = await ctx.owner.post(`/api/files/${fileId}/versions/live`, {});
    expect(r.statusCode).toBe(503);
    expect((r.json() as { error: string }).error).toBe(SAVE_FAILED_MESSAGE);
    expect((await t.services.files.get(fileId))!.version).toBe(before);
    expect(await t.services.live.dirty(fileId)).toBe(true);
    expect((await t.services.live.document(fileId)).doc.nodes[f.id]!.name).toBe("4c bleibt");
    Object.assign(saveRun, { workerUrl: undefined, compute: orig.compute });
    const again = await ctx.owner.post(`/api/files/${fileId}/versions/live`, {});
    expect(again.statusCode, again.body).toBe(201);
    expect((await t.services.files.get(fileId))!.version).toBe(before + 1);
    expect((await t.services.docs.load(fileId)).document.nodes[f.id]!.name).toBe("4c bleibt");
    expect((again.json() as { changed: boolean }).changed).toBe(false);
  });

  it("höchstens `MOQLI_SAVE_WORKERS` Speicher-Worker zugleich, weitere warten", async () => {
    saveRun.max = 1;
    saveRun.workerUrl = abort;
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    let started = 0;
    saveRun.compute = async () => { started++; await gate; return { meta: {} } as never; };
    const job = { edited: { kind: "live-parts", head: {}, pages: [] }, flags: { v1Compat: false, v2: true }, base: { version: 1, meta: {} }, existing: [] } as never;
    const io = { get: async () => undefined };
    const peak = saveRun.peak;
    saveRun.peak = 0;
    const a = runSave(job, io, { worker: true });
    const b = runSave(job, io, { worker: true });
    for (let i = 0; i < 200 && started < 1; i++) await new Promise((r) => setTimeout(r, 25));
    expect(started).toBe(1);
    expect(saveRun.running).toBe(1);
    expect(saveRun.waiting).toBe(1);
    open();
    await Promise.all([a, b]);
    expect(started).toBe(2);
    expect(saveRun.peak).toBe(1);
    expect(saveRun.running).toBe(0);
    saveRun.peak = Math.max(peak, 1);
  });
});
