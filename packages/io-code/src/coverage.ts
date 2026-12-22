/**
 * Abdeckung des Designsets (docs/14): wie weit eine Datei auf dem Unternehmensdesignset aufbaut.
 *
 *  - Komponenten: Anteil der Instanzen aus den Designset-Bibliotheken (ohne Regelwerk: aus irgendeiner Bibliothek)
 *  - Farben: Anteil sichtbarer Volltonfarben, die an Variablen oder Stile gebunden sind
 *  - Typografie: Anteil der Texte mit Textstil
 *
 * Gezählt wird nur, was Gestaltende selbst setzen: auf sichtbaren Seiten, außerhalb von Instanzen und außerhalb der
 * Komponenten-Definitionen (die gehören dem Designset bzw. der Bibliothek).
 *
 * Dazu die Token-Hygiene (`tokens`): Variablen, die im Code denselben CSS-Namen bekommen (etwa durch kopierte
 * Code-Syntax wie „Size/320“ → `--global-size-280`), und Collections mit gleichem oder von Leerzeichen umgebenem
 * Namen. Beides zählt nicht in den Gesamtwert, führt aber im Token-Export zu überschriebenen bzw. verwechselten Werten.
 */
import type { MoqliDocument, Node, Variable } from "@moqli/model";
import { variableCssName } from "./index.ts";

export interface CoverageMetric { total: number; ok: number; /** 0–100, ohne Bezugsgröße null */ percent: number | null }
export interface DesignCoverage {
  components: CoverageMetric & { local: number; foreign: number; /** häufigste Komponenten außerhalb des Designsets */ topForeign: { name: string; count: number }[] };
  colors: CoverageMetric;
  typography: CoverageMetric;
  /** Gesamtwert: Mittel der vorhandenen Kennzahlen */
  score: number | null;
  tokens: TokenHygiene;
}

export interface TokenCollision {
  /** CSS-Name, den mehrere Variablen bekommen */
  cssVar: string;
  /** „Collection/Name“ der beteiligten Variablen */
  names: string[];
  /** alle mit demselben Wert im Standard-Mode (nur doppelt, nicht falsch) */
  sameValue: boolean;
}
export interface TokenHygiene {
  variables: number;
  /** höchstens 20, die mit verschiedenen Werten zuerst */
  collisions: TokenCollision[];
  collisionCount: number;
  /** Collections mit doppeltem Namen bzw. Leerzeichen am Rand */
  collectionNames: { name: string; problem: "duplicate" | "whitespace" }[];
}

/**
 * Doppelte CSS-Namen und unklare Collection-Namen der eigenen Variablen einer Datei (Kopien aus Bibliotheken prüft
 * deren Datei – sonst meldete jede Datei die Befunde ihres Designsets)
 */
export function tokenHygiene(doc: Pick<MoqliDocument, "variables" | "variableCollections">): TokenHygiene {
  const cols = Object.values(doc.variableCollections).filter((c) => !c.library && !c.sourceLibrary);
  const own = new Set(cols.map((c) => c.id));
  const vars = Object.values(doc.variables).filter((v) => !v.library && !v.sourceLibrary && own.has(v.collectionId));
  const colName = (v: Variable) => doc.variableCollections[v.collectionId]?.name ?? "";
  const defaultValue = (v: Variable) => {
    const c = doc.variableCollections[v.collectionId];
    return JSON.stringify(v.valuesByMode[c?.defaultModeId ?? c?.modes[0]?.id ?? ""] ?? Object.values(v.valuesByMode)[0] ?? null);
  };
  const byCss = new Map<string, Variable[]>();
  for (const v of vars) { const k = variableCssName(v); byCss.set(k, [...(byCss.get(k) ?? []), v]); }
  const all: TokenCollision[] = [];
  for (const [cssVar, list] of byCss) {
    if (list.length < 2) continue;
    all.push({ cssVar, names: list.map((v) => `${colName(v)}/${v.name}`).sort(), sameValue: new Set(list.map(defaultValue)).size === 1 });
  }
  all.sort((a, b) => Number(a.sameValue) - Number(b.sameValue) || a.cssVar.localeCompare(b.cssVar));
  const collectionNames: TokenHygiene["collectionNames"] = [];
  const seen = new Map<string, number>();
  for (const c of cols) {
    const k = c.name.trim().toLowerCase();
    seen.set(k, (seen.get(k) ?? 0) + 1);
    if (c.name !== c.name.trim()) collectionNames.push({ name: c.name, problem: "whitespace" });
  }
  for (const c of cols) {
    if ((seen.get(c.name.trim().toLowerCase()) ?? 0) > 1 && !collectionNames.some((x) => x.name === c.name && x.problem === "duplicate")) collectionNames.push({ name: c.name, problem: "duplicate" });
  }
  return { variables: vars.length, collisions: all.slice(0, 20), collisionCount: all.length, collectionNames };
}

