/** Bilder in eine Datei hochladen: Asset ablegen, im Dokument eintragen, nur Rasterbilder, nur mit Schreibrecht */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc } from "@moqli/model";
import { member, setup, testApp, type TestApp } from "./helpers.ts";

// 1×1-PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==", "base64");

describe("Bilder hochladen", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;
  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    file = (await ctx.owner.post("/api/q/create_file", { name: "Bilder", projectId: ctx.projectId })).json().id;
  });
  afterAll(async () => { await t.close(); });

  it("legt das Bild ab und trägt es als Asset ein", async () => {
    const r = await ctx.owner.req("POST", `/api/files/${file}/assets`, PNG, { "content-type": "image/png" });
    expect(r.statusCode).toBe(200);
    const { hash, mime, bytes } = r.json();
    expect(mime).toBe("image/png");
    expect(bytes).toBe(PNG.length);
    expect(hash).toMatch(/^[0-9a-f]{40}$/);
    const doc = fromYDoc((await t.services.live.snapshot(file)).ydoc);
    expect(doc.assets[hash]).toEqual({ hash, mime: "image/png", bytes: PNG.length });
    const back = await ctx.owner.get(`/api/files/${file}/assets/${hash}`);
    expect(back.statusCode).toBe(200);
    expect(Buffer.from(back.rawPayload).equals(PNG)).toBe(true);
  });

  it("lehnt andere Formate und Fremde ab", async () => {
    expect((await ctx.owner.req("POST", `/api/files/${file}/assets`, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), { "content-type": "image/svg+xml" })).statusCode).toBe(415);
    // Gast ohne Freigabe: kein Zugriff
    const guest = await member(t.app, ctx.owner, ctx.orgId, "gast@example.com", "guest");
    expect([403, 404]).toContain((await guest.client.req("POST", `/api/files/${file}/assets`, PNG, { "content-type": "image/png" })).statusCode);
  });

  it("nimmt Videos und Lottie an, lehnt kaputtes JSON ab", async () => {
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(32)]);
    const v = await ctx.owner.req("POST", `/api/files/${file}/assets`, mp4, { "content-type": "video/mp4" });
    expect(v.statusCode).toBe(200);
    expect(v.json().mime).toBe("video/mp4");
    const back = await ctx.owner.get(`/api/files/${file}/assets/${v.json().hash}`);
    expect(back.headers["content-type"]).toBe("video/mp4");
    const lottie = Buffer.from(JSON.stringify({ v: "5.7.4", fr: 30, ip: 0, op: 60, w: 100, h: 100, layers: [] }));
    const l = await ctx.owner.req("POST", `/api/files/${file}/assets`, lottie, { "content-type": "application/json" });
    expect(l.statusCode).toBe(200);
    expect(l.json().mime).toBe("application/json");
    const bad = await ctx.owner.req("POST", `/api/files/${file}/assets`, Buffer.from(JSON.stringify({ hallo: 1 })), { "content-type": "application/json" });
    expect(bad.statusCode).toBe(415);
    const doc = fromYDoc((await t.services.live.snapshot(file)).ydoc);
    expect(doc.assets[v.json().hash]?.mime).toBe("video/mp4");
  });
});
