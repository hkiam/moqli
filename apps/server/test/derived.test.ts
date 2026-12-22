/**
 * Abgeleitete Anwendungen: Datei und Projekt ableiten, Basis ändern, Abweichungen behalten, Konflikte entscheiden.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Abgeleitete Anwendungen", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const q = (name: string, input: Record<string, unknown>) => ctx.owner.post(`/api/q/${name}`, input);
  const names = async (fileId: string) => JSON.stringify((await q("get_file_outline", { fileId })).json());

  it("Datei ableiten, Basis nachziehen, Konflikt entscheiden, lösen", async () => {
    const base = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "ECM-Client" })).json() as { id: string; pages: { id: string }[] };
    const page = base.pages[0]!.id;
    const made = await q("propose_changes", { fileId: base.id, title: "Aufbau", apply: true, screenshot: false, ops: [
      { op: "create", ref: "list", type: "frame", parent: page, props: { name: "Aktenliste", width: 300, height: 200 } },
      { op: "create", ref: "title", type: "text", parent: "$list", props: { name: "Titel", text: "Akten" } },
    ] });
    expect(made.statusCode, made.body).toBe(200);
    const refs = made.json().refs as Record<string, string>;

    // Ableitung im eigenen Projekt
    const proj = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name: "Branchenclient" })).json().id as string;
    const d = await q("derive", { fileId: base.id, projectId: proj, name: "Branchenclient" });
    expect(d.statusCode, d.body).toBe(200);
    const derived = d.json().fileId as string;
    expect(d.json()).toMatchObject({ baseId: base.id, baseName: "ECM-Client", baseChanged: false });
    expect(await names(derived)).toContain("Aktenliste");

    // Abweichung in der Ableitung: Titeltext ändern, eigener Frame
    expect((await q("propose_changes", { fileId: derived, title: "Abweichung", apply: true, screenshot: false, ops: [
      { op: "update", id: refs.title, props: { text: "Vorgänge" } },
      { op: "create", type: "frame", parent: page, props: { name: "Branchenmaske", width: 100, height: 100 } },
    ] })).statusCode).toBe(200);

    // Basis entwickelt sich weiter: neuer Frame und ebenfalls der Titel
    expect((await q("propose_changes", { fileId: base.id, title: "Weiter", apply: true, screenshot: false, ops: [
      { op: "create", type: "frame", parent: page, props: { name: "Suche", width: 100, height: 50 } },
      { op: "update", id: refs.title, props: { text: "Dokumente" } },
    ] })).statusCode).toBe(200);
    expect((await ctx.owner.get(`/api/files/${derived}/derived`)).json().derivation.baseChanged).toBe(true);
    // die Basis kennt ihre Ableitungen
    expect((await ctx.owner.get(`/api/files/${base.id}/derived`)).json().derivations.map((x: { fileId: string }) => x.fileId)).toEqual([derived]);

    // Vorschau: Änderungen der Basis, eigene Abweichungen, ein Konflikt am Titel
    const pv = await q("sync_derived", { fileId: derived, dryRun: true });
    expect(pv.statusCode, pv.body).toBe(200);
    const preview = pv.json();
    expect(JSON.stringify(preview.baseChanges)).toContain("Suche");
    expect(JSON.stringify(preview.deviations)).toContain("Branchenmaske");
    expect(preview.conflicts.length).toBeGreaterThan(0);
    const keys = preview.conflicts.map((c: { key: string }) => c.key) as string[];

    // ohne Entscheidung → 409
    const open = await q("sync_derived", { fileId: derived });
    expect(open.statusCode).toBe(409);

    // Ableitung behalten
    const sync = await q("sync_derived", { fileId: derived, resolve: Object.fromEntries(keys.map((k) => [k, "derived"])) });
    expect(sync.statusCode, sync.body).toBe(200);
    const after = await names(derived);
    expect(after).toContain("Suche");
    expect(after).toContain("Branchenmaske");
    const title = JSON.stringify((await q("get_node", { fileId: derived, nodeId: refs.title })).json());
    expect(title).toContain("Vorgänge");
    expect(title).not.toContain("Dokumente");
    expect(sync.json().derivation.baseChanged).toBe(false);

    // danach keine Änderungen der Basis mehr offen
    expect((await q("sync_derived", { fileId: derived, dryRun: true })).json().baseChanges.nodes).toEqual([]);

    // Verbindung lösen
    expect((await ctx.owner.del(`/api/files/${derived}/derived`)).statusCode).toBe(204);
    expect((await ctx.owner.get(`/api/files/${derived}/derived`)).json().derivation).toBeNull();
  });

  it("Projekt ableiten übernimmt Rechte und leitet jede Datei ab", async () => {
    const parent = (await ctx.owner.post(`/api/orgs/${ctx.orgId}/projects`, { name: "ECM" })).json().id as string;
    await ctx.owner.patch(`/api/projects/${parent}`, { libraryPublish: "review", protectMain: true });
    await ctx.owner.post(`/api/projects/${parent}/files/new`, { name: "Masken" });
    await ctx.owner.post(`/api/projects/${parent}/files/new`, { name: "Dialoge" });
    const r = await q("derive", { projectId: parent, name: "Branche A" });
    expect(r.statusCode, r.body).toBe(200);
    const id = r.json().id as string;
    expect(r.json().files.map((f: { name: string }) => f.name).sort()).toEqual(["Dialoge", "Masken"]);
    const p = (await ctx.owner.get(`/api/projects/${id}`)).json();
    expect(p).toMatchObject({ name: "Branche A", parentId: parent, parentName: "ECM", libraryPublish: "review", protectMain: true });
    const list = (await ctx.owner.get(`/api/projects/${id}/derived`)).json();
    expect(list).toHaveLength(2);
    expect(list.every((x: { baseChanged: boolean }) => !x.baseChanged)).toBe(true);
  });

  it("Ableitung übernimmt die Bibliotheken der Basis, auch später eingebundene", async () => {
    const mk = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string };
    const libA = await mk("Basis-Bibliothek A"), libB = await mk("Basis-Bibliothek B"), base = await mk("Fachanwendung");
    for (const l of [libA, libB]) {
      expect((await q("propose_changes", { fileId: l.id, title: "Tokens", apply: true, screenshot: false, ops: [{ op: "variables", collection: "Color", modes: ["Light"], variables: { Brand: { type: "color", values: { Light: "#0f6cbd" } } } }] })).statusCode).toBe(200);
      const r = await ctx.owner.post(`/api/files/${l.id}/library`, {});
      expect(r.statusCode, r.body).toBe(200);
    }
    expect((await ctx.owner.put(`/api/files/${base.id}/libraries/${libA.id}`, {})).statusCode).toBe(204);
    const libs = async (f: string) => ((await ctx.owner.get(`/api/libraries?fileId=${f}`)).json() as { fileId: string; enabled: boolean }[]).filter((l) => l.enabled).map((l) => l.fileId).sort();
    const d = await q("derive", { fileId: base.id, projectId: ctx.projectId, name: "Ableitung mit Bibliothek" });
    expect(d.statusCode, d.body).toBe(200);
    const derived = d.json().fileId as string;
    expect(await libs(derived)).toEqual([libA.id]);
    // später in der Basis eingebunden: kommt beim Abgleich mit
    expect((await ctx.owner.put(`/api/files/${base.id}/libraries/${libB.id}`, {})).statusCode).toBe(204);
    expect((await q("sync_derived", { fileId: derived })).statusCode).toBe(200);
    expect(await libs(derived)).toEqual([libA.id, libB.id].sort());
    // B verwendet A: in A ist B als Kreis gekennzeichnet (und das Einbinden scheitert mit Erklärung)
    expect((await ctx.owner.put(`/api/files/${libB.id}/libraries/${libA.id}`, {})).statusCode).toBe(204);
    const inA = (await ctx.owner.get(`/api/libraries?fileId=${libA.id}`)).json() as { fileId: string; cycle?: boolean }[];
    expect(inA.find((l) => l.fileId === libB.id)?.cycle).toBe(true);
    const loop = await ctx.owner.put(`/api/files/${libA.id}/libraries/${libB.id}`, {});
    expect(loop.statusCode).toBe(400);
    expect(loop.body).toContain("Kreis");
  });
});
