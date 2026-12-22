/**
 * Strang O1 (docs/19 Phase 4): Bibliotheken, Branches und Ableitungen schreiben seitenweise (`changeScoped`, nur Kopf
 * und betroffene Seiten), lesen ohne Gesamtsicht, und get_dump liest Folgeabschnitte aus der gemerkten Eintragsliste.
 * Geprüft wird jeweils: Ergebnis seitenweise == Ergebnis derselben Datei mit einem Y.Doc (bisheriger Weg), keine
 * Gesamtsicht, unbeteiligte Seiten ungeladen.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addPaths, buildChildIndex, buildLibrary, childIndexOfYDoc, deleteNodes, followChangedComponents, fromYDoc, importFromLibrary, insertNodes, instanceAt,
  instanceIndexOfYDoc, lazyDocumentOfYDoc, libraryPrefix, refreshFromLibrary, setTableEntries, toYDoc, updateNodes, Y,
  type LibraryImport, type MoqliDocument, type Node,
} from "@moqli/model";
import { bigDocument } from "../../../packages/model/test/perf/bigdoc.ts";
import { loadConfig } from "../src/config.ts";
import { clearDumpEntries, dumpCollects } from "../src/dumpqueries.ts";
import { writeLibraryImport } from "../src/libraries.ts";
import { generateBigfile, moqliFile } from "../../../tools/bigfile/generate.ts";
import { multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const canon = (d: unknown) => JSON.parse(JSON.stringify(d, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)));
/** wie canon, Listen zusätzlich sortiert (Reihenfolge der Knoten im Dokument weicht seitenweise ab) */
const canonSet = (d: unknown): unknown => {
  const c = canon(d);
  const walk = (v: unknown): unknown => Array.isArray(v) ? v.map(walk).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v;
  return walk(c);
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Internals = any;

describe("Seitenweise schreiben ohne Gesamtsicht (Strang O1)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const p = () => ({ user: { id: ctx.ownerId, email: "owner@example.org", name: "Olga Owner", isAdmin: false, disabled: false }, via: "session" }) as never;
  let lib = "";
  /** seitenweise (A) und mit einem Y.Doc (B), gleicher Inhalt */
  let A = "", B = "";
  let pages: { id: string; name: string; internal: boolean; nodeCount: number }[] = [];
  let screens: string[] = [];

  const live = () => t.services.live as Internals;
  const paged = (id: string) => t.services.live.stats().files.find((f) => f.fileId === id)?.paged;
  const doc = async (id: string) => (await t.services.live.document(id)).doc;
  /** Inhalt ohne Dateiname (Knoten und Tabellen); Pfade nur die von Knoten benutzten */
  const content = (d: MoqliDocument) => {
    const used = new Set(JSON.stringify(d.nodes).match(/"pathId":"[^"]+"/g)?.map((m) => m.slice(10, -1)) ?? []);
    return canon({ nodes: d.nodes, variables: d.variables, variableCollections: d.variableCollections, styles: d.styles ?? {}, assets: d.assets, paths: Object.fromEntries(Object.entries(d.paths).filter(([k]) => used.has(k))) });
  };
  const expectSame = async (label: string, a = A, b = B) => {
    const x = content(await doc(a)), y = content(await doc(b));
    // erst die abweichenden Einträge nennen (große Dokumente zeigt der Vergleich sonst nicht an)
    const diff: string[] = [];
    for (const k of Object.keys({ ...x, ...y })) for (const id of new Set([...Object.keys(x[k] ?? {}), ...Object.keys(y[k] ?? {})])) {
      if (JSON.stringify(x[k]?.[id]) !== JSON.stringify(y[k]?.[id])) diff.push(`${k}/${id}: ${JSON.stringify(x[k]?.[id])?.slice(0, 400)} ≠ ${JSON.stringify(y[k]?.[id])?.slice(0, 400)}`);
    }
    expect(diff.slice(0, 5), label).toEqual([]);
  };
  const upload = async (name: string, bytes: Uint8Array) => {
    const body = multipartBody(`${name}.moqli`, bytes);
    const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: ctx.owner.cookie } });
    expect(up.statusCode, up.body).toBe(201);
    return (up.json() as { id: string }[])[0]!.id;
  };
  const setFormat = async (id: string, pageDocs: boolean) => {
    const f = await ctx.owner.put(`/api/files/${id}/live/format`, { pageDocs });
    expect(f.statusCode, f.body).toBe(200);
  };
  const q = async (tool: string, body: object) => {
    const r = await ctx.owner.post(`/api/q/${tool}`, body);
    expect(r.statusCode, r.body).toBe(200);
    return r.json();
  };
  /** frisch geöffnet wie nach einem Neustart: keine Seiten-Docs, keine Gesamtsicht */
  const fresh = async (...ids: string[]) => { for (const id of ids) { await t.services.live.unload(id); await t.services.live.document(id); } };
  /** Änderung in beiden Dateien gleich (Gesamtsicht bzw. ein Y.Doc – nur zum Aufbauen) */
  const both = async (fn: (doc: MoqliDocument) => { created?: Node[]; updated?: Record<string, Partial<Node>>; deleted?: string[] }, files = [A, B]) => {
    for (const id of files) {
      await t.services.live.change(p(), id, (yd) => {
        const d = fromYDoc(yd);
        const e = fn(d);
        if (e.created?.length) insertNodes(yd, e.created, "agent");
        if (e.updated) updateNodes(yd, e.updated, "agent");
        if (e.deleted?.length) yd.transact(() => { for (const x of e.deleted!) yd.getMap("nodes").delete(x); });
      });
      await t.services.live.settle(id);
    }
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
    // Bibliothek: Knopf, Karte (enthält einen Knopf), Chip (Ersatz)
    const L = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Bibliothek O1" })).json() as { id: string; pages: { id: string }[] };
    lib = L.id;
    const made = await q("propose_changes", { fileId: lib, title: "K", apply: true, screenshot: false, ops: [
      { op: "create", ref: "k", type: "component", parent: L.pages[0]!.id, props: { name: "Knopf", width: 80, height: 32, fill: "#3366ff" } },
      { op: "create", type: "text", parent: "$k", props: { name: "Beschriftung", text: "OK" } },
      { op: "create", ref: "c", type: "component", parent: L.pages[0]!.id, props: { name: "Chip", width: 40, height: 20, fill: "#00aa00", x: 200 } },
      { op: "create", ref: "karte", type: "component", parent: L.pages[0]!.id, props: { name: "Karte", width: 240, height: 120, fill: "#ffffff", x: 400 } },
      { op: "instance", component: "Knopf", parent: "$karte", props: { x: 10, y: 10 } },
    ] });
    expect(made.refs.k).toBeTruthy();
    expect((await ctx.owner.post(`/api/files/${lib}/library`, {})).statusCode).toBe(200);

    const bytes = moqliFile(generateBigfile({ nodes: 4000, seed: 3, name: "Strang O1" }));
    A = await upload("o1-a", bytes);
    B = await upload("o1-b", bytes);
    await setFormat(A, true);
    await setFormat(B, false);
    pages = ((await ctx.owner.get(`/api/files/${A}`)).json() as { pages: typeof pages }).pages;
    screens = pages.filter((x) => !x.internal && x.nodeCount > 5).map((x) => x.id);
    expect(screens.length).toBeGreaterThanOrEqual(3);
    // Bibliothek einbinden und Instanzen auf zwei Bildschirmseiten (gleiche IDs in A und B)
    const snap = await t.services.libraries.snapshot(p(), lib);
    for (const id of [A, B]) {
      await t.services.libraries.setEnabled(p(), id, lib, true);
      await t.services.live.change(p(), id, (yd) => {
        let d = fromYDoc(yd);
        const r = importFromLibrary(d, snap, { components: snap.components.map((c) => c.key) });
        yd.transact(() => writeLibraryImport(yd, d, r), "agent");
        d = fromYDoc(yd);
        const children = buildChildIndex(d);
        const comp = (name: string) => Object.values(d.nodes).find((n) => n.type === "component" && n.name === name && n.library)!.id;
        const frame = (pg: string) => (children.get(pg) ?? []).find((n) => n.type === "frame")!.id;
        let k = 0;
        for (const [name, parent] of [["Knopf", frame(screens[0]!)], ["Karte", screens[1]!], ["Knopf", screens[1]!]] as const) {
          const e = instanceAt(d, comp(name), children, () => `o1-inst-${k++}`, { parentId: parent, x: 50 + k * 100, y: 50 });
          if (typeof e === "string") throw new Error(e);
          insertNodes(yd, e.created, "agent");
          updateNodes(yd, e.updated, "agent");
        }
      });
    }
    await expectSame("Aufbau");
  }, 180_000);
  afterAll(async () => { await t?.close(); });

  it("update_library: Kopien und Instanzen auf anderen Seiten folgen, gleich dem bisherigen Weg, ohne Gesamtsicht", async () => {
    const knopf = Object.values((await t.services.live.document(lib)).doc.nodes).find((n) => n.name === "Knopf" && n.type === "component")!;
    await q("propose_changes", { fileId: lib, title: "Rot", apply: true, screenshot: false, ops: [{ op: "update", id: knopf.id, props: { fill: "#ff0000", width: 96, cornerRadius: 6 } }] });
    expect((await ctx.owner.post(`/api/files/${lib}/library`, {})).statusCode).toBe(200);
    await fresh(A, B);
    // seitenweise direkt in die Seiten-Docs (pagedimport.ts), nicht über das Arbeits-Doc von changeScoped
    const live0 = t.services.live, scoped = live0.changeScoped.bind(live0);
    let scopedCalls = 0;
    live0.changeScoped = ((...a: Parameters<typeof scoped>) => { scopedCalls++; return scoped(...a); }) as typeof scoped;
    const ra = await t.services.libraries.update(p(), A, lib).finally(() => { live0.changeScoped = scoped; });
    expect(scopedCalls, "direkter Weg ohne changeScoped").toBe(0);
    const rb = await t.services.libraries.update(p(), B, lib);
    await t.services.live.settle(A);
    expect(ra).toEqual(rb);
    expect(ra.components).toBeGreaterThan(0);
    expect(paged(A)?.full, "keine Gesamtsicht").toBe(false);
    // geladen: Bibliotheksseite der Kopien und die beiden Seiten mit Instanzen – nicht alle Seiten
    expect(paged(A)!.pages).toBeLessThan(pages.length + 1);
    expect(live().loaded.get(A).pages.has(screens[2]!), "unbeteiligte Seite bleibt ungeladen").toBe(false);
    await expectSame("nach update_library");
    // Instanzen sind wirklich gefolgt
    const inst = (await doc(A)).nodes["o1-inst-0"]!;
    expect(inst.size.x).toBe(96);
  }, 120_000);

  it("deprecate und replace_deprecated: seitenweise gleich, ohne Gesamtsicht", async () => {
    const lnodes = (await t.services.live.document(lib)).doc.nodes;
    const knopf = Object.values(lnodes).find((n) => n.name === "Knopf" && n.type === "component")!;
    const chip = Object.values(lnodes).find((n) => n.name === "Chip" && n.type === "component")!;
    await t.services.libraries.deprecate(p(), lib, "component", knopf.id, { replacement: chip.id, note: "O1" });
    expect((await ctx.owner.post(`/api/files/${lib}/library`, {})).statusCode).toBe(200);
    await t.services.libraries.update(p(), A, lib);
    await t.services.libraries.update(p(), B, lib);
    await t.services.live.settle(A);
    await fresh(A, B);
    const ra = await t.services.libraries.replaceDeprecated(p(), A);
    const rb = await t.services.libraries.replaceDeprecated(p(), B);
    await t.services.live.settle(A);
    expect(ra.replaced).toBeGreaterThan(0);
    expect(canon(ra)).toEqual(canon(rb));
    expect(paged(A)?.full).toBe(false);
    await expectSame("nach replace_deprecated");
    // eigene Komponente der Datei als veraltet markieren (nur Kopf und deren Seite)
    const own = Object.values((await doc(A)).nodes).find((n) => n.type === "component" && !n.library)!;
    await fresh(A, B);
    const da = await t.services.libraries.deprecate(p(), A, "component", own.id, { note: "alt" });
    const db = await t.services.libraries.deprecate(p(), B, "component", own.id, { note: "alt" });
    expect(da).toEqual(db);
    expect(paged(A)?.full).toBe(false);
    await expectSame("nach deprecate");
  }, 120_000);

  it("Branch: anlegen, beidseitig ändern (auch neue Ebene direkt auf einer Seite, Verschieben über Seiten), zusammenführen – seitenweise gleich", async () => {
    await fresh(A, B);
    const ba = await t.services.branches.create(p(), A, { title: "O1" });
    const bb = await t.services.branches.create(p(), B, { title: "O1" });
    await setFormat(ba.id, true);
    await setFormat(bb.id, false);
    expect(paged(A)?.full, "anlegen ohne Gesamtsicht").toBe(false);
    const d0 = await doc(A);
    const kids = buildChildIndex(d0);
    // Quelle: Seite mit mindestens zwei Rahmen, Ziel: eine andere Bildschirmseite mit Rahmen
    const frames = (pg: string) => (kids.get(pg) ?? []).filter((n) => n.type === "frame");
    const src = screens.find((s) => s !== screens[1] && frames(s).length >= 2)!;
    const dst = screens.find((s) => s !== src && s !== screens[1] && frames(s).length >= 1)!;
    // dritte Seite: dort entsteht nur eine neue Ebene direkt unter der Seite (sonst nichts – Seite muss trotzdem geladen werden)
    const solo = pages.find((x) => x.id !== src && x.id !== dst && x.id !== screens[1] && (kids.get(x.id) ?? []).length > 0)?.id ?? "";
    expect(src && dst && solo).toBeTruthy();
    const f0 = frames(src), f2 = frames(dst);
    const rect = (id: string, parentId: string): Node => ({ ...d0.nodes[f0[0]!.id]!, id, parentId, type: "rectangle", name: id, position: "zz", component: undefined, componentProps: undefined } as Node);
    // im Branch: umbenennen, neue Ebene direkt unter einer Seite, Rahmen auf eine andere Seite verschieben, löschen
    await both(() => ({
      created: [rect("o1-neu-seite", dst), rect("o1-neu-solo", solo)],
      updated: { [f0[0]!.id]: { name: "Im Branch" }, [f0[1]!.id]: { parentId: dst, position: "zzz" } },
      deleted: [f2[0]!.id],
    }), [ba.id, bb.id]);
    // in der Hauptdatei: andere Seite ändern
    await both((d) => ({ updated: { [(buildChildIndex(d).get(screens[1]!) ?? []).find((n) => n.type === "frame")!.id]: { name: "In main" } } }));
    await fresh(A, B, ba.id, bb.id);
    const pa = await t.services.branches.preview(p(), ba.id);
    const pb = await t.services.branches.preview(p(), bb.id);
    expect(canonSet(pa.result)).toEqual(canonSet(pb.result));
    expect(paged(A)?.full, "Vorschau ohne Gesamtsicht").toBe(false);
    expect(paged(ba.id)?.full).toBe(false);
    const ma = await t.services.branches.merge(p(), ba.id, {}, { force: true });
    const mb = await t.services.branches.merge(p(), bb.id, {}, { force: true });
    await t.services.live.settle(A);
    expect({ ...ma.summary, version: 0 }).toEqual({ ...mb.summary, version: 0 });
    expect(paged(A)?.full, "Zusammenführen ohne Gesamtsicht").toBe(false);
    await expectSame("nach dem Zusammenführen");
    const after = await doc(A);
    expect(after.nodes["o1-neu-seite"]?.parentId).toBe(dst);
    expect(after.nodes[f0[1]!.id]?.parentId).toBe(dst);
    expect(after.nodes[f2[0]!.id]).toBeUndefined();
    // Inhalt der Zielseite blieb erhalten (nicht als leeres Seiten-Doc neu angelegt)
    expect(Object.values(after.nodes).filter((n) => n.parentId === dst).length).toBe((kids.get(dst) ?? []).length - 1 + 2);
    expect(Object.values(after.nodes).filter((n) => n.parentId === solo).length).toBe((kids.get(solo) ?? []).length + 1);
  }, 180_000);

  it("Branch: Hauptdatei einholen – seitenweise gleich", async () => {
    const ba = await t.services.branches.create(p(), A, { title: "O1 einholen" });
    const bb = await t.services.branches.create(p(), B, { title: "O1 einholen" });
    await setFormat(ba.id, true);
    await setFormat(bb.id, false);
    await both((d) => ({ updated: { [(buildChildIndex(d).get(screens[2]!) ?? []).find((n) => n.type === "frame")!.id]: { name: "main später" } } }));
    await fresh(A, B, ba.id, bb.id);
    const ua = await t.services.branches.updateFromMain(p(), ba.id);
    const ub = await t.services.branches.updateFromMain(p(), bb.id);
    expect(ua.taken).toEqual(ub.taken);
    expect(paged(ba.id)?.full).toBe(false);
    await expectSame("nach dem Einholen", ba.id, bb.id);
  }, 120_000);

  it("Ableitung: anlegen, Basis und Ableitung ändern, Abgleich – seitenweise gleich", async () => {
    const da = await t.services.derivations.create(p(), A, { projectId: ctx.projectId, name: "O1 abgeleitet A" });
    const db = await t.services.derivations.create(p(), B, { projectId: ctx.projectId, name: "O1 abgeleitet B" });
    await setFormat(da.fileId, true);
    await setFormat(db.fileId, false);
    await both((d) => ({ updated: { [(buildChildIndex(d).get(screens[0]!) ?? []).find((n) => n.type === "frame")!.id]: { name: "Basis neu" } } }));
    await both((d) => ({ created: [{ ...Object.values(d.nodes).filter((n) => n.parentId === screens[1] && n.type === "frame").sort((a, b) => (a.id < b.id ? -1 : 1))[0]!, id: "o1-abl", name: "Eigene Ebene", position: "zz" }] }), [da.fileId, db.fileId]);
    await fresh(A, B, da.fileId, db.fileId);
    const pa = await t.services.derivations.preview(p(), da.fileId);
    const pb = await t.services.derivations.preview(p(), db.fileId);
    expect(canonSet(pa.result)).toEqual(canonSet(pb.result));
    const sa = await t.services.derivations.sync(p(), da.fileId);
    const sb = await t.services.derivations.sync(p(), db.fileId);
    expect(sa.taken).toEqual(sb.taken);
    expect(paged(da.fileId)?.full).toBe(false);
    expect(paged(A)?.full).toBe(false);
    await expectSame("nach dem Abgleich", da.fileId, db.fileId);
  }, 120_000);

  it("get_dump: Folgeabschnitte aus den gemerkten Eintragslisten, gleich dem ganzen Dump, 409 nach Änderung", async () => {
    clearDumpEntries();
    await fresh(A);
    const before = dumpCollects.count;
    const nodes: { id: string }[] = [];
    let r = await q("get_dump", { fileId: A, limit: 400 });
    nodes.push(...r.nodes);
    while (r.nextCursor) { r = await q("get_dump", { fileId: A, limit: 400, cursor: r.nextCursor }); nodes.push(...r.nodes); }
    // seit Strang AJ liest die ganze Datei seitenweise: ein Durchlauf je oberstem Knoten (Seite), nicht je Abschnitt
    const tops = (await t.services.live.headDocument(A))!;
    const pageCount = Object.values(tops.nodes).filter((n) => n.parentId === tops.rootId).length;
    expect(dumpCollects.count - before, "ein Durchlauf je Seite für alle Abschnitte").toBe(pageCount);
    const full = await ctx.owner.get(`/api/files/${A}/dump`);
    expect(full.statusCode, full.body.slice(0, 200)).toBe(200);
    const whole = JSON.parse(full.body) as { nodes: { id: string }[] };
    // erster Unterschied lesbar melden (bei 4.000 Einträgen zeigt der Vergleich sonst „keine sichtbare Differenz“)
    // nach ID: Geschwister mit gleicher Position (hier zwei Instanzen mit „p“) haben keine festgelegte Reihenfolge
    const byId = (l: { id: string }[]) => [...l].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const [ca, cb] = [canon(byId(nodes)) as unknown[], canon(byId(whole.nodes)) as unknown[]];
    const at = ca.findIndex((x, i) => JSON.stringify(x) !== JSON.stringify(cb[i]));
    expect(at, at < 0 ? "" : `erster Unterschied bei ${at}: ${String(JSON.stringify(ca[at])).slice(0, 400)} ≠ ${String(JSON.stringify(cb[at])).slice(0, 400)}`).toBe(-1);
    expect(ca.length).toBe(cb.length);
    expect(paged(A)?.full).toBe(false);
    // Seite als Umfang, Version als Quelle
    const pg = await q("get_dump", { fileId: A, pageId: screens[1], limit: 50 });
    const pg2 = await q("get_dump", { fileId: A, pageId: screens[1], limit: 50, cursor: pg.nextCursor });
    expect(pg2.offset).toBe(50);
    // Änderung zwischen zwei Abschnitten → 409
    const first = await q("get_dump", { fileId: A, limit: 100 });
    await both((d) => ({ updated: { [(buildChildIndex(d).get(screens[0]!) ?? []).find((n) => n.type === "frame")!.id]: { name: "Dump geändert" } } }), [A]);
    const stale = await ctx.owner.post("/api/q/get_dump", { fileId: A, limit: 100, cursor: first.nextCursor });
    expect(stale.statusCode).toBe(409);
  }, 120_000);
});

