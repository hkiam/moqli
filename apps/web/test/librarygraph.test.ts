import { describe, expect, it } from "vitest";
import { projectGraph } from "../src/projectgraph.ts";
import type { LibraryGraph } from "../src/api.ts";

const node = (id: string, projectId: string): LibraryGraph["nodes"][number] => ({ id, name: id, projectId, project: projectId, library: null });
const edge = (from: string, to: string): LibraryGraph["edges"][number] => ({ from, to, version: 1, latest: 1, pinned: null, outdated: false, indirect: false });

// Kette wie im Praxisprojekt: Fluent → Basis-Designsystem → Fachbausteine → Client, daneben Große Testdatei auf demselben Designsystem
const g: LibraryGraph = {
  nodes: [node("fluent", "design"), node("basis-ds", "design"), node("basis", "design"), node("jb", "praxis"), node("client", "praxis"), node("app2", "app2"), node("lose", "x")],
  edges: [edge("basis-ds", "fluent"), edge("basis-ds", "basis"), edge("jb", "basis-ds"), edge("client", "jb"), edge("client", "basis-ds"), edge("app2", "basis-ds")],
  cycles: [],
};

describe("projectGraph", () => {
  it("Projekt mit Anwendung: eigene Dateien und ihre Grundlagen, nicht die anderen Nutzer der Grundlagen", () => {
    const p = projectGraph(g, "praxis");
    expect(p.nodes.map((n) => n.id).sort()).toEqual(["basis", "basis-ds", "client", "fluent", "jb"]);
    expect(p.edges).toHaveLength(5);
  });
  it("Projekt mit Grundlagen: dazu alle, die darauf aufbauen", () => {
    expect(projectGraph(g, "design").nodes.map((n) => n.id).sort()).toEqual(["app2", "basis", "basis-ds", "client", "fluent", "jb"]);
  });
  it("Projekt ohne Bibliotheken: leer", () => {
    expect(projectGraph(g, "leer").nodes).toEqual([]);
  });
});

describe("layoutGraph", () => {
  it("senkrecht: Grundlagen oben, Anwendung unten; waagrecht: Grundlagen links", async () => {
    const { layoutGraph } = await import("../src/projectgraph.ts");
    const p = projectGraph(g, "praxis");
    const v = layoutGraph(p, true), h = layoutGraph(p);
    expect(v.pos.get("fluent")!.y).toBe(0);
    expect(v.pos.get("client")!.y).toBeGreaterThan(v.pos.get("jb")!.y);
    expect(v.width).toBeLessThan(h.width);
    expect(h.pos.get("client")!.x).toBeGreaterThan(h.pos.get("jb")!.x);
  });
});
