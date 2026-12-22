/**
 * Tastaturkürzel ansehen und ändern: jede Zeile ein Befehl mit seinen Belegungen; „+“ nimmt ein neues Kürzel auf,
 * „×“ entfernt eines, ↺ stellt den Standard wieder her. Gespeichert wird je Konto (gilt auf allen Geräten).
 */
import { useEffect, useMemo, useState } from "react";
import { Button, Input, Select, Tooltip } from "@fluentui/react-components";
import { AddRegular, ArrowResetRegular, DismissRegular, Search16Regular } from "@fluentui/react-icons";
import { api } from "./api.ts";
import { setEditorPrefs, useEditorPrefs } from "./editorprefs.ts";
import { isKeyboardLayoutPref, KEYBOARD_LAYOUTS } from "./keyboardlayout.ts";
import { autoLabel, useDetectedLayout } from "./keyboardlayoutsync.ts";
import { navigate } from "./router.ts";
import { useSession } from "./session.tsx";
import {
  bindingFromEvent, bindingsOf, COMMANDS, conflictsOf, formatBinding, setShortcutOverrides, shortcutOverrides, useShortcutVersion, type CommandInfo,
} from "./shortcuts.ts";
import { Modal, notify } from "./ui.tsx";

/** Tastaturlayout (Welle 17.5): Satzzeichen-Kürzel zeigen und erkennen die Taste dieses Layouts; je Browser gespeichert */
function KeyboardLayoutSelect() {
  const pref = useEditorPrefs().keyboardLayout;
  const detected = useDetectedLayout();
  return (
    <label className="shortcuts-layout">
      <span>Tastaturlayout</span>
      <Select size="small" value={pref} aria-label="Tastaturlayout" onChange={(_, d) => { if (isKeyboardLayoutPref(d.value)) setEditorPrefs({ keyboardLayout: d.value }); }}>
        <option value="auto">{autoLabel(detected)}</option>
        {KEYBOARD_LAYOUTS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
      </Select>
    </label>
  );
}

export function ShortcutsEditor({ editable = true }: { editable?: boolean }) {
  const shortcutVersion = useShortcutVersion();
  const session = useSession();
  const [filter, setFilter] = useState("");
  const [recording, setRecording] = useState<string>();
  const loggedIn = !!session.me.user;

  const save = async (next: Record<string, string[]>) => {
    const prev = shortcutOverrides();
    setShortcutOverrides(next);
    try { await api.setShortcuts(next); await session.reload(); }
    catch (e) { setShortcutOverrides(prev); notify((e as Error).message, "error"); }
  };
  const setFor = (c: CommandInfo, list: string[]) => {
    const next = { ...shortcutOverrides() };
    if (JSON.stringify(list) === JSON.stringify(c.keys)) delete next[c.id]; else next[c.id] = list;
    void save(next);
  };

  // Aufnahme: nächster Tastendruck wird die neue Belegung (Esc bricht ab)
  useEffect(() => {
    if (!recording) return;
    const c = COMMANDS.find((x) => x.id === recording)!;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) { setRecording(undefined); return; }
      const b = bindingFromEvent(e);
      if (!b) return;
      setRecording(undefined);
      const list = bindingsOf(c.id);
      if (list.some((x) => formatBinding(x) === formatBinding(b))) return;
      const clash = conflictsOf(c.id, b);
      if (clash.length) notify(`${formatBinding(b)} ist auch bei „${clash.map((x) => x.label).join("“, „")}“ belegt – der erste passende Befehl gewinnt. Entferne es dort, wenn es nur hier gelten soll.`, "info");
      setFor(c, [...list, b]);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording]); // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = COMMANDS.filter((c) => !q || c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q) || bindingsOf(c.id).some((b) => formatBinding(b).toLowerCase().includes(q)));
    const map = new Map<string, CommandInfo[]>();
    for (const c of list) map.set(c.group, [...(map.get(c.group) ?? []), c]);
    return [...map];
  }, [filter, recording, shortcutOverrides(), shortcutVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const changed = Object.keys(shortcutOverrides()).length;
  const canEdit = editable && loggedIn;
  return (
    <div className="shortcuts">
      <div className="shortcuts-head">
        <Input size="small" contentBefore={<Search16Regular />} placeholder="Befehl oder Taste suchen …" value={filter} onChange={(_, d) => setFilter(d.value)} aria-label="Kürzel suchen" />
        <KeyboardLayoutSelect />
        {canEdit && changed > 0 && <Button size="small" icon={<ArrowResetRegular />} onClick={() => void save({})}>Alle zurücksetzen ({changed})</Button>}
      </div>
      {groups.map(([g, list]) => (
        <section key={g}>
          <h3>{g}</h3>
          <ul>
            {list.map((c) => {
              const keys = bindingsOf(c.id);
              const own = !!shortcutOverrides()[c.id];
              // mit Tastaturlayout können zwei Belegungen dieselbe Taste zeigen (deutsch „=“ und „+“ → „+“): einmal zeigen
              const label = (b: string) => formatBinding(b, own);
              const shown = keys.filter((b, i) => keys.findIndex((x) => label(x) === label(b)) === i);
              return (
                <li key={c.id} className={own ? "own" : undefined}>
                  <span className="label">{c.label}</span>
                  <span className="keys">
                    {shown.map((b) => (
                      <kbd key={b}>{label(b)}{canEdit && !c.fixed && <button aria-label={`${label(b)} entfernen`} onClick={() => setFor(c, keys.filter((x) => label(x) !== label(b)))}><DismissRegular /></button>}</kbd>
                    ))}
                    {!keys.length && <span className="muted">–</span>}
                    {recording === c.id && <kbd className="recording">Taste drücken … (Esc bricht ab)</kbd>}
                    {canEdit && !c.fixed && recording !== c.id && keys.length < 4 && (
                      <Tooltip content="Kürzel hinzufügen" relationship="label"><Button size="small" appearance="subtle" icon={<AddRegular />} onClick={() => setRecording(c.id)} /></Tooltip>
                    )}
                    {canEdit && own && <Tooltip content="Standard wiederherstellen" relationship="label"><Button size="small" appearance="subtle" icon={<ArrowResetRegular />} onClick={() => setFor(c, c.keys)} /></Tooltip>}
                    {c.fixed && <span className="muted small">System</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Übersicht im Editor (⌘/) – Änderungen gleich hier oder in den Einstellungen */
export function ShortcutsDialog({ onClose }: { onClose(): void }) {
  return (
    <Modal title="Tastaturkürzel" onClose={onClose} wide>
      <ShortcutsEditor />
      <div className="buttons">
        <Button appearance="subtle" onClick={() => { onClose(); navigate("/settings#kuerzel"); }}>In den Einstellungen öffnen</Button>
        <Button appearance="primary" onClick={onClose}>Fertig</Button>
      </div>
    </Modal>
  );
}
