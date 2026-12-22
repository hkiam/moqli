import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { multipartBody, setup, testApp, type TestApp } from "../../server/test/helpers.ts";

const m = createRequire(import.meta.url)("../src/moqli.js") as typeof import("../src/moqli.js");
type DevItem = import("../src/moqli.js").DevItem;

const item = (o: Partial<DevItem>): DevItem => ({
  fileId: "f1", nodeId: "1:1", name: "Start", type: "frame", pageName: "Seite", fileName: "App", status: "ready", statusVersion: 1, currentVersion: 1,
  changedSince: false, code: null, note: null, updatedAt: "2026-11-18T10:00:00Z", updatedBy: null, ...o,
});

describe("Moqli für VS Code – Hilfsfunktionen", () => {
  it("gruppiert nach Datei, Geändertes zuerst, filtert nach Status", () => {
    const items = [
      item({ nodeId: "a", name: "Zeta", status: "ready" }),
      item({ nodeId: "b", name: "Alpha", status: "done", changedSince: true }),
      item({ nodeId: "c", name: "Mitte", status: "in_progress" }),
      item({ fileId: "f2", fileName: "Admin", nodeId: "d", name: "Liste", status: "ready" }),
      item({ nodeId: "e", name: "Ohne", status: null, code: { path: "x.tsx" } }),
    ];
    const all = m.groupByFile(items, "all");
    expect(all.map((g) => g.fileName)).toEqual(["Admin", "App"]);
    expect(all[1]!.items.map((i) => i.name)).toEqual(["Alpha", "Zeta", "Mitte"]);
    expect(m.groupByFile(items, "ready").flatMap((g) => g.items.map((i) => i.nodeId))).toEqual(["d", "a"]);
    expect(m.groupByFile(items, "changed").flatMap((g) => g.items.map((i) => i.nodeId))).toEqual(["b"]);
    expect(m.counts(items)).toEqual({ ready: 2, changed: 1 });
    expect(m.describe(items[1]!)).toBe("Umgesetzt · geändert seit v1");
  });

  it("Pfade, Komponentennamen, Viewer-Link", () => {
    expect(m.relativePath("/repo/", "/repo/src/Button.tsx")).toBe("src/Button.tsx");
    expect(m.relativePath("C:\\repo", "C:\\repo\\src\\a.tsx")).toBe("src/a.tsx");
    expect(m.componentFromPath("src/components/Button.tsx")).toBe("Button");
    expect(m.componentFromPath("src/button-group/index.tsx")).toBe("ButtonGroup");
    expect(m.componentFromPath("src/Card.stories.tsx")).toBe("Card");
    expect(m.viewerUrl("https://moqli.example/", { fileId: "f", nodeId: "1:2" })).toBe("https://moqli.example/file/f?node=1%3A2&panel=dev");
  });

  it("liest JSON- und Ereignisstrom-Antworten", () => {
    expect(m.parseRpc('{"jsonrpc":"2.0","id":3,"result":{"content":[]}}', 3).result).toEqual({ content: [] });
    expect(m.parseRpc('event: message\ndata: {"jsonrpc":"2.0","id":7,"result":{"ok":1}}\n\n', 7).result).toEqual({ ok: 1 });
  });

  it("Bericht mit Änderungen und Annotationen", () => {
    const i = item({ status: "done", changedSince: true, statusVersion: 2, currentVersion: 4, note: "PR #12", code: { component: "Start", path: "src/Start.tsx" } });
    const md = m.report(i, {
      from: 2, to: 4,
      frames: [{ id: "1:1", name: "Start", status: "changed", aspects: ["style", "text"], added: 1, removed: 0, changed: 3 }],
      components: [{ id: "9:9", name: "Button", status: "changed", aspects: ["style"], usedInFrames: ["1:1"] }],
      variables: [],
    }, [
      { kind: "note", name: "Titel", text: "Schrift wie Überschrift 1", properties: { fontSize: "32" }, by: "Ida" },
      { kind: "measure", name: "Titel", measureTo: { name: "Liste" }, values: [{ axis: "y", value: 24 }] },
    ], "https://x/file/f1", [{ title: "Anmeldung", story: "Als Nutzerin …", status: "in_progress", criteria: [{ text: "Fehlermeldung", done: true }], issues: [{ system: "jira", key: "DES-5", url: "https://j/browse/DES-5", state: "In Arbeit" }] }]);
    expect(md).toContain("### Anmeldung (in Arbeit)");
    expect(md).toContain("- [x] Fehlermeldung");
    expect(md).toContain("Tickets: [DES-5](https://j/browse/DES-5) (In Arbeit)");
    expect(md).toContain("**Status:** Umgesetzt (seit Version 2, aktuell 4)");
    expect(md).toContain("`Start` · `src/Start.tsx`");
    expect(md).toContain("- **Start**: Stil, Text");
    expect(md).toContain("- Komponente **Button**: Stil");
    expect(md).toContain("- **Titel**: Schrift wie Überschrift 1 _(Ida)_");
    expect(md).toContain("  - fontSize: `32`");
    expect(md).toContain("↔ **Liste**: y 24 px");
  });
});

