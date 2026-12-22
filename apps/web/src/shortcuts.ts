/**
 * Tastaturkürzel: ein Verzeichnis aller Befehle mit Standardkürzeln. Eigene Belegungen (je Konto gespeichert)
 * ersetzen die Standards je Befehl. Tastatur, Kontextmenüs, Tooltips und Einstellungen lesen alle von hier.
 *
 * Schreibweise einer Belegung: Modifikatoren und Taste mit „+“, z. B. „Mod+Shift+z“, „Alt+Mod+k“, „Shift+1“.
 * Mod = ⌘ auf dem Mac, sonst Strg; Ctrl = ⌃ auf dem Mac (sonst ebenfalls Strg). Buchstaben und Ziffern zählen nach
 * ihrer Lage auf der Tastatur, wenn ⌥/Alt dabei ist (der Mac liefert dann Sonderzeichen), sonst nach dem Zeichen.
 */
import { formatGamepadBinding } from "@moqli/model";
import { useSyncExternalStore } from "react";
import { layoutLabel, letterAt, matchLayoutSymbol, type ActiveLayout } from "./keyboardlayout.ts";

export const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export type CommandGroup = "Bearbeiten" | "Auswahl" | "Anordnen" | "Gestaltung" | "Text" | "Werkzeuge" | "Komponenten" | "Ansicht" | "Datei";

export interface CommandInfo {
  id: string;
  label: string;
  group: CommandGroup;
  /** Standardbelegungen (leer = ohne Kürzel, lässt sich in den Einstellungen belegen) */
  keys: string[];
  /** Systemkürzel (Zwischenablage): nur Anzeige, nicht änderbar */
  fixed?: boolean;
}

const c = (id: string, label: string, group: CommandGroup, ...keys: string[]): CommandInfo => ({ id, label, group, keys });
const f = (id: string, label: string, group: CommandGroup, ...keys: string[]): CommandInfo => ({ id, label, group, keys, fixed: true });

