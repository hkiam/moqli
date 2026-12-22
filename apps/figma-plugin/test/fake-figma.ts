/**
 * Nachgebaute Figma-Plugin-API für Tests des Importers: Knoten mit den Feldern, die der Importer setzt,
 * Instanzen mit Figma-IDs („I<Instanz>;<Knoten>“), Gruppen, boolesche Verknüpfungen, Variantensets,
 * Variablen, Stile, Bilder und Schriften (Familie „Fehlt“ lässt sich nicht laden).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

let seq = 0;
const CONTAINER = new Set(["PAGE", "FRAME", "COMPONENT", "COMPONENT_SET", "SECTION", "GROUP", "BOOLEAN_OPERATION", "INSTANCE"]);
const RECTLIKE = new Set(["FRAME", "COMPONENT", "COMPONENT_SET", "RECTANGLE", "INSTANCE"]);

export class FakeNode {
  id: string;
  name = "";
  parent: FakeNode | null = null;
  children: FakeNode[] = [];
  width = 100; height = 100;
  relativeTransform: number[][] = [[1, 0, 0], [0, 1, 0]];
  [k: string]: any;

  constructor(readonly type: string, readonly api: FakeFigma, id?: string) {
    this.id = id ?? `${++seq}:1`;
    api.registry.set(this.id, this);
    if (type !== "PAGE") Object.assign(this, { visible: true, locked: false, opacity: 1, blendMode: "PASS_THROUGH", effects: [] });
    if (type !== "PAGE" && type !== "GROUP") Object.assign(this, { fills: [], strokes: [], strokeWeight: 1, strokeAlign: "INSIDE", strokeJoin: "MITER", dashPattern: [], isMask: false, maskType: "ALPHA", constraints: { horizontal: "MIN", vertical: "MIN" } });
    if (type === "GROUP") Object.assign(this, { isMask: false });
    if (type !== "PAGE") this["componentPropertyReferences"] = null;
    if (RECTLIKE.has(type)) Object.assign(this, { cornerRadius: 0, topLeftRadius: 0, topRightRadius: 0, bottomRightRadius: 0, bottomLeftRadius: 0 });
    if (["FRAME", "COMPONENT", "COMPONENT_SET", "INSTANCE"].includes(type)) Object.assign(this, { clipsContent: true, layoutMode: "NONE", layoutGrids: [] });
    if (RECTLIKE.has(type) || type === "VECTOR") this["cornerSmoothing"] = 0;
    if (type !== "PAGE") { this["targetAspectRatio"] = null; for (const k of ["minWidth", "maxWidth", "minHeight", "maxHeight"]) this[k] = null; }
    if (type === "COMPONENT" || type === "COMPONENT_SET") this["description"] = "";
    if (type === "VECTOR" || type === "LINE") Object.assign(this, { strokeCap: "NONE" });
    if (type === "VECTOR") this["vectorPaths"] = [];
    if (type === "TEXT") Object.assign(this, { characters: "", fontName: { family: "Inter", style: "Regular" }, fontSize: 12, ranges: [] as any[] });
    if (type === "PAGE") Object.assign(this, { backgrounds: [], flowStartingPoints: [] });
  }
  /** wie Figma: „Hug“ aus dem eigenen Auto Layout, „Füllen“ aus dem des Elternknotens */
  layoutSizing(axis: "HORIZONTAL" | "VERTICAL"): string | undefined {
    const pm = this.parent?.["layoutMode"];
    if (pm && pm !== "NONE" && (pm === axis ? this["layoutGrow"] === 1 : this["layoutAlign"] === "STRETCH")) return "FILL";
    const m = this["layoutMode"];
    if (!m || m === "NONE") return "FIXED";
    return (m === axis ? this["primaryAxisSizingMode"] : this["counterAxisSizingMode"]) === "AUTO" ? "HUG" : "FIXED";
  }
  get layoutSizingHorizontal() { return this.layoutSizing("HORIZONTAL"); }
  get layoutSizingVertical() { return this.layoutSizing("VERTICAL"); }
  get x() { return this.relativeTransform[0]![2]!; }
  get y() { return this.relativeTransform[1]![2]!; }
  appendChild(c: FakeNode) { this.insertChild(this.children.length, c); }
  insertChild(i: number, c: FakeNode) {
    if (!CONTAINER.has(this.type)) throw new Error(`${this.type} hat keine Kinder`);
    if (c.parent) c.parent.children.splice(c.parent.children.indexOf(c), 1);
    c.parent = this;
    this.children.splice(Math.max(0, i), 0, c);
  }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; this.removed = true; }
  resize(w: number, h: number) { if (this.type === "TEXT" && this["textAutoResize"] === "WIDTH_AND_HEIGHT") throw new Error("auto"); this.width = w; this.height = h; }
  resizeWithoutConstraints(w: number, h: number) { this.width = w; this.height = h; }
  // Text
  setRangeFontName(s: number, e: number, v: unknown) { this["ranges"].push({ s, e, fontName: v }); }
  setRangeFontSize(s: number, e: number, v: unknown) { this["ranges"].push({ s, e, fontSize: v }); }
  setRangeFills(s: number, e: number, v: unknown) { this["ranges"].push({ s, e, fills: v }); }
  setRangeLetterSpacing(s: number, e: number, v: unknown) { this["ranges"].push({ s, e, letterSpacing: v }); }
  setRangeLineHeight(s: number, e: number, v: unknown) { this["ranges"].push({ s, e, lineHeight: v }); }
  setRangeTextCase(s: number, e: number, v: unknown) { this["ranges"].push({ s, e, textCase: v }); }
  setRangeTextDecoration(s: number, e: number, v: unknown) { this["ranges"].push({ s, e, textDecoration: v }); }
  getRangeAllFontNames() { return [this["fontName"]]; }
  // Stile, Prototyp
  async setFillStyleIdAsync(id: string) { this["fillStyleId"] = id; }
  async setStrokeStyleIdAsync(id: string) { this["strokeStyleId"] = id; }
  async setEffectStyleIdAsync(id: string) { this["effectStyleId"] = id; }
  async setReactionsAsync(r: unknown[]) { this["reactions"] = r; }
  async loadAsync() {}
  // Komponenten
  createInstance(): FakeNode {
    if (this.type !== "COMPONENT") throw new Error("keine Komponente");
    const inst = new FakeNode("INSTANCE", this.api);
    inst["mainComponent"] = this;
    Object.assign(inst, { width: this.width, height: this.height, fills: this["fills"] });
    // wie Figma: Werte kopieren, Verweise auf API-Objekte (Sammlungen mit Methoden) beibehalten
    const copy = (v: unknown): unknown => { if (v instanceof FakeNode || Object.values(v as object).some((x) => typeof x === "function" || x instanceof FakeNode)) return v; try { return structuredClone(v); } catch { return v; } };
    const clone = (src: FakeNode, into: FakeNode) => {
      for (const c of src.children) {
        const k = new FakeNode(c.type, this.api, `I${inst.id};${c.id.replace(/^I/, "")}`);
        for (const [key, v] of Object.entries(c)) if (!["id", "parent", "children", "api", "type"].includes(key)) k[key] = typeof v === "object" && v ? copy(v) : v;
        into.children.push(k); k.parent = into;
        clone(c, k);
      }
    };
    clone(this, inst);
    return inst;
  }
  swapComponent(c: FakeNode) { this["mainComponent"] = c; }
  lockAspectRatio() { this["targetAspectRatio"] = { x: this.width, y: this.height }; }
  // Komponenten-Eigenschaften
  get key() { return `key-${this.id}`; }
  addComponentProperty(name: string, type: string, def: unknown, opts?: unknown) {
    if (this.type !== "COMPONENT" && this.type !== "COMPONENT_SET") throw new Error("nur Komponenten");
    const key = type === "VARIANT" ? name : `${name}#${this.id}`;
    (this["componentPropertyDefinitions"] ??= {})[key] = { type, defaultValue: def, ...(opts as object ?? {}) };
    return key;
  }
  setProperties(p: Record<string, unknown>) {
    if (this.type !== "INSTANCE") throw new Error("nur Instanzen");
    this["componentProperties"] = { ...(this["componentProperties"] ?? {}), ...p };
  }
}

