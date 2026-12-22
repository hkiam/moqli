/**
 * Synthetische große Datei für Messungen (ähnlich „Basis-Designsystem“ als eingebundene Bibliothek):
 * Bibliothekskopien mit Präfix „L<fileId>~“ auf einer internen Seite, tief verschachtelte Instanzen
 * (App Shell → DialogApp → Dialog → ListItem → Button → Icon) mit Overrides und abgeleiteten Werten,
 * dazu Bildschirme des Clients, die je eine App-Shell-Instanz tragen.
 *
 * `bigDocument({ target: 100_000 })` liefert rund 100 000 echte Knoten.
 */
import { MODEL_VERSION, type InstanceOverride, type MoqliDocument, type Node, type NodeId } from "../../src/index.ts";

export const DEFAULT_LIB = "L1a2b3c4d~";

const style = { fontFamily: "Roboto", fontStyle: "Regular", fontSize: 14, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "px" as const } };
const tx = (characters: string) => ({ characters, autoResize: "width-and-height" as const, style });
const color = (r: number, g: number, b: number) => ({ type: "solid" as const, color: { r, g, b, a: 1 }, visible: true, opacity: 1, blendMode: "normal" as const });

export interface BigDocOptions {
  /** Zielgröße (echte Knoten, ungefähr) */
  target?: number;
  /** Seiten des Clients */
  pages?: number;
  /** Bildschirme je Seite */
  screensPerPage?: number;
  /** Datei-ID der Bibliothek (an den Kopien); Präfix der Kopien (Standard LIB, "" = Bibliotheksdatei selbst) */
  libraryId?: string;
  prefix?: string;
}

export interface BigDoc {
  doc: MoqliDocument;
  /** IDs zum Ansteuern in Messungen */
  ids: { appShell: NodeId; dialogApp: NodeId; dialog: NodeId; libPage: NodeId; pages: NodeId[]; screens: NodeId[]; shellInstances: NodeId[] };
}

