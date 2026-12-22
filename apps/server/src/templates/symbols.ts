/**
 * Symbolbibliothek für Entwürfe: Lucide (ISC-Lizenz, 24er-Raster, Strich 2 px) – frei verteilbar, im Stil nahe an
 * SF Symbols und Material Symbols. SF Symbols selbst dürfen nicht weitergegeben werden; gängige SF-Namen
 * („xmark“, „ellipsis.circle“, „square.and.arrow.up“) werden auf passende Lucide-Symbole abgebildet.
 *
 * Eingefügt wird ein Vektor mit Kontur (runde Enden), dessen Strichstärke mit der Größe skaliert; „….fill“ füllt
 * geschlossene Formen zusätzlich. Neu erzeugen: tools/build-symbols.mjs.
 */
import { readFileSync } from "node:fs";
import type { Op, OpProps } from "@moqli/model";

interface SymbolSet { source: string; license: string; grid: number; strokeWidth: number; icons: Record<string, string>; tags: Record<string, string> }

let set: SymbolSet | undefined;
export function symbolSet(): SymbolSet {
  return (set ??= JSON.parse(readFileSync(new URL("./symbols.json", import.meta.url), "utf8")) as SymbolSet);
}

/** SF-Symbol-Namen → Lucide (nur, wo der Name nicht schon durch „.“ → „-“ passt) */
export const SF_ALIASES: Record<string, string> = {
  "xmark": "x", "xmark.circle": "circle-x", "xmark.square": "square-x", "multiply": "x",
  "ellipsis": "ellipsis", "ellipsis.circle": "circle-ellipsis", "ellipsis.vertical": "ellipsis-vertical",
  "checkmark": "check", "checkmark.circle": "circle-check", "checkmark.square": "square-check", "checkmark.seal": "badge-check",
  "plus.circle": "circle-plus", "plus.square": "square-plus", "minus.circle": "circle-minus",
  "trash": "trash", "trash.slash": "trash-off", "gear": "settings", "gearshape": "settings", "gearshape.2": "cog",
  "magnifyingglass": "search", "square.and.arrow.up": "share", "square.and.arrow.down": "download", "square.and.pencil": "square-pen",
  "square.and.arrow.up.on.square": "share-2", "arrow.up.right.square": "square-arrow-out-up-right", "safari": "compass",
  "house": "house", "person": "user", "person.circle": "circle-user", "person.2": "users", "person.crop.circle": "circle-user",
  "person.badge.plus": "user-plus", "bell": "bell", "bell.slash": "bell-off", "bell.badge": "bell-dot",
  "info.circle": "info", "info": "info", "questionmark.circle": "circle-question-mark", "exclamationmark.circle": "circle-exclamation-point",
  "exclamationmark.triangle": "triangle-exclamation-point", "exclamationmark.octagon": "octagon-alert",
  "pencil": "pencil", "pencil.circle": "circle-pen", "folder": "folder", "folder.badge.plus": "folder-plus",
  "tray": "inbox", "tray.full": "inbox", "tray.and.arrow.down": "archive-restore", "archivebox": "archive",
  "envelope": "mail", "envelope.open": "mail-open", "paperplane": "send", "paperclip": "paperclip",
  "calendar": "calendar", "calendar.badge.plus": "calendar-plus", "clock": "clock", "alarm": "alarm-clock", "timer": "timer",
  "camera": "camera", "photo": "image", "photo.on.rectangle": "images", "video": "video", "mic": "mic", "mic.slash": "mic-off",
  "bookmark": "bookmark", "flag": "flag", "tag": "tag", "heart": "heart", "star": "star", "hand.thumbsup": "thumbs-up",
  "line.3.horizontal": "menu", "line.3.horizontal.decrease": "list-filter", "line.3.horizontal.decrease.circle": "list-filter",
  "slider.horizontal.3": "sliders-horizontal", "list.bullet": "list", "list.number": "list-ordered", "checklist": "list-checks",
  "arrow.clockwise": "rotate-cw", "arrow.counterclockwise": "rotate-ccw", "arrow.triangle.2.circlepath": "refresh-cw",
  "arrow.uturn.backward": "undo-2", "arrow.uturn.forward": "redo-2", "arrow.up.arrow.down": "arrow-up-down", "arrow.left.arrow.right": "arrow-left-right",
  "arrowshape.turn.up.left": "reply", "arrowshape.turn.up.right": "forward", "arrow.right.square": "square-arrow-right",
  "rectangle.portrait.and.arrow.right": "log-out", "rectangle.portrait.and.arrow.forward": "log-out",
  "lock": "lock", "lock.open": "lock-open", "key": "key", "shield": "shield", "eye": "eye", "eye.slash": "eye-off",
  "doc": "file", "doc.text": "file-text", "doc.on.doc": "copy", "doc.on.clipboard": "clipboard", "doc.badge.plus": "file-plus",
  "link": "link", "mappin": "map-pin", "mappin.and.ellipse": "map-pin", "map": "map", "location": "navigation", "globe": "globe",
  "phone": "phone", "bubble.left": "message-circle", "bubble.right": "message-circle", "bubble.left.and.bubble.right": "messages-square",
  "text.bubble": "message-square-text", "cart": "shopping-cart", "bag": "shopping-bag", "creditcard": "credit-card",
  "sidebar.left": "panel-left", "sidebar.right": "panel-right", "square.grid.2x2": "layout-grid", "rectangle.grid.2x2": "layout-grid",
  "square.on.square": "copy", "plus.rectangle.on.rectangle": "copy-plus", "printer": "printer", "icloud": "cloud",
  "qrcode": "qr-code", "barcode.viewfinder": "scan-barcode", "viewfinder": "scan", "wifi": "wifi", "battery.100": "battery-full",
  "sun.max": "sun", "moon": "moon", "bolt": "zap", "play": "play", "pause": "pause", "stop": "square", "forward.end": "skip-forward",
  "backward.end": "skip-back", "speaker.wave.2": "volume-2", "speaker.slash": "volume-x", "hand.raised": "hand",
  "circle": "circle", "square": "square", "circle.fill": "circle", "smallcircle.filled.circle": "circle-dot",
  "arrow.down.circle": "circle-arrow-down", "arrow.up.circle": "circle-arrow-up", "arrow.right.circle": "circle-arrow-right", "arrow.left.circle": "circle-arrow-left",
  "chevron.right.circle": "circle-chevron-right", "chevron.left.circle": "circle-chevron-left",
  "arrow.up.and.down.text.horizontal": "arrow-up-down", "arrow.up.arrow.down.circle": "arrow-up-down",
  "building.2": "building-2", "briefcase": "briefcase", "building.columns": "landmark", "graduationcap": "graduation-cap",
  "chart.bar": "chart-column", "chart.pie": "chart-pie", "chart.line.uptrend.xyaxis": "chart-line",
  "keyboard": "keyboard", "command": "command", "option": "option", "delete.left": "delete", "return": "corner-down-left",
  "arrow.up.left.and.arrow.down.right": "maximize-2", "arrow.down.right.and.arrow.up.left": "minimize-2",
  "line.3.horizontal.circle": "circle-ellipsis", "number": "hash", "at": "at-sign", "face.smiling": "face-slightly-smiling",
  "clock.arrow.circlepath": "rotate-ccw-clock", "hourglass": "hourglass", "pin": "pin", "pin.slash": "pin-off",
};

