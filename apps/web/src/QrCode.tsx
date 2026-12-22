/**
 * QR-Code als SVG (für den Prototyp-Link: auf dem eigenen Telefon testen, ohne App).
 * Kodierung mit `qrcode-generator`, Zeichnung als ein Pfad, damit Farben dem Thema folgen können.
 */
import { useMemo } from "react";
import qrcode from "qrcode-generator";

export function qrPath(value: string): { size: number; d: string } {
  const qr = qrcode(0, "M");
  qr.addData(value, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      // waagerechte Läufe zusammenfassen
      let e = c;
      while (e + 1 < n && qr.isDark(r, e + 1)) e++;
      d += `M${c} ${r}h${e - c + 1}v1h${-(e - c + 1)}z`;
      c = e;
    }
  }
  return { size: n, d };
}

export function QrCode({ value, size = 200, label }: { value: string; size?: number; label?: string }) {
  const q = useMemo(() => qrPath(value), [value]);
  const m = 4; // Ruhezone
  return (
    <svg className="qr-code" width={size} height={size} viewBox={`${-m} ${-m} ${q.size + 2 * m} ${q.size + 2 * m}`} role="img" aria-label={label ?? "QR-Code"} shapeRendering="crispEdges">
      <rect x={-m} y={-m} width={q.size + 2 * m} height={q.size + 2 * m} fill="#fff" />
      <path d={q.d} fill="#000" />
    </svg>
  );
}

/** Ist die Adresse vom Telefon aus erreichbar? (localhost und 127.0.0.1 nicht) */
export const reachableFromPhone = (url: string) => {
  try { return !/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(new URL(url).hostname); } catch { return false; }
};