describe("Moqli für VS Code – Inspect (Welle 14.2)", () => {
  it("liest Links zur Ebene", () => {
    expect(m.parseMoqliLink("https://moqli.firma.de/file/0b6f3c1e-1111-2222-3333-444455556666?node=12%3A34&panel=dev"))
      .toEqual({ fileId: "0b6f3c1e-1111-2222-3333-444455556666", nodeId: "12:34" });
    expect(m.parseMoqliLink("http://localhost:5173/file/abc/?node=70:78;59:5042")).toEqual({ fileId: "abc", nodeId: "70:78;59:5042" });
    expect(m.parseMoqliLink("http://x/file/abc?node-id=3-4")).toEqual({ fileId: "abc", nodeId: "3:4" });
    expect(m.parseMoqliLink("0b6f3c1e-1111-2222-3333-444455556666 5:6")).toEqual({ fileId: "0b6f3c1e-1111-2222-3333-444455556666", nodeId: "5:6" });
    expect(m.parseMoqliLink("http://x/file/abc")).toBeUndefined();
    expect(m.parseMoqliLink("irgendwas")).toBeUndefined();
  });

  it("benennt Asset-Dateien und rechnet Formate auf SVG/PNG um", () => {
    expect(m.assetFileName("Icons/Star", "svg")).toBe("Icons_Star.svg");
    expect(m.assetDownloads({ kind: "export", nodeId: "1:2", name: "Logo", width: 100, height: 50, formats: [
      { format: "svg", scale: 1, suffix: "" }, { format: "png", scale: 2, suffix: "@2x" }, { format: "jpg", width: 50, suffix: "-klein" },
    ] })).toEqual([
      { name: "Logo.svg", format: "svg", scale: 1 }, { name: "Logo@2x.png", format: "png", scale: 2 }, { name: "Logo-klein.png", format: "png", scale: 0.5 },
    ]);
  });

  it("baut die Inspect-Ansicht mit Maßen, CSS, Code und Assets", () => {
    const html = m.inspectHtml({
      file: { id: "f", name: "App" }, node: { id: "1:2", name: "Button <Primär>", type: "instance", page: { id: "p", name: "Seite" } },
      size: { width: 120, height: 40.5 }, position: { x: 8, y: 16, pageX: 108, pageY: 216 }, css: "width: 120px;",
      codeConnect: [{ lang: "react", label: "React", component: "Button", connected: true, code: "<Button />" }, { lang: "swiftui", label: "SwiftUI", component: "Button", connected: false, code: "Button()" }],
      assets: [{ kind: "icon", nodeId: "1:3", name: "Stern", width: 24, height: 24, formats: [{ format: "svg", scale: 1, suffix: "" }] }],
    }, { nonce: "abc", cspSource: "vscode-resource:", viewerUrl: "http://x/file/f?node=1%3A2", image: "data:image/png;base64,AAAA" });
    expect(html).toContain("Button &lt;Primär&gt;");
    expect(html).toContain("<td>Höhe</td><td>40,5 px</td>");
    expect(html).toContain("<td>X auf der Seite</td><td>108 px</td>");
    expect(html).toContain("&lt;Button /&gt;");
    expect(html).toContain("SwiftUI (Vorschlag)");
    expect(html).toContain('data-asset="0"');
    expect(html).toContain("script-src 'nonce-abc'");
    expect(html).toContain('<img src="data:image/png;base64,AAAA"');
  });
});

const figs = realFigFiles();
const pick = figs.find((f) => f.includes("HR Dashboard")) ?? figs[0];

