import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, fromYDoc, type MoqliDocument } from "@moqli/model";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { shareId } from "../src/datafetch.ts";
import { mcp, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const figs = realFigFiles();
const pick = figs.find((f) => f.includes("HR Dashboard")) ?? figs[0];
/** 1×1-PNG */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

describe.skipIf(!pick)("Daten im Design über REST und MCP", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;
  let base = "";
  const seen: string[] = [];
  const api = createServer((req, res) => {
    const url = req.url ?? "";
    seen.push(`${req.method} ${url} ${req.headers.authorization ?? ""}`);
    const json = (v: unknown) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(v)); };
    if (url === "/kunden") return json({ total: 3, data: { items: [
      { name: "Anna", stadt: "Köln", bild: `${base}/a.png` },
      { name: "Bernd", stadt: "Bonn", bild: `${base}/a.png` },
      { name: "Clara", stadt: "Aachen", bild: `${base}/kaputt.png` },
    ] } });
    if (url === "/a.png") { res.setHeader("content-type", "image/png"); return res.end(PNG); }
    if (url === "/kaputt.png") { res.statusCode = 404; return res.end(); }
    if (url === "/weiter") { res.statusCode = 302; res.setHeader("location", "http://10.1.2.3/geheim"); return res.end(); }
    if (url === "/login/tenant/oauth2/v2.0/token" && req.method === "POST") return json({ access_token: "tok", expires_in: 3600 });
    if (req.headers.authorization !== "Bearer tok") { res.statusCode = 401; return res.end(); }
    const share = `/graph/shares/${shareId("https://contoso.sharepoint.com/:x:/s/Team/abc")}/driveItem`;
    if (url.startsWith(`${share}?`)) return json({ name: "Produkte.csv", size: 40 });
    if (url === `${share}/content`) { res.setHeader("content-type", "text/csv"); return res.end("Produkt;Preis\nTee;3,50\nKaffee;2,20\n"); }
    if (url.startsWith("/graph/sites/contoso.sharepoint.com:/sites/Team:/lists/Aufgaben/items")) {
      return json({ value: [{ fields: { "@odata.etag": "x", Title: "Prüfen", Status: "Offen", ContentType: "Element" } }, { fields: { Title: "Freigeben", Status: "Erledigt" } }] });
    }
    res.statusCode = 404; res.end();
  });
  const liveDoc = async (): Promise<MoqliDocument> => fromYDoc((await t.services.live.snapshot(file)).ydoc);

  beforeAll(async () => {
    await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    t = await testApp({ webhookAllowPrivate: ["127.0.0.1"], graph: { tenantId: "tenant", clientId: "id", clientSecret: "geheim" } }, { dataFetch: { graphBase: `${base}/graph`, loginBase: `${base}/login` } });
    ctx = await setup(t.app);
    const body = multipartBody("App.fig", readFileSync(pick!));
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    file = r.json()[0].id;
  }, 120_000);
  afterAll(async () => { await t.close(); api.close(); });

  it("REST-Quelle mit Bildern, Bindungen, Liste, Stress-Prüfung", async () => {
    const q = (name: string, input: Record<string, unknown>) => ctx.owner.post(`/api/q/${name}`, { fileId: file, ...input });
    const set = (await q("set_data_source", { name: "Kunden", url: `${base}/kunden` })).json();
    expect(set.source).toMatchObject({ name: "Kunden", kind: "rest", records: 3, images: 1, origin: { url: `${base}/kunden`, path: "data.items" } });
    expect(set.source.fields).toEqual([{ name: "name", type: "text" }, { name: "stadt", type: "text" }, { name: "bild", type: "image" }]);
    expect(set.warnings).toHaveLength(1);
    const d0 = await liveDoc();
    const src = Object.values(d0.dataSources!)[0]!;
    const hash = src.images![`${base}/a.png`]!;
    expect(d0.assets[hash]).toMatchObject({ mime: "image/png", bytes: PNG.length });
    const img = await ctx.owner.get(`/api/files/${file}/assets/${hash}`);
    expect(img.statusCode).toBe(200);
    expect(img.headers["content-type"]).toBe("image/png");

    // Text außerhalb von Listen: Vorlage mit Datensatz 1
    const kids = buildChildIndex(d0);
    const frame = Object.values(d0.nodes).find((n) => n.type === "frame" && n.autoLayout && (kids.get(n.id) ?? []).length >= 1 && (kids.get(n.id) ?? []).some((k) => k.type === "text" && k.visible))!;
    const text = (kids.get(frame.id) ?? []).find((k) => k.type === "text" && k.visible)!;
    const bound = (await q("bind_data", { nodeId: text.id, binding: { source: "Kunden", template: "{name} aus {stadt}", record: 1 } })).json();
    expect(bound.binding).toMatchObject({ source: src.id, template: "{name} aus {stadt}", record: 1 });
    expect(bound.applied.bound).toBeGreaterThanOrEqual(1);
    expect((await liveDoc()).nodes[text.id]!.text!.characters).toBe("Bernd aus Bonn");

    // Liste: der Rahmen wiederholt sein erstes Kind je Datensatz
    const before = (kids.get(frame.id) ?? []).length;
    const list = (await q("bind_data", { nodeId: frame.id, binding: { source: "Kunden", list: {} } })).json();
    expect(list.applied).toMatchObject({ lists: 1, rows: 2 });
    let d1 = await liveDoc();
    const rows = () => Object.values(d1.nodes).filter((n) => n.dataRow === frame.id).length;
    expect(rows()).toBe(2);
    expect(buildChildIndex(d1).get(frame.id)!.length).toBe(before + 2);
    // erneut einsetzen: Zeilen werden ersetzt, nicht vermehrt
    expect((await q("apply_data", {})).json()).toMatchObject({ lists: 1, rows: 2 });
    d1 = await liveDoc();
    expect(rows()).toBe(2);

    const check = (await q("check_data", { nodeId: frame.id, profiles: ["lang", "keine"] })).json();
    expect(check.profiles.map((p: { profile: string }) => p.profile)).toEqual(["daten", "lang", "keine"]);
    expect(check.issues).toEqual([]);

    // Liste lösen und Zeilen bleiben bis zum nächsten Einsetzen; fehlendes Feld wird gemeldet
    await q("bind_data", { nodeId: text.id, binding: { field: "gibtsnicht", source: "Kunden" }, apply: false });
    expect((await q("list_data_sources", {})).json().issues.map((i: { message: string }) => i.message)).toContain("Feld „gibtsnicht“ fehlt in Kunden");

    // SSRF: interne Ziele und Weiterleitungen dorthin
    expect((await q("set_data_source", { name: "X", url: "http://10.1.2.3/x" })).statusCode).toBe(400);
    const redirected = await q("set_data_source", { name: "X", url: `${base}/weiter` });
    expect(redirected.statusCode).toBe(400);
    expect(redirected.json().error ?? redirected.json().message).toMatch(/internen Netz/);
  }, 120_000);

  it("Microsoft Graph: Datei über Freigabelink und SharePoint-Liste; CSV-Inhalt; Variablen", async () => {
    const q = (name: string, input: Record<string, unknown>) => ctx.owner.post(`/api/q/${name}`, { fileId: file, ...input });
    const f = (await q("set_data_source", { name: "Produkte", graphUrl: "https://contoso.sharepoint.com/:x:/s/Team/abc", apply: false })).json();
    expect(f.source).toMatchObject({ kind: "graph", records: 2, origin: { fileName: "Produkte.csv" } });
    const l = (await q("set_data_source", { name: "Aufgaben", site: "https://contoso.sharepoint.com/sites/Team", list: "Aufgaben", apply: false })).json();
    expect(l.source.fields.map((x: { name: string }) => x.name)).toEqual(["Title", "Status"]);
    expect(seen.some((s) => s.includes("/graph/") && s.endsWith("Bearer tok"))).toBe(true);
    expect((await q("refresh_data_source", { source: "Aufgaben" })).statusCode).toBe(200);

    const csv = (await q("set_data_source", { name: "Zahlen", content: "Wert\n42\n", fileName: "z.csv", apply: false })).json();
    expect(csv.source).toMatchObject({ kind: "csv", records: 1 });
    expect((await q("refresh_data_source", { source: "Zahlen" })).statusCode).toBe(400);

    // Zahl-Variable an Daten binden
    const d = await liveDoc();
    const v = Object.values(d.variables).find((x) => x.type === "number" && !x.library);
    if (v) {
      const r = (await q("bind_data", { variableId: v.id, binding: { source: "Zahlen", field: "Wert" } })).json();
      expect(r.binding).toMatchObject({ field: "Wert" });
      expect(Object.values((await liveDoc()).variables[v.id]!.valuesByMode)).toEqual(Object.keys(v.valuesByMode).map(() => 42));
    }

    // MCP: Lese-Token sieht die Quellen, darf aber nichts ändern
    const ro = (await ctx.owner.post("/api/me/tokens", { name: "lesen", scopes: ["read"] })).json().token as string;
    const call = async (name: string, args: unknown) => (await mcp(t.app, ro, "tools/call", { name, arguments: args })).json().result;
    expect(JSON.parse((await call("list_data_sources", { fileId: file })).content[0].text).sources.length).toBeGreaterThanOrEqual(4);
    expect((await call("delete_data_source", { fileId: file, source: "Zahlen" })).isError).toBe(true);
    expect((await q("delete_data_source", { source: "Zahlen" })).json().removed).toBeTruthy();
  }, 120_000);
});
