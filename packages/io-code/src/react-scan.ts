/**
 * React-Komponenten aus TypeScript-Quellen lesen (ohne Compiler): exportierte Funktions-, Pfeil-, `forwardRef`- und
 * `memo`-Komponenten mit ihren Props aus `interface XProps`, `type XProps = {…}` oder einem Inline-Typ.
 * Erkannt werden Union-Typen aus String-Literalen (Varianten), boolean, string, number, ReactNode/Elemente (Slots)
 * und Funktionen; Standardwerte aus der Destrukturierung. Gedacht für übliche Design-System-Komponenten – was
 * nicht passt, erscheint als `other` bzw. fehlt.
 */

export type CodePropType = "enum" | "boolean" | "string" | "number" | "node" | "function" | "other";

export interface CodeProp {
  name: string;
  type: CodePropType;
  /** Werte bei `enum` */
  values?: string[];
  optional: boolean;
  default?: string | boolean | number;
  /** Typ wie im Quelltext (gekürzt) */
  raw: string;
}

export interface CodeComponent {
  name: string;
  /** Pfad relativ zum Repo */
  path: string;
  props: CodeProp[];
}

/** Kommentare entfernen, Strings erhalten */
function stripComments(src: string): string {
  let out = "";
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!, n = src[i + 1];
    if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; out += "\n"; continue; }
    if (c === "/" && n === "*") { i += 2; while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++; i++; continue; }
    if (c === '"' || c === "'" || c === "`") {
      const q = c; out += c; i++;
      while (i < src.length && src[i] !== q) { if (src[i] === "\\") { out += src[i]; i++; } out += src[i]; i++; }
      out += q; continue;
    }
    out += c;
  }
  return out;
}

/** Ab `open` (Index einer öffnenden Klammer) bis zur passenden schließenden; liefert den Inhalt */
function balanced(src: string, open: number): { body: string; end: number } | undefined {
  const pairs: Record<string, string> = { "{": "}", "(": ")", "<": ">", "[": "]" };
  const first = src[open]!;
  if (!pairs[first]) return undefined;
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i]!;
    if (c === '"' || c === "'" || c === "`") { const q = c; i++; while (i < src.length && src[i] !== q) { if (src[i] === "\\") i++; i++; } continue; }
    if (c === "{" || c === "(" || c === "[" || (c === "<" && first === "<")) depth++;
    else if (c === "}" || c === ")" || c === "]" || (c === ">" && first === "<" && src[i - 1] !== "=")) { depth--; if (depth === 0) return { body: src.slice(open + 1, i), end: i }; }
  }
  return undefined;
}

