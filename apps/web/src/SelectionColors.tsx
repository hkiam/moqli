/**
 * Inspektor-Abschnitt „Farben der Auswahl“ (wie „Selection colors“ in Figma): alle Volltonfarben der gewählten
 * Ebenen samt Unterebenen; Ändern, Binden an eine Variable oder Lösen wirkt auf alle Fundstellen auf einmal.
 */
import { useMemo, useState } from "react";
import { Button } from "@fluentui/react-components";
import { recolorPatches, selectionColors, type Node, type Paint, type ResolvedNode } from "@moqli/model";
import { ColorField, NumField, type ColorVariable } from "./PropertiesEditor.tsx";

type Solid = Extract<Paint, { type: "solid" }>;

/** Wie viele Farben zuerst gezeigt werden (Figma: einige, Rest über „Alle zeigen“) */
const FIRST = 8;

export function selectionHasColors(roots: ResolvedNode[]): boolean {
  return roots.length > 1 || roots.some((r) => r.children.length > 0);
}

export function SelectionColors({ roots, variables, onRecolor }: {
  roots: ResolvedNode[]; variables: ColorVariable[] | undefined;
  onRecolor(changes: { address: string; patch: Partial<Node> }[]): void;
}) {
  const colors = useMemo(() => selectionColors(roots), [roots]);
  const [showAll, setShowAll] = useState(false);
  const byAddress = useMemo(() => {
    const m = new Map<string, Node>();
    const walk = (r: ResolvedNode) => { m.set(r.address, r.node); r.children.forEach(walk); };
    roots.forEach(walk);
    return m;
  }, [roots]);
  if (!colors.length) return <p className="hint pad">Keine Volltonfarben in der Auswahl.</p>;
  const shown = showAll ? colors : colors.slice(0, FIRST);
  return (
    <section className="selection-colors">
      {shown.map((c, i) => {
        const paint: Solid = { type: "solid", color: c.color, opacity: c.opacity, visible: true, blendMode: "normal", ...(c.variableId ? { variable: { variableId: c.variableId } } : {}) };
        const apply = (q: Paint) => {
          if (q.type !== "solid") return;
          onRecolor(recolorPatches(c.refs, { color: q.color, opacity: q.opacity, ...(q.variable ? { variable: q.variable } : {}) }, (a) => byAddress.get(a)));
        };
        const label = `Farbe ${i + 1} der Auswahl`;
        return (
          <div key={c.key} className="selection-color" title={`${c.refs.length}× in der Auswahl`}>
            <ColorField label={label} paint={paint} variables={variables} onChange={apply} />
            {!c.variableId && <span className="paint-opacity"><NumField label="" value={Math.round(c.opacity * 100)} min={0} max={100} suffix="%" onCommit={(o) => apply({ ...paint, opacity: o / 100 })} /></span>}
            <span className="muted count">{c.refs.length}</span>
          </div>
        );
      })}
      {!showAll && colors.length > FIRST && <Button size="small" appearance="transparent" onClick={() => setShowAll(true)}>Alle {colors.length} Farben zeigen</Button>}
    </section>
  );
}
