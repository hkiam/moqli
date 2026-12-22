/**
 * PDF-Export einer Ebene (eine Seite, 1 px = 1 pt wie in Figma). Ist der SVG-Export verlustfrei, entsteht ein
 * Vektor-PDF (Formen, Verläufe und Glyphen als Pfade); sonst wird das gerenderte Bild in doppelter Auflösung
 * eingebettet, damit Bilder, Schatten und Unschärfen nicht verloren gehen. jsPDF wird erst beim Export geladen.
 */
export interface PdfInput {
  width: number;
  height: number;
  /** verlustfreies SVG der Ebene (Vektor-PDF) */
  svg?: string;
  /** sonst: gerendertes PNG in `scale`-facher Auflösung */
  png?: Uint8Array;
  title?: string;
}

export async function toPdf(input: PdfInput): Promise<Uint8Array> {
  return toPdfPages([input], input.title);
}

/**
 * Mehrseitiges PDF (Figma „Frames als PDF exportieren“): je Eingabe eine Seite in ihrer eigenen Größe, Vektor
 * oder Bild wie bei `toPdf`. `onPage` meldet den Fortschritt, `signal` bricht zwischen zwei Seiten ab.
 */
export async function toPdfPages(pages: PdfInput[], title?: string, opts: { onPage?: (done: number) => void; signal?: AbortSignal } = {}): Promise<Uint8Array> {
  const { jsPDF } = await import("jspdf");
  const size = (p: PdfInput) => ({ w: Math.max(1, p.width), h: Math.max(1, p.height) });
  const first = size(pages[0] ?? { width: 1, height: 1 });
  const pdf = new jsPDF({ unit: "pt", format: [first.w, first.h], orientation: first.w > first.h ? "landscape" : "portrait", compress: true });
  if (title) pdf.setProperties({ title, creator: "Moqli" });
  for (let i = 0; i < pages.length; i++) {
    if (opts.signal?.aborted) throw new DOMException("Export abgebrochen", "AbortError");
    const input = pages[i]!;
    const { w, h } = size(input);
    if (i > 0) pdf.addPage([w, h], w > h ? "landscape" : "portrait");
    if (input.svg) {
      const { svg2pdf } = await import("svg2pdf.js");
      const el = new DOMParser().parseFromString(input.svg, "image/svg+xml").documentElement as unknown as SVGSVGElement;
      // svg2pdf liest berechnete Stile; dafür kurz unsichtbar ins Dokument hängen
      const host = document.createElement("div");
      host.style.cssText = "position:fixed;left:-100000px;top:0;visibility:hidden";
      host.appendChild(document.importNode(el, true));
      document.body.appendChild(host);
      try { await svg2pdf(host.firstElementChild as SVGSVGElement, pdf, { x: 0, y: 0, width: w, height: h }); }
      finally { host.remove(); }
    } else if (input.png) {
      pdf.addImage(input.png, "PNG", 0, 0, w, h, undefined, "FAST");
    }
    opts.onPage?.(i + 1);
    // dem Browser zwischen zwei Seiten Luft lassen (Fortschritt zeichnen, Abbrechen annehmen)
    await new Promise((r) => setTimeout(r, 0));
  }
  return new Uint8Array(pdf.output("arraybuffer"));
}

/** PNG im Browser nach WebP umwandeln (CanvasKit kodiert kein WebP); undefined, wenn der Browser es nicht kann */
export async function pngToWebp(png: Uint8Array, quality = 0.9): Promise<Uint8Array | undefined> {
  const bmp = await createImageBitmap(new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" }));
  const c = document.createElement("canvas");
  c.width = bmp.width; c.height = bmp.height;
  c.getContext("2d")!.drawImage(bmp, 0, 0);
  bmp.close();
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/webp", quality));
  if (!blob || blob.type !== "image/webp") return undefined;
  return new Uint8Array(await blob.arrayBuffer());
}
