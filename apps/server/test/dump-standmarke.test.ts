/**
 * get_dump: Die gemerkte Eintragsliste darf nie unter einer Standmarke liegen, die neuer ist als ihr Inhalt.
 *
 * Ursache des wiederkehrenden E2E-Ausfalls T325 (Volläufe unter Last): Trifft eine Änderung ein, während get_dump den
 * Live-Stand lädt, wurde die Marke erst nach dem Laden gebildet. Die Liste mit dem älteren Inhalt lag dann unter der
 * neueren Marke; jede weitere Abfrage traf sie (und verlängerte ihre Frist), bis sich der Stand erneut änderte.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("get_dump: Standmarke und gemerkte Liste", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
  });
  afterAll(() => t.close());

  const q = async (name: string, body: Json) => {
    const r = await ctx.owner.post(`/api/q/${name}`, body);
    expect(r.statusCode, r.body).toBe(200);
    return r.json() as Json;
  };

  for (const pageDocs of [true, false]) {
    it(`Änderung während des Ladens: nächste Abfrage liefert den neuen Stand (${pageDocs ? "seitenweise" : "ein Y.Doc"})`, async () => {
      const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: `Marke ${pageDocs}` })).json() as { id: string; pages: { id: string }[] };
      const fileId = file.id;
      const refs = (await q("propose_changes", { fileId, title: "Start", apply: true, screenshot: false, ops: [
        { op: "create", ref: "s", type: "frame", parent: file.pages[0]!.id, props: { name: "Start", width: 100, height: 100 } },
      ] })).refs as Record<string, string>;
      if (pageDocs) expect((await ctx.owner.put(`/api/files/${fileId}/live/format`, { pageDocs: true })).statusCode).toBe(200);
      const names = async () => ((await q("get_dump", { fileId, limit: 5000 })).nodes as Json[]).map((n) => n.name);
      expect(await names()).toContain("Start");

      // Die Umbenennung trifft ein, nachdem der Live-Stand für get_dump gelesen ist, aber bevor die Marke gebildet wird
      const live = t.services.live as unknown as { document: (id: string, o?: object) => Promise<unknown> };
      const original = live.document.bind(live);
      let once = true;
      live.document = async (id: string, o?: object) => {
        const r = await original(id, o);
        if (once && id === fileId) {
          once = false;
          await q("propose_changes", { fileId, title: "Umbenennen", apply: true, screenshot: false, ops: [{ op: "update", id: refs.s, props: { name: "Vor dem Neustart" } }] });
        }
        return r;
      };
      try {
        await names(); // darf noch den alten Stand zeigen
        expect(once).toBe(false);
      } finally {
        live.document = original;
      }
      const now = await names();
      expect(now).toContain("Vor dem Neustart");
      expect(now).not.toContain("Start");
    });
  }
});
