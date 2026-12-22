/**
 * Zusammenfassung von Prüfbefunden (Barrierefreiheit, Linter): Zähler je Schwere, darunter Gruppen je Regel.
 * Fehler sind aufgeklappt, Warnungen zu, Hinweise erst auf Wunsch. In einer Gruppe stehen gleichnamige Ebenen
 * als eine Zeile mit Anzahl; ein Klick wählt die nächste davon.
 */
import { groupChecks, summarizeChecks, type CheckGroup, type CheckItem } from "@moqli/io-code";
import { Badge, Button } from "@fluentui/react-components";
import { useMemo, useRef, useState, type ReactNode } from "react";

const COLOR = { error: "danger", warning: "warning", info: "informative" } as const;
const PAGE = 30;

export function CheckSummaryBadges({ issues, showInfo }: { issues: CheckItem[]; showInfo: boolean }) {
  const s = summarizeChecks(issues);
  if (!s.total) return <Badge size="small" appearance="tint" color="success">keine Befunde</Badge>;
  return (
    <span className="check-badges">
      {s.errors > 0 && <Badge size="small" appearance="tint" color="danger">{s.errors} Fehler</Badge>}
      {s.warnings > 0 && <Badge size="small" appearance="tint" color="warning">{s.warnings} {s.warnings === 1 ? "Warnung" : "Warnungen"}</Badge>}
      {s.infos > 0 && (showInfo ? <Badge size="small" appearance="tint" color="informative">{s.infos} Hinweise</Badge> : <span className="hint">{s.infos} Hinweise</span>)}
      {!s.errors && !s.warnings && <Badge size="small" appearance="tint" color="success">nichts Wichtiges</Badge>}
    </span>
  );
}

export function CheckGroups<T extends CheckItem>({ issues, labels, showInfo, onSelect, entryAction, groupAction }: {
  issues: T[];
  labels: Record<string, string>;
  showInfo: boolean;
  onSelect(address: string): void;
  /** Zusatz je Zeile (z. B. „Beheben“) */
  entryAction?(items: T[]): ReactNode;
  /** Zusatz je Gruppe (z. B. „alle beheben“) */
  groupAction?(group: CheckGroup<T>): ReactNode;
}) {
  const groups = useMemo(() => groupChecks(issues).filter((g) => showInfo || g.severity !== "info"), [issues, showInfo]);
  if (!groups.length) return null;
  return (
    <div className="check-groups">
      {groups.map((g) => <Group key={`${g.severity}:${g.rule}`} group={g} label={labels[g.rule] ?? g.rule} onSelect={onSelect} {...(entryAction ? { entryAction } : {})} {...(groupAction ? { groupAction } : {})} />)}
    </div>
  );
}

function Group<T extends CheckItem>({ group: g, label, onSelect, entryAction, groupAction }: { group: CheckGroup<T>; label: string; onSelect(address: string): void; entryAction?(items: T[]): ReactNode; groupAction?(group: CheckGroup<T>): ReactNode }) {
  const [limit, setLimit] = useState(PAGE);
  const next = useRef(new Map<string, number>());
  const pick = (name: string, items: T[]) => {
    const k = next.current.get(name) ?? 0;
    onSelect(items[k % items.length]!.address);
    next.current.set(name, k + 1);
  };
  const first = g.entries[0]?.items[0];
  return (
    <details className="check-group" open={g.severity === "error"}>
      <summary title={first?.message}>
        <Badge size="small" appearance="tint" color={COLOR[g.severity]}>{label}</Badge>
        <span className="count">{g.count}</span>
        {g.entries.length < g.count && <span className="hint">unter {g.entries.length} Namen</span>}
        {groupAction?.(g)}
      </summary>
      <ul className="contrast-list">
        {g.entries.slice(0, limit).map((e) => (
          <li key={e.name} className={entryAction ? "has-fix" : undefined}>
            <button type="button" onClick={() => pick(e.name, e.items)} title={e.items.length > 1 ? `${e.items[0]!.message}\n${e.items.length}× – Klick wählt die nächste` : e.items[0]!.message}>
              <span className="name">{e.name}</span>
              {e.items.length > 1 && <span className="times">×{e.items.length}</span>}
            </button>
            {entryAction?.(e.items)}
          </li>
        ))}
      </ul>
      {g.entries.length > limit && <Button size="small" appearance="transparent" onClick={() => setLimit(limit + PAGE * 3)}>{g.entries.length - limit} weitere zeigen</Button>}
    </details>
  );
}
