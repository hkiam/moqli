/*
 * Zieht aus einem gespeicherten Moqli-Ergebnis (get_dump, get_node, get_texts als JSON-Datei) alle Texte mit
 * Pfad, Maß und Schrift. Hilfsskript für Agenten.
 *
 * Wozu: Große Screens nicht in den Kontext laden, sondern als Datei ablegen und hier lokal auswerten.
 *
 * Aufruf:  node moqli-texte.mjs <datei.json> [weitere.json …] [suchbegriff]
 *
 * Erkannte Formen:
 *   - get_dump (format „moqli-dump“): flache Liste `nodes` in Vorordnung mit `parentId`, `size {x,y}`,
 *     `visible`, `text {characters, style}`. Der Baum entsteht über parentId, der Pfad aus den Namen ab der
 *     Wurzel des Dumps. Mehrere Abschnitte (nextCursor) als mehrere Dateien angeben – sie werden zusammengefügt.
 *     Texte in Instanzen stehen nur mit `resolveInstances: true` im Dump.
 *   - get_node: Baum mit `children`, `width`/`height` bzw. `bounds`, `text` als Zeichenkette.
 *   - get_texts: Liste `texts` (bzw. `groups[].texts`) mit `path` (Namen), `characters`, `bounds`, Schriftfeldern.
 *
 * Sichtbarkeit: `visible: false` an einer Ebene blendet ihren ganzen Teilbaum aus – geerbt über den Baum (Dump:
 * über parentId), nie als sichtbar gezählt. Ausgeblendete Texte stehen mit „[ausgeblendet]“ in der Ausgabe.
 *
 * Exportiert `texteAus(daten)` für Tests; als Skript gibt es die Texte nach Elternpfad gruppiert aus.
 */
import { readFileSync, existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

const zahl = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : undefined);

const textVon = (n) => {
  if (typeof n.characters === "string") return n.characters;
  if (typeof n.text === "string") return n.text;
  if (n.text && typeof n.text.characters === "string") return n.text.characters;
  return undefined;
};

const massVon = (n) => {
  const kandidaten = [n.bounds?.absolute, n.bounds, n.absoluteBoundingBox, n];
  for (const b of kandidaten) {
    if (!b || typeof b !== "object") continue;
    const w = zahl(b.width), h = zahl(b.height);
    if (w !== undefined && h !== undefined) return `${w}x${h}`;
  }
  // Moqli-Modell (get_dump): size {x, y}
  const w = zahl(n.size?.x), h = zahl(n.size?.y);
  return w !== undefined && h !== undefined ? `${w}x${h}` : "?";
};

const zeilenhoehe = (lh) => {
  if (lh === undefined || lh === null) return undefined;
  if (typeof lh !== "object") return lh;
  if (lh.unit === "auto") return "auto";
  if (lh.unit === "percent") return `${zahl(lh.value)}%`;
  return zahl(lh.value);
};

const schriftVon = (n) => {
  // get_texts: Felder direkt am Eintrag; get_dump: text.style (Moqli-Modell); sonst css bzw. style
  const st = n.text && typeof n.text === "object" && n.text.style ? n.text.style : n.fontFamily !== undefined || n.fontSize !== undefined ? n : (n.textStyle && typeof n.textStyle === "object" ? n.textStyle : n.style ?? {});
  const css = n.css ?? {};
  const familie = st.fontFamily ?? css["font-family"];
  const stilname = typeof n.textStyle === "string" ? n.textStyle : undefined;
  const groesse = zahl(st.fontSize) ?? css["font-size"];
  const zeile = zeilenhoehe(st.lineHeight ?? st.lineHeightPx) ?? css["line-height"];
  const schnitt = st.fontStyle ?? st.fontWeight ?? css["font-weight"];
  return [stilname, familie, [groesse, zeile].filter((x) => x !== undefined && x !== "").join("/"), schnitt].filter(Boolean).join(" ");
};

const istText = (n) => textVon(n) !== undefined && (n.type === undefined || /text/i.test(n.type));

/** Dump (auch zusammengefügte Abschnitte): Baum über parentId, Pfad aus Namen, Sichtbarkeit vererbt */
function ausDump(eintraege, wurzeln = new Set()) {
  const byId = new Map();
  for (const e of eintraege) if (e && typeof e.id === "string") byId.set(e.id, e);
  const pfadCache = new Map(), ausCache = new Map();
  const pfad = (e) => {
    if (pfadCache.has(e.id)) return pfadCache.get(e.id);
    const kette = [];
    let unvollstaendig = false;
    for (let x = e, i = 0; x && i < 10_000; i++) {
      kette.unshift(x.name ?? x.type ?? "");
      if (x.parentId === null || x.parentId === undefined || wurzeln.has(x.id)) break;
      const p = byId.get(x.parentId);
      if (!p) { unvollstaendig = true; break; }
      x = p;
    }
    const r = { namen: kette, unvollstaendig };
    pfadCache.set(e.id, r);
    return r;
  };
  const ausgeblendet = (e) => {
    const kette = [];
    let x = e, ergebnis = false;
    for (let i = 0; x && i < 10_000; i++) {
      if (ausCache.has(x.id)) { ergebnis = ausCache.get(x.id); break; }
      kette.push(x);
      if (x.visible === false) { ergebnis = true; break; }
      x = x.parentId ? byId.get(x.parentId) : undefined;
    }
    // Ergebnis für alle Glieder bis zum ersten bekannten bzw. ausgeblendeten merken
    for (const k of kette) ausCache.set(k.id, ergebnis || k.visible === false);
    return e.visible === false || ergebnis;
  };
  const out = [];
  for (const e of eintraege) {
    if (!e || !istText(e)) continue;
    const p = pfad(e);
    out.push({ pfad: p.namen, text: textVon(e), mass: massVon(e), schrift: schriftVon(e), aus: ausgeblendet(e), adresse: e.id ?? "", ...(p.unvollstaendig ? { pfadUnvollstaendig: true } : {}) });
  }
  return out;
}

