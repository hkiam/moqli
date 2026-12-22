/**
 * Große Dateien, Phase 0.6 (docs/19): Server-Sofortmaßnahmen.
 *  - LiveDocs als LRU mit Speicherbudget, ohne Verdrängung bei offenen Verbindungen oder laufenden Vorgängen
 *  - Zyklusprüfung beim Push nur über Knoten mit geänderten Eltern
 *  - Versionen verweisen auf ihre Quelle statt die .fig zu kopieren (alte Kopien bleiben lesbar)
 *  - Speicherzähler für die Verwaltung
 */
import { createHash, randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { basename } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { findCycles, fromYDoc, MODEL_VERSION, setNodeFields, Y, type MoqliDocument, type Node } from "@moqli/model";
import type { Principal } from "../src/access.ts";
import { createBackup, restoreBackup } from "../src/backup.ts";
import { LiveDocs } from "../src/livedoc.ts";
import { Client, member, PW, setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type: "frame", name: id, parentId: parentId as string, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc: MoqliDocument = {
  modelVersion: MODEL_VERSION, name: "Live", rootId: "0:0", paths: {}, assets: {}, variableCollections: {}, variables: {},
  nodes: {
    "0:0": node("0:0", null, "!", { type: "document" }),
    "0:1": node("0:1", "0:0", "a", { type: "page", name: "Seite" }),
    "1:1": node("1:1", "0:1", "a"),
    "1:2": node("1:2", "0:1", "b"),
    "1:3": node("1:3", "0:1", "c"),
  },
};
const enc = (s: string) => new TextEncoder().encode(s);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const meta = { source: { format: "figma" as const, originalName: "x.fig", bytes: 4, figVersion: 1 }, stats: { nodes: 5, pages: 1, variables: 0, images: 0 }, pages: [{ id: "0:1", name: "Seite", internal: false, nodeCount: 3 }] };
/** Antwort-Attrappe für eine SSE-Verbindung */
const fakeRes = () => ({ writeHead() { return this; }, write() { return true; }, on() { return this; }, end() {} }) as unknown as ServerResponse;

describe("Große Dateien 0.6: Live-Dokumente und Zyklen", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let owner: Principal;
  const ids: string[] = [];
  const mk = (o: { maxCached?: number; budgetBytes?: number } = {}) =>
    new LiveDocs({ sql: t.services.db, blobs: t.services.blobs, files: t.services.files, access: t.services.access, hub: t.services.hub, ...o });
  const newFile = async () => {
    const id = randomUUID();
    await t.services.files.create(id, ctx.projectId, ctx.ownerId, { name: "Live", ...meta }, { source: enc("fig"), report: {}, clientDocGz: gzipSync(JSON.stringify(doc)) });
    return id;
  };

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    owner = { user: { id: ctx.ownerId, email: "owner@example.org", name: "Owner", isAdmin: true, disabled: false }, via: "session" };
    for (let i = 0; i < 4; i++) ids.push(await newFile());
  });
  afterAll(async () => { await t.close(); });

  const cached = (l: LiveDocs) => l.stats().files.map((f) => f.fileId);

  it("verdrängt nach letzter Nutzung (LRU), nicht nach Einfügereihenfolge", async () => {
    const [a, b, c] = ids as [string, string, string];
    const live = mk({ maxCached: 2 });
    await live.snapshot(a); await live.snapshot(b); await live.snapshot(a); await live.snapshot(c);
    expect(cached(live)).toEqual([a, c]);
    // nach Verdrängung wieder ladbar, mit dem gespeicherten Stand
    expect(fromYDoc((await live.snapshot(b)).ydoc).nodes["1:1"]!.parentId).toBe("0:1");
    expect(cached(live)).toEqual([c, b]);
  });

  it("hält das Speicherbudget ein; der gemerkte Vollstand zählt mit", async () => {
    const [a, b] = ids as [string, string];
    const roomy = mk();
    await roomy.snapshot(a);
    const before = roomy.stats().estimatedBytes;
    expect(before).toBeGreaterThan(0);
    await roomy.sync(owner, a); // leerer Client: voller Stand wird gemerkt
    expect(roomy.stats().estimatedBytes).toBeGreaterThan(before);

    const tight = mk({ budgetBytes: 1 });
    await tight.snapshot(a); await tight.snapshot(b);
    // das zuletzt benutzte bleibt, auch wenn es allein über dem Budget liegt
    expect(cached(tight)).toEqual([b]);
    expect(tight.stats()).toMatchObject({ docs: 1, budgetBytes: 1, maxDocs: 8 });
  });

  it("verdrängt nie Live-Dokumente mit offenen Verbindungen oder laufenden Vorgängen", async () => {
    const [a, b, c] = ids as [string, string, string];
    const live = mk({ budgetBytes: 1 });
    t.services.hub.connect(a, "tab-1", null, fakeRes());
    try {
      await live.snapshot(a); await live.snapshot(b); await live.snapshot(c);
      expect(cached(live)).toEqual([a, c]);
      expect(live.stats().files.find((f) => f.fileId === a)).toMatchObject({ connections: 1 });
    } finally { t.services.hub.disconnect(a); }

    // laufender Vorgang (Sperre je Datei): bleibt, bis er fertig ist
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const holding = live.change(owner, b, async () => { await gate; });
    // warten, bis b geladen ist und der Vorgang am Tor hängt
    for (let i = 0; i < 500 && !cached(live).includes(b); i++) await new Promise((r) => setTimeout(r, 10));
    await live.snapshot(c);
    expect(cached(live)).toContain(b);
    expect(live.stats().files.find((f) => f.fileId === b)).toMatchObject({ busy: true });
    release();
    await holding;
    expect(cached(live)).toEqual([c]);
  });

  /** Replikat eines Clients auf dem Stand des Servers; liefert seine eigenen Änderungen als Update */
  async function replica(live: LiveDocs, fileId: string) {
    const ydoc = new Y.Doc();
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate((await live.snapshot(fileId)).ydoc), "remote");
    const out: Uint8Array[] = [];
    ydoc.on("update", (u: Uint8Array, origin: unknown) => { if (origin !== "remote") out.push(u); });
    return { ydoc, update: () => Y.mergeUpdates(out.splice(0)) };
  }

  it("findet Zyklen aus gleichzeitigen Verschiebungen über die geänderten Knoten (auch über drei Knoten)", async () => {
    const f = ids[3]!;
    const live = mk();
    // erster Push: Prüfung über alle Knoten (nach dem Laden)
    const warm = await replica(live, f);
    setNodeFields(warm.ydoc, "1:3", { name: "warm" });
    await live.push(owner, f, warm.update());

    // zwei gleichzeitige Verschiebungen: 1:1 → 1:2 und 1:2 → 1:1
    const a = await replica(live, f), b = await replica(live, f);
    setNodeFields(a.ydoc, "1:1", { parentId: "1:2" });
    setNodeFields(b.ydoc, "1:2", { parentId: "1:1" });
    expect(await live.push(owner, f, a.update())).toEqual({ applied: true });
    expect(await live.push(owner, f, b.update())).toEqual({ applied: true });
    let ydoc = (await live.snapshot(f)).ydoc;
    expect(findCycles(ydoc)).toEqual([]);
    expect(fromYDoc(ydoc).nodes["1:1"]!.parentId).toBe("0:1"); // kleinste ID kommt auf die erste Seite

    // drei Knoten im Kreis, jeder von einem anderen Client verschoben
    const c1 = await replica(live, f), c2 = await replica(live, f), c3 = await replica(live, f);
    setNodeFields(c1.ydoc, "1:1", { parentId: "1:2" });
    setNodeFields(c2.ydoc, "1:2", { parentId: "1:3" });
    setNodeFields(c3.ydoc, "1:3", { parentId: "1:1" });
    for (const c of [c1, c2, c3]) await live.push(owner, f, c.update());
    ydoc = (await live.snapshot(f)).ydoc;
    expect(findCycles(ydoc)).toEqual([]);
    expect(fromYDoc(ydoc).nodes["1:1"]!.parentId).toBe("0:1");
    expect(fromYDoc(ydoc).nodes["1:2"]!.parentId).toBe("1:3");
  });

  it("repariert auch Zyklen aus Server-Änderungen und aus einem gespeicherten Stand (erste Prüfung über alles)", async () => {
    const f = await newFile();
    // Server-Änderung erzeugt einen Zyklus (change prüft nicht) – der nächste Push repariert ihn
    const live = mk();
    const w = await replica(live, f);
    setNodeFields(w.ydoc, "1:1", { name: "warm" });
    await live.push(owner, f, w.update()); // danach nur noch über geänderte Knoten
    await live.change(owner, f, (yd) => { setNodeFields(yd, "1:2", { parentId: "1:3" }); setNodeFields(yd, "1:3", { parentId: "1:2" }); });
    expect(findCycles((await live.snapshot(f)).ydoc)).toHaveLength(1);
    const r = await replica(live, f);
    setNodeFields(r.ydoc, "1:1", { name: "anderes" });
    await live.push(owner, f, r.update());
    expect(findCycles((await live.snapshot(f)).ydoc)).toEqual([]);

    // gespeicherter Stand mit Zyklus: neuer Dienst prüft beim ersten Push alle Knoten
    await live.change(owner, f, (yd) => { setNodeFields(yd, "1:2", { parentId: "1:3" }); setNodeFields(yd, "1:3", { parentId: "1:2" }); });
    const fresh = mk();
    expect(findCycles((await fresh.snapshot(f)).ydoc)).toHaveLength(1);
    const q = await replica(fresh, f);
    setNodeFields(q.ydoc, "1:1", { name: "noch anderes" });
    await fresh.push(owner, f, q.update());
    expect(findCycles((await fresh.snapshot(f)).ydoc)).toEqual([]);
  });
});

