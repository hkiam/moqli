/** Gemeinsame Bausteine für Integrations-Plugins: Freigabetexte, Antwortprüfung, Hilfsfunktionen */
import type { EventPayload, IntegrationEvent, ReviewTexts } from "./types.ts";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const trimBase = (u: string) => u.replace(/\/+$/, "");
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Statusnamen für „erledigt“ (Ziel beim Abschließen) */
export const DONE_NAMES = new Set(["done", "closed", "resolved", "completed", "fertig", "erledigt", "geschlossen", "abgeschlossen"]);
/** Statusnamen, die beim Abgleich als geschlossen gelten */
export const CLOSED_NAMES = new Set([...DONE_NAMES, "removed", "rejected", "abgewiesen", "gelöst"]);
export const UA = "Moqli/1";

export async function json(res: Response, what: string): Promise<Any> {
  const text = await res.text();
  if (!res.ok) throw new Error(`${what}: HTTP ${res.status}${text ? ` – ${text.slice(0, 300)}` : ""}`);
  return text ? JSON.parse(text) as Any : {};
}

const STATUS_TEXT: Record<string, string> = { approved: "freigegeben", changes_requested: "mit Änderungswünschen zurückgegeben", cancelled: "zurückgezogen", open: "offen" };
const dateDe = (iso: string) => new Date(iso).toLocaleDateString("de-DE");
const rv = (p: EventPayload) => ((p.data as Any)?.review ?? {}) as Any;

export const reviewTexts: ReviewTexts = {
  title: (p) => `Freigabe: ${rv(p).title}`.slice(0, 250),
  lines(p) {
    const r = rv(p);
    const by = (p.data as Any).by?.name as string | undefined;
    return [
      `${by ?? "Jemand"} bittet um Freigabe in „${p.file?.name ?? ""}“${r.node ? ` für „${r.node.name}“` : ""} (Version ${r.version}).`,
      ...(r.description ? [String(r.description)] : []),
      `Prüfende: ${(r.reviewers ?? []).map((x: Any) => x.name).join(", ")}`,
      ...(r.dueAt ? [`Frist: ${dateDe(r.dueAt)}`] : []),
    ];
  },
  decision(p) {
    const d = p.data as Any;
    const r = rv(p);
    const by = d.by?.name ?? "Jemand";
    if (p.event === "review.cancelled") return `${by} hat die Freigabe „${r.title}“ zurückgezogen.`;
    const mine = d.decision === "approved" ? "hat freigegeben" : "wünscht Änderungen";
    return `${by} ${mine}${d.comment ? `: „${d.comment}“` : "."} Stand der Freigabe: ${STATUS_TEXT[r.status] ?? r.status}.`;
  },
  url(p) {
    const r = rv(p);
    return p.file ? `${p.file.url}${p.file.url.includes("?") ? "&" : "?"}review=${r.id}${r.node ? `&node=${encodeURIComponent(r.node.id)}` : ""}` : "";
  },
  status: (p) => String(rv(p).status ?? "open"),
  due: (p) => (rv(p).dueAt ? String(rv(p).dueAt).slice(0, 10) : undefined),
};

// ---------- Ereignisse als Text ----------

export const EVENT_TITLE: Record<IntegrationEvent, string> = {
  "version.created": "Neue Version", "dev_status.changed": "Dev-Status geändert", "code.linked": "Code verknüpft",
  "comment.created": "Neuer Kommentar", "review.requested": "Freigabe angefordert", "review.decided": "Freigabe entschieden", "review.cancelled": "Freigabe zurückgezogen",
};
const DEV_LABEL: Record<string, string> = { ready: "Bereit für Entwicklung", in_progress: "In Arbeit", done: "Umgesetzt" };
const REVIEW_LABEL: Record<string, string> = { open: "offen", approved: "freigegeben", changes_requested: "Änderungen gewünscht", cancelled: "zurückgezogen" };


/** Titel, Kurztext und Fakten je Ereignis (für Chat-Nachrichten) */
export function eventSummary(p: EventPayload): { title: string; text: string; facts: [string, string][] } {
  const s = describeEvent(p);
  return { title: `${EVENT_TITLE[p.event]}${p.file ? ` · ${p.file.name}` : ""}`, ...s };
}

function describeEvent(p: EventPayload): { text: string; facts: [string, string][] } {
  const d = (p.data ?? {}) as Any;
  const by = d.by?.name ? `${d.by.name}${d.via === "token" ? " (Agent)" : ""}` : "Jemand";
  switch (p.event) {
    case "version.created": return { text: `${by} hat Version ${d.version}${d.label ? ` „${d.label}“` : ""} hochgeladen.`, facts: [["Geänderte Frames", String(d.summary?.frames ?? 0)], ["Komponenten", String(d.summary?.components ?? 0)]] };
    case "dev_status.changed": return { text: `${by}: „${d.node?.name}“ ist jetzt ${DEV_LABEL[d.status] ?? "ohne Status"}.`, facts: d.note ? [["Notiz", d.note]] : [] };
    case "code.linked": return { text: `${by} hat „${d.node?.name}“ mit Code verknüpft.`, facts: [["Komponente", d.code?.component ?? "–"], ["Pfad", d.code?.path ?? "–"]] };
    case "comment.created": return { text: `${by}: ${String(d.comment?.body ?? "").slice(0, 400)}`, facts: [] };
    case "review.requested": return { text: `${by} bittet um Freigabe: „${d.review?.title}“.`, facts: [["Prüfende", (d.review?.reviewers ?? []).map((r: Any) => r.name).join(", ")], ...(d.review?.dueAt ? [["Frist", new Date(d.review.dueAt).toLocaleDateString("de-DE")] as [string, string]] : [])] };
    case "review.cancelled": return { text: `${by} hat die Freigabe „${d.review?.title}“ zurückgezogen.`, facts: [] };
    case "review.decided": return { text: `„${d.review?.title}“ ist ${REVIEW_LABEL[d.review?.status] ?? d.review?.status} (${by}).`, facts: d.comment ? [["Kommentar", d.comment]] : [] };
  }
}