/** Baum (get_node) oder Liste (get_texts, auch gruppiert) */
function ausBaum(wurzel) {
  const out = [];
  const lauf = (n, pfad, versteckt) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const k of n) lauf(k, pfad, versteckt); return; }
    const aus = versteckt || n.visible === false;
    // get_texts: path = Namen der Elternebenen; groups[].path ebenso
    const eigenerPfad = Array.isArray(n.path) ? [...n.path, ...(istText(n) ? [n.name ?? ""] : [])] : [...pfad, n.name ?? n.type ?? ""];
    if (istText(n)) out.push({ pfad: eigenerPfad, text: textVon(n), mass: massVon(n), schrift: schriftVon(n), aus, adresse: n.address ?? n.id ?? "" });
    const basis = Array.isArray(n.path) && !istText(n) ? n.path : eigenerPfad;
    if (Array.isArray(n.children)) lauf(n.children, basis, aus);
    if (Array.isArray(n.texts)) lauf(n.texts, Array.isArray(n.path) ? n.path : pfad, aus);
    if (Array.isArray(n.groups)) lauf(n.groups, pfad, aus);
    if (Array.isArray(n.items)) lauf(n.items, basis, aus);
  };
  // Antwortumschläge ohne eigene Ebene (get_texts: { root, texts }, get_node: Ebene direkt)
  if (!Array.isArray(wurzel) && wurzel.texts) lauf(wurzel.texts, [], false);
  else if (!Array.isArray(wurzel) && wurzel.groups) lauf(wurzel.groups, [], false);
  else lauf(wurzel, [], false);
  return out;
}

const istDump = (x) => x && typeof x === "object" && !Array.isArray(x) && Array.isArray(x.nodes) && (x.format === "moqli-dump" || x.nodes.some((e) => e && "parentId" in e));

/**
 * Texte aus einer oder mehreren gelesenen Antworten (mehrere = Abschnitte desselben Dumps).
 * Ergebnis je Text: pfad (Namen ab der Wurzel, letzter = die Textebene), text, mass „BxH“ bzw. „?“, schrift, aus, adresse.
 */
export function texteAus(daten) {
  const liste = Array.isArray(daten) && daten.some(istDump) ? daten : [daten];
  const dumps = liste.filter(istDump);
  if (dumps.length) return ausDump(dumps.flatMap((d) => d.nodes), new Set(dumps.map((d) => d.rootId).filter(Boolean)));
  return liste.flatMap(ausBaum);
}

/** Gruppen nach Elternpfad (ohne die Textebene selbst), optional gefiltert auf Pfad oder Text */
export function gruppieren(zeilen, filter) {
  const gruppen = new Map();
  for (const z of zeilen) {
    const pfadText = z.pfad.join(" > ");
    if (filter && !pfadText.includes(filter) && !z.text.includes(filter)) continue;
    const g = z.pfad.slice(0, -1).join(" > ");
    if (!gruppen.has(g)) gruppen.set(g, []);
    gruppen.get(g).push(z);
  }
  return gruppen;
}

function lesen(datei) {
  const roh = readFileSync(datei, "utf8").trim();
  // Eine gespeicherte Werkzeugantwort kann eine Vorbemerkung tragen: ab der ersten Klammer lesen.
  const start = Math.min(...["{", "["].map((c) => roh.indexOf(c)).filter((i) => i >= 0));
  return JSON.parse(roh.slice(start));
}

function main(argv) {
  const dateien = argv.filter((a) => existsSync(a));
  const rest = argv.filter((a) => !existsSync(a));
  if (!dateien.length) {
    console.error("Aufruf: node moqli-texte.mjs <datei.json> [weitere.json …] [suchbegriff]");
    process.exit(1);
  }
  const filter = rest.at(-1);
  const daten = dateien.map(lesen);
  const zeilen = texteAus(daten.length === 1 ? daten[0] : daten);
  const gruppen = gruppieren(zeilen, filter);
  const alle = [...gruppen.values()].flat();
  const luecken = alle.filter((z) => z.pfadUnvollstaendig).length;
  console.log(`${alle.length} Textknoten in ${gruppen.size} Gruppen, davon ${alle.filter((z) => z.aus).length} ausgeblendet${luecken ? ` (${luecken} mit unvollständigem Pfad – fehlende Dump-Abschnitte mit angeben)` : ""}\n`);
  for (const [g, list] of gruppen) {
    console.log(`### ${g || "(Wurzel)"}`);
    for (const z of list) console.log(`   ${z.aus ? "[ausgeblendet] " : ""}"${z.text}"  [${z.mass}, ${z.schrift || "?"}]  ${z.adresse}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
