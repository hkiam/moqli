/**
 * KI-Aktionen dort, wo man arbeitet (Welle 10.2) und „Interaktionen vorschlagen“ (Welle 10.3) – reine Logik ohne React:
 * Aufträge für Benennen, Übersetzen, Umschreiben, Kürzen und Leichte Sprache, das KI-Untermenü für die
 * Kontextmenüs der Fläche und der Ebenenliste, die Reiter des Aktionen-Panels und das Übernehmen vorgeschlagener
 * Prototyp-Verbindungen als ein Rückgängig-Schritt.
 */
import type { MoqliDocument, Node, NodeId, PrototypeInteraction } from "@moqli/model";
import type { MenuEntry } from "./ContextMenu.tsx";

export type AiTaskName = "rename" | "rewrite" | "translate" | "prompt" | "generate" | "variants";

/** Auftrag an die KI (Palette, Kontextmenü) */
export interface AiAction { kind: "ai"; task: AiTaskName; prompt?: string; language?: string; title: string }

export const EASY = "In Leichte Sprache übertragen (Regeln des Netzwerks Leichte Sprache): kurze Sätze, ein Gedanke pro Satz, bekannte Wörter, keine Abkürzungen, keine Fremdwörter, aktiv statt passiv. Für Texte in anderen Sprachen: die einfache Sprache dieser Sprache.";
export const SHORTEN = "Deutlich kürzen (etwa die Hälfte, mindestens ein Drittel kürzer), Kernaussage und Ton behalten, keine Informationen erfinden.";
export const REWRITE = "Verständlicher, klarer und natürlicher formulieren; Länge und Ton ungefähr beibehalten.";
export const LANGUAGES = ["Englisch", "Deutsch", "Französisch", "Spanisch", "Italienisch", "Niederländisch", "Polnisch", "Türkisch", "Ukrainisch", "Arabisch"];

export const AI_ACTIONS = {
  rename: (): AiAction => ({ kind: "ai", task: "rename", title: "Ebenen benennen" }),
  translate: (language: string): AiAction => ({ kind: "ai", task: "translate", language, title: `Übersetzen nach ${language}` }),
  rewrite: (how?: string): AiAction => ({ kind: "ai", task: "rewrite", prompt: how?.trim() || REWRITE, title: how?.trim() ? `Texte umschreiben: ${how.trim()}` : "Texte umschreiben" }),
  shorten: (): AiAction => ({ kind: "ai", task: "rewrite", prompt: SHORTEN, title: "Texte kürzen" }),
  easy: (): AiAction => ({ kind: "ai", task: "rewrite", prompt: EASY, title: "Leichte Sprache" }),
};

/** Laufbeschriftung für die Fortschrittsanzeige */
export function runLabel(a: AiAction): string {
  if (a.task === "translate") return `Übersetze nach ${a.language} …`;
  if (a.task === "rename") return "Benenne Ebenen …";
  if (a.task === "rewrite") return `${a.title} …`;
  return "KI arbeitet …";
}

export interface AiMenuState {
  /** KI eingerichtet und nicht abgeschaltet */
  enabled: boolean;
  /** von der Verwaltung abgeschaltet: Einträge ausblenden */
  disabled?: boolean;
  /** Auswahl enthält Texte (sonst sind die Text-Aktionen grau) */
  hasText: boolean;
  /** gerade läuft ein KI-Auftrag */
  busy?: boolean;
  run(a: AiAction): void;
}

/**
 * KI-Untermenü für Fläche und Ebenenliste (wie Figma „Actions“ im Kontextmenü). Abgeschaltet: kein Eintrag;
 * ohne Anbieter: ein grauer Hinweis, damit man weiß, warum es fehlt.
 */
export function aiMenu(s: AiMenuState): MenuEntry {
  if (s.disabled) return null;
  if (!s.enabled) return { label: "KI", items: [{ label: "KI ist nicht eingerichtet", disabled: true }] };
  const off = !!s.busy;
  const noText = off || !s.hasText;
  return {
    label: "KI", items: [
      { label: "Ebenen benennen", disabled: off, onClick: () => s.run(AI_ACTIONS.rename()) },
      { label: "Übersetzen", disabled: noText, items: LANGUAGES.map((l): MenuEntry => ({ label: l, onClick: () => s.run(AI_ACTIONS.translate(l)) })) },
      "-",
      { label: "Umschreiben", disabled: noText, onClick: () => s.run(AI_ACTIONS.rewrite()) },
      { label: "Kürzen", disabled: noText, onClick: () => s.run(AI_ACTIONS.shorten()) },
      { label: "Leichte Sprache", disabled: noText, onClick: () => s.run(AI_ACTIONS.easy()) },
    ],
  };
}

/** Enthält die Auswahl (oder ein Nachkomme) einen Text? */
export function selectionHasText(doc: MoqliDocument, children: Map<NodeId, Node[]>, ids: string[]): boolean {
  const seen = new Set<string>();
  const stack = ids.filter((id) => !id.includes(";"));
  let k = 0;
  while (stack.length && k++ < 5000) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const n = doc.nodes[id];
    if (!n) continue;
    if (n.type === "text" && n.text?.characters.trim()) return true;
    for (const c of children.get(id) ?? []) stack.push(c.id);
  }
  return false;
}

