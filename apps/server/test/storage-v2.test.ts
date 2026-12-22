/**
 * Ablageformat v2 (docs/19 Phase 2.2, storagev2.ts): Manifest plus inhaltsadressierte Seiten-Blobs.
 *  - Rundreise: zerlegen und zusammensetzen ergibt Voll- und Client-Dokument
 *  - nur geänderte Seiten werden geschrieben, Versionen teilen sich die Blobs, Aufräumen nur Unreferenziertes
 *  - Seitenpaket aus v2 == Seitenpaket aus dem Volldokument (alle Seiten, auch nachgeladene Knoten)
 *  - Umstellung (lazy, idempotent, Kommandozeile mit Probelauf), Rückfall ohne v1, Sicherung und .moqli
 */
import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, MODEL_VERSION, unpackGlyphs, type MoqliDocument, type Node } from "@moqli/model";
import { createBackup, restoreBackup } from "../src/backup.ts";
import { restoreItems, verifyBackup } from "../src/backupitems.ts";
import { clientDocument, clientDocumentGz } from "../src/documents.ts";
import { exportMoqli, importMoqli } from "../src/moqli-file.ts";
import { buildPackage, clearPackageCaches, packageRequest } from "../src/pagepackage.ts";
import { FileStore } from "../src/storage.ts";
import { storageV2 } from "../src/storagecli.ts";
import { assembleDocument, packageSource, PageBlob, splitChecked, splitDocument, type V2Split } from "../src/storagev2.ts";
import { bigDocument } from "../../../packages/model/test/perf/bigdoc.ts";
import { PW, Client, setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const glyphs = [{ pathId: "g1", x: 0, y: 10, fontSize: 12 }, { pathId: "g1", x: 7, y: 10, fontSize: 12 }];
const text = (id: string, parentId: string, position: string) => node(id, "text", parentId, position, {
  text: { characters: "aa" } as Node["text"], derived: { text: { glyphs, layoutSize: { x: 14, y: 12 } } },
});
const figma = (k: string) => ({ ext: { figma: { overrideKey: `${k}-ok`, guid: k, raw: { big: [1, 2, 3] } } } }) as Partial<Node>;

/** Dokument mit Bibliotheksseite, Bildschirmseite, unabhängiger Seite, Figma-Rohdaten, Glyphen, Stilpfad, losem Knoten */
const make = (name = "Ablage"): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name, rootId: "0:0", variables: { v1: { id: "v1", name: "Farbe", type: "color", valuesByMode: {}, collectionId: "c" } as never }, variableCollections: {},
  styles: { s1: { id: "s1", name: "Icon", type: "fill", paints: [], pathId: "ps" } as never },
  paths: { p1: "M0 0L1 1", p2: "M0 0L2 2", g1: "M0 0L1 0", ps: "M0 0L3 3", unbenutzt: "M9 9" }, assets: { a1: { mime: "image/png" } as never },
  nodes: {
    "0:0": node("0:0", "document", null, "!", figma("root")),
    lib: node("lib", "page", "0:0", "a", { internal: true, ...figma("lib") }),
    screen: node("screen", "page", "0:0", "b"),
    other: node("other", "page", "0:0", "c"),
    icon: node("icon", "component", "lib", "a", figma("icon")),
    iconVec: node("iconVec", "vector", "icon", "a", { derived: { fillGeometry: [{ pathId: "p1", windingRule: "nonzero" }] } }),
    unused: node("unused", "component", "lib", "b"),
    unusedVec: node("unusedVec", "vector", "unused", "a", { derived: { fillGeometry: [{ pathId: "p2", windingRule: "nonzero" }] } }),
    set: node("set", "component-set", "lib", "c"),
    v1: node("v1", "component", "set", "a", { name: "Größe=S" }),
    v1Icon: node("v1Icon", "instance", "v1", "a", { component: { componentId: "icon", overrides: [] } }),
    v2: node("v2", "component", "set", "b", { name: "Größe=L" }),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 }, fills: [{ type: "image", imageHash: "a1", scaleMode: "fill", visible: true, opacity: 1, blendMode: "normal" } as never] }),
    btn: node("btn", "instance", "f", "a", { component: { componentId: "v1", overrides: [] }, ...figma("btn") }),
    t1: text("t1", "f", "b"),
    t2: text("t2", "f", "c"),
    o: node("o", "frame", "other", "a"),
    lose: node("lose", "rectangle", "gibtsnicht", "a", figma("lose")),
  },
});

