import { describe, expect, it, vi } from "vitest";
import { buildChildIndex, hasPage, onMissingNode, resolveTree, type MoqliDocument, type Node } from "@moqli/model";
import { PageCache, actionTargets, ensureProtoTargets, isMissingEndpoint, loadErrorMessage, localPackages, missingBatcher, missingProtoTargets, partialPreference, wantPartial, withFallback, type PackageRequest } from "../src/pageloader.ts";

const node = (id: string, type: Node["type"], parentId: string | null, position: string, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 10, y: 10 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const nav = (target: string) => ({ interactions: [{ trigger: { type: "click" }, actions: [{ type: "navigate", target }] }] }) as unknown as Node["prototype"];

// Seiten a, b, c mit je einem Rahmen; interne Seite lib mit Komponente; a nutzt die Komponente und springt nach b
const make = (): MoqliDocument => {
  const nodes: Record<string, Node> = {
    d: node("d", "document", null, "!"),
    lib: node("lib", "page", "d", "a", { internal: true }),
    comp: node("comp", "component", "lib", "a"),
    compKid: node("compKid", "rectangle", "comp", "a"),
    alt: node("alt", "component", "lib", "b"),
    a: node("a", "page", "d", "b"),
    b: node("b", "page", "d", "c"),
    c: node("c", "page", "d", "d"),
    fa: node("fa", "frame", "a", "a", { prototype: nav("fb") }),
    inst: node("inst", "instance", "fa", "a", { component: { componentId: "comp", overrides: [] } }),
    fb: node("fb", "frame", "b", "a", { prototype: { interactions: [{ trigger: { type: "click" }, actions: [{ type: "conditional", branches: [{ actions: [{ type: "overlay", target: "fc" }] }] }] }] } as unknown as Node["prototype"] }),
    fc: node("fc", "frame", "c", "a"),
  };
  // Seite c mit vielen Knoten (für das Budget)
  for (let i = 0; i < 30; i++) nodes[`x${i}`] = node(`x${i}`, "rectangle", "fc", `b${i}`);
  return { modelVersion: 99, name: "T", rootId: "d", nodes, paths: {}, variables: {}, variableCollections: {}, assets: {} };
};

const fetcherFor = (doc: MoqliDocument) => {
  const calls: PackageRequest[] = [];
  const local = localPackages(async () => doc);
  return { calls, fetch: (r: PackageRequest) => { calls.push(r); return local(r); } };
};

describe("Wahl seitenweise ja/nein (docs/19, 2.6)", () => {
  it("Schalter in der Adresse geht vor, sonst ab 20.000 Knoten", () => {
    expect(partialPreference("?partial=1")).toBe(true);
    expect(partialPreference("?page=x&partial=0")).toBe(false);
    expect(partialPreference("?page=x")).toBeUndefined();
    expect(wantPartial({ stats: { nodes: 19_999 } })).toBe(false);
    expect(wantPartial({ stats: { nodes: 20_000 } })).toBe(true);
    expect(wantPartial({ pages: [{ nodeCount: 15_000 }, { nodeCount: 6_000 }] })).toBe(true);
    expect(wantPartial({ stats: { nodes: 100 } }, true)).toBe(true);
    expect(wantPartial({ stats: { nodes: 98_000 } }, false)).toBe(false);
  });
});

describe("Seitenpakete im Browser (PageCache)", () => {
  it("öffnet Kopf plus Startseite in einer Anfrage; Instanz der internen Komponente wird wie im Volldokument aufgelöst", async () => {
    const doc = make(); const f = fetcherFor(doc);
    const cache = new PageCache(f.fetch);
    const part = await cache.open({ page: "a" });
    expect(f.calls).toEqual([{ pages: ["a"] }]);
    expect(hasPage(part, "a")).toBe(true);
    expect(hasPage(part, "b")).toBe(false);
    expect(part.nodes.b).toBeDefined(); // Seitenknoten flach
    expect(part.nodes.fb).toBeUndefined();
    expect(part.partial.nodeCounts).toMatchObject({ a: 2, b: 1, c: 31, lib: 3 });
    const full = resolveTree(doc, "fa", { children: buildChildIndex(doc), includeHidden: true });
    const mine = resolveTree(part, "fa", { children: buildChildIndex(part), includeHidden: true });
    expect(JSON.stringify(mine)).toBe(JSON.stringify(full));
  });

  it("Seitenwechsel lädt nach und mischt ein, gleichzeitige Anfragen werden zusammengefasst", async () => {
    const f = fetcherFor(make());
    const cache = new PageCache(f.fetch);
    await cache.open({ page: "a" });
    const [d1, d2] = await Promise.all([cache.ensurePage("b"), cache.ensurePage("b")]);
    expect(d1).toBe(d2);
    expect(f.calls.length).toBe(2);
    expect(d1.nodes.fb).toBeDefined();
    expect(d1.nodes.fa).toBeDefined();
    expect(hasPage(d1, "a") && hasPage(d1, "b")).toBe(true);
    await cache.ensurePage("a");
    expect(f.calls.length).toBe(2); // schon geladen
  });

  it("verdrängt nach Budget die am längsten nicht benutzte Seite, nie die aktuelle", async () => {
    const f = fetcherFor(make());
    const cache = new PageCache(f.fetch, 44);
    await cache.open({ page: "a" });
    await cache.ensurePage("b");
    expect(cache.pages).toEqual(["a", "b"]);
    await cache.ensurePage("a"); // a wieder zuletzt benutzt
    const d = await cache.ensurePage("c"); // c ist groß: b und dann a fliegen raus, c bleibt trotz Budget
    expect(cache.pages).toEqual(["c"]);
    expect(d.nodes.fa).toBeUndefined();
    expect(d.nodes.fc).toBeDefined();
    expect(hasPage(d, "a")).toBe(false);
    // zurück zu a lädt erneut
    await cache.ensurePage("a");
    expect(f.calls.filter((c) => c.pages?.[0] === "a").length).toBe(2);
  });

  it("lädt fehlende Knoten samt Hülle nach und merkt sich Nicht-Vorhandenes", async () => {
    const f = fetcherFor(make());
    const cache = new PageCache(f.fetch);
    await cache.open({ page: "a" });
    expect(cache.doc.nodes.alt).toBeUndefined();
    const d = await cache.ensureNodes(["alt", "gibtsnicht"]);
    expect(d?.nodes.alt).toBeDefined();
    expect(f.calls.at(-1)).toEqual({ pages: [], nodes: ["alt", "gibtsnicht"] });
    expect(cache.absent.has("gibtsnicht")).toBe(true);
    expect(await cache.ensureNodes(["gibtsnicht", "alt"])).toBeUndefined(); // kein zweiter Versuch
    expect(f.calls.length).toBe(2);
  });

  it("Startknoten (?node=) lädt Teilbaum und Vorfahren, damit die Seite bestimmt werden kann", async () => {
    const f = fetcherFor(make());
    const cache = new PageCache(f.fetch);
    const d = await cache.open({ nodes: ["fc"] });
    expect(d.nodes.fc?.parentId).toBe("c");
    expect(d.partial.pages).toEqual([]);
    await cache.ensurePage("c");
    expect(cache.pages).toEqual(["c"]);
  });

  it("Auflöser meldet fehlende Komponenten nur bei Teil-Dokumenten", async () => {
    const doc = make();
    const seen: string[] = [];
    const off = onMissingNode((_d, id) => seen.push(id));
    const broken = { ...doc, nodes: { ...doc.nodes } };
    delete broken.nodes.comp;
    resolveTree(broken, "fa", { children: buildChildIndex(broken) });
    expect(seen).toEqual([]);
    const part = { ...broken, partial: { pages: ["a"] } };
    resolveTree(part, "fa", { children: buildChildIndex(part) });
    off();
    expect(seen).toEqual(["comp"]);
  });
});

describe("Prototyp-Ziele", () => {
  it("findet Ziele in Aktionen, Bedingungen und Größenklassen", () => {
    expect([...actionTargets({ interactions: [{ actions: [{ type: "navigate", target: "x" }, { type: "overlay", adaptive: { compact: "y" } }, { type: "conditional", branches: [{ actions: [{ type: "change-to", target: "z" }] }] }] }] })].sort()).toEqual(["x", "y", "z"]);
  });

  it("Player-Ziele werden transitiv über Seiten nachgeladen", async () => {
    const f = fetcherFor(make());
    const cache = new PageCache(f.fetch);
    await cache.open({ page: "a" });
    expect(missingProtoTargets(cache.doc)).toEqual(["fb"]);
    const d = await ensureProtoTargets(cache);
    expect(d?.nodes.fb).toBeDefined();
    expect(d?.nodes.fc).toBeDefined();
    expect(missingProtoTargets(cache.doc)).toEqual([]);
  });
});

describe("Rückfall und Fehler", () => {
  it("nutzt das Volldokument, wenn der Server den Endpunkt nicht kennt", async () => {
    const server = vi.fn(async () => { throw Object.assign(new Error("Nicht gefunden"), { status: 404 }); });
    const local = vi.fn(localPackages(async () => make()));
    const f = withFallback(server, local);
    const pkg = await f({ pages: ["a"] });
    expect(pkg.partial?.pages).toEqual(["a"]);
    await f({ pages: ["b"] });
    expect(server).toHaveBeenCalledTimes(1);
    expect(f.usesFallback()).toBe(true);
    expect(isMissingEndpoint(Object.assign(new Error("Datei nicht gefunden"), { status: 404 }))).toBe(false);
    const denied = withFallback(async () => { throw Object.assign(new Error("Kein Zugriff"), { status: 403 }); }, local);
    await expect(denied({ pages: [] })).rejects.toThrow("Kein Zugriff");
  });

  it("verständliche Meldungen mit nächstem Schritt", () => {
    expect(loadErrorMessage(new RangeError("Array buffer allocation failed"), false)).toMatch(/seitenweise/);
    expect(loadErrorMessage(new RangeError("Invalid string length"), true)).toMatch(/Seite ist zu groß/);
    expect(loadErrorMessage(Object.assign(new Error("The user aborted a request."), { name: "AbortError" }), false)).toMatch(/neu laden/);
    expect(loadErrorMessage(new Error("Kein Zugriff"), false)).toBe("Kein Zugriff");
  });

  it("fasst Meldungen fehlender Knoten zusammen", async () => {
    const got: string[][] = [];
    const add = missingBatcher((ids) => got.push(ids), 5);
    add("a"); add("b"); add("a");
    await new Promise((r) => setTimeout(r, 20));
    expect(got).toEqual([["a", "b"]]);
  });
});

describe("Variantenset nachladen", () => {
  it("lädt ein flach vorhandenes Set samt aller Varianten einmal nach", async () => {
    const doc = make();
    doc.nodes.set = node("set", "component-set", "lib", "c");
    doc.nodes.v1 = node("v1", "component", "set", "a");
    doc.nodes.v2 = node("v2", "component", "set", "b");
    doc.nodes.inst = { ...doc.nodes.inst!, component: { componentId: "v1", overrides: [] } };
    const f = fetcherFor(doc);
    const cache = new PageCache(f.fetch);
    await cache.open({ page: "a" });
    expect(cache.doc.nodes.set).toBeDefined();
    expect(cache.doc.nodes.v2).toBeUndefined();
    expect((await cache.ensureNodes(["set"], { subtree: true }))?.nodes.v2).toBeDefined();
    expect(await cache.ensureNodes(["set"], { subtree: true })).toBeUndefined();
    expect(f.calls.length).toBe(2);
  });
});
