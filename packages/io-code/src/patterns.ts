/**
 * Pattern-Regeln (Regelwerk, M1): was die Doku-Frames eines Designsets als Do/Don't zeigen, maschinenlesbar.
 *
 *  - allowedChildren  nur diese Komponenten im Inhalt (Slots) einer Instanz, z. B. Dialog: Button, Text field
 *  - noNesting        nicht in sich selbst (auch nicht über Umwege), z. B. keine Card in einer Card
 *  - inside           nur innerhalb dieser Komponenten bzw. benannten Rahmen, z. B. Tab nur in Tab list
 *  - notInside        nie innerhalb dieser, z. B. kein Dialog in einer Card
 *  - maxPerScreen     höchstens so oft je Bildschirm, z. B. Button[Style=Primary] einmal
 *
 * Komponenten werden über ihren Namen angesprochen (ohne Groß-/Kleinschreibung, auch nur der letzte Teil nach „/“),
 * Varianten in eckigen Klammern: „Button[Style=Primary]“.
 */
import type { MoqliDocument, Node, ResolvedNode } from "@moqli/model";

export interface PatternRule {
  /** Komponente, für die die Regel gilt (Name, optional mit Varianten in eckigen Klammern) */
  component: string;
  allowedChildren?: string[];
  noNesting?: boolean;
  inside?: string[];
  notInside?: string[];
  maxPerScreen?: number;
  /** Begründung bzw. Do/Don't in einem Satz (erscheint im Befund und für Agenten) */
  note?: string;
}

export interface PatternIssue { rule: PatternRule; address: string; node: Node; message: string }

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

interface Matcher { name: string; props: [string, string][] }
/** „Button[Style=Primary, Size=L]“ → Name und Varianten */
export function parsePatternRef(ref: string): Matcher {
  const m = /^(.*?)\s*\[(.*)\]\s*$/.exec(ref);
  const name = norm(m ? m[1]! : ref);
  const props = m ? m[2]!.split(",").map((p) => p.split("=")).filter((x) => x.length === 2).map(([k, v]) => [norm(k!), norm(v!)] as [string, string]) : [];
  return { name, props };
}

/** Name (Set bzw. Komponente) und Varianten einer Instanz */
function identity(doc: MoqliDocument, n: Node): { name: string; props: Map<string, string> } | undefined {
  if (n.type !== "instance" || !n.component) return undefined;
  const c = doc.nodes[n.component.componentId];
  if (!c) return undefined;
  const set = c.parentId && doc.nodes[c.parentId]?.type === "component-set" ? doc.nodes[c.parentId]! : undefined;
  const props = new Map<string, string>();
  if (set) for (const part of c.name.split(",")) { const i = part.indexOf("="); if (i > 0) props.set(norm(part.slice(0, i)), norm(part.slice(i + 1))); }
  return { name: (set ?? c).name, props };
}

const nameMatches = (full: string, want: string) => { const f = norm(full); return f === want || norm(f.split("/").at(-1)!) === want; };

/** passt die Ebene zu einem Verweis? Instanzen über die Komponente, sonst (bei inside/notInside) über den Ebenennamen */
function matches(doc: MoqliDocument, n: Node, m: Matcher, byLayerName = false): boolean {
  const id = identity(doc, n);
  if (id) return nameMatches(id.name, m.name) && m.props.every(([k, v]) => id.props.get(k) === v);
  return byLayerName && !m.props.length && nameMatches(n.name, m.name);
}

const label = (doc: MoqliDocument, n: Node) => identity(doc, n)?.name ?? n.name;