/** Speicher im Speicher für reine Funktionen */
const memLoader = (split: V2Split) => {
  const pages = new Map(split.pages.map((b) => [b.sha, b.bytes]));
  const ext = new Map(split.ext.map((b) => [b.sha, b.bytes]));
  return {
    page: async (sha: string) => new PageBlob(Buffer.from(pages.get(sha)!)),
    ext: async (sha: string) => JSON.parse(Buffer.from(ext.get(sha)!).toString("utf8")) as Record<string, unknown>,
  };
};
const unzip = (gz: Uint8Array) => JSON.parse(gunzipSync(gz).toString("utf8")) as MoqliDocument;

/** Paket aus v2 und aus dem Volldokument (wie pagepackage.ts) */
async function bothPackages(doc: MoqliDocument, pages: string[], nodes: string[] = []) {
  const split = splitDocument(doc, { ext: true });
  const load = memLoader(split);
  const r = packageRequest(pages, nodes, false);
  const src = await packageSource(split.manifest, async (pi, qi) => (await load.page(split.manifest.pages[pi]!.sha)).part(qi), r.pages, r.nodes);
  const fromV2 = buildPackage({ doc: src.doc, children: buildChildIndex(src.doc), nodeCounts: src.nodeCounts }, r);
  const fromFull = buildPackage({ doc, children: buildChildIndex(doc) }, r);
  return { fromV2, fromFull, partsLoaded: src.partsLoaded, partsTotal: split.manifest.pages.reduce((a, p) => a + p.parts.length, 0) };
}

