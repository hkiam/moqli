/**
 * Laufzeit für Code-Ebenen: läuft eingebettet (srcdoc) in einem iframe mit `sandbox="allow-scripts"` (eigene, leere Herkunft – kein
 * Zugriff auf Moqli, Cookies oder die Seite). Die Seite schickt per postMessage Quelltext, CSS und Props;
 * die Laufzeit übersetzt, rendert und meldet Fehler zurück.
 *
 * Nachrichten: ← {type:"moqli-code:render", source, css?, props?}  → {type:"moqli-code:ready"} | {type:"moqli-code:ok"} | {type:"moqli-code:error", message}
 *             ← {type:"moqli-code:snapshot", id}  → {type:"moqli-code:snapshot", id, tree} (gemessenes DOM für „Designs extrahieren“)
 */
import * as React from "react";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as jsxRuntime from "react/jsx-runtime";
import { evaluateCode } from "./compile.ts";
import { snapshotDom } from "./snapshot.ts";

const modules = { react: React, "react-dom": ReactDOM, "react-dom/client": ReactDOMClient, "react/jsx-runtime": jsxRuntime, "react/jsx-dev-runtime": jsxRuntime };
const post = (m: Record<string, unknown>) => parent.postMessage(m, "*");

class Boundary extends React.Component<{ children: React.ReactNode }, { error?: Error }> {
  override state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  override componentDidCatch(error: Error) { post({ type: "moqli-code:error", message: error.message }); }
  override render() { return this.state.error ? null : this.props.children; }
}

const host = document.getElementById("root")!;
const style = document.getElementById("user-css") as HTMLStyleElement;
let root = ReactDOMClient.createRoot(host);

window.addEventListener("message", (e) => {
  if (e.source !== parent) return;
  const m = e.data as { type?: string; source?: string; css?: string; props?: Record<string, unknown>; id?: string };
  if (m?.type === "moqli-code:snapshot") {
    let tree;
    try { tree = snapshotDom(host); } catch (err) { post({ type: "moqli-code:snapshot", id: m.id, error: (err as Error).message }); return; }
    post({ type: "moqli-code:snapshot", id: m.id, tree });
    return;
  }
  if (m?.type !== "moqli-code:render" || typeof m.source !== "string") return;
  try {
    const Comp = evaluateCode(m.source, modules) as React.ComponentType<Record<string, unknown>>;
    style.textContent = m.css ?? "";
    root.unmount();
    root = ReactDOMClient.createRoot(host);
    root.render(<Boundary><Comp {...(m.props ?? {})} /></Boundary>);
    post({ type: "moqli-code:ok" });
  } catch (err) {
    post({ type: "moqli-code:error", message: (err as Error).message });
  }
});
window.addEventListener("error", (e) => post({ type: "moqli-code:error", message: e.message }));
post({ type: "moqli-code:ready" });
