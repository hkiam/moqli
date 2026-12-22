/**
 * Design-Linter (lesend): findet, was später im Code Ärger macht.
 *
 *  - missing-component Instanz, deren Komponente in der Datei fehlt (zeigt nur die eigene Füllung)
 *  - hardcoded-color   Farbe ohne Variable, obwohl die Datei Farbvariablen hat (mit Vorschlag, wenn der Wert passt)
 *  - detached-instance Frame trägt den Namen einer Komponente, ist aber keine Instanz (vermutlich getrennt)
 *  - default-name      Frames, Gruppen und Komponenten mit Standardnamen („Frame 12“)
 *  - off-grid          Abstände und Innenabstände im Auto Layout außerhalb des Rasters (nicht an Instanzen: gehört der Komponente)
 *  - empty-frame       Leere Frames ohne Füllung und Kontur
 *  - hidden-layer      Ausgeblendete Ebenen außerhalb von Komponenten (Altlasten); auf oberster Ebene jeder Art (auch
 *                      Komponenten, Sets, Instanzen) als Warnung: löschen statt ausblenden
 *  - frame-overlap     Rahmen, Komponenten, Sets, Sections, Instanzen und Gruppen auf oberster Ebene, die sich überlappen
 *                      (nicht: ganz in einer Section, Specs, Slices); Vorschlag: auf freien Platz rechts bzw. darunter
 *  - unlinked-style    Werte entsprechen genau einem Stil der Datei, sind aber nicht damit verknüpft
 *  - deprecated        Instanz einer veralteten Komponente bzw. Bindung an veraltete Variablen oder Stile (mit Ersatz)
 *  - font-not-allowed  Schrift außerhalb der erlaubten Familien (nur mit `fonts`, auch in einzelnen Textabschnitten)
 *  - foreign-component Instanz einer lokalen Komponente oder einer Bibliothek außerhalb des Designsets (nur mit `libraries`)
 *  - pattern           Pattern-Regeln des Regelwerks: erlaubter Inhalt, keine Verschachtelung, Platzierung, Anzahl (nur mit `patterns`)
 *  - stale-binding     An eine Variable gebundener Wert passt nicht zu deren aktuellem Wert (Altbestand: seit Strang Y ziehen
 *                      nur Bindungen an geänderte Variablen nach); Vorschlag: mit den Variablen abgleichen
 *
 * Wo es eindeutig geht, tragen Befunde Korrekturvorschläge (`fixes`): Variable binden, Stil anwenden, umbenennen,
 * Abstände ins Raster, löschen, durch Instanz ersetzen, verschieben, gebundene Werte abgleichen. `lintFixPatch` setzt einen Vorschlag in Änderungen um.
 *
 * Regeln lassen sich abschalten, Ebenen per Name ausnehmen (Konfiguration wie `.moqli-lint.json`).
 */
import type { AutoLayout, Color, MoqliDocument, Node, NodeId, Paint, ResolvedNode, Style, StyleKind } from "@moqli/model";
import { applyStyle, buildChildIndex, canvasBox, defaultModes, staleBindingVariables, syncBindingPatch, canvasOverlapsOf, componentDeprecation, derivedValue, freeSpotBelow, freeSpotRight, OVERLAP_TYPES, resolveVariableValue, styleMatches, transformAt, variableInScope, fillScopeOf } from "@moqli/model";
import { colorToCss } from "./index.ts";
import { checkPatterns, type PatternRule } from "./patterns.ts";

export type LintRule = "missing-component" | "hardcoded-color" | "detached-instance" | "default-name" | "off-grid" | "empty-frame" | "hidden-layer" | "unlinked-style" | "deprecated" | "font-not-allowed" | "foreign-component" | "pattern" | "frame-overlap" | "stale-binding";
export const LINT_RULES: LintRule[] = ["missing-component", "hardcoded-color", "detached-instance", "default-name", "off-grid", "empty-frame", "hidden-layer", "unlinked-style", "deprecated", "font-not-allowed", "foreign-component", "pattern", "frame-overlap", "stale-binding"];

/** Korrekturvorschlag zu einem Befund (gilt für den Knoten mit der ID `address`) */
export type LintFix = { label: string } & (
  | { kind: "bind-variable"; target: "fill" | "stroke"; index: number; variableId: string }
  | { kind: "apply-style"; styleKind: StyleKind; styleId: string }
  | { kind: "rename"; name: string }
  | { kind: "snap-grid"; autoLayout: AutoLayout }
  | { kind: "delete" }
  | { kind: "replace-with-instance"; componentId: NodeId }
  /** auf oberster Ebene verschieben: neue Translation (transform[4], transform[5]) */
  | { kind: "move"; x: number; y: number }
  /** gebundene Werte an die aktuellen Variablen angleichen (Texte setzt der Editor dabei neu) */
  | { kind: "sync-bindings" }
);

