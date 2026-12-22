/**
 * Ablaufkarte aus dem Prototyp: alle Bildschirme einer Seite mit den Übergängen zwischen ihnen (Auslöser,
 * auslösende Ebene, Bedingungen), automatisch in Spalten gelegt – Spalte = Schritte ab dem Startpunkt.
 * Dient als Übergabe- und Review-Artefakt (auch als Mermaid-Diagramm für Tickets und Doku).
 *
 * Interaktionen in Komponenten zählen für jeden Bildschirm, der eine Instanz davon enthält (z. B. Tab-Leisten);
 * in einer Instanz überschriebene Interaktionen (Prototyp-Overrides) gelten nur dort.
 */
import { buildChildIndex, childrenOf, type MoqliDocument, type Node, type NodeId, type PrototypeAction, type PrototypeTrigger } from "./index.ts";
import { prototypeLayers } from "./protoinstances.ts";

export interface FlowEdge {
  from: NodeId;
  to: NodeId;
  kind: "navigate" | "overlay" | "swap-overlay";
  trigger: PrototypeTrigger;
  /** Taste bei trigger „key“, Verzögerung in s bei „after-delay“ */
  detail?: string;
  /** auslösende Ebene */
  via: NodeId;
  viaName: string;
  /** liegt in einem Wenn/Sonst-Zweig */
  conditional?: boolean;
  /** globale Navigation: stammt aus einer Komponente oder liegt in einer Tab-Leiste bzw. einem Menü (gilt auf vielen Bildschirmen) */
  shared?: boolean;
}

export interface FlowScreen {
  id: NodeId;
  name: string;
  /** Spalte (Schritte ab dem Start), -1 = von keinem Start erreichbar */
  column: number;
  row: number;
  start?: string;
  /** hat „Zurück“ bzw. „Overlay schließen“ */
  back?: boolean;
}

export interface FlowMap { screens: FlowScreen[]; edges: FlowEdge[]; columns: number }

export const TRIGGER_SHORT: Record<PrototypeTrigger, string> = {
  click: "Tippen", hover: "Hover", press: "Drücken", "mouse-enter": "Maus hinein", "mouse-leave": "Maus hinaus", "after-delay": "Nach", drag: "Ziehen", key: "Taste",
  "swipe-left": "Wischen ←", "swipe-right": "Wischen →", "swipe-up": "Wischen ↑", "swipe-down": "Wischen ↓", "long-press": "Lange drücken", "pull-to-refresh": "Aktualisieren",
};

export const flowEdgeLabel = (e: FlowEdge) =>
  `${e.conditional ? "wenn … " : ""}${TRIGGER_SHORT[e.trigger]}${e.detail ? ` ${e.detail}` : ""}${e.kind === "navigate" ? "" : " (Overlay)"}`;

/** Container globaler Navigation */
const GLOBAL_NAV = /\b(tab ?bar|tab-?leiste|tabs|bottom ?nav\w*|navigation ?(bar|rail|drawer)|nav ?bar|sidebar|seitenleiste|men[uü])\b/i;

const SCREEN_TYPES = new Set<Node["type"]>(["frame", "component", "instance", "component-set"]);

