/**
 * Aktionen (⌘K, Knopf „Aktionen“ der Werkzeugleiste; Welle 10.2 wie Figma UI3 mit Reitern „Alle“, „Assets“, „Plugins“):
 * alle gerade möglichen Editor-Befehle (wie in Menüs und Kürzeln) suchen und ausführen – dazu Auto Layout, und mit KI
 * Ebenen benennen, Texte umschreiben, kürzen, in Leichte Sprache bringen, übersetzen, Oberflächen aus den eigenen
 * Komponenten bauen, Varianten ergänzen oder eine freie Anweisung geben. „Assets“ fügt Komponenten der Datei ein,
 * „Plugins“ startet Plugins. Ein laufender KI-Auftrag lässt sich abbrechen. Im Reiter „Alle“ dazu Dateien, Projekte
 * und Personen (Server-Suche, Welle 11.1).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Spinner, Tab, TabList } from "@fluentui/react-components";
import { ArrowRightRegular, SparkleRegular } from "@fluentui/react-icons";
import { navigate } from "./router.ts";
import { useRemoteSearch } from "./SearchBox.tsx";
import { SEARCH_KIND_LABEL } from "./searchsource.ts";
import { ACTION_TABS, AI_ACTIONS, LANGUAGES, searchItems, type ActionsTab, type AiAction } from "./aiactions.ts";

export type PaletteAction =
  | { kind: "command"; id: string }
  | { kind: "autolayout" }
  | { kind: "pattern" }
  | AiAction;

interface Command {
  id: string;
  label: string;
  hint?: string;
  ai?: boolean;
  /** geht auch ohne Auswahl */
  free?: boolean;
  /** zweiter Schritt: Eingabe (Anweisung bzw. Sprache) */
  ask?: { label: string; placeholder: string; suggestions?: string[] };
  make: (input: string) => PaletteAction;
}


const COMMANDS: Command[] = [
  { id: "autolayout", label: "Auto Layout anwenden", hint: "⇧A", make: () => ({ kind: "autolayout" }) },
  { id: "pattern", label: "Muster-Bildschirm einfügen …", hint: "Vorlage", free: true, make: () => ({ kind: "pattern" }) },
  { id: "rename", label: "Ebenen benennen", ai: true, make: () => AI_ACTIONS.rename() },
  {
    id: "rewrite", label: "Texte umschreiben …", ai: true,
    ask: { label: "Wie umschreiben?", placeholder: "z. B. freundlicher, förmlicher, aktiver", suggestions: ["verständlicher", "freundlicher", "förmlicher (Sie)", "lockerer (du)", "aktiver"] },
    make: (s) => AI_ACTIONS.rewrite(s),
  },
  { id: "shorten", label: "Texte kürzen", ai: true, make: () => AI_ACTIONS.shorten() },
  { id: "easy", label: "In Leichte Sprache übertragen", ai: true, make: () => AI_ACTIONS.easy() },
  {
    id: "generate", label: "Oberfläche aus Komponenten bauen …", ai: true, free: true,
    ask: { label: "Was soll in den Frame?", placeholder: "z. B. Login mit E-Mail, Passwort und Anmelde-Button", suggestions: ["Login-Formular", "Kontaktformular", "Einstellungen mit Schaltern", "Liste mit Karten", "Bestätigungsdialog"] },
    make: (s) => ({ kind: "ai", task: "generate", prompt: s, title: `Oberfläche: ${s}` }),
  },
  {
    id: "variants", label: "Varianten erzeugen …", ai: true,
    ask: { label: "Welche Varianten?", placeholder: "z. B. Hover und Disabled", suggestions: ["Hover und Pressed", "Disabled", "Fehlerzustand", "Dunkles Design", "Größe S und L"] },
    make: (s) => ({ kind: "ai", task: "variants", prompt: s, title: `Varianten: ${s}` }),
  },
  {
    id: "translate", label: "Übersetzen …", ai: true,
    ask: { label: "In welche Sprache?", placeholder: "z. B. Englisch", suggestions: LANGUAGES },
    make: (s) => AI_ACTIONS.translate(s),
  },
];

/** Befehl aus dem Kürzelverzeichnis (Menüs, Tastatur), der gerade ausführbar ist */
export interface PaletteCommand { id: string; label: string; group: string; hint?: string | undefined }

/** Tab wechselt den Reiter: Fluents Fokusverwaltung (Tabster) soll die Taste im Suchfeld nicht abfangen */
const TABSTER_IGNORE_TAB = JSON.stringify({ focusable: { ignoreKeydown: { Tab: true } } });

