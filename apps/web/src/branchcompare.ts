/**
 * Branch-Vergleich mit Bildern (Welle 13.2): welche obersten Ebenen sich vorher/nachher vergleichen lassen, woher die
 * Bilder kommen und was die Rückmeldung nach „Review anfragen“ sagt. Reine Logik ohne React.
 */
export type BranchSide = "base" | "main" | "branch";
export interface DiffNode { id: string; name: string; change: "added" | "removed" | "changed"; frame: { id: string; name: string } | null }
export interface CompareTarget { id: string; name: string; status: "added" | "removed" | "changed"; count: number }

/** Je oberster Ebene (Frame auf der Seite) ein Ziel; neu bzw. gelöscht, wenn die Ebene selbst neu bzw. gelöscht ist */
export function compareTargets(nodes: DiffNode[]): CompareTarget[] {
  const out = new Map<string, CompareTarget>();
  for (const n of nodes) {
    if (!n.frame) continue;
    const t = out.get(n.frame.id) ?? { id: n.frame.id, name: n.frame.name, status: "changed" as const, count: 0 };
    t.count++;
    if (n.id === n.frame.id && n.change !== "changed") t.status = n.change;
    out.set(n.frame.id, t);
  }
  return [...out.values()];
}

/** Bild einer Ebene in einem Stand des Branch-Vergleichs */
export function branchImageUrl(branchId: string, side: BranchSide, nodeId: string, scale = 1): string {
  return `/api/files/${branchId}/branch/render.png?${new URLSearchParams({ side, node: nodeId, scale: String(scale) })}`;
}

/** Bildquellen für den Vergleichsdialog: Branch-Seite vergleicht Abzweigung ↔ Branch, Hauptdatei-Seite Abzweigung ↔ Hauptdatei */
export function compareImages(branchId: string, side: "branch" | "main", nodeId: string) {
  return {
    before: branchImageUrl(branchId, "base", nodeId), beforeLabel: "Bei der Abzweigung",
    after: branchImageUrl(branchId, side, nodeId), afterLabel: side === "branch" ? "Im Branch" : "In der Hauptdatei",
  };
}

/** Rückmeldung nach „Review anfragen“ – ohne E-Mail-Versand sauber nur der Hinweis am Branch */
export function reviewRequestNote(r: { requested: string[]; mailed: boolean }): string {
  const n = r.requested.length;
  if (!n) return "Review angefragt";
  if (r.mailed) return `Review angefragt – E-Mail an ${n === 1 ? "eine prüfende Person" : `${n} Prüfende`} verschickt`;
  return `Review angefragt – ${n === 1 ? "die prüfende Person sieht" : `${n} Prüfende sehen`} die Anfrage in der Glocke und am Branch (E-Mail-Versand ist nicht eingerichtet)`;
}
