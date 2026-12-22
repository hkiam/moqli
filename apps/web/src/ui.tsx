/** Gemeinsame Bausteine auf Fluent-2-Basis: Dialog, Bestätigung, Hinweise, Toasts, Avatar. */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Avatar as FAvatar, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input,
  Link, MessageBar, MessageBarBody, Spinner, Toast, Toaster, ToastTitle, useId, useToastController, type AvatarProps,
} from "@fluentui/react-components";
import { Dismiss20Regular, PanelRightContractRegular, WindowNewRegular } from "@fluentui/react-icons";

// ---------- Dialog ----------

/**
 * Andockbereich: Werkzeug-Fenster (Variablen, Stile, Daten …) erscheinen darin als Seitenpanel neben der
 * Zeichenfläche statt als Fenster darüber – Ergebnisse bleiben live sichtbar. Je Fenster umschaltbar.
 */
interface Dock { el: HTMLElement | null; isDocked(title: string): boolean; setDocked(title: string, on: boolean): void }
const DockContext = createContext<Dock | null>(null);

const DOCK_KEY = "moqli.floating";
function readFloating(): string[] { try { return JSON.parse(localStorage.getItem(DOCK_KEY) ?? "[]") as string[]; } catch { return []; } }

/** Stellt den Andockbereich für die darin geöffneten Fenster bereit */
export function DockProvider({ el, children }: { el: HTMLElement | null; children: ReactNode }) {
  // gespeichert werden nur Fenster, die bewusst frei schweben sollen; Standard ist angedockt
  const [floating, setFloating] = useState<string[]>(readFloating);
  // stabiler Wert: ein neuer Kontextwert je Rendern ließ React bei jeder Änderung im Editor den ganzen Baum darunter
  // nach Verbrauchern absuchen (Ebenenliste großer Seiten: ≈ 80 ms je Änderung)
  const dock = useMemo<Dock>(() => ({
    el,
    isDocked: (t) => !floating.includes(t),
    setDocked: (t, on) => setFloating((f) => {
      const next = on ? f.filter((x) => x !== t) : [...new Set([...f, t])];
      try { localStorage.setItem(DOCK_KEY, JSON.stringify(next)); } catch { /* nur für diese Sitzung */ }
      return next;
    }),
  }), [el, floating]);
  return <DockContext.Provider value={dock}>{children}</DockContext.Provider>;
}

/** Fenster mit Titel; innerhalb eines DockProviders standardmäßig als Seitenpanel. `dockKey` trennt Fenster mit wechselndem Titel. */
export function Modal({ title, onClose, children, wide, bodyClassName, dockKey }: { title: string; onClose(): void; children: ReactNode; wide?: boolean; bodyClassName?: string; dockKey?: string }) {
  const dock = useContext(DockContext);
  const key = dockKey ?? title;
  if (dock?.el && dock.isDocked(key)) {
    return createPortal(<DockPanel title={title} onClose={onClose} onUndock={() => dock.setDocked(key, false)} bodyClassName={bodyClassName}>{children}</DockPanel>, dock.el);
  }
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface className={`modal${wide ? " wide" : ""}`} onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}>
        <DialogBody>
          <DialogTitle action={<span className="modal-actions">
            {dock && <Button appearance="subtle" aria-label="Neben der Zeichenfläche andocken" title="Neben der Zeichenfläche andocken" icon={<PanelRightContractRegular />} onClick={() => dock.setDocked(key, true)} />}
            <Button appearance="subtle" aria-label="Schließen" icon={<Dismiss20Regular />} onClick={onClose} />
          </span>}>{title}</DialogTitle>
          <DialogContent className={`modal-body${bodyClassName ? ` ${bodyClassName}` : ""}`}>{children}</DialogContent>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

