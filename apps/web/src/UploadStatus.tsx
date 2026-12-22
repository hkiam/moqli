import { useEffect, useState } from "react";
import { ProgressBar } from "@fluentui/react-components";
import type { UploadProgress } from "./api.ts";

/** Ab dieser Größe dauert die Verarbeitung spürbar; dann ein Hinweis, dass es weiterläuft */
const LARGE = 10 * 1024 * 1024;

export function formatMb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toLocaleString("de-DE", { maximumFractionDigits: bytes < 10 * 1024 * 1024 ? 1 : 0 })} MB`;
}

/** Text und Fortschrittsbalken für einen Import: Übertragung in Prozent, danach Verarbeitung mit verstrichener Zeit. */
export function uploadText(label: string, p: UploadProgress | undefined, seconds: number): string {
  if (!p) return `${label} …`;
  if (p.phase === "upload") {
    const pct = p.total ? Math.floor((p.loaded / p.total) * 100) : 0;
    return `${label}: Hochladen ${pct} % (${formatMb(p.loaded)} von ${formatMb(p.total)})`;
  }
  return `${label}: Verarbeiten …${seconds >= 3 ? ` ${seconds} s` : ""}`;
}

/** Zeigt den Fortschritt eines Uploads mit anschließender Verarbeitung auf dem Server an. */
export function UploadStatus({ label, bytes, progress, after }: { label: string; bytes: number; progress: UploadProgress | undefined; after?: string }) {
  const processing = progress?.phase === "processing";
  // Sekunden seit Beginn der Verarbeitung, damit sichtbar bleibt, dass es weitergeht
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!processing) return;
    setSeconds(0);
    const start = Date.now();
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(t);
  }, [processing]);
  const value = progress?.phase === "upload" && progress.total ? progress.loaded / progress.total : undefined;
  return (
    <div className="busy" role="status" aria-live="polite">
      <span>{uploadText(label, progress, seconds)}</span>
      <ProgressBar {...(value !== undefined ? { value } : {})} />
      {processing && bytes >= LARGE && <span className="muted small">Große Dateien ({formatMb(bytes)}) werden auf dem Server zerlegt und aufbereitet; das kann eine Minute dauern.{after ? ` ${after}` : ""}</span>}
    </div>
  );
}