export class FakeFigma {
  registry = new Map<string, FakeNode>();
  pages: FakeNode[] = [];
  collections: any[] = [];
  styles: any[] = [];
  images: Uint8Array[] = [];
  loadedFonts: string[] = [];
  currentPage: FakeNode | undefined;

  private node(type: string) { return new FakeNode(type, this); }
  createPage() { const p = this.node("PAGE"); this.pages.push(p); return p; }
  createFrame() { return this.node("FRAME"); }
  createComponent() { return this.node("COMPONENT"); }
  createSection() { return this.node("SECTION"); }
  createRectangle() { return this.node("RECTANGLE"); }
  createEllipse() { return this.node("ELLIPSE"); }
  createLine() { return this.node("LINE"); }
  createVector() { return this.node("VECTOR"); }
  createText() { return this.node("TEXT"); }
  private combine(type: string, nodes: FakeNode[], parent: FakeNode, index: number, extra: Record<string, unknown> = {}) {
    if (!nodes.length) throw new Error("leer");
    const g = this.node(type);
    Object.assign(g, extra);
    parent.insertChild(index, g);
    for (const n of nodes) g.appendChild(n);
    return g;
  }
  group(nodes: FakeNode[], parent: FakeNode, index: number) { return this.combine("GROUP", nodes, parent, index); }
  union(nodes: FakeNode[], parent: FakeNode, index: number) { return this.combine("BOOLEAN_OPERATION", nodes, parent, index, { booleanOperation: "UNION" }); }
  subtract(nodes: FakeNode[], parent: FakeNode, index: number) { return this.combine("BOOLEAN_OPERATION", nodes, parent, index, { booleanOperation: "SUBTRACT" }); }
  intersect(nodes: FakeNode[], parent: FakeNode, index: number) { return this.combine("BOOLEAN_OPERATION", nodes, parent, index, { booleanOperation: "INTERSECT" }); }
  exclude(nodes: FakeNode[], parent: FakeNode, index: number) { return this.combine("BOOLEAN_OPERATION", nodes, parent, index, { booleanOperation: "EXCLUDE" }); }
  combineAsVariants(nodes: FakeNode[], parent: FakeNode, index: number) {
    if (nodes.some((n) => n.type !== "COMPONENT")) throw new Error("nur Komponenten");
    return this.combine("COMPONENT_SET", nodes, parent, index);
  }
  async loadFontAsync(f: { family: string; style: string }) {
    if (f.family === "Fehlt") throw new Error("Schrift nicht verfügbar");
    this.loadedFonts.push(`${f.family} ${f.style}`);
  }
  base64Decode(s: string) { return Uint8Array.from(Buffer.from(s, "base64")); }
  createImage(b: Uint8Array) { this.images.push(b); return { hash: `img${this.images.length}` }; }
  async getNodeByIdAsync(id: string) { const n = this.registry.get(id); return n && !n["removed"] ? n : null; }
  async setCurrentPageAsync(p: FakeNode) { this.currentPage = p; }
  createPaintStyle() { const s = { id: `S:${this.styles.length + 1}`, type: "PAINT", name: "", paints: [], description: "" }; this.styles.push(s); return s; }
  createTextStyle() { const s = { id: `S:${this.styles.length + 1}`, type: "TEXT", name: "", description: "" }; this.styles.push(s); return s; }
  createEffectStyle() { const s = { id: `S:${this.styles.length + 1}`, type: "EFFECT", name: "", effects: [], description: "" }; this.styles.push(s); return s; }
  variables = {
    createVariableCollection: (name: string) => {
      const col = {
        id: `VC:${this.collections.length + 1}`, name, modes: [{ modeId: "m0", name: "Mode 1" }], variables: [] as any[], maxModes: 4,
        renameMode(id: string, n: string) { const m = col.modes.find((x) => x.modeId === id); if (m) m.name = n; },
        addMode(n: string) { if (col.modes.length >= col.maxModes) throw new Error("Limit"); const id = `m${col.modes.length}`; col.modes.push({ modeId: id, name: n }); return id; },
      };
      this.collections.push(col);
      return col;
    },
    createVariable: (name: string, col: any, resolvedType: string) => {
      const v = { id: `V:${col.id}:${col.variables.length + 1}`, name, resolvedType, valuesByMode: {} as Record<string, unknown>, codeSyntax: {} as Record<string, string>, scopes: ["ALL_SCOPES"], description: "",
        setValueForMode(m: string, val: unknown) { v.valuesByMode[m] = val; }, setVariableCodeSyntax(p: string, c: string) { v.codeSyntax[p] = c; } };
      col.variables.push(v);
      return v;
    },
    createVariableAlias: (v: any) => ({ type: "VARIABLE_ALIAS", id: v.id }),
    setBoundVariableForPaint: (p: any, field: string, v: any) => ({ ...p, boundVariables: { [field]: { type: "VARIABLE_ALIAS", id: v.id } } }),
  };

  /** Knoten einer Seite nach Namen (Tiefensuche) */
  find(name: string, root?: FakeNode): FakeNode | undefined {
    for (const r of root ? [root] : this.pages) {
      for (const c of r.children) { if (c.name === name) return c; const f = this.find(name, c); if (f) return f; }
    }
    return undefined;
  }
}
