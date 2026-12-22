/**
 * Bibliotheksketten auf dem Server: Fundament → Bausteine → Anwendung. Vorgelagerte Bibliotheken werden mit
 * eingebunden, Kreise abgewiesen, Versionen mit Hinweisen geführt, Wirkungsanalyse, Festhalten, Update und Graph.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Bibliotheksketten", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };
  const apply = async (fileId: string, ops: unknown[]) => {
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Test", apply: true, screenshot: false, ops });
    expect(r.statusCode, r.body).toBe(200);
    return r.json().refs as Record<string, string>;
  };
  const publish = async (id: string, description?: string) => {
    const r = await ctx.owner.post(`/api/files/${id}/library`, description ? { description } : {});
    expect(r.statusCode, r.body).toBe(200);
    return r.json() as { version: number; upstream: { id: string; version: number }[] };
  };

  it("Kette: einbinden, Kreis, Versionen, Wirkung, Festhalten, Update, Graph", async () => {
    const l1 = await newFile("Fundament");
    const knopf = (await apply(l1.id, [{ op: "create", ref: "k", type: "component", parent: l1.pages[0]!.id, props: { name: "Knopf", width: 80, height: 32, fill: "#336699" } }])).k!;
    expect((await publish(l1.id, "erste")).version).toBe(1);

    const l2 = await newFile("Bausteine");
    expect((await ctx.owner.put(`/api/files/${l2.id}/libraries/${l1.id}`, {})).statusCode).toBe(204);
    await apply(l2.id, [
      { op: "create", ref: "d", type: "component", parent: l2.pages[0]!.id, props: { name: "Dialog", width: 300, height: 200 } },
      { op: "instance", component: "Knopf", parent: "$d" },
    ]);
    const p2 = await publish(l2.id);
    expect(p2.upstream).toEqual([expect.objectContaining({ id: l1.id, name: "Fundament", version: 1 })]);

    // Kreis: Fundament darf Bausteine nicht einbinden
    const loop = await ctx.owner.put(`/api/files/${l1.id}/libraries/${l2.id}`, {});
    expect(loop.statusCode).toBe(400);
    expect(loop.json().error).toContain("Kreis");

    // Anwendung bindet Bausteine ein → Fundament kommt mit
    const app = await newFile("Anwendung");
    await ctx.owner.put(`/api/files/${app.id}/libraries/${l2.id}`, {});
    const libs = (await ctx.owner.get(`/api/libraries?fileId=${app.id}`)).json() as { fileId: string; enabled: boolean; upstream: unknown[] }[];
    expect(libs.find((l) => l.fileId === l1.id)?.enabled).toBe(true);
    expect(libs.find((l) => l.fileId === l2.id)?.upstream).toHaveLength(1);
    await apply(app.id, [{ op: "instance", component: "Dialog", parent: app.pages[0]!.id }]);

    // Fundament ändern: Wirkungsanalyse zeigt Bausteine und Anwendung
    await apply(l1.id, [{ op: "update", id: knopf, props: { fill: "#FF0000" } }]);
    const impact = (await ctx.owner.get(`/api/files/${l1.id}/library/impact`)).json();
    expect(impact.from).toBe(1);
    expect(impact.diff.changes).toEqual([expect.objectContaining({ name: "Knopf", change: "changed" })]);
    expect(impact.files.map((f: { name: string }) => f.name).sort()).toEqual(["Anwendung", "Bausteine"]);
    expect(impact.files.every((f: { instances: number; version: number }) => f.instances >= 1 && f.version === 1)).toBe(true);
    await publish(l1.id, "rot");
    const versions = (await ctx.owner.get(`/api/files/${l1.id}/library/versions`)).json();
    expect(versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    expect(versions[0]).toMatchObject({ description: "rot", breaking: false });
    expect(versions[0].summary).toBe("Geändert: 1 Komponente");

    // Anwendung hält Fundament auf v1 fest; Graph meldet Bausteine als veraltet, Anwendung nicht
    expect((await ctx.owner.put(`/api/files/${app.id}/libraries/${l1.id}`, { pinned: 9 })).statusCode).toBe(400);
    expect((await ctx.owner.put(`/api/files/${app.id}/libraries/${l1.id}`, { pinned: 1 })).statusCode).toBe(204);
    let graph = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/library-graph`)).json();
    const edge = (from: string, to: string) => graph.edges.find((e: { from: string; to: string }) => e.from === from && e.to === to);
    expect(edge(l2.id, l1.id)).toMatchObject({ version: 1, latest: 2, outdated: true });
    expect(edge(app.id, l1.id)).toMatchObject({ version: 1, pinned: 1, outdated: false });
    expect(graph.cycles).toEqual([]);
    expect(graph.nodes.find((n: { id: string }) => n.id === l2.id).library.upstream).toEqual([expect.objectContaining({ id: l1.id, name: "Fundament" })]);

    // Update ohne Version folgt dem Festhalten; Bausteine holen v2
    expect((await ctx.owner.post(`/api/files/${app.id}/libraries/${l1.id}/update`, {})).json()).toMatchObject({ version: 1 });
    expect((await ctx.owner.post(`/api/files/${l2.id}/libraries/${l1.id}/update`, {})).json()).toMatchObject({ version: 2 });
    graph = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/library-graph`)).json();
    expect(edge(l2.id, l1.id)).toMatchObject({ version: 2, outdated: false });

    // Zwischenspeicher: ohne Änderung lädt der Graph keine Datei; nach einer Änderung nur die geänderte
    const live = t.services.live as unknown as { snapshot: (id: string) => Promise<unknown> };
    const orig = live.snapshot.bind(live);
    const loaded: string[] = [];
    live.snapshot = (id: string) => { loaded.push(id); return orig(id); };
    try {
      await ctx.owner.get(`/api/orgs/${ctx.orgId}/library-graph`);
      expect(loaded).toEqual([]);
      await apply(app.id, [{ op: "create", type: "frame", parent: app.pages[0]!.id, props: { name: "Neu", width: 10, height: 10 } }]);
      loaded.length = 0;
      graph = (await ctx.owner.get(`/api/orgs/${ctx.orgId}/library-graph`)).json();
      expect(loaded).toEqual([app.id]);
      expect(edge(app.id, l1.id)).toMatchObject({ version: 1, pinned: 1 });
    } finally { live.snapshot = orig; }

    // MCP: Graph, Versionen, Festhalten lösen
    expect((await ctx.owner.post("/api/q/get_library_graph", {})).json().edges.length).toBeGreaterThanOrEqual(3);
    expect((await ctx.owner.post("/api/q/list_library_versions", { fileId: l1.id })).json()).toHaveLength(2);
    expect((await ctx.owner.post("/api/q/pin_library", { fileId: app.id, library: "Fundament", version: null })).json()).toMatchObject({ pinned: null, latest: 2 });
    expect((await ctx.owner.post("/api/q/update_library", { fileId: app.id, library: "Fundament" })).json()).toMatchObject({ version: 2 });
  });
});
