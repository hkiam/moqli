/**
 * Regelwerk beim Anlegen (M-14): neue lokale Komponenten und Rahmen, die ein vorhandenes Muster des Designsets
 * nachbauen, werden je nach Regel `localComponents` gemeldet, nur mit Begründung zugelassen oder gesperrt – statt erst
 * hinterher im Prüfmodus aufzufallen. Die Ähnlichkeit ist bewusst einfach (Namensbestandteile, deutsch und englisch);
 * sie soll den Blick in die Bibliothek erzwingen, nicht jeden Nachbau erkennen.
 */

export type LocalComponentsGate = "off" | "warn" | "justify" | "block";
export const LOCAL_COMPONENT_GATES: LocalComponentsGate[] = ["off", "warn", "justify", "block"];

/** Mindestlänge einer Begründung (ein „weil“-Satz, kein „passt nicht“) */
export const MIN_JUSTIFICATION = 20;

/** Gleichbedeutende Begriffe auf einen Schlüssel abbilden (Fach-Screens sind deutsch, Designsets meist englisch) */
const SYNONYMS: Record<string, string> = {
  zeile: "row", row: "row", tabellenzeile: "row", datagridrow: "row",
  tabelle: "table", table: "table", datagrid: "table", grid: "table", liste: "list", list: "list", listview: "list",
  kopf: "header", kopfzeile: "header", kopfbereich: "header", header: "header", seitenkopf: "header", titelleiste: "header",
  fuss: "footer", fußzeile: "footer", fusszeile: "footer", footer: "footer",
  kachel: "card", karte: "card", card: "card", tile: "card",
  reiter: "tab", tab: "tab", tabs: "tab", registerkarte: "tab",
  feld: "field", eingabe: "field", eingabefeld: "field", field: "field", input: "field", textfield: "field", textbox: "field",
  schaltfläche: "button", schaltflaeche: "button", knopf: "button", button: "button",
  baum: "tree", tree: "tree", treeview: "tree", knoten: "item", eintrag: "item", item: "item", element: "item",
  dialog: "dialog", modal: "dialog", fenster: "dialog",
  menü: "menu", menue: "menu", menu: "menu", kontextmenü: "menu",
  suche: "search", search: "search", suchfeld: "search", filter: "filter", filterleiste: "filter",
  hinweis: "message", meldung: "message", message: "message", messagebar: "message", banner: "message", notice: "message",
  leiste: "bar", bar: "bar", toolbar: "toolbar", werkzeugleiste: "toolbar", menüband: "toolbar", ribbon: "toolbar", commandbar: "toolbar",
  navigation: "nav", nav: "nav", seitennavigation: "nav", navigator: "nav",
  schritt: "step", schritte: "step", step: "step", stepper: "step", wizard: "step", assistent: "step",
  auswahl: "select", dropdown: "select", select: "select", combobox: "select",
  kontrollkästchen: "checkbox", checkbox: "checkbox", optionsfeld: "radio", radio: "radio", schalter: "switch", switch: "switch", toggle: "switch",
  abzeichen: "badge", badge: "badge", status: "badge", chip: "badge", tag: "badge",
  brotkrumen: "breadcrumb", breadcrumb: "breadcrumb", pfad: "breadcrumb",
  seite: "page", page: "page", ansicht: "page",
  box: "box", rahmen: "box", panel: "box", bereich: "box", abschnitt: "section", section: "section",
};
/** Zu allgemein, um allein ein Muster zu kennzeichnen */
const WEAK = new Set(["box", "section", "item", "page", "bar", "badge", "mj", "local", "lokal", "neu", "new", "default", "variant", "state", "size", "type"]);

/** Namensbestandteile: Pfad/Varianten abtrennen, Camel-Case und Trenner zerlegen, Synonyme zusammenfassen */
export function nameTokens(name: string): string[] {
  const base = name.replace(/\[.*\]$/, "").split(",")[0]!.replace(/=.*$/, "");
  const words = base
    .replace(/([a-zäöü])([A-ZÄÖÜ])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-zäöüß0-9]+/)
    .filter((w) => w.length > 1 && !/^\d+$/.test(w));
  const out = new Set<string>();
  // auch zusammengesetzte Wörter ohne Trenner („Tabellenzeile“, „DataGrid Row“ → datagridrow)
  const joined = words.join("");
  if (SYNONYMS[joined]) out.add(SYNONYMS[joined]!);
  for (const w of words) out.add(SYNONYMS[w] ?? w);
  // deutsche Komposita mit bekanntem Grund- oder Bestimmungswort („Aktenzeile“ → row, „Baumknoten“ → tree, item)
  for (const w of words) for (const [k, v] of Object.entries(SYNONYMS)) if (k.length >= 4 && w.length > k.length + 2 && (w.endsWith(k) || w.startsWith(k))) out.add(v);
  return [...out];
}

