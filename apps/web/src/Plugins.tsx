/**
 * Plugins im Editor: der Rahmen des laufenden Plugins (schwebendes Fenster, solange das Plugin eine Oberfläche
 * zeigt, sonst unsichtbar) und der Dialog zum Starten und Verwalten.
 */
import { useEffect, useRef, useState } from "react";
import { Badge, Button, Spinner, Tooltip } from "@fluentui/react-components";
import { ArrowUploadRegular, DeleteRegular, DismissRegular, PlayRegular, PuzzlePieceRegular } from "@fluentui/react-icons";
import { PLUGIN_PERMISSIONS, type PluginManifest } from "@moqli/model";
import { api } from "./api.ts";
import type { PluginRun, PluginUiState } from "./pluginhost.ts";
import { readPluginFiles, removeLocalPlugin, saveLocalPlugin, type InstalledPlugin } from "./pluginstore.ts";
import { confirmAction, Modal, notify } from "./ui.tsx";

/** Rahmen des laufenden Plugins */
export function PluginFrame({ run, ui, onStop }: { run: PluginRun; ui: PluginUiState; onStop(): void }) {
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({ x: Math.max(16, window.innerWidth - ui.width - 340), y: 72 }));
  const drag = useRef<{ dx: number; dy: number } | undefined>(undefined);
  return (
    <div className={`plugin-window${ui.visible ? "" : " hidden"}`} role={ui.visible ? "dialog" : undefined} aria-label={ui.visible ? `Plugin ${ui.title}` : undefined}
      style={ui.visible ? { left: pos.x, top: pos.y, width: ui.width } : undefined}>
      {ui.visible && (
        <div className="plugin-title"
          onPointerDown={(e) => { if ((e.target as HTMLElement).closest("button")) return; drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { const d = drag.current; if (d) setPos({ x: Math.max(0, Math.min(window.innerWidth - 120, e.clientX - d.dx)), y: Math.max(0, Math.min(window.innerHeight - 40, e.clientY - d.dy)) }); }}
          onPointerUp={() => { drag.current = undefined; }}>
          <PuzzlePieceRegular />
          <span className="plugin-name" title={run.manifest.name}>{ui.title}</span>
          <Tooltip content="Plugin beenden" relationship="label"><Button size="small" appearance="subtle" icon={<DismissRegular />} onClick={onStop} /></Tooltip>
        </div>
      )}
      <iframe key={run.html.length + run.manifest.id} srcDoc={run.html} sandbox="allow-scripts" title={`Plugin ${run.manifest.name}`}
        style={ui.visible ? { height: ui.height } : undefined} onLoad={(e) => run.attach(e.currentTarget)} />
    </div>
  );
}

function Rights({ m }: { m: PluginManifest }) {
  return (
    <span className="plugin-rights">
      {!m.permissions?.length && <Badge size="small" appearance="tint" color="informative">nur lesen</Badge>}
      {m.permissions?.map((p) => <Badge key={p} size="small" appearance="tint" color={p === "write" ? "warning" : "informative"}>{PLUGIN_PERMISSIONS[p]}</Badge>)}
      {m.network?.length ? <Tooltip content={m.network.join(", ")} relationship="description"><Badge size="small" appearance="tint" color="danger">Netzwerk: {m.network.map((o) => new URL(o).host).join(", ")}</Badge></Tooltip> : null}
    </span>
  );
}