/** Alle Befehle mit Kürzel – Reihenfolge = Anzeige in den Einstellungen */
export const COMMANDS: CommandInfo[] = [
  // Bearbeiten
  c("edit.undo", "Rückgängig", "Bearbeiten", "Mod+z"),
  c("edit.redo", "Wiederholen", "Bearbeiten", "Mod+Shift+z", ...(IS_MAC ? [] : ["Mod+y"])),
  f("edit.copy", "Kopieren", "Bearbeiten", "Mod+c"),
  f("edit.cut", "Ausschneiden", "Bearbeiten", "Mod+x"),
  f("edit.paste", "Einfügen", "Bearbeiten", "Mod+v"),
  c("edit.pasteReplace", "Einfügen und ersetzen", "Bearbeiten", "Mod+Shift+r"),
  c("edit.copyProps", "Eigenschaften kopieren", "Bearbeiten", "Alt+Mod+c"),
  c("edit.copyPng", "Als PNG kopieren", "Bearbeiten", "Mod+Shift+c"),
  c("edit.copySvg", "Als SVG kopieren", "Bearbeiten"),
  c("edit.copyCss", "Als CSS kopieren", "Bearbeiten"),
  c("edit.pasteProps", "Eigenschaften einfügen", "Bearbeiten", "Alt+Mod+v"),
  // Welle 8.7: an der ursprünglichen Stelle über der Auswahl einfügen (Figma „Paste over selection“)
  c("edit.pasteOver", "Darüber einfügen", "Bearbeiten", "Mod+Shift+v"),
  c("edit.duplicate", "Duplizieren", "Bearbeiten", "Mod+d"),
  c("edit.delete", "Löschen", "Bearbeiten", ...(IS_MAC ? ["Backspace", "Delete"] : ["Delete", "Backspace"])),
  c("edit.rename", "Umbenennen", "Bearbeiten", "Mod+r"),
  c("edit.find", "Suchen und Ersetzen", "Bearbeiten", "Mod+f"),
  c("edit.editText", "Text bearbeiten bzw. Kinder auswählen", "Bearbeiten", "Enter"),
  c("edit.palette", "Befehle und KI", "Bearbeiten", "Mod+k"),
  // ⇧⌘K platziert wie in Figma ein Bild; der KI-Chat liegt seit Welle 6.7 auf ⌃⌥K. Unter Windows/Linux ist Strg+Alt+K
  // „Komponente erstellen“ (Mod = Strg), dort daher Strg+Alt+Umschalt+K
  c("edit.aiChat", "KI-Chat ein-/ausblenden", "Bearbeiten", IS_MAC ? "Ctrl+Alt+k" : "Ctrl+Alt+Shift+k"),
  // Auswahl
  c("select.all", "Alles auswählen", "Auswahl", "Mod+a"),
  c("select.none", "Auswahl aufheben", "Auswahl", "Escape"),
  c("select.parent", "Elternebene auswählen", "Auswahl", "Shift+Enter"),
  c("select.children", "Kinder auswählen", "Auswahl"),
  // Welle 8.7: Geschwister der Reihe nach (Reihenfolge der Ebenenliste) und Auswahl umkehren
  c("select.next", "Nächste Ebene auswählen", "Auswahl", "Tab"),
  c("select.prev", "Vorige Ebene auswählen", "Auswahl", "Shift+Tab"),
  c("select.invert", "Auswahl umkehren", "Auswahl", "Mod+Shift+a"),
  c("select.same.all", "Gleiche Eigenschaften auswählen", "Auswahl", "Alt+Mod+a"),
  c("select.same.fill", "Gleiche Füllung auswählen", "Auswahl"),
  c("select.same.stroke", "Gleiche Kontur auswählen", "Auswahl"),
  c("select.same.effect", "Gleiche Effekte auswählen", "Auswahl"),
  c("select.same.font", "Gleiche Schrift auswählen", "Auswahl"),
  c("select.same.component", "Gleiche Komponente auswählen", "Auswahl"),
  c("select.same.type", "Gleichen Ebenentyp auswählen", "Auswahl"),
  // Anordnen
  c("arrange.group", "Gruppieren", "Anordnen", "Mod+g"),
  c("arrange.frame", "In Frame packen", "Anordnen", "Alt+Mod+g"),
  c("arrange.section", "In Section packen", "Anordnen", "Alt+Mod+s"),
  c("arrange.resizeToFit", "Größe an Inhalt anpassen", "Anordnen", "Alt+Shift+Mod+r"),
  c("arrange.scale", "Proportional skalieren …", "Anordnen"),
  c("edit.eyedropper", "Pipette: Farbe aufnehmen", "Bearbeiten", "i"),
  c("arrange.ungroup", "Gruppierung aufheben", "Anordnen", "Mod+Shift+g"),
  c("arrange.front", "In den Vordergrund", "Anordnen", "Alt+Mod+]"),
  c("arrange.forward", "Eine Ebene nach vorn", "Anordnen", "Mod+]"),
  c("arrange.backward", "Eine Ebene nach hinten", "Anordnen", "Mod+["),
  c("arrange.back", "In den Hintergrund", "Anordnen", "Alt+Mod+["),
  c("arrange.hide", "Ein-/Ausblenden", "Anordnen", "Mod+Shift+h"),
  c("arrange.lock", "Sperren/Entsperren", "Anordnen", "Mod+Shift+l"),
  c("arrange.autolayout", "Auto Layout hinzufügen", "Anordnen", "Shift+a"),
  c("arrange.removeAutolayout", "Auto Layout entfernen", "Anordnen", "Alt+Shift+a"),
  c("arrange.flipH", "Waagerecht spiegeln", "Anordnen", "Shift+h"),
  c("arrange.flipV", "Senkrecht spiegeln", "Anordnen", "Shift+v"),
  // Drehen, Ausblenden, Runden und Packen (Welle 8.7): wie in Figma ohne Standardkürzel, in den Einstellungen belegbar
  c("arrange.rotate90", "Um 90° nach links drehen", "Anordnen"),
  c("arrange.rotate90cw", "Um 90° nach rechts drehen", "Anordnen"),
  c("arrange.rotate180", "Um 180° drehen", "Anordnen"),
  c("arrange.hideOthers", "Andere ausblenden", "Anordnen"),
  c("arrange.roundPixels", "Auf ganze Pixel runden", "Anordnen"),
  c("arrange.packH", "Waagerecht packen", "Anordnen"),
  c("arrange.packV", "Senkrecht packen", "Anordnen"),
  c("align.left", "Links ausrichten", "Anordnen", "Alt+a"),
  c("align.hcenter", "Horizontal zentrieren", "Anordnen", "Alt+h"),
  c("align.right", "Rechts ausrichten", "Anordnen", "Alt+d"),
  c("align.top", "Oben ausrichten", "Anordnen", "Alt+w"),
  c("align.vcenter", "Vertikal zentrieren", "Anordnen", "Alt+v"),
  c("align.bottom", "Unten ausrichten", "Anordnen", "Alt+s"),
  // Mac wie in Figma ⌃⌥H/⌃⌥V, die bisherigen ⌥⇧H/⌥⇧V gelten weiter. Unter Windows/Linux ist ⌃⌥ dasselbe wie Mod+Alt
  // (Strg+Alt+V = Eigenschaften einfügen, Strg+Alt+T = Text zentrieren): dort nur Alt+Umschalt+H/V wie in Figma unter
  // Windows, Aufräumen auf Strg+Alt+Umschalt+T
  c("align.horizontal", "Horizontal verteilen", "Anordnen", ...(IS_MAC ? ["Ctrl+Alt+h"] : []), "Alt+Shift+h"),
  c("align.vertical", "Vertikal verteilen", "Anordnen", ...(IS_MAC ? ["Ctrl+Alt+v"] : []), "Alt+Shift+v"),
  c("align.tidy", "Aufräumen", "Anordnen", IS_MAC ? "Ctrl+Alt+t" : "Ctrl+Alt+Shift+t"),
  c("shape.union", "Vereinigen", "Anordnen", "Alt+Shift+u"),
  c("shape.subtract", "Subtrahieren", "Anordnen", "Alt+Shift+s"),
  c("shape.intersect", "Schnittmenge", "Anordnen", "Alt+Shift+i"),
  c("shape.exclude", "Ausschließen", "Anordnen", "Alt+Shift+e"),
  c("shape.flatten", "Verflachen", "Anordnen", "Mod+e"),
  c("shape.outline", "Kontur in Fläche umwandeln", "Anordnen", "Alt+Mod+o"),
  c("shape.mask", "Als Maske verwenden", "Anordnen", IS_MAC ? "Ctrl+Mod+m" : "Ctrl+Alt+m"),
  c("frame.landscape", "Gerät drehen (Hoch/Quer)", "Anordnen", "Shift+o"),
  // Gestaltung (Welle 8.7): Ziffern setzen die Deckkraft (1 = 10 % … 0 = 100 %, zwei Ziffern schnell = genauer Wert)
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((d) => c(`style.opacity.${d}`, `Deckkraft ${d === 0 ? 100 : d * 10} %`, "Gestaltung", String(d))),
  c("style.swapFillStroke", "Füllung und Kontur tauschen", "Gestaltung", "Shift+x"),
  // „/“ zählt nach der Lage der Taste (deutsche Tastatur: die Taste „-“), damit ⇧7 („/“) der Cursor-Chat bleibt
  c("style.removeFill", "Füllung entfernen", "Gestaltung", "Alt+/"),
  c("style.removeStroke", "Kontur entfernen", "Gestaltung", "Shift+/"),
  // Text (Welle 8.7): wirkt auf gewählte Textebenen und beim Bearbeiten auf den markierten Bereich
  c("text.detachPath", "Text vom Pfad lösen", "Text"),
  c("text.alignLeft", "Text links ausrichten", "Text", "Alt+Mod+l"),
  c("text.alignCenter", "Text zentrieren", "Text", "Alt+Mod+t"),
  c("text.alignRight", "Text rechts ausrichten", "Text", "Alt+Mod+r"),
  c("text.alignJustify", "Blocksatz", "Text", "Alt+Mod+j"),
  c("text.listOrdered", "Nummerierte Liste", "Text", "Mod+Shift+7"),
  c("text.listUnordered", "Aufzählung", "Text", "Mod+Shift+8"),
  // Figma ⇧⌘< / ⇧⌘>: „<“ und „>“ zählen als Zeichen ohne Umschalt-Prüfung – deutsche Tastatur ⌘< bzw. ⇧⌘<,
  // US-Tastatur ⇧⌘, bzw. ⇧⌘.
  c("text.sizeDown", "Schrift verkleinern", "Text", "Mod+<"),
  c("text.sizeUp", "Schrift vergrößern", "Text", "Mod+>"),
  // ⌘K ist außerhalb des Texts „Befehle und KI“; beim Bearbeiten von Text setzt es einen Link (eigene Behandlung)
  c("text.link", "Link …", "Text"),
  // Werkzeuge
  c("tool.select", "Verschieben", "Werkzeuge", "v"),
  c("tool.hand", "Hand", "Werkzeuge", "h"),
  c("tool.scale", "Skalieren", "Werkzeuge", "k"),
  c("tool.frame", "Frame", "Werkzeuge", "f", "a"),
  c("tool.section", "Section", "Werkzeuge", "Shift+s"),
  c("tool.slice", "Slice", "Werkzeuge", "s"),
  c("tool.rectangle", "Rechteck", "Werkzeuge", "r"),
  c("tool.ellipse", "Ellipse", "Werkzeuge", "o"),
  c("tool.line", "Linie", "Werkzeuge", "l"),
  c("tool.arrow", "Pfeil", "Werkzeuge", "Shift+l"),
  c("tool.polygon", "Polygon", "Werkzeuge"),
  c("tool.star", "Stern", "Werkzeuge"),
  c("tool.text", "Text", "Werkzeuge", "t"),
  c("tool.pen", "Stift", "Werkzeuge", "p"),
  c("tool.pencil", "Bleistift", "Werkzeuge", "Shift+p"),
  c("tool.comment", "Kommentieren", "Werkzeuge", "c"),
  c("insert.image", "Bild platzieren …", "Werkzeuge", "Mod+Shift+k"),
  c("insert.pattern", "Muster-Bildschirm einfügen", "Werkzeuge"),
  c("insert.spec", "Spec einfügen", "Werkzeuge"),
  c("file.importMarkdown", "Markdown als Spec importieren …", "Datei"),
  // Komponenten
  c("component.create", "Komponente erstellen", "Komponenten", "Alt+Mod+k"),
  c("component.createMultiple", "Mehrere Komponenten erstellen", "Komponenten"),
  c("component.detach", "Instanz ablösen", "Komponenten", "Alt+Mod+b"),
  c("component.main", "Zur Hauptkomponente", "Komponenten"),
  c("component.variants", "Als Varianten zusammenfassen", "Komponenten"),
  // Ansicht
  c("view.fitAll", "Alles zeigen", "Ansicht", "Shift+1"),
  c("view.fitSelection", "Auf Auswahl zoomen", "Ansicht", "Shift+2"),
  // ⌘+/⌘−/⌘0 zoomen die Fläche statt der ganzen Browserseite
  c("view.zoom100", "Zoom 100 %", "Ansicht", "Shift+0", "Mod+0"),
  c("view.zoomIn", "Vergrößern", "Ansicht", "+", "=", "Mod++", "Mod+="),
  c("view.zoomOut", "Verkleinern", "Ansicht", "-", "Mod+-"),
  // Welle 8.5: wie in Figma N/⇧N durch die obersten Frames, Bild ↑/↓ durch die Seiten
  c("view.nextFrame", "Nächster Frame", "Ansicht", "n"),
  c("view.prevFrame", "Voriger Frame", "Ansicht", "Shift+n"),
  c("view.prevPage", "Vorige Seite", "Ansicht", "PageUp"),
  c("view.nextPage", "Nächste Seite", "Ansicht", "PageDown"),
  c("view.outline", "Umriss-Ansicht", "Ansicht", IS_MAC ? "Mod+y" : "Alt+Mod+y"),
  c("view.hideUi", "Oberfläche aus-/einblenden", "Ansicht", "Mod+\\"),
  // wie in Figma; ⌥L liefert auf dem Mac „@“ (bzw. „¬“), Buchstaben mit ⌥ zählen deshalb nach ihrer Lage (KeyL)
  c("view.collapseLayers", "Alle Ebenen zuklappen", "Ansicht", "Alt+l"),
  c("view.theme", "Hell/Dunkel umschalten", "Ansicht"),
  c("view.rulers", "Lineale ein/aus", "Ansicht", "Shift+r"),
  c("view.pixelGrid", "Pixelraster ein/aus", "Ansicht", "Shift+'"),
  c("view.minimap", "Minimap ein/aus", "Ansicht", "Alt+Shift+m"),
  c("view.mirror", "Auf dem Telefon spiegeln …", "Ansicht"),
  c("view.bookmark", "Ausschnitt als Lesezeichen merken", "Ansicht", "Alt+Shift+b"),
  c("view.pixelPreview", "Pixelvorschau 2× ein/aus", "Ansicht"),
  c("view.grids", "Layout-Raster ein/aus", "Ansicht", IS_MAC ? "Ctrl+g" : "Ctrl+Shift+4"),
  c("view.present", "Präsentieren", "Ansicht", "Alt+Mod+Enter"),
  c("view.presentNewTab", "In neuem Tab präsentieren", "Ansicht"),
  c("view.flowMap", "Ablaufkarte", "Ansicht"),
  c("view.breakpoints", "Breakpoints zeigen", "Ansicht"),
  c("view.devices", "Geräte & Breakpoints", "Ansicht", "Alt+Shift+d"),
  c("view.shortcuts", "Tastaturkürzel anzeigen", "Ansicht", "Mod+/"),
  c("view.cursorChat", "Cursor-Chat", "Ansicht", "/"),
  c("mode.design", "Modus Entwerfen", "Ansicht", "Alt+1"),
  c("mode.prototype", "Modus Prototyp", "Ansicht", "Alt+2"),
  c("mode.checks", "Modus Prüfen", "Ansicht", "Alt+3"),
  c("mode.code", "Modus Entwickeln", "Ansicht", "Alt+4", "Shift+d"),
  // Welle 10.3: Prototyp-Verbindungen von der KI vorschlagen lassen (Durchsicht, dann ein Rückgängig-Schritt)
  c("proto.suggest", "Interaktionen vorschlagen (KI)", "Ansicht"),
  // Welle 16.2: Motion-Zeitleiste im Prototyp-Modus
  c("proto.timeline", "Zeitleiste (Motion) ein-/ausblenden", "Ansicht", "Alt+Shift+t"),
  // Datei
  c("file.saveVersion", "Version sichern", "Datei", "Mod+s"),
  c("file.versions", "Versionsverlauf", "Datei"),
  c("file.branches", "Branches …", "Datei"),
  c("file.variables", "Variablen", "Datei"),
  c("file.libraries", "Bibliotheken", "Datei"),
  c("file.importReport", "Importbericht", "Datei"),
  c("file.export", "Datei exportieren", "Datei", "Mod+Shift+e"),
  c("file.exportFramesPdf", "Frames als PDF exportieren …", "Datei"),
  c("file.exportAnimation", "Animation exportieren …", "Datei"),
  c("file.styles", "Stile", "Datei"),
  c("plugins.manage", "Plugins verwalten", "Datei"),
  c("plugins.rerun", "Letztes Plugin erneut ausführen", "Datei", "Alt+Mod+p"),
];

