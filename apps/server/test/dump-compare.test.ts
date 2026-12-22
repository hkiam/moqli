/**
 * get_dump (seitenweise, Schnappschuss, Download), compare_versions (Version/Live/Schnappschuss/Dump) und get_link.
 */
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerDiffAspect, diffAspects } from "../src/dump.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("Rohdump und Vergleich", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId = "", page = "";
  let refs: Record<string, string> = {};
  const q = async (name: string, body: Json) => {
    const r = await ctx.owner.post(`/api/q/${name}`, { fileId, ...body });
    return r;
  };
  const apply = async (ops: Json[]) => {
    const r = await q("propose_changes", { title: "Änderung", apply: true, screenshot: false, ops });
    expect(r.statusCode, r.body).toBe(200);
    return r.json().refs as Record<string, string>;
  };
  /** alle Abschnitte lesen */
  const readAll = async (body: Json) => {
    const pages: Json[] = [];
    let cursor: string | undefined;
    do {
      const r = await q("get_dump", { ...body, ...(cursor ? { cursor } : {}) });
      expect(r.statusCode, r.body).toBe(200);
      const j = r.json();
      pages.push(j);
      cursor = j.nextCursor ?? undefined;
    } while (cursor);
    return { ...pages[0]!, nodes: pages.flatMap((p) => p.nodes), nextCursor: null } as Json;
  };

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Probe" })).json() as { id: string; pages: { id: string }[] };
    fileId = file.id; page = file.pages[0]!.id;
    refs = await apply([
      { op: "create", ref: "box", type: "frame", parent: page, props: { name: "Box", width: 200, height: 100, fill: "#ff0000" } },
      { op: "create", ref: "txt", type: "text", parent: "$box", props: { name: "Titel", text: "Hallo" } },
      { op: "create", ref: "btn", type: "component", parent: page, props: { name: "Knopf", x: 300, width: 80, height: 30 } },
      { op: "create", ref: "lbl", type: "text", parent: "$btn", props: { name: "Label", text: "OK" } },
      { op: "property", component: "$btn", name: "Beschriftung", type: "text", bind: "$lbl" },
      { op: "instance", ref: "use", component: "$btn", parent: page, props: { y: 200 } },
    ]);
    const v = await ctx.owner.post(`/api/files/${fileId}/versions/live`, {});
    expect(v.statusCode, v.body).toBe(201);
  });
  afterAll(() => t.close());

  it("get_dump: Abschnitte lückenlos, erster Abschnitt mit Tabellen, Instanzen aufgelöst", async () => {
    const all = await readAll({ limit: 2 });
    expect(all.format).toBe("moqli-dump");
    expect(all.nodes.length).toBe(all.nodeCount);
    expect(new Set(all.nodes.map((n: Json) => n.id)).size).toBe(all.nodeCount);
    expect(all.nodes[0].type).toBe("document");
    expect(all.variables).toBeDefined();
    expect(all.annotations).toEqual([]);
    const box = all.nodes.find((n: Json) => n.id === refs.box);
    expect(box.fills[0].color).toBeDefined();
    expect(box.derived).toBeUndefined();

    const sub = await q("get_dump", { pageId: page, resolveInstances: true, fields: ["text"] });
    const j = sub.json();
    expect(j.rootId).toBe(page);
    const inner = j.nodes.find((n: Json) => n._resolved && n.id.startsWith(`${refs.use};`));
    expect(inner, JSON.stringify(j.nodes.map((n: Json) => n.id))).toBeDefined();
    expect(inner.parentId).toBe(refs.use);
    expect(inner.text.characters).toBe("OK");
    expect(inner.fills).toBeUndefined();
  });

  it("compare_versions: Version → Live-Stand, Schnappschuss und Dump als Ausgangsstand", async () => {
    const snap = (await q("get_dump", { keep: true, limit: 3, download: true })).json();
    expect(snap.snapshotId).toMatch(/^d/);
    expect(snap.downloadUrl).toContain(`/api/files/${fileId}/dump?snapshot=${snap.snapshotId}`);
    const before = await readAll({});

    const added = await apply([
      { op: "update", id: refs.box, props: { name: "Kasten", fill: "#00ff00" } },
      { op: "update", id: refs.txt, props: { text: "Welt" } },
      { op: "create", ref: "neu", type: "rectangle", parent: page, props: { name: "Neu", width: 10, height: 10 } },
      { op: "delete", id: refs.lbl },
    ]);

    const r = await q("compare_versions", { values: true });
    expect(r.statusCode, r.body).toBe(200);
    const c = r.json();
    expect(c.from).toBe("Version 2");
    expect(c.added.map((x: Json) => x.id)).toContain(added.neu);
    expect(c.removed.map((x: Json) => x.id)).toEqual([refs.lbl]);
    const box = c.changed.find((x: Json) => x.id === refs.box);
    expect(box.aspects).toEqual(expect.arrayContaining(["name", "style"]));
    expect(box.changes.find((x: Json) => x.field === "name")).toEqual({ field: "name", before: "Box", after: "Kasten" });
    const txt = c.changed.find((x: Json) => x.id === refs.txt);
    expect(txt.changes.map((x: Json) => x.field)).toContain("text.characters");
    expect(c.annotations.hinweis).toBeDefined();

    for (const body of [{ beforeSnapshot: snap.snapshotId }, { beforeDump: before }]) {
      const s = await q("compare_versions", body);
      expect(s.statusCode, s.body).toBe(200);
      const j = s.json();
      expect(j.counts.added).toBe(c.counts.added);
      expect(j.counts.removed).toBe(c.counts.removed);
      expect(j.changed.map((x: Json) => x.id).sort()).toEqual(c.changed.map((x: Json) => x.id).sort());
      expect(j.annotations.added).toEqual([]);
    }

    // seitenweise
    const p1 = (await q("compare_versions", { limit: 1 })).json();
    expect(p1.changed.length).toBe(1);
    expect(p1.nextCursor).toBeTruthy();
    const p2 = (await q("compare_versions", { limit: 1, cursor: p1.nextCursor })).json();
    expect(p2.variables).toBeUndefined();
    expect(p2.changed[0]?.id).not.toBe(p1.changed[0].id);

    // Version gegen Version
    await ctx.owner.post(`/api/files/${fileId}/versions/live`, {});
    const vv = (await q("compare_versions", { from: 2, to: 3 })).json();
    expect(vv.counts.added).toBe(c.counts.added);
    expect(vv.to).toBe("Version 3");
  });

  it("Komponenten-Eigenschaften nach Prop-ID und Aspekt-Einhängepunkt", async () => {
    registerDiffAspect({ name: "prototype", fields: ["prototype"], detail: (a, b) => ({ vorher: !!a["prototype"], nachher: !!b["prototype"] }) });
    expect(diffAspects.filter((a) => a.name === "prototype").length).toBe(1);
    const v = (await ctx.owner.get(`/api/files/${fileId}`)).json().version as number;
    await apply([
      { op: "property", component: refs.btn, name: "Aktiv", type: "boolean", default: true },
      { op: "update", id: refs.box, props: { interactions: [{ trigger: "click", navigate: refs.btn }] } },
    ]);
    const c = (await q("compare_versions", { from: v })).json();
    const btn = c.changed.find((x: Json) => x.id === refs.btn);
    expect(btn.propDefs.added.map((p: Json) => p.name)).toEqual(["Aktiv"]);
    const box = c.changed.find((x: Json) => x.id === refs.box);
    expect(box.aspects).toContain("prototype");
    expect(box.details.prototype).toEqual({ vorher: false, nachher: true });
  });

  it("veralteter cursor ergibt 409, Schnappschuss bleibt lesbar", async () => {
    const first = (await q("get_dump", { limit: 1 })).json();
    await apply([{ op: "update", id: refs.box, props: { name: "Kasten 2" } }]);
    const r = await q("get_dump", { limit: 1, cursor: first.nextCursor });
    expect(r.statusCode).toBe(409);
    expect(r.body).toContain("keep: true");

    const snap = (await q("get_dump", { keep: true, limit: 1 })).json();
    await apply([{ op: "update", id: refs.box, props: { name: "Kasten 3" } }]);
    const next = await q("get_dump", { limit: 1, cursor: snap.nextCursor });
    expect(next.statusCode, next.body).toBe(200);
    expect(next.json().snapshotId).toBe(snap.snapshotId);
  });

  it("REST-Download: ganzer Dump, gzip, Schnappschuss", async () => {
    const r = await ctx.owner.req("GET", `/api/files/${fileId}/dump?nodeId=${page}`, undefined, { "accept-encoding": "gzip" });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers["content-encoding"]).toBe("gzip");
    const d = JSON.parse(gunzipSync(r.rawPayload).toString("utf8")) as Json;
    expect(d.rootId).toBe(page);
    expect(d.nodes.length).toBe(d.nodeCount);
    const list = (await ctx.owner.get(`/api/files/${fileId}/dumps`)).json();
    expect(list.snapshots.length).toBeGreaterThan(0);
    const s = (await ctx.owner.get(`/api/files/${fileId}/dump?snapshot=${list.snapshots[0]}`)).json();
    expect(s.snapshotId).toBe(list.snapshots[0]);
    // großer Vergleich über REST
    const c = await ctx.owner.post(`/api/files/${fileId}/compare`, { beforeDump: d });
    expect(c.statusCode, c.body).toBe(200);
    expect(c.json().scope).toBe(page);
    expect((await ctx.owner.get(`/api/files/${fileId}/dump?snapshot=xyz`)).statusCode).toBe(400);
  });

  it("get_link und url in get_node bzw. list_components", async () => {
    const l = (await q("get_link", { nodeId: refs.box })).json();
    expect(l.url).toMatch(new RegExp(`/file/${fileId}\\?page=${encodeURIComponent(page)}&node=${encodeURIComponent(refs.box!)}$`));
    const inst = (await q("get_link", { nodeId: `${refs.use};${refs.lbl}` }));
    expect(inst.statusCode).toBe(404);
    const f = (await q("get_link", {})).json();
    expect(f.url).toMatch(new RegExp(`/file/${fileId}$`));
    const n = (await q("get_node", { nodeId: refs.box, depth: 0 })).json();
    expect(n.url).toBe(l.url);
    const comps = (await q("list_components", {})).json() as Json[] | Json;
    const list = Array.isArray(comps) ? comps : (comps.components ?? comps.local ?? []);
    const k = (list as Json[]).find((x) => x.id === refs.btn);
    expect(k?.url).toContain(`node=${encodeURIComponent(refs.btn!)}`);
  });
});