/** Auf oberster Ebene trennen (Klammern und Strings beachten) */
function splitTop(s: string, seps: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === '"' || c === "'" || c === "`") { const q = c; let j = i + 1; while (j < s.length && s[j] !== q) { if (s[j] === "\\") j++; j++; } cur += s.slice(i, j + 1); i = j; continue; }
    if ("{([<".includes(c)) depth++;
    else if ("})]>".includes(c) && !(c === ">" && s[i - 1] === "=")) depth--;
    if (depth === 0 && seps.includes(c)) { if (cur.trim()) out.push(cur.trim()); cur = ""; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const NODE = /^(React\.)?(ReactNode|ReactElement|ReactChild|ReactFragment|ReactPortal|JSX\.Element|Element)(<.*>)?(\[\])?$/;

function classify(raw: string, aliases: Map<string, string>): Pick<CodeProp, "type" | "values"> {
  let t = raw.trim().replace(/\s+/g, " ");
  for (let i = 0; i < 4 && aliases.has(t); i++) t = aliases.get(t)!;
  const parts = splitTop(t, "|").map((p) => p.trim()).filter((p) => p && p !== "undefined" && p !== "null");
  if (!parts.length) return { type: "other" };
  if (parts.every((p) => /^(["'`]).*\1$/.test(p))) return { type: "enum", values: parts.map((p) => p.slice(1, -1)) };
  if (parts.every((p) => p === "boolean" || p === "true" || p === "false")) return { type: "boolean" };
  if (parts.every((p) => p === "string")) return { type: "string" };
  if (parts.every((p) => p === "number")) return { type: "number" };
  if (parts.some((p) => NODE.test(p))) return { type: "node" };
  if (parts.every((p) => /=>/.test(p) || /^\(.*\)\s*=>/.test(p) || /^(React\.)?(MouseEventHandler|EventHandler|ChangeEventHandler|KeyboardEventHandler|FormEventHandler)\b/.test(p))) return { type: "function" };
  return { type: "other" };
}

/** Mitglieder eines Objekttyps */
function members(body: string, aliases: Map<string, string>): CodeProp[] {
  const out: CodeProp[] = [];
  // mehrzeilige Typen („variant?:\n | 'a'\n | 'b'“) zu einer Zeile
  const flat = body.replace(/:\s*\n\s*/g, ": ").replace(/\n\s*([|&])/g, " $1").replace(/([|&])\s*\n\s*/g, "$1 ");
  for (const m of splitTop(flat, ";,\n")) {
    const hit = /^(readonly\s+)?(["']?)([A-Za-z_$][\w$-]*)\2(\?)?\s*:\s*([\s\S]+)$/.exec(m.trim());
    if (!hit) continue;
    const raw = hit[5]!.trim();
    out.push({ name: hit[3]!, optional: !!hit[4], raw: raw.length > 80 ? `${raw.slice(0, 77)}…` : raw, ...classify(raw, aliases) });
  }
  return out;
}

/** Standardwerte aus `{ a = "x", b = true }` */
function defaultsOf(pattern: string): Map<string, string | boolean | number> {
  const out = new Map<string, string | boolean | number>();
  for (const p of splitTop(pattern, ",")) {
    const m = /^([A-Za-z_$][\w$]*)\s*(?::\s*[A-Za-z_$][\w$]*)?\s*=\s*([\s\S]+)$/.exec(p.trim());
    if (!m) continue;
    const v = m[2]!.trim();
    if (/^(["'`]).*\1$/.test(v)) out.set(m[1]!, v.slice(1, -1));
    else if (v === "true" || v === "false") out.set(m[1]!, v === "true");
    else if (/^-?\d+(\.\d+)?$/.test(v)) out.set(m[1]!, Number(v));
  }
  return out;
}

/** Komponenten einer Quelldatei */
export function scanReactSource(source: string, path: string): CodeComponent[] {
  const src = stripComments(source);
  // Typen sammeln: interface X {…} (mit extends), type X = {…} | Union
  const objects = new Map<string, { body: string; extends: string[] }>();
  const aliases = new Map<string, string>();
  for (const m of src.matchAll(/(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)\s*(?:<[^>{]*>)?\s*(?:extends\s+([^{]+))?\{/g)) {
    const b = balanced(src, m.index! + m[0].length - 1);
    if (b) objects.set(m[1]!, { body: b.body, extends: (m[2] ?? "").split(",").map((x) => x.trim().replace(/<.*$/, "")).filter(Boolean) });
  }
  for (const m of src.matchAll(/(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^>=]*>)?\s*=\s*/g)) {
    const start = m.index! + m[0].length;
    if (src[start] === "{") { const b = balanced(src, start); if (b) objects.set(m[1]!, { body: b.body, extends: [] }); continue; }
    // Schnittmenge mit Objekt: A & { … }
    const line = src.slice(start, src.indexOf(";", start) >= 0 ? src.indexOf(";", start) : undefined);
    const brace = line.indexOf("{");
    if (brace >= 0 && /&/.test(line)) {
      const b = balanced(src, start + brace);
      if (b) objects.set(m[1]!, { body: b.body, extends: line.slice(0, brace).split("&").map((x) => x.trim().replace(/<.*$/, "")).filter(Boolean) });
      continue;
    }
    aliases.set(m[1]!, line.trim());
  }
  const propsOf = (typeName: string, depth = 0): CodeProp[] => {
    const o = objects.get(typeName.replace(/<.*$/, "").trim());
    if (!o || depth > 4) return [];
    const own = members(o.body, aliases);
    const inherited = o.extends.flatMap((e) => propsOf(e, depth + 1)).filter((p) => !own.some((x) => x.name === p.name));
    return [...inherited, ...own];
  };

  const out: CodeComponent[] = [];
  const seen = new Set<string>();
  const add = (name: string, params: string | undefined, typeArg: string | undefined) => {
    if (!/^[A-Z]/.test(name) || seen.has(name)) return;
    seen.add(name);
    let props: CodeProp[] = [];
    let pattern = "";
    if (params !== undefined) {
      // ({ a, b = 1 }: Props) oder (props: Props)
      const p = splitTop(params, ",")[0] ?? "";
      const colon = (() => { let depth = 0; for (let i = 0; i < p.length; i++) { const c = p[i]!; if ("{([<".includes(c)) depth++; else if ("})]>".includes(c)) depth--; else if (c === ":" && depth === 0) return i; } return -1; })();
      const pat = colon >= 0 ? p.slice(0, colon).trim() : p.trim();
      const type = colon >= 0 ? p.slice(colon + 1).trim() : typeArg ?? "";
      if (pat.startsWith("{")) pattern = pat.slice(1, -1);
      if (type.startsWith("{")) props = members(type.slice(1, -1), aliases);
      else if (type) props = propsOf(type);
    } else if (typeArg) props = propsOf(typeArg);
    if (!props.length && typeArg) props = propsOf(typeArg);
    if (!props.length) props = propsOf(`${name}Props`);
    const defaults = defaultsOf(pattern);
    for (const p of props) { const d = defaults.get(p.name); if (d !== undefined) p.default = d; }
    out.push({ name, path, props });
  };

  // export function Name(params) / export default function Name(params)
  for (const m of src.matchAll(/export\s+(?:default\s+)?function\s+([A-Z][\w$]*)\s*(?:<[^>(]*>)?\s*\(/g)) {
    const b = balanced(src, m.index! + m[0].length - 1);
    add(m[1]!, b?.body ?? "", undefined);
  }
  // export const Name = (params) => / React.FC<Props> / forwardRef<El, Props>((params, ref) => …) / memo(function …)
  for (const m of src.matchAll(/export\s+const\s+([A-Z][\w$]*)\s*(?::\s*(?:React\.)?(?:FC|FunctionComponent|VFC)\s*<\s*([^>]+)>)?\s*=\s*/g)) {
    let i = m.index! + m[0].length;
    let typeArg = m[2]?.trim();
    const rest = src.slice(i, i + 200);
    const wrap = /^(?:React\.)?(forwardRef|memo)\s*(<)?/.exec(rest);
    if (wrap) {
      i += wrap[0].length;
      if (wrap[2]) {
        const b = balanced(src, i - 1);
        if (b) { const args = splitTop(b.body, ","); typeArg = (wrap[1] === "forwardRef" ? args[1] : args[0])?.trim() ?? typeArg; i = b.end + 1; }
      }
      while (src[i] === " " || src[i] === "(" || src[i] === "\n") { if (src[i] === "(") { i++; break; } i++; }
      const fn = /^\s*(?:function\s*[\w$]*\s*)?\(/.exec(src.slice(i, i + 80));
      if (fn) { const b = balanced(src, i + fn[0].length - 1); add(m[1]!, b?.body ?? "", typeArg); }
      else add(m[1]!, undefined, typeArg);
      continue;
    }
    const arrow = /^(?:async\s*)?(?:<[^>]*>\s*)?\(/.exec(src.slice(i, i + 80));
    if (arrow) { const b = balanced(src, i + arrow[0].length - 1); add(m[1]!, b?.body ?? "", typeArg); }
  }
  // export { Name } bzw. export default Name für vorher definierte Funktionen
  for (const m of src.matchAll(/(?:^|\n)\s*(?:function\s+([A-Z][\w$]*)\s*\(|const\s+([A-Z][\w$]*)\s*=\s*\()/g)) {
    const name = m[1] ?? m[2]!;
    if (seen.has(name)) continue;
    const exported = new RegExp(`export\\s*\\{[^}]*\\b${name}\\b[^}]*\\}|export\\s+default\\s+${name}\\b`).test(src);
    if (!exported) continue;
    const b = balanced(src, m.index! + m[0].length - 1);
    add(name, b?.body ?? "", undefined);
  }
  return out;
}

/** Mehrere Dateien (z. B. ein Ordner im Repo); `.stories`, Tests und Typdeklarationen bleiben außen vor */
export function scanReactComponents(files: { path: string; text: string }[]): CodeComponent[] {
  const out: CodeComponent[] = [];
  const names = new Set<string>();
  for (const f of files) {
    if (!/\.(tsx|jsx|ts)$/.test(f.path) || /\.(stories|test|spec)\.|\.d\.ts$|node_modules\//.test(f.path)) continue;
    for (const c of scanReactSource(f.text, f.path)) {
      if (names.has(c.name)) continue;
      // Funktionen ohne JSX in .ts-Dateien sind meist keine Komponenten
      if (f.path.endsWith(".ts") && !c.props.length) continue;
      names.add(c.name);
      out.push(c);
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
