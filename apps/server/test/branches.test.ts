import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc, setNodeFields, setTableEntries, type MoqliDocument, type Paint } from "@moqli/model";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { member, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const figs = realFigFiles();
const pick = figs.find((f) => f.includes("HR Dashboard")) ?? figs[0];
const red: Paint = { type: "solid", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, blendMode: "normal" };
const green: Paint = { ...red, color: { r: 0, g: 1, b: 0, a: 1 } };

describe.skipIf(!pick)("Branches über REST", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let main: string;
  const liveDoc = async (id: string): Promise<MoqliDocument> => fromYDoc((await t.services.live.snapshot(id)).ydoc);
  const edit = (id: string, fn: (ydoc: Parameters<typeof setNodeFields>[0]) => void) => t.services.live.change({ via: "test" } as never, id, fn);

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("App.fig", readFileSync(pick!));
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    main = r.json()[0].id;
  }, 120_000);
  afterAll(async () => { await t.close(); });

  it("Branch anlegen, vergleichen, prüfen, Konflikt entscheiden, zusammenführen", async () => {
    const q = (name: string, input: Record<string, unknown>, c = ctx.owner) => c.post(`/api/q/${name}`, input);
    const d0 = await liveDoc(main);
    const rects = Object.values(d0.nodes).filter((n) => n.type === "rectangle").slice(0, 3);
    const [a, b, c] = rects.map((n) => n.id) as [string, string, string];

    const created = await q("create_branch", { fileId: main, title: "Neue Farben", description: "Testlauf" });
    expect(created.statusCode).toBe(200);
    const br = created.json().branch.id as string;
    expect(created.json().branch).toMatchObject({ mainId: main, title: "Neue Farben", status: "open" });
    expect(Object.keys((await liveDoc(br)).nodes).length).toBe(Object.keys(d0.nodes).length);
    expect((await q("create_branch", { fileId: br, title: "x" })).statusCode).toBe(400);

    // Branch: a und b rot, Variable neu; Hauptdatei: b grün (Konflikt), c umbenannt
    await edit(br, (y) => {
      setNodeFields(y, a, { fills: [red] }); setNodeFields(y, b, { fills: [red] });
      setTableEntries(y, "variables", { vx: { id: "vx", name: "Neu im Branch", collectionId: "cx", type: "number", valuesByMode: { m: 1 } } });
    });
    await edit(main, (y) => { setNodeFields(y, b, { fills: [green] }); setNodeFields(y, c, { name: "Umbenannt" }); });

    const diff = (await q("get_branch_diff", { branchId: br })).json();
    expect(diff.branchChanges.counts).toMatchObject({ changed: 2, tables: 1 });
    expect(diff.branchChanges.nodes.find((n: { id: string }) => n.id === a)).toMatchObject({ change: "changed", fields: ["fills"] });
    expect(diff.mainChanges.counts.changed).toBe(2);
    expect(diff.conflicts).toEqual([expect.objectContaining({ key: `node:${b}:fills`, kind: "field", label: "Füllung", main: "#00ff00", branch: "#ff0000" })]);

    expect(await q("list_branches", { fileId: main }).then((r) => r.json().branches.map((x: { id: string }) => x.id))).toEqual([br]);

    // Review: eigene Freigabe geht nicht, Kollegin gibt frei
    expect((await q("request_branch_review", { branchId: br, note: "Bitte ansehen" })).json().branch.status).toBe("review");
    expect((await q("review_branch", { branchId: br, verdict: "approve" })).statusCode).toBe(400);
    const anna = await member(t.app, ctx.owner, ctx.orgId, "anna@example.org");
    expect((await q("review_branch", { branchId: br, verdict: "changes" }, anna.client)).statusCode).toBe(400);
    const rev = (await q("review_branch", { branchId: br, verdict: "approve", comment: "Passt" }, anna.client)).json().branch;
    expect(rev).toMatchObject({ approvals: 1, changesRequested: 0 });
    expect(rev.reviews.map((x: { verdict: string }) => x.verdict)).toEqual(["comment", "approve"]);

    // Ohne Entscheidung: 409; mit Entscheidung für den Branch: übernommen und als Version gespeichert
    const before = (await ctx.owner.get(`/api/files/${main}`)).json();
    expect((await q("merge_branch", { branchId: br })).statusCode).toBe(409);
    const merged = await q("merge_branch", { branchId: br, resolve: { [`node:${b}:fills`]: "branch" }, requireApproval: true });
    expect(merged.statusCode).toBe(200);
    expect(merged.json().summary).toMatchObject({ changed: 2, tables: 1, conflicts: 1 });
    const after = await liveDoc(main);
    expect(after.nodes[a]!.fills).toEqual([red]);
    expect(after.nodes[b]!.fills).toEqual([red]);
    expect(after.nodes[c]!.name).toBe("Umbenannt");
    expect(after.variables.vx).toBeDefined();
    const meta = (await ctx.owner.get(`/api/files/${main}`)).json();
    expect((meta.version ?? meta.file?.version)).toBe((before.version ?? before.file?.version) + 1);
    expect(merged.json().branch.status).toBe("merged");
    expect((await q("merge_branch", { branchId: br })).statusCode).toBe(409);
  }, 120_000);

  it("Hauptdatei einholen setzt die Basis neu", async () => {
    const q = (name: string, input: Record<string, unknown>) => ctx.owner.post(`/api/q/${name}`, input);
    const br = (await q("create_branch", { fileId: main, title: "Zweiter" })).json().branch.id as string;
    const d = await liveDoc(main);
    const id = Object.values(d.nodes).find((n) => n.type === "rectangle")!.id;
    await edit(main, (y) => setNodeFields(y, id, { opacity: 0.4 }));
    expect((await q("get_branch_diff", { branchId: br })).json().mainChanges.counts.changed).toBe(1);
    const up = await q("update_branch_from_main", { branchId: br });
    expect(up.statusCode).toBe(200);
    expect((await liveDoc(br)).nodes[id]!.opacity).toBe(0.4);
    const diff = (await q("get_branch_diff", { branchId: br })).json();
    expect(diff.mainChanges.counts).toMatchObject({ changed: 0, added: 0, removed: 0 });
    expect(diff.branchChanges.counts.changed).toBe(0);
    expect((await q("close_branch", { branchId: br })).json().branch.status).toBe("closed");
    expect((await q("list_branches", { fileId: main })).json().branches).toEqual([]);
    expect((await q("list_branches", { fileId: main, all: true })).json().branches).toHaveLength(2);
  }, 120_000);
});
