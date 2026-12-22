/**
 * Prototyp-Seite als lauffähiges React-Projekt (Vite, TypeScript, CSS-Module): jeder oberste Frame der Seite wird
 * ein Bildschirm (generateReactParts, Instanzen ausgeschrieben), die Interaktionen landen als Daten neben einer
 * kleinen Laufzeit, die per Ereignisdelegation Navigation, Overlays, Zurück, Links, Scrollen, Variablen, Modes und
 * Bedingungen ausführt. Bilder kommen nach public/assets.
 */
import {
  buildChildIndex, childrenOf, defaultModes, pageLayers, deviceProfile, exprVariables, isExprValue, overlayFor, resolveTree, resolveVariableAny, safeInsets, sizeClassFor, type ProtoExpr, type SizeClass,
  type MoqliDocument, type Node, type NodeId, type OverlaySettings, type PrototypeAction, type PrototypeInteraction, type ResolvedNode,
} from "@moqli/model";
import { codeLayerFiles, componentFiles, componentPropList, componentPropNames, generateReactParts, variableCssName, type ComponentCode } from "./index.ts";
import { PROJECT_LOTTIE, PROJECT_RUNTIME, PROJECT_RUNTIME_CSS } from "./react-runtime.ts";
import { PROJECT_SYNC } from "./react-sync.ts";

export interface ReactProjectOptions {
  pageId: NodeId;
  /** Projektname (package.json, Titel) */
  name?: string;
  /** Bildschirm zum Start; sonst der erste Startpunkt eines Ablaufs, sonst der erste Frame */
  start?: NodeId;
  /** Endung je Bild-Hash (aus dem MIME-Typ), Standard png */
  imageExt?: (hash: string) => string;
  /** Komponenten als eigene React-Komponenten mit Props (Standard); false schreibt Instanzen aus */
  components?: boolean;
  /** verfügbare Schriftdateien (z. B. der Organisation); benutzte Familien kommen nach public/fonts */
  fonts?: ProjectFont[];
  /** Herkunft für `npm run moqli:sync` (Server-Adresse und Datei) */
  source?: { server: string; fileId: string };
  /** App-Icon als PNG liegt bei (public/icons/icon-192.png, icon-512.png, apple-touch-icon.png) – siehe findAppIcon */
  appIconPng?: boolean;
}

/** App-Icon der Datei: Rahmen oder Komponente „App-Icon“ (auch „App Icon“, „AppIcon“, „Icon“ auf oberster Ebene) */
export function findAppIcon(doc: MoqliDocument): Node | undefined {
  const all = Object.values(doc.nodes).filter((n) => (n.type === "frame" || n.type === "component") && doc.nodes[n.parentId ?? ""]?.type === "page" && n.visible);
  return all.find((n) => /^app[-\s]?icon$/i.test(n.name.trim())) ?? all.find((n) => /app[-\s]?icon/i.test(n.name));
}

/** PNG-Größen des App-Icons (Pfad im Projekt, Kantenlänge) */
export const APP_ICON_FILES = [{ path: "public/icons/icon-192.png", size: 192 }, { path: "public/icons/icon-512.png", size: 512 }, { path: "public/icons/apple-touch-icon.png", size: 180 }];

/** Farbe als #rrggbb */
const hexOf = (c: { r: number; g: number; b: number }) => `#${[c.r, c.g, c.b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("")}`;

export interface ProjectFont { id: string; family: string; weight: number; italic: boolean; ext?: string }

export interface ReactProject {
  /** Pfad → Inhalt (ohne Bilder) */
  files: Record<string, string>;
  /** Bilder: Hash → Pfad im Projekt */
  assets: Record<string, string>;
  screens: { id: NodeId; name: string; component: string }[];
  /** erzeugte Komponenten (src/components) */
  components: { id: NodeId; name: string; props: ComponentCode["props"] }[];
  /** Schriftdateien: Schrift-ID → Pfad im Projekt */
  fontFiles: Record<string, string>;
  /** Dateien, die Moqli beim Aktualisieren überschreibt (Rest gehört dem Projekt und wird nur angelegt, wenn er fehlt) */
  generated: string[];
  start: NodeId;
  warnings: string[];
}

const VERSIONS = { lottie: "^5.12.2", react: "^19.3.1", reactDom: "^19.3.1", types: "^19.3.0", vite: "^8.3.5", pluginReact: "^6.2.1", typescript: "^5.9.3" };
const SCREEN_TYPES = new Set(["frame", "component", "component-set", "instance", "section"]);

