/**
 * Strang AE (docs/19 Phase 6): Berichte über alle Seiten (`LiveDocs.mapPages`: Schriften, Variablen, Ganzdatei-Index)
 * lesen unveränderte Seiten außerhalb der Warteschlange der Datei. Im Betrieb hielt der Schriftenbericht beim Öffnen der
 * Designsystem-Kopie Bearbeiten-Start, Abgleich und Hülle je Seite ≈ 10 s auf (S3 lesen, entpacken, auswerten).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { livePrepare } from "../src/livedoc.ts";
import { clearStoredResults } from "../src/livepages.ts";
import { mergeUsedFonts, usedFonts } from "../src/fontreport.ts";
import { generateBigfile, moqliFile } from "../../../tools/bigfile/generate.ts";
import { multipartBody, setup, testApp, type TestApp } from "./helpers.ts";
import { isLiveParts } from "../src/savecompute.ts";

describe("Berichte halten den Bearbeiten-Start nicht auf (Strang AE)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId = "";

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
    const body = multipartBody("bericht.moqli", moqliFile(generateBigfile({ nodes: 3000, seed: 7, name: "Bericht" })));
    const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: ctx.owner.cookie } });
    expect(up.statusCode, up.body).toBe(201);
    fileId = (up.json() as { id: string }[])[0]!.id;
    expect((await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true })).statusCode).toBe(200);
  });
  afterAll(async () => { await t.close(); });

  it("Live-Info und Abgleich antworten, während der Bericht eine gespeicherte Seite liest", async () => {
    expect((await ctx.owner.get(`/api/files/${fileId}/live/info`)).statusCode).toBe(200);
    await t.services.live.unload(fileId);
    clearStoredResults();
    // gespeicherte Seiten blockieren, bis der Test sie freigibt
    const files = t.services.files as unknown as { readV2PageGz: (id: string, sha: string) => Promise<Uint8Array> };
    const orig = files.readV2PageGz.bind(files);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let reads = 0;
    let firstRead!: () => void;
    const reading = new Promise<void>((r) => { firstRead = r; });
    files.readV2PageGz = async (id, sha) => { reads++; firstRead(); await gate; return orig(id, sha); };
    try {
      const report = t.services.live.mapPages(fileId, "test-ae", (p) => Object.keys(p.nodes).length);
      await Promise.race([reading, report.then(() => { throw new Error(`Bericht ohne gespeicherte Seite fertig (gelesen: ${reads})`); })]);
      // vorher: beide warteten in der Warteschlange der Datei auf den Bericht
      const info = await Promise.race([ctx.owner.get(`/api/files/${fileId}/live/info`), new Promise<"wartet">((r) => setTimeout(() => r("wartet"), 5000))]);
      expect(info === "wartet" ? info : info.statusCode).toBe(200);
      const head = await Promise.race([ctx.owner.get(`/api/files/${fileId}/sync/head?sv=AA%3D%3D`), new Promise<"wartet">((r) => setTimeout(() => r("wartet"), 5000))]);
      expect(head === "wartet" ? head : head.statusCode).toBe(200);
      release();
      const r = await report;
      expect(reads).toBeGreaterThan(0);
      // dasselbe Ergebnis wie ohne Nachlauf (gemerkt je Prüfsumme, zweiter Aufruf liest nichts mehr)
      const before = reads;
      const again = await t.services.live.mapPages(fileId, "test-ae", (p) => Object.keys(p.nodes).length);
      expect(again!.pages).toEqual(r!.pages);
      expect(reads).toBe(before);
      expect(r!.pages.reduce((a, b) => a + b, 0)).toBeGreaterThan(1000);
    } finally {
      release();
      files.readV2PageGz = orig;
    }
  });

  it("Schriftenbericht beim reinen Ansehen aus dem gespeicherten Stand, nach einer Änderung aus dem Live-Stand", async () => {
    await t.services.live.unload(fileId);
    const families = async () => ((await ctx.owner.get(`/api/files/${fileId}/fonts`)).json() as { families: { family: string; texts: number }[] }).families;
    const loaded = () => t.services.live.stats().files.some((f) => f.fileId === fileId);
    const stored = await families();
    expect(loaded()).toBe(false);
    expect(stored.length).toBeGreaterThan(0);
    // derselbe Bericht über den Live-Stand
    const doc = (await t.services.live.document(fileId)).doc;
    const live = mergeUsedFonts((await t.services.live.mapPages(fileId, undefined, (p) => usedFonts(p)))!.pages);
    expect(stored.map((f) => [f.family, f.texts]).sort()).toEqual([...live.values()].map((u) => [u.family, u.texts]).sort());
    // Änderung: jetzt gilt der Live-Stand
    const text = Object.values(doc.nodes).find((n) => n.text)!;
    const r = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id: text.id, set: { text: { ...text.text!, style: { ...text.text!.style, fontFamily: "Testschrift AE" } } } }] });
    expect(r.statusCode, r.body).toBe(200);
    expect((await families()).some((f) => f.family === "Testschrift AE")).toBe(true);
  });

  it("Version speichern hält das Bearbeiten nicht auf; Änderungen währenddessen bleiben als geändert gegenüber der neuen Version", async () => {
    const doc = (await t.services.live.document(fileId)).doc;
    const frames = Object.values(doc.nodes).filter((n) => n.type === "frame" && doc.nodes[n.parentId ?? ""]?.type === "page");
    const [a, b] = [frames[0]!, frames[frames.length - 1]!];
    const set = (id: string, name: string) => ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "set-fields", nodes: [{ id, set: { name } }] });
    expect((await set(a.id, "Vor dem Speichern")).statusCode).toBe(200);
    const p = { user: { id: ctx.ownerId, email: "owner@example.org", name: "Olga Owner", isAdmin: false, disabled: false }, via: "session" } as never;
    let during = 0;
    const saved = await t.services.live.commit(p, fileId, async (d) => {
      // vorher wartete diese Änderung in der Warteschlange der Datei auf das Ende des Speicherns (hier: Verklemmung)
      const r = await Promise.race([set(b.id, "Während des Speicherns"), new Promise<"wartet">((res) => setTimeout(() => res("wartet"), 5000))]);
      during = r === "wartet" ? -1 : r.statusCode;
      // Teile (Strang AF): geladene Seiten als gelesene Portionen – auch die sind ein fester Stand
      const name = isLiveParts(d) ? d.pages.flatMap((q) => (q.kind === "nodes" ? q.chunks : [])).find((c) => c[b.id])?.[b.id]?.name : d.nodes[b.id]!.name;
      expect(name).not.toBe("Während des Speicherns");
      return t.services.roundtrip.saveDocumentVersion(p, fileId, d, "AE");
    });
    expect(during).toBe(200);
    // neue Version enthält den Stand von vorher, der Live-Stand bleibt geändert und behält die Änderung
    const v = (await t.services.docs.load(fileId));
    expect(v.meta.version).toBe(saved.version);
    expect(v.document.nodes[a.id]!.name).toBe("Vor dem Speichern");
    expect(v.document.nodes[b.id]!.name).not.toBe("Während des Speicherns");
    expect(await t.services.live.dirty(fileId)).toBe(true);
    // auch nach einem Neustart: Änderung da, Basis ist die neue Version, Bericht aus dem Live-Stand
    await t.services.live.unload(fileId);
    expect((await t.services.live.document(fileId)).doc.nodes[b.id]!.name).toBe("Während des Speicherns");
    expect(await t.services.live.dirty(fileId)).toBe(true);
    // nächstes Speichern übernimmt sie und räumt auf
    const next = await t.services.live.commit(p, fileId, (d) => t.services.roundtrip.saveDocumentVersion(p, fileId, d, "AE 2"));
    expect(next.version).toBe(saved.version + 1);
    expect((await t.services.docs.load(fileId)).document.nodes[b.id]!.name).toBe("Während des Speicherns");
    expect(await t.services.live.dirty(fileId)).toBe(false);
  });

  it("große Dateien werden nach dem Hochladen im Hintergrund aufgeteilt und danach entladen", async () => {
    const was = { ...livePrepare };
    Object.assign(livePrepare, { on: true, delayMs: 0, done: 0 });
    try {
      const up = async (name: string) => {
        const b = multipartBody(`${name}.moqli`, moqliFile(generateBigfile({ nodes: 21_000, seed: 3, name })));
        const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: b.payload, headers: { ...b.headers, cookie: ctx.owner.cookie } });
        expect(r.statusCode, r.body).toBe(201);
        return (r.json() as { id: string }[])[0]!.id;
      };
      const big = await up("Vorbereiten");
      await t.services.live.prepared();
      expect(livePrepare.done).toBe(1);
      const row = await t.services.db.one<{ paged: number; base_version: number }>("select paged, base_version from live_docs where file_id = $1", [big]);
      expect(row?.paged).toBe(1);
      expect(t.services.live.stats().files.some((f) => f.fileId === big)).toBe(false);
      // das Bearbeiten findet den aufgeteilten Stand vor (kein neues Aufteilen)
      const info = (await ctx.owner.get(`/api/files/${big}/live/info`)).json() as { paged: boolean };
      expect(!!info.paged).toBe(true);
      // kleine Dateien (diese hier: 3000 Ebenen) bleiben unberührt; gelöschte werden nicht vorbereitet
      t.services.live.prepareLater(fileId);
      const gone = await up("Gelöscht");
      expect((await ctx.owner.req("DELETE", `/api/files/${gone}`)).statusCode).toBeLessThan(300);
      await t.services.live.prepared();
      expect(livePrepare.done).toBe(1);
    } finally { Object.assign(livePrepare, was); }
  });
});
