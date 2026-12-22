import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node, type Op, type PluginManifest } from "@moqli/model";
import { bootstrapScript, handlePluginCall, pluginDocument, type PluginBridge, type PluginCallContext, type PluginUiState } from "../src/pluginhost.ts";

const node = (id: string, parentId: string | null, type: Node["type"], name: string, extra: Partial<Node> = {}): Node => ({
  id, parentId, type, name, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal", transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
} as Node);

function setup(manifest: Partial<PluginManifest> = {}, editable = true) {
  let doc: MoqliDocument = {
    modelVersion: 1, name: "T", rootId: "0", paths: {}, assets: {}, variables: {}, variableCollections: {},
    nodes: { "0": node("0", null, "document", "T"), p: node("p", "0", "page", "Seite"), a: node("a", "p", "frame", "A"), b: node("b", "a", "text", "B") },
  };
  const log: string[] = [];
  let selection = ["a"];
  let ui: Partial<PluginUiState> = {};
  const bridge: PluginBridge = {
    doc: () => doc, children: () => buildChildIndex(doc), pageId: () => "p", selection: () => selection, editable: () => editable,
    apply: async (ops: Op[]) => { log.push(`apply ${ops.length}`); return { neu: "x1" }; },
    writeNodes: (ch) => { for (const [id, f] of Object.entries(ch)) doc = { ...doc, nodes: { ...doc.nodes, [id]: { ...doc.nodes[id]!, ...f } as Node } }; },
    select: (ids) => { selection = ids; log.push(`select ${ids.join(",")}`); },
    focus: (ids) => log.push(`focus ${ids.join(",")}`),
    setPage: (id) => log.push(`page ${id}`),
    notify: (m, e) => log.push(`${e ? "error" : "info"} ${m}`),
    exportNode: async (_id, format) => new TextEncoder().encode(format),
  };
  const ctx: PluginCallContext = { manifest: { id: "a.b", name: "Test", api: 1, ...manifest }, bridge, ui: (p) => { ui = { ...ui, ...p }; }, close: (m) => log.push(`close ${m ?? ""}`) };
  return { ctx, log, ui: () => ui };
}

describe("Plugin-Aufrufe", () => {
  it("liest Auswahl, Ebenen, Seiten und sucht", async () => {
    const { ctx } = setup();
    expect(await handlePluginCall(ctx, "selection.get")).toMatchObject([{ id: "a", name: "A", children: ["b"] }]);
    expect(await handlePluginCall(ctx, "nodes.get", { ids: ["b", "fehlt"] })).toMatchObject([{ id: "b" }, null]);
    expect(await handlePluginCall(ctx, "pages.list")).toMatchObject([{ id: "p", type: "page" }]);
    expect(await handlePluginCall(ctx, "nodes.find", { query: { type: "text" } })).toMatchObject([{ id: "b" }]);
    expect(await handlePluginCall(ctx, "page.current")).toMatchObject({ id: "p" });
  });

  it("Schreiben nur mit Recht und im Bearbeitungsmodus", async () => {
    await expect(handlePluginCall(setup().ctx, "apply", { ops: [{ op: "delete", id: "b" }] })).rejects.toThrow(/kein Recht „write“/);
    await expect(handlePluginCall(setup({ permissions: ["write"] }, false).ctx, "apply", { ops: [{ op: "delete", id: "b" }] })).rejects.toThrow(/nicht im Bearbeitungsmodus/);
    const { ctx, log } = setup({ permissions: ["write"] });
    expect(await handlePluginCall(ctx, "apply", { ops: [{ op: "delete", id: "b" }] })).toEqual({ refs: { neu: "x1" } });
    await expect(handlePluginCall(ctx, "apply", { ops: [] })).rejects.toThrow(/nicht leere Liste/);
    await handlePluginCall(ctx, "pluginData.set", { id: "a", key: "k", value: "v" });
    expect(await handlePluginCall(ctx, "pluginData.get", { id: "a", key: "k" })).toBe("v");
    expect(await handlePluginCall(ctx, "selection.get")).toMatchObject([{ pluginData: { k: "v" } }]);
    expect(log).toEqual(["apply 1"]);
  });

  it("Export nur mit Recht; Oberfläche, Meldungen, Auswahl", async () => {
    await expect(handlePluginCall(setup().ctx, "export", { id: "a" })).rejects.toThrow(/kein Recht „export“/);
    const { ctx, log, ui } = setup({ permissions: ["export"] });
    expect(new TextDecoder().decode(await handlePluginCall(ctx, "export", { id: "a", format: "svg" }) as Uint8Array)).toBe("svg");
    await handlePluginCall(ctx, "ui.show", { title: "Hallo", width: 5000, height: 10 });
    expect(ui()).toEqual({ visible: true, title: "Hallo", width: 1200, height: 60 });
    await handlePluginCall(ctx, "notify", { message: "fertig" });
    await handlePluginCall(ctx, "selection.set", { ids: ["b", "gibtsnicht"] });
    await expect(handlePluginCall(ctx, "selection.set", { ids: "a" })).rejects.toThrow(/Liste von IDs/);
    await expect(handlePluginCall(ctx, "gibt.es.nicht")).rejects.toThrow(/Unbekannte Funktion/);
    expect(log).toEqual(["info Test: fertig", "select b"]);
  });
});

describe("Plugin-Rahmen", () => {
  it("Dokument mit CSP, ohne vorzeitiges Skriptende", () => {
    const html = pluginDocument({ manifest: { id: "a.b", name: "T", api: 1 }, code: "const s = '</script><b>';" }, "go");
    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain("connect-src 'none'");
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    expect(html).toContain('"command":"go"');
  });

  it("Schnittstelle im Rahmen spricht über den Port mit dem Editor", async () => {
    const { ctx } = setup({ permissions: ["write"] });
    const listeners: ((e: unknown) => void)[] = [];
    const sandbox: Record<string, unknown> = { addEventListener: (t: string, fn: (e: unknown) => void) => { if (t === "message") listeners.push(fn); }, removeEventListener: () => {}, console };
    sandbox["globalThis"] = sandbox;
    runInNewContext(bootstrapScript(ctx.manifest, "go"), sandbox);
    const moqli = sandbox["moqli"] as { command: string; getSelection(): Promise<{ id: string }[]>; apply(ops: unknown[]): Promise<unknown>; getNode(id: string): Promise<unknown>; on(e: string, fn: (d: unknown) => void): void };
    expect(moqli.command).toBe("go");
    // Aufruf vor der Verbindung wartet in der Schlange
    const early = moqli.getSelection();
    const ch = new MessageChannel();
    ch.port1.onmessage = async (e) => {
      const d = e.data as { id: number; method: string; params: Record<string, unknown> };
      try { ch.port1.postMessage({ id: d.id, result: await handlePluginCall(ctx, d.method, d.params) }); } catch (err) { ch.port1.postMessage({ id: d.id, error: (err as Error).message }); }
    };
    listeners[0]!({ data: { type: "moqli-plugin:init" }, ports: [ch.port2] });
    expect((await early).map((n) => n.id)).toEqual(["a"]);
    expect(await moqli.apply([{ op: "delete", id: "b" }])).toEqual({ refs: { neu: "x1" } });
    expect(await moqli.getNode("fehlt")).toBeNull();
    const seen: unknown[] = [];
    moqli.on("selectionchange", (d) => seen.push(d));
    ch.port1.postMessage({ event: "selectionchange", data: ["b"] });
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toEqual([["b"]]);
    ch.port1.close();
  });
});
