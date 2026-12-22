/**
 * Ablaufkarte: alle Bildschirme der Seite mit ihren Übergängen, automatisch in Spalten gelegt (Schritte ab dem Start).
 * Klick auf einen Bildschirm wählt ihn auf der Fläche; als Mermaid kopieren oder als SVG speichern für die Übergabe.
 */
import { useMemo, useState } from "react";
import { flowEdgeLabel, flowMermaid, type FlowMap } from "@moqli/model";
import { Button, Checkbox } from "@fluentui/react-components";
import { ArrowDownloadRegular, CopyRegular } from "@fluentui/react-icons";
import { Modal, notify } from "./ui.tsx";

const COL = 300, ROW = 300, BOX_W = 150, IMG_H = 220, PAD = 40, HEAD = 28;

export function FlowMapDialog({ map, thumb, onSelect, onClose }: {
  map: FlowMap; thumb(id: string): string | undefined; onSelect(id: string): void; onClose(): void;
}) {
  const [labels, setLabels] = useState(true);
  const sharedCount = map.edges.filter((e) => e.shared).length;
  const [showShared, setShowShared] = useState(sharedCount <= 4);
  const edges = useMemo(() => (showShared ? map.edges : map.edges.filter((e) => !e.shared)), [map, showShared]);
  const thumbs = useMemo(() => new Map(map.screens.map((s) => [s.id, thumb(s.id)])), [map, thumb]);
  const pos = useMemo(() => new Map(map.screens.map((s) => [s.id, { x: PAD + s.column * COL, y: PAD + HEAD + s.row * ROW }])), [map]);
  const rows = Math.max(1, ...map.screens.map((s) => s.row + 1));
  const W = PAD * 2 + Math.max(1, map.columns) * COL - (COL - BOX_W), H = PAD * 2 + HEAD + rows * ROW - (ROW - IMG_H - 24);
  const unreachable = map.screens.some((s) => s.column === map.columns - 1 && !map.edges.some((e) => e.to === s.id) && !s.start) && map.columns > 1;

  const svgText = () => document.querySelector(".flow-map svg")?.outerHTML ?? "";
  const save = (name: string, type: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const copyMermaid = () => {
    const md = flowMermaid(map);
    navigator.clipboard.writeText("```mermaid\n" + md + "```\n").then(() => notify("Ablauf als Mermaid kopiert – passt in Tickets, Pull Requests und Markdown.", "success"),
      () => { save("ablauf.mmd", "text/plain", md); notify("Zwischenablage gesperrt – Ablauf als Datei gespeichert.", "info"); });
  };

  const edgePath = (from: string, to: string, i: number) => {
    const a = pos.get(from)!, b = pos.get(to)!;
    const ay = a.y + IMG_H / 2 + ((i % 3) - 1) * 14, by = b.y + IMG_H / 2;
    if (b.x > a.x) {
      const x1 = a.x + BOX_W, x2 = b.x, dx = (x2 - x1) / 2;
      return { d: `M${x1} ${ay} C${x1 + dx} ${ay} ${x2 - dx} ${by} ${x2} ${by}`, lx: (x1 + x2) / 2, ly: (ay + by) / 2 };
    }
    // zurück bzw. gleiche Spalte: Bogen oberhalb
    const x1 = a.x + BOX_W / 2, x2 = b.x + BOX_W / 2, top = Math.min(a.y, b.y) - 18 - (i % 4) * 8;
    return { d: `M${x1} ${a.y} C${x1} ${top - 30} ${x2} ${top - 30} ${x2} ${b.y}`, lx: (x1 + x2) / 2, ly: top - 22 };
  };

  return (
    <Modal title="Ablaufkarte" onClose={onClose} wide>
      <div className="flow-map-bar">
        <span className="muted">{map.screens.length} Bildschirme · {map.edges.length} Übergänge{unreachable ? " · rechts: nicht erreichbar" : ""}</span>
        <Checkbox label="Auslöser zeigen" checked={labels} onChange={(_, d) => setLabels(!!d.checked)} />
        {sharedCount > 0 && <Checkbox label={`Globale Navigation (${sharedCount})`} checked={showShared} onChange={(_, d) => setShowShared(!!d.checked)} />}
        <Button size="small" icon={<CopyRegular />} onClick={copyMermaid}>Als Mermaid kopieren</Button>
        <Button size="small" icon={<ArrowDownloadRegular />} onClick={() => save("ablauf.svg", "image/svg+xml", svgText())}>SVG speichern</Button>
      </div>
      <div className="flow-map">
        {!map.edges.length && <p className="muted">Auf dieser Seite gibt es noch keine Übergänge. Im Modus Prototyp Verbindungen ziehen.</p>}
        <svg xmlns="http://www.w3.org/2000/svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`} fontFamily="Inter, system-ui, sans-serif">
          <defs>
            <marker id="flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#0d99ff" /></marker>
          </defs>
          <rect width={W} height={H} fill="#f5f5f5" />
          {Array.from({ length: map.columns }, (_, c) => (
            <text key={c} x={PAD + c * COL} y={PAD} fontSize="12" fill="#888">{c === map.columns - 1 && unreachable ? "Nicht erreichbar" : c === 0 ? "Start" : `Schritt ${c}`}</text>
          ))}
          {edges.map((e, i) => {
            const p = edgePath(e.from, e.to, i);
            return <path key={`e${i}`} d={p.d} fill="none" stroke="#0d99ff" strokeWidth="1.6" strokeDasharray={e.kind === "navigate" ? undefined : "5 4"} markerEnd="url(#flow-arrow)" opacity={e.conditional ? 0.6 : 1} />;
          })}
          {map.screens.map((s) => {
            const p = pos.get(s.id)!, src = thumbs.get(s.id);
            return (
              <g key={s.id} className="flow-screen" transform={`translate(${p.x} ${p.y})`} onClick={() => onSelect(s.id)} role="button" aria-label={`Bildschirm ${s.name} wählen`}>
                <rect width={BOX_W} height={IMG_H} rx="8" fill="#fff" stroke={s.start ? "#0d99ff" : "#ddd"} strokeWidth={s.start ? 2 : 1} />
                {src && <image href={src} x="4" y="4" width={BOX_W - 8} height={IMG_H - 8} preserveAspectRatio="xMidYMid meet" />}
                <text x="0" y={IMG_H + 16} fontSize="12" fontWeight="600" fill="#222">{s.start ? `▶ ${s.name}` : s.name}</text>
                {s.back && <text x={BOX_W} y={IMG_H + 16} fontSize="11" fill="#888" textAnchor="end">↩ zurück</text>}
              </g>
            );
          })}
          {labels && edges.map((e, i) => {
            const p = edgePath(e.from, e.to, i);
            const t = flowEdgeLabel(e);
            const w = t.length * 6 + 12;
            return (
              <g key={`l${i}`} transform={`translate(${p.lx - w / 2} ${p.ly - 9})`}>
                <title>{`${t} · ${e.viaName}`}</title>
                <rect width={w} height="18" rx="9" fill="#fff" stroke="#0d99ff" strokeWidth="0.8" />
                <text x={w / 2} y="12.5" fontSize="10.5" fill="#0b6fc2" textAnchor="middle">{t}</text>
              </g>
            );
          })}
        </svg>
      </div>
    </Modal>
  );
}