/** Komponente für den Reiter „Assets“ */
export interface PaletteAsset { id: string; label: string; group?: string | undefined }

interface Props {
  open: boolean;
  /** alle gerade ausführbaren Editor-Befehle (Anordnen, Ansicht, Werkzeuge …); Gruppe „Plugins“ erscheint auch im Reiter Plugins */
  commands?: PaletteCommand[];
  /** Komponenten der Datei (Reiter Assets) */
  assets?: PaletteAsset[];
  onAsset?: (id: string) => void;
  /** „Plugins verwalten …“ im Reiter Plugins */
  onManagePlugins?: () => void;
  /** Anzahl ausgewählter (änderbarer) Ebenen */
  selected: number;
  aiEnabled: boolean;
  /** KI von der Verwaltung abgeschaltet: KI-Einträge fehlen, Hinweis unten */
  aiDisabled?: boolean;
  busy?: string | undefined;
  /** laufenden KI-Auftrag abbrechen */
  onCancel?: () => void;
  onRun: (a: PaletteAction) => void;
  onClose: () => void;
}

export function CommandPalette({ open, commands = [], assets = [], onAsset, onManagePlugins, selected, aiEnabled, aiDisabled = false, busy, onCancel, onRun, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [step, setStep] = useState<Command>();
  const [tab, setTab] = useState<ActionsTab>("all");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  // Dateien, Projekte, Personen (Welle 11.1): entprellt vom Server, unter den Befehlen angehängt – die Befehlssuche bleibt sofort
  const remote = useRemoteSearch(step || busy || tab !== "all" ? "" : query);

  // frisch montiert je Öffnen (siehe Viewer); Fokus bleibt auch während der Anfrage im Feld
  useEffect(() => { input.current?.focus(); }, [step, tab]);
  useEffect(() => { setActive(0); }, [query, step, tab]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (tab === "assets") {
      const list = searchItems(assets, query).map((a) => ({ key: `asset:${a.id}`, label: a.label, hint: a.group, disabled: !onAsset, run: () => onAsset?.(a.id) }));
      return list;
    }
    if (tab === "plugins") {
      const list = searchItems(commands.filter((c) => c.group === "Plugins"), query).map((c) => ({ key: `cmd:${c.id}`, label: c.label, hint: c.hint, disabled: false, run: () => onRun({ kind: "command", id: c.id }) }));
      if (onManagePlugins && (!q || "plugins verwalten".includes(q))) list.push({ key: "__plugins", label: "Plugins verwalten …", hint: undefined, disabled: false, run: onManagePlugins });
      return list;
    }
    if (step) {
      const sugg = (step.ask?.suggestions ?? []).filter((s) => !q || s.toLowerCase().includes(q));
      const list = sugg.map((s) => ({ key: s, label: s, run: () => onRun(step.make(s)), disabled: false, hint: undefined as string | undefined }));
      if (q && !sugg.some((s) => s.toLowerCase() === q)) list.unshift({ key: "__q", label: query.trim(), run: () => onRun(step.make(query.trim())), disabled: false, hint: "Eingabe" });
      return list;
    }
    // Treffer am Anfang vor Treffern im Wort
    const rank = (c: Command) => (c.label.toLowerCase().startsWith(q) ? 0 : 1);
    const list = COMMANDS.filter((c) => !(c.ai && aiDisabled) && (!q || c.label.toLowerCase().includes(q))).sort((a, b) => rank(a) - rank(b)).map((c) => ({
      key: c.id, label: c.label, hint: c.ai ? "KI" : c.hint,
      disabled: (!selected && !c.free) || (c.ai && !aiEnabled),
      run: () => { if (c.ask) { setStep(c); setQuery(""); } else onRun(c.make("")); },
    }));
    // Editor-Befehle: Suche auch in der Gruppe („Ansicht“, „Anordnen“ …); ohne Suche nach den eigenen Befehlen
    const words = q.split(/\s+/).filter(Boolean);
    const editor = commands.filter((c) => words.every((w) => `${c.label} ${c.group}`.toLowerCase().includes(w)))
      .sort((a, b) => (a.label.toLowerCase().startsWith(q) ? 0 : 1) - (b.label.toLowerCase().startsWith(q) ? 0 : 1))
      .map((c) => ({ key: `cmd:${c.id}`, label: c.label, hint: c.hint ?? c.group, disabled: false, run: () => onRun({ kind: "command", id: c.id }) }));
    list.push(...editor);
    list.push(...remote.hits.map((h) => ({ key: `${h.kind}:${h.id}`, label: h.label, hint: h.detail ? `${SEARCH_KIND_LABEL[h.kind]} · ${h.detail}` : SEARCH_KIND_LABEL[h.kind], disabled: false, run: () => { onClose(); navigate(h.href); } })));
    if (q && aiEnabled && selected) list.push({ key: "__ai", label: `KI: „${query.trim()}“`, hint: "Anweisung", disabled: false, run: () => onRun({ kind: "ai", task: "prompt", prompt: query.trim(), title: query.trim() }) });
    return list;
  }, [query, step, tab, selected, aiEnabled, aiDisabled, onRun, onClose, commands, assets, onAsset, onManagePlugins, remote.hits]);

  useEffect(() => { document.querySelector(".palette-list li.active")?.scrollIntoView({ block: "nearest" }); }, [active, items]);

  if (!open) return null;
  const enabled = items.filter((i) => !i.disabled);
  const current = enabled[Math.min(active, enabled.length - 1)];

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (busy) onCancel?.(); else if (step) { setStep(undefined); setQuery(""); } else onClose(); }
    else if (e.key === "Tab" && !step && !busy) { e.preventDefault(); const i = ACTION_TABS.findIndex(([t]) => t === tab); setTab(ACTION_TABS[(i + (e.shiftKey ? ACTION_TABS.length - 1 : 1)) % ACTION_TABS.length]![0]); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, enabled.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (!busy) current?.run(); }
    else if (e.key === "Backspace" && !query && step) { setStep(undefined); }
  };

  const note = tab === "assets" ? (assets.length ? "Klick fügt die Komponente in die Mitte der Ansicht ein." : "Die Datei hat keine Komponenten – Bibliotheken im Assets-Panel.")
    : tab === "plugins" ? undefined
    : aiDisabled ? "KI ist in dieser Organisation abgeschaltet (Verwaltung) – nur Befehle ohne KI."
    : !selected ? "Ohne Auswahl legt „Oberfläche aus Komponenten bauen …“ einen neuen Frame an; für die übrigen KI-Befehle zuerst Ebenen auswählen." : !aiEnabled ? "KI ist auf diesem Server nicht eingerichtet – nur Befehle ohne KI." : undefined;

  return (
    <div className="palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Aktionen">
        {!step && (
          <TabList size="small" className="palette-tabs" selectedValue={tab} onTabSelect={(_, d) => { setTab(d.value as ActionsTab); input.current?.focus(); }} aria-label="Bereich (Tab wechselt)">
            {ACTION_TABS.map(([t, label]) => <Tab key={t} value={t} disabled={!!busy}>{label}</Tab>)}
          </TabList>
        )}
        <div className="palette-input">
          {step ? <span className="palette-step">{step.label.replace(" …", "")}<ArrowRightRegular /></span> : <SparkleRegular />}
          <input ref={input} autoFocus data-tabster={TABSTER_IGNORE_TAB} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey} readOnly={!!busy}
            placeholder={step ? step.ask!.placeholder : tab === "assets" ? "Komponenten suchen …" : tab === "plugins" ? "Plugins suchen …" : aiEnabled ? "Befehl, Datei, Projekt oder Person suchen – oder der KI sagen, was sie tun soll …" : "Befehl, Datei, Projekt oder Person suchen …"}
            aria-label={step ? step.ask!.label : "Befehl"} role="combobox" aria-expanded="true" aria-controls="palette-list"
            aria-activedescendant={current ? `palette-${current.key}` : undefined} />
        </div>
        {busy
          ? <div className="palette-busy" role="status"><Spinner size="tiny" label={busy} />{onCancel && <Button size="small" onClick={onCancel}>Abbrechen</Button>}</div>
          : (
            <ul id="palette-list" role="listbox" className="palette-list">
              {items.map((i) => (
                <li key={i.key} id={`palette-${i.key}`} role="option" aria-selected={i === current} aria-disabled={i.disabled}
                  className={`${i === current ? "active" : ""} ${i.disabled ? "disabled" : ""}`}
                  onMouseEnter={() => { const k = enabled.indexOf(i); if (k >= 0) setActive(k); }}
                  onClick={() => { if (!i.disabled) i.run(); }}>
                  <span>{i.label}</span>{i.hint && <span className="palette-hint">{i.hint}</span>}
                </li>
              ))}
              {!items.length && <li className="disabled">{tab === "assets" ? (assets.length ? "Keine passende Komponente" : "Keine Komponenten in dieser Datei") : tab === "plugins" ? "Kein passendes Plugin" : remote.loading ? "Suche in Dateien, Projekten und Personen …" : "Kein passender Befehl"}</li>}
            </ul>
          )}
        {note && !busy && <p className="palette-note">{note}</p>}
      </div>
    </div>
  );
}
