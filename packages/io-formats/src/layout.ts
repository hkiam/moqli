/**
 * Glyphensatz für importierte Texte: Sketch und Penpot speichern keine Glyphen. Nach dem Import setzt der
 * Server alle Texte (und Text-Overrides in Instanzen) mit den Schriften der Organisation. Texte mit
 * automatischer Breite behalten dabei ihre Ausrichtung (zentriert bleibt zentriert).
 */
import type { InstanceOverride, MoqliDocument, Node, TextLayouter } from "@moqli/model";

export function layoutImportedTexts(doc: MoqliDocument, layout: TextLayouter): { laidOut: number; failed: number } {
  let laidOut = 0, failed = 0;
  for (const n of Object.values(doc.nodes)) {
    if (!n.text) continue;
    const r = layout(n);
    if (!r?.derived) { failed++; continue; }
    laidOut++;
    Object.assign(doc.paths, r.paths);
    n.derived = { ...n.derived, text: r.derived };
    if (n.text.autoResize === "width-and-height") {
      const dx = r.size.x - n.size.x;
      const k = n.text.style.textAlign === "center" ? 0.5 : n.text.style.textAlign === "right" ? 1 : 0;
      if (k && Math.abs(dx) > 0.01) { const t = n.transform; n.transform = [t[0], t[1], t[2], t[3], t[4] - t[0] * dx * k, t[5] - t[1] * dx * k]; }
      n.size = r.size;
    } else if (n.text.autoResize === "height") n.size = { x: n.size.x, y: r.size.y };
  }
  // Text-Overrides in Instanzen
  for (const inst of Object.values(doc.nodes)) {
    for (const o of inst.component?.overrides ?? []) {
      if (!o.props.text) continue;
      const target = doc.nodes[o.path[o.path.length - 1]!];
      if (!target?.text) continue;
      const list: InstanceOverride[] = [...(inst.derived?.instance ?? [])];
      const key = o.path.join("/");
      const i = list.findIndex((d) => d.path.join("/") === key);
      const prev = i >= 0 ? list[i]!.props : {};
      // Größe aus den Constraints der Instanz (falls sie anders groß ist als die Komponente)
      const r = layout({ ...target, size: prev.size ?? target.size, text: o.props.text } as Node);
      if (!r?.derived) { failed++; continue; }
      laidOut++;
      Object.assign(doc.paths, r.paths);
      const entry: InstanceOverride = { path: o.path, props: { ...prev, size: r.size, derived: { ...(prev.derived ?? {}), text: r.derived } } };
      if (i >= 0) list[i] = entry; else list.push(entry);
      inst.derived = { ...inst.derived, instance: list };
    }
  }
  // Texte, die in einer anders großen Instanz nur ihre Größe ändern (ohne eigenen Text)
  for (const inst of Object.values(doc.nodes)) {
    const own = new Set((inst.component?.overrides ?? []).filter((o) => o.props.text).map((o) => o.path.join("/")));
    for (const d of inst.derived?.instance ?? []) {
      const target = doc.nodes[d.path[d.path.length - 1]!];
      if (!target?.text || !d.props.size || d.props.derived?.text || own.has(d.path.join("/"))) continue;
      const r = layout({ ...target, size: d.props.size } as Node);
      if (!r?.derived) { failed++; continue; }
      laidOut++;
      Object.assign(doc.paths, r.paths);
      d.props = { ...d.props, size: r.size, derived: { ...(d.props.derived ?? {}), text: r.derived } };
    }
  }
  return { laidOut, failed };
}

/** Schriftfamilien eines Dokuments (für das Vorladen) */
export function documentFontFamilies(doc: MoqliDocument): Set<string> {
  const out = new Set<string>();
  const add = (t: Node["text"]) => { if (!t) return; out.add(t.style.fontFamily); for (const r of t.runs ?? []) if (r.style?.fontFamily) out.add(r.style.fontFamily); };
  for (const n of Object.values(doc.nodes)) { add(n.text); for (const o of n.component?.overrides ?? []) add(o.props.text); }
  return out;
}