describe("Ablage v2: Format (reine Funktionen)", () => {
  it("Rundreise: Voll- und Client-Form entstehen wieder (inkl. ext, Glyphen, loser Knoten, Stilpfade)", async () => {
    const doc = make();
    const split = splitDocument(doc, { ext: true });
    expect(split.manifest.native).toBe(true);
    expect(split.manifest.pages.map((p) => [p.id, p.nodeCount])).toEqual([["lib", 8], ["screen", 4], ["other", 1]]);
    expect(split.manifest.loose.map((n) => n.id)).toEqual(["lose"]);
    expect(Object.keys(split.manifest.paths).sort()).toEqual(["ps", "unbenutzt"]);
    expect(split.manifest.index.components).toMatchObject({ icon: "lib", set: "lib", v1: "lib" });
    expect(split.manifest.pages[1]!.uses).toEqual({ components: ["v1"], paths: ["g1"], images: ["a1"] });
    // keine Figma-Rohdaten in den Seiten-Blobs außer den Client-Schlüsseln
    const libBlob = Buffer.from(split.pages[0]!.bytes).toString("utf8");
    expect(libBlob).not.toContain("guid");
    expect(libBlob).toContain("icon-ok");
    const load = memLoader(split);
    expect(await assembleDocument(split.manifest, load, "full")).toEqual(doc);
    expect(await assembleDocument(split.manifest, load, "client")).toEqual(clientDocument(doc));
    // ohne ext: keine Vollform
    const client = splitDocument(unzip(clientDocumentGz(doc)), { ext: false });
    expect(client.ext).toEqual([]);
    expect(client.pages.map((p) => p.sha)).toEqual(split.pages.map((p) => p.sha));
    await expect(assembleDocument(client.manifest, memLoader(client), "full")).rejects.toThrow(/Vollform/);
    // mitgeliefertes Browser-Dokument muss zur Vollform passen (sonst bleibt es bei v1)
    expect(splitChecked(doc, clientDocument(doc)).manifest.native).toBe(true);
    const odd = clientDocument(doc);
    odd.nodes["o"] = { ...odd.nodes["o"]!, name: "abweichend" };
    expect(() => splitChecked(doc, odd)).toThrow(/passt nicht/);
  });

  it("gleicher Inhalt ⇒ gleiche Prüfsummen; Änderung auf einer Seite ändert nur deren Blob", () => {
    const a = splitDocument(make(), { ext: true });
    expect(splitDocument(make(), { ext: true }).pages.map((p) => p.sha)).toEqual(a.pages.map((p) => p.sha));
    const changed = make();
    changed.nodes["o"] = { ...changed.nodes["o"]!, name: "neu" };
    const b = splitDocument(changed, { ext: true });
    expect(b.pages.map((p, i) => p.sha === a.pages[i]!.sha)).toEqual([true, true, false]);
  });

  it("Orakel: Paket aus v2 == Paket aus dem Volldokument für alle Seiten (Testdokument)", async () => {
    const doc = make();
    for (const pages of [[], ["lib"], ["screen"], ["other"], ["screen", "other"], ["lib", "screen", "other"]]) {
      const { fromV2, fromFull } = await bothPackages(doc, pages);
      expect(unzip(fromV2), pages.join(",")).toEqual(unzip(fromFull));
      expect(fromV2.equals(fromFull), `byte-gleich ${pages.join(",")}`).toBe(true);
    }
    for (const nodes of [["v2"], ["unused", "nix"], ["btn"], ["lose"], ["0:0"], ["screen"]]) {
      const { fromV2, fromFull } = await bothPackages(doc, ["other"], nodes);
      expect(unzip(fromV2), nodes.join(",")).toEqual(unzip(fromFull));
    }
  });

  it("Orakel am synthetischen Großdokument: alle Seiten gleich, nur nötige Teile gelesen", async () => {
    const { doc, ids } = bigDocument({ target: 6000, pages: 4, screensPerPage: 2 });
    const pages = (buildChildIndex(doc).get(doc.rootId) ?? []).map((p) => p.id);
    for (const p of pages) {
      const r = await bothPackages(doc, [p]);
      expect(unzip(r.fromV2), p).toEqual(unzip(r.fromFull));
      expect(r.fromV2.equals(r.fromFull), `byte-gleich ${p}`).toBe(true);
      if (p !== ids.libPage) expect(r.partsLoaded).toBeLessThan(r.partsTotal / 4);
    }
    const r = await bothPackages(doc, [], [ids.dialog, ids.shellInstances[0]!]);
    expect(unzip(r.fromV2)).toEqual(unzip(r.fromFull));
  });
});