function DockPanel({ title, onClose, onUndock, bodyClassName, children }: { title: string; onClose(): void; onUndock(): void; bodyClassName?: string | undefined; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  // beim Öffnen sichtbar machen und den Fokus hineinsetzen
  useEffect(() => { ref.current?.scrollIntoView({ block: "nearest" }); ref.current?.focus({ preventScroll: true }); }, []);
  return (
    <section ref={ref} className="dock-panel" role="region" aria-label={title} tabIndex={-1}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.stopPropagation(); onClose(); } }}>
      <header>
        <h2>{title}</h2>
        <Button size="small" appearance="subtle" aria-label="Als Fenster öffnen" title="Als Fenster öffnen" icon={<WindowNewRegular />} onClick={onUndock} />
        <Button size="small" appearance="subtle" aria-label="Schließen" icon={<Dismiss20Regular />} onClick={onClose} />
      </header>
      <div className={`dock-body${bodyClassName ? ` ${bodyClassName}` : ""}`}>{children}</div>
    </section>
  );
}

// ---------- Bestätigung und Toasts (ersetzen confirm/alert) ----------

interface ConfirmRequest { title: string; body?: ReactNode; confirm?: string; danger?: boolean; resolve(ok: boolean): void }
let showConfirm: ((r: ConfirmRequest) => void) | undefined;
let showToast: ((text: string, intent: "success" | "error" | "info", action?: NotifyAction) => void) | undefined;

/** Fragt nach; liefert true bei Bestätigung. */
export function confirmAction(o: Omit<ConfirmRequest, "resolve">): Promise<boolean> {
  return new Promise((resolve) => (showConfirm ? showConfirm({ ...o, resolve }) : resolve(window.confirm(o.title))));
}

interface AskRequest { title: string; label: string; value: string; confirm?: string; resolve(v: string | undefined): void }
let showAsk: ((r: AskRequest) => void) | undefined;

/** Fragt einen Text ab (z. B. neuer Name); undefined bei Abbruch */
export function askText(o: Omit<AskRequest, "resolve">): Promise<string | undefined> {
  return new Promise((resolve) => (showAsk ? showAsk({ ...o, resolve }) : resolve(window.prompt(o.title, o.value) ?? undefined)));
}

/** Aktion in einer Rückmeldung (z. B. „Bericht ansehen“) */
export interface NotifyAction { label: string; onClick(): void }

/** Kurze Rückmeldung unten rechts; mit `action` als Link daneben (bleibt dann länger stehen). */
export function notify(text: string, intent: "success" | "error" | "info" = "success", action?: NotifyAction) {
  showToast?.(text, intent, action);
}

/** Einmal unter dem FluentProvider einhängen. */
export function UiHost() {
  const toasterId = useId("toaster");
  const { dispatchToast } = useToastController(toasterId);
  const [req, setReq] = useState<ConfirmRequest>();
  const [ask, setAsk] = useState<AskRequest & { text: string }>();
  useEffect(() => {
    showConfirm = setReq;
    showAsk = (r) => setAsk({ ...r, text: r.value });
    showToast = (text, intent, action) => dispatchToast(
      <Toast><ToastTitle {...(action ? { action: <Link onClick={action.onClick}>{action.label}</Link> } : {})}>{text}</ToastTitle></Toast>,
      { intent, timeout: intent === "error" || action ? 8000 : 3000 });
    return () => { showConfirm = undefined; showToast = undefined; showAsk = undefined; };
  }, [dispatchToast]);
  const close = (ok: boolean) => { req?.resolve(ok); setReq(undefined); };
  const answer = (v: string | undefined) => { ask?.resolve(v); setAsk(undefined); };
  return (
    <>
      <Toaster toasterId={toasterId} position="bottom-end" />
      {ask && (
        <Dialog open onOpenChange={(_, d) => { if (!d.open) answer(undefined); }}>
          <DialogSurface className="modal">
            <form onSubmit={(e) => { e.preventDefault(); if (ask.text.trim()) answer(ask.text.trim()); }}>
              <DialogBody>
                <DialogTitle>{ask.title}</DialogTitle>
                <DialogContent>
                  <Field label={ask.label}><Input value={ask.text} onChange={(_, d) => setAsk({ ...ask, text: d.value })} autoFocus onFocus={(e) => e.target.select()} /></Field>
                </DialogContent>
                <DialogActions>
                  <Button onClick={() => answer(undefined)}>Abbrechen</Button>
                  <Button appearance="primary" type="submit" disabled={!ask.text.trim()}>{ask.confirm ?? "OK"}</Button>
                </DialogActions>
              </DialogBody>
            </form>
          </DialogSurface>
        </Dialog>
      )}
      {req && (
        <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) close(false); }}>
          <DialogSurface className="modal">
            <DialogBody>
              <DialogTitle>{req.title}</DialogTitle>
              {req.body && <DialogContent>{req.body}</DialogContent>}
              <DialogActions>
                <Button onClick={() => close(false)}>Abbrechen</Button>
                <Button appearance="primary" className={req.danger ? "btn-danger" : undefined} onClick={() => close(true)} autoFocus>{req.confirm ?? "OK"}</Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}
    </>
  );
}

