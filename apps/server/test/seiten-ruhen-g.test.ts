/**
 * Strang G (ADR 0007 Option G, docs/19 Phase 5): Ruhende Seiten-Docs. Seiten ohne Zugriff hält der Server nur noch
 * kodiert (Zustandsvektor + Basisstand in der Ablage), beantwortet Abgleich-Anfragen daraus ohne Y.Doc und baut das
 * Y.Doc erst beim nächsten Schreiben wieder auf. Geprüft: Abgleich (voll, aktuell, nachholend, gepackt), Konvergenz
 * mehrerer Clients mit Ruhen zwischen den Runden, ausstehende Updates (verdichtet vor dem Ruhen), Nachziehen über
 * Seiten, Festschreiben, Neustart, Speicherbudget, Gesamtsicht, gelöschte Seiten, kompaktes Knotenformat.
 */
import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encodeUpdate, fromYDoc, MODEL_VERSION, PageDocBridge, readPageNodes, setNodeFields, Y, type MoqliDocument, type Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { LiveDocs } from "../src/livedoc.ts";
import { docBlobKey } from "../src/livepaged.ts";
import { setup, testApp, type Client, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const red = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"];

/** Bibliothek mit Komponente, Bildschirm mit Instanz, weitere Seite mit vielen Rahmen (Stand > 4 KB → gepackt) */
const sample = (): MoqliDocument => {
  const nodes: Record<string, Node> = {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek" }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm" }),
    other: node("other", "page", "d", "c", { name: "Weitere" }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf", size: { x: 40, y: 20 } }),
    cr: node("cr", "rectangle", "comp", "a"),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 } }),
    inst: node("inst", "instance", "f", "a", { size: { x: 40, y: 20 }, component: { componentId: "comp", overrides: [] } }),
    g: node("g", "frame", "screen", "b"),
    o: node("o", "frame", "other", "a"),
  };
  for (let i = 0; i < 120; i++) nodes[`r${i}`] = node(`r${i}`, "rectangle", "o", `b${String(i).padStart(3, "0")}`, { name: `Rechteck ${i}` });
  return { modelVersion: MODEL_VERSION, name: "Ruhen", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {}, nodes };
};

