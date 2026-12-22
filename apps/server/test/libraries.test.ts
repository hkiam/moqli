import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importFromLibrary, insertNodes, setTableEntries, type LibrarySnapshot, type Node } from "@moqli/model";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { member, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const figs = realFigFiles();
const pick = figs.find((f) => f.includes("HR Dashboard")) ?? figs[0];

describe.skipIf(!pick)("Bibliotheken", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let lib: string, user: string;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const upload = async (name: string) => {
      const body = multipartBody(name, readFileSync(pick!));
      const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
      return r.json()[0].id as string;
    };
    lib = await upload("Kit.fig");
    user = await upload("App.fig");
  }, 120_000);
  afterAll(async () => { await t.close(); });

  it("veröffentlicht, aktiviert und liefert Schnappschüsse", async () => {
    expect((await ctx.owner.get(`/api/files/${lib}/library`)).json()).toMatchObject({ published: null, mode: "editors", canPublish: true, openRequest: null });
    const p = await ctx.owner.post(`/api/files/${lib}/library`, { description: "Erste Fassung" });
    expect(p.statusCode, p.body).toBe(200);
    expect(p.json()).toMatchObject({ version: 1, description: "Erste Fassung", name: "Kit" });
    expect(p.json().counts.components).toBeGreaterThan(0);

    let list = (await ctx.owner.get(`/api/libraries?fileId=${user}`)).json();
    expect(list.map((l: { fileId: string; enabled: boolean }) => [l.fileId, l.enabled])).toEqual([[lib, false]]);
    expect((await ctx.owner.put(`/api/files/${user}/libraries/${lib}`, {})).statusCode).toBe(204);
    expect((await ctx.owner.put(`/api/files/${lib}/libraries/${lib}`, {})).statusCode).toBe(400);
    list = (await ctx.owner.get(`/api/libraries?fileId=${user}`)).json();
    expect(list[0].enabled).toBe(true);

    const s = await ctx.owner.get(`/api/libraries/${lib}/snapshot`);
    expect(s.statusCode).toBe(200);
    const json = (res: typeof s) => JSON.parse(gunzipSync(res.rawPayload).toString("utf8"));
    const snap = json(s) as LibrarySnapshot;
    expect(snap.version).toBe(1);
    const first = snap.components.find((c) => !c.hidden)!;
    const r = importFromLibrary((await t.services.docs.load(user)).document, snap, { components: [first.key] });
    expect(r.nodes.length).toBeGreaterThan(1);

    // Nutzung: Kopie samt Instanz in den Live-Stand der nutzenden Datei schreiben
    await t.services.live.change({ via: "test" } as never, user, (ydoc) => {
      ydoc.transact(() => {
        if (Object.keys(r.styles).length) setTableEntries(ydoc, "styles", r.styles);
        if (Object.keys(r.collections).length) setTableEntries(ydoc, "variableCollections", r.collections);
        if (Object.keys(r.variables).length) setTableEntries(ydoc, "variables", r.variables);
        insertNodes(ydoc, r.nodes);
        const root = r.nodes.find((n) => n.library)!;
        const comp = root.type === "component" ? root : r.nodes.find((n) => n.parentId === root.id && n.type === "component")!;
        insertNodes(ydoc, [{ ...comp, id: "use-1", type: "instance", parentId: r.nodes[0]!.parentId, library: undefined, component: { componentId: comp.id, overrides: [] } } as Node]);
      });
    });
    const usage = await ctx.owner.get(`/api/files/${lib}/library/usage`);
    expect(usage.statusCode, usage.body).toBe(200);
    expect(usage.json().files).toMatchObject([{ fileId: user, name: "App", version: 1, instances: 1, components: 1 }]);
    expect(usage.json().components[0]).toMatchObject({ key: first.key, instances: 1, files: 1 });

    // neue Version
    expect((await ctx.owner.post(`/api/files/${lib}/library`, {})).json().version).toBe(2);
    expect(json(await ctx.owner.get(`/api/libraries/${lib}/snapshot?version=1`)).version).toBe(1);
    expect((await ctx.owner.del(`/api/files/${user}/libraries/${lib}`)).statusCode).toBe(204);
  }, 120_000);

  it("Agenten: Bibliothek einbinden, Komponenten finden und Instanzen per Name setzen (Übernahme automatisch)", async () => {
    const fresh = (await ctx.owner.post("/api/q/create_file", { name: "Leer", projectId: ctx.projectId })).json() as { id: string; pages: { id: string }[] };
    const libs = (await ctx.owner.post("/api/q/list_libraries", { fileId: fresh.id })).json();
    expect(libs.find((l: { id: string }) => l.id === lib)).toMatchObject({ name: "Kit", enabled: false });
    expect((await ctx.owner.post("/api/q/list_components", { fileId: fresh.id })).json()).toEqual([]);
    expect((await ctx.owner.post("/api/q/use_library", { fileId: fresh.id, library: "kit" })).json()).toMatchObject({ id: lib, enabled: true });
    const comps = (await ctx.owner.post("/api/q/list_components", { fileId: fresh.id })).json() as { name: string; library?: string }[];
    expect(comps.length).toBeGreaterThan(0);
    expect(comps.every((c) => c.library === "Kit")).toBe(true);
    // versteckte Komponenten (Abhängigkeiten, „_“-Namen) bietet die Liste nicht an, instance könnte sie nicht verwenden
    expect(comps.some((c) => c.name.startsWith("_") || c.name.startsWith("."))).toBe(false);
    // Vorschau im Editor zeigt die Instanz samt Komponente, die erst beim Annehmen übernommen wird
    const draft = (await ctx.owner.post("/api/q/propose_changes", { fileId: fresh.id, title: "Entwurf", ops: [{ op: "instance", ref: "i", component: comps[0]!.name, parent: fresh.pages[0]!.id }] })).json() as { id: string };
    const pv = (await ctx.owner.get(`/api/files/${fresh.id}/changesets/${draft.id}/preview`)).json() as { plan: { created: { component?: { componentId: string } }[]; library?: { nodes: { id: string }[] } } };
    const cid = pv.plan.created.find((n) => n.component)!.component!.componentId;
    expect(pv.plan.library?.nodes.some((n) => n.id === cid)).toBe(true);
    const p = await ctx.owner.post("/api/q/propose_changes", { fileId: fresh.id, title: "Mit Bibliothek", apply: true, ops: [{ op: "instance", ref: "i", component: comps[0]!.name, parent: fresh.pages[0]!.id }] });
    expect(p.statusCode, p.body).toBe(200);
    const { fromYDoc } = await import("@moqli/model");
    const live = fromYDoc((await t.services.live.snapshot(fresh.id)).ydoc);
    const inst = live.nodes[p.json().refs.i]!;
    const comp = live.nodes[inst.component!.componentId]!;
    expect(comp.library ?? live.nodes[comp.parentId!]!.library).toMatchObject({ id: lib });
    // jetzt lokal (übernommen) statt aus der Bibliothek
    const again = (await ctx.owner.post("/api/q/list_components", { fileId: fresh.id })).json() as { name: string; library?: string }[];
    expect(again.some((c) => c.name === comps[0]!.name && !c.library)).toBe(true);
    expect(again.length).toBeLessThanOrEqual(comps.length);
    // instance über die ID aus list_components (Namen können mehrdeutig sein)
    const other = (comps as { id: string; name: string }[]).find((c) => c.name !== comps[0]!.name);
    if (other) {
      const byId = await ctx.owner.post("/api/q/propose_changes", { fileId: fresh.id, title: "Per ID", apply: true, screenshot: false, ops: [{ op: "instance", ref: "j", component: other.id, parent: fresh.pages[0]!.id }] });
      expect(byId.statusCode, byId.body).toBe(200);
    }
  }, 60_000);

  it("Branch übernimmt eingebundene Bibliotheken samt festgehaltener Version", async () => {
    const f = (await ctx.owner.post("/api/q/create_file", { name: "Mit Branch", projectId: ctx.projectId })).json() as { id: string };
    expect((await ctx.owner.post("/api/q/use_library", { fileId: f.id, library: "kit" })).statusCode).toBe(200);
    const pin = await ctx.owner.post("/api/q/pin_library", { fileId: f.id, library: lib, version: 1 });
    expect(pin.statusCode, pin.body).toBe(200);
    const br = (await ctx.owner.post("/api/q/create_branch", { fileId: f.id, title: "Umbau" })).json().branch.id as string;
    const libs = (await ctx.owner.post("/api/q/list_libraries", { fileId: br })).json() as { id: string; enabled: boolean; pinned?: number }[];
    expect(libs.find((l) => l.id === lib)).toMatchObject({ enabled: true, pinned: 1 });
    expect(((await ctx.owner.post("/api/q/list_components", { fileId: br })).json() as unknown[]).length).toBeGreaterThan(0);
    // aus dem Branch wird nicht veröffentlicht (sonst entstünde eine eigene Bibliothek mit der ID des Branches)
    const pub = await ctx.owner.post(`/api/files/${br}/library`, {});
    expect(pub.statusCode).toBe(400);
    expect(pub.body).toContain("zusammenführen");
  }, 60_000);

  it("prüft Rechte", async () => {
    const viewer = (await member(t.app, ctx.owner, ctx.orgId, "leser@example.org")).client;
    // Mitglieder sehen Bibliotheken der Projekte, die sie lesen dürfen, veröffentlichen aber nicht ohne Schreibrecht
    const seen = (await viewer.get("/api/libraries")).json() as { fileId: string }[];
    if (seen.length) {
      expect((await viewer.get(`/api/libraries/${lib}/snapshot`)).statusCode).toBe(200);
      expect([403, 404]).toContain((await viewer.put(`/api/files/${lib}/libraries/${user}`, {})).statusCode);
    } else {
      expect((await viewer.get(`/api/libraries/${lib}/snapshot`)).statusCode).toBe(404);
    }
    expect((await t.app.inject({ method: "GET", url: `/api/libraries/${lib}/snapshot` })).statusCode).toBe(401);
    expect((await ctx.owner.del(`/api/files/${lib}/library`)).statusCode).toBe(204);
    expect((await ctx.owner.get(`/api/libraries`)).json()).toEqual([]);
  }, 60_000);
});
