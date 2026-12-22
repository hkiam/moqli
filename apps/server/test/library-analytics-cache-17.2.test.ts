/**
 * Zwischenspeicher der Organisationsanalyse (Welle 17.2): Nutzungswerte je Datei werden gespeichert, bei Änderung der
 * Datei bzw. neuer Bibliotheksversion ungültig und inkrementell (sofort im Budget, sonst im Hintergrund) neu berechnet.
 * Dazu eine Messung vorher/nachher mit vielen synthetischen Dateien (Werte im Testprotokoll).
 */
import { performance } from "node:perf_hooks";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc, setNodeFields } from "@moqli/model";
import { planEntry } from "../src/libstatscache.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

const FILES = Number(process.env["MOQLI_ANALYTICS_FILES"] ?? 120);

describe("planEntry", () => {
  const e = { marker: "a", version: 1, stats: { components: [], styles: [], variables: [], detached: [] }, computedAt: new Date() };
  it("übernimmt gültige Einträge, rechnet im Budget neu, sonst alter Wert oder fehlt", () => {
    expect(planEntry(e, "a", false)).toBe("cached");
    expect(planEntry(e, "b", true)).toBe("compute");
    expect(planEntry(e, "b", false)).toBe("stale");
    expect(planEntry(undefined, "b", false)).toBe("missing");
    expect(planEntry(undefined, "b", true)).toBe("compute");
  });
});

