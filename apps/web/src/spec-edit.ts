/**
 * Spec-Editor (Welle 10.1): reine Textoperationen für die Werkzeugleiste des Markdown-Editors (Auszeichnen, Zeilen
 * mit Präfix, Vorlagen einsetzen) und die Auswahl der Ebenen für „@“-Verweise. Ohne React, damit testbar.
 */
import { specTitle, type MoqliDocument, type Node, type NodeId } from "@moqli/model";

export interface TextEdit { text: string; start: number; end: number }

/** Auswahl mit Zeichen umschließen (z. B. ** für fett); ohne Auswahl Platzhalter einsetzen und markieren */
export function wrapSelection(text: string, start: number, end: number, before: string, after = before, placeholder = "Text"): TextEdit {
  const sel = text.slice(start, end) || placeholder;
  // schon umschlossen: Auszeichnung entfernen
  if (text.slice(start - before.length, start) === before && text.slice(end, end + after.length) === after && end > start) {
    return { text: text.slice(0, start - before.length) + text.slice(start, end) + text.slice(end + after.length), start: start - before.length, end: end - before.length };
  }
  const out = text.slice(0, start) + before + sel + after + text.slice(end);
  return { text: out, start: start + before.length, end: start + before.length + sel.length };
}

/** Zeilen der Auswahl mit Präfix versehen (Liste, Aufgabe, Überschrift, Zitat); gleiches Präfix überall → entfernen */
export function prefixLines(text: string, start: number, end: number, prefix: string | ((i: number) => string)): TextEdit {
  const ls = text.lastIndexOf("\n", start - 1) + 1;
  let le = text.indexOf("\n", end > start && text[end - 1] === "\n" ? end - 1 : end);
  if (le < 0) le = text.length;
  const lines = text.slice(ls, le).split("\n");
  const pre = (i: number) => (typeof prefix === "string" ? prefix : prefix(i));
  // Überschriften und Listen ersetzen einander statt sich zu stapeln
  const strip = (l: string) => l.replace(/^(#{1,6} |[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )/, "");
  const all = lines.every((l, i) => l.startsWith(pre(i)));
  const next = lines.map((l, i) => (all ? l.slice(pre(i).length) : pre(i) + strip(l)));
  const body = next.join("\n");
  const out = text.slice(0, ls) + body + text.slice(le);
  return { text: out, start: ls, end: ls + body.length };
}

/** Block (Tabelle, Code) an der Schreibmarke einsetzen, mit Leerzeilen davor und danach; markiert die erste Zelle */
export function insertBlock(text: string, at: number, block: string, select?: string): TextEdit {
  const before = text.slice(0, at), after = text.slice(at);
  const lead = before === "" || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const tail = after === "" || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  const out = before + lead + block + tail + after;
  const base = before.length + lead.length;
  const k = select ? block.indexOf(select) : -1;
  return k >= 0 ? { text: out, start: base + k, end: base + k + select!.length } : { text: out, start: base + block.length, end: base + block.length };
}

export const TABLE_TEMPLATE = "| Spalte | Spalte |\n| --- | --- |\n| Wert | Wert |";
export const CODE_TEMPLATE = "```\nCode\n```";

/** Ebenen, auf die eine Spec verweisen kann: oberste Rahmen und Sections jeder Seite, dazu alle Komponenten und Sets */
export interface RefCandidate { id: NodeId; name: string; type: Node["type"]; page: string }
export function refCandidates(doc: MoqliDocument, children?: Map<NodeId, Node[]>): RefCandidate[] {
  const kids = (id: NodeId) => children?.get(id) ?? Object.values(doc.nodes).filter((n) => n.parentId === id).sort((a, b) => (a.position < b.position ? -1 : 1));
  const out: RefCandidate[] = [];
  const seen = new Set<NodeId>();
  for (const page of kids(doc.rootId)) {
    if (page.type !== "page" || page.internal) continue;
    const visit = (id: NodeId, top: boolean) => {
      for (const n of kids(id)) {
        if (n.type === "instance" || n.type === "text" || n.type === "spec") continue;
        if (top || n.type === "component" || n.type === "component-set") {
          if ((["frame", "section", "component", "component-set", "group"] as Node["type"][]).includes(n.type) && !seen.has(n.id)) { seen.add(n.id); out.push({ id: n.id, name: n.name, type: n.type, page: page.name }); }
        }
        // in Sections liegen Rahmen wie auf der Seite; Komponenten können überall stecken
        if (n.type === "section" || n.type === "frame" || n.type === "group" || n.type === "component-set") visit(n.id, n.type === "section");
      }
    };
    visit(page.id, true);
  }
  return out;
}

/** Treffer für die „@“-Suche: Anfang des Namens vor Teilstring, dann kürzere Namen; höchstens `limit` */
export function filterCandidates(list: RefCandidate[], query: string, limit = 8): RefCandidate[] {
  const q = query.trim().toLowerCase();
  if (!q) return list.slice(0, limit);
  const scored: [number, RefCandidate][] = [];
  for (const c of list) {
    const name = c.name.toLowerCase();
    const k = name.indexOf(q);
    if (k < 0) continue;
    scored.push([(k === 0 ? 0 : 1000) + name.length, c]);
  }
  return scored.sort((a, b) => a[0] - b[0]).slice(0, limit).map((x) => x[1]);
}

/** Name der Spec nach einer Änderung: folgt der ersten Überschrift, solange er nicht eigens vergeben wurde */
export function specNameAfter(node: Pick<Node, "name" | "spec">, markdown: string): string {
  const old = specTitle(node.spec?.markdown ?? "");
  if (node.name !== "Spec" && node.name !== old) return node.name;
  return specTitle(markdown) ?? node.name;
}
