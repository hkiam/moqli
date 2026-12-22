/**
 * „Aus Moqli importieren“: baut ein Moqli-Paket (moqli-figma-import, erzeugt von Moqli unter
 * „Für Figma exportieren“) in der geöffneten Figma-Datei auf – als neue Seiten mit Ebenen, Komponenten,
 * Instanzen, Bildern, Variablen, Stilen und Prototyp-Verknüpfungen.
 *
 * Reihenfolge: Schriften laden → Bilder → Variablen → Stile → Seiten und Ebenen (Instanzen zunächst als
 * Platzhalter, Gruppen/boolesche Formen/Variantensets über Platzhalter-Rahmen) → Instanzen mit Overrides →
 * Reaktionen und Abläufe.
 */
import type { FAction, FigmaBundle, FLayoutGrid, FNode, FOverride, FPaint, FPropValue, FReaction, FStrokeProps, FTextStyle } from "../../../packages/io-code/src/figma-bundle.ts";

export interface ImportReport { pages: number; nodes: number; instances: number; images: number; variables: number; styles: number; warnings: string[] }

type Parent = BaseNode & ChildrenMixin;
/** Knoten mit beliebigen Feldern – welche es gibt, prüft `in` zur Laufzeit */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyNode = any;

const fontKey = (f: FontName) => `${f.family}\u0000${f.style}`;