export interface LintConfig {
  /** Regeln an/aus bzw. Schwere überschreiben */
  rules?: Partial<Record<LintRule, "off" | "error" | "warning" | "info">>;
  /** Raster für Abstände in px (Standard 4) */
  grid?: number;
  /** Ebenen ausnehmen: Namen oder reguläre Ausdrücke als "/…/" */
  ignore?: string[];
  /** Erlaubte Schriftfamilien (Regelwerk); leer bzw. fehlend = alle */
  fonts?: string[];
  /** Bibliotheken des Designsets (Datei-IDs); Instanzen müssen aus ihnen stammen. Fehlend = keine Vorgabe */
  libraries?: string[];
  /** Die geprüfte Datei gehört selbst zum Designset: lokale Komponenten sind erlaubt */
  isLibrary?: boolean;
  /** Pattern-Regeln (Regelwerk) */
  patterns?: PatternRule[];
}

export interface LintIssue { rule: LintRule; severity: "error" | "warning" | "info"; address: string; name: string; message: string; page?: string; fixes?: LintFix[] }

const DEFAULT_SEVERITY: Record<LintRule, "error" | "warning" | "info"> = {
  "missing-component": "error",
  "hardcoded-color": "warning", "detached-instance": "warning", "default-name": "info", "off-grid": "info", "empty-frame": "info", "hidden-layer": "info", "unlinked-style": "warning", "deprecated": "warning",
  "font-not-allowed": "warning", "foreign-component": "warning", "pattern": "warning", "frame-overlap": "warning", "stale-binding": "warning",
};

const DEFAULT_NAME = /^(frame|group|rectangle|ellipse|vector|line|polygon|star|text|auto layout|section|component|union|subtract|intersect|exclude|image|slice)\s*\d*$/i;

const hex = (c: Color) => colorToCss({ ...c, a: 1 });
const isColor = (v: unknown): v is Color => !!v && typeof v === "object" && "r" in v && "g" in v && "b" in v;

function matcher(list: string[] | undefined): (name: string) => boolean {
  const res = (list ?? []).map((s) => (s.length > 2 && s.startsWith("/") && s.endsWith("/") ? new RegExp(s.slice(1, -1), "i") : s.toLowerCase()));
  return (name) => res.some((r) => (typeof r === "string" ? name.toLowerCase() === r : r.test(name)));
}

export interface LintContext {
  page?: string; colors?: Map<string, { id: string; name: string }[]>; componentNames?: Map<string, Node[]>; styles?: StyleIndex; hasColorVars?: boolean;
  /** oberste Ebenen je Seite in Ebenenreihenfolge (für frame-overlap; fehlt = aus dem Dokument gesucht) */
  topLevel?: Map<NodeId, Node[]>;
  /** frame-overlap je Paar nur einmal melden: an der vorderen Ebene (ganze Datei); sonst an beiden */
  overlapOnce?: boolean;
  /**
   * Instanzen je Komponente bzw. Set in der ganzen Datei (Varianten zählen beim Set mit). Fehlt = aus dem Dokument
   * gezählt; seitenweise geöffnete große Dateien bekommen die Zahlen vom Server (docs/19, Phase 2.5).
   */
  instanceCounts?: ReadonlyMap<NodeId, number>;
  /** Standard-Modes je Collection (stale-binding; fehlt = aus dem Dokument) */
  modes?: Record<string, string>;
}

/** Kindindex je Knotentabelle (stale-binding an Instanzen mit Override-Bindungen; nur bei Bedarf gebildet) */
const childrenCache = new WeakMap<MoqliDocument, Map<NodeId, Node[]>>();
function childrenOf(doc: MoqliDocument): Map<NodeId, Node[]> {
  let c = childrenCache.get(doc);
  if (!c) { c = buildChildIndex(doc); childrenCache.set(doc, c); }
  return c;
}

const noVar = (x: unknown) => JSON.stringify(x ?? null, (k, v) => (k === "variable" ? undefined : v));
const byName = (a: Style, b: Style) => a.name.localeCompare(b.name);
/** Einzelne sichtbare Volltonfarbe als Schlüssel (Farbe, Deckkraft, Alpha) */
const paintKey = (list: Paint[] | undefined) => (list?.length === 1 && list[0]!.type === "solid" && list[0]!.visible ? `${hex(list[0]!.color)}/${Math.round(list[0]!.opacity * 100)}/${Math.round((list[0]!.color.a ?? 1) * 100)}` : undefined);