export function PluginsDialog({ orgId, isAdmin, plugins, running, onRun, onChanged, onClose }: {
  orgId: string | undefined; isAdmin: boolean; plugins: InstalledPlugin[]; running?: string | undefined;
  onRun(p: InstalledPlugin, command?: string): void; onChanged(): void; onClose(): void;
}) {
  const devInput = useRef<HTMLInputElement>(null);
  const orgInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string>();
  useEffect(() => () => setBusy(undefined), []);

  const loadDev = async (files: File[]) => {
    if (!files.length) return;
    try {
      const src = await readPluginFiles(files);
      saveLocalPlugin(src);
      notify(`Entwicklungs-Plugin „${src.manifest.name}“ geladen`, "success");
      onChanged();
    } catch (e) { notify((e as Error).message, "error"); }
  };
  const install = async (files: File[]) => {
    if (!files.length || !orgId) return;
    setBusy("install");
    try {
      const src = await readPluginFiles(files);
      const net = src.manifest.network?.length ? ` Es darf Daten an ${src.manifest.network.join(", ")} senden.` : "";
      const write = src.manifest.permissions?.includes("write") ? " Es darf Dateien ändern." : "";
      if (!await confirmAction({ title: `„${src.manifest.name}“ für alle in der Organisation installieren?`, body: `${write}${net} Installiere nur Plugins, deren Code du geprüft hast.`.trim(), confirm: "Installieren" })) return;
      await api.installPlugin(orgId, src.manifest, src.code);
      notify(`„${src.manifest.name}“ ist für die Organisation installiert`, "success");
      onChanged();
    } catch (e) { notify((e as Error).message, "error"); } finally { setBusy(undefined); }
  };
  const remove = async (p: InstalledPlugin) => {
    if (p.origin === "local") { removeLocalPlugin(p.manifest.id); onChanged(); return; }
    if (!orgId || !p.serverId) return;
    if (!await confirmAction({ title: `„${p.manifest.name}“ für alle in der Organisation entfernen?`, confirm: "Entfernen", danger: true })) return;
    setBusy(p.key);
    try { await api.removePlugin(orgId, p.serverId); onChanged(); } catch (e) { notify((e as Error).message, "error"); } finally { setBusy(undefined); }
  };

  const groups: [string, InstalledPlugin[]][] = [["Organisation", plugins.filter((p) => p.origin === "org")], ["Entwicklung (nur dieser Browser)", plugins.filter((p) => p.origin === "local")]];
  return (
    <Modal title="Plugins" onClose={onClose} wide>
      {groups.map(([title, list]) => (
        <section key={title} className="plugin-group">
          <h3>{title}</h3>
          {!list.length && <p className="hint">{title === "Organisation" ? "Noch keine Plugins installiert." : "Lade ein eigenes Plugin aus manifest.json und JavaScript-Datei."}</p>}
          {list.map((p) => (
            <div key={p.key} className="plugin-row">
              <div className="plugin-info">
                <strong>{p.manifest.name}</strong>{p.manifest.version && <span className="hint"> {p.manifest.version}</span>}
                {running === p.key && <> <Badge size="small" appearance="filled" color="success">läuft</Badge></>}
                {p.manifest.description && <div className="hint">{p.manifest.description}</div>}
                <Rights m={p.manifest} />
              </div>
              <div className="plugin-actions">
                {p.manifest.menu?.length
                  ? p.manifest.menu.map((m) => <Button key={m.command} size="small" icon={<PlayRegular />} onClick={() => onRun(p, m.command)}>{m.name}</Button>)
                  : <Button size="small" appearance="primary" icon={<PlayRegular />} onClick={() => onRun(p)}>Starten</Button>}
                {(p.origin === "local" || isAdmin) && <Tooltip content={p.origin === "local" ? "Aus diesem Browser entfernen" : "Für die Organisation entfernen"} relationship="label">
                  <Button size="small" appearance="subtle" icon={busy === p.key ? <Spinner size="extra-tiny" /> : <DeleteRegular />} disabled={!!busy} onClick={() => void remove(p)} />
                </Tooltip>}
              </div>
            </div>
          ))}
        </section>
      ))}
      <input ref={devInput} type="file" multiple accept=".json,.js,.mjs" hidden onChange={(e) => { void loadDev([...(e.target.files ?? [])]); e.target.value = ""; }} />
      <input ref={orgInput} type="file" multiple accept=".json,.js,.mjs" hidden onChange={(e) => { void install([...(e.target.files ?? [])]); e.target.value = ""; }} />
      <div className="plugin-load">
        <Button icon={<ArrowUploadRegular />} onClick={() => devInput.current?.click()}>Entwicklungs-Plugin laden …</Button>
        {isAdmin && orgId && <Button icon={busy === "install" ? <Spinner size="extra-tiny" /> : <ArrowUploadRegular />} disabled={!!busy} onClick={() => orgInput.current?.click()}>Für die Organisation installieren …</Button>}
      </div>
      <p className="hint">
        Plugins laufen abgeschottet in einem eigenen Rahmen: ohne Anmeldung, ohne Zugriff auf Moqli und nur mit den Netzwerkzielen aus ihrem Manifest.
        Sie lesen die Datei und ändern sie – mit dem Recht „write“ – über dieselben Befehle wie MCP; jede Änderung ist ein Rückgängig-Schritt.
        Neu laden: Datei erneut wählen. Schnittstelle: <code>docs/12-plugins.md</code>.
      </p>
    </Modal>
  );
}
