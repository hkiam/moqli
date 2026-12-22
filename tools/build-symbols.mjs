#!/usr/bin/env node
/**
 * Erzeugt apps/server/src/templates/symbols.json aus Lucide (ISC-Lizenz, https://lucide.dev): je Symbol ein
 * SVG-Pfad im 24er-Raster (Strich, nicht Fläche) und Suchbegriffe.
 *
 *   npm pack lucide-static@<version>   (in einem leeren Ordner, dann entpacken)
 *   node tools/build-symbols.mjs <ordner>/package
 *
 * Kreise, Ellipsen, Rechtecke, Linien und Polygone werden zu Pfaden; Bogenbefehle mit zusammengezogenen Flags
 * („a5 5 0 017.07 0“) werden ausgeschrieben, damit sie sich skalieren lassen.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
if (!dir) { console.error("Aufruf: node tools/build-symbols.mjs <lucide-static/package>"); process.exit(1); }
const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
const nodes = JSON.parse(readFileSync(join(dir, "icon-nodes.json"), "utf8"));
const tags = JSON.parse(readFileSync(join(dir, "tags.json"), "utf8"));

const ARITY = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
const n = (v) => String(Math.round(Number(v) * 1000) / 1000);

/** SVG-Pfad in eindeutige Schreibweise (Leerzeichen zwischen allen Zahlen, Bogen-Flags einzeln) */
function normalize(d) {
  let i = 0, out = [], cmd = "";
  const ws = () => { while (i < d.length && /[\s,]/.test(d[i])) i++; };
  const num = () => {
    ws();
    const m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(d.slice(i));
    if (!m) throw new Error(`Zahl erwartet bei ${i} in ${d}`);
    i += m[0].length;
    return m[0];
  };
  const flag = () => { ws(); const f = d[i]; if (f !== "0" && f !== "1") throw new Error(`Flag erwartet in ${d}`); i++; return f; };
  while (true) {
    ws();
    if (i >= d.length) break;
    if (/[a-zA-Z]/.test(d[i])) { cmd = d[i++]; out.push(cmd); if (cmd.toLowerCase() === "z") continue; }
    // Wiederholung ohne Befehl: ausschreiben (nach m/M als l/L), damit ein späteres „m“ → „M“ nichts verschiebt
    else { if (cmd === "m") cmd = "l"; else if (cmd === "M") cmd = "L"; out.push(cmd); }
    const k = cmd.toLowerCase();
    const a = ARITY[k];
    if (a === undefined) throw new Error(`Befehl ${cmd} in ${d}`);
    if (k === "a") out.push(n(num()), n(num()), n(num()), flag(), flag(), n(num()), n(num()));
    else for (let j = 0; j < a; j++) out.push(n(num()));
  }
  return out.join(" ").replace(/ ?([a-zA-Z]) ?/g, "$1");
}

const f = (o, k) => Number(o[k] ?? 0);
function toPath([tag, a]) {
  switch (tag) {
    // erster Befehl eines Pfads ist immer absolut (auch „m“) – wichtig, weil die Teile aneinandergehängt werden
    case "path": return normalize(a.d).replace(/^m/, "M");
    case "circle": case "ellipse": {
      const cx = f(a, "cx"), cy = f(a, "cy"), rx = tag === "circle" ? f(a, "r") : f(a, "rx"), ry = tag === "circle" ? rx : f(a, "ry");
      return `M${n(cx - rx)} ${n(cy)}a${n(rx)} ${n(ry)} 0 1 0 ${n(2 * rx)} 0a${n(rx)} ${n(ry)} 0 1 0 ${n(-2 * rx)} 0Z`;
    }
    case "rect": {
      const x = f(a, "x"), y = f(a, "y"), w = f(a, "width"), h = f(a, "height");
      let rx = Number(a.rx ?? a.ry ?? 0), ry = Number(a.ry ?? a.rx ?? 0);
      rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
      if (!rx || !ry) return `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`;
      const arc = (dx, dy) => `a${n(rx)} ${n(ry)} 0 0 1 ${n(dx)} ${n(dy)}`;
      return `M${n(x + rx)} ${n(y)}h${n(w - 2 * rx)}${arc(rx, ry)}v${n(h - 2 * ry)}${arc(-rx, ry)}h${n(-(w - 2 * rx))}${arc(-rx, -ry)}v${n(-(h - 2 * ry))}${arc(rx, -ry)}Z`;
    }
    case "line": return `M${n(a.x1)} ${n(a.y1)}L${n(a.x2)} ${n(a.y2)}`;
    case "polyline": case "polygon": {
      const p = a.points.trim().split(/[\s,]+/).map(n);
      let d = `M${p[0]} ${p[1]}`;
      for (let j = 2; j < p.length; j += 2) d += `L${p[j]} ${p[j + 1]}`;
      return tag === "polygon" ? `${d}Z` : d;
    }
    default: throw new Error(`Element ${tag}`);
  }
}

const icons = {};
const words = {};
for (const name of Object.keys(nodes).sort()) {
  icons[name] = nodes[name].map(toPath).join("");
  const t = (tags[name] ?? []).slice(0, 10).join(", ");
  if (t) words[name] = t;
}
const out = { source: `lucide-static ${pkg.version}`, license: "ISC – Copyright (c) Lucide Icons and Contributors (https://lucide.dev/license)", grid: 24, strokeWidth: 2, icons, tags: words };
const target = new URL("../apps/server/src/templates/symbols.json", import.meta.url);
writeFileSync(target, JSON.stringify(out));
console.log(`${Object.keys(icons).length} Symbole → ${target.pathname} (${Math.round(JSON.stringify(out).length / 1024)} KB)`);
