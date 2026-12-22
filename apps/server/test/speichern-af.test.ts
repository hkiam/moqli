/**
 * Strang AF (docs/19 Phase 6): „Version speichern“ rechnet im Worker (savecompute.ts) statt im Hauptthread. Der neue
 * Weg muss genau dasselbe ablegen wie der bisherige (`MOQLI_SAVE_WORKER=0`: `assembleLean` + `saveDocumentVersion`):
 * Seiten- und ext-Blobs, Manifest, v1-Objekte, Fingerabdrücke (auch der nachträglich berechnete der Vorversion),
 * Metadaten und die Änderungsliste. Verglichen wird je Szenario Byte für Byte über alle Objekte der Datei.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { loadConfig } from "../src/config.ts";
import { livePrepare } from "../src/livedoc.ts";
import { generateBigfile, moqliFile } from "../../../tools/bigfile/generate.ts";
import { multipartBody, setup, testApp, type TestApp } from "./helpers.ts";
import type { MoqliDocument } from "@moqli/model";

interface Outcome { objects: Map<string, Buffer>; metas: unknown[]; changes: unknown[]; versions: unknown; digestReads: number; rebased: number }

const apps: TestApp[] = [];
afterEach(async () => { while (apps.length) await apps.pop()!.close(); });

/** Umgebung für die Dauer eines Laufs setzen (FileStore liest MOQLI_STORAGE_* beim Anlegen, LiveDocs MOQLI_SAVE_WORKER je Speichern) */
async function withEnv<T>(env: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return await fn(); } finally { for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}

const P = (ownerId: string) => ({ user: { id: ownerId, email: "owner@example.org", name: "Olga Owner", isAdmin: false, disabled: false }, via: "session" }) as never;

/**
 * Eine Datei hochladen, seitenweise bearbeiten (Umbenennen auf zwei Seiten, Verschieben zwischen Seiten – Grabsteine),
 * zweimal eine Version speichern und alle Objekte der Datei (ohne `live/`) einsammeln.
 */
async function scenario(upload: { name: string; bytes: Uint8Array }, opts: { parts: boolean; worker?: boolean; v1Compat?: boolean }): Promise<Outcome> {
  return withEnv({ MOQLI_SAVE_WORKER: opts.parts ? "1" : "0", MOQLI_STORAGE_V1_COMPAT: opts.v1Compat === false ? "0" : undefined }, async () => {
    const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } }, { saveWorker: !!opts.worker });
    apps.push(t);
    const ctx = await setup(t.app);
    const body = multipartBody(upload.name, upload.bytes);
    const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: ctx.owner.cookie } });
    expect(up.statusCode, up.body).toBe(201);
    const fileId = (up.json() as { id: string }[])[0]!.id;
    expect((await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true })).statusCode).toBe(200);
    expect((await ctx.owner.get(`/api/files/${fileId}/live/info`)).statusCode).toBe(200);
    // neuer Basisstand großer Seiten im Worker (rebaseOffMain) auch bei kleinen Testseiten
    (t.services.live as unknown as { d: { offload?: { minRaw?: number } } }).d.offload = { minRaw: 0 };
    const doc = (await t.services.live.document(fileId)).doc;
    const pages = (Object.values(doc.nodes).filter((n) => n.type === "page"));
    const tops = (pid: string) => Object.values(doc.nodes).filter((n) => n.parentId === pid).sort((a, b) => (a.id < b.id ? -1 : 1));
    const [pa, pb] = pages.filter((p) => tops(p.id).length >= 2).sort((a, b) => (a.id < b.id ? -1 : 1));
    const set = async (id: string, fields: Record<string, unknown>) => expect((await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id, set: fields }] })).statusCode).toBe(200);
    const out: Outcome = { objects: new Map(), metas: [], changes: [], versions: undefined, digestReads: 0, rebased: 0 };
    // der neue Weg rechnet die Änderungen im Worker und liest keine Fingerabdrücke mehr nach
    const files = t.services.files as unknown as { readDigest: (...a: unknown[]) => Promise<unknown> };
    const readDigest = files.readDigest.bind(files);
    files.readDigest = (...a: unknown[]) => { out.digestReads++; return readDigest(...a); };
    const save = async (label: string) => {
      // gleiche Ausgangslage: der gespeicherte Stand ist nicht geladen (sonst teilt `assembleLean` dessen Knoten, andere Reihenfolge)
      t.services.docs.evict(fileId);
      const r = await t.services.live.commit(P(ctx.ownerId), fileId, (d) => t.services.roundtrip.saveDocumentVersion(P(ctx.ownerId), fileId, d, label));
      out.changes.push(r.changes);
      out.metas.push(await t.services.files.get(fileId).then((m) => m && { pages: m.pages, stats: m.stats, source: m.source, version: m.version }));
    };
    await set(tops(pa!.id)[0]!.id, { name: "AF eins" });
    await set(tops(pb!.id)[1]!.id, { name: "AF zwei", visible: false });
    const mv = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "move", from: pa!.id, to: pb!.id, items: [{ id: tops(pa!.id)[1]!.id, parentId: pb!.id }] });
    expect(mv.statusCode, mv.body).toBe(200);
    await save("AF 1");
    // zweites Speichern: Basis hat jetzt Vollform und Fingerabdruck (schneller Weg im Worker)
    await set(tops(pb!.id)[0]!.id, { name: "AF drei" });
    await save("AF 2");
    out.rebased = t.services.live.rebaseStats.worker;
    expect(t.services.live.rebaseStats.fallback).toBe(0);
    // abgelegter Live-Stand (neue Basisstände, im Worker verschmolzen) gleich dem im Speicher
    const nodesOf = async () => { const d = (await t.services.live.document(fileId)).doc; return JSON.stringify(Object.keys(d.nodes).sort().map((id) => d.nodes[id])); };
    const before = await nodesOf();
    await t.services.live.unload(fileId);
    expect(await nodesOf()).toBe(before);
    out.versions = (await t.services.files.versions(fileId)).map((v) => ({ number: v.number, label: v.label, stats: v.stats, auto: v.auto }));
    const prefix = `files/${fileId}/`;
    for await (const k of t.services.files.blobs.list(prefix)) {
      if (k.startsWith(`${prefix}live/`)) continue;
      out.objects.set(k.slice(prefix.length), Buffer.from((await t.services.files.blobs.get(k))!));
    }
    return out;
  });
}