/** Stile nach ihren Werten: erspart je Knoten den Vergleich mit allen Stilen */
interface StyleIndex { paint: Map<string, Style>; effect: Map<string, Style>; paintKey: Map<string, Style>; text: Style[] }
const styleIndexCache = new WeakMap<object, StyleIndex>();
function styleIndex(doc: MoqliDocument): StyleIndex {
  const key = doc.styles;
  const hit = key && styleIndexCache.get(key);
  if (hit) return hit;
  const idx: StyleIndex = { paint: new Map(), effect: new Map(), paintKey: new Map(), text: [] };
  // nach Namen sortiert: der erste passende Stil gewinnt wie beim Vergleich mit allen
  for (const st of Object.values(doc.styles ?? {}).sort(byName)) {
    if (st.type === "paint") {
      const k = noVar(st.paints);
      if (!idx.paint.has(k)) idx.paint.set(k, st);
      const pk = paintKey(st.paints);
      if (pk && !idx.paintKey.has(pk)) idx.paintKey.set(pk, st);
    } else if (st.type === "effect") { const k = noVar(st.effects); if (!idx.effect.has(k)) idx.effect.set(k, st); }
    else if (st.type === "text") idx.text.push(st);
  }
  if (key) styleIndexCache.set(key, idx);
  return idx;
}

/** Farbwert → Variablen (Standard-Mode, Aliase aufgelöst), um feste Werte einem Token zuzuordnen. */
const colorIndexCache = new WeakMap<object, { collections: object; idx: Map<string, { id: string; name: string }[]> }>();
function colorIndex(doc: MoqliDocument): Map<string, { id: string; name: string }[]> {
  const cached = colorIndexCache.get(doc.variables);
  if (cached && cached.collections === doc.variableCollections) return cached.idx;
  const idx = new Map<string, { id: string; name: string }[]>();
  for (const v of Object.values(doc.variables)) {
    if (v.type !== "color") continue;
    let cur = v, val: unknown;
    for (let i = 0; i < 16; i++) {
      const c = doc.variableCollections[cur.collectionId];
      val = cur.valuesByMode[c?.defaultModeId ?? c?.modes[0]?.id ?? Object.keys(cur.valuesByMode)[0] ?? ""];
      if (val && typeof val === "object" && "alias" in val) { const t = doc.variables[String((val as { alias: unknown }).alias)]; if (!t) break; cur = t; continue; }
      break;
    }
    if (!isColor(val) || (val.a ?? 1) < 1) continue;
    const k = hex(val);
    idx.set(k, [...(idx.get(k) ?? []), { id: v.id, name: v.name }]);
  }
  colorIndexCache.set(doc.variables, { collections: doc.variableCollections, idx });
  return idx;
}

