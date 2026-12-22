import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc, type MoqliDocument } from "@moqli/model";
import { buildSketchFixture } from "../../../packages/io-formats/test/sketch-fixture.ts";
import { buildPenpotFixture } from "../../../packages/io-formats/test/penpot-fixture.ts";
import { multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

describe("Import aus Sketch", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("Mein Entwurf.sketch", buildSketchFixture());
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    expect(r.statusCode).toBe(201);
    file = r.json()[0].id;
  }, 120_000);
  afterAll(async () => { await t.close(); });

  it("legt die Datei mit Herkunft, Seiten und Bericht an", async () => {
    const meta = (await ctx.owner.get(`/api/files/${file}`)).json();
    expect(meta).toMatchObject({ name: "Mein Entwurf", source: { format: "sketch", originalName: "Mein Entwurf.sketch", figVersion: 150 }, stats: { pages: 2, images: 1 } });
    expect(meta.pages.map((p: { name: string }) => p.name)).toEqual(["Start", "Symbole"]);
    const report = (await ctx.owner.get(`/api/files/${file}/report`)).json();
    expect(report.source.kind).toBe("sketch");
    expect(report.warnings).toEqual([]);
  });

  it("setzt Texte und Text-Overrides mit den Schriften der Organisation", async () => {
    const r = await t.app.inject({ method: "GET", url: `/api/files/${file}/document`, headers: { cookie: ctx.owner.cookie } });
    expect(r.statusCode).toBe(200);
    const raw = r.rawPayload;
    const doc = JSON.parse((raw[0] === 0x1f ? gunzipSync(raw) : raw).toString("utf8")) as MoqliDocument;
    const title = Object.values(doc.nodes).find((n) => n.name === "Titel")!;
    expect(title.derived?.text?.glyphs.length).toBe(9);
    expect(title.size.x).toBeGreaterThan(80);
    const inst = Object.values(doc.nodes).find((n) => n.name === "Button breit")!;
    const label = inst.derived!.instance!.find((d) => d.path[0] === "BTN-LABEL")!;
    expect(label.props.derived?.text?.glyphs.length).toBe(13);
    expect(label.props.size!.x).toBe(200);
  });

  it("liefert Bilder, Vorschau, Live-Bearbeitung und Versionen", async () => {
    const d = await t.services.docs.load(file);
    const hash = Object.keys(d.document.assets)[0]!;
    expect(d.images.get(hash)?.length).toBeGreaterThan(0);
    const img = await t.app.inject({ method: "GET", url: `/api/files/${file}/assets/${hash}`, headers: { cookie: ctx.owner.cookie } });
    expect(img.statusCode).toBe(200);
    expect((await t.app.inject({ method: "GET", url: `/api/files/${file}/thumbnail.png`, headers: { cookie: ctx.owner.cookie } })).statusCode).toBe(200);

    const live = fromYDoc((await t.services.live.snapshot(file)).ydoc);
    expect(Object.values(live.nodes).find((n) => n.name === "Karte")?.type).toBe("rectangle");
    const v = await ctx.owner.post(`/api/files/${file}/versions/live`, { label: "Nach Import" });
    expect(v.statusCode).toBe(201);
    const after = await t.services.docs.load(file);
    expect(after.meta.version).toBe(2);
    expect(after.meta.source.format).toBe("sketch");
    expect(after.images.get(hash)?.length).toBeGreaterThan(0);
    // frühere Version lässt sich laden (mit Bildern)
    const v1 = await t.services.docs.loadVersion(file, 1);
    expect(v1.images.get(hash)?.length).toBeGreaterThan(0);
  });

  it("weitergeben als .moqli und wieder einlesen", async () => {
    const exp = await t.app.inject({ method: "GET", url: `/api/files/${file}/export`, headers: { cookie: ctx.owner.cookie } });
    expect(exp.statusCode).toBe(200);
    const body = multipartBody("Kopie.moqli", exp.rawPayload);
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    expect(r.statusCode).toBe(201);
    const copy = await t.services.docs.load(r.json()[0].id);
    expect(copy.meta.source.format).toBe("sketch");
    expect(Object.values(copy.document.nodes).some((n) => n.name === "Button breit")).toBe(true);
    expect(copy.images.size).toBe(1);
  });

  it(".moqli nimmt die Exportsperre für Betrachtende mit", async () => {
    expect((await ctx.owner.patch(`/api/files/${file}`, { viewerExport: false })).statusCode).toBe(200);
    try {
      const exp = await t.app.inject({ method: "GET", url: `/api/files/${file}/export`, headers: { cookie: ctx.owner.cookie } });
      const body = multipartBody("Gesperrt.moqli", exp.rawPayload);
      const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
      expect(r.statusCode).toBe(201);
      expect((await ctx.owner.get(`/api/files/${r.json()[0].id}`)).json()).toMatchObject({ viewerExport: false });
    } finally { await ctx.owner.patch(`/api/files/${file}`, { viewerExport: true }); }
  });

  it("exportiert für das Figma-Plugin", async () => {
    const r = await t.app.inject({ method: "GET", url: `/api/files/${file}/export/figma`, headers: { cookie: ctx.owner.cookie } });
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-disposition"]).toMatch(/moqli-figma\.json/);
    const b = r.json();
    expect(b).toMatchObject({ format: "moqli-figma-import", name: "Mein Entwurf" });
    expect(b.pages).toHaveLength(2);
    expect(Object.keys(b.images)).toHaveLength(1);
    const page = (await t.services.docs.load(file)).meta.pages[0]!.id;
    const one = await t.app.inject({ method: "GET", url: `/api/files/${file}/export/figma?page=${page}`, headers: { cookie: ctx.owner.cookie } });
    // Seite „Start“ allein: die Komponente liegt auf „Symbole“ → Instanz wird ausgeschrieben
    expect(one.json().pages.map((p: { name: string }) => p.name)).toEqual(["Start"]);
    expect(JSON.stringify(one.json().pages[0])).not.toMatch(/"INSTANCE"/);
    expect((await t.app.inject({ method: "GET", url: `/api/files/${file}/export/figma?page=gibtsnicht`, headers: { cookie: ctx.owner.cookie } })).statusCode).toBe(404);
  });

  it("lehnt unbekannte Formate ab", async () => {
    const body = multipartBody("kaputt.sketch", new Uint8Array([1, 2, 3, 4]));
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    expect(r.statusCode).toBe(422);
    expect(r.json().error ?? r.json().message).toMatch(/nicht erkannt/);
  });
});

describe("Import aus Penpot", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;

  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); }, 120_000);
  afterAll(async () => { await t.close(); });

  it("importiert Seiten, Texte und Bilder", async () => {
    const body = multipartBody("Entwurf.penpot", buildPenpotFixture());
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    expect(r.statusCode).toBe(201);
    const d = await t.services.docs.load(r.json()[0].id);
    expect(d.meta).toMatchObject({ name: "Entwurf", source: { format: "penpot" }, stats: { pages: 2, images: 1 } });
    const text = Object.values(d.document.nodes).find((n) => n.name === "Überschrift")!;
    expect(text.derived?.text?.glyphs.length).toBe(19); // ohne Leerzeichen und Umbruch
    expect(d.images.size).toBe(1);
  });
});
