/**
 * KI-Chat im Editor: freie Aufgaben und Fragen mit Verlauf. Läuft als Seitenpanel im Andockbereich (oder als Fenster).
 * Antworten erscheinen live, während das Modell schreibt; Bilder (Screenshot, Skizze, Auswahl) lassen sich anhängen.
 * Antworten mit Befehlen werden wie die übrigen KI-Vorschläge als Vorschau auf der Zeichenfläche gezeigt und erst
 * mit „Anwenden“ geschrieben (ein Undo-Schritt). Der Verlauf bleibt je Datei für die Sitzung des Tabs erhalten
 * (ohne die Bilder, die nur für die eine Nachricht mitgeschickt werden).
 */
import { useEffect, useRef, useState } from "react";
import { Button, Menu, MenuButton, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Spinner, Textarea, Tooltip } from "@fluentui/react-components";
import { AddRegular, ArrowResetRegular, AttachRegular, BotRegular, CameraRegular, DismissRegular, EditRegular, SendRegular, SparkleRegular, StopRegular } from "@fluentui/react-icons";
import type { Op } from "@moqli/model";
import { api, type Agent } from "./api.ts";
import { AgentEditor, mentionedAgent, SCOPE_LABEL, TRIGGER_LABEL } from "./Agents.tsx";
import { Modal, notify } from "./ui.tsx";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** Vorschlag der KI (Befehle) */
  ops?: Op[];
  summary?: string;
  error?: boolean;
  /** zuletzt bekannter Ausgang (bleibt mit dem Verlauf gespeichert) */
  outcome?: ChatOutcome;
  /** angehängte Bilder (data:-URLs, nur im Speicher) */
  images?: string[];
  /** Anzahl angehängter Bilder (bleibt im gespeicherten Verlauf) */
  imageCount?: number;
  /** Antwort entsteht gerade */
  streaming?: boolean;
  /** Zwischenstand während der Antwort */
  status?: string;
  /** Agent, der geantwortet hat */
  agent?: { name: string; icon: string };
}

/** Ergebnis eines Vorschlags aus Sicht des Editors */
export type ChatOutcome = "applied" | "discarded";

const KEY = (fileId: string) => `moqli.aichat.${fileId}`;
const HISTORY = 20;
/** Bilder: so viele je Nachricht und höchstens so groß (längste Seite in Pixeln) */
export const MAX_ATTACHMENTS = 4;
const MAX_SIDE = 1600;

export function loadChat(fileId: string): ChatMessage[] {
  try { const v = JSON.parse(sessionStorage.getItem(KEY(fileId)) ?? "[]"); return Array.isArray(v) ? (v as ChatMessage[]).filter((m) => !m.streaming) : []; } catch { return []; }
}
function saveChat(fileId: string, list: ChatMessage[]) {
  const slim = list.filter((m) => !m.streaming).slice(-60).map(({ images, ...m }) => (images?.length ? { ...m, imageCount: images.length } : m));
  try { sessionStorage.setItem(KEY(fileId), JSON.stringify(slim)); } catch { /* nur im Speicher */ }
}

/** Verlauf für das Modell: Antworten mit Vorschlag samt Ausgang, damit „nochmal, aber …“ verstanden wird */
export function chatHistory(list: ChatMessage[], outcomes: Record<string, ChatOutcome>): { role: "user" | "assistant"; content: string }[] {
  return list.filter((m) => !m.error && !m.streaming).slice(-HISTORY).map((m) => {
    const pics = m.images?.length ?? m.imageCount ?? 0;
    if (m.role === "user") return { role: m.role, content: pics ? `${m.text}\n[${pics} ${pics === 1 ? "Bild" : "Bilder"} angehängt]` : m.text };
    if (!m.ops?.length) return { role: m.role, content: m.text };
    const o = outcomes[m.id] ?? m.outcome;
    const state = o === "applied" ? "angewendet" : o === "discarded" ? "verworfen" : "noch offen";
    return { role: m.role, content: `${m.text}\n[Vorschlag mit ${m.ops.length} Befehlen${m.summary ? ` (${m.summary})` : ""}: ${state}]` };
  });
}

