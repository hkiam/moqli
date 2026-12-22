/**
 * Ersatz für Browser-Funktionen, die es nur in sicheren Kontexten (HTTPS, localhost) gibt – für Testsysteme, die
 * über reines HTTP laufen. Greift nur, wenn die Funktion fehlt.
 * - `crypto.randomUUID`: UUID v4 aus `crypto.getRandomValues` (überall verfügbar)
 * - `navigator.clipboard.writeText`: über ein unsichtbares Textfeld und `document.execCommand("copy")`
 *   (Lesen aus der Zwischenablage und Bilder kopieren bleiben ohne HTTPS gesperrt)
 */
export function uuidV4(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function copyViaTextarea(text: string): Promise<void> {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
  document.body.appendChild(ta);
  ta.select();
  try {
    return document.execCommand("copy") ? Promise.resolve() : Promise.reject(new Error("Kopieren nicht möglich (ohne HTTPS)"));
  } finally { ta.remove(); }
}

export function installInsecureFallbacks() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID !== "function") {
    Object.defineProperty(crypto, "randomUUID", { value: uuidV4, configurable: true });
  }
  if (typeof navigator !== "undefined" && !navigator.clipboard) {
    const unavailable = () => Promise.reject(new Error("Zwischenablage nur über HTTPS verfügbar"));
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: copyViaTextarea, readText: unavailable, read: unavailable, write: unavailable },
    });
  }
}

installInsecureFallbacks();