const BY_ID = new Map(COMMANDS.map((x) => [x.id, x]));

// ---------- eigene Belegungen ----------

let overrides: Record<string, string[]> = {};
const listeners = new Set<() => void>();
let version = 0;

/** Eigene Belegungen setzen (aus dem Konto); Befehle ohne Eintrag behalten ihre Standards */
export function setShortcutOverrides(o: Record<string, string[]> | undefined) {
  if (JSON.stringify(o ?? {}) === JSON.stringify(overrides)) return;
  overrides = Object.fromEntries(Object.entries(o ?? {}).filter(([id, v]) => BY_ID.has(id) && Array.isArray(v)));
  version++;
  for (const l of listeners) l();
}
export const shortcutOverrides = () => overrides;

// ---------- Tastaturlayout (Welle 17.5) ----------

let layout: ActiveLayout | undefined;

/**
 * Tastaturlayout setzen (Einstellung bzw. erkannt); undefined = unbekannt – dann zählen Satzzeichen wie bisher nach
 * Zeichen und ersatzweise nach der US-Lage. Mit Layout bildet `keyboardlayout.ts` die US-Satzzeichen der Standards
 * auf die Tasten dieses Layouts ab (Erkennen und Anzeige); eigene Belegungen bleiben wörtlich.
 */
