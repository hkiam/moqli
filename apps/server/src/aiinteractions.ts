/**
 * KI-Aufgabe „Interaktionen vorschlagen“ (Welle 10.3): Aus den Namen der Bildschirme, den Texten von Knöpfen und
 * Links und dem Aufbau einer Seite schlägt das Modell Prototyp-Verbindungen vor (Klick → zu Bildschirm).
 *
 * Reine Logik ohne Server-Dienste, damit sie mit einem Schein-Modell testbar ist:
 * `interactionContext` sammelt Bildschirme und klickbare Kandidaten, `interactionMessages` baut die Anfrage,
 * `validateInteractions` prüft die Antwort (nur bekannte Quellen und Ziele, keine Verbindung in den eigenen
 * Bildschirm, keine doppelten Quellen). Angewendet wird im Editor als ein Rückgängig-Schritt.
 */
import type { MoqliDocument, Node, NodeId } from "@moqli/model";
import type { ChatMessage } from "./ai.ts";

/** Klickbarer Kandidat in einem Bildschirm */
export interface InteractionCandidate {
  id: NodeId;
  /** Bildschirm (oberster Frame der Seite), in dem er liegt */
  frame: NodeId;
  type: Node["type"];
  name: string;
  /** sichtbarer Text (Knopf-, Link- oder Menütext); bei Instanzen der Name der Komponente */
  text?: string;
}

export interface InteractionScreen { id: NodeId; name: string; w: number; h: number; candidates: InteractionCandidate[] }

export interface InteractionContext {
  pageId: NodeId;
  screens: InteractionScreen[];
  /** alle Kandidaten nach ID */
  candidates: Map<NodeId, InteractionCandidate>;
  /** schon vorhandene Verbindungen (Quelle → Ziel), damit das Modell den Ablauf kennt */
  existing: { from: NodeId; to: NodeId }[];
  /** Kandidaten oder Bildschirme wurden gekürzt */
  truncated: boolean;
}

/** geprüfter Vorschlag: Klick auf `from` navigiert zu `to` */
export interface InteractionSuggestion {
  from: NodeId;
  to: NodeId;
  /** Bildschirm der Quelle */
  fromFrame: NodeId;
  /** Anzeige: Text oder Name der Quelle, Name des Ziels */
  label: string;
  target: string;
  /** kurze Begründung des Modells */
  reason: string;
}

const SCREEN_TYPES = new Set<Node["type"]>(["frame", "component", "instance"]);
/** Namen, die auf etwas Klickbares deuten (deutsch und englisch) */
const CLICKY = /button|btn|knopf|schaltfl|link|tab\b|tabs|nav|menu|menü|card|karte|kachel|item|eintrag|cta|back|zurück|close|schließen|weiter|next|login|anmeld|submit|absend|icon/i;
const MAX_TEXT = 40;

const textOf = (n: Node) => n.text?.characters.replace(/\s+/g, " ").trim() ?? "";

/** Texte unterhalb eines Knotens (sichtbar, kurz) */
function textsBelow(children: Map<NodeId, Node[]>, n: Node, out: string[] = [], depth = 0): string[] {
  if (depth > 6 || out.length >= 3) return out;
  for (const c of children.get(n.id) ?? []) {
    if (!c.visible) continue;
    const t = textOf(c);
    if (c.type === "text" && t) out.push(t.slice(0, MAX_TEXT));
    else textsBelow(children, c, out, depth + 1);
    if (out.length >= 3) break;
  }
  return out;
}

const countBelow = (children: Map<NodeId, Node[]>, id: NodeId, limit: number): number => {
  let k = 0;
  const walk = (x: NodeId) => { for (const c of children.get(x) ?? []) { if (++k > limit) return; walk(c.id); } };
  walk(id);
  return k;
};

const hasPaint = (n: Node) => n.fills.some((p) => p.visible) || !!n.stroke?.paints.some((p) => p.visible);
const hasLink = (n: Node) => (n.prototype?.interactions?.length ?? 0) > 0;

/**
 * Kandidaten einer Seite: Instanzen, Rahmen mit „klickbarem“ Namen, knopfartige Rahmen (Füllung oder Kontur,
 * wenige Kinder, ein kurzer Text) und kurze freistehende Texte (Links). Ebenen, die schon eine Interaktion haben,
 * bleiben draußen – der Vorschlag ergänzt nur.
 */
