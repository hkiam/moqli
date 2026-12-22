/** Eventloop-Wächter: Blockaden ab der Schwelle mit den laufenden Anfragen (samt MCP-Werkzeug) ins Log */
import Fastify, { type FastifyBaseLogger } from "fastify";
import { describe, expect, it } from "vitest";
import { watchLoopLag } from "../src/looplag.ts";

describe("Eventloop-Wächter", () => {
  it("meldet eine Blockade mit der verursachenden Anfrage und dem MCP-Werkzeug", async () => {
    const app = Fastify();
    const warns: { obj: { lagMs: number; running: { method: string; url: string; tool?: string; ms: number }[] }; msg: string }[] = [];
    const log = { warn: (obj: never, msg: string) => warns.push({ obj, msg }) } as unknown as FastifyBaseLogger;
    watchLoopLag(app, log, { thresholdMs: 150, intervalMs: 20 });
    app.post("/mcp", async () => { const end = performance.now() + 400; while (performance.now() < end) { /* rechnet am Stück */ } return { ok: true }; });
    app.get("/klein", async () => ({ ok: true }));
    await app.ready();
    // Taktgeber einmal laufen lassen, dann blockieren
    await new Promise((r) => setTimeout(r, 60));
    const r = await app.inject({ method: "POST", url: "/mcp", payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "merge_branch", arguments: {} } } });
    expect(r.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 60));
    const w = warns.find((x) => x.obj.lagMs >= 150);
    expect(w, JSON.stringify(warns)).toBeDefined();
    expect(w!.msg).toBe("Eventloop blockiert");
    expect(w!.obj.running[0]).toMatchObject({ method: "POST", url: "/mcp", tool: "merge_branch" });
    // ohne Blockade keine Meldung; erledigte Anfragen stehen nicht mehr in der Liste
    warns.length = 0;
    await app.inject({ method: "GET", url: "/klein" });
    await new Promise((r) => setTimeout(r, 100));
    expect(warns).toEqual([]);
    await app.close();
  });
});