/** Pattern-Regeln im Baum prüfen (Slot-Inhalte eingeschlossen; das Innenleben von Instanzen gehört der Komponente) */
export function checkPatterns(doc: MoqliDocument, tree: ResolvedNode, rules: PatternRule[]): PatternIssue[] {
  if (!rules.length) return [];
  const compiled = rules.map((rule) => ({
    rule, self: parsePatternRef(rule.component),
    allowed: rule.allowedChildren?.map(parsePatternRef), inside: rule.inside?.map(parsePatternRef), notInside: rule.notInside?.map(parsePatternRef),
  }));
  const out: PatternIssue[] = [];
  const counts = new Map<string, number>();
  const add = (rule: PatternRule, r: ResolvedNode, message: string) => out.push({ rule, address: r.address, node: r.node, message: rule.note ? `${message} – ${rule.note}` : message });

  /** erste echte Ebenen unterhalb (Slot-Inhalte), bei Instanzen Halt */
  const content = (r: ResolvedNode): ResolvedNode[] => {
    const found: ResolvedNode[] = [];
    const walk = (x: ResolvedNode) => {
      for (const c of x.children) {
        if (!c.node.visible) continue;
        if (c.address.includes(";")) { walk(c); continue; }
        if (c.node.type === "instance") found.push(c); else walk(c);
      }
    };
    walk(r);
    return found;
  };

  const screenOf = (stack: ResolvedNode[], r: ResolvedNode) => {
    const top = stack.find((x) => x.node.type === "frame" || x.node.type === "component" || x.node.type === "section") ?? r;
    return top.address;
  };

  const visit = (r: ResolvedNode, stack: ResolvedNode[]) => {
    const real = !r.address.includes(";");
    if (real && !r.node.visible) return;
    if (real && r.node.type === "instance") {
      for (const c of compiled) {
        if (!matches(doc, r.node, c.self)) continue;
        if (c.rule.noNesting && stack.some((a) => a.node.type === "instance" && matches(doc, a.node, c.self))) add(c.rule, r, `„${label(doc, r.node)}“ darf nicht in „${c.rule.component}“ liegen (keine Verschachtelung)`);
        if (c.inside?.length && !stack.some((a) => c.inside!.some((m) => matches(doc, a.node, m, true)))) add(c.rule, r, `„${label(doc, r.node)}“ gehört in ${c.rule.inside!.map((x) => `„${x}“`).join(" oder ")}`);
        const bad = c.notInside?.length ? stack.find((a) => c.notInside!.some((m) => matches(doc, a.node, m, true))) : undefined;
        if (bad) add(c.rule, r, `„${label(doc, r.node)}“ darf nicht in „${label(doc, bad.node)}“ liegen`);
        if (c.allowed) {
          for (const k of content(r)) {
            if (!c.allowed.some((m) => matches(doc, k.node, m))) add(c.rule, k, `„${label(doc, k.node)}“ ist in „${label(doc, r.node)}“ nicht vorgesehen – erlaubt: ${c.rule.allowedChildren!.join(", ")}`);
          }
        }
        if (c.rule.maxPerScreen !== undefined) {
          const key = `${c.rule.component}\u0000${screenOf(stack, r)}`;
          const n = (counts.get(key) ?? 0) + 1;
          counts.set(key, n);
          if (n > c.rule.maxPerScreen) add(c.rule, r, `„${c.rule.component}“ höchstens ${c.rule.maxPerScreen}× je Bildschirm (hier das ${n}.)`);
        }
      }
    }
    const next = real ? [...stack, r] : stack;
    for (const c of r.children) visit(c, next);
  };
  visit(tree, []);
  return out;
}

/** Regeln aus unbekannter Eingabe (tolerant) */
export function normalizePatterns(raw: unknown): PatternRule[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter((x) => x && x.length <= 200))].slice(0, 50) : undefined);
  const out: PatternRule[] = [];
  for (const x of raw.slice(0, 200)) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    const component = typeof r["component"] === "string" ? r["component"].trim().slice(0, 200) : "";
    if (!component) continue;
    const p: PatternRule = { component };
    const allowed = list(r["allowedChildren"]); if (allowed?.length) p.allowedChildren = allowed;
    if (r["noNesting"] === true) p.noNesting = true;
    const inside = list(r["inside"]); if (inside?.length) p.inside = inside;
    const notInside = list(r["notInside"]); if (notInside?.length) p.notInside = notInside;
    const max = r["maxPerScreen"]; if (typeof max === "number" && max >= 0 && max <= 100) p.maxPerScreen = Math.floor(max);
    if (typeof r["note"] === "string" && r["note"].trim()) p.note = r["note"].trim().slice(0, 500);
    if (Object.keys(p).length > 1) out.push(p);
  }
  return out;
}

/** Organisation und Projekt: Projektregeln ersetzen die der Organisation für dieselbe Komponente */
export function mergePatterns(org: PatternRule[] | undefined, project: PatternRule[] | undefined): PatternRule[] | undefined {
  if (!org?.length && !project?.length) return undefined;
  const own = new Set((project ?? []).map((p) => norm(p.component)));
  return [...(org ?? []).filter((p) => !own.has(norm(p.component))), ...(project ?? [])];
}

/** Regeln, die für eine Komponente (Name) gelten – auch solche für einzelne Varianten */
export function patternsFor(componentName: string, rules: PatternRule[]): PatternRule[] {
  return rules.filter((r) => nameMatches(componentName, parsePatternRef(r.component).name));
}

/** Regel als ein Satz für Agenten und Menschen */
export function describePattern(r: PatternRule): string {
  const parts: string[] = [];
  if (r.allowedChildren?.length) parts.push(`Inhalt nur: ${r.allowedChildren.join(", ")}`);
  if (r.noNesting) parts.push("nicht in sich selbst verschachteln");
  if (r.inside?.length) parts.push(`nur innerhalb von ${r.inside.join(" oder ")}`);
  if (r.notInside?.length) parts.push(`nie innerhalb von ${r.notInside.join(", ")}`);
  if (r.maxPerScreen !== undefined) parts.push(`höchstens ${r.maxPerScreen}× je Bildschirm`);
  return `${r.component}: ${parts.join("; ")}${r.note ? ` – ${r.note}` : ""}`;
}