export function lintTree(doc: MoqliDocument, tree: ResolvedNode, config: LintConfig = {}, ctx: LintContext = {}): LintIssue[] {
  const sev = (r: LintRule) => config.rules?.[r] ?? DEFAULT_SEVERITY[r];
  const on = (r: LintRule) => sev(r) !== "off";
  const ignored = matcher(config.ignore);
  const grid = config.grid ?? 4;
  const colors = ctx.colors ?? colorIndex(doc);
  const hasColorVars = ctx.hasColorVars ?? Object.values(doc.variables).some((v) => v.type === "color");
  const components = ctx.componentNames ?? componentsByName(doc);
  const out: LintIssue[] = [];
  const add = (rule: LintRule, r: ResolvedNode, message: string, fixes?: LintFix[], severity?: LintIssue["severity"]) => out.push({ rule, severity: severity ?? sev(rule) as LintIssue["severity"], address: r.address, name: r.node.name, message, ...(ctx.page ? { page: ctx.page } : {}), ...(fixes?.length ? { fixes } : {}) });
  // Wurzel liegt direkt auf einer Seite: Prüfungen der Fläche (Überlappung, Altlasten)
  const rootRaw = tree.address.includes(";") ? undefined : doc.nodes[tree.address];
  const pageOfRoot = rootRaw?.parentId && doc.nodes[rootRaw.parentId]?.type === "page" ? doc.nodes[rootRaw.parentId] : undefined;
  const sidx = ctx.styles ?? styleIndex(doc);
  const allowedFonts = new Set((config.fonts ?? []).map((f) => f.trim().toLowerCase()).filter(Boolean));
  const fontsOk = allowedFonts.size ? (f: string) => allowedFonts.has(f.trim().toLowerCase()) : undefined;
  const libs = config.libraries?.length ? new Set(config.libraries) : undefined;

  /** Stil mit genau diesen Werten (bei Farben genügt dieselbe Farbe und Deckkraft) */
  const matchingStyle = (n: Node, kind: StyleKind): Style | undefined => {
    if (n.styleRefs?.[kind]) return undefined;
    if (kind === "text") return sidx.text.find((st) => styleMatches(n, kind, st));
    if (kind === "effect") return sidx.effect.get(noVar(n.effects));
    if (kind !== "fill" && kind !== "stroke") return undefined;
    if (kind === "stroke" && !n.stroke) return undefined;
    const ps = kind === "fill" ? n.fills : n.stroke!.paints;
    const exact = sidx.paint.get(noVar(ps));
    if (exact) return exact;
    const k = paintKey(ps);
    return k ? sidx.paintKey.get(k) : undefined;
  };

  const checkPaints = (r: ResolvedNode, paints: Paint[], what: string, target: "fill" | "stroke") => {
    const n = r.node;
    // mit Stil verknüpft: feste Werte gehören dann zum Stil und werden dort gepflegt
    if (n.styleRefs?.[target]) return;
    const style = matchingStyle(n, target);
    const scope = target === "fill" ? fillScopeOf(n) : "STROKE_COLOR";
    paints.forEach((p, index) => {
      if (p.type !== "solid" || !p.visible || p.variable) return;
      const vars = (colors.get(hex(p.color)) ?? []).filter((v) => { const full = doc.variables[v.id]; return !full || variableInScope(full, scope); });
      const fixes: LintFix[] = [];
      if (style && paints.length === 1) fixes.push({ kind: "apply-style", styleKind: target, styleId: style.id, label: `Stil „${style.name}“ anwenden` });
      for (const v of vars.slice(0, 3)) fixes.push({ kind: "bind-variable", target, index, variableId: v.id, label: `An „${v.name}“ binden` });
      if (vars.length) add("hardcoded-color", r, `${what} ${hex(p.color)} ohne Variable – entspricht ${vars.slice(0, 2).map((v) => v.name).join(", ")}${vars.length > 2 ? " …" : ""}`, fixes);
      else if (hasColorVars) add("hardcoded-color", r, `${what} ${hex(p.color)} ohne Variable und ohne passendes Token`, fixes);
      else if (style && paints.length === 1 && on("unlinked-style")) add("unlinked-style", r, `${what} entspricht dem Stil „${style.name}“, ist aber nicht verknüpft`, fixes);
    });
  };

  const walk = (r: ResolvedNode, inComponent: boolean) => {
    const n: Node = r.node;
    // Innenleben von Instanzen gehört der Komponente und wird dort geprüft
    if (r.address.includes(";") || ignored(n.name)) return;
    const comp = inComponent || n.type === "component" || n.type === "component-set" || n.type === "instance";
    if (!n.visible) {
      if (r === tree && pageOfRoot) {
        // oberste Ebene: Altlast auf der Fläche, gleich welcher Art – auch Komponenten und Instanzen
        if (on("hidden-layer")) {
          const used = n.type === "component" || n.type === "component-set" ? (ctx.instanceCounts ? ctx.instanceCounts.get(n.id) ?? 0 : instancesOf(doc, n)) : 0;
          add("hidden-layer", r, used
            ? `Ausgeblendet auf oberster Ebene – Komponente mit ${used} Instanz${used === 1 ? "" : "en"}: einblenden und an ihren Platz legen oder Instanzen vorher ersetzen; nicht ausgeblendet liegen lassen`
            : "Ausgeblendet auf oberster Ebene (Altlast) – löschen statt ausblenden", used ? undefined : [{ kind: "delete", label: "Löschen" }],
          config.rules?.["hidden-layer"] ? undefined : "warning");
        }
        return;
      }
      if (on("hidden-layer") && !comp) add("hidden-layer", r, "Ausgeblendete Ebene – löschen oder in eine Variante verschieben", [{ kind: "delete", label: "Löschen" }]);
      return;
    }
    if (on("missing-component") && n.type === "instance" && n.component && !doc.nodes[n.component.componentId]) {
      // Kopie aus einer Bibliothek (ID „L<Kennung>~…“): Name der Bibliothek, wenn die Datei andere Kopien daraus hat
      const lib = /^L[0-9a-f]{8}~/.exec(n.component.componentId)?.[0];
      const from = lib ? Object.values(doc.nodes).find((x) => x.library && x.id.startsWith(lib))?.library : undefined;
      const libName = from && Object.values(doc.nodes).find((x) => x.id === `${lib}page`)?.name.replace(/^Bibliothek: /, "");
      add("missing-component", r, lib
        ? `Komponente aus der Bibliothek${libName ? ` „${libName}“` : ""} fehlt in der Datei – die Instanz zeigt nur ihre eigene Füllung, ohne Inhalt. Bibliothek aktualisieren (update_library${from ? ` ${from.id}` : ""}) holt sie nach`
        : "Komponente fehlt in der Datei – die Instanz zeigt nur ihre eigene Füllung, ohne Inhalt. Bibliothek einbinden oder Instanz ersetzen");
    }
    if (on("deprecated")) {
      const hint = (d: { note?: string; replacement?: string }, name: (id: string) => string | undefined) => {
        const rep = d.replacement ? name(d.replacement) : undefined;
        return `${d.note ? ` – ${d.note}` : ""}${rep ? ` · Ersatz: „${rep}“` : ""}`;
      };
      const d = n.type === "instance" && n.component ? componentDeprecation(doc, n.component.componentId) : undefined;
      if (d) add("deprecated", r, `Veraltete Komponente „${d.holder.name}“${hint(d.deprecated, (id) => doc.nodes[id]?.name)}`);
      const vars = new Set<string>();
      for (const p of [...n.fills, ...(n.stroke?.paints ?? [])]) if (p.type === "solid" && p.variable) vars.add(p.variable.variableId);
      for (const id of Object.values(n.bindings ?? {})) if (id) vars.add(id);
      for (const id of vars) { const v = doc.variables[id]; if (v?.deprecated) add("deprecated", r, `Veraltete Variable „${v.name}“${hint(v.deprecated, (x) => doc.variables[x]?.name)}`); }
      for (const id of Object.values(n.styleRefs ?? {})) { const st = id ? doc.styles?.[id] : undefined; if (st?.deprecated) add("deprecated", r, `Veralteter Stil „${st.name}“${hint(st.deprecated, (x) => doc.styles?.[x]?.name)}`); }
    }
    if (on("stale-binding")) {
      const raw = doc.nodes[r.address];
      const stale = raw ? staleBindingVariables(doc, raw, ctx.modes, () => childrenOf(doc)) : [];
      if (stale.length) {
        const names = stale.map((id) => `„${doc.variables[id]?.name ?? id}“`);
        add("stale-binding", r, `Gebundener Wert passt nicht zur Variable ${names.slice(0, 3).join(", ")}${names.length > 3 ? " …" : ""} (älterer Stand) – mit der Variable abgleichen`, [{ kind: "sync-bindings", label: "Mit den Variablen abgleichen" }]);
      }
    }
    if (fontsOk && on("font-not-allowed") && n.type === "text" && n.text) {
      const used = new Set([n.text.style.fontFamily, ...(n.text.runs ?? []).map((x) => x.style?.fontFamily).filter((f): f is string => !!f)]);
      const bad = [...used].filter((f) => !fontsOk(f));
      if (bad.length) add("font-not-allowed", r, `Schrift ${bad.map((f) => `„${f}“`).join(", ")} ist im Regelwerk nicht erlaubt – erlaubt: ${config.fonts!.join(", ")}`);
    }
    if (libs && on("foreign-component") && n.type === "instance" && n.component) {
      const c = doc.nodes[n.component.componentId];
      const holder = c?.parentId && doc.nodes[c.parentId]?.type === "component-set" ? doc.nodes[c.parentId]! : c;
      const lib = holder?.library ?? c?.library;
      if (holder && !(lib && libs.has(lib.id)) && !(!lib && config.isLibrary)) {
        // gleichnamige Komponente aus dem Designset, bei Varianten möglichst dieselbe Variante
        const cands = (components.get(holder.name.trim().toLowerCase()) ?? []).filter((x) => { const xs = x.parentId && doc.nodes[x.parentId]?.type === "component-set" ? doc.nodes[x.parentId]! : x; const l = xs.library ?? x.library; return !!l && libs.has(l.id); });
        const alt = cands.find((x) => x.name === c!.name) ?? cands[0];
        add("foreign-component", r, lib ? `Komponente „${holder.name}“ stammt aus „${lib.name ?? "einer Bibliothek"}“, die nicht zum Designset gehört` : `Lokale Komponente „${holder.name}“ – das Regelwerk verlangt Komponenten aus dem Designset`,
          alt ? [{ kind: "replace-with-instance", componentId: alt.id, label: "Durch die Komponente aus dem Designset ersetzen" }] : undefined);
      }
    }
    if (on("hardcoded-color") && n.type !== "instance") {
      checkPaints(r, n.fills, n.type === "text" ? "Textfarbe" : "Füllung", "fill");
      // gestrichelter Rahmen eines Komponentensets (Figma: #9747FF) ist Arbeitsfläche, kein Bestandteil des Designs
      if (n.stroke && n.type !== "component-set") checkPaints(r, n.stroke.paints, "Kontur", "stroke");
    }
    if (on("unlinked-style") && n.type !== "instance") {
      for (const kind of ["text", "effect"] as const) {
        if (kind === "text" ? !n.text : !n.effects.some((e) => e.visible)) continue;
        const st = matchingStyle(n, kind);
        if (st) add("unlinked-style", r, `${kind === "text" ? "Schrift" : "Effekte"} entsprechen dem Stil „${st.name}“, sind aber nicht verknüpft`, [{ kind: "apply-style", styleKind: kind, styleId: st.id, label: `Stil „${st.name}“ anwenden` }]);
      }
    }
    if (on("default-name") && (n.type === "frame" || n.type === "group" || n.type === "component" || n.type === "section") && DEFAULT_NAME.test(n.name.trim())) {
      const name = suggestName(r);
      add("default-name", r, `Standardname „${n.name}“ – sprechender Name hilft Code, Agenten und Suche`, name ? [{ kind: "rename", name, label: `In „${name}“ umbenennen` }] : undefined);
    }
    // Gleicher Name und ähnliche Größe (±25 %) wie eine Komponente bzw. eine ihrer Varianten
    if (on("detached-instance") && n.type === "frame" && !DEFAULT_NAME.test(n.name.trim())) {
      const similar = (components.get(n.name.trim().toLowerCase()) ?? []).filter((c) => Math.abs(c.size.x - n.size.x) <= c.size.x * 0.25 && Math.abs(c.size.y - n.size.y) <= c.size.y * 0.25);
      if (similar.length) {
        const best = similar.sort((a, b) => Math.abs(a.size.x - n.size.x) + Math.abs(a.size.y - n.size.y) - (Math.abs(b.size.x - n.size.x) + Math.abs(b.size.y - n.size.y)))[0]!;
        add("detached-instance", r, `Frame heißt wie die Komponente „${n.name}“, ist aber keine Instanz – vermutlich getrennt (detached)`, [{ kind: "replace-with-instance", componentId: best.id, label: `Durch Instanz von „${best.name}“ ersetzen` }]);
      }
    }
    const al = n.autoLayout;
    // Abstände einer Instanz stammen aus ihrer Komponente und werden dort gemeldet
    if (on("off-grid") && al && grid > 0 && n.type !== "instance") {
      const vals = [al.primaryAlign === "space-between" ? 0 : al.spacing, al.padding.top, al.padding.right, al.padding.bottom, al.padding.left];
      const bad = [...new Set(vals.filter((v) => Math.abs(v / grid - Math.round(v / grid)) > 0.01).map((v) => Math.round(v * 100) / 100))];
      const snap = (v: number) => Math.round(v / grid) * grid;
      const fixed: AutoLayout = { ...al, spacing: snap(al.spacing), padding: { top: snap(al.padding.top), right: snap(al.padding.right), bottom: snap(al.padding.bottom), left: snap(al.padding.left) } };
      if (bad.length) add("off-grid", r, `Abstände ${bad.join(", ")} px liegen nicht im ${grid}-px-Raster`, [{ kind: "snap-grid", autoLayout: fixed, label: `Auf ${grid}-px-Raster runden` }]);
    }
    if (on("empty-frame") && n.type === "frame" && r.children.length === 0 && !n.fills.some((f) => f.visible) && !n.stroke?.paints.some((p) => p.visible) && !n.effects.some((e) => e.visible)) {
      add("empty-frame", r, "Leerer Frame ohne Füllung, Kontur oder Inhalt", [{ kind: "delete", label: "Löschen" }]);
    }
    for (const c of r.children) walk(c, comp);
  };
  walk(tree, false);
  if (pageOfRoot && rootRaw && on("frame-overlap") && rootRaw.visible && OVERLAP_TYPES.has(rootRaw.type) && !ignored(rootRaw.name)) {
    const list = ctx.topLevel?.get(pageOfRoot.id) ?? Object.values(doc.nodes).filter((x) => x.parentId === pageOfRoot.id).sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
    const mine = canvasOverlapsOf(list, rootRaw.id).filter((o) => o.above.id === rootRaw.id || !ctx.overlapOnce);
    if (mine.length) {
      const obstacles = list.filter((x) => x.id !== rootRaw.id && x.type !== "slice").map(canvasBox);
      const box = canvasBox(rootRaw);
      const right = transformAt(rootRaw, freeSpotRight(obstacles, { x: box.w, y: box.h }, { y: box.y }));
      const below = transformAt(rootRaw, freeSpotBelow(obstacles, box.x));
      const fixes: LintFix[] = [
        { kind: "move", x: Math.round(right[4]), y: Math.round(right[5]), label: "Rechts daneben auf freien Platz verschieben" },
        { kind: "move", x: Math.round(below[4]), y: Math.round(below[5]), label: "Unter alles verschieben" },
      ];
      for (const o of mine) {
        const partner = o.above.id === rootRaw.id ? o.below : o.above;
        if (ignored(partner.name)) continue;
        add("frame-overlap", tree, `Überlappt „${partner.name}“ auf oberster Ebene um ${o.w} × ${o.h} px – auf freien Platz verschieben, in eine eigene Section legen oder Größe begrenzen`, fixes);
      }
    }
  }
  if (config.patterns?.length && on("pattern")) {
    for (const i of checkPatterns(doc, tree, config.patterns)) if (!ignored(i.node.name)) out.push({ rule: "pattern", severity: sev("pattern") as LintIssue["severity"], address: i.address, name: i.node.name, message: i.message, ...(ctx.page ? { page: ctx.page } : {}) });
  }
  return out;
}

