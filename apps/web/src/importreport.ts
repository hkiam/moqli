/**
 * Importbericht für Menschen: der gespeicherte Bericht eines .fig-, Sketch- oder Penpot-Imports (GET
 * /api/files/:id/report) gruppiert nach Bereichen – übersprungene Ebenen, Prototyp, Füllungen und Effekte, Schriften,
 * Bibliotheken – mit Anzahl, Beispielebenen und einem nächsten Schritt. Reine Funktionen (ohne React), damit die
 * Gruppierung testbar bleibt. Ältere Berichte ohne `issues` werden aus den Warnungstexten abgeleitet.
 */

/** Hinweis einer Art aus dem Figma-Import (Form wie `ImportIssue` in packages/io-figma/src/import.ts) */
export interface ImportIssue {
  category: "layers" | "prototype" | "paints" | "effects" | "other";
  code: string;
  severity: "warning" | "info";
  message: string;
  count: number;
  examples: { nodeId: string; name: string; page?: string }[];
}

/** Gespeicherter Bericht, wie ihn der Server liefert (Figma, Sketch oder Penpot; leer bei Dateien aus Moqli) */
export interface StoredImportReport {
  source?: { kind?: string; version?: number; fileName?: string };
  warnings?: string[];
  issues?: ImportIssue[];
  externalComponents?: { componentId: string; uses: number }[];
  images?: { referenced: number; missing: string[] };
  skipped?: { softDeleted: number; orphaned: number };
  /** Sketch/Penpot: Ebenenarten, die nicht oder nur angenähert übernommen wurden */
  unsupported?: Record<string, number>;
}

export type ReportSectionId = "layers" | "prototype" | "paints" | "fonts" | "libraries" | "other";

export interface ReportItem {
  key: string;
  severity: "warning" | "info";
  message: string;
  count: number;
  examples: { nodeId: string; name: string; page?: string }[];
}

export interface ReportSection {
  id: ReportSectionId;
  title: string;
  /** Was man tun kann (deutsch, ein bis zwei Sätze) */
  next: string;
  items: ReportItem[];
}

export interface GroupedImportReport {
  /** Herkunft für die Überschrift, z. B. „Figma“ */
  sourceLabel: string;
  sections: ReportSection[];
  /** Arten mit Warnung (Inhalt fehlt oder wirkt anders) – die Zahl im Hinweis „Import mit n Hinweisen“ */
  warnings: number;
  /** Arten, die nur angenähert sind */
  infos: number;
}

/** Fehlende bzw. unvollständige Schriftfamilie (aus dem Schriftenbericht der Datei) */
export interface MissingFont { family: string; texts: number; status: "missing" | "partial" }
/** Unverknüpfte Kopien aus Figma-Bibliotheken (siehe LibrariesDialog › figmaCopies) */
export interface LibraryCopies { components: number; styles: number; variables: number; total: number }

/** Stammt die Datei aus einem Import (der Bericht hat eine Quelle)? Dateien aus Moqli haben einen leeren Bericht. */
export function hasImportReport(r: unknown): r is StoredImportReport {
  return !!r && typeof r === "object" && typeof (r as StoredImportReport).source?.kind === "string";
}

const SOURCE: Record<string, string> = { design: "Figma", figjam: "FigJam", slides: "Figma Slides", sketch: "Sketch", penpot: "Penpot" };

const TITLE: Record<ReportSectionId, string> = {
  layers: "Übersprungene Ebenen", prototype: "Prototyp", paints: "Füllungen und Effekte", fonts: "Schriften", libraries: "Bibliotheken", other: "Sonstiges",
};
const NEXT: Record<ReportSectionId, string> = {
  layers: "Diese Ebenen gibt es in Moqli nicht. Nachbauen – oder in Figma vorher in Frames umwandeln (z. B. Tabelle als Auto-Layout-Frame) und die Datei als neue Version hochladen.",
  prototype: "Im Modus „Prototyp“ die betroffenen Ebenen prüfen und fehlende Verbindungen neu anlegen.",
  paints: "Betroffene Ebenen auswählen und Füllung bzw. Effekt in Moqli neu setzen.",
  fonts: "Unveränderte Texte behalten ihre Form aus Figma; geänderte Texte werden mit Ersatzschrift gesetzt. Fehlende Schriften im Dialog „Schriften“ hochladen oder von Google Fonts übernehmen.",
  libraries: "Ist die Figma-Bibliothek in Moqli als Bibliothek veröffentlicht: unter „Bibliotheken“ aktivieren und „Figma-Kopien verknüpfen“ – dann bekommen die Kopien Updates.",
  other: "Meist ohne sichtbare Folgen. Fehlt etwas, die Datei in Figma neu als lokale Kopie speichern und als neue Version hochladen.",
};
const ORDER: ReportSectionId[] = ["layers", "prototype", "paints", "fonts", "libraries", "other"];

const CATEGORY: Record<ImportIssue["category"], ReportSectionId> = { layers: "layers", prototype: "prototype", paints: "paints", effects: "paints", other: "other" };

