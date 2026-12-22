/**
 * Prüfbefunde zusammenfassen (Linter, Barrierefreiheit): statt einer langen Liste Gruppen nach Schwere und Regel,
 * darin gleichnamige Ebenen zusammengelegt („Icon button ×12“). Fehler zuerst, innerhalb der Schwere die häufigste
 * Regel zuerst; so geht das Wichtige nicht unter tausenden Hinweisen unter.
 */
export type Severity = "error" | "warning" | "info";

export interface CheckItem { severity: Severity; rule: string; address: string; name: string; message: string }

export interface CheckEntry<T extends CheckItem> {
  /** Ebenenname (gleichnamige Ebenen derselben Regel zusammengelegt) */
  name: string;
  /** Befunde dieser Ebenen, in der Reihenfolge der Prüfung */
  items: T[];
}

export interface CheckGroup<T extends CheckItem> {
  severity: Severity;
  rule: T["rule"];
  count: number;
  entries: CheckEntry<T>[];
}

export interface CheckSummary { errors: number; warnings: number; infos: number; total: number }

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

export function groupChecks<T extends CheckItem>(issues: T[]): CheckGroup<T>[] {
  const groups = new Map<string, CheckGroup<T> & { byName: Map<string, CheckEntry<T>> }>();
  for (const i of issues) {
    const key = `${i.severity}\u0000${i.rule}`;
    let g = groups.get(key);
    if (!g) { g = { severity: i.severity, rule: i.rule, count: 0, entries: [], byName: new Map() }; groups.set(key, g); }
    g.count++;
    const name = i.name.trim() || i.address;
    let e = g.byName.get(name);
    if (!e) { e = { name, items: [] }; g.byName.set(name, e); g.entries.push(e); }
    e.items.push(i);
  }
  return [...groups.values()]
    .map(({ byName: _, ...g }) => ({ ...g, entries: g.entries.sort((a, b) => b.items.length - a.items.length) }))
    .sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.count - a.count);
}

export function summarizeChecks(issues: { severity: Severity }[]): CheckSummary {
  let errors = 0, warnings = 0, infos = 0;
  for (const i of issues) if (i.severity === "error") errors++; else if (i.severity === "warning") warnings++; else infos++;
  return { errors, warnings, infos, total: issues.length };
}
