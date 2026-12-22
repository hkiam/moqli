/**
 * Review-Korrekturen Server-Vorgänge und Agenten-Abfragen (docs/19, „Stand Review-Korrekturen Server-Vorgänge“):
 * Umhängen über „Felder setzen“ (Elternknoten entfernen, Zyklen in einer Anfrage, verschobene bzw. ungeeignete
 * Elternknoten), festgehaltene Ebenen, Rückgängig erst nach dem Schreiben verbrauchen, Ablagefehler, verworfener
 * Live-Stand, Nachziehen gebundener Werte nach einem Änderungssatz, Prüfungen vor dem Laden, Roh-Dump seitenweise.
 */
import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MODEL_VERSION, type MoqliDocument, type Node } from "@moqli/model";
import { loadConfig } from "../src/config.ts";
import { clientDocumentGz } from "../src/documents.ts";
import { clearDumpEntries } from "../src/dumpqueries.ts";
import { clearLiveFields } from "../src/livefields.ts";
import { scopedReadStats } from "../src/scopedread.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const red = [{ type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" }] as Node["fills"];
/** Figma-Rohdaten: ein Schlüssel für den Browser, einer nur in der Vollform */
const raw = (k: string) => ({ ext: { figma: { overrideKey: `ok-${k}`, rawOnly: { deep: [1, 2, k] } } } });

const sample = (): MoqliDocument => ({
  modelVersion: MODEL_VERSION, name: "Review", rootId: "d", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: {
    d: node("d", "document", null, "!", raw("d")),
    lib: node("lib", "page", "d", "a", { name: "Bibliothek", ...raw("lib") }),
    screen: node("screen", "page", "d", "b", { name: "Bildschirm", ...raw("screen") }),
    other: node("other", "page", "d", "c", { name: "Weitere", ...raw("other") }),
    comp: node("comp", "component", "lib", "a", { name: "Knopf", size: { x: 40, y: 20 }, ...raw("comp") }),
    cr: node("cr", "rectangle", "comp", "a", raw("cr")),
    cb: node("cb", "frame", "comp", "b", raw("cb")),
    fa: node("fa", "frame", "comp", "c"),
    fb: node("fb", "frame", "comp", "d"),
    f: node("f", "frame", "screen", "a", { size: { x: 400, y: 300 }, ...raw("f") }),
    inst: node("inst", "instance", "f", "a", { size: { x: 40, y: 20 }, component: { componentId: "comp", overrides: [] }, ...raw("inst") }),
    t2: node("t2", "rectangle", "f", "b", raw("t2")),
    o: node("o", "frame", "other", "a", raw("o")),
    o2: node("o2", "rectangle", "o", "a", raw("o2")),
  },
});

