/**
 * Agenten von außen sichtbar (Welle 10.5): Wer über MCP bzw. ein API-Token an einer Datei arbeitet, erscheint im
 * Editor mit Agenten-Cursor und Statuszeile („Claude baut Screen Anmelden“). Der Agent setzt seinen Status mit
 * `set_status`; Vorschläge (propose_changes) melden ihn automatisch am betroffenen Rahmen an. Vorschläge bleiben
 * wie bisher im Review – die Präsenz ist nur Anzeige und verschwindet nach Zeitablauf.
 */
import { z } from "zod";
import { pageOf, worldTransform, type MoqliDocument } from "@moqli/model";
import type { AgentActivity } from "./events.ts";
import type { Principal } from "./access.ts";
import type { Query, QueryContext } from "./queries.ts";

/** Schnittstelle zum EventHub (in Tests ersetzbar) */
export interface AgentPresenceSink {
  agentActivity(fileId: string, a: { id: string; name: string; status: string; pageId?: string | undefined; nodeId?: string | undefined; rect?: AgentActivity["rect"] }, ttlMs?: number): AgentActivity;
  agentDone(fileId: string, id: string): boolean;
}

/** Kennung und Anzeigename des Agenten: je Konto (Token-Inhaber); eigener Name, wenn der Agent einen nennt */
export function agentIdentity(p: Principal, name?: string): { id: string; name: string } {
  const base = p.user?.name?.trim() || "Agent";
  return { id: `agent:${p.user?.id ?? "anon"}`, name: (name?.trim() || base).slice(0, 60) };
}

/** Oberster Rahmen unter der Seite (dort „baut“ der Agent) */
export function topFrame(doc: MoqliDocument, id: string): string | undefined {
  let cur = doc.nodes[id];
  for (let i = 0; cur && i < 500; i++) {
    const parent = cur.parentId ? doc.nodes[cur.parentId] : undefined;
    if (!parent || parent.type === "page") return cur.id;
    cur = parent;
  }
  return undefined;
}

/** Seite, Ebene und Bereich (Seitenkoordinaten, achsenparallel) für eine Menge berührter Ebenen */
export function agentTarget(doc: MoqliDocument, ids: string[]): { pageId?: string; nodeId?: string; rect?: AgentActivity["rect"] } {
  const real = ids.map((a) => a.split(";")[0]!).filter((id) => doc.nodes[id] && doc.nodes[id]!.type !== "page");
  if (!real.length) {
    const page = ids.find((id) => doc.nodes[id]?.type === "page");
    return page ? { pageId: page } : {};
  }
  const pageId = pageOf(doc, real[0]!);
  const tops = [...new Set(real.filter((id) => pageOf(doc, id) === pageId).map((id) => topFrame(doc, id) ?? id))];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const id of tops) {
    const n = doc.nodes[id]!;
    const m = worldTransform(doc, id);
    for (const [px, py] of [[0, 0], [n.size.x, 0], [0, n.size.y], [n.size.x, n.size.y]] as const) {
      const x = m[0] * px + m[2] * py + m[4], y = m[1] * px + m[3] * py + m[5];
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
  }
  const r = (v: number) => Math.round(v * 10) / 10;
  return { ...(pageId ? { pageId } : {}), nodeId: tops[0]!, ...(Number.isFinite(x0) ? { rect: { x: r(x0), y: r(y0), w: r(x1 - x0), h: r(y1 - y0) } } : {}) };
}

/** Nur Agenten (Token-Zugriffe) werden angezeigt; Personen im Editor haben ihre eigene Präsenz */
const isAgent = (ctx: QueryContext) => ctx.principal.via === "token" && !!ctx.agents;

/** Agenten nach einem Vorschlag bzw. einer Änderung an der Stelle anzeigen (Fehler stören den Aufruf nicht) */
export function reportAgent(ctx: QueryContext, fileId: string, doc: MoqliDocument | undefined, status: string, ids: string[]) {
  if (!isAgent(ctx)) return;
  try {
    const who = agentIdentity(ctx.principal);
    ctx.agents!.agentActivity(fileId, { ...who, status: status.slice(0, 200), ...(doc ? agentTarget(doc, ids) : {}) });
  } catch { /* nur Anzeige */ }
}

/** Kurzer Name des Bereichs für Statuszeilen („Screen Anmelden“) */
export function screenLabel(doc: MoqliDocument, ids: string[]): string | undefined {
  const t = agentTarget(doc, ids).nodeId;
  const n = t ? doc.nodes[t] : undefined;
  return n ? `„${n.name}“` : undefined;
}

const define = <S extends z.ZodRawShape>(q: Query<S>): Query<S> => q;

export const agentPresenceQueries = [
  define({
    name: "set_status",
    title: "Status setzen (Agenten-Präsenz)",
    description: "Zeigt Menschen im Editor, woran du gerade arbeitest: Agenten-Cursor mit deinem Namen und Statuszeile auf der Fläche (z. B. status \"baut Screen Anmelden\", nodeId des Rahmens) sowie ein Avatar im Kopf. Der Status verschwindet nach ttlSeconds (Standard 60, höchstens 600) ohne neue Meldung; done: true entfernt ihn sofort. propose_changes meldet dich automatisch am betroffenen Rahmen an. Ändert nichts am Design.",
    input: {
      fileId: z.string().describe("Datei-ID aus list_files"),
      status: z.string().trim().min(1).max(200).optional().describe("kurz, ohne eigenen Namen: „baut Screen Anmelden“"),
      nodeId: z.string().max(400).optional().describe("Ebene bzw. Rahmen, an dem du arbeitest (der Cursor zeigt dorthin)"),
      pageId: z.string().max(200).optional().describe("Seite, wenn es keine bestimmte Ebene gibt"),
      name: z.string().trim().max(60).optional().describe("Anzeigename des Agenten (Standard: Name des Kontos)"),
      ttlSeconds: z.number().int().min(5).max(600).optional(),
      done: z.boolean().optional(),
    },
    action: "read",
    async run(ctx, { fileId, status, nodeId, pageId, name, ttlSeconds, done }) {
      if (!ctx.agents) throw Object.assign(new Error("Präsenz ist auf diesem Server nicht verfügbar"), { statusCode: 501 });
      const who = agentIdentity(ctx.principal, name);
      if (done) return { json: { removed: ctx.agents.agentDone(fileId, who.id) } };
      if (!status) throw Object.assign(new Error("status angeben (oder done: true)"), { statusCode: 400 });
      let target: ReturnType<typeof agentTarget> = {};
      if (nodeId || pageId) {
        // große Dateien: nur die Seite des Knotens samt Hülle (Strang AJ)
        const doc = (await ctx.loadDocFor(fileId, [nodeId ?? pageId!])).document;
        if (nodeId && !doc.nodes[nodeId.split(";")[0]!]) throw Object.assign(new Error(`Knoten ${nodeId} nicht gefunden`), { statusCode: 404 });
        if (pageId && doc.nodes[pageId]?.type !== "page") throw Object.assign(new Error(`Seite ${pageId} nicht gefunden`), { statusCode: 404 });
        target = agentTarget(doc, [nodeId ?? pageId!]);
      }
      const a = ctx.agents.agentActivity(fileId, { ...who, status, ...target }, (ttlSeconds ?? 60) * 1000);
      return { json: { name: a.name, status: a.status, pageId: a.pageId ?? null, nodeId: a.nodeId ?? null, expiresAt: new Date(a.expires).toISOString() } };
    },
  }),
];
