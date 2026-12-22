/**
 * Moqli für VS Code: Frames und Komponenten „Bereit für Entwicklung“ als Baum, Änderungen seit dem Status,
 * Annotationen, Code erzeugen, Status setzen und Code verknüpfen – über den MCP-Server von Moqli (dieselben
 * Werkzeuge wie für KI-Agenten). Zugriffstoken liegt im Geheimnisspeicher von VS Code.
 */
"use strict";
const vscode = require("vscode");
const m = require("./moqli.js");

const TOKEN_KEY = "moqli.token";

/** @param {vscode.ExtensionContext} context */
function activate(context) {
  const state = {
    /** @type {import("./moqli.js").DevItem[]} */ items: [],
    /** @type {import("./moqli.js").Filter} */ filter: context.globalState.get("moqli.filter", "ready"),
    /** @type {string | undefined} */ error: undefined,
  };
  const changed = new vscode.EventEmitter();
  const cfg = () => vscode.workspace.getConfiguration("moqli");
  const baseUrl = () => String(cfg().get("serverUrl", "http://localhost:5173"));

  async function client(ask = true) {
    let token = await context.secrets.get(TOKEN_KEY);
    if (!token && ask) token = await promptToken();
    if (!token) throw new m.MoqliError("Kein Zugriffstoken – „Moqli: Zugriffstoken setzen“");
    return new m.MoqliClient({ baseUrl: baseUrl(), token });
  }
  async function promptToken() {
    const t = await vscode.window.showInputBox({
      title: "Moqli-Zugriffstoken", prompt: "In Moqli unter Konto → Zugriffstokens anlegen (Bereich mindestens „lesen“, für Status und Code-Links „schreiben“).",
      password: true, ignoreFocusOut: true, placeHolder: "mqk_…",
    });
    if (t) await context.secrets.store(TOKEN_KEY, t.trim());
    return t?.trim();
  }

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = "moqli.devItems.focus";
  context.subscriptions.push(status);

  async function refresh(ask = false) {
    try {
      state.items = await (await client(ask)).devItems("all");
      state.error = undefined;
    } catch (e) {
      state.items = [];
      state.error = /** @type {Error} */ (e).message;
    }
    const c = m.counts(state.items);
    status.text = `$(symbol-color) ${c.ready}${c.changed ? ` $(warning) ${c.changed}` : ""}`;
    status.tooltip = `Moqli: ${c.ready} bereit für Entwicklung${c.changed ? `, ${c.changed} seit dem Status geändert` : ""}`;
    if (state.error) { status.text = "$(symbol-color) –"; status.tooltip = `Moqli: ${state.error}`; }
    status.show();
    changed.fire(undefined);
  }

  /** @type {vscode.TreeDataProvider<any>} */
  const provider = {
    onDidChangeTreeData: changed.event,
    getChildren(el) {
      if (state.error && !el) return [{ kind: "message", text: state.error }];
      if (!el) {
        const groups = m.groupByFile(state.items, state.filter);
        if (!groups.length) return [{ kind: "message", text: state.filter === "ready" ? "Nichts bereit für die Entwicklung" : "Keine Einträge" }];
        return groups.map((g) => ({ kind: "file", ...g }));
      }
      if (el.kind === "file") return el.items.map((/** @type {any} */ i) => ({ kind: "item", item: i }));
      return [];
    },
    getTreeItem(el) {
      if (el.kind === "message") {
        const t = new vscode.TreeItem(el.text);
        t.iconPath = new vscode.ThemeIcon(state.error ? "warning" : "info");
        if (state.error) t.command = { command: "moqli.setToken", title: "Zugriffstoken setzen" };
        return t;
      }
      if (el.kind === "file") {
        const t = new vscode.TreeItem(el.fileName, vscode.TreeItemCollapsibleState.Expanded);
        t.description = el.project ?? "";
        t.iconPath = new vscode.ThemeIcon("file-media");
        t.contextValue = "file";
        return t;
      }
      /** @type {import("./moqli.js").DevItem} */
      const i = el.item;
      const t = new vscode.TreeItem(i.name);
      t.description = m.describe(i);
      t.iconPath = new vscode.ThemeIcon(
        i.changedSince ? "warning" : i.status === "done" ? "pass" : i.status === "in_progress" ? "sync" : "circle-large-outline",
        new vscode.ThemeColor(i.changedSince ? "list.warningForeground" : i.status === "done" ? "testing.iconPassed" : "charts.blue"));
      const md = new vscode.MarkdownString(`**${i.name}** · ${i.fileName}${i.pageName ? ` · ${i.pageName}` : ""}\n\n${m.describe(i)}${i.note ? `\n\n> ${i.note.replace(/\n/g, "\n> ")}` : ""}`);
      t.tooltip = md;
      t.contextValue = `item${i.code?.path || i.code?.url ? "-linked" : ""}`;
      t.command = { command: "moqli.showDetails", title: "Details", arguments: [el] };
      return t;
    },
  };
  const view = vscode.window.createTreeView("moqli.devItems", { treeDataProvider: provider, showCollapseAll: true });
  const setTitle = () => { view.description = m.FILTERS.find(([f]) => f === state.filter)?.[1] ?? ""; };
  setTitle();
  context.subscriptions.push(view);

  /** @param {any} el */
  const itemOf = (el) => /** @type {import("./moqli.js").DevItem | undefined} */ (el?.item ?? (view.selection[0]?.item));
  /** @param {() => Promise<unknown>} fn */
  const guard = (fn) => async () => { try { await fn(); } catch (e) { void vscode.window.showErrorMessage(`Moqli: ${/** @type {Error} */ (e).message}`); } };
  /** @param {string} id @param {(el: any) => Promise<unknown>} fn */
  const cmd = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, (el) => guard(() => fn(el))()));

  cmd("moqli.setToken", async () => { if (await promptToken()) await refresh(); });
  cmd("moqli.clearToken", async () => { await context.secrets.delete(TOKEN_KEY); await refresh(); });
  cmd("moqli.refresh", () => refresh(true));
  cmd("moqli.filter", async () => {
    const pick = await vscode.window.showQuickPick(m.FILTERS.map(([f, label]) => ({ label, f, description: f === state.filter ? "aktiv" : "" })), { title: "Moqli: Anzeigen" });
    if (!pick) return;
    state.filter = pick.f;
    await context.globalState.update("moqli.filter", pick.f);
    setTitle();
    changed.fire(undefined);
  });

  cmd("moqli.openInBrowser", async (el) => {
    const i = itemOf(el); if (!i) return;
    await vscode.env.openExternal(vscode.Uri.parse(m.viewerUrl(baseUrl(), i)));
  });

  cmd("moqli.showDetails", async (el) => {
    const i = itemOf(el); if (!i) return;
    const c = await client();
    const [changes, annotations, requirements] = await Promise.all([
      i.changedSince && i.statusVersion ? c.callTool("get_changes", { fileId: i.fileId, from: i.statusVersion }).then((r) => r.json) : Promise.resolve(undefined),
      c.callTool("list_annotations", { fileId: i.fileId, nodeId: i.nodeId }).then((r) => r.json ?? []).catch(() => []),
      c.callTool("list_requirements", { fileId: i.fileId, nodeId: i.nodeId }).then((r) => r.json?.requirements ?? []).catch(() => []),
    ]);
    const doc = await vscode.workspace.openTextDocument({ language: "markdown", content: m.report(i, changes, annotations, m.viewerUrl(baseUrl(), i), requirements) });
    await vscode.commands.executeCommand("markdown.showPreview", doc.uri).then(undefined, () => vscode.window.showTextDocument(doc, { preview: true }));
  });

  cmd("moqli.generateCode", async (el) => {
    const i = itemOf(el); if (!i) return;
    const styling = await vscode.window.showQuickPick([
      { label: "Tailwind", value: "tailwind" }, { label: "CSS-Module", value: "css" },
    ], { title: `Code für „${i.name}“ – Styling` });
    if (!styling) return;
    const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Moqli: Code für „${i.name}“ …` },
      async () => (await client()).callTool("generate_code", { fileId: i.fileId, nodeId: i.nodeId, styling: styling.value }));
    const doc = await vscode.workspace.openTextDocument({ language: "typescriptreact", content: r.text });
    await vscode.window.showTextDocument(doc);
  });

  cmd("moqli.setStatus", async (el) => {
    const i = itemOf(el); if (!i) return;
    const pick = await vscode.window.showQuickPick([
      ...(/** @type {const} */ (["ready", "in_progress", "done"])).map((s) => ({ label: m.STATUS_LABEL[s], value: s, description: s === i.status ? (i.changedSince ? "erneut bestätigen" : "aktuell") : "" })),
      { label: "Status entfernen", value: "none", description: "" },
    ], { title: `Status für „${i.name}“` });
    if (!pick) return;
    const note = pick.value === "done" ? await vscode.window.showInputBox({ title: "Notiz (optional)", prompt: "z. B. Link zum Pull Request", value: i.note ?? "" }) : undefined;
    await (await client()).callTool("set_dev_status", { fileId: i.fileId, nodeId: i.nodeId, status: pick.value, ...(note !== undefined && note !== "" ? { note } : {}) });
    await refresh();
  });

  cmd("moqli.linkActiveFile", async (el) => {
    const i = itemOf(el); if (!i) return;
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.isUntitled) throw new m.MoqliError("Erst die Datei mit der Komponente öffnen");
    const folder = vscode.workspace.getWorkspaceFolder(editor.document.uri);
    const path = folder ? m.relativePath(folder.uri.fsPath, editor.document.uri.fsPath) : editor.document.uri.fsPath;
    const component = await vscode.window.showInputBox({ title: `„${i.name}“ verknüpfen mit ${path}`, prompt: "Exportierter Komponentenname", value: i.code?.component ?? m.componentFromPath(path) });
    if (component === undefined) return;
    const repo = String(cfg().get("repository", "")) || i.code?.repo;
    await (await client()).callTool("link_code", { fileId: i.fileId, nodeId: i.nodeId, path, ...(component ? { component } : {}), ...(repo ? { repo } : {}), ...(i.code?.url ? { url: i.code.url } : {}) });
    void vscode.window.showInformationMessage(`Moqli: „${i.name}“ ist mit ${path} verknüpft.`);
    await refresh();
  });

  cmd("moqli.openCode", async (el) => {
    const i = itemOf(el); if (!i) return;
    if (i.code?.path) {
      const found = await vscode.workspace.findFiles(`**/${i.code.path.replace(/^\.?\//, "")}`, "**/node_modules/**", 2);
      if (found[0]) { await vscode.window.showTextDocument(found[0]); return; }
    }
    if (i.code?.url) { await vscode.env.openExternal(vscode.Uri.parse(i.code.url)); return; }
    throw new m.MoqliError(i.code?.path ? `${i.code.path} ist nicht im Arbeitsbereich` : "Keine Code-Verknüpfung");
  });

  // ---- Inspect (Welle 14.2): Ebene aus dem Baum oder per Link – Maße, Stile, Code, Assets ----
  /** @type {vscode.WebviewPanel | undefined} */
  let inspectPanel;
  /** @type {{ fileId: string; nodeId: string; data: import("./moqli.js").Inspection } | undefined} */
  let inspected;

  /** @param {{ name: string; format: "svg" | "png"; scale: number }} f @param {string} fileId @param {string} nodeId */
  async function assetBytes(f, fileId, nodeId) {
    const r = await (await client()).callTool("export_asset", { fileId, nodeId, format: f.format, scale: f.scale });
    if (f.format === "svg") return new TextEncoder().encode(r.text);
    const img = r.images[0];
    if (!img) throw new m.MoqliError("Kein Bild erhalten");
    return Buffer.from(img.data, "base64");
  }
  const assetFolder = () => {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    const sub = String(cfg().get("assetFolder", "assets")).replace(/^\/+|\/+$/g, "");
    return root ? (sub ? vscode.Uri.joinPath(root, ...sub.split("/")) : root) : undefined;
  };

  /** @param {any} msg */
  async function onInspectMessage(msg) {
    if (!inspected) return;
    const { fileId, data } = inspected;
    if (msg.type === "copy") { await vscode.env.clipboard.writeText(String(msg.text ?? "")); void vscode.window.setStatusBarMessage("Moqli: kopiert", 2000); return; }
    if (msg.type === "open") { await vscode.env.openExternal(vscode.Uri.parse(m.viewerUrl(baseUrl(), inspected))); return; }
    if (msg.type === "download") {
      const a = data.assets[Number(msg.index)];
      if (!a) return;
      const files = m.assetDownloads(a);
      const folder = assetFolder();
      for (const f of files) {
        const target = await vscode.window.showSaveDialog({ title: `„${a.name}“ speichern`, ...(folder ? { defaultUri: vscode.Uri.joinPath(folder, f.name) } : {}), filters: { [f.format.toUpperCase()]: [f.format] } });
        if (!target) return;
        await vscode.workspace.fs.writeFile(target, await assetBytes(f, fileId, a.nodeId));
      }
      void vscode.window.showInformationMessage(`Moqli: „${a.name}“ gespeichert.`);
      return;
    }
    if (msg.type === "downloadAll") {
      const picked = await vscode.window.showOpenDialog({ title: "Ordner für die Assets", canSelectFolders: true, canSelectFiles: false, canSelectMany: false, ...(assetFolder() ? { defaultUri: assetFolder() } : {}), openLabel: "Hier speichern" });
      const dir = picked?.[0];
      if (!dir) return;
      const jobs = data.assets.flatMap((a) => m.assetDownloads(a).map((f) => ({ a, f })));
      const used = new Set();
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Moqli: Assets", cancellable: true }, async (progress, token) => {
        for (const [i, { a, f }] of jobs.entries()) {
          if (token.isCancellationRequested) break;
          progress.report({ message: `${i + 1} von ${jobs.length} · ${a.name}`, increment: 100 / jobs.length });
          let name = f.name;
          for (let k = 2; used.has(name); k++) name = f.name.replace(/(\.[a-z]+)$/, ` ${k}$1`);
          used.add(name);
          await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(dir, name), await assetBytes(f, fileId, a.nodeId));
        }
      });
      void vscode.window.showInformationMessage(`Moqli: ${jobs.length} Dateien gespeichert.`);
    }
  }

  cmd("moqli.inspect", async (el) => {
    let target = el?.item ? { fileId: el.item.fileId, nodeId: el.item.nodeId } : undefined;
    if (!target) {
      const clip = await vscode.env.clipboard.readText().catch(() => "");
      const value = await vscode.window.showInputBox({
        title: "Moqli: Ebene untersuchen", prompt: "Link zur Ebene einfügen (in Moqli: Rechtsklick → Kopieren als → Link zur Ebene, oder die Adresszeile mit ?node=…)",
        value: m.parseMoqliLink(clip) ? clip.trim() : "", placeHolder: `${baseUrl()}/file/…?node=…`, ignoreFocusOut: true,
        validateInput: (v) => (m.parseMoqliLink(v) ? undefined : "Kein Moqli-Link mit ?node=…"),
      });
      if (!value) return;
      target = m.parseMoqliLink(value);
    }
    if (!target) return;
    const t = target;
    const c = await client();
    const [info, shot] = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Moqli: Ebene laden …" }, () => Promise.all([
      c.callTool("inspect_node", t).then((r) => /** @type {import("./moqli.js").Inspection} */ (r.json)),
      // Vorschau nur für Ebenen außerhalb von Instanzen (der Renderer braucht eine Knoten-ID)
      t.nodeId.includes(";") ? Promise.resolve(undefined) : c.callTool("get_screenshot", { fileId: t.fileId, nodeId: t.nodeId, scale: 2 }).then((r) => r.images[0]).catch(() => undefined),
    ]));
    if (!info) throw new m.MoqliError("Keine Daten zur Ebene");
    inspected = { ...t, data: info };
    if (!inspectPanel) {
      inspectPanel = vscode.window.createWebviewPanel("moqli.inspect", "Moqli", vscode.ViewColumn.Beside, { enableScripts: true, retainContextWhenHidden: true });
      inspectPanel.iconPath = vscode.Uri.joinPath(context.extensionUri, "media", "moqli.svg");
      inspectPanel.onDidDispose(() => { inspectPanel = undefined; inspected = undefined; });
      inspectPanel.webview.onDidReceiveMessage((msg) => guard(() => onInspectMessage(msg))());
    } else inspectPanel.reveal(undefined, true);
    inspectPanel.title = `Moqli: ${info.node.name}`;
    const nonce = Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
    inspectPanel.webview.html = m.inspectHtml(info, { nonce, cspSource: inspectPanel.webview.cspSource, viewerUrl: m.viewerUrl(baseUrl(), t), ...(shot ? { image: `data:${shot.mimeType};base64,${shot.data}` } : {}) });
  });

  // Regelmäßig aktualisieren (Standard 5 Minuten, 0 = aus)
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const schedule = () => {
    if (timer) clearInterval(timer);
    const min = Number(cfg().get("refreshMinutes", 5));
    if (min > 0) timer = setInterval(() => void refresh(), min * 60_000);
  };
  schedule();
  context.subscriptions.push({ dispose: () => timer && clearInterval(timer) });
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration("moqli.serverUrl")) void refresh();
    if (e.affectsConfiguration("moqli.refreshMinutes")) schedule();
  }));
  void refresh();
}

function deactivate() {}

module.exports = { activate, deactivate };