export function setShortcutLayout(l: ActiveLayout | undefined) {
  if (l?.id === layout?.id && l?.map === layout?.map) return;
  layout = l;
  version++;
  for (const x of listeners) x();
}
export const shortcutLayout = () => layout;

/** Re-Render bei geänderten Belegungen (Menüs, Tooltips, Einstellungen) */
export function useShortcutVersion(): number {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => version);
}

/** Wirksame Belegungen eines Befehls */
export function bindingsOf(id: string): string[] { const c = BY_ID.get(id); return (!c?.fixed && overrides[id]) || c?.keys || []; }

// ---------- Tasten lesen und vergleichen ----------

interface Parsed { mod: boolean; ctrl: boolean; alt: boolean; shift: boolean; key: string }

const NAMED: Record<string, string> = { esc: "Escape", del: "Delete", space: " ", return: "Enter" };

function parse(b: string): Parsed {
  const parts = b.split("+");
  // „+“ als Taste: „Mod++“ bzw. „+“
  let key = parts.pop()!;
  if (key === "" && parts.length && parts[parts.length - 1] === "") { parts.pop(); key = "+"; }
  const p: Parsed = { mod: false, ctrl: false, alt: false, shift: false, key: key.length === 1 ? key.toLowerCase() : NAMED[key.toLowerCase()] ?? key };
  for (const m of parts) {
    const k = m.toLowerCase();
    if (k === "mod" || k === "cmd" || k === "meta") p.mod = true;
    else if (k === "ctrl" || k === "control") p.ctrl = true;
    else if (k === "alt" || k === "option") p.alt = true;
    else if (k === "shift") p.shift = true;
  }
  return p;
}

