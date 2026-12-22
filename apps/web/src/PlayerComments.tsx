/**
 * Kommentar im Player (Welle 12.5): Faden ansehen und – wer kommentieren darf – direkt beantworten.
 * Enter sendet, ⇧Enter macht eine neue Zeile, Esc schließt (regelt der Player).
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "@fluentui/react-components";
import { SendRegular } from "@fluentui/react-icons";
import type { Thread } from "./Comments.tsx";
import { notify } from "./ui.tsx";

export function PinCard({ thread, onReply }: { thread: Thread; onReply?: (threadId: string, body: string) => Promise<void> }) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  // neue Antworten: ans Ende scrollen
  useEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; }, [thread.replies.length]);
  const send = () => {
    const body = draft.trim();
    if (!body || !onReply || busy) return;
    setBusy(true);
    onReply(thread.root.id, body).then(() => setDraft(""), (err: Error) => notify(err.message, "error")).finally(() => setBusy(false));
  };
  return (
    <div className="proto-pin-card" role="group" aria-label={`Kommentar von ${thread.root.author?.name ?? "Gast"}`} onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <div ref={list} className="proto-pin-list">
        {[thread.root, ...thread.replies].map((c) => <p key={c.id}><b>{c.agent?.name ?? c.author?.name ?? "Gast"}</b> {c.body}</p>)}
      </div>
      {onReply && (
        <form className="proto-pin-reply" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <textarea rows={1} value={draft} placeholder="Antworten …" aria-label="Antwort" disabled={busy} autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
          <Button size="small" appearance="primary" type="submit" icon={<SendRegular />} aria-label="Antwort senden" disabled={!draft.trim() || busy} />
        </form>
      )}
    </div>
  );
}
