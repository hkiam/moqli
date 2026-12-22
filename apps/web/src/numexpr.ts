/**
 * Rechenausdrücke in Zahlenfeldern wie in Figma (ohne eval): `100+16`, `100 - 8`, `(10+6)*2`, Punkt vor Strich,
 * Komma als Dezimalzeichen und, wo das Feld eine Einheit zeigt (`%`, `°`), die Einheit hinter Zahlen.
 *
 * Relativ zum bisherigen Wert ist eine Eingabe, die mit einem Operator beginnt: `+16`, `*2`, `/2` (auch `×`, `÷`)
 * oder in Zuweisungsform `+=16`, `-=8`, `*=2`, `/=2`. Ein führendes Minus vor einer Zahl ist dagegen ein
 * negativer absoluter Wert wie in Figma: `-8` setzt −8. Abziehen geht mit `-=8` oder `+-8`.
 */

/** Ergebnis einer Eingabe: fester Wert oder Rechnung mit dem bisherigen Wert */
export type NumExpr = { kind: "abs"; value: number } | { kind: "rel"; apply(old: number): number };

export interface NumExprOptions {
  /** Einheit, die hinter Zahlen stehen darf (z. B. „%“ oder „°“); sie ändert den Wert nicht */
  suffix?: string | undefined;
}

type Tok = { t: "num"; v: number } | { t: "op"; v: string };

const OPS: Record<string, string> = { "+": "+", "-": "-", "−": "-", "–": "-", "*": "*", "×": "*", "·": "*", "/": "/", "÷": "/", ":": "/", "(": "(", ")": ")" };

function tokenize(src: string, suffix: string | undefined): Tok[] | undefined {
  const out: Tok[] = [];
  const unit = suffix?.trim().toLowerCase();
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.,]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9.,]/.test(src[j]!)) j++;
      const raw = src.slice(i, j).replace(",", ".");
      // nur ein Dezimalzeichen; „1.000,5“ o. Ä. ist mehrdeutig und damit ungültig
      if (!/^(\d+\.?\d*|\.\d+)$/.test(raw)) return undefined;
      out.push({ t: "num", v: Number(raw) });
      i = j;
      // Einheit des Felds direkt hinter der Zahl (auch mit Leerzeichen dazwischen)
      if (unit) {
        let k = i;
        while (k < src.length && /\s/.test(src[k]!)) k++;
        if (src.slice(k, k + unit.length).toLowerCase() === unit) i = k + unit.length;
      }
      continue;
    }
    const op = OPS[c];
    if (!op) return undefined;
    out.push({ t: "op", v: op });
    i++;
  }
  return out;
}

/** Rekursiver Abstieg: expr = term (± term)*, term = factor (×/÷ factor)*, factor = ±factor | Zahl | (expr) */
function evaluate(toks: Tok[]): number | undefined {
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => { const t = toks[p]; return t?.t === "op" && t.v === v; };
  const factor = (): number | undefined => {
    const t = peek();
    if (!t) return undefined;
    if (t.t === "num") { p++; return t.v; }
    if (t.v === "-" || t.v === "+") { p++; const f = factor(); return f === undefined ? undefined : t.v === "-" ? -f : f; }
    if (t.v === "(") {
      p++;
      const e = expr();
      if (e === undefined || !isOp(")")) return undefined;
      p++;
      return e;
    }
    return undefined;
  };
  const term = (): number | undefined => {
    let a = factor();
    while (a !== undefined && (isOp("*") || isOp("/"))) {
      const op = (toks[p++] as { v: string }).v;
      const b = factor();
      if (b === undefined) return undefined;
      a = op === "*" ? a * b : a / b;
    }
    return a;
  };
  const expr = (): number | undefined => {
    let a = term();
    while (a !== undefined && (isOp("+") || isOp("-"))) {
      const op = (toks[p++] as { v: string }).v;
      const b = term();
      if (b === undefined) return undefined;
      a = op === "+" ? a + b : a - b;
    }
    return a;
  };
  const v = expr();
  if (v === undefined || p !== toks.length || !Number.isFinite(v)) return undefined;
  return v;
}

/** Gleitkomma-Rauschen wie 0.30000000000000004 entfernen */
const clean = (v: number) => Math.round(v * 1e6) / 1e6;

/** Eingabe deuten; `undefined` bei ungültigem Ausdruck */
export function parseNumExpr(input: string, opts: NumExprOptions = {}): NumExpr | undefined {
  const s = input.trim();
  if (!s) return undefined;
  // relativ: führender Operator (außer einem Minus vor einer Zahl), optional in Zuweisungsform „+=“ usw.
  const m = /^([+\-−*×/÷])\s*=\s*(.*)$/s.exec(s) ?? (/^[+*×/÷]/.test(s) ? [s, s[0]!, s.slice(1)] : null);
  if (m) {
    const op = OPS[m[1]!]!;
    const toks = tokenize(m[2]!, opts.suffix);
    const rhs = toks && toks.length ? evaluate(toks) : undefined;
    if (rhs === undefined) return undefined;
    if (op === "/" && rhs === 0) return undefined;
    const apply = (old: number) => clean(op === "+" ? old + rhs : op === "-" ? old - rhs : op === "*" ? old * rhs : old / rhs);
    return { kind: "rel", apply };
  }
  const toks = tokenize(s, opts.suffix);
  const v = toks ? evaluate(toks) : undefined;
  return v === undefined ? undefined : { kind: "abs", value: clean(v) };
}

export const clampNum = (v: number, min?: number, max?: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));

/**
 * Was eine Eingabe im Feld bewirkt:
 * - `set`: alle bekommen diesen Wert (bei einem Wert nur, wenn er sich ändert oder das Feld gemischt ist)
 * - `each`: gemischte Werte, relativer Ausdruck – jede Ebene rechnet mit ihrem eigenen Wert (`fn` klemmt schon)
 * - `reset`: ungültig oder unverändert – alten Wert wieder zeigen
 * - `none`: gemischtes Feld leer gelassen
 */
export type NumCommit = { kind: "set"; value: number } | { kind: "each"; fn(old: number): number } | { kind: "reset" } | { kind: "none" };

export function commitNumInput(raw: string, f: { value: number; mixed?: boolean; min?: number | undefined; max?: number | undefined; suffix?: string | undefined }): NumCommit {
  if (f.mixed && !raw.trim()) return { kind: "none" };
  const e = parseNumExpr(raw, { suffix: f.suffix });
  if (!e) return { kind: "reset" };
  if (e.kind === "rel" && f.mixed) return { kind: "each", fn: (old) => clampNum(e.apply(old), f.min, f.max) };
  const c = clampNum(e.kind === "rel" ? e.apply(f.value) : e.value, f.min, f.max);
  return c !== f.value || f.mixed ? { kind: "set", value: c } : { kind: "reset" };
}

/** Faktor beim Ziehen am Feldnamen: 1 Einheit je Pixel, ⇧ × 10, ⌥ × 0,1 */
export const scrubFactor = (e: { shiftKey: boolean; altKey: boolean }) => (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