/** Taste eines Ereignisses: Buchstaben/Ziffern mit ⌥ oder ⇧ nach Lage, sonst nach Zeichen */
function eventKey(e: KeyboardEvent): string {
  // mit bekanntem Layout den Buchstaben an dieser Lage (deutsch ⌥Z liegt auf „KeyY“)
  const letter = layout ? letterAt(layout, e.code) : /^Key([A-Z])$/.exec(e.code)?.[1];
  const code = letter ?? /^Digit(\d)$/.exec(e.code)?.[1];
  if (code && (e.altKey || /^Digit/.test(e.code) || e.key.length !== 1)) return code.toLowerCase();
  if (e.key.length === 1) return e.key.toLowerCase();
  return e.key;
}

const isSymbol = (k: string) => k.length === 1 && !/[a-z0-9]/.test(k);

/** Satzzeichen, die selbst als Taste eines Kürzels vorkommen (Standards und eigene Belegungen) */
let symbolCache: { version: number; keys: Set<string> } | undefined;
function boundSymbols(): Set<string> {
  if (symbolCache?.version !== version) symbolCache = { version, keys: new Set(COMMANDS.flatMap((c) => bindingsOf(c.id)).map((b) => parse(b).key).filter(isSymbol)) };
  return symbolCache.keys;
}

