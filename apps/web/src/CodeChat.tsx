/**
 * Chat je Code-Ebene (Welle 10.4) im Inspektor: Änderungen beschreiben, Vorschlag mit Vorschau ansehen, übernehmen
 * (ein Rückgängig-Schritt) oder verwerfen. Der Verlauf liegt an der Ebene (`codeChat`, ohne Rückgängig). Mit
 * Repository-Anbindung (GitLab, Branch, Pfad) gehen die Aufträge an den externen Coding-Agenten.
 */
import { useEffect, useRef, useState } from "react";
import { Badge, Button, Input, Spinner, Textarea, Tooltip } from "@fluentui/react-components";
import { BranchRegular, CheckmarkRegular, DismissRegular, SendRegular } from "@fluentui/react-icons";
import type { CodeChatMessage, CodeLayer, Node } from "@moqli/model";
import { api, type CodeChatStatus } from "./api.ts";
import { CodeFrame } from "./CodeLayer.tsx";
import { actionableProposal, appendChat, applyProposal, chatHistory, lineDiff, proposalState, repoFrom, setProposalStatus } from "./codechat.ts";

/** Status je Datei einmal laden */
const statusCache = new Map<string, Promise<CodeChatStatus>>();
function useCodeChatStatus(fileId: string) {
  const [status, setStatus] = useState<CodeChatStatus>();
  useEffect(() => {
    let off = false;
    let p = statusCache.get(fileId);
    if (!p) { p = api.codeChatStatus(fileId); statusCache.set(fileId, p); p.catch(() => statusCache.delete(fileId)); }
    p.then((s) => { if (!off) setStatus(s); }, () => { if (!off) setStatus({ enabled: false, local: { enabled: false, model: null }, agent: { enabled: false, name: null } }); });
    return () => { off = true; };
  }, [fileId]);
  return status;
}

export function CodeRepoForm({ fileId, code, onSave }: { fileId: string; code: CodeLayer; onSave(c: CodeLayer): void }) {
  const status = useCodeChatStatus(fileId);
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState(code.repo?.url ?? "");
  const [branch, setBranch] = useState(code.repo?.branch ?? "");
  const [path, setPath] = useState(code.repo?.path ?? "");
  useEffect(() => { setUrl(code.repo?.url ?? ""); setBranch(code.repo?.branch ?? ""); setPath(code.repo?.path ?? ""); }, [code.repo?.url, code.repo?.branch, code.repo?.path]);
  const next = repoFrom(url, branch, path);
  const dirty = JSON.stringify(next ?? null) !== JSON.stringify(code.repo ?? null);
  const agent = status?.agent.enabled ? status.agent.name : undefined;
  return (
    <div className="code-repo">
      <div className="code-repo-row">
        <Tooltip relationship="label" content={code.repo ? `${code.repo.url}${code.repo.branch ? ` · ${code.repo.branch}` : ""}${code.repo.path ? ` · ${code.repo.path}` : ""}` : "Code-Ebene an ein GitLab-Repository bzw. einen Branch anbinden"}>
          <Button size="small" appearance="subtle" icon={<BranchRegular />} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {code.repo ? `Repository: ${code.repo.branch ?? "Standard-Branch"}` : "Repository anbinden"}
          </Button>
        </Tooltip>
      </div>
      {open && (
        <>
          <Input size="small" aria-label="Repository-Adresse" placeholder="https://gitlab…/gruppe/projekt.git" value={url} onChange={(_, d) => setUrl(d.value)} />
          <div className="code-repo-row">
            <Input size="small" aria-label="Branch" placeholder="Branch (z. B. main)" value={branch} onChange={(_, d) => setBranch(d.value)} />
            <Input size="small" aria-label="Pfad im Repository" placeholder="src/Komponente.tsx" value={path} onChange={(_, d) => setPath(d.value)} />
          </div>
          <div className="code-repo-row">
            <Button size="small" appearance="primary" disabled={!dirty} onClick={() => { const c: CodeLayer = { ...code }; if (next) c.repo = next; else delete c.repo; onSave(c); setOpen(false); }}>
              {next || !code.repo ? "Speichern" : "Anbindung lösen"}
            </Button>
            <Button size="small" onClick={() => setOpen(false)}>Abbrechen</Button>
          </div>
          <p className="hint">{agent
            ? `Mit Repository gehen Chat-Aufträge an „${agent}“; er arbeitet im Branch und liefert den neuen Stand als Vorschlag.`
            : "Kein Coding-Agent konfiguriert (MOQLI_CODING_AGENT_URL) – der Chat arbeitet lokal mit dem KI-Modell, Änderungen landen nicht im Repository."}</p>
        </>
      )}
    </div>
  );
}

