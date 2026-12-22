import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encodeUpdate, fromYDoc, setNodeFields, Y, type MoqliDocument } from "@moqli/model";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const figs = realFigFiles();

describe.skipIf(figs.length === 0)("Version aus dem Live-Stand", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId: string;
  /**
   * Im ersten Test umbenannter Frame (für die Wiederherstellung danach). Nicht erneut über „erster Frame“ suchen: Die
   * Reihenfolge der Knoten unterscheidet sich zwischen Live-Stand (große Dateien seitenweise, Kopf + Seiten) und Import.
   */
  let renamed: { id: string; name: string };
  const upload = (url: string, name: string, bytes: Uint8Array) => {
    const body = multipartBody(name, bytes);
    return t.app.inject({ method: "POST", url, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
  };

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const r = await upload(`/api/projects/${ctx.projectId}/files`, "App.fig", readFileSync(figs[0]!));
    fileId = r.json()[0].id as string;
  }, 60_000);
  afterAll(async () => { await t.close(); });

  async function pull(ydoc: Y.Doc) {
    const res = await ctx.owner.req("GET", `/api/files/${fileId}/sync?sv=${encodeURIComponent(encodeUpdate(Y.encodeStateVector(ydoc)))}`);
    Y.applyUpdate(ydoc, res.headers["content-encoding"] === "gzip" ? gunzipSync(res.rawPayload) : res.rawPayload, "remote");
    return res.headers;
  }

  it("speichert Änderungen als neue Version, behält Figma-Rohdaten und setzt die Live-Basis neu", async () => {
    const ydoc = new Y.Doc();
    expect((await pull(ydoc))["x-moqli-changed"]).toBe("0");
    const before = fromYDoc(ydoc);
    const target = Object.values(before.nodes).find((n) => n.type === "frame" && before.nodes[n.parentId ?? ""]?.type === "page")!;
    renamed = { id: target.id, name: target.name };
    const full = (await t.services.docs.load(fileId)).document;
    const extKeys = Object.keys(full.nodes[target.id]!.ext?.figma ?? {}).length;

    const sent: Uint8Array[] = [];
    ydoc.on("update", (u: Uint8Array, o: unknown) => { if (o !== "remote") sent.push(u); });
    setNodeFields(ydoc, target.id, { name: "Im Editor umbenannt" });
    expect((await ctx.owner.post(`/api/files/${fileId}/sync`, { update: encodeUpdate(Y.mergeUpdates(sent)) })).statusCode).toBe(200);
    expect((await pull(ydoc))["x-moqli-changed"]).toBe("1");

    const r = await ctx.owner.post(`/api/files/${fileId}/versions/live`, { label: "Aus dem Editor" });
    expect(r.statusCode).toBe(201);
    expect(r.json().file.version).toBe(2);
    expect(r.json().changes.summary.nodesChanged).toBeGreaterThan(0);

    // Neue Version: Browser-Dokument, Server-Dokument (mit ext), Versionsliste
    const doc = JSON.parse(gunzipSync((await ctx.owner.req("GET", `/api/files/${fileId}/document`)).rawPayload).toString("utf8")) as MoqliDocument;
    expect(doc.nodes[target.id]!.name).toBe("Im Editor umbenannt");
    const loaded = (await t.services.docs.load(fileId)).document;
    expect(loaded.nodes[target.id]!.name).toBe("Im Editor umbenannt");
    expect(Object.keys(loaded.nodes[target.id]!.ext?.figma ?? {}).length).toBe(extKeys);
    const versions = (await ctx.owner.post("/api/q/list_versions", { fileId })).json();
    expect(versions.map((v: { number: number; label: string | null }) => [v.number, v.label])).toEqual([[2, "Aus dem Editor"], [1, null]]);

    // Live-Stand gehört jetzt zu Version 2 und ist unverändert
    const h = await pull(new Y.Doc());
    expect([h["x-moqli-base-version"], h["x-moqli-changed"]]).toEqual(["2", "0"]);

    // Änderungen v1 → v2 lassen sich weiterhin berechnen
    expect((await ctx.owner.req("GET", `/api/files/${fileId}/changes?from=1&to=2`)).statusCode).toBe(200);

    // Eine neue .fig ersetzt das bearbeitete Dokument wieder
    expect((await upload(`/api/files/${fileId}/versions`, "App.fig", readFileSync(figs[0]!))).statusCode).toBe(201);
    expect((await t.services.docs.load(fileId)).document.nodes[target.id]!.name).toBe(target.name);
    expect(await t.services.files.readDocument(fileId)).toBeUndefined();
  }, 120_000);

  it("stellt frühere Versionen als neue Version wieder her (bearbeitet und aus .fig)", async () => {
    const target = renamed;
    // v2 = im Editor bearbeitet, v3 = erneut hochgeladene .fig (aus dem Test davor)
    const r = await ctx.owner.post(`/api/files/${fileId}/versions/2/restore`);
    expect(r.statusCode).toBe(201);
    expect(r.json().file.version).toBe(4);
    expect((await t.services.docs.load(fileId)).document.nodes[target.id]!.name).toBe("Im Editor umbenannt");
    const h = await pull(new Y.Doc());
    expect([h["x-moqli-base-version"], h["x-moqli-changed"]]).toEqual(["4", "0"]);

    expect((await ctx.owner.post(`/api/files/${fileId}/versions/1/restore`)).statusCode).toBe(201);
    expect((await t.services.docs.load(fileId)).document.nodes[target.id]!.name).toBe(target.name);
    expect(await t.services.files.readDocument(fileId)).toBeUndefined();
    const versions = (await ctx.owner.post("/api/q/list_versions", { fileId })).json();
    expect(versions[0].label).toBe("Wiederhergestellt aus v1");

    expect((await ctx.owner.post(`/api/files/${fileId}/versions/5/restore`)).statusCode).toBe(400);
    expect((await t.app.inject({ method: "POST", url: `/api/files/${fileId}/versions/1/restore` })).statusCode).toBe(401);
  }, 120_000);

  it("speichert automatische Stände nach Ruhezeit und rendert Ebenen früherer Versionen", async () => {
    const ydoc = new Y.Doc();
    await pull(ydoc);
    const doc = fromYDoc(ydoc);
    const target = Object.values(doc.nodes).find((n) => n.type === "frame" && doc.nodes[n.parentId ?? ""]?.type === "page")!;
    const v0 = (await t.services.files.get(fileId))!.version;
    // nichts geändert → nichts fällig
    expect(await t.services.autosave.run({ idleMs: 0, maxMs: 0 })).toBe(0);

    const sent: Uint8Array[] = [];
    ydoc.on("update", (u: Uint8Array, o: unknown) => { if (o !== "remote") sent.push(u); });
    setNodeFields(ydoc, target.id, { name: "Automatisch gesichert" });
    await ctx.owner.post(`/api/files/${fileId}/sync`, { update: encodeUpdate(Y.mergeUpdates(sent)) });
    // frisch geändert: noch nicht fällig
    expect(await t.services.autosave.run({ idleMs: 60_000, maxMs: 3_600_000 })).toBe(0);
    expect(await t.services.autosave.run({ idleMs: 0, maxMs: 3_600_000 })).toBe(1);
    expect(await t.services.autosave.run({ idleMs: 0, maxMs: 0 })).toBe(0);

    const versions = (await ctx.owner.req("GET", `/api/files/${fileId}/versions`)).json() as { number: number; auto: boolean; createdBy: { id: string } | null }[];
    expect(versions[0]).toMatchObject({ number: v0 + 1, auto: true, createdBy: { id: ctx.ownerId } });
    expect(versions.slice(1).every((v) => !v.auto)).toBe(true);
    const h = await pull(new Y.Doc());
    expect([h["x-moqli-base-version"], h["x-moqli-changed"]]).toEqual([String(v0 + 1), "0"]);

    // Bild derselben Ebene in alter und neuer Version
    const old = await ctx.owner.req("GET", `/api/files/${fileId}/versions/1/render.png?node=${encodeURIComponent(target.id)}&scale=0.25`);
    expect(old.statusCode).toBe(200);
    expect(old.headers["content-type"]).toBe("image/png");
    const cur = await ctx.owner.req("GET", `/api/files/${fileId}/versions/${v0 + 1}/render.png?node=${encodeURIComponent(target.id)}&scale=0.25`);
    expect(cur.statusCode).toBe(200);
    expect((await ctx.owner.req("GET", `/api/files/${fileId}/versions/1/render.png?node=gibtsnicht`)).statusCode).toBe(404);
    expect((await ctx.owner.req("GET", `/api/files/${fileId}/versions/99/render.png?node=${encodeURIComponent(target.id)}`)).statusCode).toBe(404);
  }, 120_000);

  it("braucht Schreibrechte", async () => {
    expect((await t.app.inject({ method: "POST", url: `/api/files/${fileId}/versions/live`, payload: {} })).statusCode).toBe(401);
  });
});