/**
 * Passt das Ereignis zu einer Belegung? `literal`: eigene Belegung – Satzzeichen nicht über das Layout abbilden
 * (sie wurde mit dieser Tastatur aufgenommen).
 */
export function matchBinding(e: KeyboardEvent, b: string, literal = false): boolean {
  const p = parse(b);
  const metaWanted = IS_MAC ? p.mod : false;
  const ctrlWanted = IS_MAC ? p.ctrl : p.mod || p.ctrl;
  if (e.metaKey !== metaWanted || e.ctrlKey !== ctrlWanted || e.altKey !== p.alt) return false;
  const k = eventKey(e);
  // Satzzeichen hängen oft am Umschalter der jeweiligen Tastatur („+“, „/“, „]“) – Umschalt dann nicht prüfen,
  // außer die Belegung verlangt ihn ausdrücklich (⇧/ entfernt die Kontur, „/“ allein ist der Cursor-Chat)
  if (isSymbol(p.key)) {
    if (layout && !literal) {
      const r = matchLayoutSymbol(layout.id, p.key, p.shift, e);
      if (r !== undefined) return r;
    }
    if (p.shift && !e.shiftKey) return false;
    if (k === p.key) return true;
    // Lage nur, wenn das getippte Zeichen nicht selbst ein Kürzel hat: auf der deutschen Tastatur liegt „-“ dort, wo
    // in den USA „/“ liegt – ⌘− verkleinert, statt die Kürzelübersicht (⌘/) zu öffnen
    if (isSymbol(k) && boundSymbols().has(k)) return false;
    // ]/[ über die Lage (deutsche Tastatur: ⌥5/⌥6 usw.)
    // „/“ über die Lage: Umschalt muss dann zur Belegung passen (⇧/ ≠ /)
    return (p.key === "]" && e.code === "BracketRight") || (p.key === "[" && e.code === "BracketLeft") || (p.key === "/" && e.code === "Slash" && e.shiftKey === p.shift);
  }
  return e.shiftKey === p.shift && k === p.key;
}