export function flowMap(doc: MoqliDocument, pageId: NodeId, children: Map<NodeId, Node[]> = buildChildIndex(doc)): FlowMap {
  const tops = childrenOf(doc, pageId, children).filter((n) => n.visible && SCREEN_TYPES.has(n.type) && n.type !== "component-set");
  const ids = new Set(tops.map((n) => n.id));
  const edges: FlowEdge[] = [];
  const back = new Set<NodeId>();
  const seen = new Set<string>();

  for (const screen of tops) {
    // wirksame Interaktionen je Ebene: eigene, vom Master geerbte und in der Instanz überschriebene (Prototyp-Overrides)
    for (const l of prototypeLayers(doc, screen.id, { children })) {
      if (l.hidden) continue;
      const nav = l.names.slice(1).some((nm) => GLOBAL_NAV.test(nm));
      for (const { interaction: i, origin } of l.interactions) {
        const shared = origin === "inherited" || nav;
        const detail = i.trigger === "key" ? i.key : i.trigger === "after-delay" ? `${i.delay ?? 0} s` : undefined;
        const walk = (list: PrototypeAction[], conditional: boolean) => {
          for (const a of list) {
            if ((a.type === "navigate" || a.type === "overlay" || a.type === "swap-overlay") && a.target && ids.has(a.target) && a.target !== screen.id) {
              const key = `${screen.id}>${a.target}>${i.trigger}>${detail ?? ""}>${a.type}>${conditional}>${shared}`;
              if (!seen.has(key)) {
                seen.add(key);
                edges.push({ from: screen.id, to: a.target, kind: a.type, trigger: i.trigger, ...(detail ? { detail } : {}), via: l.address, viaName: l.node.name, ...(conditional ? { conditional } : {}), ...(shared ? { shared } : {}) });
              }
            }
            if (a.type === "back" || a.type === "close") back.add(screen.id);
            for (const b of a.branches ?? []) walk(b.actions, true);
          }
        };
        walk(i.actions, false);
      }
    }
  }

  // Spalten: Breitensuche ab den Startpunkten (sonst ab Bildschirmen ohne eingehende Übergänge, sonst dem ersten)
  const incoming = new Set(edges.map((e) => e.to));
  let starts = tops.filter((n) => n.prototype?.start);
  if (!starts.length) starts = tops.filter((n) => !incoming.has(n.id) && edges.some((e) => e.from === n.id));
  if (!starts.length && tops[0]) starts = [tops[0]];
  // erst entlang der eigentlichen Abläufe, dann über globale Navigation (sonst stünde alles in Schritt 1)
  const column = new Map<NodeId, number>();
  const bfs = (list: FlowEdge[], from: NodeId[]) => {
    let queue = from;
    while (queue.length) {
      const next: NodeId[] = [];
      for (const id of queue) for (const e of list) if (e.from === id && !column.has(e.to)) { column.set(e.to, column.get(id)! + 1); next.push(e.to); }
      queue = next;
    }
  };
  for (const n of starts) column.set(n.id, 0);
  bfs(edges.filter((e) => !e.shared), starts.map((n) => n.id));
  bfs(edges, [...column.keys()]);
  const y = (n: Node) => n.transform[5], x = (n: Node) => n.transform[4];
  const ordered = [...tops].sort((a, b) => y(a) - y(b) || x(a) - x(b));
  const rows = new Map<number, number>();
  const screens: FlowScreen[] = ordered.map((n) => {
    const c = column.get(n.id) ?? -1;
    const row = rows.get(c) ?? 0;
    rows.set(c, row + 1);
    return { id: n.id, name: n.name, column: c, row, ...(n.prototype?.start ? { start: n.prototype.start.name } : {}), ...(back.has(n.id) ? { back: true } : {}) };
  });
  const columns = Math.max(0, ...screens.map((s) => s.column + 1));
  // Unerreichbare in eine eigene Spalte ganz rechts
  for (const s of screens) if (s.column < 0) s.column = columns;
  return { screens, edges, columns: columns + (screens.some((s) => s.column === columns) ? 1 : 0) };
}

/** Mermaid-Flussdiagramm (für Tickets, Pull Requests, Doku) */
export function flowMermaid(map: FlowMap): string {
  const id = new Map(map.screens.map((s, i) => [s.id, `s${i + 1}`]));
  const q = (t: string) => `"${t.replace(/"/g, "'")}"`;
  const lines = ["flowchart LR"];
  for (const s of map.screens) lines.push(`  ${id.get(s.id)}[${q(s.start ? `▶ ${s.name}` : s.name)}]`);
  for (const e of map.edges) {
    const label = `${flowEdgeLabel(e)} · ${e.viaName}`;
    lines.push(`  ${id.get(e.from)} ${e.kind === "navigate" ? "-->" : "-.->"}|${q(label)}| ${id.get(e.to)}`);
  }
  return lines.join("\n") + "\n";
}
