/**
 * Chat je Code-Ebene (Welle 10.4): Die Person beschreibt eine Änderung, zurück kommen eine Antwort und ein
 * Codevorschlag (TSX, CSS). Übernommen wird im Editor (ein Rückgängig-Schritt) – hier wird nichts gespeichert.
 *
 * Zwei Wege:
 * - Code-Ebene mit Repository (GitLab, Branch, Pfad) und konfiguriertem externen Coding-Agenten
 *   (MOQLI_CODING_AGENT_URL): Auftrag per HTTP an den Agenten (Schnittstelle siehe `CodingAgentRequest`).
 * - sonst lokal mit dem KI-Modell des Servers bzw. der Organisation (OpenAI-kompatibel, wie die übrige KI).
 * Ohne beides ist der Chat abgeschaltet (Status sagt warum).
 */
import { z } from "zod";
import { transform } from "sucrase";
import { codeLayerOf } from "@moqli/io-code";
import { type CodeLayer } from "@moqli/model";
import { liveDocument } from "./livedocument.ts";
import { httpError, type Access, type Principal } from "./access.ts";
import type { AiService, ChatMessage } from "./ai.ts";
import type { Config } from "./config.ts";
import type { LiveDocs } from "./livedoc.ts";
import type { AuditEntry } from "./services.ts";

const MAX_SOURCE = 200_000;

export const codeChatInput = z.object({
  nodeId: z.string().min(1).max(200),
  prompt: z.string().trim().min(1).max(4000),
  /** bisheriger Verlauf (älteste zuerst) */
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8000) })).max(30).optional(),
});
export type CodeChatInput = z.infer<typeof codeChatInput>;

/** Auftrag an den Coding-Agenten (POST <MOQLI_CODING_AGENT_URL>/tasks, JSON, Bearer-Token) */
export interface CodingAgentRequest {
  instruction: string;
  repository: { url: string; branch?: string; path?: string };
  /** aktueller Stand in Moqli: Komponente und CSS-Modul */
  files: { source: string; css?: string };
  history: { role: "user" | "assistant"; content: string }[];
  context: { tool: "moqli"; fileId: string; nodeId: string; layer: string; width: number; height: number; props?: Record<string, unknown> };
}
/** Antwort des Coding-Agenten; `source`/`css` = neuer Stand, `commit`/`mergeRequest` optional (Verweise im Repo) */
const agentReply = z.object({
  reply: z.string().max(20_000).optional(),
  source: z.string().max(MAX_SOURCE).optional(),
  css: z.string().max(MAX_SOURCE).optional(),
  commit: z.string().max(200).optional(),
  mergeRequest: z.string().max(500).optional(),
});

export interface CodeChatResult {
  reply: string;
  proposal?: { source: string; css?: string; commit?: string };
  /** Wer geantwortet hat: Coding-Agent oder Modellname */
  by: string;
  via: "agent" | "local";
  /** Hinweis an die Person (z. B. Repository angebunden, aber kein Coding-Agent konfiguriert) */
  notice?: string;
}

export interface CodeChatStatus {
  enabled: boolean;
  /** KI in der Organisation abgeschaltet (Verwaltung → KI): gilt auch für den Coding-Agenten */
  disabled?: boolean;
  local: { enabled: boolean; model: string | null };
  agent: { enabled: boolean; name: string | null };
}

/** Quelltext übersetzbar? (Fehlermeldung oder undefined) */
export function compileError(source: string): string | undefined {
  try { transform(source, { transforms: ["typescript", "jsx", "imports"], jsxRuntime: "automatic", production: true }); }
  catch (e) { return (e as Error).message; }
  if (!/export\s+default\b/.test(source) && !/export\s+(function|const)\s+\w+/.test(source)) return "Kein Export: `export default function Komponente() { … }`";
  return undefined;
}

/**
 * Antwort des Modells lesen: Text außerhalb der Codeblöcke ist die Antwort, der erste ```tsx-Block (auch jsx, ts,
 * typescript oder ohne Sprache) der neue Quelltext, ein ```css-Block das neue CSS-Modul.
 */
export function parseCodeReply(content: string): { reply: string; source?: string; css?: string } {
  const text = content.replace(/<think>[\s\S]*?<\/think>/gi, "");
  let source: string | undefined, css: string | undefined;
  const rest = text.replace(/```([\w-]*)[^\n]*\n([\s\S]*?)```/g, (_m, lang: string, body: string) => {
    const l = lang.toLowerCase();
    if (l === "css" || l === "scss") { css ??= body.replace(/\s+$/, "\n"); return ""; }
    if (!source && (["tsx", "jsx", "ts", "typescript", "javascript", "js", "react", ""].includes(l))) { source = body.replace(/\s+$/, "\n"); return ""; }
    return _m;
  });
  const reply = rest.replace(/\n{3,}/g, "\n\n").trim();
  return { reply: reply || (source ? "Hier ist der geänderte Code." : ""), ...(source ? { source } : {}), ...(css !== undefined ? { css } : {}) };
}