/** Umlaute ausschreiben („Übersicht“ → Uebersicht), Akzente weg */
const fold = (s: string) => s.replace(/[ÄÖÜäöüß]/g, (c) => ({ Ä: "Ae", Ö: "Oe", Ü: "Ue", ä: "ae", ö: "oe", ü: "ue", ß: "ss" })[c]!).normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
const slug = (s: string) => fold(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "prototyp";
const pascal = (s: string) => {
  const p = fold(s).replace(/[^A-Za-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join("");
  return /^[A-Za-z]/.test(p) ? p : `Screen${p}`;
};
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const WEIGHTS: [RegExp, number][] = [[/thin|hairline/i, 100], [/extra ?light|ultra ?light/i, 200], [/light/i, 300], [/medium/i, 500], [/semi ?bold|demi ?bold/i, 600], [/extra ?bold|ultra ?bold/i, 800], [/bold/i, 700], [/black|heavy/i, 900]];
/** Gewicht und Kursiv aus einem Textstil */
function fontOf(st: { fontFamily?: string; fontStyle?: string; fontWeight?: number }): { family: string; weight: number; italic: boolean } | undefined {
  if (!st.fontFamily) return undefined;
  const style = st.fontStyle ?? "Regular";
  return { family: st.fontFamily, weight: st.fontWeight ?? WEIGHTS.find(([re]) => re.test(style))?.[1] ?? 400, italic: /italic|oblique/i.test(style) };
}

/** Eigene Datei neben dem erzeugten Code: reicht ihn durch, bis man ihn hier ersetzt oder erweitert */
const ownWrapper = (name: string, what: string) => `/*
 * ${what} – eigene Datei: Moqli legt sie einmal an und überschreibt sie beim Aktualisieren (npm run moqli:sync) nicht.
 * Der Entwurf steckt in ./generated/${name}.tsx. Hier anpassen, z. B. Daten anbinden oder Verhalten ergänzen:
 *
 *   import { ${name} as Entwurf, type ${name}Props } from "./generated/${name}";
 *   export function ${name}(props: ${name}Props) { return <Entwurf {...props} />; }
 */
export * from "./generated/${name}";
`;

/** Alle Aktionen (auch in Bedingungen) */
function eachAction(list: PrototypeAction[], fn: (a: PrototypeAction) => void) {
  for (const a of list) { fn(a); for (const b of a.branches ?? []) eachAction(b.actions, fn); }
}

export function buildReactProject(doc: MoqliDocument, opts: ReactProjectOptions): ReactProject {
  const page = doc.nodes[opts.pageId];
  if (!page || page.type !== "page") throw new Error("Seite nicht gefunden");
  const index = buildChildIndex(doc);
  const top = pageLayers(doc, page.id, index).filter((n) => n.visible && SCREEN_TYPES.has(n.type));
  // Komponenten und Sets auf der Seite sind Bausteine, keine Bildschirme (außer die Seite hat nur solche)
  const isComp = (n: { type: string }) => n.type === "component" || n.type === "component-set";
  // das App-Icon ist kein Bildschirm
  const iconId = findAppIcon(doc)?.id;
  const screensOnly = top.filter((n) => n.id !== iconId);
  const frames = screensOnly.some((n) => !isComp(n)) ? screensOnly.filter((n) => !isComp(n)) : screensOnly.length ? screensOnly : top;
  if (!frames.length) throw new Error("Die Seite hat keine Frames");
  const withComponents = opts.components !== false;
  const componentQueue: string[] = withComponents ? top.filter(isComp).map((n) => n.id) : [];
  const warnings: string[] = [];
  const unsupported = new Set<string>();

  const names = new Map<string, number>();
  const unique = (base: string) => { const i = names.get(base) ?? 0; names.set(base, i + 1); return i ? `${base}${i + 1}` : base; };

  const screens: ReactProject["screens"] = [];
  const meta: Record<string, { name: string; path: string; width: number; height: number; device?: { group: string; fit: "screen" | "scroll"; safe: { top: number; right: number; bottom: number; left: number } } }> = {};
  const paths = new Set<string>();
  const pathFor = (name: string) => { const b = slug(name); let p = b; for (let i = 2; paths.has(p); i++) p = `${b}-${i}`; paths.add(p); return p; };
  const interactions: Record<string, { screen: string; list: PrototypeInteraction[] }> = {};
  const usedVars = new Set<string>();
  const images = new Set<string>();
  const usedFonts = new Map<string, { family: string; weight: number; italic: boolean }>();
  const addFonts = (n: { text?: { style: object; runs?: { style?: object }[] } }) => {
    if (!n.text) return;
    for (const st of [n.text.style, ...(n.text.runs ?? []).map((r) => r.style ?? {})]) {
      const f = fontOf(st as Parameters<typeof fontOf>[0]);
      if (f) usedFonts.set(`${f.family.toLowerCase()}|${f.weight}|${f.italic}`, f);
    }
  };
  const files: Record<string, string> = {};

  /** Interaktionen ohne „Wechseln zu“ auf Hover-, Gedrückt- und Fokus-Varianten (die übernimmt CSS) */
  const pseudo = new Map<string, boolean>();
  const isPseudo = (id: string) => {
    if (!pseudo.has(id)) pseudo.set(id, !!componentPropNames(doc, id, index)?.states.some((x) => x.variant.id === id));
    return pseudo.get(id)!;
  };
  /** Overlay ohne eigene Frames je Größenklasse: Gerätefassungen des Ziels (versionGroup) einsetzen – entschieden wird zur Laufzeit */
  const withTwins = (a: PrototypeAction): PrototypeAction => {
    if ((a.type !== "overlay" && a.type !== "swap-overlay") || a.adaptive || !a.target) return a;
    const by: Partial<Record<SizeClass, string>> = {};
    for (const w of [390, 800, 1280]) { const t = overlayFor(doc, a, w).target; if (t && t !== a.target) by[sizeClassFor(w)] = t; }
    return Object.keys(by).length ? { ...a, adaptive: { [sizeClassFor(doc.nodes[a.target]?.size.x ?? 0)]: a.target, ...by } } : a;
  };
  const strip = (list: PrototypeAction[]): PrototypeAction[] => list.filter((a) => !(a.type === "change-to" && a.target && isPseudo(a.target)))
    .map((a) => (a.branches ? { ...a, branches: a.branches.map((b) => ({ ...b, actions: strip(b.actions) })) } : withTwins(a)));
  const clean = (list: PrototypeInteraction[]) => list.map((i) => ({ ...i, actions: strip(i.actions) })).filter((i) => i.actions.length);
  const sameSet = (comp: string, target: string) => {
    if (comp === target) return true;
    const a = doc.nodes[comp]?.parentId, b = doc.nodes[target]?.parentId;
    return !!a && a === b && doc.nodes[a]?.type === "component-set";
  };
  /** Variablen und nicht umgesetzte Auslöser einer Liste von Interaktionen */
  const scan = (list: PrototypeInteraction[]) => {
    for (const i of list) {
      eachAction(i.actions, (a) => {
        if (a.variableId) usedVars.add(a.variableId);
        if (a.type === "keyboard") unsupported.add("Bildschirmtastatur (im Browser öffnet sie das Gerät selbst)");
        const vars = (e: unknown): void => {
          if (!e || typeof e !== "object") return;
          if ("var" in (e as object)) usedVars.add(String((e as { var: string }).var));
          for (const x of (e as { args?: unknown[] }).args ?? []) vars(x);
        };
        vars(a.value);
        for (const b of a.branches ?? []) vars(b.condition);
      });
    }
  };
  /** Instanzen, deren Variante die Laufzeit wechselt: Adresse → Startvariante und eigene Interaktionen */
  const hosts: Record<string, { component: string; own: PrototypeInteraction[]; variants?: string[] }> = {};
  const hostSets = new Set<string>();

  for (const f of frames) {
    const tree = resolveTree(doc, f.id, { children: index, includeBoundHidden: true });
    if (!tree) continue;
    const component = unique(pascal(f.name));
    // Interaktionen und gebundene Texte einsammeln
    const walk = (r: ResolvedNode) => {
      // eigene Interaktionen, an Instanzen dazu die der Komponente (wie im Player); nicht in verschachtelten Instanzen
      const own = clean(r.node.prototype?.interactions ?? []);
      const comp = r.node.type === "instance" && r.node.component && !r.address.includes(";") ? r.node.component.componentId : undefined;
      const inherited = comp ? clean(doc.nodes[comp]?.prototype?.interactions ?? []).filter((i) => !own.some((o) => o.trigger === i.trigger)) : [];
      const list = [...own, ...inherited];
      if (list.length) {
        interactions[r.address] = { screen: f.id, list };
        scan(list);
        // „Wechseln zu“: die Instanz selbst wechselt die Variante (Ziel im selben Set)
        let host = false;
        for (const i of list) eachAction(i.actions, (a) => {
          if (a.type !== "change-to" || !a.target) return;
          if (comp && sameSet(comp, a.target)) host = true;
          else unsupported.add("Variante wechseln an inneren Ebenen einer Instanz (nur an der Instanz selbst)");
        });
        if (host && comp) { hosts[r.address] = { component: comp, own }; hostSets.add(doc.nodes[comp]!.parentId && doc.nodes[doc.nodes[comp]!.parentId!]?.type === "component-set" ? doc.nodes[comp]!.parentId! : comp); }
      }
      if (r.node.textVariable) usedVars.add(r.node.textVariable);
      if (r.node.visibleVariable) usedVars.add(r.node.visibleVariable);
      addFonts(r.node);
      if (r.node.prototype?.scrollBehavior) unsupported.add("fixierte und klebende Ebenen beim Scrollen");
      for (const p of [...r.node.fills, ...(r.node.stroke?.paints ?? [])]) if (p.type === "image" && p.imageHash) { images.add(p.imageHash); if (p.media) images.add(p.media.hash); }
      r.children.forEach(walk);
    };
    walk(tree);
    // Instanzen mit Interaktionen auf inneren Ebenen bleiben ausgeschrieben (die Laufzeit braucht deren Adressen)
    const innerInteraction = (address: string) => Object.keys(interactions).some((k) => k !== address && (k.startsWith(`${address};`) || k.startsWith(`${address}/`)));
    const parts = generateReactParts(doc, tree, {
      styling: "css", instances: withComponents ? "component" : "inline", componentName: component, codeImport: (c) => `../../code/${c}`,
      instanceLayout: true, lists: true, componentImport: (c) => `../../components/${c}`, inlineInstance: (r) => innerInteraction(r.address),
      variantHost: (r) => !!hosts[r.address], runtimeImport: "../../moqli/runtime", lottieImport: "../../moqli/Lottie",
      sameHost: (a, b) => JSON.stringify(hosts[a.address]?.own) === JSON.stringify(hosts[b.address]?.own),
      attrs: (r) => {
        const a: Record<string, string> = {};
        const list = interactions[r.address]?.list;
        if (list) { a["data-moqli"] = r.address; if (list.some((i) => i.trigger === "click" || i.trigger === "press" || i.trigger === "drag")) a["data-moqli-click"] = ""; }
        if (r.node.prototype?.scroll) a["data-scroll"] = r.node.prototype.scroll;
        if (r.node.textVariable && r.node.type === "text") a["data-text-var"] = r.node.textVariable;
        const vis = r.node.visibleVariable ? doc.variables[r.node.visibleVariable] : undefined;
        if (vis) { a["data-visible-var"] = vis.id; a["data-visible-css"] = variableCssName(vis); }
        return Object.keys(a).length ? a : undefined;
      },
    });
    componentQueue.push(...parts.components);
    // erzeugt (wird beim Aktualisieren überschrieben) und eine eigene Hülle daneben (bleibt)
    files[`src/screens/generated/${component}.tsx`] = parts.tsx;
    files[`src/screens/generated/${component}.module.css`] = `${parts.css ?? ""}\n`;
    files[`src/screens/${component}.tsx`] = ownWrapper(component, `Bildschirm „${f.name}“`);
    // Code-Ebenen als eigene Komponenten (gleiche Komponente auf mehreren Bildschirmen nur einmal)
    for (const [c, code] of Object.entries(parts.code ?? {})) for (const [path, text] of Object.entries(codeLayerFiles(c, code))) {
      const key = `src/code/${path}`;
      if (files[key] !== undefined && files[key] !== text) warnings.push(`Zwei Code-Ebenen heißen „${c}“ – nur eine ist im Projekt (Ebene umbenennen)`);
      else files[key] = text;
    }
    screens.push({ id: f.id, name: f.name, component });
    const prof = deviceProfile(f.device?.profile);
    const devH = prof ? (f.device?.landscape && prof.group !== "desktop" ? prof.width : prof.height) : 0;
    meta[f.id] = {
      name: f.name, path: pathFor(f.name), width: Math.round(f.size.x), height: Math.round(f.size.y),
      ...(prof ? { device: { group: prof.group, fit: f.size.y > devH + 1 ? "scroll" as const : "screen" as const, safe: safeInsets(f.device) } } : {}),
      ...(f.prototype?.overlay ? { overlay: overlayData(f.prototype.overlay) } : {}),
    };
  }

  // Komponenten (auch die, die andere Komponenten verwenden)
  const comp = componentFiles(doc, componentQueue, { children: index, dir: "src/components/generated", componentImport: (c) => `../${c}`, lottieImport: "../../moqli/Lottie" });
  Object.assign(files, comp.files);
  for (const c of comp.components) files[`src/components/${c.name}.tsx`] = ownWrapper(c.name, `Komponente „${doc.nodes[c.id]?.name ?? c.name}“`);
  warnings.push(...comp.warnings);
  const components: ReactProject["components"] = comp.components.map((c) => ({ ...c, props: componentPropList(doc, c.id, index) }));
  // Bilder der Komponenten (auch wenn sie auf keinem Bildschirm vorkommen)
  const imgs = (r: ResolvedNode) => { addFonts(r.node); for (const p of [...r.node.fills, ...(r.node.stroke?.paints ?? [])]) if (p.type === "image" && p.imageHash) { images.add(p.imageHash); if (p.media) images.add(p.media.hash); } r.children.forEach(imgs); };
  for (const c of comp.components) { const t = resolveTree(doc, c.id, { children: index, includeBoundHidden: true }); if (t) imgs(t); }

  // Varianten der wechselnden Instanzen: Props je Variante und deren Interaktionen
  const variantProps: Record<string, Record<string, string | boolean>> = {};
  const variantInteractions: Record<string, PrototypeInteraction[]> = {};
  for (const id of hostSets) {
    const names = componentPropNames(doc, id, index);
    if (!names) continue;
    for (const h of Object.values(hosts)) if (names.variants.some((v) => v.id === h.component)) h.variants = names.variants.map((v) => v.id);
    names.variants.forEach((v, k) => {
      const props: Record<string, string | boolean> = {};
      for (const [axis, a] of names.axes) { const val = names.parsed[k]![axis]; if (val !== undefined) props[a.ident] = a.boolean ? val === "true" : val; }
      variantProps[v.id] = props;
      const list = clean(v.prototype?.interactions ?? []);
      if (list.length) { variantInteractions[v.id] = list; scan(list); }
    });
  }
  // Ziele, die nicht auf der Seite liegen
  for (const { list } of Object.values(interactions)) for (const i of list) eachAction(i.actions, (a) => {
    if ((a.type === "navigate" || a.type === "overlay" || a.type === "swap-overlay") && a.target && !meta[a.target]) {
      warnings.push(`Ziel „${doc.nodes[a.target]?.name ?? a.target}“ liegt nicht als Frame auf dieser Seite – die Aktion bleibt ohne Wirkung`);
    }
  });
  for (const u of unsupported) warnings.push(`Nicht umgesetzt: ${u}`);

  // Schriften: je benutztem Schnitt die passende Datei (gleiche Familie, Kursiv bevorzugt gleich, nächstes Gewicht)
  const fontFiles: Record<string, string> = {};
  const faces: string[] = [];
  const missing = new Set<string>();
  for (const f of [...usedFonts.values()].sort((a, b) => a.family.localeCompare(b.family) || a.weight - b.weight)) {
    const cands = (opts.fonts ?? []).filter((x) => x.family.toLowerCase() === f.family.toLowerCase());
    if (!cands.length) { missing.add(f.family); continue; }
    const best = [...cands].sort((a, b) => (Number(a.italic !== f.italic) - Number(b.italic !== f.italic)) || Math.abs(a.weight - f.weight) - Math.abs(b.weight - f.weight))[0]!;
    if (fontFiles[best.id]) continue;
    const ext = best.ext ?? "ttf";
    const file = `${slug(best.family)}-${best.weight}${best.italic ? "-italic" : ""}.${ext}`;
    fontFiles[best.id] = `public/fonts/${file}`;
    const format = ext === "woff2" ? "woff2" : ext === "woff" ? "woff" : ext === "otf" ? "opentype" : "truetype";
    faces.push(`@font-face {\n  font-family: ${JSON.stringify(best.family)};\n  src: url("/fonts/${file}") format("${format}");\n  font-weight: ${best.weight};\n  font-style: ${best.italic ? "italic" : "normal"};\n  font-display: swap;\n}`);
  }
  if (missing.size) warnings.push(`Schriften nicht im Projekt (in Moqli unter Verwaltung › Schriften hochladen oder im System installieren): ${[...missing].sort().join(", ")}`);

  // Variablen: Startwerte (Standard-Modes) und Werte je Mode für „Mode wechseln“
  const defaults = defaultModes(doc);
  const variables: Record<string, { name: string; type: string; value: unknown; expr?: ProtoExpr }> = {};
  // Berechnete Variablen rechnen im Code weiter, wenn ihre Formel in allen Modes gleich ist; ihre Bausteine kommen mit
  const formulaOf = (id: string): ProtoExpr | undefined => {
    const v = doc.variables[id];
    const vals = v ? Object.values(v.valuesByMode) : [];
    if (!vals.length || !vals.every(isExprValue)) return undefined;
    const first = JSON.stringify(vals[0]);
    return vals.every((x) => JSON.stringify(x) === first) ? (vals[0] as { expr: ProtoExpr }).expr : undefined;
  };
  for (const q = [...usedVars]; q.length;) {
    const f = formulaOf(q.pop()!);
    if (f) for (const d of exprVariables(f)) if (!usedVars.has(d)) { usedVars.add(d); q.push(d); }
  }
  for (const id of usedVars) {
    const v = doc.variables[id];
    if (!v) continue;
    const expr = formulaOf(id);
    variables[id] = { name: v.name, type: v.type, value: resolveVariableAny(doc, id, defaults) ?? "", ...(expr ? { expr } : {}) };
  }
  const modes: Record<string, Record<string, Record<string, unknown>>> = {};
  for (const { list } of Object.values(interactions)) for (const i of list) eachAction(i.actions, (a) => {
    if (a.type !== "set-mode" || !a.collectionId) return;
    const c = doc.variableCollections[a.collectionId];
    if (!c) return;
    modes[c.id] ??= {};
    for (const m of c.modes) {
      const values: Record<string, unknown> = {};
      for (const id of Object.keys(variables)) if (doc.variables[id]?.collectionId === c.id) values[id] = resolveVariableAny(doc, id, { ...defaults, [c.id]: m.id });
      modes[c.id]![m.id] = values;
    }
  });

  const flows = frames.filter((f) => f.prototype?.start && meta[f.id]).map((f) => ({ name: f.prototype!.start!.name, screen: f.id }));
  const start = opts.start && meta[opts.start] ? opts.start : flows[0]?.screen ?? screens[0]!.id;
  const title = opts.name ?? page.name;
  const startNode = doc.nodes[start];
  const bgPaint = startNode?.fills.find((f) => f.type === "solid" && f.visible !== false);
  const bg = bgPaint && bgPaint.type === "solid" ? hexOf(bgPaint.color) : "#ffffff";
  const accent = (() => {
    for (const v of Object.values(doc.variables)) if (v.type === "color" && /prim|akzent|accent|brand|marke/i.test(v.name)) { const c = resolveVariableAny(doc, v.id, defaultModes(doc)); if (c && typeof c === "object" && "r" in c) return hexOf(c as { r: number; g: number; b: number }); }
    return "#3b5bdb";
  })();
  const short = title.length > 12 ? title.split(/[\s–-]+/)[0]!.slice(0, 12) : title;
  const pkg = slug(title);

  const data = { title, start, flows, screens: meta, interactions, variables, modes, hosts, variantProps, variantInteractions };
  files["src/prototype.json"] = `${JSON.stringify(data, null, 2)}\n`;
  files["src/moqli/runtime.tsx"] = PROJECT_RUNTIME;
  files["src/moqli/runtime.css"] = PROJECT_RUNTIME_CSS;
  // Lottie-Animationen (Bildfüllungen mit Lottie): kleine Komponente auf lottie-web
  const usesLottie = Object.entries(files).some(([p, t]) => p.endsWith(".tsx") && t.includes("<MoqliLottie "));
  if (usesLottie) files["src/moqli/Lottie.tsx"] = PROJECT_LOTTIE;
  files["src/fonts.css"] = `/* Schriften aus Moqli – Lizenz der Schriften vor der Veröffentlichung prüfen */\n${faces.join("\n\n")}${faces.length ? "\n" : ""}`;
  files["src/screens/index.ts"] = [
    "// erzeugt von Moqli: Bildschirme je Frame-ID (die eigenen Dateien daneben werden verwendet)",
    `import type { ComponentType } from "react";`,
    ...screens.map((s) => `import { ${s.component} } from "./${s.component}";`),
    "",
    "export const screens: Record<string, ComponentType> = {",
    ...screens.map((s) => `  ${JSON.stringify(s.id)}: ${s.component},`),
    "};",
    "",
  ].join("\n");
  files["src/App.tsx"] = [
    `import { Prototype, type PrototypeData } from "./moqli/runtime";`,
    `import data from "./prototype.json";`,
    `import { screens } from "./screens";`,
    "",
    "export default function App() {",
    "  return <Prototype data={data as unknown as PrototypeData} screens={screens} />;",
    "}",
    "",
  ].join("\n");
  files["src/main.tsx"] = [
    `import { StrictMode } from "react";`,
    `import { createRoot } from "react-dom/client";`,
    `import App from "./App";`,
    `import "./fonts.css";`,
    "",
    `createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);`,
    "",
    "// Installierbar und offline nutzbar (nur im fertigen Build)",
    `if (import.meta.env.PROD && "serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});`,
    "",
  ].join("\n");
  files["src/vite-env.d.ts"] = `/// <reference types="vite/client" />\n`;
  files["index.html"] = `<!doctype html>
<html lang="de">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="${bg}" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="${startNode?.device?.statusBar === "light" ? "black-translucent" : "default"}" />
    <meta name="apple-mobile-web-app-title" content="${esc(short)}" />
    <link rel="manifest" href="./manifest.webmanifest" />
    <link rel="icon" href="${opts.appIconPng ? "./icons/icon-192.png" : "./icons/icon.svg"}" />
    ${opts.appIconPng ? `<link rel="apple-touch-icon" href="./icons/apple-touch-icon.png" />` : `<link rel="apple-touch-icon" href="./icons/icon.svg" />`}
    <title>${esc(title)}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`;
  files["package.json"] = `${JSON.stringify({
    name: pkg, private: true, version: "0.1.0", type: "module",
    scripts: { dev: "vite", build: "tsc --noEmit && vite build", preview: "vite preview", "moqli:sync": "node scripts/moqli-sync.mjs" },
    dependencies: { react: VERSIONS.react, "react-dom": VERSIONS.reactDom, ...(usesLottie ? { "lottie-web": VERSIONS.lottie } : {}) },
    devDependencies: { "@types/react": VERSIONS.types, "@types/react-dom": VERSIONS.types, "@vitejs/plugin-react": VERSIONS.pluginReact, typescript: VERSIONS.typescript, vite: VERSIONS.vite },
  }, null, 2)}\n`;
  files["vite.config.ts"] = `import { defineConfig } from "vite";\nimport react from "@vitejs/plugin-react";\n\nexport default defineConfig({ plugins: [react()] });\n`;
  files["tsconfig.json"] = `${JSON.stringify({
    compilerOptions: {
      target: "ES2022", lib: ["ES2022", "DOM", "DOM.Iterable"], module: "ESNext", moduleResolution: "bundler", jsx: "react-jsx",
      strict: true, resolveJsonModule: true, isolatedModules: true, noEmit: true, skipLibCheck: true, types: ["vite/client"],
    },
    include: ["src"],
  }, null, 2)}\n`;
  files[".gitignore"] = "node_modules/\ndist/\n";
  files["README.md"] = [
    `# ${title}`,
    "",
    `Prototyp aus Moqli: Seite „${page.name}“ mit ${screens.length} Bildschirm${screens.length === 1 ? "" : "en"}.`,
    "",
    "```bash",
    "npm install",
    "npm run dev",
    "```",
    "",
    "## Aufbau",
    "",
    "- `src/screens/` – je oberstem Frame ein Bildschirm; `src/components/` – Komponenten mit Props",
    "- `…/generated/` – der Entwurf aus Moqli (wird beim Abgleich überschrieben); die Dateien daneben gehören dir",
    "- Listen gleichartiger Instanzen kommen aus Daten: jeder Bildschirm nimmt sie als Props (z. B. `aufgabeItems`)",
    "- `src/prototype.json` – Startbildschirm, Abläufe, Interaktionen, Variablen",
    "- `src/moqli/runtime.tsx` – führt die Interaktionen aus (Navigation, Overlays, Zurück, Links, Scrollen, Variablen, Modes, Bedingungen)",
    "- `public/assets/` – Bilder",
    "",
    "## Navigation im eigenen Code",
    "",
    "Jeder Bildschirm hat eine Adresse (`#/pfad`, siehe `src/prototype.json`). In eigenen Dateien:",
    "",
    "```tsx",
    "import { useMoqli, ScreenLink } from \"../moqli/runtime\";",
    "const { navigate, back, vars, setVar } = useMoqli();",
    "navigate(\"uebersicht\"); // ID, Pfad oder Name",
    "<ScreenLink to=\"uebersicht\">Zur Übersicht</ScreenLink>",
    "```",
    "",
    "## Aktualisieren aus Moqli",
    "",
    "```bash",
    "MOQLI_TOKEN=mqk_… npm run moqli:sync",
    "```",
    "",
    "Überschreibt nur die erzeugten Dateien (Liste in `moqli.json`), legt neue Bildschirme und Komponenten samt eigener Datei an und lässt eigene Dateien unverändert. Das Zugriffstoken gibt es in Moqli unter Konto › Zugriffstokens.",
    "",
    Object.keys(fontFiles).length ? "- `public/fonts/` und `src/fonts.css` – Schriften aus Moqli (Lizenz vor der Veröffentlichung prüfen)" : "Schriften werden nicht mitgeliefert: fehlende Schriften im System installieren oder per CSS einbinden.",
    ...(warnings.length ? ["", "## Hinweise", "", ...warnings.map((w) => `- ${w}`)] : []),
    "",
  ].join("\n");

  const ext = opts.imageExt ?? (() => "png");
  const assets: Record<string, string> = {};
  for (const h of images) assets[h] = `public/assets/${h}.${ext(h)}`;
  // Bildpfade in den CSS-Modulen und Videos/Lottie in den Komponenten auf die Dateien mit Endung umstellen
  for (const [p, text] of Object.entries(files)) {
    if (p.endsWith(".module.css")) files[p] = text.replace(/url\(\/assets\/([A-Za-z0-9]+)\)/g, (m, h: string) => (assets[h] ? `url(/assets/${h}.${ext(h)})` : m));
    else if (p.endsWith(".tsx")) files[p] = text.replace(/"\/assets\/([A-Za-z0-9]+)"/g, (m, h: string) => (assets[h] ? `"/assets/${h}.${ext(h)}"` : m));
  }
  files["scripts/moqli-sync.mjs"] = PROJECT_SYNC;

  // Installierbare Web-App (PWA): Manifest, Icon, Service Worker; Farben aus dem Startbildschirm
  files["public/manifest.webmanifest"] = `${JSON.stringify({
    name: title, short_name: short, start_url: ".", scope: ".", display: "standalone", orientation: "any", background_color: bg, theme_color: bg, lang: "de",
    icons: opts.appIconPng
      ? [{ src: "icons/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" }, { src: "icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }]
      : [{ src: "icons/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  }, null, 2)}\n`;
  if (!opts.appIconPng) {
    const letter = esc((title.trim()[0] ?? "M").toUpperCase());
    files["public/icons/icon.svg"] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="${accent}"/><text x="256" y="256" dy=".35em" text-anchor="middle" font-family="system-ui, sans-serif" font-size="280" font-weight="700" fill="#ffffff">${letter}</text></svg>\n`;
  }
  files["public/sw.js"] = [
    "// erzeugt von Moqli: einfacher Offline-Cache (zuerst Netz, sonst Cache)",
    "const CACHE = \"moqli-app-v1\";",
    "self.addEventListener(\"install\", (e) => { self.skipWaiting(); });",
    "self.addEventListener(\"activate\", (e) => { e.waitUntil(self.clients.claim()); });",
    "self.addEventListener(\"fetch\", (e) => {",
    "  const req = e.request;",
    "  if (req.method !== \"GET\" || new URL(req.url).origin !== self.location.origin) return;",
    "  e.respondWith(fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return res; }).catch(() => caches.match(req).then((r) => r ?? caches.match(\"./\"))));",
    "});",
    "",
  ].join("\n");
  const generated = [
    ...Object.keys(files).filter((f) => f.includes("/generated/") || f.startsWith("src/code/") || f.startsWith("src/moqli/") || f.startsWith("scripts/") || f.startsWith("public/icons/") || f === "public/manifest.webmanifest" || f === "public/sw.js"
      || f === "src/prototype.json" || f === "src/fonts.css" || f === "src/screens/index.ts"),
    ...Object.values(assets), ...Object.values(fontFiles),
    ...(opts.appIconPng ? APP_ICON_FILES.map((f) => f.path) : []),
  ].sort();
  files["moqli.json"] = `${JSON.stringify({ server: opts.source?.server ?? "", fileId: opts.source?.fileId ?? "", pageId: page.id, ...(opts.start ? { start: opts.start } : {}), generated }, null, 2)}\n`;
  return { files, assets, screens, components, fontFiles, generated, start, warnings };
}

/** wie `OverlayData` in der Laufzeit */
interface OverlayData { position?: string; offset?: { x: number; y: number }; background?: string | null; closeOnOutside?: boolean }

/** Overlay-Einstellungen eines Ziel-Frames für die Laufzeit (Farbe als CSS) */
function overlayData(o: OverlaySettings): OverlayData {
  const bg = o.background;
  return {
    ...(o.position ? { position: o.position } : {}),
    ...(o.offset ? { offset: { x: Math.round(o.offset.x), y: Math.round(o.offset.y) } } : {}),
    ...(bg === null ? { background: null } : bg ? { background: `rgba(${Math.round(bg.r * 255)}, ${Math.round(bg.g * 255)}, ${Math.round(bg.b * 255)}, ${Math.round(bg.a * 1000) / 1000})` } : {}),
    ...(o.closeOnOutside === false ? { closeOnOutside: false } : {}),
  };
}
