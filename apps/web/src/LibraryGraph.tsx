/**
 * Abhängigkeitsgraph der Bibliotheken: Spalten von den Grundlagen (links) bis zu den Anwendungen (rechts).
 * Kanten zeigen vom Nutzer zur Bibliothek; veraltete Einbindungen gestrichelt und farbig, festgehaltene mit Schloss,
 * indirekte (nur über eine andere Bibliothek mitgekommen) gepunktet. Klick auf einen Knoten hebt seine Kette hervor.
 */
import { useMemo, useState } from "react";
import { Badge, Button } from "@fluentui/react-components";
import type { LibraryGraph } from "./api.ts";
import { navigate } from "./router.ts";
import { GRAPH_BOX, layoutGraph } from "./projectgraph.ts";
export { layoutGraph, projectGraph } from "./projectgraph.ts";

const { W, H } = GRAPH_BOX;

export function LibraryGraphView({ graph, highlight, scope, vertical = false }: { graph: LibraryGraph; highlight?: string; scope?: "project"; vertical?: boolean }) {
  const [sel, setSel] = useState<string>();
  const { pos, width, height } = useMemo(() => layoutGraph(graph, vertical), [graph, vertical]);
  // Kette des gewählten Knotens: alles, was er (indirekt) verwendet, und alles, was ihn verwendet
  const chain = useMemo(() => {
    if (!sel) return undefined;
    const set = new Set([sel]);
    const walk = (id: string, dir: "from" | "to") => {
      for (const e of graph.edges) if (e[dir] === id) { const o = dir === "from" ? e.to : e.from; if (!set.has(o)) { set.add(o); walk(o, dir); } }
    };
    walk(sel, "from"); walk(sel, "to");
    return set;
  }, [sel, graph]);
  const outdated = graph.edges.filter((e) => e.outdated).length;
  if (!graph.nodes.length) return <p className="hint">Noch keine Bibliotheken eingebunden. Bibliotheken werden im Editor unter „Bibliotheken“ veröffentlicht und eingebunden.</p>;
  const selected = graph.nodes.find((n) => n.id === sel);
  return (
    <div className="lib-graph">
      <p className="muted small">
        {graph.nodes.filter((n) => n.library).length} Bibliotheken · {graph.edges.length} Einbindungen{outdated ? ` · ${outdated} veraltet` : ""}.
        {" "}{vertical ? "Oben die Grundlagen, darunter was darauf aufbaut." : "Links die Grundlagen, rechts was darauf aufbaut."}{scope === "project" ? " Dateien des Projekts hervorgehoben, dazu ihre Grundlagen und wer seine Bibliotheken nutzt." : ""} Ein Klick hebt die Kette hervor.
      </p>
      {graph.cycles.length > 0 && <p className="error small">Kreis: {graph.cycles.map((c) => c.map((id) => graph.nodes.find((n) => n.id === id)?.name ?? id).join(" → ")).join("; ")}</p>}
      <div className="lib-graph-legend small muted">
        <span><i className="lg-line" /> aktuell</span><span><i className="lg-line outdated" /> veraltet</span><span><i className="lg-line indirect" /> indirekt</span><span>🔒 festgehalten</span>{highlight && <span><i className="lg-own" /> dieses Projekt</span>}
      </div>
      <div className="lib-graph-scroll">
        <svg width={width + (vertical ? 150 : 2)} height={height + 2} viewBox={`-1 -1 ${width + (vertical ? 150 : 2)} ${height + 2}`} role="img" aria-label="Abhängigkeitsgraph der Bibliotheken">
          {graph.edges.map((e) => {
            const a = pos.get(e.from), b = pos.get(e.to);
            if (!a || !b) return null;
            // Nutzer rechts, Bibliothek links: von der linken Kante des Nutzers zur rechten Kante der Bibliothek
            // senkrecht: von der Oberkante des Nutzers zur Unterkante der Bibliothek
            // über mehrere Ebenen: als Bogen rechts an den Knoten vorbei, je weiter, desto weiter außen (sonst deckungsgleich)
            const skip = vertical && a.x === b.x && Math.abs(a.y - b.y) > H + 50;
            const bow = skip ? 24 + 18 * Math.round(Math.abs(a.y - b.y) / (H + 44)) : 0;
            const [x1, y1, x2, y2] = skip ? [a.x + W, a.y + H / 2, b.x + W, b.y + H / 2] : vertical ? [a.x + W / 2, a.y, b.x + W / 2, b.y + H] : [a.x, a.y + H / 2, b.x + W, b.y + H / 2];
            const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
            const dim = chain && !(chain.has(e.from) && chain.has(e.to));
            const label = e.pinned !== null ? `🔒 v${e.pinned}` : e.version !== null ? `v${e.version}${e.outdated ? ` → v${e.latest}` : ""}` : "";
            return (
              <g key={`${e.from}>${e.to}`} className={`lg-edge${e.outdated ? " outdated" : ""}${e.indirect ? " indirect" : ""}${dim ? " dim" : ""}`}>
                <path d={skip ? `M${x1},${y1} C${x1 + bow * 1.33},${y1} ${x2 + bow * 1.33},${y2} ${x2},${y2}` : vertical ? `M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}` : `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} fill="none" />
                {label && <text x={skip ? x1 + bow + 4 : vertical ? mx + 6 : mx} y={vertical ? my + 4 : my - 4} textAnchor={vertical ? "start" : "middle"}>{label}</text>}
              </g>
            );
          })}
          {graph.nodes.map((n) => {
            const p = pos.get(n.id)!;
            const dim = chain && !chain.has(n.id);
            return (
              <g key={n.id} className={`lg-node${n.library ? " lib" : ""}${sel === n.id ? " sel" : ""}${dim ? " dim" : ""}${highlight && n.projectId === highlight ? " own" : ""}`} transform={`translate(${p.x},${p.y})`}
                tabIndex={0} role="button" aria-label={`${n.name}${n.library ? `, Bibliothek v${n.library.version}` : ""}`}
                onClick={() => setSel(sel === n.id ? undefined : n.id)} onKeyDown={(ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); setSel(sel === n.id ? undefined : n.id); } }}>
                <rect width={W} height={H} rx={8} />
                <text x={10} y={20} className="lg-name">{n.name.length > 26 ? `${n.name.slice(0, 25)}…` : n.name}</text>
                <text x={10} y={37} className="lg-sub">{n.project.length > 20 ? `${n.project.slice(0, 19)}…` : n.project}{n.library ? ` · v${n.library.version}` : ""}</text>
              </g>
            );
          })}
        </svg>
      </div>
      {selected && (
        <div className="lib-graph-detail">
          <strong>{selected.name}</strong> <span className="muted small">{selected.project}</span> {selected.library && <Badge size="small" appearance="tint">Bibliothek v{selected.library.version}</Badge>}
          <ul className="small">
            {graph.edges.filter((e) => e.from === selected.id).map((e) => <li key={e.to}>verwendet {graph.nodes.find((n) => n.id === e.to)?.name} {e.version !== null ? `v${e.version}` : "(noch nichts übernommen)"}{e.pinned !== null ? `, festgehalten auf v${e.pinned}` : ""}{e.outdated ? `, neueste v${e.latest}` : ""}{e.indirect ? " (indirekt)" : ""}</li>)}
            {graph.edges.filter((e) => e.to === selected.id).map((e) => <li key={e.from}>verwendet von {graph.nodes.find((n) => n.id === e.from)?.name}{e.version !== null ? ` (v${e.version})` : ""}</li>)}
          </ul>
          <Button size="small" onClick={() => navigate(`/file/${selected.id}`)}>Öffnen</Button>
        </div>
      )}
    </div>
  );
}
