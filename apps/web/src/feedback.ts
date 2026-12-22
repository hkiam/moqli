/**
 * Grundlage für „Feedback senden“: ein Protokoll der letzten Fehler und Warnungen und eine Kontextquelle, die die
 * gerade offene Ansicht (z. B. der Editor) anmeldet – Datei, Seite, Auswahl, Zoom und ein Bild der Zeichenfläche.
 */
import { isDark, themePref } from "./theme.ts";

export interface LogEntry { at: string; level: "error" | "warn" | "info"; message: string }
export interface FeedbackSource {
  /** Kontext der Ansicht (nur JSON-fähige Werte) */
  context(): Record<string, unknown>;
  /** Bild der Zeichenfläche als data:-URL */
  snapshot?(): string | undefined;
}

const MAX_LOG = 80;
const log: LogEntry[] = [];
let source: FeedbackSource | undefined;
const listeners = new Set<() => void>();

const text = (v: unknown): string => {
  if (v instanceof Error) return `${v.name}: ${v.message}${v.stack ? `\n${v.stack.split("\n").slice(1, 6).join("\n")}` : ""}`;
  if (typeof v === "string") return v;
  try { return JSON.stringify(v); } catch { return String(v); }
};

export function pushLog(level: LogEntry["level"], ...parts: unknown[]) {
  const message = parts.map(text).join(" ").slice(0, 4000);
  log.push({ at: new Date().toISOString(), level, message });
  if (log.length > MAX_LOG) log.splice(0, log.length - MAX_LOG);
}

export const recentLog = (): LogEntry[] => [...log];

let installed = false;
/** Einmal beim Start: Fehler und Warnungen der Konsole sowie unbehandelte Fehler mitschreiben */
export function installFeedbackLog() {
  if (installed) return;
  installed = true;
  for (const level of ["error", "warn"] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => { pushLog(level, ...args); orig(...args); };
  }
  window.addEventListener("error", (e) => pushLog("error", e.error ?? e.message));
  window.addEventListener("unhandledrejection", (e) => pushLog("error", "Unbehandelt:", e.reason));
}

/** Ansicht meldet sich an; Rückgabe meldet sie wieder ab */
export function setFeedbackSource(s: FeedbackSource): () => void {
  source = s;
  for (const l of listeners) l();
  return () => { if (source === s) { source = undefined; for (const l of listeners) l(); } };
}
export const feedbackSource = () => source;

/** Allgemeiner Kontext: Seite, Browser, Fenster */
export function baseContext(): Record<string, unknown> {
  return {
    url: location.pathname + location.search,
    app: { build: import.meta.env.MODE, time: new Date().toISOString() },
    browser: navigator.userAgent,
    language: navigator.language,
    window: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    theme: isDark() ? "dark" : "light", themePref: themePref(),
  };
}

/** Bild aus einer data:-URL verkleinern und als JPEG liefern (spart Speicher, reicht zum Nachvollziehen) */
export async function shrink(url: string, maxWidth = 1800): Promise<string> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const s = Math.min(1, maxWidth / img.naturalWidth);
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}

/** Bildschirmfoto des Browser-Tabs (fragt nach Erlaubnis; Chrome bietet den aktuellen Tab an) */
export async function captureTab(): Promise<string | undefined> {
  if (!navigator.mediaDevices?.getDisplayMedia) return undefined;
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false, preferCurrentTab: true } as DisplayMediaStreamOptions);
  try {
    const video = document.createElement("video");
    video.srcObject = stream; video.muted = true;
    await video.play();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const c = document.createElement("canvas");
    c.width = video.videoWidth; c.height = video.videoHeight;
    c.getContext("2d")!.drawImage(video, 0, 0);
    return shrink(c.toDataURL("image/png"));
  } finally {
    for (const t of stream.getTracks()) t.stop();
  }
}