/** Name aus dem Inhalt: erster Text, sonst die Rolle aus dem Auto Layout */
function suggestName(r: ResolvedNode): string | undefined {
  const texts: string[] = [];
  const walk = (x: ResolvedNode, depth: number) => {
    if (texts.length || depth > 4) return;
    const t = x.node.text?.characters.trim();
    if (x.node.type === "text" && t) { texts.push(t); return; }
    for (const c of x.children) walk(c, depth + 1);
  };
  walk(r, 0);
  const t = texts[0]?.replace(/\s+/g, " ");
  if (t) return t.length > 32 ? `${t.slice(0, 30).trimEnd()} …` : t;
  const al = r.node.autoLayout;
  if (al) return al.direction === "horizontal" ? "Zeile" : "Spalte";
  return undefined;
}

/** Änderungen für einen Korrekturvorschlag (auf den Knoten `nodeId` im unaufgelösten Dokument) */
export function lintFixPatch(doc: MoqliDocument, nodeId: NodeId, fix: LintFix, newId: () => string): { update: Record<NodeId, Partial<Node>>; remove: NodeId[]; insert: Node[] } | undefined {
  const n = doc.nodes[nodeId];
  if (!n) return undefined;
  const one = (p: Partial<Node>) => ({ update: { [nodeId]: p }, remove: [], insert: [] });
  switch (fix.kind) {
    case "bind-variable": {
      const c = resolveVariableValue(doc, fix.variableId);
      if (!c || typeof c !== "object" || !("r" in c)) return undefined;
      const bind = (ps: Paint[]) => ps.map((p, i) => (i === fix.index && p.type === "solid" ? { ...p, color: c as Color, variable: { variableId: fix.variableId } } : p));
      return fix.target === "fill" ? one({ fills: bind(n.fills) }) : n.stroke ? one({ stroke: { ...n.stroke, paints: bind(n.stroke.paints) } }) : undefined;
    }
    case "apply-style": { const p = applyStyle(doc, nodeId, fix.styleKind, fix.styleId); return p ? one(p) : undefined; }
    case "rename": return one({ name: fix.name });
    case "snap-grid": return one({ autoLayout: fix.autoLayout });
    case "delete": return { update: {}, remove: [nodeId], insert: [] };
    case "move": { const t = n.transform; return one({ transform: [t[0], t[1], t[2], t[3], fix.x, fix.y] }); }
    case "sync-bindings": { const p = syncBindingPatch(doc, n); return p ? one(p) : undefined; }
    case "replace-with-instance": {
      const comp = doc.nodes[fix.componentId];
      if (!comp || comp.type !== "component") return undefined;
      // Instanz: nur die Komponente tauschen, Overrides und Lage bleiben
      if (n.type === "instance" && n.component) return one({ component: { ...n.component, componentId: comp.id } });
      const inst: Node = {
        id: newId(), type: "instance", name: n.name, parentId: n.parentId, position: n.position, visible: n.visible, locked: n.locked,
        opacity: n.opacity, blendMode: "pass-through", transform: n.transform, size: { ...comp.size }, fills: [], effects: [], clipsContent: comp.clipsContent, isMask: false,
        component: { componentId: comp.id, overrides: [] },
        ...(n.layoutChild ? { layoutChild: n.layoutChild } : {}),
      };
      return { update: {}, remove: [nodeId], insert: [inst] };
    }
  }
}

