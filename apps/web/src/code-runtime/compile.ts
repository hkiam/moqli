/**
 * Übersetzt den Quelltext einer Code-Ebene (TSX) in ausführbares CommonJS und wertet ihn aus.
 * Läuft in der abgeschotteten Laufzeit (iframe ohne eigene Herkunft) und in Tests.
 */
import { transform } from "sucrase";

export type Modules = Record<string, unknown>;

/** TSX → CommonJS; Fehler mit Zeilenangabe */
export function compileCode(source: string): string {
  return transform(source, { transforms: ["typescript", "jsx", "imports"], jsxRuntime: "automatic", production: true }).code;
}

/**
 * Modul auswerten und den Standard-Export liefern. `modules` stellt erlaubte Importe bereit (react …);
 * CSS-Module (`*.module.css`) liefern ihre Klassennamen unverändert – das CSS wird getrennt eingesetzt.
 */
export function evaluateCode(source: string, modules: Modules): unknown {
  const js = compileCode(source);
  const module = { exports: {} as Record<string, unknown> };
  const require = (name: string) => {
    if (name in modules) return modules[name];
    if (/\.module\.css$/.test(name)) return { __esModule: true, default: new Proxy({}, { get: (_t, k) => (typeof k === "string" ? k : undefined) }) };
    if (/\.css$/.test(name)) return {};
    throw new Error(`Import „${name}“ ist in Code-Ebenen nicht verfügbar (erlaubt: ${Object.keys(modules).join(", ")})`);
  };
  new Function("require", "module", "exports", js)(require, module, module.exports);
  const exp = module.exports;
  const comp = exp["default"] ?? Object.values(exp).find((v) => typeof v === "function");
  if (typeof comp !== "function") throw new Error("Kein Standard-Export: `export default function Komponente() { … }`");
  return comp;
}
