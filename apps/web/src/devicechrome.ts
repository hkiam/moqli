/**
 * Systemelemente eines Geräts über einem Bildschirm zeichnen (2D-Canvas, Bildschirmkoordinaten des Designs):
 * Statusleiste je Plattform, Dynamic Island/Notch/Kameraloch, Home-Indikator, Android-Navigationstasten und
 * auf Wunsch die Safe Area als schraffierte Fläche. Genutzt von Zeichenfläche und Prototyp-Player.
 */
import type { DeviceChrome } from "@moqli/model";

const DAYS = ["So.", "Mo.", "Di.", "Mi.", "Do.", "Fr.", "Sa."];

function rrect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

export function drawDeviceChrome(g: CanvasRenderingContext2D, c: DeviceChrome, w: number, h: number, opts: { safe?: boolean } = {}) {
  g.save();
  if (opts.safe) {
    const s = c.safe;
    g.fillStyle = "rgba(255, 64, 129, 0.12)";
    if (s.top) g.fillRect(0, 0, w, s.top);
    if (s.bottom) g.fillRect(0, h - s.bottom, w, s.bottom);
    if (s.left) g.fillRect(0, s.top, s.left, h - s.top - s.bottom);
    if (s.right) g.fillRect(w - s.right, s.top, s.right, h - s.top - s.bottom);
    g.strokeStyle = "rgba(255, 64, 129, 0.7)";
    g.setLineDash([4, 3]);
    g.lineWidth = 1;
    g.strokeRect(s.left + 0.5, s.top + 0.5, w - s.left - s.right - 1, h - s.top - s.bottom - 1);
    g.setLineDash([]);
  }
  const sb = c.statusBar;
  if (sb) {
    const ink = sb.tone === "light" ? "#ffffff" : "#000000";
    g.fillStyle = ink;
    g.strokeStyle = ink;
    const mid = sb.y + (c.cutout?.kind === "island" && !c.landscape ? c.cutout.y + c.cutout.h / 2 : sb.h / 2);
    const ios = sb.platform === "ios";
    const tablet = c.profile.group === "tablet";
    const fs = ios ? (tablet ? 13 : 17) : 14;
    g.font = `${ios ? 600 : 500} ${fs}px Inter, -apple-system, system-ui, sans-serif`;
    g.textBaseline = "middle";
    const now = new Date(2026, 0, 13, 9, 41);
    if (ios) {
      g.textAlign = "center";
      const island = c.cutout && !c.landscape && c.cutout.kind !== "punch";
      const leftCenter = island ? (c.cutout!.x) / 2 + 6 : 20 + 20;
      if (tablet) { g.textAlign = "left"; g.fillText(`9:41  ${DAYS[now.getDay()]} ${now.getDate()}. Jan.`, 20, mid); }
      else g.fillText("9:41", leftCenter, mid);
      // rechts: Empfang, WLAN, Akku
      const rightCenter = island ? w - c.cutout!.x / 2 - 4 : w - 44;
      let x = rightCenter - 34;
      if (!tablet) for (let i = 0; i < 4; i++) { const bh = 4 + i * 2.2; rrect(g, x + i * 4.6, mid + 5 - bh, 3, bh, 0.8); g.fill(); }
      x += tablet ? -20 : 23;
      wifi(g, x + 7.5, mid + 5, 7.5);
      battery(g, x + 19, mid - 6, ink);
    } else {
      g.textAlign = "left";
      g.fillText("12:30", 20, mid);
      const right = w - 18;
      // Akku (hochkant), Empfang (Dreieck), WLAN
      rrect(g, right - 8, mid - 7.5, 8, 15, 1.5); g.fill();
      g.beginPath(); g.moveTo(right - 14, mid - 7); g.lineTo(right - 14, mid + 7); g.lineTo(right - 28, mid + 7); g.closePath(); g.fill();
      wifi(g, right - 40, mid + 6, 8, true);
    }
  }
  if (c.cutout) {
    g.fillStyle = "#000000";
    const k = c.cutout;
    if (k.kind === "punch") { g.beginPath(); g.arc(k.x + k.w / 2, k.y + k.h / 2, k.w / 2, 0, Math.PI * 2); g.fill(); }
    else if (k.kind === "island") { rrect(g, k.x, k.y, k.w, k.h, Math.min(k.w, k.h) / 2); g.fill(); }
    else {
      // Notch: unten gerundet, oben bündig
      g.beginPath();
      if (c.landscape) g.roundRect(k.x, k.y, k.w, k.h, [0, 20, 20, 0]);
      else g.roundRect(k.x, k.y, k.w, k.h, [0, 0, 20, 20]);
      g.fill();
    }
  }
  if (c.homeIndicator) {
    const hi = c.homeIndicator;
    g.fillStyle = c.statusBar?.tone === "light" ? "rgba(255,255,255,0.9)" : "rgba(0,0,0,0.85)";
    rrect(g, hi.x, hi.y, hi.w, hi.h, hi.h / 2); g.fill();
  }
  if (c.navButtons) {
    const nb = c.navButtons;
    g.fillStyle = "rgba(0,0,0,0.04)";
    g.fillRect(nb.x, nb.y, nb.w, nb.h);
    g.fillStyle = c.statusBar?.tone === "light" ? "rgba(255,255,255,0.85)" : "rgba(0,0,0,0.6)";
    const vertical = nb.h > nb.w;
    const pos = (t: number) => (vertical ? { x: nb.x + nb.w / 2, y: nb.y + nb.h * t } : { x: nb.x + nb.w * t, y: nb.y + nb.h / 2 });
    const back = pos(0.28), home = pos(0.5), rec = pos(0.72);
    g.beginPath(); g.moveTo(back.x + 6, back.y - 7); g.lineTo(back.x + 6, back.y + 7); g.lineTo(back.x - 6, back.y); g.closePath(); g.fill();
    g.beginPath(); g.arc(home.x, home.y, 7, 0, Math.PI * 2); g.fill();
    rrect(g, rec.x - 6, rec.y - 6, 12, 12, 2); g.fill();
  }
  g.restore();
}

function wifi(g: CanvasRenderingContext2D, cx: number, by: number, r: number, filled = false) {
  if (filled) { g.beginPath(); g.moveTo(cx, by); g.arc(cx, by, r * 1.5, -Math.PI * 0.75, -Math.PI * 0.25); g.closePath(); g.fill(); return; }
  g.lineWidth = 1.8;
  g.lineCap = "round";
  for (let i = 1; i <= 3; i++) { g.beginPath(); g.arc(cx, by, (r * i) / 3 + 0.5, -Math.PI * 0.75, -Math.PI * 0.25); g.stroke(); }
}

function battery(g: CanvasRenderingContext2D, x: number, y: number, ink: string) {
  g.save();
  g.globalAlpha = 0.4;
  g.lineWidth = 1;
  rrect(g, x + 0.5, y + 0.5, 24, 12, 3.5); g.stroke();
  rrect(g, x + 25.5, y + 4, 1.5, 4.5, 0.75); g.fill();
  g.globalAlpha = 1;
  g.fillStyle = ink;
  rrect(g, x + 2.5, y + 2.5, 20, 8, 2); g.fill();
  g.restore();
}