export async function importBundle(api: PluginAPI, bundle: FigmaBundle, progress: (msg: string) => void = () => {}): Promise<ImportReport> {
  if (bundle.format !== "moqli-figma-import") throw new Error("Keine Moqli-Exportdatei für Figma");
  const warnings = [...bundle.warnings];
  const warn = (w: string) => { if (!warnings.includes(w)) warnings.push(w); };
  let nodes = 0, instances = 0;

  // ---------- Schriften ----------
  progress("Lade Schriften …");
  const wanted = new Map<string, FontName>();
  const addFont = (f: FontName | undefined) => { if (f) wanted.set(fontKey(f), f); };
  const walkFonts = (list: FNode[]) => {
    for (const f of list) {
      if (f.text) { addFont(f.text.fontName); for (const r of f.text.ranges) addFont(r.fontName); }
      for (const o of f.overrides ?? []) addFont(o.fontName);
      if (f.children) walkFonts(f.children);
    }
  };
  for (const p of bundle.pages) walkFonts(p.nodes);
  for (const s of bundle.styles) addFont(s.text?.fontName);
  const fonts = new Map<string, FontName>();
  const fallback: FontName = { family: "Inter", style: "Regular" };
  await api.loadFontAsync(fallback);
  for (const [k, f] of wanted) {
    try { await api.loadFontAsync(f); fonts.set(k, f); }
    catch {
      // anderer Schnitt derselben Familie? sonst Inter
      const bold = /bold|black|heavy/i.test(f.style) ? { family: "Inter", style: "Bold" } : fallback;
      try { await api.loadFontAsync(bold); fonts.set(k, bold); } catch { fonts.set(k, fallback); }
      warn(`Schrift „${f.family} ${f.style}“ fehlt in Figma – ersetzt durch ${fonts.get(k)!.family} ${fonts.get(k)!.style}`);
    }
  }
  const font = (f: FontName) => fonts.get(fontKey(f)) ?? fallback;

  // ---------- Bilder ----------
  progress("Lade Bilder …");
  const imageHash = new Map<string, string>();
  for (const [h, b64] of Object.entries(bundle.images)) {
    try { imageHash.set(h, api.createImage(api.base64Decode(b64)).hash); } catch (e) { warn(`Bild ließ sich nicht anlegen: ${String(e)}`); }
  }

  // ---------- Variablen ----------
  progress("Lege Variablen an …");
  const vars = new Map<string, Variable>();
  const modeMap = new Map<string, string>();
  for (const c of bundle.collections) {
    const col = api.variables.createVariableCollection(c.name);
    c.modes.forEach((m, i) => {
      if (i === 0) { col.renameMode(col.modes[0]!.modeId, m.name); modeMap.set(m.id, col.modes[0]!.modeId); return; }
      try { modeMap.set(m.id, col.addMode(m.name)); } catch { warn(`Mode „${m.name}“ (${c.name}) ließ sich nicht anlegen – Figma-Tarif erlaubt weniger Modes`); }
    });
    for (const v of bundle.variables.filter((x) => x.collectionId === c.id)) {
      const nv = api.variables.createVariable(v.name, col, v.type);
      if (v.description) nv.description = v.description;
      if (v.scopes) try { nv.scopes = v.scopes as VariableScope[]; } catch { /* unbekannte Bereiche */ }
      for (const [p, code] of Object.entries(v.codeSyntax ?? {})) try { nv.setVariableCodeSyntax(p as CodeSyntaxPlatform, code); } catch { /* Plattform unbekannt */ }
      vars.set(v.id, nv);
    }
  }
  for (const v of bundle.variables) {
    const nv = vars.get(v.id);
    if (!nv) continue;
    for (const [m, val] of Object.entries(v.valuesByMode)) {
      const mode = modeMap.get(m);
      if (!mode) continue;
      if (val && typeof val === "object" && "aliasId" in val) { const t = vars.get(val.aliasId); if (t) nv.setValueForMode(mode, api.variables.createVariableAlias(t)); }
      else nv.setValueForMode(mode, val as VariableValue);
    }
  }

  // ---------- Paints ----------
  const paint = (p: FPaint): Paint | undefined => {
    if (p.type === "SOLID") {
      const out: SolidPaint = { type: "SOLID", color: p.color, opacity: p.opacity, visible: p.visible, blendMode: p.blendMode as BlendMode };
      const v = p.variableId ? vars.get(p.variableId) : undefined;
      return v ? api.variables.setBoundVariableForPaint(out, "color", v) : out;
    }
    if (p.type === "IMAGE") {
      const hash = imageHash.get(p.imageHash);
      if (!hash) return undefined;
      return { type: "IMAGE", imageHash: hash, scaleMode: p.scaleMode, ...(p.scalingFactor ? { scalingFactor: p.scalingFactor } : {}), opacity: p.opacity, visible: p.visible, blendMode: p.blendMode as BlendMode };
    }
    return { type: p.type, gradientStops: p.gradientStops, gradientTransform: p.gradientTransform as Transform, opacity: p.opacity, visible: p.visible, blendMode: p.blendMode as BlendMode };
  };
  const paints = (list: FPaint[] | undefined) => (list ?? []).map(paint).filter((x): x is Paint => !!x);
  const effects = (list: FNode["effects"]): Effect[] => (list ?? []).map((e) => (e.type === "LAYER_BLUR" || e.type === "BACKGROUND_BLUR"
    ? ({ type: e.type, radius: e.radius, visible: e.visible, blurType: e.blurType ?? "NORMAL", ...(e.blurType === "PROGRESSIVE" ? { startRadius: e.startRadius ?? 0, startOffset: e.startOffset, endOffset: e.endOffset } : {}) } as unknown as Effect)
    : ({ ...e } as unknown as Effect)));

  // ---------- Stile ----------
  progress("Lege Stile an …");
  const styles = new Map<string, BaseStyle>();
  const applyTextStyle = (t: TextNode | TextStyle, s: FTextStyle) => {
    t.fontName = font(s.fontName);
    t.fontSize = s.fontSize;
    t.lineHeight = s.lineHeight as LineHeight;
    t.letterSpacing = s.letterSpacing;
    if (s.textCase) t.textCase = s.textCase;
    if (s.textDecoration) t.textDecoration = s.textDecoration;
    if (s.paragraphSpacing) t.paragraphSpacing = s.paragraphSpacing;
  };
  for (const s of bundle.styles) {
    try {
      if (s.type === "PAINT") { const st = api.createPaintStyle(); st.name = s.name; st.paints = paints(s.paints); styles.set(s.id, st); if (s.description) st.description = s.description; }
      else if (s.type === "TEXT" && s.text) { const st = api.createTextStyle(); st.name = s.name; applyTextStyle(st, s.text); styles.set(s.id, st); if (s.description) st.description = s.description; }
      else if (s.type === "EFFECT") { const st = api.createEffectStyle(); st.name = s.name; st.effects = effects(s.effects); styles.set(s.id, st); if (s.description) st.description = s.description; }
    } catch (e) { warn(`Stil „${s.name}“: ${String(e)}`); }
  }

  /** Layout-Raster: fehlende Anzahl heißt in Figma `Infinity` (automatisch) */
  const grids = (list: FLayoutGrid[]): LayoutGrid[] => list.map((g) => (g.pattern === "GRID" ? g : { ...g, count: g.count ?? Infinity }) as LayoutGrid);
  const applyStroke = (n: AnyNode, f: FStrokeProps) => {
    if (!f.strokes || !("strokes" in n)) return;
    n.strokes = paints(f.strokes);
    if (f.strokeWeight !== undefined) n.strokeWeight = f.strokeWeight;
    if (f.strokeAlign) n.strokeAlign = f.strokeAlign;
    if (f.strokeJoin) n.strokeJoin = f.strokeJoin;
    if (f.strokeCap && "strokeCap" in n) (n as VectorNode).strokeCap = f.strokeCap;
    if (f.dashPattern) n.dashPattern = f.dashPattern;
  };

  // ---------- Ebenen ----------
  const created = new Map<string, SceneNode>();
  const figmaIdByKey = new Map<string, string>();
  const pending: { f: FNode; placeholder: FrameNode }[] = [];
  const reactions: { node: SceneNode; list: FReaction[] }[] = [];

  /** gemeinsame Eigenschaften (nach dem Einhängen) */
  const common = async (n: AnyNode, f: FNode, opts: { size?: boolean; transform?: boolean } = {}) => {
    n.name = f.name;
    if (opts.size !== false && "resize" in n) {
      try { if (f.type === "LINE") (n as LineNode).resize(Math.max(0.01, f.width), 0); else (n as FrameNode).resize(Math.max(0.01, f.width), Math.max(0.01, f.height)); }
      catch { /* z. B. Text mit automatischer Größe */ }
    }
    if (opts.transform !== false) n.relativeTransform = f.transform as Transform;
    if ("opacity" in n) n.opacity = f.opacity;
    if ("blendMode" in n) n.blendMode = f.blendMode as BlendMode;
    if (f.fills && "fills" in n) n.fills = paints(f.fills);
    applyStroke(n, f);
    if (f.effects && "effects" in n) n.effects = effects(f.effects);
    if (f.radii && "topLeftRadius" in n) { const r = n as RectangleNode; [r.topLeftRadius, r.topRightRadius, r.bottomRightRadius, r.bottomLeftRadius] = f.radii; }
    else if (f.cornerRadius && "cornerRadius" in n) n.cornerRadius = f.cornerRadius;
    if (f.cornerSmoothing && "cornerSmoothing" in n) n.cornerSmoothing = f.cornerSmoothing;
    if (f.layoutGrids && "layoutGrids" in n) n.layoutGrids = grids(f.layoutGrids);
    if (f.lockAspectRatio && "lockAspectRatio" in n) try { n.lockAspectRatio(); } catch { /* ältere Figma-Version */ }
    if (f.clipsContent !== undefined && "clipsContent" in n) n.clipsContent = f.clipsContent;
    if (f.isMask && "isMask" in n) { n.isMask = true; if (f.maskType && "maskType" in n) (n as RectangleNode).maskType = f.maskType; }
    if (f.constraints && "constraints" in n) n.constraints = f.constraints;
    if (f.description && "description" in n) (n as ComponentNode).description = f.description;
    if (f.styles) {
      const id = (k: keyof NonNullable<FNode["styles"]>) => { const s = f.styles![k]; return s ? styles.get(s)?.id : undefined; };
      const fill = id("fill"), stroke = id("stroke"), effect = id("effect");
      if (fill && "setFillStyleIdAsync" in n) await (n as RectangleNode).setFillStyleIdAsync(fill);
      if (stroke && "setStrokeStyleIdAsync" in n) await (n as RectangleNode).setStrokeStyleIdAsync(stroke);
      if (effect && "setEffectStyleIdAsync" in n) await (n as RectangleNode).setEffectStyleIdAsync(effect);
    }
    n.visible = f.visible;
    if (f.reactions?.length) reactions.push({ node: n, list: f.reactions });
    figmaIdByKey.set(f.key, n.id);
    created.set(f.id, n);
    nodes++;
  };

  const layout = (n: FrameNode | ComponentNode | ComponentSetNode, f: FNode) => {
    const l = f.layout;
    if (!l) return;
    n.layoutMode = l.layoutMode;
    if (l.layoutWrap === "WRAP" && l.layoutMode === "HORIZONTAL") n.layoutWrap = "WRAP";
    n.itemSpacing = l.itemSpacing;
    if (l.counterAxisSpacing !== undefined && n.layoutWrap === "WRAP") n.counterAxisSpacing = l.counterAxisSpacing;
    n.paddingTop = l.paddingTop; n.paddingRight = l.paddingRight; n.paddingBottom = l.paddingBottom; n.paddingLeft = l.paddingLeft;
    n.primaryAxisAlignItems = l.primaryAxisAlignItems;
    n.counterAxisAlignItems = l.counterAxisAlignItems;
    n.primaryAxisSizingMode = l.primaryAxisSizingMode;
    n.counterAxisSizingMode = l.counterAxisSizingMode;
    if (l.itemReverseZIndex) n.itemReverseZIndex = true;
    sizeLimits(n, f);
  };
  /** Mindest-/Höchstmaße: Figma lehnt sie außerhalb von Auto Layout ab, dann bleiben sie weg */
  const sizeLimits = (n: SceneNode, f: FNode) => {
    if (!f.sizeLimits) return;
    for (const [k, v] of Object.entries(f.sizeLimits)) {
      if (v === undefined || !(k in n)) continue;
      try { (n as unknown as Record<string, number>)[k] = v; } catch { warn("Manche Mindest- oder Höchstmaße ließen sich nicht setzen"); return; }
    }
  };
  const childProps = (parent: FNode, kids: FNode[]) => {
    if (!parent.layout) return;
    for (const k of kids) {
      const n = created.get(k.id) as AnyNode | undefined;
      if (n) sizeLimits(n, k);
      if (!n || !k.child) continue;
      if (k.child.layoutPositioning) { n.layoutPositioning = "ABSOLUTE"; n.relativeTransform = k.transform as Transform; }
      if (k.child.layoutGrow) n.layoutGrow = k.child.layoutGrow;
      if (k.child.layoutAlign) n.layoutAlign = k.child.layoutAlign;
    }
  };

  const text = (t: TextNode, f: FNode) => {
    const x = f.text!;
    applyTextStyle(t, x);
    t.characters = x.characters;
    t.textAlignHorizontal = x.textAlignHorizontal;
    t.textAlignVertical = x.textAlignVertical;
    for (const r of x.ranges) {
      if (r.end <= r.start || r.end > x.characters.length) continue;
      if (r.fontName) t.setRangeFontName(r.start, r.end, font(r.fontName));
      if (r.fontSize) t.setRangeFontSize(r.start, r.end, r.fontSize);
      if (r.fills) t.setRangeFills(r.start, r.end, paints(r.fills));
      if (r.letterSpacing) t.setRangeLetterSpacing(r.start, r.end, r.letterSpacing);
      if (r.lineHeight) t.setRangeLineHeight(r.start, r.end, r.lineHeight as LineHeight);
      if (r.textCase) t.setRangeTextCase(r.start, r.end, r.textCase);
      if (r.textDecoration) t.setRangeTextDecoration(r.start, r.end, r.textDecoration);
    }
  };

  /** Platzhalter-Rahmen, in dem Kinder entstehen, die danach gruppiert oder verknüpft werden */
  const holder = async (f: FNode, parent: Parent) => {
    const p = api.createFrame();
    parent.appendChild(p);
    p.fills = []; p.clipsContent = false;
    p.resize(Math.max(0.01, f.width), Math.max(0.01, f.height));
    p.relativeTransform = f.transform as Transform;
    for (const c of f.children ?? []) await build(c, p);
    return p;
  };

  const build = async (f: FNode, parent: Parent): Promise<void> => {
    switch (f.type) {
      case "GROUP": case "BOOLEAN_OPERATION": {
        const p = await holder(f, parent);
        const kids = [...p.children];
        const index = parent.children.indexOf(p);
        if (!kids.length) { p.remove(); return; }
        let g: GroupNode | BooleanOperationNode;
        if (f.type === "GROUP") g = api.group(kids, parent, index);
        else g = ({ UNION: api.union, SUBTRACT: api.subtract, INTERSECT: api.intersect, EXCLUDE: api.exclude } as const)[f.booleanOperation ?? "UNION"].call(api, kids, parent, index);
        p.remove();
        await common(g as AnyNode, f, { size: false, transform: false });
        return;
      }
      case "COMPONENT_SET": {
        const p = await holder(f, parent);
        const comps = p.children.filter((c): c is ComponentNode => c.type === "COMPONENT");
        const index = parent.children.indexOf(p);
        if (!comps.length) { p.remove(); warn(`Variantenset „${f.name}“ ohne Varianten übersprungen`); return; }
        const set = api.combineAsVariants(comps, parent, index);
        p.remove();
        await common(set as AnyNode, f);
        for (const c of f.children ?? []) { const n = created.get(c.id); if (n && n.parent === set) (n as ComponentNode).relativeTransform = c.transform as Transform; }
        layout(set, f);
        childProps(f, f.children ?? []);
        return;
      }
      case "INSTANCE": {
        const p = api.createFrame();
        parent.appendChild(p);
        p.fills = [];
        p.resize(Math.max(0.01, f.width), Math.max(0.01, f.height));
        p.relativeTransform = f.transform as Transform;
        created.set(f.id, p);
        pending.push({ f, placeholder: p });
        return;
      }
      case "TEXT": {
        const t = api.createText();
        parent.appendChild(t);
        if (f.text) text(t, f);
        t.textAutoResize = "NONE";
        await common(t as AnyNode, f);
        if (f.text) {
          t.textAutoResize = f.text.textAutoResize === "TRUNCATE" ? "TRUNCATE" : f.text.textAutoResize;
          if (f.text.maxLines) t.maxLines = f.text.maxLines;
        }
        return;
      }
      default: {
        const make: Record<string, () => SceneNode> = {
          FRAME: () => api.createFrame(), COMPONENT: () => api.createComponent(), SECTION: () => api.createSection(), RECTANGLE: () => api.createRectangle(),
          ELLIPSE: () => api.createEllipse(), LINE: () => api.createLine(), VECTOR: () => api.createVector(),
        };
        const n = make[f.type]?.();
        if (!n) { warn(`Ebenenart ${f.type} übersprungen`); return; }
        parent.appendChild(n);
        if (f.type === "VECTOR" && f.vectorPaths) (n as VectorNode).vectorPaths = f.vectorPaths;
        if (f.type === "SECTION") { (n as SectionNode).resizeWithoutConstraints(Math.max(0.01, f.width), Math.max(0.01, f.height)); }
        await common(n as AnyNode, f, f.type === "SECTION" ? { size: false } : {});
        if ("appendChild" in n) {
          for (const c of f.children ?? []) await build(c, n as unknown as Parent);
          if (f.type === "FRAME" || f.type === "COMPONENT") { layout(n as FrameNode, f); childProps(f, f.children ?? []); }
        }
        if (f.locked) n.locked = true;
      }
    }
  };

  let pageCount = 0;
  const pageFlows: { page: PageNode; flows: FigmaBundle["pages"][number]["flows"] }[] = [];
  for (const [i, p] of bundle.pages.entries()) {
    progress(`Seite ${i + 1}/${bundle.pages.length}: ${p.name}`);
    const page = api.createPage();
    page.name = p.name;
    if (p.background) page.backgrounds = [{ type: "SOLID", color: { r: p.background.r, g: p.background.g, b: p.background.b }, opacity: p.background.a, visible: true, blendMode: "NORMAL" }];
    if (typeof (page as PageNode & { loadAsync?: () => Promise<void> }).loadAsync === "function") await page.loadAsync();
    for (const f of p.nodes) await build(f, page);
    pageFlows.push({ page, flows: p.flows });
    pageCount++;
  }

  // ---------- Komponenten-Eigenschaften ----------
  /** Moqli-Eigenschafts-ID → Figmas Schlüssel („Name#123:0“) */
  const propKey = new Map<string, string>();
  const propType = new Map<string, string>();
  const allNodes: FNode[] = [];
  const collectAll = (list: FNode[]) => { for (const f of list) { allNodes.push(f); if (f.children) collectAll(f.children); } };
  for (const p of bundle.pages) collectAll(p.nodes);
  for (const f of allNodes) {
    if (!f.propertyDefs?.length) continue;
    const holder = created.get(f.id) as AnyNode | undefined;
    if (!holder || !("addComponentProperty" in holder)) continue;
    for (const d of f.propertyDefs) {
      try {
        let def: FPropValue | undefined = d.default;
        if (d.type === "INSTANCE_SWAP") def = created.get(String(d.default))?.id;
        if (def === undefined) { warn(`Eigenschaft „${d.name}“: Standard-Komponente fehlt`); continue; }
        const preferred = (d.preferred ?? []).map((id) => created.get(id) as AnyNode | undefined).filter((c) => c?.type === "COMPONENT").map((c) => ({ type: "COMPONENT", key: c.key }));
        const key: string = holder.addComponentProperty(d.name, d.type, def, preferred.length ? { preferredValues: preferred } : undefined);
        propKey.set(d.id, key);
        propType.set(d.id, d.type);
      } catch (e) { warn(`Eigenschaft „${d.name}“ an „${f.name}“: ${String(e)}`); }
    }
  }
  const refs = (n: AnyNode, f: FNode) => {
    if (!f.propertyRefs || !("componentPropertyReferences" in n)) return;
    const out: Record<string, string> = {};
    for (const [field, id] of Object.entries(f.propertyRefs)) { const k = propKey.get(id); if (k) out[field] = k; }
    if (Object.keys(out).length) try { n.componentPropertyReferences = out; } catch (e) { warn(`Bindung an Eigenschaft in „${f.name}“: ${String(e)}`); }
  };
  for (const f of allNodes) if (f.type !== "INSTANCE") { const n = created.get(f.id); if (n) refs(n, f); }
  /** Eigenschaftswerte einer Instanz in Figmas Schreibweise */
  const props = (v: Record<string, FPropValue> | undefined): Record<string, string | boolean> | undefined => {
    const out: Record<string, string | boolean> = {};
    for (const [id, val] of Object.entries(v ?? {})) {
      const k = propKey.get(id);
      if (!k) continue;
      if (propType.get(id) === "INSTANCE_SWAP") { const c = created.get(String(val)); if (c?.type === "COMPONENT") out[k] = c.id; }
      else out[k] = val;
    }
    return Object.keys(out).length ? out : undefined;
  };

  /** Override auf eine Ebene der Instanz (oder die Instanz selbst) anwenden */
  const applyOverride = async (target: AnyNode, o: FOverride) => {
    if (o.swapComponentId && target.type === "INSTANCE") { const sw = created.get(o.swapComponentId); if (sw?.type === "COMPONENT") (target as InstanceNode).swapComponent(sw); }
    if (o.properties && target.type === "INSTANCE") { const p = props(o.properties); if (p) target.setProperties(p); }
    if (o.name !== undefined) target.name = o.name;
    if (target.type === "TEXT" && (o.characters !== undefined || o.fontName || o.fontSize)) {
      const t = target as TextNode;
      const used = t.characters.length ? t.getRangeAllFontNames(0, t.characters.length) : [t.fontName as FontName];
      for (const fn of used) await api.loadFontAsync(fn);
      if (o.fontName) t.fontName = font(o.fontName);
      if (o.characters !== undefined) t.characters = o.characters;
      if (o.fontSize) t.fontSize = o.fontSize;
    }
    if (o.visible !== undefined) target.visible = o.visible;
    if (o.opacity !== undefined && "opacity" in target) target.opacity = o.opacity;
    if (o.fills && "fills" in target) target.fills = paints(o.fills);
    if (o.effects && "effects" in target) target.effects = effects(o.effects);
    if (o.layoutGrids && "layoutGrids" in target) target.layoutGrids = grids(o.layoutGrids);
    applyStroke(target, o);
    if (o.sizing && "primaryAxisSizingMode" in target && target.layoutMode !== "NONE") {
      if (o.sizing.primary) target.primaryAxisSizingMode = o.sizing.primary;
      if (o.sizing.counter) target.counterAxisSizingMode = o.sizing.counter;
    }
    if (o.child) {
      if (o.child.layoutPositioning) target.layoutPositioning = "ABSOLUTE";
      if (o.child.layoutGrow !== undefined) target.layoutGrow = o.child.layoutGrow;
      if (o.child.layoutAlign) target.layoutAlign = o.child.layoutAlign;
    }
    if (o.width !== undefined && o.height !== undefined && "resize" in target) {
      // nur feste Achsen: „Hug“ und „Füllen“ bemisst Figma selbst, resize() würde sie auf fest umstellen.
      // Texte mit automatischer Größe ebenso; bei automatischer Höhe nur die Breite
      const auto = target.type === "TEXT" ? target.textAutoResize : "NONE";
      const free = (axis: "Horizontal" | "Vertical") => { const v = target[`layoutSizing${axis}`]; return v === "HUG" || v === "FILL"; };
      const w = free("Horizontal") || auto === "WIDTH_AND_HEIGHT" ? target.width : o.width;
      const h = free("Vertical") || auto !== "NONE" ? target.height : o.height;
      if (w !== target.width || h !== target.height) try { target.resize(w, target.type === "LINE" ? 0 : h); } catch { /* nicht änderbar */ }
    }
    if (o.transform) target.relativeTransform = o.transform as Transform;
  };

  // ---------- Instanzen ----------
  progress("Setze Instanzen ein …");
  for (const { f, placeholder } of pending) {
    const comp = f.componentId ? created.get(f.componentId) : undefined;
    const parent = placeholder.parent as Parent | null;
    if (!parent) continue;
    if (!comp || comp.type !== "COMPONENT") { warn(`Instanz „${f.name}“: Komponente fehlt – Platzhalter bleibt`); placeholder.name = f.name; continue; }
    const inst = comp.createInstance();
    parent.insertChild(parent.children.indexOf(placeholder), inst);
    placeholder.remove();
    await common(inst as AnyNode, f);
    instances++;
    refs(inst, f);
    try { const p = props(f.properties); if (p) inst.setProperties(p); } catch (e) { warn(`Eigenschaften von „${f.name}“: ${String(e)}`); }
    for (const o of f.overrides ?? []) {
      const ids = o.path.map((k) => figmaIdByKey.get(k));
      if (ids.some((x) => !x)) { warn("Manche Overrides fanden ihre Ebene nicht"); continue; }
      const target = (ids.length ? await api.getNodeByIdAsync(`I${inst.id};${ids.map((x) => x!.replace(/^I/, "")).join(";")}`) : inst) as AnyNode | null;
      if (!target) { warn("Manche Overrides fanden ihre Ebene nicht"); continue; }
      try { await applyOverride(target, o); } catch (e) { warn(`Override in „${f.name}“: ${String(e)}`); }
      // Prototyp-Override: Reactions an der Ebene in der Instanz (leer = keine), gesetzt mit den übrigen Reactions
      if (o.reactions) reactions.push({ node: target as SceneNode, list: o.reactions });
    }
    if (f.child && parent.type !== "PAGE") {
      const n = inst as AnyNode;
      if (f.child.layoutPositioning) { n.layoutPositioning = "ABSOLUTE"; n.relativeTransform = f.transform as Transform; }
      if (f.child.layoutGrow) n.layoutGrow = f.child.layoutGrow;
      if (f.child.layoutAlign) n.layoutAlign = f.child.layoutAlign;
    }
    sizeLimits(inst, f);
  }

  // ---------- Prototyp ----------
  progress("Verknüpfe Prototyp …");
  const action = (a: FAction): Action | undefined => {
    if (a.type !== "NODE") return a as Action;
    const dest = created.get(a.destinationId);
    if (!dest) return undefined;
    return { type: "NODE", destinationId: dest.id, navigation: a.navigation, transition: a.transition as Transition | null, preserveScrollPosition: false } as Action;
  };
  for (const { node, list } of reactions) {
    const out = list.map((r) => ({ trigger: r.trigger as Trigger, actions: r.actions.map(action).filter((x): x is Action => !!x) })).filter((r) => r.actions.length);
    // leere Liste nur bei Overrides (Ebene in einer Instanz ohne die Reactions der Hauptkomponente)
    if ((!out.length && list.length) || !("setReactionsAsync" in node)) continue;
    try { await (node as FrameNode).setReactionsAsync(out as Reaction[]); } catch (e) { warn(`Prototyp von „${node.name}“: ${String(e)}`); }
  }
  for (const { page, flows } of pageFlows) {
    const starts = flows.map((fl) => ({ nodeId: created.get(fl.nodeId)?.id ?? "", name: fl.name, ...(fl.description ? { description: fl.description } : {}) })).filter((s) => s.nodeId);
    if (starts.length) try { page.flowStartingPoints = starts; } catch (e) { warn(`Abläufe: ${String(e)}`); }
  }
  if (pageFlows[0]) await api.setCurrentPageAsync(pageFlows[0].page);

  return { pages: pageCount, nodes, instances, images: imageHash.size, variables: vars.size, styles: styles.size, warnings };
}
