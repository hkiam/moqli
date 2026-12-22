/** Welle 15.3 (eigene Sitzungen und Geräte) und 15.4 (Webhook-Zustellungen: Test senden, Protokoll, erneut senden) */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { coarseIp } from "../src/auth.ts";
import { Client, PW, setup, testApp, type TestApp } from "./helpers.ts";

describe("grobe IP", () => {
  it("kürzt IPv4 auf /24 und IPv6 auf /48", () => {
    expect(coarseIp("203.0.113.42")).toBe("203.0.113.x");
    expect(coarseIp("::ffff:10.1.2.3")).toBe("10.1.2.x");
    expect(coarseIp("2001:0db8:0001:0002::5")).toBe("2001:db8:1::/48");
    expect(coarseIp("2001:db8::1")).toBe("2001:db8:0::/48");
    expect(coarseIp("::1")).toBe("::1");
  });
});

describe("Eigene Sitzungen (Welle 15.3)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(async () => { await t.close(); });

  it("listet Sitzungen mit Gerät, IP und aktueller Markierung; meldet einzelne und alle anderen ab", async () => {
    const login = (ua: string) => { const c = new Client(t.app); return c.req("POST", "/api/auth/login", { email: "owner@example.org", password: PW }, { "user-agent": ua }).then(() => c); };
    const phone = await login("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1");
    const laptop = await login("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36");

    const list = (await phone.get("/api/me/sessions")).json() as { id: string; userAgent: string; ip: string; current: boolean; lastActiveAt: string }[];
    expect(list).toHaveLength(3);
    expect(list[0]!.current).toBe(true);
    expect(list[0]!.userAgent).toContain("iPhone");
    expect(list[0]!.ip).toBe("127.0.0.x");
    expect(list.filter((s) => s.current)).toHaveLength(1);
    expect(list.every((s) => s.ip === "127.0.0.x")).toBe(true); // schon bei der Anmeldung festgehalten
    expect(list[0]!.id).toMatch(/^[0-9a-f]{24}$/);

    // einzelne Sitzung (Laptop) abmelden
    const laptopId = list.find((s) => s.userAgent?.includes("Windows"))!.id;
    expect((await phone.del(`/api/me/sessions/${laptopId}`)).statusCode).toBe(204);
    expect((await laptop.get("/api/me")).json().user).toBeFalsy();
    expect((await phone.del(`/api/me/sessions/${laptopId}`)).statusCode).toBe(404);
    expect((await phone.del("/api/me/sessions/nix")).statusCode).toBe(400);

    // fremde Sitzungen sind nicht erreichbar
    const other = await t.app.inject({ method: "POST", url: `/api/orgs/${ctx.orgId}/members`, headers: { cookie: ctx.owner.cookie }, payload: { email: "mia@example.org", name: "Mia", role: "member", password: PW } });
    expect(other.statusCode).toBe(201);
    const mia = new Client(t.app);
    await mia.post("/api/auth/login", { email: "mia@example.org", password: PW });
    const miaList = (await mia.get("/api/me/sessions")).json() as { id: string }[];
    expect(miaList).toHaveLength(1);
    expect((await phone.del(`/api/me/sessions/${miaList[0]!.id}`)).statusCode).toBe(404);

    // alle anderen abmelden: nur die aktuelle bleibt
    const r = (await phone.post("/api/me/sessions/end-others")).json();
    expect(r.ended).toBe(1);
    expect((await ctx.owner.get("/api/me")).json().user).toBeFalsy();
    expect((await phone.get("/api/me/sessions")).json()).toHaveLength(1);
    expect((await mia.get("/api/me/sessions")).json()).toHaveLength(1);
    const audit = JSON.stringify((await phone.get(`/api/orgs/${ctx.orgId}/audit`)).json());
    expect(audit).toContain("session.ended_others");
  });
});