/** Einmal je Dokument vorberechnen und an lintTree übergeben, wenn viele Teilbäume geprüft werden (große Seiten) */
export function lintContext(doc: MoqliDocument): LintContext {
  return { colors: colorIndex(doc), componentNames: componentsByName(doc), styles: styleIndex(doc), hasColorVars: Object.values(doc.variables).some((v) => v.type === "color"), topLevel: topLevelIndex(doc), modes: defaultModes(doc) };
}

/** Oberste Ebenen je Seite in Ebenenreihenfolge */
function topLevelIndex(doc: MoqliDocument): Map<NodeId, Node[]> {
  const out = new Map<NodeId, Node[]>();
  for (const n of Object.values(doc.nodes)) {
    if (!n.parentId || doc.nodes[n.parentId]?.type !== "page") continue;
    const l = out.get(n.parentId);
    if (l) l.push(n); else out.set(n.parentId, [n]);
  }
  for (const l of out.values()) l.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
  return out;
}

/** Instanzen einer Komponente bzw. der Varianten eines Sets in der Datei */
function instancesOf(doc: MoqliDocument, comp: Node): number {
  const ids = new Set([comp.id]);
  if (comp.type === "component-set") for (const x of Object.values(doc.nodes)) if (x.parentId === comp.id) ids.add(x.id);
  let count = 0;
  for (const x of Object.values(doc.nodes)) if (x.type === "instance" && x.component && ids.has(x.component.componentId)) count++;
  return count;
}