export function CodeChat({ fileId, node, code, onChat, onApply }: {
  fileId: string; node: Node; code: CodeLayer;
  /** Verlauf an der Ebene speichern (kein Rückgängig-Schritt) */
  onChat(msgs: CodeChatMessage[]): void;
  /** Code übernehmen (ein Rückgängig-Schritt) */
  onApply(c: CodeLayer): void;
}) {
  const status = useCodeChatStatus(fileId);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const msgs = node.codeChat ?? [];
  // neuester Verlauf auch während der Anfrage (die Ebene wird zwischendurch neu gezeichnet)
  const latest = useRef(msgs);
  latest.current = msgs;
  const write = (next: CodeChatMessage[]) => { latest.current = next; onChat(next); };
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [msgs.length, busy]);

  const send = async () => {
    const prompt = text.trim();
    if (!prompt || busy) return;
    const history = chatHistory(latest.current, code);
    write(appendChat(latest.current, { role: "user", content: prompt, at: Date.now() }));
    setText(""); setBusy(true); setError(undefined);
    try {
      const r = await api.codeChat(fileId, { nodeId: node.id, prompt, history });
      setNotice(r.notice);
      write(appendChat(latest.current, { role: "assistant", content: r.reply, at: Date.now(), by: r.by, ...(r.proposal ? { proposal: { ...r.proposal, status: "open" as const } } : {}) }));
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  };

  // nur der jüngste Vorschlag lässt sich übernehmen (ältere beziehen sich auf einen früheren Stand) – solange er
  // offen ist oder sein Übernehmen per ⌘Z zurückgenommen wurde (Welle 17.1)
  const lastOpen = actionableProposal(msgs, code);
  const disabled = status && !status.enabled;
  const w = Math.max(1, node.size.x), h = Math.max(1, node.size.y);
  const scale = Math.min(1, 236 / w, 180 / h);

  return (
    <div className="code-chat">
      <div className="code-chat-head">
        <span>Chat zur Komponente</span>
        {status?.enabled && <Badge size="small" appearance="tint" color={code.repo && status.agent.enabled ? "brand" : "informative"}>{code.repo && status.agent.enabled ? status.agent.name : status.local.model ?? "lokal"}</Badge>}
      </div>
      {disabled && status.disabled && <p className="hint">KI ist in dieser Organisation abgeschaltet (Verwaltung → KI) – der Chat ist aus. Code bearbeiten und Designs extrahieren funktionieren weiter.</p>}
      {disabled && !status.disabled && <p className="hint">KI ist nicht eingerichtet (MOQLI_AI_MODEL bzw. Anbieter der Organisation{code.repo ? ", MOQLI_CODING_AGENT_URL" : ""}) – der Chat ist abgeschaltet. Code bearbeiten und Designs extrahieren funktionieren weiter.</p>}
      {msgs.length > 0 && (
        <div className="code-chat-log" ref={log} aria-live="polite">
          {msgs.map((m) => (
            <div key={`${m.at}-${m.role}`} className={`code-chat-msg ${m.role}`}>
              {m.role === "assistant" && m.by && <span className="by">{m.by}</span>}
              {m.content}
              {m.proposal && m === lastOpen && (
                <div className="code-chat-proposal">
                  {proposalState(m.proposal, code) === "undone" && <span className="by">↶ rückgängig gemacht</span>}
                  <span className="diff">Vorschlag <span className="add">+{lineDiff(code.source, m.proposal.source).added}</span><span className="del">−{lineDiff(code.source, m.proposal.source).removed}</span>{m.proposal.css !== undefined && m.proposal.css !== (code.css ?? "") ? " · CSS geändert" : ""}</span>
                  <div className="code-chat-preview" style={{ width: w * scale, height: h * scale }}>
                    <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0", width: w, height: h }}>
                      <CodeFrame code={applyProposal(code, m.proposal)} width={w} height={h} title="Vorschau des Vorschlags" />
                    </div>
                  </div>
                  <div className="code-actions">
                    <Button size="small" appearance="primary" icon={<CheckmarkRegular />} onClick={() => { onApply(applyProposal(code, m.proposal!)); write(setProposalStatus(latest.current, m.at, "applied", code)); }}>{proposalState(m.proposal, code) === "undone" ? "Erneut übernehmen" : "Übernehmen"}</Button>
                    <Button size="small" icon={<DismissRegular />} onClick={() => write(setProposalStatus(latest.current, m.at, "discarded"))}>Verwerfen</Button>
                  </div>
                </div>
              )}
              {m.proposal && m !== lastOpen && <span className="by">{{ applied: "✓ übernommen", undone: "rückgängig gemacht", discarded: "verworfen", open: "älterer Vorschlag" }[proposalState(m.proposal, code)]}</span>}
            </div>
          ))}
          {busy && <div className="code-chat-msg assistant"><Spinner size="extra-tiny" label={code.repo && status?.agent.enabled ? `${status.agent.name} arbeitet …` : "Denkt nach …"} /></div>}
        </div>
      )}
      {notice && <p className="hint">{notice}</p>}
      {error && <p className="hint error" role="alert">{error}</p>}
      <div className="code-chat-input">
        <Textarea size="small" resize="vertical" style={{ flex: 1 }} aria-label="Nachricht an die KI" placeholder={disabled ? "KI nicht eingerichtet" : "Was soll sich ändern? (Enter sendet)"} value={text} disabled={disabled || busy}
          onChange={(_, d) => setText(d.value)}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
        <Tooltip relationship="label" content="Senden (Enter)">
          <Button size="small" appearance="primary" icon={<SendRegular />} aria-label="Senden" disabled={disabled || busy || !text.trim()} onClick={() => void send()} />
        </Tooltip>
      </div>
      {msgs.length > 0 && !busy && <Button size="small" appearance="subtle" onClick={() => write([])}>Verlauf leeren</Button>}
    </div>
  );
}