export class SymbolError extends Error { readonly statusCode = 400; }

export interface FoundSymbol { name: string; path: string; filled: boolean }

/** Symbol nach Lucide- oder SF-Namen; „….fill“ bzw. „…-fill“ = gefüllt */
export function findSymbol(name: string): FoundSymbol | undefined {
  const icons = symbolSet().icons;
  let n = name.trim().toLowerCase();
  const filled = /[.-]fill$/.test(n);
  if (filled) n = n.replace(/[.-]fill$/, "");
  const candidates = [n, SF_ALIASES[n], n.replace(/\./g, "-")];
  for (const c of candidates) if (c && icons[c]) return { name: c, path: icons[c], filled };
  return undefined;
}

/** Suche nach Name, Suchbegriffen und SF-Namen (beste Treffer zuerst) */
export function searchSymbols(query: string, limit = 40): { name: string; tags: string; sf?: string }[] {
  const { icons, tags } = symbolSet();
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const sfOf = new Map<string, string>();
  for (const [sf, l] of Object.entries(SF_ALIASES)) if (!sfOf.has(l)) sfOf.set(l, sf);
  const direct = words.length === 1 ? findSymbol(words[0]!) : undefined;
  const scored: { name: string; score: number }[] = [];
  for (const name of Object.keys(icons)) {
    const hay = `${name} ${tags[name] ?? ""} ${sfOf.get(name) ?? ""}`;
    let score = 0;
    for (const w of words) {
      if (name === w) score += 100;
      else if (name.startsWith(w)) score += 40;
      else if (name.includes(w)) score += 20;
      else if (hay.includes(w)) score += 8;
      else { score = 0; break; }
    }
    if (direct?.name === name) score += 200;
    if (score) scored.push({ name, score: score - name.length / 100 });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map(({ name }) => ({ name, tags: tags[name] ?? "", ...(sfOf.has(name) ? { sf: sfOf.get(name)! } : {}) }));
}

/** Eigenschaften eines Symbols als Vektor: Pfad, Kontur mit der Größe skaliert, runde Enden */
export function symbolProps(name: string, p: OpProps & { symbol?: string; color?: string }): OpProps {
  const s = findSymbol(name);
  if (!s) {
    const words = name.toLowerCase().replace(/[.-]fill$/, "").split(/[.\s-]+/).filter(Boolean);
    const near = (searchSymbols(words.join(" "), 5).length ? searchSymbols(words.join(" "), 5) : searchSymbols(words[0] ?? "", 5)).map((x) => x.name);
    throw new SymbolError(`Symbol „${name}“ gibt es nicht${near.length ? ` – ähnlich: ${near.join(", ")}` : ""} (search_symbols)`);
  }
  const { symbol: _s, color, ...rest } = p;
  const w = rest.width ?? rest.height ?? 24, h = rest.height ?? rest.width ?? 24;
  const c = color ?? rest.stroke?.color ?? "#000000";
  return {
    name: `Symbol ${s.name}`,
    ...rest,
    width: w, height: h, path: s.path, pathBox: [24, 24],
    fill: s.filled && !rest.fillVariable ? c : rest.fill ?? null,
    stroke: { color: c, weight: Math.round((2 * Math.min(w, h)) / 24 * 100) / 100, align: "center", cap: "round", join: "round", ...rest.stroke },
    ...(s.filled && rest.strokeVariable && !rest.fillVariable ? { fillVariable: rest.strokeVariable } : {}),
  };
}

/** Befehle mit `props.symbol` (create type vector) in Vektoren mit Pfad umsetzen */
export function expandSymbols(ops: Op[]): Op[] {
  const symOf = (o: Op) => (o.op === "create" || o.op === "update" ? (o.props as (OpProps & { symbol?: string; color?: string }) | undefined) : undefined);
  if (!ops.some((o) => symOf(o)?.symbol)) return ops;
  return ops.map((o) => {
    const p = symOf(o);
    if (!p?.symbol) return o;
    if (o.op === "create") return { ...o, type: "vector", props: symbolProps(p.symbol, p) };
    if (o.op === "update") {
      // Symbol tauschen: nur Pfad (Größe, Farbe und Kontur bleiben)
      const s = findSymbol(p.symbol);
      if (!s) symbolProps(p.symbol, p);
      const { symbol: _s, color, ...rest } = p;
      return { ...o, props: { ...rest, path: s!.path, pathBox: [24, 24], ...(color ? { stroke: { color } } : {}) } };
    }
    return o;
  });
}