/** Systemtext für den lokalen Weg */
export function codeChatMessages(code: CodeLayer, layer: { name: string; width: number; height: number }, input: CodeChatInput): ChatMessage[] {
  const system = [
    `Du bearbeitest eine Code-Ebene in Moqli (Design-Werkzeug): eine React-Komponente (TSX), die an Stelle der Ebene „${layer.name}“ (${Math.round(layer.width)} × ${Math.round(layer.height)} px) läuft.`,
    "Erlaubte Importe: react, react-dom und ein CSS-Modul (`import styles from \"./styles.module.css\"`, Inhalt getrennt als CSS). Keine anderen Pakete, keine Netzwerkzugriffe. Die Komponente füllt die Ebene (width/height 100 %).",
    "Antworte auf Deutsch, knapp, ohne Überschriften. Wenn du den Code änderst: gib den VOLLSTÄNDIGEN neuen Quelltext in genau einem ```tsx-Block zurück und, falls sich das CSS ändert, das vollständige CSS in einem ```css-Block. Behalte `export default`.",
    "Wenn nichts zu ändern ist oder etwas unklar ist, antworte nur mit Text (ohne Codeblock).",
  ].join("\n");
  const current = `Aktueller Quelltext:\n\`\`\`tsx\n${code.source}\n\`\`\`${code.css ? `\nAktuelles CSS-Modul:\n\`\`\`css\n${code.css}\n\`\`\`` : ""}${code.props && Object.keys(code.props).length ? `\nProps: ${JSON.stringify(code.props)}` : ""}`;
  return [
    { role: "system", content: system },
    { role: "user", content: current },
    { role: "assistant", content: "Verstanden – ich kenne den aktuellen Stand." },
    ...(input.history ?? []).slice(-12).map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: input.prompt },
  ];
}

export class CodeAgentService {
  /** austauschbar (Tests) */
  fetchImpl: typeof fetch = fetch;

  constructor(private readonly d: {
    config: Config["codingAgent"]; ai: AiService; access: Access; live: LiveDocs;
    audit(p: Principal, e: AuditEntry): Promise<void>;
  }) {}

  async status(orgId?: string): Promise<CodeChatStatus> {
    const st = await this.d.ai.status(orgId);
    const agent = this.d.config;
    if (st.disabled) return { enabled: false, disabled: true, local: { enabled: false, model: null }, agent: { enabled: false, name: agent?.name ?? null } };
    return { enabled: st.enabled || !!agent, local: { enabled: st.enabled, model: st.model }, agent: { enabled: !!agent, name: agent?.name ?? null } };
  }

  async run(p: Principal, fileId: string, input: CodeChatInput, signal?: AbortSignal): Promise<CodeChatResult> {
    const { orgId } = await this.d.access.requireFile(p, fileId, "write");
    if (await this.d.ai.isDisabled(orgId)) throw httpError(403, "KI ist in dieser Organisation abgeschaltet (Verwaltung → KI).");
    const doc = await liveDocument(this.d.live, fileId);
    const node = doc.nodes[input.nodeId];
    if (!node) throw httpError(404, `Knoten ${input.nodeId} nicht gefunden`);
    const cl = codeLayerOf(doc, node);
    if (!cl || cl.holder.id !== node.id) throw httpError(400, "Die Ebene ist keine eigene Code-Ebene (bei Instanzen den Code der Hauptkomponente bearbeiten)");
    const code = cl.code;
    const layer = { name: node.name, width: node.size.x, height: node.size.y };

    if (code.repo?.url && this.d.config) {
      const r = await this.askAgent(this.d.config, { fileId, nodeId: node.id, code, layer, input }, signal);
      await this.d.audit(p, { orgId, action: "code_agent.task", targetType: "file", targetId: fileId, data: { nodeId: node.id, repo: code.repo, proposal: !!r.proposal, commit: r.proposal?.commit } });
      return r;
    }
    const resolved = await this.d.ai.resolve(orgId);
    if (!resolved) {
      throw httpError(503, code.repo?.url
        ? "Kein Coding-Agent konfiguriert (MOQLI_CODING_AGENT_URL) und kein KI-Modell eingerichtet – der Chat der Code-Ebene ist abgeschaltet."
        : "Kein KI-Modell eingerichtet (MOQLI_AI_MODEL oder eigener Anbieter der Organisation) – der Chat der Code-Ebene ist abgeschaltet.");
    }
    await this.d.ai.checkBudget(orgId, p.user?.id);
    const messages = codeChatMessages(code, layer, input);
    let res = await resolved.chat(messages, { plain: true, ...(signal ? { signal } : {}) });
    let usage = res.usage;
    let parsed = parseCodeReply(res.content);
    // einmal nachbessern lassen, wenn der Vorschlag nicht übersetzbar ist
    const err = parsed.source ? compileError(parsed.source) : undefined;
    if (parsed.source && err) {
      res = await resolved.chat([...messages, { role: "assistant", content: res.content }, { role: "user", content: `Der Code lässt sich nicht übersetzen: ${err}\nBitte gib den vollständigen, korrigierten Quelltext zurück.` }], { plain: true, ...(signal ? { signal } : {}) });
      usage = { prompt: (usage?.prompt ?? 0) + (res.usage?.prompt ?? 0), completion: (usage?.completion ?? 0) + (res.usage?.completion ?? 0) };
      const again = parseCodeReply(res.content);
      parsed = again.source && !compileError(again.source) ? again : { reply: `${parsed.reply}\n\n(Der Vorschlag ließ sich nicht übersetzen und wurde verworfen: ${err})`.trim() };
    }
    await this.d.ai.record(p, orgId, fileId, "code-chat", resolved.model, usage);
    const changed = parsed.source !== undefined && (parsed.source !== code.source || (parsed.css !== undefined && parsed.css !== (code.css ?? "")));
    return {
      reply: parsed.reply || "Keine Antwort.",
      ...(changed ? { proposal: { source: parsed.source!, ...(parsed.css !== undefined ? { css: parsed.css } : code.css !== undefined ? { css: code.css } : {}) } } : {}),
      by: resolved.model, via: "local",
      ...(code.repo?.url ? { notice: "Kein Coding-Agent konfiguriert (MOQLI_CODING_AGENT_URL) – der Vorschlag kommt vom lokalen KI-Modell und landet nicht im Repository." } : {}),
    };
  }

  private async askAgent(cfg: NonNullable<Config["codingAgent"]>, a: { fileId: string; nodeId: string; code: CodeLayer; layer: { name: string; width: number; height: number }; input: CodeChatInput }, signal?: AbortSignal): Promise<CodeChatResult> {
    const repo = a.code.repo!;
    const body: CodingAgentRequest = {
      instruction: a.input.prompt,
      repository: { url: repo.url, ...(repo.branch ? { branch: repo.branch } : {}), ...(repo.path ? { path: repo.path } : {}) },
      files: { source: a.code.source, ...(a.code.css !== undefined ? { css: a.code.css } : {}) },
      history: (a.input.history ?? []).slice(-12),
      context: { tool: "moqli", fileId: a.fileId, nodeId: a.nodeId, layer: a.layer.name, width: a.layer.width, height: a.layer.height, ...(a.code.props ? { props: a.code.props } : {}) },
    };
    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
    if (cfg.token) headers["authorization"] = `Bearer ${cfg.token}`;
    let res: Response;
    try {
      res = await this.fetchImpl(`${cfg.url}/tasks`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.any([AbortSignal.timeout(cfg.timeoutMs), ...(signal ? [signal] : [])]) });
    } catch (e) {
      if ((e as Error)?.name === "TimeoutError") throw httpError(504, `${cfg.name}: keine Antwort innerhalb von ${Math.round(cfg.timeoutMs / 1000)} s`);
      throw httpError(502, `${cfg.name} nicht erreichbar: ${(e as Error).message}`);
    }
    const text = await res.text();
    if (!res.ok) {
      let msg = text.slice(0, 300);
      try { const j = JSON.parse(text) as { error?: string | { message?: string }; message?: string }; msg = (typeof j.error === "string" ? j.error : j.error?.message) ?? j.message ?? msg; } catch { /* Text */ }
      throw httpError(502, `${cfg.name}: ${res.status} ${msg}`);
    }
    let parsed: z.infer<typeof agentReply>;
    try { parsed = agentReply.parse(JSON.parse(text)); } catch { throw httpError(502, `${cfg.name}: Antwort unlesbar`); }
    const err = parsed.source ? compileError(parsed.source) : undefined;
    const refs = [parsed.commit ? `Commit ${parsed.commit.slice(0, 12)}` : "", parsed.mergeRequest ? `Merge Request ${parsed.mergeRequest}` : ""].filter(Boolean).join(", ");
    const reply = [parsed.reply?.trim() || (parsed.source ? "Änderung vorbereitet." : "Keine Antwort."), refs ? `(${refs})` : "", err ? `Der gelieferte Code lässt sich nicht übersetzen: ${err}` : ""].filter(Boolean).join("\n\n");
    const changed = parsed.source !== undefined && !err && (parsed.source !== a.code.source || (parsed.css !== undefined && parsed.css !== (a.code.css ?? "")));
    return {
      reply,
      ...(changed ? { proposal: { source: parsed.source!, ...(parsed.css !== undefined ? { css: parsed.css } : a.code.css !== undefined ? { css: a.code.css } : {}), ...(parsed.commit ? { commit: parsed.commit } : {}) } } : {}),
      by: cfg.name, via: "agent",
    };
  }
}