describe("Review-Korrekturen Server-Vorgänge", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;

  const createFile = async (paged = true) => {
    const fileId = randomUUID();
    const doc = sample();
    await t.services.files.create(fileId, ctx.projectId, ctx.ownerId, {
      name: "Review", source: { format: "moqli", originalName: "", bytes: 0, figVersion: 0 },
      stats: { nodes: Object.keys(doc.nodes).length, pages: 3, variables: 0, images: 0 },
      pages: [{ id: "lib", name: "Bibliothek", internal: false, nodeCount: 5 }, { id: "screen", name: "Bildschirm", internal: false, nodeCount: 3 }, { id: "other", name: "Weitere", internal: false, nodeCount: 2 }],
    }, { source: new Uint8Array(), report: {}, documentGz: gzipSync(JSON.stringify(doc)), clientDocGz: clientDocumentGz(doc) });
    if (paged) await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true });
    return fileId;
  };
  const ops = (fileId: string, body: Record<string, unknown>) => ctx.owner.post(`/api/files/${fileId}/live/ops`, body);
  const nodesOf = async (fileId: string) => { await t.services.live.settle(fileId); return (await t.services.live.document(fileId)).doc.nodes; };
  const msg = (r: { json(): unknown }) => { const j = r.json() as { error?: string; message?: string }; return j.error ?? j.message ?? ""; };
  const q = (name: string, input: Record<string, unknown>) => ctx.owner.post(`/api/q/${name}`, input);

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
  });
  afterAll(async () => { vi.restoreAllMocks(); clearLiveFields(); await t.close(); });

  it("Befund 1: parentId lässt sich nicht entfernen (Ebene verwaiste sonst)", async () => {
    const fileId = await createFile();
    const r = await ops(fileId, { op: "set-fields", nodes: [{ id: "cr", unset: ["parentId"] }] });
    expect(r.statusCode, r.body).toBe(400);
    expect((await nodesOf(fileId))["cr"]!.parentId).toBe("comp");
  });

  it("Befund 2: Zyklus über mehrere Ebenen derselben Anfrage wird abgelehnt", async () => {
    const fileId = await createFile();
    const r = await ops(fileId, { op: "set-fields", nodes: [{ id: "fa", set: { parentId: "fb" } }, { id: "fb", set: { parentId: "fa" } }] });
    expect(r.statusCode, r.body).toBe(400);
    expect(msg(r)).toContain("in sich selbst");
    const nodes = await nodesOf(fileId);
    expect(nodes["fa"]!.parentId).toBe("comp");
    expect(nodes["fb"]!.parentId).toBe("comp");
    // Kette in der Anfrage ohne Zyklus bleibt erlaubt (fa unter fb, fb unter cb)
    const ok = await ops(fileId, { op: "set-fields", nodes: [{ id: "fa", set: { parentId: "fb" } }, { id: "fb", set: { parentId: "cb" } }] });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await nodesOf(fileId))["fb"]!.parentId).toBe("cb");
  });

  it("Befund 3: Elternknoten muss Ebenen aufnehmen können und darf nicht auf eine andere Seite verschoben sein", async () => {
    const fileId = await createFile();
    const leaf = await ops(fileId, { op: "set-fields", nodes: [{ id: "fa", set: { parentId: "cr" } }] });
    expect(leaf.statusCode, leaf.body).toBe(400);
    expect(msg(leaf)).toContain("rectangle");
    // cb auf die Seite „Weitere“ verschieben: im Seiten-Doc der Bibliothek bleibt ein Grabstein
    const mv = await ops(fileId, { op: "move", from: "lib", to: "other", items: [{ id: "cb", parentId: "other" }] });
    expect(mv.statusCode, mv.body).toBe(200);
    const moved = await ops(fileId, { op: "set-fields", nodes: [{ id: "fa", set: { parentId: "cb" } }] });
    expect(moved.statusCode, moved.body).toBe(400);
    expect(msg(moved)).toContain("Auf Seite verschieben");
    expect((await nodesOf(fileId))["fa"]!.parentId).toBe("comp");
  });

  it("Befund 10: festgehaltene Ebene behält eigene Änderungen derselben Anfrage", async () => {
    const fileId = await createFile();
    const r = await ops(fileId, { op: "set-fields", nodes: [{ id: "comp", set: { fills: red } }, { id: "inst", set: { opacity: 0.5 } }], pin: ["inst"] });
    expect(r.statusCode, r.body).toBe(200);
    const nodes = await nodesOf(fileId);
    expect(nodes["inst"]!.opacity, "eigene Änderung bleibt").toBe(0.5);
    expect(nodes["inst"]!.fills, "Nachziehen zurückgenommen").toEqual([]);
    // Rückgängig: Komponente zurück, Instanz behält ihren Stand vor dem Rückgängig (festgehalten)
    const u = await ops(fileId, { op: "undo", opId: (r.json() as { opId: string }).opId });
    expect(u.statusCode, u.body).toBe(200);
    const after = await nodesOf(fileId);
    expect(after["comp"]!.fills).toEqual([]);
    expect(after["inst"]!.opacity).toBe(1);
  });

  it("Befund 5: scheitert das Schreiben beim Rückgängig, bleibt der Schritt erhalten; Ablagefehler → trotzdem 200", async () => {
    const fileId = await createFile();
    const r = (await ops(fileId, { op: "set-fields", nodes: [{ id: "comp", set: { opacity: 0.5 } }] })).json() as { opId: string };
    const spy = vi.spyOn(t.services.live, "changeNodes").mockRejectedValueOnce(new Error("Testfehler"));
    const failed = await ops(fileId, { op: "undo", opId: r.opId });
    expect(failed.statusCode).toBe(500);
    spy.mockRestore();
    const u = await ops(fileId, { op: "undo", opId: r.opId });
    expect(u.statusCode, u.body).toBe(200);
    expect((await nodesOf(fileId))["comp"]!.opacity).toBe(1);

    // Ablegen des Vorgangs scheitert: Änderung geschrieben, Antwort 200 mit Vorgangsnummer, Rückgängig aus dem Speicher
    const put = t.services.blobs.put.bind(t.services.blobs);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bp = vi.spyOn(t.services.blobs, "put").mockImplementation((key, bytes, type) => (key.includes("/live/ops/") ? Promise.reject(new Error("Ablage voll")) : put(key, bytes, type)));
    const s = await ops(fileId, { op: "set-fields", nodes: [{ id: "comp", set: { name: "Knopf neu" } }] });
    bp.mockRestore();
    expect(s.statusCode, s.body).toBe(200);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect((await nodesOf(fileId))["comp"]!.name).toBe("Knopf neu");
    const u2 = await ops(fileId, { op: "undo", opId: (s.json() as { opId: string }).opId });
    expect(u2.statusCode, u2.body).toBe(200);
    expect((await nodesOf(fileId))["comp"]!.name).toBe("Knopf");
  });

  it("Befund 11: nach dem Verwerfen des Live-Stands sind gemerkte Schritte auch im Speicher ungültig", async () => {
    const fileId = await createFile();
    const r = (await ops(fileId, { op: "set-fields", nodes: [{ id: "comp", set: { opacity: 0.5 } }] })).json() as { opId: string };
    await t.services.live.reset(fileId);
    const u = await ops(fileId, { op: "undo", opId: r.opId });
    expect(u.statusCode, u.body).toBe(409);
  });

  it("Befund 4: scheitert das Nachziehen gebundener Werte, gilt der Satz trotzdem als angewendet (mit Hinweis)", async () => {
    const fileId = await createFile(false);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const spy = vi.spyOn(t.services.fonts, "importLayouter").mockRejectedValue(new Error("Schriften kaputt"));
    try {
      const r = await q("propose_changes", { fileId, title: "Variablen", apply: true, screenshot: false, ops: [
        { op: "variables", collection: "Farben", variables: { Marke: { value: "#0000ff" } } },
        { op: "create", type: "rectangle", parent: "screen", props: { name: "Neu" } },
      ] });
      expect(r.statusCode, r.body).toBe(200);
      const body = r.json() as { id: string; status: string; boundValuesError?: string };
      expect(body.status).toBe("applied");
      expect(body.boundValuesError).toContain("Schriften kaputt");
      const rows = await t.services.db.query<{ status: string }>("select status from change_sets where id = $1", [body.id]);
      expect(rows.map((x) => x.status)).toEqual(["applied"]);
      expect(warn).toHaveBeenCalled();
    } finally { spy.mockRestore(); warn.mockRestore(); }
  });

  it("Befund 13: check_translations mit Adresse lehnt ab, bevor das Dokument geladen wird", async () => {
    const fileId = await createFile();
    const spy = vi.spyOn(t.services.live, "document");
    const r = await q("check_translations", { fileId, nodeId: "inst;cr" });
    expect(r.statusCode).toBe(400);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("Befund 8: Datenquellen lesen ohne Datenbindungen lädt keine Seite", async () => {
    const fileId = await createFile();
    const set = await q("set_data_source", { fileId, name: "Personen", records: [{ name: "Ada" }], apply: false });
    expect(set.statusCode, set.body).toBe(200);
    const p0 = scopedReadStats.packages, f0 = scopedReadStats.fallbacks;
    const r = await q("list_data_sources", { fileId });
    expect(r.statusCode, r.body).toBe(200);
    expect((r.json() as { sources: { name: string; bindings: number }[] }).sources).toMatchObject([{ name: "Personen", bindings: 0 }]);
    const g = await q("get_data_source", { fileId, source: "Personen" });
    expect(g.statusCode, g.body).toBe(200);
    expect(scopedReadStats.packages - p0 + scopedReadStats.fallbacks - f0, "kein Seitenpaket").toBe(0);
  });

  it("Befund 6: Roh-Dump (raw) seitenweise ohne gemerkte Liste behält die Figma-Rohdaten", async () => {
    const fileId = await createFile();
    const read = async (forget: boolean) => {
      const nodes: { id: string; ext?: { figma?: Record<string, unknown> } }[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 50; i++) {
        if (forget && i > 0) { clearDumpEntries(); t.services.docs.evict(fileId); }
        const r = await q("get_dump", { fileId, raw: true, limit: 3, ...(cursor ? { cursor } : {}) });
        expect(r.statusCode, r.body).toBe(200);
        const b = r.json() as { nodes: typeof nodes; nextCursor: string | null };
        nodes.push(...b.nodes);
        if (!b.nextCursor) break;
        cursor = b.nextCursor;
      }
      return nodes;
    };
    clearDumpEntries();
    const kept = await read(false);
    expect(kept.find((n) => n.id === "o2")?.ext?.figma?.["rawOnly"]).toBeDefined();
    const paged = await read(true);
    expect(paged).toEqual(kept);
  });
});