/** Eigene Belegungen haben Vorrang: passt das Ereignis zu einer eigenen Belegung eines anderen Befehls? */
function claimedByOverride(e: KeyboardEvent, id: string): boolean {
  for (const [other, list] of Object.entries(overrides)) {
    if (other !== id && !BY_ID.get(other)?.fixed && list.some((b) => matchBinding(e, b, true))) return true;
  }
  return false;
}

/** Passt das Ereignis zum Befehl? Eigene Belegungen zählen wörtlich und gehen Standardbelegungen anderer Befehle vor. */
export function matches(e: KeyboardEvent, id: string): boolean {
  const own = isOwn(id);
  if (!bindingsOf(id).some((b) => matchBinding(e, b, own))) return false;
  return own || !claimedByOverride(e, id);
}

/** Erster passender Befehl aus einer Liste (Reihenfolge = Vorrang) */
export function commandFor(e: KeyboardEvent, ids: readonly string[]): string | undefined { return ids.find((id) => matches(e, id)); }

/** Belegung aus einem Tastendruck (Aufnehmen in den Einstellungen); undefined bei reinen Modifikatoren */
export function bindingFromEvent(e: KeyboardEvent): string | undefined {
  if (["Shift", "Control", "Alt", "Meta", "CapsLock", "Dead"].includes(e.key)) return undefined;
  const k = eventKey(e);
  const parts: string[] = [];
  if (IS_MAC ? e.ctrlKey : false) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (isSymbol(k) ? false : e.shiftKey) parts.push("Shift");
  if (IS_MAC ? e.metaKey : e.ctrlKey) parts.push("Mod");
  parts.push(k === " " ? "Space" : k);
  return parts.join("+");
}