const canon = (d: unknown) => JSON.parse(JSON.stringify(d, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Internals = any;

/** SSE-Verbindung ohne HTTP: sammelt Ereignisse */
function fakeSse(t: TestApp, fileId: string, clientId: string, userId: string) {
  const events: { event: string; data: Record<string, unknown> }[] = [];
  const handlers: (() => void)[] = [];
  const res = {
    writeHead() { return res; },
    write(s: string) {
      const m = /^event: (\S+)\ndata: (.*)\n\n$/s.exec(s);
      if (m) events.push({ event: m[1]!, data: JSON.parse(m[2]!) as Record<string, unknown> });
      return true;
    },
    end() { for (const h of handlers) h(); },
    on(ev: string, h: () => void) { if (ev === "close") handlers.push(h); return res; },
  };
  t.services.hub.connect(fileId, clientId, { id: userId, name: "T" }, res as unknown as ServerResponse);
  return { events, close: () => res.end(), of: (name: string) => events.filter((e) => e.event === name) };
}

/** Client wie der Browser im seitenweisen Modus (Kopf + Seiten, Arbeits-Doc über die Brücke); zählt gepackte Antworten */
async function pagedClient(c: Client, fileId: string, clientId: string, pages: string[], headers: Record<string, string> = {}) {
  const docs = new Map<string, Y.Doc>();
  const outbox = new Map<string, Uint8Array[]>();
  const stats = { gzip: 0, status: [] as number[] };
  const pull = async (docId: string) => {
    let d = docs.get(docId);
    const fresh = !d;
    if (!d) { d = new Y.Doc(); docs.set(docId, d); }
    const res = await c.req("GET", `/api/files/${fileId}/sync/${encodeURIComponent(docId)}?sv=${encodeURIComponent(encodeUpdate(Y.encodeStateVector(d)))}`, undefined, headers);
    stats.status.push(res.statusCode);
    if (res.statusCode !== 200) throw Object.assign(new Error(`sync ${docId}: ${res.statusCode}`), { statusCode: res.statusCode });
    if (res.headers["content-encoding"] === "gzip") stats.gzip++;
    Y.applyUpdate(d, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload, "remote");
    if (fresh) d.on("update", (u: Uint8Array, origin: unknown) => { if (origin !== "remote") { const a = outbox.get(docId) ?? []; a.push(u); outbox.set(docId, a); } });
    return d;
  };
  const head = await pull("head");
  const work = new Y.Doc();
  const bridge = new PageDocBridge(work, head, { mode: "client" });
  for (const p of pages) bridge.addPage(p, await pull(`page:${p}`));
  await c.post(`/api/files/${fileId}/live/subscribe`, { clientId, docs: ["head", ...pages.map((p) => `page:${p}`)] });
  const push = async () => {
    const out: Record<string, unknown> = {};
    for (const [docId, us] of outbox) {
      if (!us.length) continue;
      const u = Y.mergeUpdates(us.splice(0));
      const r = await c.req("POST", `/api/files/${fileId}/sync/${encodeURIComponent(docId)}`, { update: encodeUpdate(u), clientId }, headers);
      out[docId] = r.statusCode === 200 ? r.json() : r.statusCode;
    }
    return out;
  };
  const pullAll = async () => { for (const id of docs.keys()) await pull(id); };
  return { docs, head, work, bridge, push, pull, pullAll, stats, doc: () => fromYDoc(work) };
}

function suite(compact: boolean) {
  describe(`Ruhende Seiten-Docs (Strang G)${compact ? " – kompaktes Format" : ""}`, () => {
    let t: TestApp;
    let ctx: Awaited<ReturnType<typeof setup>>;
    const p = () => ({ user: { id: ctx.ownerId }, via: "ui" }) as never;
    const live = () => t.services.live as Internals;
    const st = (fileId: string) => t.services.live.stats().files.find((f) => f.fileId === fileId)?.paged;

    const createFile = async (doc = sample()) => {
      const fileId = randomUUID();
      await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
        name: "Ruhen", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
        stats: { nodes: Object.keys(doc.nodes).length, pages: 3, variables: 0, images: 0 },
        pages: [{ id: "lib", name: "Bibliothek", internal: false, nodeCount: 2 }, { id: "screen", name: "Bildschirm", internal: false, nodeCount: 3 }, { id: "other", name: "Weitere", internal: false, nodeCount: 121 }],
      }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: gzipSync(JSON.stringify(doc)) });
      await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
      return fileId;
    };
    const restarted = (extra: Partial<ConstructorParameters<typeof LiveDocs>[0]> = {}) => new LiveDocs({ sql: t.services.db, blobs: t.services.blobs, files: t.services.files, access: t.services.access, hub: t.services.hub, pageDocs: "auto", compactPages: compact, ...extra });
    const updatesOf = async (fileId: string, docId: string) => (await t.services.db.query("select 1 from live_updates where file_id = $1 and doc_id = $2", [fileId, docId])).length;

    beforeAll(async () => {
      // Zeitgeber aus (pageIdleMs 0 → nur `sleepIdle` von Hand); Ruhen bei Abgleich-Anfragen bleibt aktiv über sleepIdle
      t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto", compactPages: compact, pageIdleSeconds: 3600 } });
      ctx = await setup(t.app);
    });
    afterAll(async () => { await t.close(); });

    it("abonnierte Seite ruht: Abgleich (voll, aktuell, nachholend) ohne Y.Doc, gleich dem Stand vor dem Ruhen", async () => {
      const fileId = await createFile();
      const sse = fakeSse(t, fileId, "A", ctx.ownerId);
      const a = await pagedClient(ctx.owner, fileId, "A", ["screen", "other"]);
      setNodeFields(a.work, "o", { name: "vor dem Ruhen" });
      await a.push();
      const behind = await pagedClient(ctx.owner, fileId, "B", ["other"]);
      setNodeFields(a.work, "r7", { name: "R7 neu" });
      await a.push();
      const before = canon(readPageNodes(a.docs.get("page:other")!));
      // Abgleich allein lädt keine Seite (Bildschirm ruht von Anfang an), Schreiben schon
      expect(st(fileId)).toMatchObject({ pages: 1, dormant: 1 });
      expect(await t.services.live.sleepIdle(0, fileId)).toBe(1);
      expect(st(fileId)).toMatchObject({ pages: 0, dormant: 2 });
      // ausstehende Updates sind in den Basisstand verdichtet
      expect(await updatesOf(fileId, "page:other")).toBe(0);
      // neuer Client: voller Stand gepackt aus der Ablage, ohne Y.Doc
      const fresh = await pagedClient(ctx.owner, fileId, "C", ["other", "screen"]);
      expect(fresh.stats.gzip).toBeGreaterThanOrEqual(1);
      expect(canon(readPageNodes(fresh.docs.get("page:other")!))).toEqual(before);
      // aktueller Client: nichts Neues; zurückliegender Client holt nach
      await a.pullAll();
      expect(canon(readPageNodes(a.docs.get("page:other")!))).toEqual(before);
      await behind.pull("page:other");
      expect(canon(readPageNodes(behind.docs.get("page:other")!))).toEqual(before);
      expect(st(fileId)).toMatchObject({ pages: 0, dormant: 2 });
      // Zustandsvektor der Antwort == der des Stands
      const r = await t.services.live.syncDoc(p(), fileId, "page:other");
      expect(Buffer.from(r.stateVector)).toEqual(Buffer.from(Y.encodeStateVector(a.docs.get("page:other")!)));
      expect(Buffer.from(Y.encodeStateVector((() => { const d = new Y.Doc(); Y.applyUpdate(d, r.update); return d; })()))).toEqual(Buffer.from(r.stateVector));
      // Schreiben weckt die Seite: Update wird angewendet und an die Abonnenten verteilt
      setNodeFields(a.work, "r8", { name: "R8 neu" });
      expect(await a.push()).toEqual({ "page:other": { applied: true } });
      expect(st(fileId)).toMatchObject({ pages: 1, dormant: 1 });
      await fresh.pull("page:other");
      expect(fresh.doc().nodes["r8"]!.name).toBe("R8 neu");
      sse.close();
    });

    it("Konvergenz: drei Clients, gleichzeitige Änderungen, Ruhen zwischen den Runden", async () => {
      const fileId = await createFile();
      const cs = [await pagedClient(ctx.owner, fileId, "K1", ["screen", "other"]), await pagedClient(ctx.owner, fileId, "K2", ["screen"]), await pagedClient(ctx.owner, fileId, "K3", ["screen", "other"])];
      let seed = 11;
      const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
      let slept = 0;
      for (let round = 0; round < 16; round++) {
        for (const [i, c] of cs.entries()) {
          const id = ["f", "g", "inst"][rnd(3)]!;
          setNodeFields(c.work, id, { name: `${id}-${round}-${i}`, opacity: rnd(10) / 10 });
          if (rnd(4) === 0) setNodeFields(c.work, "g", { parentId: rnd(2) ? "f" : "screen" } as Partial<Node>);
          if (c.docs.has("page:other") && rnd(3) === 0) setNodeFields(c.work, `r${rnd(120)}`, { name: `r-${round}-${i}` });
        }
        // ein Teil schiebt, dann ruhen, dann der Rest (Updates treffen auf ruhende Seiten)
        await cs[round % 3]!.push();
        if (round % 2 === 0) slept += await t.services.live.sleepIdle(0, fileId);
        await Promise.all(cs.map((c) => c.push()));
        if (round % 3 === 1) slept += await t.services.live.sleepIdle(0, fileId);
        for (const c of cs) await c.pullAll();
      }
      expect(slept).toBeGreaterThan(4);
      const screen = (c: (typeof cs)[number]) => canon(readPageNodes(c.docs.get("page:screen")!));
      expect(screen(cs[1]!)).toEqual(screen(cs[0]!));
      expect(screen(cs[2]!)).toEqual(screen(cs[0]!));
      expect(canon(readPageNodes(cs[2]!.docs.get("page:other")!))).toEqual(canon(readPageNodes(cs[0]!.docs.get("page:other")!)));
      const doc = (await t.services.live.document(fileId)).doc;
      for (const id of ["f", "g", "inst", "r3", "r50"]) expect(doc.nodes[id]).toEqual(cs[0]!.doc().nodes[id]);
      // Neustart: derselbe Stand
      expect(canon((await restarted().document(fileId)).doc)).toEqual(canon(doc));
    });

    it("Nachziehen über Seiten weckt die ruhende Seite; Abonnent holt die Änderung ohne Verlust", async () => {
      const fileId = await createFile();
      const sse = fakeSse(t, fileId, "W", ctx.ownerId);
      const watcher = await pagedClient(ctx.owner, fileId, "W", ["screen"]);
      const lib = await pagedClient(ctx.owner, fileId, "L", ["lib"]);
      await t.services.live.sleepIdle(0, fileId);
      expect(st(fileId)!.pages).toBe(0);
      setNodeFields(lib.work, "comp", { fills: red });
      await lib.push();
      await t.services.live.settle(fileId);
      expect(sse.of("yclosure").some((e) => e.data["pageId"] === "screen")).toBe(true);
      expect((await t.services.live.document(fileId)).doc.nodes["inst"]!.fills).toEqual(red);
      await t.services.live.sleepIdle(0, fileId);
      await watcher.pullAll();
      expect(watcher.doc().nodes["inst"]!.fills).toEqual(red);
      sse.close();
    });

    it("Festschreiben mit ruhenden Seiten: Version == Live-Stand, danach weiter bearbeitbar; Neustart ohne Y.Doc", async () => {
      const fileId = await createFile();
      const a = await pagedClient(ctx.owner, fileId, "V", ["screen", "other"]);
      setNodeFields(a.work, "o", { name: "O festgeschrieben" });
      setNodeFields(a.work, "g", { name: "G festgeschrieben" });
      await a.push();
      await t.services.live.sleepIdle(0, fileId);
      const before = canon((await t.services.live.document(fileId)).doc);
      const r = await t.services.live.commit(p(), fileId, (doc) => t.services.roundtrip.saveDocumentVersion(p(), fileId, doc, "G"), true);
      expect(r.version).toBe(2);
      const saved = (await t.services.docs.load(fileId)).document;
      expect(saved.nodes["o"]!.name).toBe("O festgeschrieben");
      expect(saved.nodes["g"]!.name).toBe("G festgeschrieben");
      expect(canon((await t.services.live.document(fileId)).doc)).toEqual(before);
      // weiter bearbeiten nach dem Festschreiben (ruhende Seite wacht auf)
      await t.services.live.sleepIdle(0, fileId);
      setNodeFields(a.work, "r1", { name: "nach Version" });
      expect(await a.push()).toEqual({ "page:other": { applied: true } });
      expect(await t.services.live.dirty(fileId)).toBe(true);
      // Neustart: nicht geladene Seite ohne ausstehende Updates → Abgleich ohne Y.Doc; mit Updates → Y.Doc wie bisher
      await t.services.live.unload(fileId);
      const b = await pagedClient(ctx.owner, fileId, "V2", ["screen", "other"]);
      expect(b.doc().nodes["r1"]!.name).toBe("nach Version");
      expect(b.doc().nodes["g"]!.name).toBe("G festgeschrieben");
      expect(st(fileId)).toMatchObject({ pages: 1, dormant: 1 });
      expect(live().loaded.get(fileId).pages.has("other"), "Seite mit Updates wird geladen").toBe(true);
      // Basisstand-Blob ist der ganze Stand der ruhenden Seite
      expect(await t.services.blobs.get(docBlobKey(fileId, "page:screen"))).toBeTruthy();
    });

    it("ältere Clients bekommen kompakte ruhende Seiten nicht; nicht vorhandene Seite 404", async () => {
      const fileId = await createFile();
      await pagedClient(ctx.owner, fileId, "X", ["screen"]);
      await t.services.live.sleepIdle(0, fileId);
      const old = await ctx.owner.req("GET", `/api/files/${fileId}/sync/${encodeURIComponent("page:screen")}`, undefined, { "x-moqli-formats": "" });
      expect(old.statusCode).toBe(compact ? 409 : 200);
      expect((await ctx.owner.get(`/api/files/${fileId}/sync/${encodeURIComponent("page:nix")}`)).statusCode).toBe(404);
    });

    it("Speicherbudget: ruhende Seiten zählen mit ihrer kodierten Größe; unter Druck ruhen abonnierte Seiten ohne Updates", async () => {
      const fileId = await createFile();
      const l = restarted() as Internals;
      const sse = fakeSse(t, fileId, "Z", ctx.ownerId);
      await l.subscribe(p(), fileId, "Z", ["head", "page:screen", "page:other"]);
      // erst laden (seit Strang T lädt die Hülle die Seite nicht mehr – Lesen über den Abgleich-Ladeweg), dann unter Budgetdruck
      await l.pageEntry(l.loaded.get(fileId) ?? await l.openPaged(fileId), "other");
      await l.pageEntry(l.loaded.get(fileId), "screen");
      const loaded = l.stats().files.find((f: { fileId: string }) => f.fileId === fileId);
      expect(loaded.paged.pages).toBe(2);
      for (const e of l.loaded.get(fileId).pages.values()) e.lastUse -= 60_000;
      l.d.budgetBytes = 1;
      await l.syncDoc(p(), fileId, "head");
      await new Promise((r) => setTimeout(r, 5));
      const after = l.stats().files.find((f: { fileId: string }) => f.fileId === fileId);
      expect(after.paged).toMatchObject({ pages: 0, dormant: 2 });
      expect(after.estimatedBytes).toBeLessThan(loaded.estimatedBytes);
      // Stand unverändert, Abgleich aus der ruhenden Form (gemerkter Basisstand unter Druck freigegeben → aus der Ablage)
      const r = await l.syncDoc(p(), fileId, "page:other");
      const d = new Y.Doc();
      Y.applyUpdate(d, r.update);
      expect(Object.keys(readPageNodes(d)).length).toBe(121);
      sse.close();
    });

    it("große Stände außerhalb des Hauptthreads: Verdichten im Worker, Aufwachen in Abschnitten, voller Abgleich aus der Ablage", async () => {
      const fileId = await createFile();
      // Schwellen klein → jede Seite gilt als groß; Worker-Thread wie im Server
      const l = restarted({ offload: { worker: true, minGz: 1, minRaw: 1, chunkBytes: 256 } }) as Internals;
      try {
        const c = new Y.Doc();
        Y.applyUpdate(c, (await l.syncDoc(p(), fileId, "page:other")).update);
        const send = async () => {
          const u = Y.encodeStateAsUpdate(c, Y.encodeStateVector(await (async () => { const d = new Y.Doc(); Y.applyUpdate(d, (await l.syncDoc(p(), fileId, "page:other")).update); return d; })()));
          await l.pushDoc(p(), fileId, "page:other", u, "C");
        };
        for (let i = 0; i < 5; i++) { setNodeFields(c, `r${i * 7}`, { name: `Worker ${i}` }); await send(); }
        expect(await updatesOf(fileId, "page:other")).toBeGreaterThan(0);
        // geladen mit ausstehenden Updates: voller Abgleich = Basisstand + Updates aus dem Worker
        const full = await l.syncDoc(p(), fileId, "page:other");
        expect(canon(readPageNodes((() => { const d = new Y.Doc(); Y.applyUpdate(d, full.update); return d; })()))).toEqual(canon(readPageNodes(c)));
        expect(Buffer.from(full.stateVector)).toEqual(Buffer.from(Y.encodeStateVector(c)));
        // Ruhen: Verdichten im Worker, Updates danach gelöscht
        expect(await l.sleepIdle(0, fileId)).toBe(1);
        expect(await updatesOf(fileId, "page:other")).toBe(0);
        const fromDormant = await l.syncDoc(p(), fileId, "page:other");
        expect(canon(readPageNodes((() => { const d = new Y.Doc(); Y.applyUpdate(d, fromDormant.update); return d; })()))).toEqual(canon(readPageNodes(c)));
        // Nachholen eines zurückliegenden Clients aus der ruhenden Form (Diff im Worker)
        const old = new Y.Doc();
        Y.applyUpdate(old, full.update);
        setNodeFields(c, "r50", { name: "nach dem Ruhen" });
        await send(); // weckt die Seite: Aufbau in Abschnitten
        expect(l.loaded.get(fileId).pages.get("other").ydoc.store.pendingStructs).toBeNull();
        expect(canon(readPageNodes(l.loaded.get(fileId).pages.get("other").ydoc))).toEqual(canon(readPageNodes(c)));
        await l.sleepIdle(0, fileId);
        Y.applyUpdate(old, (await l.syncDoc(p(), fileId, "page:other", Y.encodeStateVector(old))).update);
        expect(canon(readPageNodes(old))).toEqual(canon(readPageNodes(c)));
        // Neustart: derselbe Stand
        expect(canon((await restarted().document(fileId)).doc.nodes)).toEqual(canon((await l.document(fileId)).doc.nodes));
      } finally { l.workers.close(); }
    });

    it("Aufwachen während des Verdichtens: kein Update geht verloren", async () => {
      const fileId = await createFile();
      const l = restarted({ offload: { minGz: 1, minRaw: 1, chunkBytes: 512 } }) as Internals;
      const c = new Y.Doc();
      Y.applyUpdate(c, (await l.syncDoc(p(), fileId, "page:other")).update);
      let sv = Y.encodeStateVector(c);
      const send = async () => { const u = Y.encodeStateAsUpdate(c, sv); sv = Y.encodeStateVector(c); await l.pushDoc(p(), fileId, "page:other", u, "C"); };
      setNodeFields(c, "r1", { name: "eins" });
      await send();
      setNodeFields(c, "r2", { name: "zwei" });
      // Ruhen und Schreiben gleichzeitig (Schreiben weckt die Seite, bevor das Verdichten abgelegt ist)
      const sleeping = l.sleepIdle(0, fileId);
      const writing = send();
      await Promise.all([sleeping, writing]);
      setNodeFields(c, "r3", { name: "drei" });
      await send();
      await l.sleepIdle(0, fileId);
      const nodes = (await restarted().document(fileId)).doc.nodes;
      expect([nodes["r1"]!.name, nodes["r2"]!.name, nodes["r3"]!.name]).toEqual(["eins", "zwei", "drei"]);
      expect(canon((await l.document(fileId)).doc.nodes)).toEqual(canon(nodes));
    });

    it("Komponenten-Index nach Verdichten im Ruhen und Neustart vollständig (Seite als „nachholen“ vermerkt)", async () => {
      const fileId = await createFile();
      const l = restarted() as Internals;
      const c = new Y.Doc();
      Y.applyUpdate(c, (await l.syncDoc(p(), fileId, "page:other")).update);
      let sv = Y.encodeStateVector(c);
      const send = async () => { const u = Y.encodeStateAsUpdate(c, sv); sv = Y.encodeStateVector(c); await l.pushDoc(p(), fileId, "page:other", u, "C"); };
      setNodeFields(c, "r1", { name: "vorher" });
      await send(); // legt den Index an (Stand vor der Instanz)
      await l.ensureIndex(l.loaded.get(fileId));
      await l.saveIndex(l.loaded.get(fileId));
      setNodeFields(c, "r2", { type: "instance", component: { componentId: "comp", overrides: [] } } as Partial<Node>);
      await send();
      expect((await l.ensureIndex(l.loaded.get(fileId))).affectedBy(["comp"]).pages.has("other")).toBe(true);
      expect(await l.sleepIdle(0, fileId)).toBe(1);
      expect(await updatesOf(fileId, "page:other")).toBe(0);
      const again = restarted() as Internals;
      await again.syncDoc(p(), fileId, "head");
      const ix = await again.ensureIndex(again.loaded.get(fileId));
      expect(ix.affectedBy(["comp"]).pages.has("other")).toBe(true);
      // nach dem nächsten Ablegen des Index ist die Liste leer
      await again.saveIndex(again.loaded.get(fileId));
      expect(JSON.parse(Buffer.from((await t.services.blobs.get(`files/${fileId}/live/index-stale.json`))!).toString())).toEqual([]);
    });

    it("keine Ruhe bei Gesamtsicht und für gelöschte Seiten", async () => {
      const fileId = await createFile();
      await pagedClient(ctx.owner, fileId, "Y", ["screen", "other"]);
      await t.services.live.snapshot(fileId); // Gesamtsicht (ältere Clients, change())
      expect(await t.services.live.sleepIdle(0, fileId)).toBe(0);
      await live().unload(fileId);
      await pagedClient(ctx.owner, fileId, "Y2", ["screen", "other"]);
      const del = await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "delete-page", pageId: "other" });
      expect(del.statusCode, del.body).toBe(200);
      await t.services.live.sleepIdle(0, fileId);
      expect(live().loaded.get(fileId).pages.has("other"), "gelöschte Seite bleibt für Wiederherstellen").toBe(true);
      await ctx.owner.post(`/api/files/${fileId}/live/ops`, { op: "undo", opId: (del.json() as { opId: string }).opId });
      expect((await t.services.live.document(fileId)).doc.nodes["r5"]!.parentId).toBe("o");
    });
  });
}

suite(false);
suite(true);