// ---------- Aktionen-Panel (Reiter Alle, Assets, Plugins) ----------

export type ActionsTab = "all" | "assets" | "plugins";
export const ACTION_TABS: [ActionsTab, string][] = [["all", "Alle"], ["assets", "Assets"], ["plugins", "Plugins"]];

/** Suche: alle Wörter müssen im Text vorkommen; Treffer am Anfang zuerst */
export function searchItems<T extends { label: string; group?: string | undefined }>(items: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const words = q.split(/\s+/);
  return items.filter((i) => words.every((w) => `${i.label} ${i.group ?? ""}`.toLowerCase().includes(w)))
    .sort((a, b) => Number(!a.label.toLowerCase().startsWith(q)) - Number(!b.label.toLowerCase().startsWith(q)));
}

// ---------- Interaktionen vorschlagen (Welle 10.3) ----------

/** vom Server geprüfter Vorschlag (siehe apps/server/src/aiinteractions.ts) */
export interface InteractionSuggestion { from: string; to: string; fromFrame: string; label: string; target: string; reason: string }

/** Übergang wie beim Ziehen einer Verbindung im Prototyp-Modus */
const TRANSITION = { type: "dissolve" as const, duration: 0.3, easing: [0, 0, 0.58, 1] as [number, number, number, number] };

/**
 * Änderungen für die angenommenen Vorschläge: je Quelle eine Klick-Interaktion „Navigieren zu“ anhängen.
 * Quellen oder Ziele, die es inzwischen nicht mehr gibt, und Quellen, die inzwischen schon eine Klick-Navigation
 * haben, fallen weg (andere können parallel arbeiten).
 */
export function interactionPatch(doc: MoqliDocument, links: InteractionSuggestion[], accepted: ReadonlySet<string>): { patch: Record<NodeId, Partial<Node>>; applied: number; skipped: number } {
  const patch: Record<NodeId, Partial<Node>> = {};
  let applied = 0, skipped = 0;
  for (const l of links) {
    if (!accepted.has(l.from)) continue;
    const n = doc.nodes[l.from];
    const target = doc.nodes[l.to];
    const has = n?.prototype?.interactions?.some((i) => i.trigger === "click" && i.actions.some((a) => a.type === "navigate" || a.type === "overlay"));
    if (!n || !target || has || patch[l.from]) { skipped++; continue; }
    const list: PrototypeInteraction[] = [...(n.prototype?.interactions ?? []), { trigger: "click", actions: [{ type: "navigate", target: l.to, transition: TRANSITION }] }];
    patch[l.from] = { prototype: { ...(n.prototype ?? {}), interactions: list } };
    applied++;
  }
  return { patch, applied, skipped };
}

/** Vorschläge als Pfeile auf der Fläche (gestrichelt; abgewählte blass) */
export function suggestionLinks(links: InteractionSuggestion[], accepted: ReadonlySet<string>): { from: string; to: string; kind: "navigate"; suggested: true; off: boolean }[] {
  return links.map((l) => ({ from: l.from, to: l.to, kind: "navigate" as const, suggested: true as const, off: !accepted.has(l.from) }));
}

/** Vorschläge nach Bildschirm der Quelle gruppiert (Reihenfolge der Antwort) */
export function groupByScreen(links: InteractionSuggestion[], screenName: (id: string) => string): { screen: string; name: string; links: InteractionSuggestion[] }[] {
  const out = new Map<string, InteractionSuggestion[]>();
  for (const l of links) out.set(l.fromFrame, [...(out.get(l.fromFrame) ?? []), l]);
  return [...out].map(([screen, list]) => ({ screen, name: screenName(screen), links: list }));
}

/** Komponenten der Datei für den Reiter „Assets“: Sets und einzelne Komponenten (ohne versteckte „_…“/„.…“) */
export function localAssets(doc: MoqliDocument): { id: string; label: string; group: string }[] {
  const out: { id: string; label: string; group: string }[] = [];
  for (const n of Object.values(doc.nodes)) {
    if (/^[_.]/.test(n.name)) continue;
    if (n.type === "component-set") out.push({ id: n.id, label: n.name, group: "Komponentenset" });
    else if (n.type === "component" && doc.nodes[n.parentId ?? ""]?.type !== "component-set") out.push({ id: n.id, label: n.name, group: "Komponente" });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, "de"));
}

/** Komponenten aus dem Katalog der ganzen Datei (seitenweise geöffnete große Dateien, docs/19 Phase 2.5) – wie `localAssets` */
export function catalogAssets(idx: { groups: { items: { id: string; name: string; type: "component" | "component-set" }[] }[] }): { id: string; label: string; group: string }[] {
  return idx.groups.flatMap((g) => g.items).map((it) => ({ id: it.id, label: it.name, group: it.type === "component-set" ? "Komponentenset" : "Komponente" }))
    .sort((a, b) => a.label.localeCompare(b.label, "de"));
}