/** Maße nach dem Verkleinern auf höchstens `max` Pixel an der längsten Seite */
export function fitSize(w: number, h: number, max = MAX_SIDE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h, 1));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** Bild verkleinern und als data:-URL (PNG, bei großen Fotos JPEG) liefern */
export async function shrinkImage(blob: Blob): Promise<string> {
  const bmp = await createImageBitmap(blob);
  const { w, h } = fitSize(bmp.width, bmp.height);
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const png = canvas.toDataURL("image/png");
  return png.length < 2_000_000 ? png : canvas.toDataURL("image/jpeg", 0.85);
}

const SUGGESTIONS = [
  "Bau einen Login-Dialog mit E-Mail, Passwort und „Angemeldet bleiben“",
  "Benenne die Ebenen der Auswahl sinnvoll",
  "Übersetze die Texte der Auswahl ins Englische",
  "Was fällt dir an der Auswahl zur Barrierefreiheit auf?",
];

let seq = 0;
const newId = () => `m${Date.now().toString(36)}${(++seq).toString(36)}`;

interface Props {
  fileId: string;
  pageId: string | undefined;
  pageName: string | undefined;
  /** ausgewählte, änderbare Ebenen */
  targets: string[];
  enabled: boolean;
  model: string | null;
  /** ID der Nachricht, deren Vorschlag gerade als Vorschau zu sehen ist */
  previewing: string | undefined;
  outcomes: Record<string, ChatOutcome>;
  /** Vorschlag als Vorschau zeigen; wirft, wenn er nicht (mehr) zum Stand passt */
  onShow(m: ChatMessage): Promise<void>;
  onApply(m: ChatMessage): Promise<void>;
  onDiscard(m: ChatMessage): void;
  /** vor dem Senden: lokale Änderungen zum Server schicken */
  beforeSend(): Promise<void>;
  /** Auswahl als Bild (PNG-Blob); undefined, wenn nichts ausgewählt ist */
  captureSelection?: (() => Blob | undefined) | undefined;
  onClose(): void;
  /** in der linken Seitenleiste statt als Fenster bzw. im Andockbereich */
  embedded?: boolean;
  /** gespeicherte Agenten dieser Datei und der gewählte (leer = allgemeiner Assistent) */
  agents?: Agent[];
  agentId?: string | undefined;
  onAgentChange?(id: string | undefined): void;
  onAgentsChange?(agents: Agent[]): void;
}