describe("Organisationsanalyse mit Zwischenspeicher", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const propose = (fileId: string, ops: unknown[]) => ctx.owner.post("/api/q/propose_changes", { fileId, title: "Test", apply: true, screenshot: false, ops });
  const principal = () => ({ user: { id: ctx.ownerId, email: "owner@example.org", name: "Olga Owner", isAdmin: false, disabled: false }, via: "session" }) as never;
  const time = async <T>(fn: () => Promise<T>): Promise<[T, number]> => { const t0 = performance.now(); const r = await fn(); return [r, performance.now() - t0]; };

  it(`misst ${FILES} nutzende Dateien vorher/nachher und rechnet nur Geändertes neu`, async () => {
    const lib = await newFile("Tokens");
    expect((await propose(lib.id, [{ op: "variables", collection: "Color", modes: ["Light"], variables: { Brand: { type: "color", values: { Light: "#0f6cbd" } } } }])).statusCode).toBe(200);
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);

    // Vorlage: eine Datei mit 200 Ebenen, die die Variable verwenden
    const app = await newFile("Vorlage");
    expect((await ctx.owner.put(`/api/files/${app.id}/libraries/${lib.id}`, {})).statusCode).toBe(204);
    const ops = Array.from({ length: 200 }, (_, i) => ({ op: "create", type: "frame", parent: app.pages[0]!.id, props: { name: `F${i}`, x: i * 12, width: 10, height: 10, fillVariable: "Brand" } }));
    expect((await propose(app.id, ops)).statusCode).toBe(200);
    const doc = fromYDoc((await t.services.live.snapshot(app.id)).ydoc);

    // viele synthetische Kopien, alle als Nutzer der Bibliothek eingetragen
    const ids: string[] = [app.id];
    for (let i = 1; i < FILES; i++) {
      const f = await t.services.docs.createFromDocument(app.id, ctx.projectId, ctx.ownerId, `Datei ${i}`, doc);
      await t.services.db.query("insert into file_libraries (file_id, library_id) values ($1, $2)", [f.id, lib.id]);
      ids.push(f.id);
    }
    const L = t.services.libraries;
    const ofLib = (r: Awaited<ReturnType<typeof L.orgAnalytics>>) => r.libraries.find((x) => x.fileId === lib.id)!;

    // vorher: ohne Zwischenspeicher (alle Live-Stände laden); zweimal, damit der zweite Lauf geladene Live-Dokumente nutzt
    const [before1, tBefore1] = await time(() => L.orgAnalytics(principal(), ctx.orgId, { noCache: true }));
    const [, tBefore2] = await time(() => L.orgAnalytics(principal(), ctx.orgId, { noCache: true }));
    expect(ofLib(before1).totals).toMatchObject({ files: FILES, variableUses: FILES * 200 });

    // erster Lauf mit Zwischenspeicher füllt ihn (großzügiges Budget)
    const [first, tFirst] = await time(() => L.orgAnalytics(principal(), ctx.orgId, { budgetMs: 600_000 }));
    expect(first).toMatchObject({ pending: 0, computed: FILES, cached: 0 });
    expect(ofLib(first).totals).toEqual(ofLib(before1).totals);

    // nachher: alles aus dem Zwischenspeicher
    const [warm, tWarm] = await time(() => L.orgAnalytics(principal(), ctx.orgId));
    expect(warm).toMatchObject({ pending: 0, computed: 0, cached: FILES });
    expect(ofLib(warm).totals).toEqual(ofLib(before1).totals);
    expect(warm.computedAt).toBe(first.computedAt);

    // eine Datei ändert sich (Live-Änderung): nur sie wird neu berechnet
    const changed = ids[3]!;
    const frame = Object.values(fromYDoc((await t.services.live.snapshot(changed)).ydoc).nodes).find((n) => n.name === "F0")!;
    await t.services.live.change(principal(), changed, (y) => setNodeFields(y, frame.id, { fillVariable: undefined, fills: [] } as never));
    const [inc, tInc] = await time(() => L.orgAnalytics(principal(), ctx.orgId));
    expect(inc).toMatchObject({ pending: 0, computed: 1, cached: FILES - 1 });
    expect(ofLib(inc).totals.variableUses).toBe(FILES * 200 - 1);

    // neue Bibliotheksversion macht alle Einträge ungültig; Hintergrund rechnet sie nach
    L.stats.paused = true;
    expect((await propose(lib.id, [{ op: "variables", collection: "Color", modes: ["Light"], variables: { Muted: { type: "color", values: { Light: "#888888" } } } }])).statusCode).toBe(200);
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);
    expect(L.stats.waiting).toBe(FILES);
    // Budget 0: nichts sofort – alte Werte bleiben sichtbar, alle Dateien warten
    const stale = await L.orgAnalytics(principal(), ctx.orgId, { budgetMs: 0 });
    expect(stale).toMatchObject({ pending: FILES, computed: 0 });
    expect(ofLib(stale).pendingFiles).toBe(FILES);
    expect(ofLib(stale).totals.variableUses).toBe(FILES * 200 - 1);
    const [, tBackground] = await time(() => L.stats.idle());
    const after = await L.orgAnalytics(principal(), ctx.orgId);
    expect(after).toMatchObject({ pending: 0, computed: 0, cached: FILES });

    // „Neu berechnen“ über die Schnittstelle
    const r = await ctx.owner.get(`/api/orgs/${ctx.orgId}/library-analytics?refresh=1`);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().pending + r.json().computed).toBe(FILES);
    await L.stats.idle();
    const again = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/library-analytics`)).json();
    expect(again).toMatchObject({ pending: 0, cached: FILES });
    expect(Date.parse(again.computedAt)).toBeGreaterThan(Date.parse(first.computedAt!));

    const ms = (x: number) => `${x.toFixed(0)} ms`;
    console.log([
      `Organisationsanalyse, ${FILES} Dateien à 200 Ebenen mit Bibliotheksvariable:`,
      `  vorher (ohne Zwischenspeicher), erster Aufruf:   ${ms(tBefore1)}`,
      `  vorher (ohne Zwischenspeicher), zweiter Aufruf:  ${ms(tBefore2)}`,
      `  mit Zwischenspeicher, erster Aufruf (füllt):     ${ms(tFirst)}`,
      `  mit Zwischenspeicher, unverändert:               ${ms(tWarm)}`,
      `  nach Änderung einer Datei (1 neu berechnet):     ${ms(tInc)}`,
      `  Hintergrund nach neuer Bibliotheksversion:       ${ms(tBackground)}`,
    ].join("\n"));
    // der Zwischenspeicher muss deutlich schneller sein als das Laden aller Live-Stände
    expect(tWarm).toBeLessThan(tBefore2);
  }, 600_000);
});
