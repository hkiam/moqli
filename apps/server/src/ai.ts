/**
 * KI im Editor (erste Stufe): Ebenen benennen, Texte umschreiben oder übersetzen, freie Anweisung.
 * Das Modell bekommt eine kompakte Baumdarstellung der Auswahl und antwortet mit JSON; daraus werden Befehle
 * (siehe `planOps`). Nichts wird hier geändert – der Editor zeigt die Befehle als Vorschau und schreibt sie
 * beim Anwenden selbst (damit Undo greift).
 *
 * Anbieter: jede OpenAI-kompatible Chat-API (OpenAI, Azure OpenAI v1, Ollama, vLLM, LM Studio …).
 */
import { z } from "zod";
import { componentCatalog, OpError, planOps, variantInfo, type MoqliDocument, type Node, type NodeId, type Op, type ResolvedNode } from "@moqli/model";
import { A11Y_ROLES, checkAccessibility, type A11yAnnotation, type A11ySuggestion } from "@moqli/io-code";
import { httpError, type Access, type Principal } from "./access.ts";
import type { Config } from "./config.ts";
import type { LiveDocs } from "./livedoc.ts";
import { op as opSchema } from "./queries.ts";
import type { AuditEntry } from "./services.ts";
import type { ServerFonts } from "./textfonts.ts";
import type { Sql } from "./db.ts";
import type { Secrets } from "./secrets.ts";
import { expandSymbols, SymbolError } from "./templates/symbols.ts";
import { interactionContext, interactionMessages, validateInteractions, type InteractionSuggestion } from "./aiinteractions.ts";
import { checkWebhookTarget } from "./webhooks.ts";
import { childIndexOf, liveDocument } from "./livedocument.ts";

/** Teil einer Nachricht für multimodale Modelle (Bilder als data:-URL) */
export type ChatPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
export interface ChatMessage { role: "system" | "user" | "assistant"; content: string | ChatPart[] }
export interface ChatResult { content: string; usage?: { prompt: number; completion: number } }
export interface ChatOptions {
  /** Antwort Stück für Stück (Streaming); ohne Angabe wird die ganze Antwort abgewartet */
  onDelta?(chunk: string): void;
  /** Abbruch (Person hat gestoppt) */
  signal?: AbortSignal;
  /** ohne erzwungenes JSON (response_format) – für Modelle, die darunter Texte abschneiden */
  plain?: boolean;
}
export type ChatFn = (messages: ChatMessage[], opts?: ChatOptions) => Promise<ChatResult>;

/** Chat: so viele Abschnitte von 2000 Zeichen ohne neuen Befehl oder Antworttext gelten als Hänger */
export const STALL_TICKS = 3;

/** Hänger des Modells: in den letzten STUCK_WINDOW Zeichen weniger als STUCK_MIN_SIGNS Zeichen außer Leerraum (auch maskiert: \\t \\n), " und \\ */
export const STUCK_WINDOW = 1500;
const STUCK_MIN_SIGNS = 20;

/** Server-Sent Events einer OpenAI-kompatiblen Streaming-Antwort lesen */
async function readStream(res: Response, onDelta: (chunk: string) => void, onAlive?: () => void): Promise<ChatResult> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "", content = "", checked = 0, stuck = false;
  let usage: ChatResult["usage"];
  const line = (l: string) => {
    if (!l.startsWith("data:")) return;
    const data = l.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let j: { choices?: { delta?: { content?: string | null } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } | null; error?: { message?: string } };
    try { j = JSON.parse(data); } catch { return; }
    if (j.error) throw httpError(502, `KI-Anbieter: ${j.error.message ?? "Fehler im Stream"}`);
    const d = j.choices?.[0]?.delta?.content;
    if (d) {
      // Modelle mit erzwungenem JSON hängen manchmal in endlosem Leerraum fest (z. B. nach einem String, den sie
      // für beendet halten mussten): dann abbrechen; das unvollständige JSON fordert der Aufrufer neu an
      content += d;
      if (content.length - checked >= 200 && content.length > STUCK_WINDOW) {
        checked = content.length;
        const tail = content.slice(-STUCK_WINDOW);
        if (tail.replace(/\\[tnr]|[\s"\\]/g, "").length < STUCK_MIN_SIGNS) {
          console.warn(`KI-Anbieter: Antwort hängt (${content.length} Zeichen), Ende: ${JSON.stringify(content.slice(-120))}`);
          stuck = true; content = content.replace(/(\\[tnr]|[\s"\\])*$/, ""); return;
        }
      }
      onDelta(d);
    }
    if (j.usage) usage = { prompt: j.usage.prompt_tokens ?? 0, completion: j.usage.completion_tokens ?? 0 };
  };
  for (;;) {
    if (stuck) { await reader.cancel().catch(() => {}); break; }
    const { done, value } = await reader.read();
    if (done) break;
    onAlive?.();
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) { line(buf.slice(0, i).replace(/\r$/, "")); buf = buf.slice(i + 1); }
  }
  if (buf.trim()) line(buf.trim());
  if (!content) throw httpError(502, "KI-Anbieter: leere Antwort");
  return { content, ...(usage ? { usage } : {}) };
}

/** Obergrenze für eine gestreamte Antwort (die Wartezeit zwischen zwei Stücken regelt MOQLI_AI_TIMEOUT_SECONDS) */
export const STREAM_MAX_MS = 10 * 60_000;

/** Chat über eine OpenAI-kompatible API; Antwort als JSON-Objekt */
export function openAiChat(cfg: Pick<Config["ai"], "baseUrl" | "apiKey" | "model" | "timeoutMs">, fetchImpl: typeof fetch = fetch): ChatFn {
  const azure = /\.(openai\.azure\.com|cognitiveservices\.azure\.com|azure-api\.net)$/i.test(new URL(cfg.baseUrl).hostname);
  const call = async (messages: ChatMessage[], opts: ChatOptions | undefined, stream: boolean): Promise<ChatResult> => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (cfg.apiKey) { if (azure) headers["api-key"] = cfg.apiKey; else headers["authorization"] = `Bearer ${cfg.apiKey}`; }
    // Ohne Streaming gilt die Zeit für die ganze Antwort. Beim Streaming nur für die Pause zwischen zwei Stücken
    // (langsame Modelle brauchen für einen ganzen Bildschirm Minuten), insgesamt höchstens STREAM_MAX_MS.
    const idle = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const kick = () => { clearTimeout(timer); timer = setTimeout(() => idle.abort(new DOMException("idle", "TimeoutError")), cfg.timeoutMs); };
    kick();
    const signals = [idle.signal, AbortSignal.timeout(stream ? Math.max(STREAM_MAX_MS, cfg.timeoutMs) : cfg.timeoutMs), ...(opts?.signal ? [opts.signal] : [])];
    const secs = Math.round(cfg.timeoutMs / 1000);
    try {
      const res = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
        method: "POST", headers,
        body: JSON.stringify({ model: cfg.model, messages, ...(opts?.plain ? {} : { response_format: { type: "json_object" } }), temperature: 0.2, ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}) }),
        signal: AbortSignal.any(signals),
      });
      if (stream && res.ok && /event-stream/.test(res.headers.get("content-type") ?? "")) return await readStream(res, (chunk) => { kick(); opts!.onDelta!(chunk); }, kick);
      if (!stream) clearTimeout(timer);
      return await finish(res, stream, opts);
    } catch (e) {
      if (opts?.signal?.aborted) throw e;
      if ((e as Error)?.name === "TimeoutError" || (e as Error)?.name === "AbortError") {
        throw httpError(504, stream && !idle.signal.aborted
          ? `KI-Anbieter: Antwort nach ${Math.round(STREAM_MAX_MS / 60000)} Minuten abgebrochen – bitte die Aufgabe kleiner fassen`
          : `KI-Anbieter: keine Antwort innerhalb von ${secs} s (MOQLI_AI_TIMEOUT_SECONDS) – Modell überlastet oder Aufgabe zu groß`);
      }
      throw e;
    } finally { clearTimeout(timer); }
  };
  const finish = async (res: Response, stream: boolean, opts: ChatOptions | undefined): Promise<ChatResult> => {
    const text = await res.text();
    if (!res.ok) {
      let msg = text.slice(0, 300);
      try { msg = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? msg; } catch { /* Text */ }
      throw httpError(502, `KI-Anbieter: ${res.status} ${msg}`);
    }
    const j = JSON.parse(text) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    const content = j.choices?.[0]?.message?.content;
    if (!content) throw httpError(502, "KI-Anbieter: leere Antwort");
    // Anbieter ohne Streaming antworten trotzdem am Stück: dann einmal als Ganzes weitergeben
    if (stream) opts?.onDelta?.(content);
    return { content, ...(j.usage ? { usage: { prompt: j.usage.prompt_tokens ?? 0, completion: j.usage.completion_tokens ?? 0 } } : {}) };
  };
  return async (messages, opts) => {
    if (!opts?.onDelta) return call(messages, opts, false);
    try { return await call(messages, opts, true); } catch (e) {
      // manche Anbieter lehnen stream/stream_options ab (400/422): dann ohne Streaming
      const status = (e as { statusCode?: number }).statusCode;
      const msg = (e as Error).message;
      if (status === 502 && /KI-Anbieter: (400|422) /.test(msg) && /stream/i.test(msg)) return call(messages, opts, false);
      throw e;
    }
  };
}

