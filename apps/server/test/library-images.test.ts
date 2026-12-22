/**
 * Bilder aus Bibliotheks-Komponenten liegen in der Bibliothek: Bildschirmfotos und Vorschauen der verwendenden Datei
 * holen sie von dort (sonst graue Flächen, z. B. das App-Symbol der Designsystem-Kopfleiste im Fach-Client).
 */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setTableEntries } from "@moqli/model";
import { setup, testApp, type TestApp } from "./helpers.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

describe("Bilder aus Bibliotheken", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const newFile = async (name: string) => (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name })).json() as { id: string; pages: { id: string }[] };

  it("fehlende Bilder der Datei kommen aus eingebundenen Bibliotheken", async () => {
    const lib = await newFile("Bibliothek");
    const app = await newFile("Anwendung");
    const hash = createHash("sha1").update(PNG).digest("hex");
    await t.services.files.writeAsset(lib.id, hash, PNG, "image/png");
    // wie nach einem Bibliotheks-Import: nur der Eintrag im Dokument, die Bytes liegen in der Bibliothek
    const p = { user: null, via: "server" } as never;
    await t.services.live.change(p, app.id, (ydoc) => setTableEntries(ydoc, "assets", { [hash]: { hash, mime: "image/png", bytes: PNG.length } }, "server"));
    expect((await t.services.docs.loadCurrent(app.id, t.services.live)).images.has(hash)).toBe(false);

    const r = await ctx.owner.post("/api/q/propose_changes", { fileId: lib.id, title: "K", apply: true, screenshot: false, ops: [{ op: "create", type: "component", parent: lib.pages[0]!.id, props: { name: "Logo", width: 20, height: 20 } }] });
    expect(r.statusCode, r.body).toBe(200);
    expect((await ctx.owner.post(`/api/files/${lib.id}/library`, {})).statusCode).toBe(200);
    expect((await ctx.owner.put(`/api/files/${app.id}/libraries/${lib.id}`, {})).statusCode).toBe(204);
    t.services.docs.evict(app.id);
    expect(Buffer.from((await t.services.docs.loadCurrent(app.id, t.services.live)).images.get(hash)!)).toEqual(PNG);
  });
});