function expectSame(a: Outcome, b: Outcome, aOld = true) {
  expect([...b.objects.keys()].sort()).toEqual([...a.objects.keys()].sort());
  for (const [k, v] of a.objects) {
    const w = b.objects.get(k)!;
    if (Buffer.compare(v, w) === 0) continue;
    // Importbericht stammt aus dem Hochladen (Dauer des Imports), nicht aus dem Speichern
    if (k === "report.json") { const r = (x: Buffer) => ({ ...(JSON.parse(x.toString("utf8")) as object), durationMs: 0 }); expect(r(w)).toEqual(r(v)); continue; }
    // lesbarer Unterschied für gepackte JSON-Objekte
    const [x, y] = [v, w].map((z) => (k.endsWith(".gz") ? gunzipSync(z).toString("utf8") : z.toString("utf8")));
    let i = 0;
    while (i < x!.length && x![i] === y![i]) i++;
    expect.fail(`${k} unterscheidet sich ab Zeichen ${i}:\n${x!.slice(Math.max(0, i - 300), i + 200)}\n---\n${y!.slice(Math.max(0, i - 300), i + 200)}`);
  }
  expect(b.metas).toEqual(a.metas);
  expect(b.changes).toEqual(a.changes);
  expect(b.versions).toEqual(a.versions);
  // bisher las `changes` die Fingerabdrücke nach, neu kommen sie aus dem Worker; neue Basisstände großer Seiten im Worker
  if (aOld) expect(a.digestReads).toBeGreaterThan(0);
  expect(b.digestReads).toBe(0);
  expect(b.rebased).toBeGreaterThan(0);
}

const generated = () => ({ name: "af.moqli", bytes: moqliFile(generateBigfile({ nodes: 3000, seed: 11, name: "AF" })) });