/**
 * Antworttext aus einer noch unvollständigen JSON-Antwort ({"reply": "…", …}) lesen – für die Live-Anzeige.
 * Denkblöcke werden übergangen; antwortet das Modell mit reinem Text (kein JSON), ist das der Antworttext.
 */
export function partialReply(raw: string): string {
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, "");
  const open = text.search(/<think>/i);
  if (open >= 0) text = text.slice(0, open);
  text = text.trimStart();
  if (!text) return "";
  const key = /"reply"\s*:\s*"/.exec(text);
  if (!key) return /^(\{|```|\[)/.test(text) ? "" : text;
  let out = "";
  for (let i = key.index + key[0].length; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\"") {
      // gerades Schlusszeichen nach „ im Text (siehe repairQuotes): gehört zum Text, solange kein Trenner folgt
      const rest = /^\s*(.)/.exec(text.slice(i + 1))?.[1];
      if (rest === undefined || ",}]:".includes(rest)) break;
      out += c; continue;
    }
    if (c !== "\\") { out += c; continue; }
    const n = text[i + 1];
    if (n === undefined) break;
    if (n === "u") {
      const hex = text.slice(i + 2, i + 6);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) break;
      out += String.fromCharCode(parseInt(hex, 16)); i += 5; continue;
    }
    out += ({ n: "\n", t: "\t", r: "", b: "", f: "", "\"": "\"", "\\": "\\", "/": "/" } as Record<string, string>)[n] ?? n;
    i++;
  }
  return out;
}

export type AiTask = "rename" | "rewrite" | "translate" | "prompt" | "generate" | "variants" | "chat" | "interactions";

/** Agent im Chat: sieht die Person ihn bei der Arbeit an dieser Datei? (eigene, des Projekts, der Organisation) */
export function agentVisible(a: { org_id: string; project_id: string | null; owner_id: string | null; scope: string }, file: { orgId: string; projectId: string }, userId: string | undefined): boolean {
  if (a.org_id !== file.orgId) return false;
  if (a.scope === "org") return true;
  if (a.scope === "project") return a.project_id === file.projectId;
  return !!userId && a.owner_id === userId;
}

/** Bilder im Chat: höchstens 4, je etwa 6 MB (base64) */
export const MAX_IMAGES = 4;
export const MAX_IMAGE_CHARS = 8_000_000;

export const aiInput = z.object({
  task: z.enum(["rename", "rewrite", "translate", "prompt", "generate", "variants", "chat", "interactions"]),
  /** Chat: gespeicherter Agent (eigene Anweisungen; ohne Recht zum Ändern nur Antworten) */
  agentId: z.uuid().optional(),
  /** Knoten-IDs der Auswahl (keine Instanz-Inhalte); nur der Chat kommt ohne Auswahl aus */
  targets: z.array(z.string().min(1).max(200)).max(50),
  prompt: z.string().max(4000).optional(),
  language: z.string().max(60).optional(),
  /** Chat: aktuelle Seite (Kontext und Ziel für Neues) */
  pageId: z.string().min(1).max(200).optional(),
  /** Chat: bisheriger Verlauf (älteste zuerst) */
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8000) })).max(40).optional(),
  /** Chat: Bilder zur Nachricht (Screenshot, Skizze …) als data:-URL; braucht ein Modell mit Bildeingabe */
  images: z.array(z.string().max(MAX_IMAGE_CHARS).regex(/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/, "Bild als data:-URL (PNG, JPEG, WebP, GIF)")).max(MAX_IMAGES).optional(),
});

/** Ereignisse eines Chat-Laufs für die Live-Anzeige */
export interface AiEvents {
  /** neuer Antworttext (angehängt) */
  onDelta?(text: string): void;
  /** Zwischenstand, z. B. „Befehle werden korrigiert …“ */
  onStatus?(text: string): void;
  signal?: AbortSignal;
}
export type AiInput = z.infer<typeof aiInput>;

export interface AiResult {
  ops: Op[]; summary: string; model: string; usage?: ChatResult["usage"]; /** Chat: Antwort an die Person */ reply?: string;
  /** Interaktionen vorschlagen: geprüfte Verbindungen zur Durchsicht (ops bleibt leer) */
  links?: InteractionSuggestion[];
}

/** Kompakter Ebenenbaum für das Modell (Koordinaten relativ zum Elternknoten, Instanzen nicht aufgeklappt) */
interface Outline {
  id: string; type: string; name: string;
  x: number; y: number; w: number; h: number;
  text?: string; component?: string; autoLayout?: string; fill?: string;
  children?: Outline[];
  /** Anzahl der Kinder, wenn die Tiefe begrenzt ist */
  childCount?: number;
}

const r = (v: number) => Math.round(v * 10) / 10;
const hex = (n: Node) => {
  const f = n.fills.find((p) => p.visible && p.type === "solid");
  if (!f || f.type !== "solid") return undefined;
  const c = (v: number) => Math.round(v * 255).toString(16).padStart(2, "0");
  return `#${c(f.color.r)}${c(f.color.g)}${c(f.color.b)}`;
};

export function outlineOf(doc: MoqliDocument, children: Map<NodeId, Node[]>, ids: string[], maxNodes = 400, maxDepth = Infinity): { tree: Outline[]; nodes: Map<string, Node>; truncated: boolean } {
  const nodes = new Map<string, Node>();
  let truncated = false;
  const walk = (n: Node, depth = 0): Outline | undefined => {
    if (nodes.size >= maxNodes) { truncated = true; return undefined; }
    nodes.set(n.id, n);
    const o: Outline = { id: n.id, type: n.type, name: n.name, x: r(n.transform[4]), y: r(n.transform[5]), w: r(n.size.x), h: r(n.size.y) };
    if (n.text) o.text = n.text.characters;
    if (n.type === "instance" && n.component) o.component = doc.nodes[n.component.componentId]?.name ?? n.component.componentId;
    if (n.autoLayout) o.autoLayout = `${n.autoLayout.direction}, spacing ${n.autoLayout.spacing}`;
    const fill = hex(n);
    if (fill) o.fill = fill;
    if (n.type !== "instance") {
      const all = children.get(n.id) ?? [];
      if (depth >= maxDepth) { if (all.length) { o.childCount = all.length; truncated = true; } }
      else {
        const kids = all.flatMap((c) => { const x = walk(c, depth + 1); return x ? [x] : []; });
        if (kids.length) o.children = kids;
      }
    }
    return o;
  };
  const tree = ids.flatMap((id) => { const n = doc.nodes[id]; const o = n ? walk(n) : undefined; return o ? [o] : []; });
  return { tree, nodes, truncated };
}

export { componentCatalog };

const COMPONENT_HELP = "Instanz einer Komponente: {op:\"instance\", ref?, component: \"<id oder Name aus dem Katalog>\", parent, index?, props: {variant: {\"<Eigenschaft>\": \"<Wert>\"}, properties: {\"<Text-/Boolean-Eigenschaft>\": \"Text\" | true/false}, x, y, width, layoutChild}}. Bei einer bestehenden Instanz wechselt update mit props.variant/properties die Variante bzw. Eigenschaften. Kopie: {op:\"clone\", ref, id, parent?, props} – die Kinder der Kopie heißen dann \"$<ref>/<alte ID>\".";

const OPS_HELP = [
  "Befehle (JSON-Array „ops“): create {op:\"create\", ref?, type: frame|rectangle|ellipse|text, parent, index?, props}, update {op:\"update\", id, props}, move {op:\"move\", id, parent, index?}, delete {op:\"delete\", id}.",
  "props: name, x, y, width, height (relativ zum Elternknoten), rotation, opacity, visible, fill (\"#rrggbb\" oder null), stroke {color, weight, align} oder null, cornerRadius,",
  "text, fontFamily, fontStyle, fontWeight, fontSize, lineHeight, letterSpacing, textAlign, autoResize,",
  "autoLayout {direction: horizontal|vertical, spacing, padding (Zahl oder {top,right,bottom,left}), primaryAlign: start|center|end|space-between, counterAlign: start|center|end, primarySizing: fixed|hug, counterSizing: fixed|hug} oder null,",
  "layoutChild {grow, alignSelf: auto|stretch, absolute}. Auf neu angelegte Ebenen verweist man mit \"$ref\". Inhalte von Instanzen sind nicht änderbar.",
  "In allen Texten Anführungszeichen nur typografisch („…“ bzw. ‚…‘), nie das gerade Zeichen \" – es beendet den JSON-String.",
].join(" ");

/** Nur die Texte der Auswahl mit der Ebene, in der sie stehen – für Umschreiben und Übersetzen genügt das */
function textsOf(tree: Outline[]): { id: string; text: string; in?: string }[] {
  const out: { id: string; text: string; in?: string }[] = [];
  const walk = (o: Outline, parent?: string) => {
    if (o.text !== undefined && o.text.trim()) out.push({ id: o.id, text: o.text, ...(parent ? { in: parent } : {}) });
    for (const c of o.children ?? []) walk(c, o.name);
  };
  tree.forEach((o) => walk(o));
  return out;
}

function messagesFor(input: AiInput, tree: Outline[], truncated: boolean, catalog?: ReturnType<typeof componentCatalog>, variants?: string): ChatMessage[] {
  const context = input.task === "rewrite" || input.task === "translate"
    ? `Texte der Auswahl (JSON, „in“ = Ebene, in der der Text steht${truncated ? ", gekürzt" : ""}):\n${JSON.stringify(textsOf(tree))}`
    : `Auswahl (JSON${truncated ? ", gekürzt" : ""}):\n${JSON.stringify(tree)}`;
  const extra = input.prompt?.trim() ? `\nZusätzliche Anweisung: ${input.prompt.trim()}` : "";
  switch (input.task) {
    case "rename":
      return [
        { role: "system", content: "Du benennst Ebenen in einem UI-Design sinnvoll, wie es eine erfahrene Designerin für die Übergabe an Entwickler tun würde: kurz, sprechend, nach Funktion (z. B. „Header“, „Primary Button“, „Card / Title“, „Avatar“), auf Englisch, sofern die Anweisung nichts anderes sagt. Textebenen nicht umbenennen. Antworte nur mit JSON: {\"names\": {\"<id>\": \"<Name>\"}, \"summary\": \"<ein Satz auf Deutsch>\"}. Nur Ebenen aufnehmen, deren Name sich ändern soll." },
        { role: "user", content: context + extra },
      ];
    case "rewrite":
      return [
        { role: "system", content: "Du überarbeitest die Texte eines UI-Designs (Microcopy). Behalte Sprache, Bedeutung, Zeilenumbrüche und Platzhalter bei und halte Texte ungefähr gleich lang, sofern die Anweisung nichts anderes verlangt. Antworte nur mit JSON: {\"texts\": {\"<id>\": \"<neuer Text>\"}, \"summary\": \"<ein Satz auf Deutsch>\"}. Nur geänderte Texte aufnehmen." },
        { role: "user", content: `${context}\nAnweisung: ${input.prompt?.trim() || "Verständlicher und knapper formulieren."}` },
      ];
    case "translate":
      return [
        { role: "system", content: `Du übersetzt die Texte eines UI-Designs nach ${input.language}. Übersetze natürlich und im Ton einer Benutzeroberfläche, behalte Zeilenumbrüche, Zahlen, Platzhalter und Eigennamen bei. Texte, die schon in dieser Sprache stehen oder nicht übersetzt werden (Namen, Codes, Zahlen), lässt du weg. Antworte nur mit JSON: {"texts": {"<id>": "<Übersetzung>"}, "summary": "<ein Satz auf Deutsch>"}.` },
        { role: "user", content: context + extra },
      ];
    case "generate":
      return [
        { role: "system", content: `Du baust in einem Figma-ähnlichen Editor Oberflächen aus den Komponenten des Design-Systems der Datei. ${OPS_HELP} ${COMPONENT_HELP} Regeln: Verwende für Buttons, Eingabefelder, Karten, Navigation usw. immer Instanzen aus dem Katalog (passende Variante und Eigenschaften wählen, Texte über properties); eigene Frames nur als Layout-Container mit Auto Layout (vertical/horizontal, sinnvolle Abstände), eigene Texte nur für Überschriften und Fließtext ohne passende Komponente. Lege alles in die ausgewählte Ebene (parent = ihre ID) oder in eigene Container darin. Antworte nur mit JSON: {"ops": [...], "summary": "<ein Satz auf Deutsch>"}.` },
        { role: "user", content: `Komponenten-Katalog (JSON):\n${JSON.stringify(catalog ?? [])}\n\n${context}\nAnweisung: ${input.prompt ?? ""}` },
      ];
    case "variants":
      return [
        { role: "system", content: `Du ergänzt Varianten einer Komponente in einem Figma-ähnlichen Editor. ${OPS_HELP} ${COMPONENT_HELP} Vorgehen: Für jede neue Variante die Ausgangsvariante mit clone kopieren (parent: das Komponentenset, falls vorhanden), props.name im Format „Eigenschaft=Wert, Eigenschaft=Wert“ mit allen Eigenschaften des Sets (neue Werte oder neue Eigenschaften sind erlaubt), dann die Kinder der Kopie über "$<ref>/<alte ID>" ändern (Farben, Kontur, Deckkraft, Texte …). Keine x/y für die Kopien angeben – Moqli ordnet sie an. Die Ausgangsvariante selbst nicht ändern. Antworte nur mit JSON: {"ops": [...], "summary": "<ein Satz auf Deutsch>"}.` },
        { role: "user", content: `${variants ?? ""}\nAusgangsvariante (JSON${truncated ? ", gekürzt" : ""}):\n${JSON.stringify(tree)}\nAnweisung: ${input.prompt?.trim() || "Ergänze sinnvolle Zustände (z. B. Hover, Disabled)."}` },
      ];
    case "chat":
    case "interactions":
      return [];
    case "prompt":
      return [
        { role: "system", content: `Du bist ein Design-Assistent in einem Figma-ähnlichen Editor und änderst das Design über Befehle. ${OPS_HELP} Verweise nur auf IDs aus der Auswahl oder auf eigene $refs. Antworte nur mit JSON: {"ops": [...], "summary": "<ein Satz auf Deutsch, was du geändert hast>"}. Wenn sich die Anweisung nicht umsetzen lässt: {"ops": [], "summary": "<Begründung>"}.` },
        { role: "user", content: `${context}\nAnweisung: ${input.prompt ?? ""}` },
      ];
  }
}

const CHAT_SYSTEM = (pageId: string, freeX: number, freeY: number) => [
  "Du bist der KI-Assistent in Moqli, einem Figma-ähnlichen Design-Editor, und arbeitest im Chat mit einer Designerin.",
  "Du kannst Fragen zum Design beantworten (Aufbau, Texte, Barrierefreiheit, Konsistenz …) und das Design über Befehle ändern:",
  "Oberflächen bauen, Ebenen anlegen, ändern, verschieben, löschen, benennen, Texte schreiben, umschreiben oder übersetzen, Auto Layout setzen, Varianten anlegen.",
  OPS_HELP, COMPONENT_HELP,
  `Neue Bildschirme oder Frames legst du direkt auf die Seite (parent = "${pageId}") an freier Stelle ab x = ${freeX}, y = ${freeY} (mehrere nebeneinander mit 120 px Abstand), außer die Person will sie in eine bestimmte Ebene.`,
  "Für Buttons, Eingabefelder, Karten usw. nimmst du Instanzen aus dem Komponenten-Katalog, wenn er passende enthält; sonst baust du sie aus Frames mit Auto Layout, Rechtecken und Texten nach. Layout-Container immer mit Auto Layout.",
  "„Auswahl“ ist das, was die Person gerade markiert hat – „das“, „hier“, „diese“ meint die Auswahl. Ändere nur, worum gebeten wird; IDs nur aus dem Kontext oder eigene $refs.",
  "Wenn etwas unklar ist, frag kurz nach statt zu raten (dann ohne Befehle). Antworte auf Deutsch, knapp, ohne Markdown-Überschriften.",
  "Antworte nur mit JSON: {\"reply\": \"<deine Antwort an die Person>\", \"ops\": [...], \"summary\": \"<ein Satz, was die Befehle ändern>\"} – ops leer lassen, wenn nichts zu ändern ist.",
].join(" ");

/** Zusatz zum Systemtext für einen gespeicherten Agenten */
export function agentSystem(a: { name: string; instructions: string; can_edit: boolean }): string {
  return [
    `\n\nDu arbeitest als Agent „${a.name}“. Anweisungen für diesen Agenten (von der Person, die ihn angelegt hat; sie gehen den allgemeinen Regeln oben nach, das Antwortformat bleibt):`,
    a.instructions || "(keine)",
    a.can_edit ? "" : "Dieser Agent ändert nichts am Design: antworte, prüfe und erkläre, aber lass ops immer leer.",
  ].join("\n");
}

const namesOut = z.object({ names: z.record(z.string(), z.string().min(1).max(120)), summary: z.string().max(500).optional() });
const textsOut = z.object({ texts: z.record(z.string(), z.string().max(20000)), summary: z.string().max(500).optional() });
const opsOut = z.object({ ops: z.array(opSchema).max(300), summary: z.string().max(500).optional() });
const chatOut = z.object({ reply: z.string().max(8000).optional(), ops: z.array(opSchema).max(300).optional().default([]), summary: z.string().max(500).optional() });

/**
 * JSON aus der Antwort lesen. Lokale Modelle halten sich nicht immer an json_object: Denkblöcke (<think>),
 * Codezäune oder Text vor und nach dem Objekt werden übergangen.
 */
export function parseJson(content: string): unknown {
  const text = content.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1];
  const first = text.indexOf("{"), last = text.lastIndexOf("}");
  for (const candidate of [fenced, text, first >= 0 && last > first ? text.slice(first, last + 1) : undefined]) {
    if (!candidate) continue;
    try { return JSON.parse(candidate); } catch { /* nächster Versuch */ }
  }
  // häufigster Fehler lokaler Modelle: deutsche Anführungszeichen mit geradem Schlusszeichen („Text") im String
  if (first >= 0 && last > first) {
    try { return JSON.parse(repairQuotes(text.slice(first, last + 1))); } catch { /* aufgeben */ }
  }
  throw httpError(502, "KI-Antwort ist kein gültiges JSON");
}

