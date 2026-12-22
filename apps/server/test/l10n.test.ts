import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, fromYDoc, type MoqliDocument } from "@moqli/model";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { mcp, multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const figs = realFigFiles();
const pick = figs.find((f) => f.includes("HR Dashboard")) ?? figs[0];

describe.skipIf(!pick)("Lokalisierung über REST, MCP und Dateien", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;
  const liveDoc = async (): Promise<MoqliDocument> => fromYDoc((await t.services.live.snapshot(file)).ydoc);

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("App.fig", readFileSync(pick!));
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    file = r.json()[0].id;
  }, 120_000);
  afterAll(async () => { await t.close(); });

  it("Sprachen, Schlüssel, Übersetzungsdateien und Prüfung je Sprache", async () => {
    const q = (name: string, input: Record<string, unknown>) => ctx.owner.post(`/api/q/${name}`, { fileId: file, ...input });
    // Frame mit mehreren Texten außerhalb von Instanzen
    const d0 = await liveDoc();
    const kids = buildChildIndex(d0);
    const memo = new Map<string, number>();
    const count = (id: string): number => {
      let c = memo.get(id);
      if (c === undefined) memo.set(id, (c = (kids.get(id) ?? []).reduce((s, n) => s + (n.type === "text" ? 1 : 0) + (n.type === "instance" ? 0 : count(n.id)), 0)));
      return c;
    };
    // kleiner Frame mit einigen Texten (schneller Platz-Check)
    const frame = Object.values(d0.nodes).filter((n) => n.type === "frame" && d0.nodes[n.parentId ?? ""]?.type === "page" && count(n.id) >= 3).sort((a, b) => count(a.id) - count(b.id))[0]!;
    expect(count(frame.id)).toBeGreaterThan(2);

    // Sprachen anlegen: erste wird Quellsprache
    const langs = (await q("set_languages", { add: [{ code: "en" }, { code: "de" }, { code: "ar" }] })).json();
    expect(langs.languages.map((l: { code: string; source?: boolean }) => [l.code, !!l.source])).toEqual([["en", true], ["ar", false], ["de", false]]);
    expect((await q("set_languages", { add: [{ code: "xx_!" }] })).statusCode).toBe(400);

    // Schlüssel vorschlagen, dann setzen
    const proposed = (await q("assign_text_keys", { nodeId: frame.id })).json();
    expect(proposed.applied).toBe(false);
    expect(proposed.proposals.length).toBeGreaterThan(2);
    const applied = (await q("assign_text_keys", { nodeId: frame.id, apply: true })).json();
    expect(applied.applied).toBe(true);
    expect((await q("assign_text_keys", { nodeId: frame.id })).json().proposals).toEqual([]);
    const keys: string[] = proposed.proposals.map((p: { key: string }) => p.key);

    // Quellsprache als Datei (flach, verschachtelt, XLIFF)
    const en = await ctx.owner.get(`/api/files/${file}/i18n/en`);
    expect(en.headers["content-type"]).toMatch(/json/);
    const source = en.json() as Record<string, string>;
    for (const k of keys) expect(source[k]).toBeTypeOf("string");
    expect(JSON.stringify((await ctx.owner.get(`/api/files/${file}/i18n/en?format=nested`)).json())).toContain(keys[0]!.split(".").at(-1)!);

    // Übersetzung als Datei übernehmen (wie aus dem Repo/der Übersetzungsplattform): ein ICU-Fehler wird abgelehnt
    const de: Record<string, string> = Object.fromEntries(keys.map((k) => [k, `${source[k]} – auf Deutsch deutlich länger als vorher gedacht`]));
    de[keys[1]!] = "{n, plural, one {# Eintrag}}"; // „other“ fehlt
    const put = await t.app.inject({ method: "PUT", url: `/api/files/${file}/i18n/de?dryRun=1`, headers: { cookie: ctx.owner.cookie, "content-type": "application/json" }, payload: JSON.stringify(de) });
    expect(put.json()).toMatchObject({ dryRun: true, added: keys.length - 1 });
    expect((await liveDoc()).translations).toBeUndefined();
    const real = await t.app.inject({ method: "PUT", url: `/api/files/${file}/i18n/de`, headers: { cookie: ctx.owner.cookie, "content-type": "application/json" }, payload: JSON.stringify(de) });
    expect(real.json().problems[0]).toMatchObject({ key: keys[1], severity: "error" });
    expect((await liveDoc()).translations![keys[0]!]!["de"]).toBe(de[keys[0]!]);
    // Quellsprache lässt sich nicht überschreiben
    expect((await q("set_translations", { lang: "en", messages: { [keys[0]!]: "x" } })).statusCode).toBe(400);

    // XLIFF hin und zurück (Arabisch)
    const xlf = (await ctx.owner.get(`/api/files/${file}/i18n/ar?format=xliff`)).body;
    expect(xlf).toContain(`source-language="en"`);
    expect(xlf).toContain(`target-language="ar"`);
    const filled = xlf.replace(/(<source>([\s\S]*?)<\/source>)/, `$1\n        <target>نص عربي</target>`);
    const ar = await t.app.inject({ method: "PUT", url: `/api/files/${file}/i18n/ar`, headers: { cookie: ctx.owner.cookie, "content-type": "application/x-xliff+xml" }, payload: filled });
    expect(ar.json()).toMatchObject({ lang: "ar", added: 1 });

    // Stand je Sprache
    const stats = (await q("list_languages", {})).json();
    expect(stats.languages.find((l: { code: string }) => l.code === "de")).toMatchObject({ translated: keys.length - 1, missing: stats.keys - keys.length + 1 });
    expect(stats.languages.find((l: { code: string }) => l.code === "ar")).toMatchObject({ rtl: true, translated: 1 });

    // Prüfung mit Platz je Sprache: Deutsch länger, Arabisch gespiegelt
    const check = (await q("check_translations", { nodeId: frame.id, langs: ["en", "de", "ar"] })).json();
    expect(check.problems.some((p: { lang: string; message: string }) => p.lang === "ar" && p.message === "Übersetzung fehlt")).toBe(true);
    expect(check.frames.map((f: { lang: string }) => f.lang)).toEqual(["en", "de", "ar"]);
    expect(check.frames[0].issues).toEqual([]);
    expect(check.frames[1].translated).toBe(keys.length - 1);
    expect(check.frames[2].rtl).toBe(true);

    // MCP: Lese-Token liest, darf aber nicht schreiben
    const ro = (await ctx.owner.post("/api/me/tokens", { name: "lesen", scopes: ["read"] })).json().token as string;
    const call = async (token: string, name: string, args: unknown) => (await mcp(t.app, token, "tools/call", { name, arguments: args })).json().result;
    expect(JSON.parse((await call(ro, "get_translations", { fileId: file, lang: "de" })).content[0].text)[keys[0]!]).toBe(de[keys[0]!]);
    expect((await call(ro, "set_translations", { fileId: file, lang: "de", messages: { [keys[0]!]: "x" } })).isError).toBe(true);
  }, 120_000);
});