export function AiChat({ fileId, pageId, pageName, targets, enabled, model, previewing, outcomes, onShow, onApply, onDiscard, beforeSend, captureSelection, onClose, embedded, agents = [], agentId, onAgentChange, onAgentsChange }: Props) {
  const agent = agents.find((a) => a.id === agentId);
  const [editing, setEditing] = useState<Agent | "new">();
  const [list, setList] = useState<ChatMessage[]>(() => loadChat(fileId));
  const [draft, setDraft] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | undefined>(undefined);

  useEffect(() => { saveChat(fileId, list); end.current?.scrollIntoView({ block: "end" }); }, [fileId, list]);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => () => abort.current?.abort(), []);
  // Ausgang der Vorschläge in den gespeicherten Verlauf übernehmen
  useEffect(() => {
    setList((l) => l.some((m) => outcomes[m.id] && outcomes[m.id] !== m.outcome) ? l.map((m) => outcomes[m.id] && outcomes[m.id] !== m.outcome ? { ...m, outcome: outcomes[m.id] } : m) : l);
  }, [outcomes]);

  const attach = async (blobs: Blob[]) => {
    const pics = blobs.filter((b) => b.type.startsWith("image/"));
    if (!pics.length) return;
    const room = MAX_ATTACHMENTS - images.length;
    if (room <= 0) { notify(`Höchstens ${MAX_ATTACHMENTS} Bilder je Nachricht.`, "info"); return; }
    try {
      const urls = await Promise.all(pics.slice(0, room).map(shrinkImage));
      setImages((cur) => [...cur, ...urls].slice(0, MAX_ATTACHMENTS));
      if (pics.length > room) notify(`Höchstens ${MAX_ATTACHMENTS} Bilder je Nachricht.`, "info");
    } catch (e) { notify(`Bild lässt sich nicht lesen: ${(e as Error).message}`, "error"); }
    input.current?.focus();
  };

  const update = (id: string, patch: Partial<ChatMessage> | ((m: ChatMessage) => Partial<ChatMessage>)) =>
    setList((l) => l.map((m) => (m.id === id ? { ...m, ...(typeof patch === "function" ? patch(m) : patch) } : m)));

  const send = async (text: string) => {
    let msg = text.trim();
    if (!msg || busy || !enabled) return;
    // „@Name …“ wählt den Agenten; ohne weiteren Text nur umschalten
    let use = agent;
    const mention = mentionedAgent(msg, agents);
    if (mention) {
      use = mention.agent;
      onAgentChange?.(use.id);
      msg = mention.rest.trim();
      if (!msg) { setDraft(""); input.current?.focus(); return; }
    }
    const user: ChatMessage = { id: newId(), role: "user", text: msg, ...(images.length ? { images } : {}) };
    const answerId = newId();
    const before = list;
    setList([...before, user, { id: answerId, role: "assistant", text: "", streaming: true, ...(use ? { agent: { name: use.name, icon: use.icon } } : {}) }]);
    setDraft(""); setImages([]);
    setBusy(true);
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      await beforeSend();
      const r = await api.aiStream(fileId, { task: "chat", targets, prompt: msg, ...(pageId ? { pageId } : {}), history: chatHistory(before, outcomes), ...(user.images ? { images: user.images } : {}), ...(use ? { agentId: use.id } : {}) }, {
        onDelta: (t) => update(answerId, (m) => ({ text: m.text + t, status: undefined })),
        onStatus: (t) => update(answerId, { status: t }),
        signal: ctrl.signal,
      });
      const answer: ChatMessage = { id: answerId, role: "assistant", text: r.reply || r.summary || "Erledigt.", ...(r.ops.length ? { ops: r.ops, summary: r.summary } : {}), ...(use ? { agent: { name: use.name, icon: use.icon } } : {}) };
      setList((l) => l.map((m) => (m.id === answerId ? answer : m)));
      if (answer.ops) await onShow(answer).catch((e: Error) => setList((l) => [...l, { id: newId(), role: "assistant", text: `Der Vorschlag lässt sich nicht anzeigen: ${e.message}`, error: true }]));
    } catch (e) {
      const stopped = ctrl.signal.aborted;
      setList((l) => l.map((m) => (m.id !== answerId ? m : stopped
        ? { id: answerId, role: "assistant", text: m.text ? `${m.text} … (gestoppt)` : "Gestoppt.", error: true }
        : { id: answerId, role: "assistant", text: (e as Error).message, error: true })));
    } finally {
      abort.current = undefined;
      setBusy(false);
      input.current?.focus();
    }
  };

  const scope = targets.length ? `${targets.length} ${targets.length === 1 ? "Ebene" : "Ebenen"} ausgewählt` : `Seite „${pageName ?? "…"}“`;
  const snap = () => {
    const blob = captureSelection?.();
    if (!blob) { notify("Erst Ebenen auswählen – sie werden als Bild angehängt.", "info"); return; }
    void attach([blob]);
  };

  const saved = (a: Agent) => {
    onAgentsChange?.([...agents.filter((x) => x.id !== a.id), a].sort((x, y) => x.name.localeCompare(y.name, "de")));
    onAgentChange?.(a.id);
    setEditing(undefined);
  };
  const agentBar = (
    <div className="ai-agent-bar">
      <Menu checkedValues={{ agent: [agent?.id ?? ""] }} onCheckedValueChange={(_, d) => onAgentChange?.(d.checkedItems[0] || undefined)}>
        <MenuTrigger disableButtonEnhancement>
          <MenuButton size="small" appearance="subtle" icon={agent?.icon ? <span className="agent-icon">{agent.icon}</span> : agent ? <BotRegular /> : <SparkleRegular />} disabled={busy}>
            {agent?.name ?? "Allgemeiner Assistent"}
          </MenuButton>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            <MenuItemRadio name="agent" value="" icon={<SparkleRegular />}>Allgemeiner Assistent</MenuItemRadio>
            {agents.map((a) => (
              <MenuItemRadio key={a.id} name="agent" value={a.id} icon={a.icon ? <span className="agent-icon">{a.icon}</span> : <BotRegular />} secondaryContent={SCOPE_LABEL[a.scope]}>{a.name}</MenuItemRadio>
            ))}
            <MenuDivider />
            <MenuItem icon={<AddRegular />} onClick={() => setEditing("new")}>Neuer Agent …</MenuItem>
            {agent?.canManage && <MenuItem icon={<EditRegular />} onClick={() => setEditing(agent)}>„{agent.name}“ bearbeiten …</MenuItem>}
          </MenuList>
        </MenuPopover>
      </Menu>
      {editing && <AgentEditor fileId={fileId} agent={editing === "new" ? undefined : editing} onSaved={saved} onClose={() => setEditing(undefined)}
        onDeleted={(id) => { onAgentsChange?.(agents.filter((x) => x.id !== id)); if (agentId === id) onAgentChange?.(undefined); setEditing(undefined); }} />}
    </div>
  );

  const body = (
    <>
      {agentBar}
      <div className={`ai-chat-log${dragging ? " dropping" : ""}`} role="log" aria-live="polite"
        onDragOver={(e) => { if (enabled && [...e.dataTransfer.items].some((i) => i.type.startsWith("image/"))) { e.preventDefault(); setDragging(true); } }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { if (!enabled) return; e.preventDefault(); setDragging(false); void attach([...e.dataTransfer.files]); }}>
        {!list.length && (
          agent ? (
            <div className="ai-chat-empty">
              {agent.icon ? <span className="ai-icon agent-icon">{agent.icon}</span> : <BotRegular className="ai-icon" />}
              <h3>{agent.name}</h3>
              <p>{agent.description || (agent.canEdit ? "Agent mit eigenen Anweisungen – Änderungen siehst du erst als Vorschau." : "Agent mit eigenen Anweisungen – er antwortet und prüft, ändert aber nichts.")}</p>
              <small className="muted">{SCOPE_LABEL[agent.scope]}{agent.owner ? ` · von ${agent.owner}` : ""}{agent.canEdit ? "" : " · ändert nichts"}{agent.triggers.length ? ` · startet auch automatisch: ${agent.triggers.map((t) => TRIGGER_LABEL[t]).join(", ")}` : ""}</small>
              {agent.starters.map((s) => <Button key={s} size="small" appearance="secondary" disabled={!enabled || busy} onClick={() => void send(s)}>{s}</Button>)}
            </div>
          ) : (
            <div className="ai-chat-empty">
              <SparkleRegular className="ai-icon" />
              <p>Beschreib, was du brauchst – die KI baut, ändert, benennt, übersetzt oder beantwortet Fragen zum Design. Screenshots und Skizzen kannst du anhängen, einfügen oder hierher ziehen. Änderungen siehst du erst als Vorschau.</p>
              {enabled && SUGGESTIONS.map((s) => <Button key={s} size="small" appearance="secondary" onClick={() => void send(s)}>{s}</Button>)}
              {agents.length > 0 && <small className="muted">Mit „@Name“ am Anfang sprichst du einen Agenten an.</small>}
            </div>
          )
        )}
        {list.map((m) => {
          const outcome = previewing === m.id ? undefined : outcomes[m.id] ?? m.outcome;
          const pics = m.images?.length ?? 0;
          return (
            <div key={m.id} className={`ai-msg ${m.role}${m.error ? " error" : ""}`}>
              {m.agent && <small className="ai-msg-agent">{m.agent.icon || "🤖"} {m.agent.name}</small>}
              {pics > 0 && <div className="ai-msg-images">{m.images!.map((u, i) => <img key={i} src={u} alt={`Anhang ${i + 1}`} />)}</div>}
              {!pics && m.imageCount ? <small className="muted">📎 {m.imageCount} {m.imageCount === 1 ? "Bild" : "Bilder"}</small> : null}
              {m.streaming && !m.text
                ? <Spinner size="tiny" label={m.status ?? "KI denkt nach …"} labelPosition="after" />
                : <div className="ai-msg-text">{m.text}{m.streaming && <span className="ai-caret" aria-hidden />}</div>}
              {m.streaming && m.text && m.status && <small className="muted">{m.status}</small>}
              {m.ops && (
                <div className="ai-msg-ops">
                  <small className="muted">{m.summary || `${m.ops.length} Änderungen`}</small>
                  {outcome === "applied" ? <small className="ai-done">✓ angewendet</small>
                    : outcome === "discarded" ? <small className="muted">verworfen · <Button size="small" appearance="transparent" onClick={() => void onShow(m).catch(() => {})}>Nochmal ansehen</Button></small>
                    : previewing === m.id ? <span className="ai-msg-actions">
                      <Button size="small" appearance="primary" onClick={() => void onApply(m)}>Anwenden</Button>
                      <Button size="small" onClick={() => onDiscard(m)}>Verwerfen</Button>
                    </span>
                    : <Button size="small" onClick={() => void onShow(m).catch(() => {})}>Vorschau zeigen</Button>}
                </div>
              )}
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <form className="ai-chat-input" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
        <small className="muted">Bezug: {scope}{model ? ` · ${model}` : ""}</small>
        {images.length > 0 && (
          <div className="ai-attachments">
            {images.map((u, i) => (
              <span key={i} className="ai-attachment">
                <img src={u} alt={`Anhang ${i + 1}`} />
                <Button size="small" appearance="subtle" icon={<DismissRegular />} aria-label={`Anhang ${i + 1} entfernen`} onClick={() => setImages((cur) => cur.filter((_, j) => j !== i))} />
              </span>
            ))}
          </div>
        )}
        <Textarea ref={input} value={draft} resize="vertical" disabled={!enabled}
          placeholder={enabled ? "Nachricht an die KI … (Enter sendet, ⇧Enter neue Zeile; Bilder einfügen mit ⌘V)" : "KI ist nicht eingerichtet (Verwaltung › KI)"}
          onChange={(_, d) => setDraft(d.value)}
          onPaste={(e) => { const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/")); if (files.length) { e.preventDefault(); void attach(files); } }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft); } e.stopPropagation(); }} />
        <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden
          onChange={(e) => { void attach([...(e.target.files ?? [])]); e.target.value = ""; }} />
        <span className="ai-chat-buttons">
          <span>
            <Tooltip content="Bild anhängen (Screenshot, Skizze, Vorlage)" relationship="label">
              <Button size="small" appearance="subtle" icon={<AttachRegular />} disabled={!enabled || busy || images.length >= MAX_ATTACHMENTS} onClick={() => fileInput.current?.click()} />
            </Tooltip>
            {captureSelection && (
              <Tooltip content="Auswahl als Bild anhängen" relationship="label">
                <Button size="small" appearance="subtle" icon={<CameraRegular />} disabled={!enabled || busy || images.length >= MAX_ATTACHMENTS} onClick={snap} />
              </Tooltip>
            )}
            <Button size="small" appearance="subtle" icon={<ArrowResetRegular />} disabled={!list.length || busy} onClick={() => setList([])}>Neuer Chat</Button>
          </span>
          {busy
            ? <Button size="small" icon={<StopRegular />} onClick={() => abort.current?.abort()}>Stopp</Button>
            : <Button size="small" appearance="primary" type="submit" icon={<SendRegular />} disabled={!draft.trim() || !enabled}>Senden</Button>}
        </span>
      </form>
    </>
  );
  if (!embedded) return <Modal title="KI-Assistent" onClose={onClose} bodyClassName="ai-chat">{body}</Modal>;
  return (
    <section className="ai-chat ai-chat-embedded" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !busy) { e.stopPropagation(); onClose(); } }}>
      <header className="side-head">
        <h2>KI-Assistent</h2>
        <Tooltip content="Zurück zu Seiten und Ebenen" relationship="label">
          <Button size="small" appearance="subtle" icon={<DismissRegular />} onClick={onClose} />
        </Tooltip>
      </header>
      {body}
    </section>
  );
}