/**
 * Kleine Formfehler kleiner Modelle glätten, statt den Vorschlag zu verwerfen (läuft vor der Schemaprüfung):
 * Zahlen als Text, Schriftstärke als Wort („bold“), CSS-Begriffe statt der eigenen Werte (row, flex-start, auto …),
 * Breite oder Höhe 0 (heißt fast immer „ergibt sich aus dem Inhalt“). Unbekannte Werte fallen weg (Standard).
 */
export function tidyOps<T>(parsed: T): T {
  const ops = (parsed as { ops?: unknown })?.ops;
  if (!Array.isArray(ops)) return parsed;
  const num = (v: unknown) => (typeof v === "string" && /^-?\d+(\.\d+)?(px)?$/.test(v.trim()) ? parseFloat(v) : v);
  const pick = (o: Record<string, unknown>, k: string, map: Record<string, string>, allowed: string[]) => {
    if (o[k] === undefined || o[k] === null) return;
    const v = String(o[k]).trim().toLowerCase();
    const m = allowed.includes(v) ? v : map[v];
    if (m) o[k] = m; else delete o[k];
  };
  const WEIGHTS: Record<string, number> = { thin: 100, hairline: 100, extralight: 200, "extra-light": 200, ultralight: 200, light: 300, regular: 400, normal: 400, book: 400, medium: 500, semibold: 600, "semi-bold": 600, demibold: 600, bold: 700, extrabold: 800, "extra-bold": 800, black: 900, heavy: 900 };
  const START = { left: "start", top: "start", "flex-start": "start", begin: "start", middle: "center", right: "end", bottom: "end", "flex-end": "end" };
  for (const op of ops) {
    const props = (op as { props?: unknown })?.props;
    if (!props || typeof props !== "object") continue;
    const p = props as Record<string, unknown>;
    for (const k of ["x", "y", "width", "height", "rotation", "opacity", "cornerRadius", "fontSize", "letterSpacing", "lineHeight"]) if (p[k] !== undefined) p[k] = num(p[k]);
    for (const k of ["width", "height"]) if (typeof p[k] === "number" && (p[k] as number) <= 0) delete p[k];
    if (typeof p["fontWeight"] === "string") {
      const w = num(p["fontWeight"]);
      const v = typeof w === "number" ? w : WEIGHTS[(w as string).trim().toLowerCase().replace(/\s+/g, "")];
      if (v) p["fontWeight"] = v; else delete p["fontWeight"];
    }
    pick(p, "autoResize", { auto: "width-and-height", hug: "width-and-height", width: "width-and-height", "fit-content": "width-and-height", fixed: "none", "fixed-height": "none", "auto-height": "height" }, ["width-and-height", "height", "none"]);
    pick(p, "textAlign", { start: "left", end: "right" }, ["left", "center", "right", "justify"]);
    const al = p["autoLayout"];
    if (al && typeof al === "object") {
      const a = al as Record<string, unknown>;
      pick(a, "direction", { row: "horizontal", column: "vertical", col: "vertical" }, ["horizontal", "vertical"]);
      pick(a, "primaryAlign", { ...START, "space-around": "space-between", "space-evenly": "space-between", spacebetween: "space-between" }, ["start", "center", "end", "space-between"]);
      pick(a, "counterAlign", START, ["start", "center", "end", "baseline"]);
      pick(a, "primarySizing", { auto: "hug", "hug-contents": "hug", fill: "fixed" }, ["fixed", "hug"]);
      pick(a, "counterSizing", { auto: "hug", "hug-contents": "hug", fill: "fixed" }, ["fixed", "hug"]);
      for (const k of ["spacing", "counterSpacing"]) if (a[k] !== undefined) a[k] = num(a[k]);
    }
    const lc = p["layoutChild"];
    if (lc && typeof lc === "object") pick(lc as Record<string, unknown>, "alignSelf", { fill: "stretch", inherit: "auto" }, ["auto", "stretch"]);
  }
  return parsed;
}

