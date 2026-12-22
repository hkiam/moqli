/** Versionsanzeige: Stand des Servers für angemeldete Personen, Commit auch im Health-Check */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrations } from "../src/schema.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

describe("Version", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  it("liefert Commit und Schema, nur angemeldet", async () => {
    expect((await t.app.inject({ method: "GET", url: "/api/version" })).statusCode).toBe(401);
    const v = (await ctx.owner.get("/api/version")).json();
    expect(v.schema).toBe(Math.max(...migrations.map((m) => m.version)));
    expect(["build-info", "git", "unknown"]).toContain(v.source);
    expect(v.startedAt).toMatch(/^\d{4}-/);
    const h = (await t.app.inject({ method: "GET", url: "/api/health" })).json();
    expect(h.version).toBe(v.commit);
  });
});