export function interactionContext(doc: MoqliDocument, children: Map<NodeId, Node[]>, pageId: NodeId, opts: { maxScreens?: number; maxPerScreen?: number } = {}): InteractionContext {
  const maxScreens = opts.maxScreens ?? 40, maxPer = opts.maxPerScreen ?? 40;
  const tops = (children.get(pageId) ?? []).filter((n) => n.visible && SCREEN_TYPES.has(n.type));
  let truncated = tops.length > maxScreens;
  const screens: InteractionScreen[] = [];
  const candidates = new Map<NodeId, InteractionCandidate>();
  const existing: { from: NodeId; to: NodeId }[] = [];
  const topIds = new Set(tops.map((t) => t.id));

  const collectLinks = (n: Node) => {
    for (const i of n.prototype?.interactions ?? []) for (const a of i.actions) if ((a.type === "navigate" || a.type === "overlay") && a.target && topIds.has(a.target)) existing.push({ from: n.id, to: a.target });
  };

  for (const top of tops.slice(0, maxScreens)) {
    const list: InteractionCandidate[] = [];
    const add = (n: Node, text?: string) => {
      if (list.length >= maxPer) { truncated = true; return; }
      const c: InteractionCandidate = { id: n.id, frame: top.id, type: n.type, name: n.name, ...(text ? { text } : {}) };
      list.push(c);
      candidates.set(n.id, c);
    };
    collectLinks(top);
    const walk = (n: Node, depth: number) => {
      for (const c of children.get(n.id) ?? []) {
        if (!c.visible) continue;
        collectLinks(c);
        if (hasLink(c)) continue;
        if (c.type === "instance") {
          const comp = c.component ? doc.nodes[c.component.componentId] : undefined;
          const own = textsBelow(children, c);
          add(c, own[0] ?? (comp && comp.name !== c.name ? comp.name : undefined));
          continue;
        }
        if (c.type === "text") {
          const t = textOf(c);
          if (t && t.length <= MAX_TEXT) add(c, t);
          continue;
        }
        if (c.type === "frame" || c.type === "group" || c.type === "component") {
          const texts = textsBelow(children, c);
          const small = countBelow(children, c.id, 6) <= 5;
          if (CLICKY.test(c.name) && (texts.length || small)) { add(c, texts[0]); continue; }
          if (small && texts.length === 1 && hasPaint(c)) { add(c, texts[0]); continue; }
        }
        if (depth < 8) walk(c, depth + 1);
      }
    };
    walk(top, 0);
    screens.push({ id: top.id, name: top.name, w: Math.round(top.size.x), h: Math.round(top.size.y), candidates: list });
  }
  return { pageId, screens, candidates, existing, truncated };
}

/** Anfrage an das Modell: Bildschirme mit Kandidaten, vorhandene Verbindungen, optional eine Anweisung */
export function interactionMessages(ctx: InteractionContext, prompt?: string): ChatMessage[] {
  const screens = ctx.screens.map((s) => ({ id: s.id, name: s.name, size: `${s.w}×${s.h}`, elements: s.candidates.map((c) => ({ id: c.id, type: c.type, name: c.name, ...(c.text ? { text: c.text } : {}) })) }));
  const system = [
    "Du bist Prototyping-Expertin in einem Figma-ähnlichen Editor. Du verbindest die Bildschirme einer Seite zu einem klickbaren Prototyp.",
    "Leite aus den Namen der Bildschirme, den Texten der Knöpfe, Links, Tabs und Menüeinträge und dem Aufbau ab, wohin ein Klick führt",
    "(z. B. „Anmelden“ → Startseite, „Zurück“ → vorheriger Bildschirm im Ablauf, Tab „Profil“ → Bildschirm „Profil“, Karte in einer Liste → Detailseite).",
    "Regeln: Quelle (from) ist immer die ID eines Elements aus „elements“, Ziel (to) immer die ID eines anderen Bildschirms. Nie in den eigenen Bildschirm verlinken.",
    "Nur Verbindungen vorschlagen, die eindeutig aus Text oder Namen folgen – lieber weniger als geraten. Je Element höchstens eine Verbindung.",
    "Antworte nur mit JSON: {\"links\": [{\"from\": \"<Element-ID>\", \"to\": \"<Bildschirm-ID>\", \"reason\": \"<kurz auf Deutsch>\"}], \"summary\": \"<ein Satz auf Deutsch>\"}.",
  ].join(" ");
  const user = [
    `Bildschirme der Seite mit klickbaren Elementen (JSON${ctx.truncated ? ", gekürzt" : ""}):\n${JSON.stringify(screens)}`,
    ctx.existing.length ? `Schon vorhandene Verbindungen (nicht wiederholen):\n${JSON.stringify(ctx.existing)}` : "Es gibt noch keine Verbindungen.",
    prompt?.trim() ? `Zusätzliche Anweisung: ${prompt.trim()}` : "",
  ].filter(Boolean).join("\n\n");
  return [{ role: "system", content: system }, { role: "user", content: user }];
}

/** Antwort des Modells prüfen; Ungültiges fällt still heraus (gezählt in `dropped`) */
export function validateInteractions(ctx: InteractionContext, raw: unknown): { links: InteractionSuggestion[]; summary: string; dropped: number } {
  const obj = (raw && typeof raw === "object" ? raw : {}) as { links?: unknown; summary?: unknown };
  const list = Array.isArray(obj.links) ? obj.links : [];
  const screens = new Map(ctx.screens.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const links: InteractionSuggestion[] = [];
  let dropped = 0;
  for (const item of list.slice(0, 200)) {
    const l = (item && typeof item === "object" ? item : {}) as { from?: unknown; to?: unknown; reason?: unknown };
    const from = typeof l.from === "string" ? l.from : "", to = typeof l.to === "string" ? l.to : "";
    const c = ctx.candidates.get(from);
    const target = screens.get(to);
    if (!c || !target || c.frame === to || seen.has(from)) { dropped++; continue; }
    seen.add(from);
    links.push({ from, to, fromFrame: c.frame, label: c.text || c.name || "(ohne Namen)", target: target.name || "(ohne Namen)", reason: typeof l.reason === "string" ? l.reason.slice(0, 200) : "" });
  }
  const summary = typeof obj.summary === "string" && obj.summary.trim() ? obj.summary.trim().slice(0, 300)
    : links.length ? `${links.length} ${links.length === 1 ? "Verbindung" : "Verbindungen"} vorgeschlagen` : "Keine passenden Verbindungen gefunden";
  return { links, summary, dropped };
}
