/**
 * Chat je Code-Ebene (Welle 10.4) – reine Logik: Verlauf an der Ebene fortschreiben, Verlauf für die Anfrage,
 * Vorschlag übernehmen (Props und Repository bleiben) und Umfang einer Änderung (Zeilen dazu/weg).
 */
import type { CodeChatMessage, CodeLayer, CodeRepo } from "@moqli/model";

/** So viele Nachrichten bleiben an der Ebene gespeichert */
export const MAX_CHAT = 60;
/** So viele gehen als Verlauf mit der Anfrage mit */
export const HISTORY = 12;

export function appendChat(list: CodeChatMessage[] | undefined, ...msgs: CodeChatMessage[]): CodeChatMessage[] {
  return [...(list ?? []), ...msgs].slice(-MAX_CHAT);
}

/** Fingerabdruck von Quelltext und CSS (FNV-1a, 32 Bit, mit Länge) – vergleicht Code-Stände, ohne sie zu speichern */
export function codeFingerprint(code: { source: string; css?: string | undefined }): string {
  const text = `${code.source}\u0000${code.css ?? ""}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${(h >>> 0).toString(36)}-${text.length.toString(36)}`;
}

/** Was der Chat zu einem Vorschlag zeigt; „undone“ = übernommen und per ⌘Z zurückgenommen (Welle 17.1) */
export type ProposalState = "open" | "applied" | "undone" | "discarded";

/**
 * Stand eines Vorschlags gemessen am Dokument: Steht der Code nach dem Übernehmen wieder genau auf dem Stand
 * davor, ist er rückgängig gemacht (Rückgängig/Wiederholen ändert nur den Code, nicht den Chat-Verlauf). Spätere
 * eigene Änderungen am Code lassen den Vorschlag „übernommen“.
 */
export function proposalState(p: NonNullable<CodeChatMessage["proposal"]>, code: CodeLayer | undefined): ProposalState {
  if (p.status !== "applied") return p.status;
  if (!p.base || !code) return "applied";
  const now = codeFingerprint(code);
  return now === p.base && now !== codeFingerprint(applyProposal(code, p)) ? "undone" : "applied";
}

/** Verlauf für die Anfrage: Texte (Vorschläge nur mit Vermerk, der Code selbst steht im aktuellen Stand) */
export function chatHistory(list: CodeChatMessage[] | undefined, code?: CodeLayer): { role: "user" | "assistant"; content: string }[] {
  const label: Record<ProposalState, string> = { open: "offen", applied: "übernommen", undone: "rückgängig gemacht", discarded: "verworfen" };
  return (list ?? []).slice(-HISTORY).map((m) => ({
    role: m.role,
    content: (m.proposal ? `${m.content}\n[Codevorschlag ${label[proposalState(m.proposal, code)]}]` : m.content).slice(0, 8000),
  }));
}

/**
 * Status eines Vorschlags setzen (Nachricht über ihren Zeitpunkt gefunden). Beim Übernehmen mit `before` (Code davor)
 * merkt sich der Vorschlag dessen Fingerabdruck, damit der Chat ⌘Z erkennt.
 */
export function setProposalStatus(list: CodeChatMessage[] | undefined, at: number, status: "applied" | "discarded", before?: CodeLayer): CodeChatMessage[] {
  return (list ?? []).map((m) => {
    if (m.at !== at || !m.proposal) return m;
    const { base: _old, ...rest } = m.proposal;
    return { ...m, proposal: { ...rest, status, ...(status === "applied" && before ? { base: codeFingerprint(before) } : {}) } };
  });
}

/** Der Vorschlag, der sich übernehmen lässt: der jüngste, wenn er offen oder rückgängig gemacht ist */
export function actionableProposal(list: CodeChatMessage[] | undefined, code: CodeLayer | undefined): CodeChatMessage | undefined {
  const last = [...(list ?? [])].reverse().find((m) => m.proposal);
  if (!last?.proposal) return undefined;
  const st = proposalState(last.proposal, code);
  return st === "open" || st === "undone" ? last : undefined;
}

/** Code mit übernommenem Vorschlag: Props und Repository bleiben */
export function applyProposal(code: CodeLayer, p: { source: string; css?: string }): CodeLayer {
  const next: CodeLayer = { ...code, source: p.source };
  if (p.css !== undefined) { if (p.css.trim() || code.css !== undefined) next.css = p.css; else delete next.css; }
  return next;
}

/** Repository aus den Eingabefeldern (leere Adresse = keine Anbindung) */
export function repoFrom(url: string, branch: string, path: string): CodeRepo | undefined {
  const u = url.trim();
  if (!u) return undefined;
  return { url: u, ...(branch.trim() ? { branch: branch.trim() } : {}), ...(path.trim() ? { path: path.trim() } : {}) };
}

/** Zeilen dazu und weg (Multimengen-Vergleich – für die Anzeige „+12 −3“ genügt das) */
export function lineDiff(before: string, after: string): { added: number; removed: number } {
  const count = new Map<string, number>();
  for (const l of before.split("\n")) count.set(l, (count.get(l) ?? 0) + 1);
  let added = 0;
  for (const l of after.split("\n")) {
    const c = count.get(l) ?? 0;
    if (c > 0) count.set(l, c - 1); else added++;
  }
  let removed = 0;
  for (const c of count.values()) removed += c;
  return { added, removed };
}