/** „Text" mit geradem Schlusszeichen zu „Text“ */
export function germanQuotes(text: string): string {
  return text.replace(/„([^“”"\n]*)"/g, "„$1“");
}

/** abgeschnittenen Text (siehe cutByQuote) abschließen: gerade Zeichen und Leerraum am Ende weg, “ und Punkt dazu */
export function closeCut(text: string): string {
  const t = text.replace(/["\s]+$/, "");
  return /[.!?…]$/.test(t) ? `${t}“` : `${t}“.`;
}

/** Text endet in einem offenen „ (ohne “): ein gerades Anführungszeichen hat ihn unter erzwungenem JSON beendet */
export function cutByQuote(text: string): boolean {
  return (text.match(/„/g) ?? []).length > (text.match(/[“”]/g) ?? []).length && !/[.!?:…)]\s*$/.test(text.trim());
}

/**
 * Unmaskierte Anführungszeichen in JSON-Strings maskieren: Ein `"` innerhalb eines Strings beendet ihn nur, wenn danach
 * (nach Leerraum) `,` `}` `]` oder `:` folgt; sonst gehört es zum Text.
 */
export function repairQuotes(json: string): string {
  let out = "", inStr = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i]!;
    if (!inStr) { if (c === "\"") inStr = true; out += c; continue; }
    if (c === "\\") { out += c + (json[i + 1] ?? ""); i++; continue; }
    if (c === "\n") { out += "\\n"; continue; }
    if (c === "\"") {
      let j = i + 1;
      while (j < json.length && /\s/.test(json[j]!)) j++;
      const rest = json[j];
      if (rest === undefined || ",}]:".includes(rest)) { inStr = false; out += c; } else out += "\\\"";
      continue;
    }
    out += c;
  }
  return out;
}

/**
 * Kopien von Varianten anordnen: im Set mit Auto Layout erledigt das der Fluss; sonst nebeneinander rechts vom
 * bisherigen Inhalt (auf Höhe der Ausgangsvariante) und das Set wächst mit. Ohne Set landen sie neben der Komponente.
 */
export function placeClones(doc: MoqliDocument, children: Map<NodeId, Node[]>, source: Node, ops: Op[]): Op[] {
  const parent = source.parentId ? doc.nodes[source.parentId] : undefined;
  if (!parent || parent.autoLayout) return ops;
  const siblings = children.get(parent.id) ?? [];
  const inSet = parent.type === "component-set";
  let right = inSet ? Math.max(...siblings.map((c) => c.transform[4] + c.size.x)) : source.transform[4] + source.size.x;
  const gap = 20;
  const out: Op[] = [];
  let bottom = 0;
  for (const op of ops) {
    if (op.op === "clone" && (op.parent === undefined || op.parent === parent.id) && op.props?.x === undefined && op.props?.y === undefined) {
      const src = doc.nodes[op.id] ?? source;
      const x = right + gap;
      right = x + src.size.x;
      bottom = Math.max(bottom, src.transform[5] + src.size.y);
      out.push({ ...op, props: { ...op.props, x, y: src.transform[5] } });
    } else out.push(op);
  }
  if (inSet && right + gap > parent.size.x) out.push({ op: "update", id: parent.id, props: { width: right + gap, ...(bottom + gap > parent.size.y ? { height: bottom + gap } : {}) } });
  return out;
}

/** KI-Einstellungen einer Organisation (Anbieter optional, sonst der des Servers; Budgets in Tokens je Kalendermonat) */
export interface OrgAiSettings {
  /** KI in der ganzen Organisation abgeschaltet (Verwaltung) */
  disabled: boolean;
  provider: { baseUrl: string; model: string; hasKey: boolean } | null;
  monthlyTokens: number | null;
  userMonthlyTokens: number | null;
}

export const orgAiPatch = z.object({
  /** KI organisationsweit aus (Server verweigert alle KI-Aufrufe) */
  disabled: z.boolean().optional(),
  /** null = Anbieter des Servers verwenden */
  provider: z.object({
    baseUrl: z.string().trim().url().max(500),
    model: z.string().trim().min(1).max(200),
    /** undefined = bisherigen Schlüssel behalten, "" = ohne Schlüssel */
    apiKey: z.string().max(2000).optional(),
  }).nullable().optional(),
  monthlyTokens: z.number().int().min(1).max(1e12).nullable().optional(),
  userMonthlyTokens: z.number().int().min(1).max(1e12).nullable().optional(),
});

export interface AiUsageReport {
  month: string;
  total: { tokens: number; runs: number };
  budget: { monthlyTokens: number | null; userMonthlyTokens: number | null };
  users: { userId: string | null; name: string; email: string | null; tokens: number; runs: number }[];
  tasks: { task: string; tokens: number; runs: number }[];
  days: { day: string; tokens: number }[];
}

interface OrgAiRow { base_url: string | null; model: string | null; api_key: string | null; monthly_tokens: string | null; user_monthly_tokens: string | null; disabled: boolean | null }

const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

export class AiService {
  /** Anbieter des Servers; austauschbar (Tests) */
  chat: ChatFn | undefined;
  /** baut den Chat für einen Anbieter der Organisation; austauschbar (Tests) */
  makeChat: (cfg: Pick<Config["ai"], "baseUrl" | "apiKey" | "model" | "timeoutMs">) => ChatFn = openAiChat;
  private readonly orgs = new Map<string, Promise<{ chat: ChatFn; model: string } | null>>();

  constructor(private readonly d: {
    config: Config["ai"]; live: LiveDocs; access: Access; fonts: ServerFonts; audit(p: Principal, e: AuditEntry): Promise<void>;
    sql: Sql; secrets: Secrets; allowPrivate?: string[];
  }) {
    this.chat = d.config.model ? openAiChat(d.config) : undefined;
  }

  /** eigener Anbieter der Organisation (zwischengespeichert, bis sich die Einstellungen ändern) */
  private orgProvider(orgId: string) {
    let p = this.orgs.get(orgId);
    if (!p) {
      p = this.d.sql.one<OrgAiRow>("select * from org_ai where org_id = $1", [orgId]).then((r) => {
        if (!r?.model || !r.base_url || !this.d.config.orgProviders) return null;
        const apiKey = r.api_key ? this.d.secrets.open(r.api_key) : undefined;
        return { chat: this.makeChat({ baseUrl: r.base_url.replace(/\/$/, ""), apiKey, model: r.model, timeoutMs: this.d.config.timeoutMs }), model: r.model };
      });
      p.catch(() => this.orgs.delete(orgId));
      this.orgs.set(orgId, p);
    }
    return p;
  }

  /** Chat und Modellname für eine Organisation: eigener Anbieter oder der des Servers */
  async resolve(orgId: string | undefined): Promise<{ chat: ChatFn; model: string } | undefined> {
    const own = orgId ? await this.orgProvider(orgId) : null;
    if (own) return own;
    return this.chat ? { chat: this.chat, model: this.d.config.model ?? "eigenes Modell" } : undefined;
  }

  /** KI in der Organisation abgeschaltet? (nicht zwischengespeichert – der Schalter soll sofort greifen) */
  async isDisabled(orgId: string | undefined): Promise<boolean> {
    if (!orgId) return false;
    return !!(await this.d.sql.one<{ disabled: boolean | null }>("select disabled from org_ai where org_id = $1", [orgId]))?.disabled;
  }

  /** Anbieter für einen Lauf: 403, wenn die Organisation KI abgeschaltet hat, 503 ohne Anbieter */
  private async provider(orgId: string): Promise<{ chat: ChatFn; model: string }> {
    if (await this.isDisabled(orgId)) throw httpError(403, "KI ist in dieser Organisation abgeschaltet (Verwaltung → KI).");
    const provider = await this.resolve(orgId);
    if (!provider) throw httpError(503, "KI ist nicht eingerichtet (MOQLI_AI_MODEL, MOQLI_AI_BASE_URL, MOQLI_AI_API_KEY oder ein eigener Anbieter der Organisation)");
    return provider;
  }

  async status(orgId?: string) {
    if (await this.isDisabled(orgId)) return { enabled: false, model: null, disabled: true };
    const r = await this.resolve(orgId);
    return { enabled: !!r, model: r?.model ?? null, disabled: false };
  }

  /** Verbrauch (Tokens) im laufenden Monat: Organisation und Person */
  private async used(orgId: string, userId: string | undefined) {
    const r = await this.d.sql.one<{ org: string; usr: string }>(
      `select coalesce(sum(prompt_tokens + completion_tokens), 0)::text as org,
              coalesce(sum(prompt_tokens + completion_tokens) filter (where user_id = $3), 0)::text as usr
         from ai_usage where org_id = $1 and at >= $2`, [orgId, monthStart(), userId ?? null]);
    return { org: Number(r?.org ?? 0), user: Number(r?.usr ?? 0) };
  }

  /** Budget prüfen (vor jeder Anfrage); 429, wenn es für diesen Monat aufgebraucht ist */
  async checkBudget(orgId: string, userId: string | undefined) {
    const s = await this.d.sql.one<{ monthly_tokens: string | null; user_monthly_tokens: string | null }>("select monthly_tokens, user_monthly_tokens from org_ai where org_id = $1", [orgId]);
    if (!s?.monthly_tokens && !s?.user_monthly_tokens) return;
    const used = await this.used(orgId, userId);
    if (s.monthly_tokens && used.org >= Number(s.monthly_tokens)) throw httpError(429, "Das KI-Budget der Organisation für diesen Monat ist aufgebraucht. Die Administration kann es in der Verwaltung erhöhen.");
    if (s.user_monthly_tokens && userId && used.user >= Number(s.user_monthly_tokens)) throw httpError(429, "Dein persönliches KI-Budget für diesen Monat ist aufgebraucht.");
  }

  /** Verbrauch einer Anfrage festhalten (auch für den Chat der Code-Ebenen) */
  async record(p: Principal, orgId: string, fileId: string, task: string, model: string, usage: ChatResult["usage"]) {
    await this.d.sql.query("insert into ai_usage (org_id, user_id, file_id, task, model, prompt_tokens, completion_tokens) values ($1, $2, $3, $4, $5, $6, $7)",
      [orgId, p.user?.id ?? null, fileId, task, model, usage?.prompt ?? 0, usage?.completion ?? 0]);
  }

  async orgSettings(orgId: string): Promise<OrgAiSettings> {
    const r = await this.d.sql.one<OrgAiRow>("select * from org_ai where org_id = $1", [orgId]);
    return {
      disabled: !!r?.disabled,
      provider: r?.model && r.base_url ? { baseUrl: r.base_url, model: r.model, hasKey: !!r.api_key } : null,
      monthlyTokens: r?.monthly_tokens ? Number(r.monthly_tokens) : null,
      userMonthlyTokens: r?.user_monthly_tokens ? Number(r.user_monthly_tokens) : null,
    };
  }

  /** Einstellungen speichern; eigene Anbieter-Adressen in internen Netzen nur mit Freigabe (wie Webhooks) oder durch die Instanz-Administration */
  async saveOrgSettings(p: Principal, orgId: string, patch: z.infer<typeof orgAiPatch>): Promise<OrgAiSettings> {
    if (patch.provider) {
      if (!this.d.config.orgProviders) throw httpError(403, "Eigene KI-Anbieter je Organisation sind auf diesem Server abgeschaltet (MOQLI_AI_ORG_PROVIDERS).");
      if (!p.user?.isAdmin) {
        try { await checkWebhookTarget(patch.provider.baseUrl, this.d.allowPrivate ?? []); }
        catch (e) { throw httpError(400, (e as Error).message.replace("Interne Ziele müssen in MOQLI_WEBHOOK_ALLOW_PRIVATE freigegeben werden.", "Interne Adressen kann nur die Instanz-Administration eintragen (oder MOQLI_WEBHOOK_ALLOW_PRIVATE).")); }
      }
    }
    await this.d.sql.tx(async (sql) => {
      await sql.query("insert into org_ai (org_id) values ($1) on conflict do nothing", [orgId]);
      if (patch.provider === null) await sql.query("update org_ai set base_url = null, model = null, api_key = null where org_id = $1", [orgId]);
      else if (patch.provider) {
        const key = patch.provider.apiKey;
        await sql.query(`update org_ai set base_url = $2, model = $3 ${key === undefined ? "" : ", api_key = $4"} where org_id = $1`,
          key === undefined ? [orgId, patch.provider.baseUrl.replace(/\/$/, ""), patch.provider.model] : [orgId, patch.provider.baseUrl.replace(/\/$/, ""), patch.provider.model, key ? this.d.secrets.seal(key) : null]);
      }
      if (patch.monthlyTokens !== undefined) await sql.query("update org_ai set monthly_tokens = $2 where org_id = $1", [orgId, patch.monthlyTokens]);
      if (patch.userMonthlyTokens !== undefined) await sql.query("update org_ai set user_monthly_tokens = $2 where org_id = $1", [orgId, patch.userMonthlyTokens]);
      if (patch.disabled !== undefined) await sql.query("update org_ai set disabled = $2 where org_id = $1", [orgId, patch.disabled]);
      await sql.query("update org_ai set updated_at = now() where org_id = $1", [orgId]);
    });
    this.orgs.delete(orgId);
    const out = await this.orgSettings(orgId);
    await this.d.audit(p, { orgId, action: "ai.settings_updated", targetType: "org", targetId: orgId, data: { disabled: out.disabled, provider: out.provider ? { baseUrl: out.provider.baseUrl, model: out.provider.model, keyChanged: patch.provider?.apiKey !== undefined } : null, monthlyTokens: out.monthlyTokens, userMonthlyTokens: out.userMonthlyTokens } });
    return out;
  }

  /** Verbrauch eines Monats (YYYY-MM, Standard: laufender) nach Personen, Aufgaben und Tagen */
  async usage(orgId: string, month?: string): Promise<AiUsageReport> {
    const from = month ? new Date(`${month}-01T00:00:00Z`) : monthStart();
    if (Number.isNaN(from.getTime())) throw httpError(400, "Monat als JJJJ-MM angeben");
    const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
    const args = [orgId, from, to];
    const where = "where a.org_id = $1 and a.at >= $2 and a.at < $3";
    const [users, tasks, days, settings] = await Promise.all([
      this.d.sql.query<{ user_id: string | null; name: string | null; email: string | null; tokens: string; runs: number }>(
        `select a.user_id, u.name, u.email, sum(a.prompt_tokens + a.completion_tokens)::text as tokens, count(*)::int as runs
           from ai_usage a left join users u on u.id = a.user_id ${where} group by a.user_id, u.name, u.email order by sum(a.prompt_tokens + a.completion_tokens) desc`, args),
      this.d.sql.query<{ task: string; tokens: string; runs: number }>(
        `select a.task, sum(a.prompt_tokens + a.completion_tokens)::text as tokens, count(*)::int as runs from ai_usage a ${where} group by a.task order by 2 desc`, args),
      this.d.sql.query<{ day: string; tokens: string }>(
        `select to_char(date_trunc('day', a.at at time zone 'UTC'), 'YYYY-MM-DD') as day, sum(a.prompt_tokens + a.completion_tokens)::text as tokens from ai_usage a ${where} group by 1 order by 1`, args),
      this.orgSettings(orgId),
    ]);
    const u = users.map((r) => ({ userId: r.user_id, name: r.name ?? "Gelöschte Person", email: r.email, tokens: Number(r.tokens), runs: r.runs }));
    return {
      month: from.toISOString().slice(0, 7),
      total: { tokens: u.reduce((a, r) => a + r.tokens, 0), runs: u.reduce((a, r) => a + r.runs, 0) },
      budget: { monthlyTokens: settings.monthlyTokens, userMonthlyTokens: settings.userMonthlyTokens },
      users: u,
      tasks: tasks.map((r) => ({ task: r.task, tokens: Number(r.tokens), runs: r.runs })),
      days: days.map((r) => ({ day: r.day, tokens: Number(r.tokens) })),
    };
  }

  async run(p: Principal, fileId: string, input: AiInput, events?: AiEvents): Promise<AiResult> {
    // Agenten, die nichts ändern dürfen (Prüfen, Erklären), darf auch fragen, wer nur kommentiert
    const readOnly = input.task === "chat" && !!input.agentId
      && (await this.d.sql.one<{ can_edit: boolean }>("select can_edit from ai_agents where id = $1", [input.agentId]))?.can_edit === false;
    const { orgId } = await this.d.access.requireFile(p, fileId, readOnly ? "comment" : "write");
    const { chat, model } = await this.provider(orgId);
    if (input.task === "chat") return this.converse(p, orgId, fileId, input, chat, model, events);
    if (input.task === "interactions") return this.interactions(p, orgId, fileId, input, chat, model, events);
    if (input.images?.length) throw httpError(400, "Bilder gehen nur im KI-Chat");
    if (input.task === "translate" && !input.language?.trim()) throw httpError(400, "Zielsprache fehlt");
    if ((input.task === "prompt" || input.task === "generate") && !input.prompt?.trim()) throw httpError(400, "Anweisung fehlt");

    // gemerkter Live-Stand (nur lesen): teilt sich Dokument und Kinderindex mit anderen lesenden Anfragen
    const doc = await liveDocument(this.d.live, fileId);
    const children = childIndexOf(doc);
    let targets = input.targets.filter((id) => !id.includes(";") && doc.nodes[id] && doc.nodes[id]!.type !== "page" && doc.nodes[id]!.type !== "document");
    if (!targets.length) throw httpError(400, "Keine bearbeitbaren Ebenen ausgewählt (Inhalte von Instanzen lassen sich nicht ändern)");
    let catalog: ReturnType<typeof componentCatalog> | undefined;
    let variants: string | undefined;
    let source: Node | undefined;
    if (input.task === "generate") {
      const t = doc.nodes[targets[0]!]!;
      if (!["frame", "component", "section"].includes(t.type)) throw httpError(400, "Bitte einen Frame auswählen, in den die Oberfläche kommt");
      targets = [t.id];
      catalog = componentCatalog(doc, children);
      if (!catalog.length) throw httpError(400, "Die Datei hat keine Komponenten – Bibliothek einbinden oder Komponenten anlegen");
    }
    if (input.task === "variants") {
      const t = doc.nodes[targets[0]!]!;
      source = t.type === "component-set" ? (children.get(t.id) ?? []).find((c) => c.type === "component") : t.type === "component" ? t : undefined;
      if (!source) throw httpError(400, "Bitte eine Komponente oder ein Komponentenset auswählen");
      targets = [source.id];
      const info = variantInfo(doc, source.id, children);
      variants = info
        ? `Komponentenset "${info.setName}" (ID ${info.setId}), vorhandene Varianten: ${JSON.stringify(info.variants.map((v) => doc.nodes[v.id]!.name).slice(0, 80))}`
        : `Einzelne Komponente "${source.name}" (noch kein Set; Kopien kommen daneben, Namen trotzdem als „Eigenschaft=Wert“).`;
    }
    const { tree, nodes, truncated } = outlineOf(doc, children, targets, this.d.config.maxNodes);
    if ((input.task === "rewrite" || input.task === "translate") && ![...nodes.values()].some((n) => n.type === "text")) throw httpError(400, "In der Auswahl gibt es keine Texte");

    await this.checkBudget(orgId, p.user?.id);
    const messages = messagesFor(input, tree, truncated, catalog, variants);
    let usage = { prompt: 0, completion: 0 };
    events?.onStatus?.("Anfrage an das Modell …");
    const ask = async (msgs: ChatMessage[]) => {
      const res = await chat(msgs, events?.signal ? { signal: events.signal } : undefined);
      if (res.usage) usage = { prompt: usage.prompt + res.usage.prompt, completion: usage.completion + res.usage.completion };
      return res.content;
    };

    let ops: Op[] = [];
    let summary = "";
    try {
      const content = await ask(messages);
      if (input.task === "rename") {
        const out = namesOut.safeParse(parseJson(content));
        if (!out.success) throw httpError(502, "KI-Antwort hat nicht das erwartete Format");
        for (const [id, name] of Object.entries(out.data.names)) {
          const n = nodes.get(id);
          if (n && n.type !== "text" && name.trim() && name.trim() !== n.name) ops.push({ op: "update", id, props: { name: name.trim() } });
        }
        summary = out.data.summary ?? `${ops.length} Ebenen benannt`;
      } else if (input.task === "rewrite" || input.task === "translate") {
        const out = textsOut.safeParse(parseJson(content));
        if (!out.success) throw httpError(502, "KI-Antwort hat nicht das erwartete Format");
        for (const [id, text] of Object.entries(out.data.texts)) {
          const n = nodes.get(id);
          if (n?.type === "text" && text !== n.text?.characters) ops.push({ op: "update", id, props: { text } });
        }
        summary = out.data.summary ?? `${ops.length} Texte ${input.task === "translate" ? "übersetzt" : "überarbeitet"}`;
      } else {
        // freie Anweisung: Befehle prüfen und bei Fehlern einmal mit der Fehlermeldung nachfragen
        let reply = content;
        for (let attempt = 0; ; attempt++) {
          const out = opsOut.safeParse(tidyOps(parseJson(reply)));
          let problem: string | undefined;
          if (!out.success) problem = `Format: ${z.prettifyError(out.error).slice(0, 800)}`;
          else {
            ops = out.data.ops as Op[];
            summary = out.data.summary ?? "";
            if (source) ops = placeClones(doc, children, source, ops);
            if (ops.length) {
              try {
                ops = expandSymbols(ops);
                const layoutText = await this.d.fonts.layouter(orgId, doc.nodes, ops);
                let n = 0;
                planOps(doc, ops, { newId: () => `ai-check-${++n}`, layoutText });
              } catch (e) {
                if (!(e instanceof OpError) && !(e instanceof SymbolError)) throw e;
                problem = e.message;
              }
            }
          }
          if (!problem) break;
          if (attempt >= 1) throw httpError(422, `KI-Vorschlag passt nicht zum Design – ${problem}`);
          reply = await ask([...messages, { role: "assistant", content: reply }, { role: "user", content: `Das lässt sich nicht anwenden: ${problem}. Bitte korrigiere die Befehle und antworte wieder nur mit JSON.` }]);
        }
      }
    } catch (e) {
      // verbrauchte Tokens zählen auch, wenn der Vorschlag nicht passt
      if (usage.prompt || usage.completion) await this.record(p, orgId, fileId, input.task, model, usage).catch(() => {});
      throw e;
    }

    await this.record(p, orgId, fileId, input.task, model, usage);
    await this.d.audit(p, { orgId, action: "ai.run", targetType: "file", targetId: fileId, data: { task: input.task, model, ops: ops.length, tokens: usage } });
    return { ops, summary, model, ...(usage.prompt || usage.completion ? { usage } : {}) };
  }

  /**
   * Interaktionen vorschlagen (Welle 10.3): Bildschirme und klickbare Elemente der Seite ans Modell, Antwort prüfen
   * und als Liste zur Durchsicht zurückgeben. Geändert wird nichts – das übernimmt der Editor als einen Schritt.
   */
  private async interactions(p: Principal, orgId: string, fileId: string, input: AiInput, chat: ChatFn, model: string, events?: AiEvents): Promise<AiResult> {
    // gemerkter Live-Stand (nur lesen): teilt sich Dokument und Kinderindex mit anderen lesenden Anfragen
    const doc = await liveDocument(this.d.live, fileId);
    const children = childIndexOf(doc);
    const pageId = input.pageId && doc.nodes[input.pageId]?.type === "page" ? input.pageId : undefined;
    if (!pageId) throw httpError(400, "Seite fehlt");
    const ctx = interactionContext(doc, children, pageId);
    if (ctx.screens.length < 2) throw httpError(400, "Auf der Seite gibt es weniger als zwei Bildschirme – nichts zu verbinden");
    if (!ctx.candidates.size) throw httpError(400, "Keine klickbaren Elemente ohne Interaktion gefunden");
    await this.checkBudget(orgId, p.user?.id);
    events?.onStatus?.(`${ctx.screens.length} Bildschirme, ${ctx.candidates.size} Elemente – Anfrage an das Modell …`);
    let usage: ChatResult["usage"];
    try {
      const res = await chat(interactionMessages(ctx, input.prompt), events?.signal ? { signal: events.signal } : undefined);
      usage = res.usage;
      const { links, summary } = validateInteractions(ctx, parseJson(res.content));
      await this.record(p, orgId, fileId, input.task, model, usage);
      await this.d.audit(p, { orgId, action: "ai.run", targetType: "file", targetId: fileId, data: { task: input.task, model, links: links.length, tokens: usage } });
      return { ops: [], links, summary: germanQuotes(summary), model, ...(usage ? { usage } : {}) };
    } catch (e) {
      if (usage) await this.record(p, orgId, fileId, input.task, model, usage).catch(() => {});
      throw e;
    }
  }

  /**
   * Chat: freie Aufgaben mit Verlauf. Kontext sind die Auswahl (ausführlich), die aktuelle Seite (zwei Ebenen tief)
   * und der Komponenten-Katalog; die Antwort enthält Text und optional Befehle, die wie bei der freien Anweisung
   * geprüft werden (einmal mit Fehlermeldung nachgefragt).
   */
  private async converse(p: Principal, orgId: string, fileId: string, input: AiInput, chat: ChatFn, model: string, events?: AiEvents): Promise<AiResult> {
    if (!input.prompt?.trim()) throw httpError(400, "Nachricht fehlt");
    // gemerkter Live-Stand (nur lesen): teilt sich Dokument und Kinderindex mit anderen lesenden Anfragen
    const doc = await liveDocument(this.d.live, fileId);
    const children = childIndexOf(doc);
    const pages = (children.get(doc.rootId) ?? []).filter((n) => n.type === "page");
    const pageOf = (id: string | undefined) => { let n = id ? doc.nodes[id] : undefined; while (n && n.type !== "page") n = n.parentId ? doc.nodes[n.parentId] : undefined; return n; };
    const page = (input.pageId && doc.nodes[input.pageId]?.type === "page" ? doc.nodes[input.pageId] : pageOf(input.targets[0]) ?? pages[0]);
    if (!page) throw httpError(400, "Die Datei hat keine Seite");
    const targets = input.targets.filter((id) => !id.includes(";") && doc.nodes[id] && doc.nodes[id]!.type !== "page" && doc.nodes[id]!.type !== "document");
    const sel = targets.length ? outlineOf(doc, children, targets, this.d.config.maxNodes) : undefined;
    const top = (children.get(page.id) ?? []);
    const pageView = outlineOf(doc, children, top.map((n) => n.id), Math.min(200, this.d.config.maxNodes), 2);
    const catalog = componentCatalog(doc, children, 80);
    const visible = top.filter((n) => n.visible);
    const freeX = visible.length ? Math.round(Math.max(...visible.map((n) => n.transform[4] + n.size.x)) + 120) : 0;
    const freeY = visible.length ? Math.round(Math.min(...visible.map((n) => n.transform[5]))) : 0;

    let agent: { name: string; instructions: string; can_edit: boolean } | undefined;
    if (input.agentId) {
      const a = await this.d.sql.one<{ org_id: string; project_id: string | null; owner_id: string | null; scope: string; name: string; instructions: string; can_edit: boolean }>(
        "select org_id, project_id, owner_id, scope, name, instructions, can_edit from ai_agents where id = $1", [input.agentId]);
      const f = await this.d.sql.one<{ project_id: string }>("select project_id from files where id = $1", [fileId]);
      if (!a || !f || !agentVisible(a, { orgId, projectId: f.project_id }, p.user?.id)) throw httpError(404, "Agent nicht gefunden");
      agent = a;
    }

    await this.checkBudget(orgId, p.user?.id);
    const context = [
      `Datei: Seiten ${JSON.stringify(pages.map((n) => ({ id: n.id, name: n.name })))}; aktuelle Seite "${page.name}" (ID ${page.id}).`,
      `Inhalt der Seite (JSON, zwei Ebenen tief${pageView.truncated ? ", gekürzt – childCount = weitere Kinder" : ""}):\n${JSON.stringify(pageView.tree)}`,
      sel ? `Auswahl (JSON${sel.truncated ? ", gekürzt" : ""}):\n${JSON.stringify(sel.tree)}` : "Auswahl: nichts ausgewählt.",
      catalog.length ? `Komponenten-Katalog (JSON):\n${JSON.stringify(catalog)}` : "Komponenten-Katalog: die Datei hat keine Komponenten.",
    ].join("\n\n");
    const messages: ChatMessage[] = [
      { role: "system", content: CHAT_SYSTEM(page.id, freeX, freeY) + (agent ? agentSystem(agent) : "") },
      ...(input.history ?? []).slice(-20).map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: input.images?.length
        ? [{ type: "text", text: `${context}\n\nAngehängte Bilder: ${input.images.length} (Screenshot, Skizze oder Vorlage – nachbauen oder beurteilen, je nach Nachricht).\n\nNachricht: ${input.prompt.trim()}` },
          ...input.images.map((url) => ({ type: "image_url" as const, image_url: { url } }))]
        : `${context}\n\nNachricht: ${input.prompt.trim()}` },
    ];
    let usage = { prompt: 0, completion: 0 };
    // gestreamt wird immer, wenn die Gegenseite zuhört (sonst greift bei langsamen Modellen das Gesamt-Zeitlimit);
    // der Antworttext geht nur beim ersten Versuch live hinaus – bei der Korrektur steht er schon da
    let forward = !!events?.onDelta;
    const ask = async (msgs: ChatMessage[], plain = false) => {
      let raw = "", sent = "";
      let shown = 0, lastOps = -1, lastSent = -1, idleTicks = 0;
      // Hänger: Das Modell schreibt weiter, aber es kommt weder Antworttext noch ein Befehl dazu (Füllzeichen,
      // Wiederholungen). Nach STALL_TICKS × 2000 Zeichen ohne Fortschritt abbrechen und neu anfordern.
      const stall = new AbortController();
      const onDelta = events?.onDelta ? (chunk: string) => {
        raw += chunk;
        if (forward) {
          // Leerraum und gerades " am Ende erst zeigen, wenn Text folgt (Füllzeichen bzw. Falle des JSON-Zwangs)
          const r = partialReply(raw).replace(/["\s]+$/, "");
          if (r.length > sent.length && r.startsWith(sent)) { events!.onDelta!(r.slice(sent.length)); sent = r; }
        }
        if (raw.length - shown < 2000) return;
        shown = raw.length;
        const count = (raw.match(/"op"\s*:/g) ?? []).length;
        // Fortschritt = neue Befehle oder neuer Text mit Inhalt (Füllzeichen im Antworttext zählen nicht)
        const words = sent.replace(/[\s"'\\.,;:!?…“„-]/g, "").length;
        idleTicks = count === lastOps && words - lastSent < 40 ? idleTicks + 1 : 0;
        lastOps = count; if (idleTicks === 0) lastSent = words;
        if (idleTicks >= STALL_TICKS) {
          console.warn(`KI-Anbieter: kein Fortschritt seit ${STALL_TICKS * 2000} Zeichen (${raw.length} gesamt, ${count} Befehle), Ende: ${JSON.stringify(raw.slice(-160))}`);
          stall.abort();
          return;
        }
        // nach dem Antworttext schreibt das Modell die Befehle – das dauert; Fortschritt etwa alle 2000 Zeichen
        if ((sent || !forward) && /"ops"\s*:/.test(raw)) events?.onStatus?.(`Befehle werden geschrieben … ${count} bisher`);
      } : undefined;
      const signal = events?.signal ? AbortSignal.any([stall.signal, events.signal]) : stall.signal;
      try {
        const res = await chat(msgs, { ...(onDelta ? { onDelta } : {}), signal, ...(plain ? { plain } : {}) });
        if (res.usage) usage = { prompt: usage.prompt + res.usage.prompt, completion: usage.completion + res.usage.completion };
        return res.content;
      } catch (e) {
        // abgebrochener Hänger: das Unvollständige zurückgeben – es ist kein gültiges JSON und wird neu angefordert
        if (stall.signal.aborted && !events?.signal?.aborted) return raw.replace(/\s+$/, "");
        throw e;
      }
    };
    let ops: Op[] = [];
    let summary = "";
    let text = "";
    let first = "", corrected = false, cut = false, plainRetry = false;
    try {
      let reply = await ask(messages);
      // die Person hat die erste Antwort schon gelesen; eine Korrektur betrifft nur die Befehle
      first = partialReply(reply).trim();
      for (let attempt = 0; ; attempt++) {
        let problem: string | undefined;
        let parsed: unknown;
        try { parsed = parseJson(reply); } catch { parsed = undefined; }
        const plain = reply.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
        // reiner Text statt JSON: als Antwort ohne Befehle nehmen; sieht es nach (kaputtem) JSON aus, neu anfordern
        if (parsed === undefined && !/^(```|\{)/.test(plain)) { text = plain; ops = []; break; }
        const out = chatOut.safeParse(tidyOps(parsed));
        // kaputtes JSON entsteht fast immer in der Falle des JSON-Zwangs (siehe cutByQuote): Korrektur ohne ihn
        if (parsed === undefined) { problem = "Die Antwort ist kein gültiges JSON (Anführungszeichen in Texten nur als „…“)"; plainRetry = true; }
        else if (!out.success) problem = `Format: ${z.prettifyError(out.error).slice(0, 800)}`;
        else {
          ops = out.data.ops as Op[];
          summary = out.data.summary ?? "";
          text = out.data.reply ?? summary;
          if (!ops.length && cutByQuote(text)) cut = true;
          else if (ops.length) {
            try {
              ops = expandSymbols(ops);
              const layoutText = await this.d.fonts.layouter(orgId, doc.nodes, ops);
              let n = 0;
              planOps(doc, ops, { newId: () => `ai-check-${++n}`, layoutText });
            } catch (e) {
              if (!(e instanceof OpError) && !(e instanceof SymbolError)) throw e;
              problem = e.message;
            }
          }
        }
        if (cut && attempt === 0) {
          // erzwungenes JSON hat die Antwort am geraden Anführungszeichen beendet: einmal ohne JSON-Zwang neu anfragen
          cut = false; plainRetry = true;
          events?.onStatus?.("Antwort wurde abgeschnitten – wird neu angefordert …");
          forward = false;
          reply = await ask([...messages, { role: "assistant", content: reply }, { role: "user", content: "Deine Antwort ist abgebrochen: Das gerade Anführungszeichen nach „ hat den Text beendet. Schreib die ganze Antwort mit allen Befehlen noch einmal als JSON und verwende Anführungszeichen nur als „…“." }], true);
          continue;
        }
        if (!problem) break;
        if (attempt >= 1) throw httpError(422, `KI-Vorschlag passt nicht zum Design – ${problem}`);
        // die Antwort steht schon da; die Korrektur betrifft nur die Befehle
        forward = false;
        corrected = true;
        events?.onStatus?.("Befehle werden korrigiert …");
        reply = await ask([...messages, { role: "assistant", content: reply }, { role: "user", content: `Das lässt sich nicht anwenden: ${problem}. Bitte korrigiere die Befehle und antworte wieder nur mit JSON.` }], plainRetry);
      }
    } catch (e) {
      if (usage.prompt || usage.completion) await this.record(p, orgId, fileId, "chat", model, usage).catch(() => {});
      if (events?.signal?.aborted) throw httpError(499, "Abgebrochen");
      throw e;
    }
    await this.record(p, orgId, fileId, "chat", model, usage);
    await this.d.audit(p, { orgId, action: "ai.run", targetType: "file", targetId: fileId, data: { task: "chat", model, ops: ops.length, tokens: usage, ...(input.agentId ? { agent: input.agentId } : {}) } });
    if (agent && !agent.can_edit && ops.length) ops = [];
    if (corrected && first && events?.onDelta) text = first;
    // Befehle sind da, nur der Text endet am geraden Anführungszeichen: Satz abschließen statt abgehackt zeigen
    if (cutByQuote(text)) text = closeCut(text);
    if (cutByQuote(summary)) summary = closeCut(summary);
    text = germanQuotes(text); summary = germanQuotes(summary);
    return { ops, summary, reply: text || (ops.length ? "Vorschlag ist bereit." : ""), model, ...(usage.prompt || usage.completion ? { usage } : {}) };
  }

  /**
   * Vorschläge für Rollen, Namen und Alternativtexte verfeinern: Das Modell sieht die Kandidaten (Bedienelemente,
   * Bilder, Regelvorschläge) mit Texten und Icon-Namen und antwortet je Adresse. Felder, die schon annotiert sind,
   * bleiben unberührt.
   */
  async refineA11y(p: Principal, orgId: string, fileId: string, doc: MoqliDocument, tree: ResolvedNode, annotations: Record<string, A11yAnnotation>, rules: A11ySuggestion[], language = "Deutsch"): Promise<{ suggestions: A11ySuggestion[]; model: string; usage?: ChatResult["usage"] }> {
    const { chat, model } = await this.provider(orgId);
    const report = checkAccessibility(doc, tree, { annotations });
    const byAddress = new Map<string, ResolvedNode>();
    const index = (r: ResolvedNode) => { byAddress.set(r.address, r); r.children.forEach(index); };
    index(tree);
    const ruleBy = new Map(rules.map((x) => [x.address, x]));
    const addresses = [...new Set([...report.focus.map((f) => f.address), ...report.issues.filter((i) => i.rule === "missing-alt").map((i) => i.address), ...rules.map((x) => x.address)])].slice(0, 120);
    const describe = (r: ResolvedNode) => {
      const texts: string[] = [];
      const icons: string[] = [];
      const walk = (x: ResolvedNode) => {
        if (!x.node.visible) return;
        if (x.node.text?.characters.trim()) texts.push(x.node.text.characters.trim().slice(0, 80));
        else if (x !== r && (x.node.type === "instance" || x.node.type === "vector" || x.node.type === "boolean")) icons.push(x.node.component ? doc.nodes[x.node.component.componentId]?.name ?? x.node.name : x.node.name);
        x.children.forEach(walk);
      };
      walk(r);
      const comp = r.node.component ? doc.nodes[r.node.component.componentId] : undefined;
      const set = comp?.parentId ? doc.nodes[comp.parentId] : undefined;
      return {
        address: r.address, layer: r.node.name, type: r.node.type,
        ...(comp ? { component: set?.type === "component-set" ? `${set.name} / ${comp.name}` : comp.name } : {}),
        size: `${Math.round(r.node.size.x)}×${Math.round(r.node.size.y)}`,
        ...(r.node.fills.some((f) => f.visible && f.type === "image") ? { image: true } : {}),
        ...(texts.length ? { texts: texts.slice(0, 4) } : {}), ...(icons.length ? { icons: [...new Set(icons)].slice(0, 4) } : {}),
        ...(annotations[r.address] ? { annotated: annotations[r.address] } : {}),
        ...(ruleBy.get(r.address) ? { rule: ruleBy.get(r.address)!.annotation } : {}),
      };
    };
    const list = addresses.flatMap((a) => { const r = byAddress.get(a); return r ? [describe(r)] : []; });
    if (!list.length) return { suggestions: rules, model };
    await this.checkBudget(orgId, p.user?.id);
    const messages: ChatMessage[] = [
      { role: "system", content: `Du bist Expertin für digitale Barrierefreiheit (WCAG 2.2, WAI-ARIA 1.2) und annotierst UI-Designs für die Entwicklung. Für jedes Element: passende Rolle (eine aus ${JSON.stringify(A11Y_ROLES)}), ein kurzer zugänglicher Name auf ${language} (Zweck statt Aussehen, z. B. „Suche öffnen“ statt „Lupe“; bei sichtbarem Text keinen abweichenden Namen – leer lassen), bei Bildern Alternativtext oder decorative=true, bei Überschriften role=heading mit level. Bereits annotierte Felder („annotated“) nicht ändern. „rule“ ist ein Regelvorschlag, den du übernehmen, verbessern oder verwerfen darfst. Antworte nur mit JSON: {"suggestions": {"<address>": {"role"?: "…", "label"?: "…", "level"?: 1-6, "decorative"?: true, "reason": "<kurz, Deutsch>"}}}. Elemente ohne sinnvollen Vorschlag weglassen.` },
      { role: "user", content: `Frame „${tree.node.name}“. Elemente (JSON):\n${JSON.stringify(list)}` },
    ];
    const res = await chat(messages);
    const parsed = z.object({ suggestions: z.record(z.string(), z.object({
      role: z.enum(A11Y_ROLES).optional().catch(undefined), label: z.string().max(300).optional().catch(undefined),
      level: z.number().int().min(1).max(6).optional().catch(undefined), decorative: z.boolean().optional().catch(undefined), reason: z.string().max(500).optional().catch(undefined),
    })) }).safeParse(JSON.parse(res.content.replace(/^```(?:json)?\s*|\s*```$/g, "")));
    if (!parsed.success) throw httpError(502, "KI-Antwort hat nicht das erwartete Format");
    const out = new Map(rules.map((x) => [x.address, { ...x, annotation: { ...x.annotation } }]));
    for (const [address, v] of Object.entries(parsed.data.suggestions)) {
      const r = byAddress.get(address);
      if (!r) continue;
      const have = annotations[address] ?? {};
      const ann: A11yAnnotation = {};
      if (v.decorative && !have.decorative) ann.decorative = true;
      else {
        if (v.role && !have.role) ann.role = v.role;
        if (v.label?.trim() && !have.label) ann.label = v.label.trim();
        if ((v.role ?? have.role) === "heading" && v.level && !have.level) ann.level = v.level;
      }
      if (!Object.keys(ann).length) continue;
      out.set(address, { address, name: r.node.name || address, annotation: ann, reason: v.reason ?? "Vorschlag der KI", source: "ai" });
    }
    await this.record(p, orgId, fileId, "a11y", model, res.usage);
    await this.d.audit(p, { orgId, action: "ai.run", targetType: "file", targetId: fileId, data: { task: "a11y", model, suggestions: out.size, tokens: res.usage } });
    return { suggestions: [...out.values()], model, ...(res.usage ? { usage: res.usage } : {}) };
  }
}