// ---------- Avatar ----------

const COLORS = ["#e5484d", "#f76b15", "#d6a000", "#30a46c", "#12a594", "#0090ff", "#3e63dd", "#8e4ec6", "#d6409f"];
export const colorFor = (s: string) => COLORS[[...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length]!;
const initials = (name: string) => name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "?";
const SIZES = [16, 20, 24, 28, 32, 36, 40, 48] as const;

/** Fluent-Avatar; mit fester Farbe (Anwesenheit) als eigener Kreis in genau dieser Farbe. */
export function Avatar({ name, id, color, size = 24, title }: { name: string; id?: string; color?: string; size?: number; title?: string }) {
  if (color) {
    return (
      <span className="avatar" title={title ?? name} role="img" aria-label={name} style={{ background: color, width: size, height: size, fontSize: size * 0.42 }}>
        {initials(name)}
      </span>
    );
  }
  const s = SIZES.reduce((a, b) => (Math.abs(b - size) < Math.abs(a - size) ? b : a)) as AvatarProps["size"];
  return <FAvatar name={name} size={s} color="colorful" idForColor={id ?? name} title={title ?? name} />;
}

// ---------- Hinweise ----------

export function ErrorNote({ error }: { error: string | undefined }) {
  return error ? <MessageBar intent="error" className="note" layout="multiline"><MessageBarBody>{error}</MessageBarBody></MessageBar> : null;
}

export function Note({ intent = "info", children, actions }: { intent?: "info" | "warning" | "success" | "error"; children: ReactNode; actions?: ReactNode }) {
  return (
    <MessageBar intent={intent} className="note" layout="multiline">
      <MessageBarBody>{children}</MessageBarBody>
      {actions && <div className="note-actions">{actions}</div>}
    </MessageBar>
  );
}

export function Loading({ label, size = "medium" }: { label?: string; size?: "tiny" | "small" | "medium" }) {
  return <Spinner size={size} label={label} />;
}

// ---------- Format ----------

export const fmtDate = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" }) : "–");

export function relTime(s: string): string {
  const d = (Date.now() - new Date(s).getTime()) / 1000;
  if (d < 60) return "gerade eben";
  if (d < 3600) return `vor ${Math.floor(d / 60)} Min.`;
  if (d < 86400) return `vor ${Math.floor(d / 3600)} Std.`;
  if (d < 7 * 86400) return `vor ${Math.floor(d / 86400)} Tag${d >= 2 * 86400 ? "en" : ""}`;
  return new Date(s).toLocaleDateString("de-DE", { dateStyle: "medium" });
}

/** Führt eine Aktion aus und zeigt Fehler an. */
export async function attempt(fn: () => Promise<unknown>, setError: (e: string | undefined) => void) {
  setError(undefined);
  try { await fn(); return true; } catch (e) { setError((e as Error).message); return false; }
}

/** Macht ein Nicht-Button-Element (Listenzeile, Karte) per Tastatur bedienbar. */
export const clickable = (onActivate: () => void) => ({
  role: "button" as const, tabIndex: 0, onClick: onActivate,
  onKeyDown: (e: React.KeyboardEvent) => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); onActivate(); } },
});

/** Hinweis im Lesemodus; mit Bearbeitungsrecht direkt zum Einschalten */
export function EditHint({ onStartEdit }: { onStartEdit?: (() => void) | undefined }) {
  return onStartEdit
    ? <p className="hint">Nur Ansicht. <button type="button" className="link" onClick={onStartEdit}>Bearbeiten einschalten</button></p>
    : <p className="hint">Nur Ansicht – zum Ändern fehlt das Bearbeitungsrecht.</p>;
}