/** Ältere Berichte ohne `issues`: Warnungstexte des Figma-Imports nach Art zusammenfassen */
function legacyIssues(warnings: string[]): (ReportItem & { section: ReportSectionId })[] {
  const out = new Map<string, ReportItem & { section: ReportSectionId }>();
  const add = (section: ReportSectionId, key: string, message: string, nodeId?: string) => {
    let it = out.get(key);
    if (!it) { it = { section, key, severity: "warning", message, count: 0, examples: [] }; out.set(key, it); }
    it.count++;
    if (nodeId && it.examples.length < 5) it.examples.push({ nodeId, name: "" });
  };
  for (const w of warnings) {
    let m: RegExpExecArray | null;
    if ((m = /^Knotentyp (\S+) \(([^)]+)\) übersprungen$/.exec(w))) add("layers", `layer:${m[1]}`, `Ebenentyp „${m[1]}“ wird nicht unterstützt und wurde samt Inhalt übersprungen`, m[2]);
    else if ((m = /^Effekt (\S+) nicht unterstützt$/.exec(w))) add("paints", `effect:${m[1]}`, `Effekt ${m[1]} wird nicht unterstützt und wurde verworfen`);
    else if ((m = /^Paint-Typ (\S+) nicht unterstützt$/.exec(w))) add("paints", `paint:${m[1]}`, `Füllungsart ${m[1]} wird nicht unterstützt und wurde verworfen`);
    else if (w === "Musterfüllung ohne Quelle") add("paints", "paint:pattern-source", "Musterfüllung ohne Quelle verworfen");
    else if (/^Blob \d+/.test(w)) add("other", "geometry", "Geometrie fehlt oder ist nicht lesbar – betroffene Formen bleiben leer");
    else add("other", `text:${w}`, w);
  }
  return [...out.values()];
}

/**
 * Bericht gruppieren. `fonts` (fehlende Schriften der Organisation) und `copies` (Figma-Bibliothekskopien) kommen aus
 * dem Editor; ohne sie bleiben die Bereiche Schriften bzw. Kopien weg.
 */
export function groupImportReport(r: StoredImportReport, extra: { fonts?: MissingFont[] | undefined; copies?: LibraryCopies | undefined } = {}): GroupedImportReport {
  const items = new Map<ReportSectionId, ReportItem[]>();
  const push = (s: ReportSectionId, it: ReportItem) => items.set(s, [...(items.get(s) ?? []), it]);

  if (r.issues) {
    for (const i of r.issues) push(CATEGORY[i.category] ?? "other", { key: i.code, severity: i.severity, message: i.message, count: i.count, examples: i.examples });
  } else {
    for (const it of legacyIssues((r.warnings ?? []).filter((w) => !/^Knotentyp (VARIABLE|VARIABLE_SET) /.test(w)))) { const { section, ...rest } = it; push(section, rest); }
  }
  // Sketch/Penpot: nicht oder nur angenähert übernommene Ebenenarten
  for (const [kind, count] of Object.entries(r.unsupported ?? {})) {
    if (count > 0) push("layers", { key: `unsupported:${kind}`, severity: "warning", message: `Ebenenart „${kind}“ nicht oder nur angenähert übernommen`, count, examples: [] });
  }
  const missingImages = r.images?.missing.length ?? 0;
  if (missingImages) push("paints", { key: "images:missing", severity: "warning", message: missingImages === 1 ? "1 Bild fehlt in der Datei – die Füllung bleibt leer" : `${missingImages} Bilder fehlen in der Datei – die Füllungen bleiben leer`, count: missingImages, examples: [] });

  for (const f of extra.fonts ?? []) {
    push("fonts", {
      key: `font:${f.family}`, severity: "warning", count: f.texts, examples: [],
      message: f.status === "missing" ? `Schrift „${f.family}“ fehlt in der Organisation` : `Von „${f.family}“ fehlen einzelne Schnitte`,
    });
  }

  const ext = r.externalComponents ?? [];
  if (ext.length) {
    const uses = ext.reduce((a, c) => a + c.uses, 0);
    push("libraries", { key: "library:external", severity: "warning", count: uses, examples: [],
      message: `${uses} ${uses === 1 ? "Instanz zeigt" : "Instanzen zeigen"} auf ${ext.length === 1 ? "eine Komponente" : `${ext.length} Komponenten`} aus einer Bibliothek, die nicht in der Datei steckt – sie werden wie in Figma gezeichnet, lassen sich aber nicht zurücksetzen oder tauschen` });
  }
  const c = extra.copies;
  if (c && c.total > 0) {
    const parts = [c.components && `${c.components} ${c.components === 1 ? "Komponente" : "Komponenten"}`, c.styles && `${c.styles} ${c.styles === 1 ? "Stil" : "Stile"}`, c.variables && `${c.variables} ${c.variables === 1 ? "Variable" : "Variablen"}`].filter(Boolean);
    push("libraries", { key: "library:copies", severity: "info", count: c.total, examples: [],
      message: `${parts.join(", ").replace(/, ([^,]*)$/, " und $1")} ${c.total === 1 ? "ist eine Kopie" : "sind Kopien"} aus Figma-Bibliotheken (ohne Updates)` });
  }

  const sections: ReportSection[] = ORDER.flatMap((id) => {
    const list = items.get(id);
    if (!list?.length) return [];
    // Warnungen zuerst, dann nach Häufigkeit
    list.sort((a, b) => (a.severity === b.severity ? b.count - a.count : a.severity === "warning" ? -1 : 1));
    return [{ id, title: TITLE[id], next: NEXT[id], items: list }];
  });
  const all = sections.flatMap((s) => s.items);
  return {
    sourceLabel: SOURCE[r.source?.kind ?? ""] ?? (r.source?.kind ? r.source.kind : "Import"),
    sections,
    warnings: all.filter((i) => i.severity === "warning").length,
    infos: all.filter((i) => i.severity === "info").length,
  };
}

/** Text für den Hinweis nach dem Import, z. B. „Import mit 3 Hinweisen“; undefined, wenn nichts Wichtiges fehlt */
export function importNotice(g: GroupedImportReport): string | undefined {
  if (!g.warnings) return undefined;
  return `Import mit ${g.warnings} ${g.warnings === 1 ? "Hinweis" : "Hinweisen"}`;
}