describe("Ablage v2: Speicher, Versionen, Umstellung, Sicherung", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  const keys = async (prefix: string) => { const out: string[] = []; for await (const k of t.services.blobs.list(prefix)) out.push(k); return out; };
  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json().id as string;
  const docOf = async (id: string) => unpackGlyphs(unzip((await ctx.owner.get(`/api/files/${id}/document`)).rawPayload));

  // Standard (v1-Rückfall an), unabhängig von der Umgebung des Testlaufs
  const env = process.env["MOQLI_STORAGE_V1_COMPAT"];
  beforeAll(async () => {
    delete process.env["MOQLI_STORAGE_V1_COMPAT"];
    t = await testApp();
    ctx = await setup(t.app);
  });
  afterAll(async () => {
    await t.close();
    if (env !== undefined) process.env["MOQLI_STORAGE_V1_COMPAT"] = env;
  });

  it("Speichern schreibt v2 (und v1 als Rückfall); nur geänderte Seiten werden neu geschrieben", async () => {
    const id = await newFile("Seiten");
    const files = t.services.files;
    expect(files.v1Compat).toBe(true);
    await t.services.docs.saveDocumentVersion(id, null, make(), "eins");
    expect(files.lastV2Write).toMatchObject({ pages: 3, pagesWritten: 3 });
    expect(await keys(`files/${id}/v2/pages/`)).toHaveLength(4); // dazu die leere Seite der neuen Datei
    expect(await t.services.blobs.get(`files/${id}/document.client.json.gz`)).toBeDefined();
    const m = (await files.readManifest(id))!;
    expect(m.v1?.client).toMatch(/^[0-9a-f]{64}$/);
    // Änderung nur auf „other“
    const changed = make();
    changed.nodes["o"] = { ...changed.nodes["o"]!, name: "geändert" };
    await t.services.docs.saveDocumentVersion(id, null, changed, "zwei");
    expect(files.lastV2Write).toMatchObject({ pages: 3, pagesWritten: 1 });
    expect(await keys(`files/${id}/v2/pages/`)).toHaveLength(5);
    // unveränderter Stand: nichts Neues
    await t.services.docs.saveDocumentVersion(id, null, changed, "drei");
    expect(files.lastV2Write).toMatchObject({ pagesWritten: 0, extWritten: 0, bytesWritten: 0 });
    // Versionen verweisen auf dieselben Blobs
    const v2 = (await files.readManifest(id, 2, 4))!;
    const v3 = (await files.readManifest(id, 3, 4))!;
    expect(v3.pages.map((p) => p.sha)).toEqual((await files.readManifest(id))!.pages.map((p) => p.sha));
    expect(v2.pages.filter((p, i) => p.sha === v3.pages[i]!.sha)).toHaveLength(2);
    expect((await docOf(id)).nodes["o"]!.name).toBe("geändert");
  });

  it("ohne v1-Rückfall: nur v2, alle Leser (Dokument, Versionen, Paket, Export) setzen zusammen", async () => {
    const id = await newFile("Nur v2");
    const only = new FileStore(t.services.db, t.services.blobs, { v1Compat: false });
    const meta = (await t.services.files.get(id))!;
    const full = make("Nur v2");
    const fullGz = gzipSync(JSON.stringify(full));
    await only.addVersion(id, null, { source: meta.source, stats: meta.stats, pages: meta.pages }, { report: {}, document: full, documentGz: () => fullGz, clientDocGz: () => clientDocumentGz(full) }, "v2");
    const changed = make("Nur v2");
    changed.nodes["t1"] = { ...changed.nodes["t1"]!, name: "Text neu" };
    await only.addVersion(id, null, { source: meta.source, stats: meta.stats, pages: meta.pages }, { report: {}, document: changed, documentGz: () => gzipSync(JSON.stringify(changed)), clientDocGz: () => clientDocumentGz(changed) }, "v3");
    t.services.docs.evict(id);
    expect(await keys(`files/${id}/document`)).toEqual([]);
    expect(await keys(`files/${id}/versions/2/document.json.gz`)).toEqual([]);
    // Vollform: aktuell und Version 2
    expect(unzip((await only.readDocument(id))!)).toEqual(changed);
    expect(unzip((await only.readVersionDocument(id, 2, 3))!)).toEqual(full);
    // Browser-Dokument über die API (gepackte Glyphen)
    expect(await docOf(id)).toEqual(clientDocument(changed));
    expect((await ctx.owner.get(`/api/files/${id}/versions/2/document`)).statusCode).toBe(200);
    // Paket aus v2
    clearPackageCaches();
    const pkg = unzip((await ctx.owner.get(`/api/files/${id}/package?pages=screen`)).rawPayload);
    expect(pkg.nodes["t1"]!.name).toBe("Text neu");
    expect((pkg as { partial?: { nodeCounts?: unknown } }).partial?.nodeCounts).toEqual({ lib: 8, screen: 4, other: 1 });
    // .moqli: Export setzt zusammen, Import legt wieder v2 an
    const out = await exportMoqli(t.services.db, t.services.files, id);
    const imported = await importMoqli(t.services.db, t.services.files, ctx.projectId, null, out.bytes, "Import v2");
    expect(await t.services.files.hasV2(imported.id)).toBe(true);
    expect(unzip((await t.services.files.readDocument(imported.id))!)).toEqual(changed);
    // Wiederherstellen einer Version (Inhalt aus v2)
    expect((await ctx.owner.post(`/api/files/${id}/versions/2/restore`, {})).statusCode).toBe(201);
    expect((await docOf(id)).nodes["t1"]!.name).toBe("t1");
  });

  it("Paket aus v2 == Paket aus dem v1-Client-Dokument über die API (alle Seiten)", async () => {
    const id = await newFile("Orakel");
    await t.services.docs.saveDocumentVersion(id, null, make(), "eins");
    const v1Only = new FileStore(t.services.db, t.services.blobs, { v2: false });
    const pages = ["lib", "screen", "other"];
    for (const p of pages) {
      clearPackageCaches();
      const a = unzip((await ctx.owner.get(`/api/files/${id}/package?pages=${p}&packed=1`)).rawPayload);
      const r = packageRequest([p], [], true);
      const doc = unpackGlyphs(unzip((await v1Only.readClientDocument(id))!));
      const b = unzip(buildPackage({ doc, children: buildChildIndex(doc) }, r));
      expect(a, p).toEqual(b);
    }
  });

  it("Umstellung alter Dateien: lazy, idempotent, v1 bleibt; Kommandozeile mit Probelauf", async () => {
    const v1Only = new FileStore(t.services.db, t.services.blobs, { v2: false });
    const id = randomUUID();
    const doc = make("Alt");
    const meta = { source: { format: "moqli" as const, originalName: "", bytes: 0, figVersion: 0 }, stats: { nodes: 18, pages: 3, variables: 1, images: 1 }, pages: [] };
    await v1Only.create(id, ctx.projectId, ctx.ownerId, { name: "Alt", ...meta }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: clientDocumentGz(doc) });
    const changed = make("Alt");
    changed.nodes["o"] = { ...changed.nodes["o"]!, name: "später" };
    await v1Only.addVersion(id, null, meta, { report: {}, documentGz: gzipSync(JSON.stringify(changed)), clientDocGz: clientDocumentGz(changed) });
    expect(await t.services.files.hasV2(id)).toBe(false);
    const before = await keys(`files/${id}/`);
    const clientBefore = await t.services.blobs.get(`files/${id}/document.client.json.gz`);

    const log: string[] = [];
    expect(await storageV2(t.services.files, [id], new Set(["--dry-run"]), (m) => log.push(m))).toBe(0);
    expect(log.join("\n")).toMatch(/Probelauf: 1 von 1 Dateien würden umgestellt/);
    expect(await keys(`files/${id}/`)).toEqual(before);

    log.length = 0;
    expect(await storageV2(t.services.files, [id], new Set(), (m) => log.push(m))).toBe(0);
    expect(log[0]).toMatch(/aktueller Stand, Versionen 1; 4 Seiten-Blobs/);
    expect(await t.services.files.hasV2(id)).toBe(true);
    expect(await t.services.blobs.get(`files/${id}/document.client.json.gz`)).toEqual(clientBefore);
    // v1 passt zum Manifest und wird weiter direkt geliefert
    expect(await t.services.files.readClientDocument(id)).toEqual(clientBefore);
    expect(unzip((await t.services.files.readVersionDocument(id, 1, 2))!)).toEqual(doc);

    log.length = 0;
    const after = await keys(`files/${id}/`);
    expect(await storageV2(t.services.files, [id], new Set(), (m) => log.push(m))).toBe(0);
    expect(log[0]).toMatch(/schon umgestellt; 0 Seiten-Blobs/);
    expect(await keys(`files/${id}/`)).toEqual(after);
    // unbekannte Datei: Fehler, Exit 1
    expect(await storageV2(t.services.files, [randomUUID()], new Set(), () => {})).toBe(1);
  });

  it("Aufräumen entfernt nur Unreferenziertes; Löschen der Datei räumt alles ab", async () => {
    const id = await newFile("Aufräumen");
    const files = t.services.files;
    const a = make(), b = make(), c = make();
    b.nodes["o"] = { ...b.nodes["o"]!, name: "b" };
    c.nodes["o"] = { ...c.nodes["o"]!, name: "c" };
    for (const d of [a, b, c]) await t.services.docs.saveDocumentVersion(id, null, d);
    // Versionen: 2 = a, 3 = b, 4 = c (aktuell)
    await files.blobs.put(`files/${id}/v2/pages/${"0".repeat(64)}.ndjson.gz`, gzipSync("verwaist"));
    expect((await files.gcV2(id)).removed).toEqual([`v2/pages/${"0".repeat(64)}.ndjson.gz`]);
    // Version 3 „löschen“: nur ihr eigener Blob der Seite „other“ geht
    const v3 = (await files.readManifest(id, 3, 4))!;
    await files.blobs.removePrefix(`files/${id}/versions/3/`);
    const dry = await files.gcV2(id, { dryRun: true });
    expect(dry.removed).toEqual([`v2/pages/${v3.pages[2]!.sha}.ndjson.gz`]);
    expect(await t.services.blobs.get(`files/${id}/v2/pages/${v3.pages[2]!.sha}.ndjson.gz`)).toBeDefined();
    await files.gcV2(id);
    expect(await keys(`files/${id}/v2/pages/`)).toHaveLength(5); // lib, screen, other (Blank), other a, other c
    const only = new FileStore(t.services.db, t.services.blobs, { v1Compat: false });
    await t.services.blobs.removePrefix(`files/${id}/versions/2/document.json.gz`);
    expect(unzip((await only.readVersionDocument(id, 2, 4))!).nodes["o"]!.name).toBe("o");
    expect(unzip((await only.readDocument(id))!).nodes["o"]!.name).toBe("c");
    await files.remove(id);
    expect(await keys(`files/${id}/`)).toEqual([]);
  });

  it("Sicherung und Wiederherstellung nehmen v2 mit (auch Dateien ohne v1) und lesen alte v1-Daten", async () => {
    const v2id = await newFile("Sicherung v2");
    const only = new FileStore(t.services.db, t.services.blobs, { v1Compat: false });
    const meta = (await t.services.files.get(v2id))!;
    const doc = make("Sicherung v2");
    await only.addVersion(v2id, null, { source: meta.source, stats: meta.stats, pages: meta.pages }, { report: {}, document: doc, documentGz: () => gzipSync(JSON.stringify(doc)), clientDocGz: () => clientDocumentGz(doc) });
    const v1id = randomUUID();
    const old = make("Sicherung v1");
    await new FileStore(t.services.db, t.services.blobs, { v2: false }).create(v1id, ctx.projectId, ctx.ownerId, { name: "Sicherung v1", source: meta.source, stats: meta.stats, pages: [] }, { source: new Uint8Array(), report: {}, clientDocGz: clientDocumentGz(old) });
    expect(await keys(`files/${v2id}/document.client.json.gz`)).toEqual([]);

    const backupFile = `${t.dir}/v2.moqli-backup`;
    await createBackup(t.services.db, t.services.blobs, backupFile);
    expect((await verifyBackup(backupFile)).incomplete ?? []).toEqual([]);

    // einzelne Datei als Kopie zurückholen
    const items = await restoreItems(t.services.db, t.services.blobs, backupFile, { fileIds: [v2id] }, new Date().toISOString());
    const copy = items.files[0]!.id;
    expect(copy).not.toBe(v2id);
    expect(unzip((await t.services.files.readDocument(copy))!)).toEqual(doc);

    // ganze Sicherung in eine leere Instanz
    const target = await testApp();
    try {
      await restoreBackup(target.services.db, target.services.blobs, backupFile);
      const owner2 = new Client(target.app);
      expect((await owner2.post("/api/auth/login", { email: "owner@example.org", password: PW })).statusCode).toBe(200);
      const d2 = unpackGlyphs(unzip((await owner2.get(`/api/files/${v2id}/document`)).rawPayload));
      expect(d2).toEqual(clientDocument(doc));
      const pkg = unzip((await owner2.get(`/api/files/${v2id}/package?pages=screen`)).rawPayload);
      expect(pkg.nodes["btn"]).toBeDefined();
      // alte v1-Datei: lesbar, danach umstellbar
      expect(unpackGlyphs(unzip((await owner2.get(`/api/files/${v1id}/document`)).rawPayload))).toEqual(unpackGlyphs(unzip(clientDocumentGz(old))));
      expect(await target.services.files.hasV2(v1id)).toBe(false);
      expect((await target.services.files.convertToV2(v1id)).current).toBe(true);
      expect(await target.services.files.hasV2(v1id)).toBe(true);
    } finally {
      await target.close();
    }
  });
});