describe("Version speichern im Worker (Strang AF)", () => {
  it("legt dasselbe ab wie der bisherige Weg (v1-Rückfall an, Fingerabdruck der Vorversion fehlt)", async () => {
    const up = generated();
    const old = await scenario(up, { parts: false });
    const neu = await scenario(up, { parts: true });
    expect(old.objects.has("versions/1/digest.json.gz")).toBe(true);
    expect(old.objects.has("document.json.gz")).toBe(true);
    expectSame(old, neu);
    // die Änderungsliste nennt die umbenannten Ebenen
    expect(JSON.stringify(neu.changes[0])).toContain("AF eins");
  }, 240_000);

  it("im Worker-Thread wie im Hauptthread", async () => {
    const up = generated();
    expectSame(await scenario(up, { parts: true }), await scenario(up, { parts: true, worker: true }), false);
  }, 240_000);

  it("ohne v1-Rückfall (nur Ablage v2) wie bisher", async () => {
    const up = generated();
    const old = await scenario(up, { parts: false, v1Compat: false });
    const neu = await scenario(up, { parts: true, v1Compat: false });
    expect(old.objects.has("document.json.gz")).toBe(false);
    expectSame(old, neu);
  }, 240_000);

  const fig = "testdata/HR Dashboard (Community).fig";
  it.skipIf(!existsSync(fig))("Figma-Datei ohne gespeicherte Vollform (Rohdaten aus der .fig) wie bisher", async () => {
    const up = { name: "hr.fig", bytes: new Uint8Array(readFileSync(fig)) };
    // gleicher Importzeitpunkt (`source.importedAt`) für beide Läufe
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-28T12:00:00Z") });
    try {
      expectSame(await scenario(up, { parts: false }), await scenario(up, { parts: true }));
    } finally { vi.useRealTimers(); }
  }, 600_000);

  it("Änderungen kommen ohne erneutes Lesen der Fingerabdrücke (im Worker gerechnet)", async () => {
    await withEnv({ MOQLI_SAVE_WORKER: "1" }, async () => {
      const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
      apps.push(t);
      const ctx = await setup(t.app);
      const up = generated();
      const body = multipartBody(up.name, up.bytes);
      const fileId = ((await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: ctx.owner.cookie } })).json() as { id: string }[])[0]!.id;
      expect((await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true })).statusCode).toBe(200);
      const doc: MoqliDocument = (await t.services.live.document(fileId)).doc;
      const frame = Object.values(doc.nodes).find((n) => n.type === "frame" && doc.nodes[n.parentId ?? ""]?.type === "page")!;
      expect((await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: frame.id, set: { name: "AF" } }] })).statusCode).toBe(200);
      const files = t.services.files as unknown as { readDigest: (...a: unknown[]) => Promise<unknown> };
      const orig = files.readDigest.bind(files);
      let reads = 0;
      files.readDigest = (...a: unknown[]) => { reads++; return orig(...a); };
      const r = await t.services.live.commit(P(ctx.ownerId), fileId, (d) => t.services.roundtrip.saveDocumentVersion(P(ctx.ownerId), fileId, d, "AF"));
      expect(reads).toBe(0);
      expect(r.changes.summary).toMatchObject({ nodesChanged: 1 });
      // ein zweiter Abruf derselben Änderungen rechnet wie bisher aus den abgelegten Fingerabdrücken
      const again = await t.services.docs.changes((await t.services.files.get(fileId))!, 1, 2);
      expect(reads).toBe(2);
      expect(again).toEqual(r.changes);
    });
  }, 240_000);
});

describe("Formatwechsel im Hintergrund (Strang AF)", () => {
  it("Vorbereitung und Prüfung nach dem Start stellen Stände im bisherigen Knotenformat um und entladen sie wieder", async () => {
    const was = { ...livePrepare };
    Object.assign(livePrepare, { on: true, delayMs: 0, done: 0, converted: 0, checkPauseMs: 0 });
    try {
      const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
      apps.push(t);
      const ctx = await setup(t.app);
      const up = generated();
      const body = multipartBody(up.name, up.bytes);
      const fileId = ((await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: ctx.owner.cookie } })).json() as { id: string }[])[0]!.id;
      await t.services.live.prepared();
      expect((await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true })).statusCode).toBe(200);
      const info = async () => (await ctx.owner.get(`/api/files/${fileId}/live/info`)).json() as { paged?: number; compactPages?: number };
      expect((await info()).compactPages).toBe(1);
      // Stand wie vor dem Deploy: bisheriges Format, mit ungespeicherter Änderung
      const doc = (await t.services.live.document(fileId)).doc;
      const frame = Object.values(doc.nodes).find((n) => n.type === "frame" && doc.nodes[n.parentId ?? ""]?.type === "page")!;
      expect((await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: frame.id, set: { name: "Vor dem Wechsel" } }] })).statusCode).toBe(200);
      expect((await t.services.live.convertFormat(fileId, false)).compactPages).toBe(false);
      await t.services.live.unload(fileId);

      // 1) Vorbereitung (z. B. beim Öffnen durch Bearbeitende): erkennt das Format am Kopf, stellt um, entlädt wieder
      t.services.live.prepareLater(fileId);
      await t.services.live.prepared();
      expect(livePrepare.converted).toBe(1);
      expect(t.services.live.stats().files.some((f) => f.fileId === fileId)).toBe(false);
      // passt jetzt: weder Vorbereitung noch Prüfung nach dem Start tun etwas
      t.services.live.prepareLater(fileId);
      await t.services.live.prepared();
      expect(await t.services.live.sweepFormats()).toBe(0);
      expect(livePrepare.converted).toBe(1);

      // 2) Prüfung nach dem Start
      await t.services.live.convertFormat(fileId, false);
      await t.services.live.unload(fileId);
      expect(await t.services.live.sweepFormats()).toBe(1);
      expect(livePrepare.converted).toBe(2);
      expect(t.services.live.stats().files.some((f) => f.fileId === fileId)).toBe(false);
      // Öffnen findet das kompakte Format vor, die Änderung ist erhalten
      expect((await info()).compactPages).toBe(1);
      expect((await t.services.live.document(fileId)).doc.nodes[frame.id]!.name).toBe("Vor dem Wechsel");
      expect(await t.services.live.dirty(fileId)).toBe(true);
    } finally { Object.assign(livePrepare, was); }
  }, 240_000);
});