export interface CatalogEntry { name: string; library?: string }
export interface PatternMatch { name: string; library?: string; score: number }

/**
 * Vorhandene Muster, die zu `name` passen. `strong` verlangt, dass alle aussagekräftigen Bestandteile des Musters im
 * Namen vorkommen (für Rahmen, die sonst zu oft anschlagen); sonst reicht ein gemeinsamer aussagekräftiger Bestandteil.
 */
export function similarPatterns(name: string, catalog: CatalogEntry[], opts: { strong?: boolean; limit?: number } = {}): PatternMatch[] {
  const mine = new Set(nameTokens(name));
  const out: PatternMatch[] = [];
  const seen = new Set<string>();
  for (const c of catalog) {
    const key = c.name.replace(/[,=].*$/, "").trim();
    if (seen.has(key.toLowerCase())) continue;
    const all = nameTokens(c.name);
    const theirs = all.filter((t) => !WEAK.has(t));
    if (!theirs.length) continue;
    const common = theirs.filter((t) => mine.has(t));
    if (!common.length) continue;
    // stark: auch die allgemeinen Bestandteile müssen passen („Kopf“ ist noch kein „Page Header“, „Seitenkopf“ schon)
    if (opts.strong && !all.every((t) => mine.has(t))) continue;
    seen.add(key.toLowerCase());
    out.push({ name: key, ...(c.library ? { library: c.library } : {}), score: common.length / theirs.length + common.length / 10 });
  }
  return out.sort((a, b) => b.score - a.score || a.name.length - b.name.length).slice(0, opts.limit ?? 5);
}

/** Ein anlegender Befehl, wie ihn propose_changes erhält (nur die hier gebrauchten Felder) */
export interface CreateLike { op: string; type?: string; ref?: string; props?: { name?: string }; justification?: string }

export interface CreateFinding {
  /** Index des Befehls in ops */
  index: number;
  kind: "component" | "frame";
  name: string;
  similar: PatternMatch[];
  justification?: string;
  /** Satz ist deswegen gesperrt (bei justify ohne Begründung bzw. block) */
  blocking: boolean;
  message: string;
}

/**
 * Prüft neue lokale Komponenten (create type component, component aus Rahmen, variants) und neue Rahmen, deren Name
 * ein Muster des Designsets trifft. Komponenten zählen immer – auch ohne Ähnlichkeit kennt das Designset sie nicht –,
 * Rahmen nur bei starker Ähnlichkeit.
 */
export function checkCreates(ops: CreateLike[], catalog: CatalogEntry[], gate: LocalComponentsGate, names?: (o: CreateLike) => string | undefined): CreateFinding[] {
  if (gate === "off") return [];
  const out: CreateFinding[] = [];
  ops.forEach((o, index) => {
    const isComponent = (o.op === "create" && o.type === "component") || o.op === "component" || o.op === "variants";
    const isFrame = o.op === "create" && o.type === "frame";
    if (!isComponent && !isFrame) return;
    const name = names?.(o) ?? o.props?.name ?? o.ref ?? "";
    if (!name) return;
    const similar = similarPatterns(name, catalog, { strong: isFrame });
    if (isFrame && !similar.length) return;
    const just = typeof o.justification === "string" ? o.justification.trim() : "";
    const justified = just.length >= MIN_JUSTIFICATION;
    const blocking = gate === "block" ? (isComponent || !justified) : gate === "justify" ? !justified : false;
    const pattern = similar.length ? ` Vorhanden: ${similar.map((s) => `„${s.name}“${s.library ? ` (${s.library})` : ""}`).join(", ")} – als Instanz verwenden.` : " Das Designset kennt sie nicht; vorher list_components durchsuchen.";
    const what = isComponent ? `Lokale Komponente „${name}“` : `Rahmen „${name}“ baut vermutlich ein Muster nach.`;
    const tail = gate === "block" && isComponent
      ? " Das Regelwerk sperrt lokale Komponenten; fehlt ein Muster, beim Designteam anfragen."
      : blocking ? ` Ohne Begründung (justification, mind. ${MIN_JUSTIFICATION} Zeichen) lässt das Regelwerk das nicht zu.`
        : justified ? ` Begründung: ${just}` : "";
    out.push({ index, kind: isComponent ? "component" : "frame", name, similar, ...(justified ? { justification: just } : {}), blocking, message: `Befehl ${index + 1}: ${isComponent ? `${what}.` : what}${pattern}${tail}` });
  });
  return out;
}