/** Komponenten nach Namen; bei Komponentensätzen zählen die Varianten unter dem Namen des Satzes. */

/**
 * Komponenten nach Namen, je Dokumentstand gemerkt und über Änderungen hinweg wiederverwendet, die an Komponenten und
 * Sets nichts an Name, Lage im Baum, Größe oder Bibliothek ändern (Einträge nur über diese Felder lesen). Früher je
 * Prüfung alle Knoten der Datei (Inspektor: bei jeder Änderung).
 */
const componentNameCache = new WeakMap<MoqliDocument, Map<string, Node[]>>();
const componentSignature = (n: Node | undefined) => (n && (n.type === "component" || n.type === "component-set") ? JSON.stringify([n.type, n.name, n.parentId, n.size, n.library]) : "");
function componentsByName(doc: MoqliDocument): Map<string, Node[]> {
  return derivedValue(componentNameCache, doc, (d) => componentNameIndex(Object.values(d.nodes), (id) => d.nodes[id]), { relevant: (a, b) => componentSignature(a) !== componentSignature(b) });
}

/**
 * Komponenten nach Namen aus einer Knotenliste (auch schmale Einträge vom Server, wenn der Browser nur geladene Seiten
 * kennt – `componentNames` im LintContext); `byId` findet das Set einer Variante.
 */