describe.skipIf(!pick)("Moqli für VS Code – über den MCP-Server", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId: string;
  let token: string;
  let readOnly: string;
  /** fetch über app.inject – derselbe Weg wie über das Netz */
  const fetchVia = (async (url: string, init: RequestInit) => {
    const r = await t.app.inject({ method: init.method as "POST", url: new URL(url).pathname, headers: init.headers as Record<string, string>, payload: init.body as string });
    return new Response(r.body, { status: r.statusCode, headers: { "content-type": String(r.headers["content-type"] ?? "") } });
  }) as unknown as typeof fetch;

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("App.fig", readFileSync(pick!));
    fileId = (await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload })).json()[0].id;
    token = (await ctx.owner.post("/api/me/tokens", { name: "VS Code", scopes: ["read", "write"] })).json().token;
    readOnly = (await ctx.owner.post("/api/me/tokens", { name: "lesen", scopes: ["read"] })).json().token;
  }, 120_000);
  afterAll(async () => { await t.close(); });

  it("listet, setzt Status, verknüpft Code und erzeugt Code", async () => {
    const c = new m.MoqliClient({ baseUrl: "http://moqli.test/", token, fetch: fetchVia });
    expect(await c.devItems("ready")).toEqual([]);
    const files = (await c.callTool("list_files", {})).json as { id: string; pages?: unknown }[];
    expect(files.map((f) => f.id)).toContain(fileId);
    const outline = (await c.callTool("get_file_outline", { fileId, depth: 1 })).json;
    const frame = ((outline.pages ?? outline)[0]?.children?.find((x: { type: string }) => x.type === "frame")
      ?? (await c.callTool("search_nodes", { fileId, query: "", type: "frame", limit: 1 })).json[0]) as { id: string; name: string };

    await c.callTool("set_dev_status", { fileId, nodeId: frame.id, status: "ready" });
    const ready = await c.devItems("ready");
    expect(ready).toEqual([expect.objectContaining({ fileId, nodeId: frame.id, name: frame.name, status: "ready", fileName: expect.any(String), project: expect.any(String) })]);
    expect(m.groupByFile(ready, "ready")[0]!.items).toHaveLength(1);

    await c.callTool("link_code", { fileId, nodeId: frame.id, path: "src/Start.tsx", component: "Start", repo: "github.com/firma/app" });
    const linked = (await c.devItems("all")).find((i) => i.nodeId === frame.id)!;
    expect(linked.code).toMatchObject({ path: "src/Start.tsx", component: "Start" });

    const code = await c.callTool("generate_code", { fileId, nodeId: frame.id, styling: "tailwind" });
    expect(code.text).toMatch(/export (default )?function/);
    const ann = await c.callTool("list_annotations", { fileId, nodeId: frame.id });
    expect(Array.isArray(ann.json)).toBe(true);

    // Inspect (Welle 14.2): Maße, CSS, Assets; Assets als SVG bzw. PNG
    const insp = (await c.callTool("inspect_node", { fileId, nodeId: frame.id })).json;
    expect(insp).toMatchObject({ node: { id: frame.id, name: frame.name }, size: { width: expect.any(Number) }, css: expect.any(String) });
    expect(Array.isArray(insp.assets)).toBe(true);
    const html = m.inspectHtml(insp, { nonce: "n", cspSource: "x", viewerUrl: "http://x" });
    expect(html).toContain("Stile (CSS)");
    const svg = await c.callTool("export_asset", { fileId, nodeId: frame.id, format: "svg" });
    expect(svg.text).toMatch(/^<svg/);
    const png = await c.callTool("export_asset", { fileId, nodeId: frame.id, format: "png", scale: 0.25 });
    expect(png.images[0]?.mimeType).toBe("image/png");

    // Nur-Lesen-Token darf nicht schreiben, falsches Token gar nichts
    const ro = new m.MoqliClient({ baseUrl: "http://moqli.test", token: readOnly, fetch: fetchVia });
    await expect(ro.callTool("set_dev_status", { fileId, nodeId: frame.id, status: "done" })).rejects.toThrow(/Lesen/i);
    const bad = new m.MoqliClient({ baseUrl: "http://moqli.test", token: "mqk_falsch", fetch: fetchVia });
    await expect(bad.devItems()).rejects.toMatchObject({ status: 401 });
  }, 120_000);
});