describe("Große Dateien 0.6: Versionen ohne Kopie der Quelle", () => {
  const apps: TestApp[] = [];
  const app = async () => { const t = await testApp(); apps.push(t); return t; };
  afterEach(async () => { while (apps.length) await apps.pop()!.close(); });

  const keys = async (t: TestApp, prefix: string) => { const out: string[] = []; for await (const k of t.services.blobs.list(prefix)) out.push(k.slice(prefix.length)); return out.sort(); };
  const text = (b: Uint8Array | undefined) => (b ? new TextDecoder().decode(b) : undefined);

  it("verweist je Version auf die Quelle; ersetzte Quellen bleiben einmal erhalten; alte Kopien bleiben lesbar", async () => {
    const t = await app();
    const ctx = await setup(t.app);
    const files = t.services.files;
    const id = randomUUID();
    const S1 = enc("fig-eins"), S2 = enc("fig-zwei");
    const content = { report: {}, clientDocGz: gzipSync(JSON.stringify(doc)), documentGz: gzipSync(JSON.stringify(doc)) };
    await files.create(id, ctx.projectId, ctx.ownerId, { name: "Quelle", ...meta }, { ...content, source: S1 });

    // Speichern aus Moqli und automatische Stände: keine .fig-Kopie
    for (let i = 0; i < 5; i++) await files.addVersion(id, ctx.ownerId, meta, content, undefined, true);
    expect((await keys(t, `files/${id}/`)).filter((k) => k.endsWith(".fig"))).toEqual(["source.fig"]);
    expect(text(await t.services.blobs.get(`files/${id}/versions/1/source.ref`))).toBe(JSON.stringify({ sha256: sha(S1) }));
    for (let v = 1; v <= 5; v++) expect(text(await files.readVersionSource(id, v, 6))).toBe("fig-eins");

    // neue .fig hochgeladen (v7): die bisherige Quelle wandert einmal nach sources/
    await files.addVersion(id, ctx.ownerId, meta, { ...content, source: S2 });
    expect(await keys(t, `files/${id}/sources/`)).toEqual([`${sha(S1)}.fig`]);
    expect(text(await files.readVersionSource(id, 1, 7))).toBe("fig-eins");
    expect(text(await files.readVersionSource(id, 6, 7))).toBe("fig-eins");
    expect(text(await files.readVersionSource(id, 7, 7))).toBe("fig-zwei");

    // Wiederherstellen mit der ersten Quelle (v8): sie ist wieder aktuell und liegt nicht doppelt
    await files.addVersion(id, ctx.ownerId, meta, { ...content, source: S1 });
    expect(await keys(t, `files/${id}/sources/`)).toEqual([`${sha(S2)}.fig`]);
    expect(text(await files.readVersionSource(id, 3, 8))).toBe("fig-eins");
    expect(text(await files.readVersionSource(id, 7, 8))).toBe("fig-zwei");
    expect(text(await files.readVersionSource(id, 8, 8))).toBe("fig-eins");
    expect(await files.sourceHash(id)).toBe(sha(S1));

    // Version von vor der Umstellung: eigene Kopie, kein Verweis
    await t.services.blobs.removePrefix(`files/${id}/versions/2/source.ref`);
    await t.services.blobs.put(`files/${id}/versions/2/source.fig`, enc("fig-alt"));
    expect(text(await files.readVersionSource(id, 2, 8))).toBe("fig-alt");
    // fehlt beides, gilt die Version als nicht mehr vorhanden
    await t.services.blobs.removePrefix(`files/${id}/versions/2/`);
    expect(await files.readVersionSource(id, 2, 8)).toBeUndefined();

    // Speicherübersicht: aufbewahrte Quellen zählen zu den Versionen
    const usage = await ctx.owner.get(`/api/orgs/${ctx.orgId}/storage?fresh=1`);
    expect(usage.statusCode, usage.body).toBe(200);
    const row = usage.json().largest.find((f: { id: string }) => f.id === id);
    expect(row.versions).toBeGreaterThanOrEqual(S2.length);
    expect(row.current).toBeGreaterThanOrEqual(S1.length);
  });

  it("Datei von vor der Umstellung: Prüfsumme wird beim ersten neuen Stand berechnet", async () => {
    const t = await app();
    const ctx = await setup(t.app);
    const files = t.services.files;
    const id = randomUUID();
    const content = { report: {}, clientDocGz: gzipSync(JSON.stringify(doc)) };
    await files.create(id, ctx.projectId, ctx.ownerId, { name: "Alt", ...meta }, { ...content, source: enc("fig-a") });
    expect(await t.services.blobs.get(`files/${id}/source.sha256`)).toBeUndefined();
    await files.addVersion(id, ctx.ownerId, meta, content);
    expect(text(await t.services.blobs.get(`files/${id}/source.sha256`))).toBe(sha(enc("fig-a")));
    expect(text(await files.readVersionSource(id, 1, 2))).toBe("fig-a");
  });

  it("Ende zu Ende: speichern, vergleichen, wiederherstellen, exportieren, sichern und zurückholen", async () => {
    const t = await app();
    const ctx = await setup(t.app);
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Verlauf" })).json() as { id: string; pages: { id: string }[] };
    const id = file.id;
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId: id, title: "Inhalt", apply: true, ops: [
      { op: "create", ref: "a", type: "frame", parent: file.pages[0]!.id, props: { name: "Erster Stand", width: 200, height: 100 } },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    const frame = r.json().refs.a as string;
    expect((await ctx.owner.post(`/api/files/${id}/versions/live`, { label: "Eins" })).statusCode).toBe(201); // v2
    await ctx.owner.post("/api/q/propose_changes", { fileId: id, title: "Name", apply: true, ops: [{ op: "update", id: frame, props: { name: "Zweiter Stand" } }] });
    expect((await ctx.owner.post(`/api/files/${id}/versions/live`, {})).statusCode).toBe(201); // v3
    const restored = await ctx.owner.post(`/api/files/${id}/versions/2/restore`, {});
    expect(restored.statusCode, restored.body).toBe(201); // v4 = Stand von v2

    // keine .fig-Kopie in den Versionen
    expect((await keys(t, `files/${id}/versions/`)).filter((k) => k.endsWith(".fig"))).toEqual([]);
    expect((await keys(t, `files/${id}/versions/`)).filter((k) => k.endsWith("source.ref"))).toHaveLength(3);

    const changes = await ctx.owner.get(`/api/files/${id}/changes?from=2&to=3`);
    expect(changes.statusCode, changes.body).toBe(200);
    expect((await ctx.owner.get(`/api/files/${id}/versions/2/document`)).statusCode).toBe(200);
    expect((await ctx.owner.get(`/api/files/${id}/export`)).statusCode).toBe(200);

    // Sicherung und Wiederherstellung in eine leere Instanz
    const backupFile = `${t.dir}/v.moqli-backup`;
    await createBackup(t.services.db, t.services.blobs, backupFile);
    const target = await app();
    await restoreBackup(target.services.db, target.services.blobs, backupFile);
    const owner2 = new Client(target.app);
    expect((await owner2.post("/api/auth/login", { email: "owner@example.org", password: PW })).statusCode).toBe(200);
    expect(await target.services.files.readVersionSource(id, 2, 4)).toBeDefined();
    expect((await owner2.get(`/api/files/${id}/changes?from=1&to=3`)).statusCode).toBe(200);
    expect((await owner2.post(`/api/files/${id}/versions/3/restore`, {})).statusCode).toBe(201);

    // einzelne Datei aus einer Sicherung als Kopie zurückholen (neue ID): Verweise gelten weiter
    const backup = await ctx.owner.post("/api/admin/backups");
    expect(backup.statusCode, backup.body).toBe(201);
    const name = basename(backup.json().file as string);
    const back = await ctx.owner.post(`/api/admin/backups/${name}/restore`, { fileIds: [id] });
    expect(back.statusCode, back.body).toBe(200);
    const copy = (back.json().files as { id: string; copy: boolean }[])[0]!;
    expect(copy.copy).toBe(true);
    expect(await t.services.files.readVersionSource(copy.id, 2, 4)).toBeDefined();
    expect((await ctx.owner.post(`/api/files/${copy.id}/versions/2/restore`, {})).statusCode).toBe(201);
  });
});

describe("Große Dateien 0.6: Speicherzähler", () => {
  let t: TestApp;
  afterAll(async () => { await t.close(); });

  it("zeigt Heap und Merkspeicher nur der Administration der Instanz", async () => {
    t = await testApp();
    const ctx = await setup(t.app);
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Messung" })).json() as { id: string };
    expect((await ctx.owner.get(`/api/files/${file.id}/sync`)).statusCode).toBe(200);
    await t.services.docs.load(file.id);
    const res = await ctx.owner.get("/api/admin/memory");
    expect(res.statusCode, res.body).toBe(200);
    const m = res.json();
    expect(m.process.heapUsed).toBeGreaterThan(0);
    expect(m.process.heapLimit).toBeGreaterThan(m.process.heapUsed);
    expect(m.live).toMatchObject({ docs: 1, maxDocs: 8, budgetBytes: 2048 * 1024 * 1024 });
    expect(m.live.files[0]).toMatchObject({ fileId: file.id });
    expect(m.live.files[0].estimatedBytes).toBeGreaterThan(0);
    expect(m.documents.files.map((f: { fileId: string }) => f.fileId)).toContain(file.id);
    expect(JSON.stringify(m)).not.toContain("Messung"); // keine Namen oder Inhalte

    const anna = await member(t.app, ctx.owner, ctx.orgId, "anna@example.org", "admin");
    expect((await anna.client.get("/api/admin/memory")).statusCode).toBe(403);
    expect((await t.app.inject({ method: "GET", url: "/api/admin/memory" })).statusCode).toBe(401);
  });
});