describe("Webhook-Zustellungen (Welle 15.4)", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let reply = { status: 200, body: "ok danke" };
  const calls: { headers: Record<string, string>; body: { event: string; id: string } }[] = [];
  const api = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c)).on("end", () => {
      calls.push({ headers: req.headers as Record<string, string>, body: JSON.parse(raw) });
      res.writeHead(reply.status, { "content-type": "text/plain" }); res.end(reply.body);
    });
  });
  beforeAll(async () => {
    t = await testApp({ webhookAllowPrivate: ["127.0.0.1"] }, {});
    ctx = await setup(t.app);
    await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
  });
  afterAll(async () => { api.close(); await t.close(); });

  it("Test senden, Protokoll mit Status, Dauer und Antwortauszug, erneut senden, höchstens 20 Einträge", async () => {
    const url = `http://127.0.0.1:${(api.address() as AddressInfo).port}/hook`;
    const hook = (await ctx.owner.post(`/api/projects/${ctx.projectId}/webhooks`, { url })).json() as { id: string };

    // Test senden: Ereignis „ping“, sofortiges Ergebnis
    const test = await ctx.owner.post(`/api/webhooks/${hook.id}/test`);
    expect(test.statusCode, test.body).toBe(200);
    expect(test.json()).toMatchObject({ event: "ping", status: 200, error: null, response: "ok danke", redelivery: false });
    expect(calls.at(-1)!.headers["x-moqli-event"]).toBe("ping");
    expect(calls.at(-1)!.headers["x-moqli-signature"]).toMatch(/^sha256=/);

    // Fehlschlag mit langem Antworttext: gekürzt auf 500 Zeichen
    reply = { status: 500, body: "x".repeat(2000) };
    const failed = (await ctx.owner.post(`/api/webhooks/${hook.id}/test`)).json();
    expect(failed).toMatchObject({ status: 500, error: "HTTP 500" });
    expect(failed.response).toHaveLength(501);
    expect(failed.durationMs).toBeGreaterThanOrEqual(0);

    const list = (await ctx.owner.get(`/api/webhooks/${hook.id}/deliveries`)).json() as { id: string; status: number }[];
    expect(list.map((d) => d.status)).toEqual([500, 200]);
    expect((await ctx.owner.get(`/api/projects/${ctx.projectId}/webhooks`)).json()[0]).toMatchObject({ lastStatus: 500, lastError: "HTTP 500" });

    // erneut senden: gleicher Rumpf (gleiche Zustellungs-ID), neuer Protokolleintrag
    reply = { status: 202, body: "" };
    const before = calls.at(-1)!.body.id;
    const again = await ctx.owner.post(`/api/webhooks/${hook.id}/deliveries/${list[0]!.id}/redeliver`);
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json()).toMatchObject({ status: 202, error: null, response: null, redelivery: true });
    expect(calls.at(-1)!.body.id).toBe(before);
    expect((await ctx.owner.post(`/api/webhooks/${hook.id}/deliveries/00000000-0000-4000-8000-000000000000/redeliver`)).statusCode).toBe(404);

    // Ereignisse aus dem Betrieb landen ebenfalls im Protokoll; nie mehr als 20
    for (let i = 0; i < 22; i++) await t.services.webhooks.emit(ctx.projectId, "comment.created", { data: { i } });
    await t.services.webhooks.idle();
    const full = (await ctx.owner.get(`/api/webhooks/${hook.id}/deliveries`)).json() as { event: string }[];
    expect(full).toHaveLength(20);
    expect(full.every((d) => d.event === "comment.created")).toBe(true);
    const n = await t.services.db.one<{ n: number }>("select count(*)::int as n from webhook_deliveries where webhook_id = $1", [hook.id]);
    expect(n!.n).toBe(20);

    // nur wer das Projekt verwaltet
    const other = await t.app.inject({ method: "POST", url: `/api/orgs/${ctx.orgId}/members`, headers: { cookie: ctx.owner.cookie }, payload: { email: "max@example.org", name: "Max", role: "member", password: PW } });
    expect(other.statusCode).toBe(201);
    const max = new Client(t.app);
    await max.post("/api/auth/login", { email: "max@example.org", password: PW });
    expect((await max.get(`/api/webhooks/${hook.id}/deliveries`)).statusCode).toBe(403);
    expect((await max.post(`/api/webhooks/${hook.id}/test`)).statusCode).toBe(403);

    // Löschen des Webhooks entfernt das Protokoll
    await ctx.owner.del(`/api/webhooks/${hook.id}`);
    const gone = await t.services.db.one<{ n: number }>("select count(*)::int as n from webhook_deliveries where webhook_id = $1", [hook.id]);
    expect(gone!.n).toBe(0);
  });
});