describe("changeScoped: neue Ebene direkt unter einer ungeladenen Seite (Strang O1)", () => {
  it("propose_changes legt die Ebene an, ohne den Inhalt der Seite zu verlieren", async () => {
    const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    try {
      const ctx = await setup(t.app);
      const body = multipartBody("o1-c.moqli", moqliFile(generateBigfile({ nodes: 3000, seed: 7, name: "O1 C" })));
      const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: ctx.owner.cookie } });
      const id = (up.json() as { id: string }[])[0]!.id;
      expect((await ctx.owner.put(`/api/files/${id}/live/format`, { pageDocs: true })).statusCode).toBe(200);
      const before = (await t.services.live.document(id)).doc;
      const kids = buildChildIndex(before);
      const page = Object.values(before.nodes).filter((n) => n.type === "page" && (kids.get(n.id) ?? []).length > 3).sort((a, b) => (a.id < b.id ? -1 : 1))[0]!;
      await t.services.live.unload(id);
      const r = await ctx.owner.post("/api/q/propose_changes", { fileId: id, title: "Neu", apply: true, screenshot: false, ops: [{ op: "create", type: "rectangle", parent: page.id, props: { name: "Direkt auf der Seite", width: 10, height: 10 } }] });
      expect(r.statusCode, r.body).toBe(200);
      const after = (await t.services.live.document(id)).doc;
      expect(Object.values(after.nodes).filter((n) => n.parentId === page.id).length).toBe((kids.get(page.id) ?? []).length + 1);
    } finally { await t.close(); }
  }, 120_000);
});

