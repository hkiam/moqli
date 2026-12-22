/**
 * Abgeleitete Werte über Dokumentstände des Live-Spiegels: wiederverwendet, solange keine relevante Ebene geändert
 * ist, sonst neu berechnet – mit demselben Ergebnis wie eine frische Berechnung.
 */
import { describe, expect, it } from "vitest";
import { colorModeCollections, deprecatedUsage, DocMirror, setNodeFields, toYDoc, type MoqliDocument } from "../src/index.ts";
import { bigDocument } from "./perf/bigdoc.ts";

const fresh = (d: MoqliDocument): MoqliDocument => ({ ...d, nodes: { ...d.nodes } });

describe("Herkunft von Dokumentständen (lineage)", () => {
  it("verwendet Werte über irrelevante Änderungen hinweg und rechnet bei relevanten neu", () => {
    const { doc, ids } = bigDocument({ target: 2000, pages: 1, screensPerPage: 2 });
    const ydoc = toYDoc(doc);
    const mirror = new DocMirror(ydoc);
    const d0 = mirror.doc;
    const dep0 = deprecatedUsage(d0), modes0 = colorModeCollections(d0);
    expect(dep0).toEqual([]);

    // Name eines Rechtecks: nichts Relevantes
    setNodeFields(ydoc, `${ids.screens[0]}-o1`, { name: "umbenannt" });
    const d1 = mirror.doc;
    expect(d1).not.toBe(d0);
    expect(deprecatedUsage(d1)).toBe(dep0);
    expect(colorModeCollections(d1)).toBe(modes0);

    // Komponente als veraltet markiert: neu berechnet, Instanzen gezählt
    const shell = doc.nodes[ids.shellInstances[0]!]!.component!.componentId;
    setNodeFields(ydoc, shell, { deprecated: { note: "alt" } });
    const d2 = mirror.doc;
    const dep2 = deprecatedUsage(d2);
    expect(dep2).not.toBe(dep0);
    expect(dep2).toEqual(deprecatedUsage(fresh(d2)));
    expect(dep2[0]!.nodes.length).toBe(ids.shellInstances.length);

    // Ebene verschoben (anderer Elternknoten): zählt, weil Sichtbarkeit (interne Seiten) davon abhängt
    setNodeFields(ydoc, ids.shellInstances[0]!, { parentId: ids.libPage });
    const d3 = mirror.doc;
    expect(deprecatedUsage(d3)).toEqual(deprecatedUsage(fresh(d3)));
    expect(deprecatedUsage(d3)[0]!.nodes.length).toBe(ids.shellInstances.length - 1);
    mirror.destroy();
  });
});