export function bigDocument(opts: BigDocOptions = {}): BigDoc {
  const LIB = opts.prefix ?? DEFAULT_LIB;
  const libId = opts.libraryId ?? "lib";
  const target = opts.target ?? 100_000;
  const nodes: Record<NodeId, Node> = {};
  let count = 0;
  const pos = new Map<NodeId, number>();
  const add = (id: NodeId, type: Node["type"], parentId: NodeId | null, extra: Partial<Node> = {}): Node => {
    const k = parentId ? (pos.get(parentId) ?? 0) : 0;
    if (parentId) pos.set(parentId, k + 1);
    const n: Node = {
      id, type, name: extra.name ?? `${type} ${id}`, parentId, position: `a${String(k).padStart(5, "0")}`, visible: true, locked: false, opacity: 1, blendMode: "normal",
      transform: [1, 0, 0, 1, (k % 10) * 12, Math.floor(k / 10) * 12], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false,
      ext: { figma: { overrideKey: `${LIB ? id.replace(LIB, "") : id}k`, guid: id, raw: { a: 1, b: [1, 2, 3] } } }, ...extra,
    };
    if (!nodes[id]) count++;
    nodes[id] = n;
    return n;
  };
  const text = (id: NodeId, parent: NodeId, chars: string, extra: Partial<Node> = {}) => add(id, "text", parent, {
    size: { x: chars.length * 7, y: 18 }, fills: [color(0.1, 0.1, 0.1)],
    text: { characters: chars, autoResize: "width-and-height", style }, ...extra,
  });
  const keyOf = (id: NodeId) => String(nodes[id]!.ext!.figma!["overrideKey"]);
  const hug = (direction: "horizontal" | "vertical", spacing = 8) => ({ direction, spacing, padding: { top: 8, right: 12, bottom: 8, left: 12 }, primaryAlign: "start" as const, counterAlign: "center" as const, primarySizing: "hug" as const, counterSizing: "hug" as const, wrap: false });

  add("0:0", "document", null, { name: "Dokument" });
  const libPage = `${LIB}page`;
  // interne Bibliotheksseite (wie libraryPrefix/importFromLibrary)
  add(libPage, "page", "0:0", LIB ? { name: "Bibliothek: Basis-Designsystem", internal: true, position: "~" } : { name: "Komponenten" });

  // Icon
  const icon = `${LIB}icon`;
  add(icon, "component", libPage, { name: "Icon", size: { x: 16, y: 16 }, library: { id: libId, key: "icon", version: 1 } });
  add(`${LIB}icon-v`, "vector", icon, { size: { x: 16, y: 16 }, fills: [color(0, 0, 0)] });

  // Button: Icon-Instanz + Beschriftung (an Eigenschaft gebunden)
  const button = `${LIB}button`;
  add(button, "component", libPage, { name: "Button", size: { x: 96, y: 32 }, autoLayout: hug("horizontal"), fills: [color(0.2, 0.4, 0.9)], componentProps: [{ id: "lbl", name: "Label", type: "text", default: "OK" }], library: { id: libId, key: "button", version: 1 } });
  add(`${LIB}button-i`, "instance", button, { size: { x: 16, y: 16 }, component: { componentId: icon, overrides: [] } });
  text(`${LIB}button-t`, button, "OK", { propRefs: { characters: "lbl" } });

  // ListItem: Icon, zwei Texte, Button
  const item = `${LIB}item`;
  add(item, "component", libPage, { name: "ListItem", size: { x: 320, y: 48 }, autoLayout: hug("horizontal"), library: { id: libId, key: "item", version: 1 } });
  add(`${LIB}item-i`, "instance", item, { size: { x: 16, y: 16 }, component: { componentId: icon, overrides: [] } });
  text(`${LIB}item-t1`, item, "Titel");
  text(`${LIB}item-t2`, item, "Beschreibung");
  add(`${LIB}item-b`, "instance", item, { size: { x: 96, y: 32 }, component: { componentId: button, overrides: [] } });

  // Dialog: Kopf (Titel + Schließen), Inhalt (10 Zeilen), Fuß (2 Knöpfe)
  const dialog = `${LIB}dialog`;
  add(dialog, "component", libPage, { name: "Dialog", size: { x: 480, y: 640 }, autoLayout: hug("vertical"), fills: [color(1, 1, 1)], library: { id: libId, key: "dialog", version: 1 } });
  add(`${LIB}dialog-h`, "frame", dialog, { autoLayout: hug("horizontal") });
  text(`${LIB}dialog-ht`, `${LIB}dialog-h`, "Dialogtitel");
  add(`${LIB}dialog-hx`, "instance", `${LIB}dialog-h`, { component: { componentId: button, overrides: [] } });
  add(`${LIB}dialog-body`, "frame", dialog, { autoLayout: hug("vertical", 4) });
  for (let i = 0; i < 10; i++) add(`${LIB}dialog-r${i}`, "instance", `${LIB}dialog-body`, { size: { x: 320, y: 48 }, component: { componentId: item, overrides: [] } });
  add(`${LIB}dialog-f`, "frame", dialog, { autoLayout: hug("horizontal") });
  add(`${LIB}dialog-ok`, "instance", `${LIB}dialog-f`, { component: { componentId: button, overrides: [], props: { lbl: "Speichern" } } });
  add(`${LIB}dialog-cancel`, "instance", `${LIB}dialog-f`, { component: { componentId: button, overrides: [], props: { lbl: "Abbrechen" } } });

  // DialogApp: Dialog-Instanz mit Overrides + Rahmen
  const dlgapp = `${LIB}dlgapp`;
  add(dlgapp, "component", libPage, { name: "DialogApp", size: { x: 520, y: 700 }, library: { id: libId, key: "dlgapp", version: 1 } });
  const appDialogOv: InstanceOverride[] = [
    { path: [keyOf(`${LIB}dialog-h`), keyOf(`${LIB}dialog-ht`)], props: { text: tx("App-Dialog") } },
    ...Array.from({ length: 10 }, (_, i) => ({ path: [keyOf(`${LIB}dialog-body`), keyOf(`${LIB}dialog-r${i}`), keyOf(`${LIB}item-t1`)], props: { text: tx(`Eintrag ${i}`) } })),
  ];
  add(`${LIB}dlgapp-d`, "instance", dlgapp, { size: { x: 480, y: 640 }, constraints: { horizontal: "center", vertical: "center" }, component: { componentId: dialog, overrides: appDialogOv } });
  add(`${LIB}dlgapp-frame`, "rectangle", dlgapp, { size: { x: 520, y: 4 } });

  // App Shell: Kopf mit 8 Knöpfen, Navigation mit 20 Zeilen, Inhalt mit DialogApp
  const shell = `${LIB}shell`;
  add(shell, "component", libPage, { name: "App Shell", size: { x: 1440, y: 900 }, fills: [color(0.95, 0.95, 0.95)], library: { id: libId, key: "shell", version: 1 } });
  add(`${LIB}shell-h`, "frame", shell, { autoLayout: hug("horizontal"), size: { x: 1440, y: 56 } });
  for (let i = 0; i < 8; i++) add(`${LIB}shell-hb${i}`, "instance", `${LIB}shell-h`, { component: { componentId: button, overrides: [], props: { lbl: `Menü ${i}` } } });
  add(`${LIB}shell-nav`, "frame", shell, { autoLayout: hug("vertical", 2), size: { x: 320, y: 844 } });
  for (let i = 0; i < 20; i++) add(`${LIB}shell-n${i}`, "instance", `${LIB}shell-nav`, { size: { x: 320, y: 48 }, component: { componentId: item, overrides: [] } });
  add(`${LIB}shell-c`, "frame", shell, { size: { x: 1120, y: 844 }, transform: [1, 0, 0, 1, 320, 56] });
  add(`${LIB}shell-dlgapp`, "instance", `${LIB}shell-c`, { size: { x: 520, y: 700 }, constraints: { horizontal: "center", vertical: "center" }, component: { componentId: dlgapp, overrides: [] } });

  // Füllmasse der Bibliothek: Muster-Komponenten (je ~120 Knoten, mit Instanzen) bis zur Zielgröße abzüglich Client
  const screensPerPage = opts.screensPerPage ?? 25;
  const pageCount = opts.pages ?? 8;
  const clientPerScreen = 1 + 1 + 30; // Bildschirm, Shell-Instanz, eigene Ebenen
  const clientNodes = pageCount * (1 + screensPerPage * clientPerScreen);
  let pattern = 0;
  while (count < target - clientNodes) {
    const p = `${LIB}pat${pattern++}`;
    add(p, "component", libPage, { name: `Pattern ${pattern}`, size: { x: 400, y: 400 }, transform: [1, 0, 0, 1, (pattern % 30) * 500, 2000 + Math.floor(pattern / 30) * 500], library: { id: libId, key: `pat${pattern}`, version: 1 } });
    for (let g = 0; g < 6; g++) {
      const grp = `${p}-g${g}`;
      add(grp, "frame", p, { autoLayout: hug("vertical", 4) });
      for (let r = 0; r < 6; r++) {
        const row = `${grp}-r${r}`;
        add(row, "frame", grp, { autoLayout: hug("horizontal") });
        text(`${row}-t`, row, `Zeile ${r}`);
        add(`${row}-rect`, "rectangle", row, { fills: [color(0.8, 0.8, 0.8)], cornerRadius: 4 });
        if (r % 2 === 0) add(`${row}-b`, "instance", row, { component: { componentId: button, overrides: [] } });
      }
    }
  }

  // Client: Seiten mit Bildschirmen, je eine App-Shell-Instanz mit Overrides und abgeleiteten Werten
  const pages: NodeId[] = [], screens: NodeId[] = [], shellInstances: NodeId[] = [];
  const shellOv = (s: number): InstanceOverride[] => [
    { path: [keyOf(`${LIB}shell-h`), keyOf(`${LIB}shell-hb0`), keyOf(`${LIB}button-t`)], props: { text: tx(`Start ${s}`) } },
    ...Array.from({ length: 6 }, (_, i) => ({ path: [keyOf(`${LIB}shell-nav`), keyOf(`${LIB}shell-n${i}`), keyOf(`${LIB}item-t2`)], props: { text: tx(`Navigation ${s}.${i}`) } })),
    { path: [keyOf(`${LIB}shell-c`), keyOf(`${LIB}shell-dlgapp`), keyOf(`${LIB}dlgapp-d`), keyOf(`${LIB}dialog-h`), keyOf(`${LIB}dialog-ht`)], props: { text: tx(`Fachdialog ${s}`) } },
    { path: [keyOf(`${LIB}shell-c`), keyOf(`${LIB}shell-dlgapp`), keyOf(`${LIB}dlgapp-d`), keyOf(`${LIB}dialog-body`), keyOf(`${LIB}dialog-r3`)], props: { visible: false } },
  ];
  const shellDerived = (s: number): InstanceOverride[] => Array.from({ length: 12 }, (_, i) => ({
    path: [keyOf(`${LIB}shell-nav`), keyOf(`${LIB}shell-n${i}`)], props: { transform: [1, 0, 0, 1, 0, i * 50 + (s % 3)], size: { x: 320, y: 48 } },
  }));
  for (let pg = 0; pg < pageCount; pg++) {
    const page = `p${pg}`;
    add(page, "page", "0:0", { name: `Seite ${pg}` });
    pages.push(page);
    for (let s = 0; s < screensPerPage; s++) {
      const scr = `${page}-s${s}`;
      add(scr, "frame", page, { name: `Bildschirm ${s}`, size: { x: 1440, y: 900 }, transform: [1, 0, 0, 1, (s % 5) * 1600, Math.floor(s / 5) * 1100], fills: [color(1, 1, 1)], clipsContent: true });
      screens.push(scr);
      const inst = `${scr}-shell`;
      add(inst, "instance", scr, { name: "App Shell", size: { x: 1440, y: 900 }, component: { componentId: shell, overrides: shellOv(s) }, derived: { instance: shellDerived(s) } });
      shellInstances.push(inst);
      for (let k = 0; k < 30; k++) add(`${scr}-o${k}`, k % 3 ? "rectangle" : "text", scr, k % 3 ? { fills: [color(0.5, 0.5, 0.5)] } : { text: { characters: `Text ${k}`, autoResize: "width-and-height", style }, size: { x: 60, y: 18 } });
      // Prototyp: zum nächsten Bildschirm
      if (s + 1 < screensPerPage) nodes[inst]!.prototype = { interactions: [{ trigger: "click", actions: [{ type: "navigate", target: `${page}-s${s + 1}` }] }] };
    }
  }
  if (screens[0]) nodes[screens[0]]!.prototype = { ...nodes[screens[0]]!.prototype, start: { name: "Ablauf" } };

  if (!LIB) for (const n of Object.values(nodes)) delete n.library;
  const doc: MoqliDocument = { modelVersion: MODEL_VERSION, name: "Groß", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {}, nodes };
  return { doc, ids: { appShell: shell, dialogApp: dlgapp, dialog, libPage, pages, screens, shellInstances } };
}