// ---------- Anzeige ----------

const KEY_LABEL: Record<string, [string, string]> = {
  Delete: ["⌦", "Entf"], Backspace: ["⌫", "Rück"], Enter: ["↩", "Eingabe"], Escape: ["⎋", "Esc"], " ": ["␣", "Leer"], Space: ["␣", "Leer"],
  ArrowLeft: ["←", "←"], ArrowRight: ["→", "→"], ArrowUp: ["↑", "↑"], ArrowDown: ["↓", "↓"], Tab: ["⇥", "Tab"],
  PageUp: ["⇞", "Bild↑"], PageDown: ["⇟", "Bild↓"],
};

/**
 * Belegung lesbar: ⌥⌘K auf dem Mac, Strg+Alt+K sonst. Satzzeichen zeigen die Taste des Tastaturlayouts (deutsch ⌘] → ⌘Ä),
 * außer `literal` (eigene Belegung).
 */
export function formatBinding(b: string, literal = false): string {
  const pad = formatGamepadBinding(b);
  if (pad) return pad;
  const p = parse(b);
  const shown = layout && !literal && isSymbol(p.key) ? layoutLabel(layout.id, p.key) : p.key;
  // „ß“ bleibt „ß“ (toUpperCase liefert „SS“ – ⌘SS sähe aus wie zwei Tasten)
  const key = KEY_LABEL[shown]?.[IS_MAC ? 0 : 1] ?? (shown.length === 1 && shown.toUpperCase().length === 1 ? shown.toUpperCase() : shown);
  if (IS_MAC) return `${p.ctrl ? "⌃" : ""}${p.alt ? "⌥" : ""}${p.shift ? "⇧" : ""}${p.mod ? "⌘" : ""}${key}`;
  return [p.mod || p.ctrl ? "Strg" : "", p.alt ? "Alt" : "", p.shift ? "Umschalt" : "", key].filter(Boolean).join("+");
}

/** Erstes Kürzel eines Befehls zur Anzeige (Menü, Tooltip) */
export function shortcutLabel(id: string): string | undefined {
  const b = bindingsOf(id)[0];
  return b ? formatBinding(b, isOwn(id)) : undefined;
}

/** Bezeichnung mit Kürzel für Tooltips: „Rückgängig (⌘Z)“ */
export function withShortcut(label: string, id: string): string {
  const k = shortcutLabel(id);
  return k ? `${label} (${k})` : label;
}

/** Hat der Befehl eigene Belegungen (wörtlich anzeigen und vergleichen)? */
export function isOwn(id: string): boolean { return !BY_ID.get(id)?.fixed && !!overrides[id]; }

export function commandInfo(id: string): CommandInfo | undefined { return BY_ID.get(id); }

/** Andere Befehle mit derselben Belegung (Hinweis in den Einstellungen) */
export function conflictsOf(id: string, b: string): CommandInfo[] {
  const norm = formatBinding(b, isOwn(id));
  return COMMANDS.filter((x) => x.id !== id && bindingsOf(x.id).some((y) => formatBinding(y, isOwn(x.id)) === norm));
}