export function componentNameIndex(nodes: Iterable<Pick<Node, "id" | "type" | "name" | "parentId">>, byId: (id: NodeId) => Pick<Node, "type" | "name"> | undefined): Map<string, Node[]> {
  const m = new Map<string, Node[]>();
  for (const n of nodes) {
    if (n.type !== "component") continue;
    const set = n.parentId ? byId(n.parentId) : undefined;
    const k = (set?.type === "component-set" ? set.name : n.name).trim().toLowerCase();
    m.set(k, [...(m.get(k) ?? []), n as Node]);
  }
  // je Name nach ID: Vorschläge bei Gleichstand hängen so nicht von der Reihenfolge der Knoten ab (ganzes Dokument,
  // Seitenpaket plus Katalog, Index – docs/19, Strang V)
  for (const l of m.values()) l.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return m;
}

export interface LintSummary { errors: number; warnings: number; infos: number; byRule: Partial<Record<LintRule, number>> }

export function summarizeLint(issues: LintIssue[]): LintSummary {
  const byRule: Partial<Record<LintRule, number>> = {};
  for (const i of issues) byRule[i.rule] = (byRule[i.rule] ?? 0) + 1;
  return { errors: issues.filter((i) => i.severity === "error").length, warnings: issues.filter((i) => i.severity === "warning").length, infos: issues.filter((i) => i.severity === "info").length, byRule };
}

/** Ganze Datei (alle sichtbaren Seiten außer internen) prüfen. */
export function lintDocument(doc: MoqliDocument, resolveTop: (id: string) => ResolvedNode | undefined, pages: { id: string; name: string }[], config: LintConfig = {}): LintIssue[] {
  const pre = lintContext(doc);
  const out: LintIssue[] = [];
  for (const p of pages) {
    for (const n of pre.topLevel!.get(p.id) ?? []) {
      const t = resolveTop(n.id);
      if (t) out.push(...lintTree(doc, t, config, { ...pre, page: p.name, overlapOnce: true }));
    }
  }
  return out;
}