const metric = (total: number, ok: number): CoverageMetric => ({ total, ok, percent: total ? Math.round((ok / total) * 1000) / 10 : null });

export function designCoverage(doc: MoqliDocument, opts: { libraries?: string[]; pages?: string[]; /** nur dieser Teilbaum (z. B. ein Frame) */ root?: string } = {}): DesignCoverage {
  const children = new Map<string, Node[]>();
  for (const n of Object.values(doc.nodes)) if (n.parentId) (children.get(n.parentId) ?? children.set(n.parentId, []).get(n.parentId)!).push(n);
  const pages = (children.get(doc.rootId) ?? []).filter((p) => p.type === "page" && !p.internal && (!opts.pages || opts.pages.includes(p.id)));
  const roots: Node[] = [];
  if (opts.root) { const r = doc.nodes[opts.root]; if (r) roots.push(r); }
  else for (const p of pages) roots.push(...(children.get(p.id) ?? []));
  return coverageOf(doc, coverageTally(roots, (id) => children.get(id)), opts);
}

/** Zählung ohne Komponenten nachzuschlagen – je Seite möglich (große Dateien, Server Strang AK) */
export interface CoverageTally {
  paints: number; paintsOk: number; texts: number; textsOk: number;
  /** Instanzen in Durchlaufreihenfolge: Komponente und eigener Name */
  instances: { componentId?: string; name: string }[];
}

/** Sichtbare Ebenen unter `roots` zählen (außerhalb von Instanzen und Komponenten-Definitionen) */
export function coverageTally(roots: Node[], childrenOf: (id: string) => Node[] | undefined): CoverageTally {
  const t: CoverageTally = { paints: 0, paintsOk: 0, texts: 0, textsOk: 0, instances: [] };
  const walk = (n: Node) => {
    if (!n.visible) return;
    if (n.type === "component" || n.type === "component-set") return;
    if (n.type === "instance") {
      t.instances.push({ ...(n.component ? { componentId: n.component.componentId } : {}), name: n.name });
      return; // Innenleben gehört der Komponente
    }
    const fillBound = !!n.styleRefs?.fill, strokeBound = !!n.styleRefs?.stroke;
    for (const p of n.fills) if (p.type === "solid" && p.visible) { t.paints++; if (p.variable || fillBound) t.paintsOk++; }
    for (const p of n.stroke?.paints ?? []) if (p.type === "solid" && p.visible) { t.paints++; if (p.variable || strokeBound) t.paintsOk++; }
    if (n.type === "text") { t.texts++; if (n.styleRefs?.text) t.textsOk++; }
    for (const c of childrenOf(n.id) ?? []) walk(c);
  };
  for (const r of roots) walk(r);
  return t;
}

/** Kennzahlen aus einer Zählung; `doc` braucht nur Komponenten, Sets (Bibliotheksherkunft) und Variablen */
export function coverageOf(doc: MoqliDocument, t: CoverageTally, opts: { libraries?: string[] } = {}): DesignCoverage {
  const libs = opts.libraries?.length ? new Set(opts.libraries) : undefined;
  let instOk = 0, local = 0, foreign = 0;
  const foreignNames = new Map<string, number>();
  for (const i of t.instances) {
    const c = i.componentId ? doc.nodes[i.componentId] : undefined;
    const holder = c?.parentId && doc.nodes[c.parentId]?.type === "component-set" ? doc.nodes[c.parentId]! : c;
    const lib = holder?.library ?? c?.library;
    if (lib && (!libs || libs.has(lib.id))) instOk++;
    else {
      if (lib) foreign++; else local++;
      const name = holder?.name ?? i.name;
      foreignNames.set(name, (foreignNames.get(name) ?? 0) + 1);
    }
  }
  const components = { ...metric(t.instances.length, instOk), local, foreign, topForeign: [...foreignNames].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, count]) => ({ name, count })) };
  const colors = metric(t.paints, t.paintsOk), typography = metric(t.texts, t.textsOk);
  const parts = [components.percent, colors.percent, typography.percent].filter((x): x is number => x !== null);
  return { components, colors, typography, score: parts.length ? Math.round(parts.reduce((a, b) => a + b, 0) / parts.length) : null, tokens: tokenHygiene(doc) };
}
