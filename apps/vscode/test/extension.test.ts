/**
 * Erweiterung gegen eine nachgebaute VS-Code-API aktivieren: alle Befehle aus package.json registriert,
 * Baum aus list_dev_items, Statusleiste, Status setzen über MCP.
 */
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

function fakeVscode() {
  const commands = new Map<string, (...a: unknown[]) => unknown>();
  const emitters: { fire: (v: unknown) => void }[] = [];
  const shown: { tree?: { treeDataProvider: any }; status?: { text: string; tooltip: string } } = {};
  const quickPicks: unknown[] = [];
  class EventEmitter { listeners: ((v: unknown) => void)[] = []; event = (l: (v: unknown) => void) => { this.listeners.push(l); }; fire(v: unknown) { for (const l of this.listeners) l(v); } constructor() { emitters.push(this); } }
  class TreeItem { description?: string; iconPath?: unknown; command?: unknown; contextValue?: string; tooltip?: unknown; constructor(public label: string, public collapsibleState = 0) {} }
  const vscode = {
    EventEmitter, TreeItem,
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    StatusBarAlignment: { Left: 1, Right: 2 },
    ProgressLocation: { Notification: 15 },
    ThemeIcon: class { constructor(public id: string, public color?: unknown) {} },
    ThemeColor: class { constructor(public id: string) {} },
    MarkdownString: class { constructor(public value: string) {} },
    Uri: { parse: (s: string) => ({ toString: () => s }) },
    commands: { registerCommand: (id: string, fn: (...a: unknown[]) => unknown) => { commands.set(id, fn); return { dispose() {} }; }, executeCommand: vi.fn(async () => undefined) },
    window: {
      createStatusBarItem: () => (shown.status = { text: "", tooltip: "", show() {}, dispose() {} } as never),
      createTreeView: (_id: string, o: { treeDataProvider: unknown }) => (shown.tree = { ...o, selection: [], dispose() {} } as never),
      showQuickPick: vi.fn(async (items: { value?: string }[]) => { const want = quickPicks.shift(); return items.find((i) => i.value === want); }),
      showInputBox: vi.fn(async () => ""),
      showErrorMessage: vi.fn(), showInformationMessage: vi.fn(),
      withProgress: async (_o: unknown, fn: () => Promise<unknown>) => fn(),
      showTextDocument: vi.fn(async () => undefined),
      activeTextEditor: undefined,
    },
    workspace: {
      getConfiguration: () => ({ get: (k: string, d: unknown) => (k === "refreshMinutes" ? 0 : d) }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
      openTextDocument: vi.fn(async (o: { content: string; language: string }) => ({ uri: "untitled:1", ...o })),
      findFiles: vi.fn(async () => []), getWorkspaceFolder: () => undefined,
    },
    env: { openExternal: vi.fn(async () => true) },
  };
  return { vscode, commands, shown, quickPicks };
}

describe("VS-Code-Erweiterung aktivieren", () => {
  it("registriert die Befehle, baut den Baum und setzt den Status über MCP", async () => {
    const { vscode, commands, shown, quickPicks } = fakeVscode();
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const items = [
      { fileId: "f1", nodeId: "1:1", name: "Start", type: "frame", pageName: "Seite", fileName: "App", project: "Web", status: "ready", statusVersion: 1, currentVersion: 1, changedSince: false, code: null, note: null, updatedAt: "", updatedBy: null },
      { fileId: "f1", nodeId: "2:2", name: "Liste", type: "frame", pageName: "Seite", fileName: "App", status: "done", statusVersion: 1, currentVersion: 3, changedSince: true, code: { path: "src/Liste.tsx" }, note: null, updatedAt: "", updatedBy: null },
    ];
    globalThis.fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const msg = JSON.parse(String(init.body));
      calls.push({ name: msg.params.name, args: msg.params.arguments });
      const json = msg.params.name === "list_dev_items" ? items : { ok: true };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: JSON.stringify(json) }] } }), { headers: { "content-type": "application/json" } });
    }) as never;

    const load = (Module as unknown as { _load: (r: string, ...a: unknown[]) => unknown })._load;
    (Module as unknown as { _load: unknown })._load = (r: string, ...a: unknown[]) => (r === "vscode" ? vscode : load(r, ...a));
    try {
      const ext = require("../src/extension.js");
      const secrets = new Map([["moqli.token", "mqk_test"]]);
      const state = new Map<string, unknown>();
      ext.activate({
        subscriptions: [],
        secrets: { get: async (k: string) => secrets.get(k), store: async (k: string, v: string) => void secrets.set(k, v), delete: async (k: string) => void secrets.delete(k) },
        globalState: { get: (k: string, d: unknown) => state.get(k) ?? d, update: async (k: string, v: unknown) => void state.set(k, v) },
      });
    } finally {
      (Module as unknown as { _load: unknown })._load = load;
    }
    for (const c of manifest.contributes.commands as { command: string }[]) expect(commands.has(c.command), c.command).toBe(true);

    await vi.waitFor(() => expect(shown.status!.text).toContain("1"));
    expect(shown.status!.tooltip).toBe("Moqli: 1 bereit für Entwicklung, 1 seit dem Status geändert");

    const p = shown.tree!.treeDataProvider;
    const roots = p.getChildren(undefined);
    expect(roots).toHaveLength(1);
    expect(p.getTreeItem(roots[0]).label).toBe("App");
    // Filter „bereit“: nur Start; nach Umschalten auf „Alle“: Liste (geändert) zuerst
    expect(p.getChildren(roots[0]).map((c: { item: { name: string } }) => c.item.name)).toEqual(["Start"]);
    (vscode.window.showQuickPick as unknown as { mockImplementationOnce: (f: unknown) => void }).mockImplementationOnce(async (list: { f: string }[]) => list.find((i) => i.f === "all"));
    await commands.get("moqli.filter")!();
    const all = p.getChildren(p.getChildren(undefined)[0]);
    expect(all.map((c: { item: { name: string } }) => c.item.name)).toEqual(["Liste", "Start"]);
    const liste = p.getTreeItem(all[0]);
    expect(liste.contextValue).toBe("item-linked");
    expect(liste.description).toBe("Umgesetzt · geändert seit v1");

    // Status setzen → set_dev_status über MCP, danach neu laden
    quickPicks.length = 0; quickPicks.push("in_progress");
    await commands.get("moqli.setStatus")!(all[1]);
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
    expect(calls.find((c) => c.name === "set_dev_status")?.args).toEqual({ fileId: "f1", nodeId: "1:1", status: "in_progress" });

    await commands.get("moqli.openInBrowser")!(all[1]);
    expect(String((vscode.env.openExternal as unknown as { mock: { calls: [{ toString(): string }][] } }).mock.calls[0]![0])).toBe("http://localhost:5173/file/f1?node=1%3A1&panel=dev");
  });
});