describe("writeLibraryImport schreibt nur geänderte Felder (Strang O1)", () => {
  /** bisheriger Weg: alle übernommenen Knoten als ganze Maps ersetzen */
  const writeOld = (ydoc: Y.Doc, doc: MoqliDocument, r: LibraryImport) => {
    addPaths(ydoc, r.paths, "agent");
    if (Object.keys(r.assets).length) setTableEntries(ydoc, "assets", r.assets, "agent");
    if (Object.keys(r.collections).length) setTableEntries(ydoc, "variableCollections", r.collections, "agent");
    if (Object.keys(r.variables).length) setTableEntries(ydoc, "variables", r.variables, "agent");
    if (Object.keys(r.styles).length) setTableEntries(ydoc, "styles", r.styles, "agent");
    if (r.nodes.length) insertNodes(ydoc, r.nodes, "agent");
    if (r.remove.length) deleteNodes(ydoc, doc, r.remove, "agent");
    const replaced = r.nodes.filter((n) => n.type === "component" && doc.nodes[n.id]).map((n) => n.id);
    const after = lazyDocumentOfYDoc(ydoc);
    const follow = followChangedComponents(doc, after, replaced, { instances: instanceIndexOfYDoc(ydoc), children: childIndexOfYDoc(ydoc, after) });
    if (Object.keys(follow).length) updateNodes(ydoc, follow, "agent");
  };

  it("Ergebnis gleich dem Ersetzen ganzer Knoten, Update deutlich kleiner", () => {
    const LIB = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const pre = libraryPrefix(LIB);
    const { doc } = bigDocument({ target: 4000, prefix: pre, libraryId: LIB });
    for (const n of Object.values(doc.nodes)) if (n.library) n.library = { ...n.library, key: `${LIB}:${n.id.slice(pre.length)}`, version: 1 };
    const v2 = bigDocument({ target: 4000, prefix: "", libraryId: LIB }).doc;
    v2.nodes["button"] = { ...v2.nodes["button"]!, cornerRadius: 8, size: { x: 120, y: 32 } };
    delete v2.nodes["item-t2"];
    const snap = buildLibrary(v2, LIB, "Kit", 2);
    const run = (base: MoqliDocument, sn: typeof snap, write: typeof writeOld) => {
      const yd = new Y.Doc();
      Y.applyUpdate(yd, Y.encodeStateAsUpdate(toYDoc(base)));
      const sv = Y.encodeStateVector(yd);
      const d = fromYDoc(yd);
      const r = refreshFromLibrary(d, sn, {});
      yd.transact(() => write(yd, d, r), "agent");
      return { doc: fromYDoc(yd), update: Y.encodeStateAsUpdate(yd, sv).length };
    };
    const neuW: typeof writeOld = (yd, d, r) => { writeLibraryImport(yd, d, r); };
    const neu = run(doc, snap, neuW);
    const alt = run(doc, snap, writeOld);
    expect(canon(neu.doc.nodes)).toEqual(canon(alt.doc.nodes));
    expect(canon(neu.doc)).toEqual(canon(alt.doc));
    expect(neu.doc.nodes[`${pre}item-t2`]).toBeUndefined();
    // zweites Update (Kopien stammen jetzt aus einer Übernahme): nur die geänderten Felder gehen ins Update
    v2.nodes["icon-v"] = { ...v2.nodes["icon-v"]!, opacity: 0.5 };
    const snap3 = buildLibrary(v2, LIB, "Kit", 3);
    const neu3 = run(neu.doc, snap3, neuW), alt3 = run(neu.doc, snap3, writeOld);
    expect(canon(neu3.doc)).toEqual(canon(alt3.doc));
    expect(neu3.update).toBeLessThan(alt3.update / 2);
  });
});
