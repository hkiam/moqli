/**
 * Lesewerkzeuge für den Designset-Agent (Skill designset-agent): Texte eines Teilbaums, Messen, Vergleichen zweier
 * Teilbäume, Stile, Kommentare und das Ändern von Annotationen – über REST (/api/q/<name>) und MCP.
 * Alles rein lesend außer update_annotation (Rolle Entwickeln, Scope write wie add_annotation).
 */
import { z } from "zod";
import { ANNOTATION_PROPERTIES } from "@moqli/io-code";
import type { Effect, LayoutGrid, MoqliDocument, Paint, Style, Variable } from "@moqli/model";
import { compactAnnotation, libraryNames, type Query, type QueryContext } from "./queries.ts";
import { currentHead } from "./allpages.ts";
import { childLayers, findLayer, fontOf, layoutOf, lineHeightOf, letterSpacingOf, mainComponent, namePath, overriddenFields, pageBox, paintText, r2, rootLayer, styleNames, bindingNames, type Layer, type LayerDoc } from "./layers.ts";

const define = <S extends z.ZodRawShape>(q: Query<S>): Query<S> => q;
const fileId = z.string().describe("Datei-ID aus list_files");
const nodeId = z.string().describe('Knoten-ID (z. B. "3:4") oder Adresse innerhalb einer Instanz ("70:78;59:5042")');
const notFound = (what: string) => Object.assign(new Error(`${what} nicht gefunden`), { statusCode: 404 });

async function layerOf(ctx: QueryContext, file: string, address: string, more: string[] = []) {
  // große Dateien: nur die Seiten der Knoten samt Hülle (docs/19 Phase 4, Strang S)
  const d = await ctx.loadDocFor(file, [address, ...more]);
  const l = findLayer(d, address);
  if (!l) throw notFound(`Knoten ${address}`);
  return { d, l };
}

/** Elternebene (auch für echte Knoten, deren Weg nicht mitgeführt wird); Seiten zählen nicht */
function parentLayer(d: LayerDoc, l: Layer): Layer | undefined {
  if (l.parent) return l.parent;
  const p = l.node.parentId ? d.document.nodes[l.node.parentId] : undefined;
  return p && p.type !== "page" && p.type !== "document" ? rootLayer(d, p.id) : undefined;
}

type Box = { x: number; y: number; width: number; height: number };
const right = (b: Box) => b.x + b.width, bottom = (b: Box) => b.y + b.height;
/** Abstand zweier Bereiche auf einer Achse: positiv = Lücke, negativ = Überlappung */
const axisGap = (a0: number, a1: number, b0: number, b1: number) => (b0 >= a1 ? b0 - a1 : a0 >= b1 ? a0 - b1 : -(Math.min(a1, b1) - Math.max(a0, b0)));
const boxOut = (b: Box) => ({ pageX: r2(b.x), pageY: r2(b.y), width: r2(b.width), height: r2(b.height) });

/** Alle Ebenen eines Teilbaums (Tiefensuche, Reihenfolge wie im Ebenenbaum) mit Budget */
function walkLayers(d: LayerDoc, root: Layer, opts: { includeHidden: boolean; budget: number; maxDepth?: number }, visit: (l: Layer, depth: number) => void): { truncated: boolean } {
  let budget = opts.budget;
  const rec = (l: Layer, depth: number): boolean => {
    if (depth >= (opts.maxDepth ?? 64)) return true;
    for (const c of childLayers(d, l)) {
      if (!opts.includeHidden && c.hidden) continue;
      if (--budget < 0) return false;
      visit(c, depth + 1);
      if (!rec(c, depth + 1)) return false;
    }
    return true;
  };
  return { truncated: !rec(root, 0) };
}

// ---------- Stile ----------

const varName = (vars: Record<string, Variable>) => (id: string) => vars[id]?.name ?? `${id} (fehlt)`;

function effectText(e: Effect): string {
  const off = e.visible ? "" : " (aus)";
  if (e.type === "drop-shadow" || e.type === "inner-shadow") return `${e.type} ${r2(e.offset.x)} ${r2(e.offset.y)} ${r2(e.radius)} ${r2(e.spread)} ${paintText({ type: "solid", color: e.color, opacity: 1, visible: true, blendMode: "normal" })}${off}`;
  if (e.type === "layer-blur" || e.type === "background-blur") return `${e.type} ${r2(e.radius)}${off}`;
  return `${e.type}${off}`;
}

const gridText = (g: LayoutGrid) => `${g.pattern}${g.count !== undefined ? ` ${g.count}` : ""} size ${r2(g.size)} gutter ${r2(g.gutter)} offset ${r2(g.offset)} ${g.alignment}${g.visible ? "" : " (aus)"}`;

function styleValue(s: Style, name: (id: string) => string): unknown {
  switch (s.type) {
    case "paint": {
      const vars = (s.paints ?? []).flatMap((p: Paint) => (p.type === "solid" && p.variable ? [name(p.variable.variableId)] : []));
      return { paints: (s.paints ?? []).map(paintText), ...(vars.length ? { variables: vars } : {}) };
    }
    case "text": {
      const t = s.text;
      if (!t) return {};
      return {
        fontFamily: t.fontFamily, fontStyle: t.fontStyle, fontWeight: t.fontWeight ?? 400, fontSize: t.fontSize,
        lineHeight: lineHeightOf(t), letterSpacing: letterSpacingOf(t.letterSpacing),
        ...(t.textCase ? { textCase: t.textCase } : {}), ...(t.textDecoration ? { textDecoration: t.textDecoration } : {}),
        ...(s.paragraphSpacing ? { paragraphSpacing: s.paragraphSpacing } : {}),
      };
    }
    case "effect": return { effects: (s.effects ?? []).map(effectText) };
    case "grid": return { grids: (s.grids ?? []).map(gridText) };
  }
}

// ---------- Vergleich ----------

/** Werte einer Ebene für compare_nodes (gerundet, knapp) */
function snapshot(doc: MoqliDocument, l: Layer, isRoot: boolean, libs: Map<string, string>): Record<string, unknown> {
  const n = l.node;
  const s: Record<string, unknown> = { type: n.type, visible: n.visible, width: r2(n.size.x), height: r2(n.size.y) };
  if (!isRoot) { s["x"] = r2(n.transform[4]); s["y"] = r2(n.transform[5]); }
  const layout = layoutOf(n, l.parent?.node);
  if (layout) s["layout"] = layout;
  if (n.fills.length) s["fill"] = n.fills.map(paintText).join(", ");
  if (n.stroke?.paints.length) s["stroke"] = `${n.stroke.paints.map(paintText).join(", ")} ${r2(n.stroke.weight)} ${n.stroke.align}`;
  if (n.cornerRadius) s["radius"] = n.cornerRadius;
  if (n.opacity !== 1) s["opacity"] = r2(n.opacity);
  if (n.effects.length) s["effects"] = n.effects.map(effectText).join(", ");
  if (n.text) { s["text"] = n.text.characters; s["font"] = fontOf(n); }
  if (n.component) { const m = mainComponent(doc, n.component.componentId, libs); s["component"] = "variantName" in m ? `${m.name} (${m.variantName})` : (m as { name?: string }).name ?? m.id; }
  const st = styleNames(doc, n), b = bindingNames(doc, n);
  if (st) s["styles"] = st;
  if (b) s["bindings"] = b;
  return s;
}

/** Pfadschlüssel je Ebene: Namen ab der Wurzel, gleichnamige Geschwister mit „#2“, „#3“ … */
function keyed(d: LayerDoc, root: Layer, maxDepth: number, budget: number) {
  const out = new Map<string, Layer>();
  let left = budget, truncated = false;
  const rec = (l: Layer, key: string, depth: number) => {
    if (depth >= maxDepth) return;
    const seen = new Map<string, number>();
    for (const c of childLayers(d, l)) {
      if (--left < 0) { truncated = true; return; }
      const k = (seen.get(c.node.name) ?? 0) + 1;
      seen.set(c.node.name, k);
      const ck = `${key ? key + " / " : ""}${c.node.name}${k > 1 ? `#${k}` : ""}`;
      out.set(ck, c);
      rec(c, ck, depth + 1);
    }
  };
  rec(root, "", 0);
  return { map: out, truncated };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---------- Kommentare ----------

interface ApiComment {
  id: string; threadId: string | null; author: { id: string; name: string } | null; body: string; pageId: string | null; nodeAddress: string | null;
  x: number | null; y: number | null; offsetX: number | null; offsetY: number | null; resolved: boolean; resolvedAt: string | null; createdAt: string;
  editedAt: string | null; via: string | null; agent: { id: string | null; name: string } | null; reactions: { emoji: string; users: unknown[] }[]; attachments: unknown[];
}

const authorOf = (c: ApiComment) => (c.agent ? `${c.agent.name} (Agent)` : c.author?.name ?? "unbekannt");

/** Liegt die Adresse im Teilbaum von `root` (gleich, in derselben Instanz darunter oder echter Nachfahre)? */
function inSubtree(doc: MoqliDocument, address: string, root: string): boolean {
  if (address === root || address.startsWith(root + "/") || address.startsWith(root + ";")) return true;
  if (root.includes(";")) return false;
  let cur = doc.nodes[address.split(";")[0]!];
  for (let i = 0; cur && i < 1000; i++) { if (cur.id === root) return true; cur = cur.parentId ? doc.nodes[cur.parentId] : undefined; }
  return false;
}

export const readQueries = [
  define({
    name: "get_texts",
    title: "Texte eines Teilbaums",
    description: "Alle Textebenen eines Frames oder Teilbaums, auch in Instanzen (Ersatz für figma-texte.mjs): je Text address, path (Namen der Elternebenen ab der Wurzel), characters, bounds {pageX,pageY,width,height} auf der Seite, fontFamily, fontStyle, fontWeight, fontSize, lineHeight (px, \"auto\" oder \"150%\"), letterSpacing, textStyle (Name des Textstils), mixed (gemischte Abschnitte, Details in get_node textRuns), stringKey, visible:false (selbst oder über eine Elternebene ausgeblendet, nur mit includeHidden), overridden (in Instanzen: vom Master abweichende Felder, fehlt = Master-Standard). query filtert auf Inhalt oder Ebenennamen. groupByParent fasst nach Elternpfad zusammen. Höchstens limit Texte (truncated = gekürzt; count = Zahl aller Treffer, soweit durchsucht).",
    input: {
      fileId, nodeId,
      query: z.string().max(200).optional().describe("Nur Texte, deren Inhalt oder Name dies enthält (Groß-/Kleinschreibung egal)"),
      includeHidden: z.boolean().default(false).describe("Auch ausgeblendete Texte (mit visible:false)"),
      groupByParent: z.boolean().default(false).describe("Nach Elternpfad gruppieren"),
      limit: z.number().int().min(1).max(5000).default(500),
    },
    async run(ctx, { fileId, nodeId, query, includeHidden, groupByParent, limit }) {
      const { d, l: root } = await layerOf(ctx, fileId, nodeId);
      const q = query?.toLowerCase();
      const texts: (Record<string, unknown> & { path: string[]; parent: string })[] = [];
      let count = 0;
      const one = (l: Layer) => {
        const n = l.node;
        if (!n.text) return;
        if (q && !n.text.characters.toLowerCase().includes(q) && !n.name.toLowerCase().includes(q)) return;
        count++;
        if (texts.length >= limit) return;
        const style = styleNames(d.document, n)?.["text"];
        const over = overriddenFields(l);
        texts.push({
          address: l.address, name: n.name, path: namePath(l, root), parent: l.parent?.address ?? "", characters: n.text.characters,
          bounds: boxOut(pageBox(l)), ...fontOf(n),
          ...(style ? { textStyle: style } : {}), ...(n.text.runs?.length ? { mixed: true } : {}), ...(n.text.key ? { stringKey: n.text.key } : {}),
          ...(l.hidden ? { visible: false } : {}), ...(over.length ? { overridden: over } : {}),
        });
      };
      if (root.node.text && (includeHidden || !root.hidden)) one(root);
      const { truncated: scanCut } = walkLayers(d, root, { includeHidden, budget: 200_000 }, one);
      const truncated = scanCut || count > texts.length;
      const head = { root: { address: root.address, name: root.node.name }, count, ...(truncated ? { truncated: true, hint: scanCut ? "Teilbaum zu groß – kleineren Ausschnitt wählen" : `Nur ${texts.length} von ${count} Texten – limit erhöhen oder query nutzen` } : {}) };
      if (!groupByParent) return { json: { ...head, texts: texts.map(({ parent: _p, ...t }) => t) } };
      const groups = new Map<string, { path: string[]; parent: string; texts: unknown[] }>();
      for (const { path, parent, ...t } of texts) {
        const k = path.join("\u0000");
        const g = groups.get(k) ?? { path, parent, texts: [] };
        g.texts.push(t);
        groups.set(k, g);
      }
      return { json: { ...head, groups: [...groups.values()] } };
    },
  }),

  define({
    name: "measure",
    title: "Abstände messen",
    description: "Misst rein lesend (ohne Annotation), so wie der Renderer die Ebenen legt – auch Ebenen in Instanzen. Eine Ebene (nodeId): insets = Abstände zu den Kanten des Elternteils, content = Abstand der sichtbaren Kinder zu den eigenen Kanten (gemessener Innenabstand), gaps = Lücken zwischen aufeinanderfolgenden sichtbaren Kindern (horizontal/vertical, negativ = Überlappung; axis aus Auto Layout oder geschätzt), layout = deklarierte Rohwerte zum Vergleich. Kinder ohne Fläche (z. B. _spacer mit Höhe 0,01) sind mit zeroArea markiert, absolute mit absolute. Zwei Ebenen (nodeId und otherId): horizontal/vertical = Abstand (negativ = Überlappung), overlap (Schnittfläche oder null), align = Kantenversatz der zweiten gegenüber der ersten (left, right, top, bottom, centerX, centerY), aligned = Kanten mit Versatz unter 0,5 px, contains. Alle Werte in px, Lage auf der Seite.",
    input: { fileId, nodeId, otherId: nodeId.optional().describe("Zweite Ebene für den Abstand zwischen zwei Ebenen") },
    async run(ctx, { fileId, nodeId, otherId }) {
      const { d, l } = await layerOf(ctx, fileId, nodeId, otherId ? [otherId] : []);
      const a = pageBox(l);
      const ref = (x: Layer) => ({ address: x.address, name: x.node.name, bounds: boxOut(pageBox(x)) });
      if (otherId) {
        const o = findLayer(d, otherId);
        if (!o) throw notFound(`Knoten ${otherId}`);
        const b = pageBox(o);
        const ix = Math.max(a.x, b.x), iy = Math.max(a.y, b.y), ir = Math.min(right(a), right(b)), ib = Math.min(bottom(a), bottom(b));
        const align = {
          left: r2(b.x - a.x), right: r2(right(b) - right(a)), top: r2(b.y - a.y), bottom: r2(bottom(b) - bottom(a)),
          centerX: r2(b.x + b.width / 2 - (a.x + a.width / 2)), centerY: r2(b.y + b.height / 2 - (a.y + a.height / 2)),
        };
        const inside = (p: Box, q: Box) => q.x >= p.x - 0.01 && q.y >= p.y - 0.01 && right(q) <= right(p) + 0.01 && bottom(q) <= bottom(p) + 0.01;
        return { json: {
          a: ref(l), b: ref(o),
          horizontal: r2(axisGap(a.x, right(a), b.x, right(b))), vertical: r2(axisGap(a.y, bottom(a), b.y, bottom(b))),
          overlap: ir > ix && ib > iy ? { pageX: r2(ix), pageY: r2(iy), width: r2(ir - ix), height: r2(ib - iy) } : null,
          align, aligned: Object.entries(align).filter(([, v]) => Math.abs(v) < 0.5).map(([k]) => k),
          ...(inside(a, b) ? { contains: "a enthält b" } : inside(b, a) ? { contains: "b enthält a" } : {}),
        } };
      }
      const p = parentLayer(d, l);
      const pb = p ? pageBox(p) : undefined;
      const kids = childLayers(d, l).filter((c) => c.node.visible);
      const boxes = kids.map((c) => ({ c, b: pageBox(c), zero: c.node.size.x < 0.5 || c.node.size.y < 0.5, absolute: !!c.node.layoutChild?.absolute && !!(l.node.autoLayout || l.node.grid) }));
      const flow = boxes.filter((x) => !x.absolute);
      let axis: string | undefined = l.node.autoLayout?.direction ?? (l.node.grid ? "grid" : undefined);
      if (!axis && flow.length > 1) {
        let h = 0, v = 0;
        for (let i = 1; i < flow.length; i++) { const x = flow[i - 1]!.b, y = flow[i]!.b; if (axisGap(x.y, bottom(x), y.y, bottom(y)) < 0) h++; if (axisGap(x.x, right(x), y.x, right(y)) < 0) v++; }
        axis = h > v ? "horizontal (geschätzt)" : v > h ? "vertical (geschätzt)" : "frei";
      }
      const content = flow.length ? {
        left: r2(Math.min(...flow.map((x) => x.b.x)) - a.x), top: r2(Math.min(...flow.map((x) => x.b.y)) - a.y),
        right: r2(right(a) - Math.max(...flow.map((x) => right(x.b)))), bottom: r2(bottom(a) - Math.max(...flow.map((x) => bottom(x.b)))),
      } : undefined;
      const gaps = flow.slice(1).map((x, i) => {
        const prev = flow[i]!;
        return { from: prev.c.node.name, to: x.c.node.name, fromAddress: prev.c.address, toAddress: x.c.address, horizontal: r2(axisGap(prev.b.x, right(prev.b), x.b.x, right(x.b))), vertical: r2(axisGap(prev.b.y, bottom(prev.b), x.b.y, bottom(x.b))) };
      });
      const layout = layoutOf(l.node, p?.node);
      return { json: {
        node: ref(l),
        ...(p && pb ? { parent: { address: p.address, name: p.node.name, insets: { left: r2(a.x - pb.x), top: r2(a.y - pb.y), right: r2(right(pb) - right(a)), bottom: r2(bottom(pb) - bottom(a)) } } } : {}),
        ...(layout ? { layout } : {}),
        children: boxes.map((x) => ({ address: x.c.address, name: x.c.node.name, bounds: boxOut(x.b), ...(x.zero ? { zeroArea: true } : {}), ...(x.absolute ? { absolute: true } : {}) })),
        ...(axis ? { axis } : {}),
        ...(content ? { content } : {}),
        gaps,
      } };
    },
  }),

  define({
    name: "compare_nodes",
    title: "Zwei Teilbäume vergleichen",
    description: "Hält zwei Teilbäume gegeneinander (z. B. zwei Varianten einer Komponente, Master gegen Instanz, Screen gegen Kopie) – auch Adressen in Instanzen. Ebenen werden über den Namenspfad zugeordnet (gleichnamige Geschwister als „Name#2“). Ergebnis: onlyLeft / onlyRight (Pfade, die nur auf einer Seite vorkommen), differences [{path, field, left, right}] für type, visible, width, height, x, y (relativ zum Elternteil), layout (Rohwerte), fill, stroke, radius, opacity, effects, text, font, component (Hauptkomponente und Variante), styles, bindings; path \"\" = die beiden Wurzeln (ohne Lage). Höchstens limit Unterschiede (truncated), je Seite höchstens 5000 Ebenen bis depth.",
    input: {
      fileId, leftId: nodeId.describe("Linke Ebene"), rightId: nodeId.describe("Rechte Ebene"),
      depth: z.number().int().min(0).max(30).default(12), limit: z.number().int().min(1).max(1000).default(200),
    },
    async run(ctx, { fileId, leftId, rightId, depth, limit }) {
      const d = await ctx.loadDocFor(fileId, [leftId, rightId]);
      const L = findLayer(d, leftId), R = findLayer(d, rightId);
      if (!L) throw notFound(`Knoten ${leftId}`);
      if (!R) throw notFound(`Knoten ${rightId}`);
      const libs = await libraryNames(ctx, fileId);
      const lm = keyed(d, L, depth, 5000), rm = keyed(d, R, depth, 5000);
      const differences: { path: string; field: string; left: unknown; right: unknown }[] = [];
      let total = 0;
      const diff = (path: string, a: Layer, b: Layer, root: boolean) => {
        const x = snapshot(d.document, a, root, libs), y = snapshot(d.document, b, root, libs);
        for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
          if (same(x[k], y[k])) continue;
          total++;
          if (differences.length < limit) differences.push({ path, field: k, left: x[k] ?? null, right: y[k] ?? null });
        }
      };
      diff("", L, R, true);
      const onlyLeft: string[] = [], onlyRight: string[] = [];
      for (const [k, a] of lm.map) { const b = rm.map.get(k); if (b) diff(k, a, b, false); else onlyLeft.push(k); }
      for (const k of rm.map.keys()) if (!lm.map.has(k)) onlyRight.push(k);
      // nur oberste fehlende Pfade nennen (Kinder fehlender Ebenen fehlen mit)
      const top = (list: string[]) => list.filter((p) => !list.some((q) => q !== p && p.startsWith(q + " / ")));
      const ol = top(onlyLeft), or = top(onlyRight);
      const truncated = total > differences.length || lm.truncated || rm.truncated || ol.length > limit || or.length > limit;
      return { json: {
        left: { address: L.address, name: L.node.name }, right: { address: R.address, name: R.node.name },
        compared: [...lm.map.keys()].filter((k) => rm.map.has(k)).length + 1,
        identical: !total && !ol.length && !or.length,
        onlyLeft: ol.slice(0, limit), onlyRight: or.slice(0, limit), differences,
        ...(truncated ? { truncated: true, differenceCount: total } : {}),
      } };
    },
  }),

  define({
    name: "list_styles",
    title: "Stile auflisten",
    description: "Text-, Farb-, Effekt- und Rasterstile der Datei und der eingebundenen Bibliotheken mit ihren Werten: paint {paints (Hex, Verläufe), variables}, text {fontFamily, fontStyle, fontWeight, fontSize, lineHeight, letterSpacing, textCase?, textDecoration?, paragraphSpacing?}, effect {effects}, grid {grids}. library = Name der Bibliothek, notInFile = in der Bibliothek, noch nicht in die Datei übernommen (propose_changes textStyle/fillStyle übernimmt ihn). Höchstens limit Einträge (truncated).",
    input: {
      fileId, type: z.enum(["paint", "text", "effect", "grid"]).optional(), query: z.string().max(200).optional().describe("Filter auf den Namen"),
      includeLibraries: z.boolean().default(true), limit: z.number().int().min(1).max(5000).default(500),
    },
    async run(ctx, { fileId, type, query, includeLibraries, limit }) {
      // Stile und Variablen stehen im Kopf: große Dateien ohne Seiten (Strang AK)
      const d = { document: (await currentHead(ctx, fileId))?.head ?? (await ctx.loadDoc(fileId)).document };
      const q = query?.toLowerCase();
      const libs = await libraryNames(ctx, fileId);
      const keep = (s: Style) => (!type || s.type === type) && (!q || s.name.toLowerCase().includes(q));
      const sort = (a: Style, b: Style) => (a.position ?? "￿").localeCompare(b.position ?? "￿") || a.name.localeCompare(b.name);
      const item = (s: Style, name: (id: string) => string, extra: Record<string, unknown>) => ({
        id: s.id, name: s.name, type: s.type, ...(s.description ? { description: s.description } : {}), value: styleValue(s, name),
        ...(s.deprecated ? { deprecated: s.deprecated } : {}), ...extra,
      });
      const local = Object.values(d.document.styles ?? {});
      const out: unknown[] = local.filter(keep).sort(sort).map((s) => item(s, varName(d.document.variables), s.library ? { library: libs.get(s.library.id) ?? s.library.name ?? s.library.id } : {}));
      if (includeLibraries) {
        const have = new Set(local.flatMap((s) => [s.library ? `${s.library.id}:${s.library.key}` : "", s.key ?? ""]).filter(Boolean));
        for (const lib of (await ctx.libraries.list(ctx.principal, fileId)).filter((x) => x.enabled)) {
          const snap = await ctx.libraries.snapshot(ctx.principal, lib.fileId).catch(() => undefined);
          if (!snap) continue;
          const vars = Object.fromEntries(snap.variables.map((v) => [v.id, v]));
          for (const s of snap.styles.filter(keep).sort(sort)) {
            if (have.has(`${lib.fileId}:${s.key ?? s.id}`) || have.has(`${lib.fileId}:${s.id}`) || (s.key && have.has(s.key))) continue;
            out.push(item(s, varName(vars), { library: snap.name, notInFile: true }));
          }
        }
      }
      return { json: { styles: out.slice(0, limit), ...(out.length > limit ? { truncated: true, total: out.length } : {}) } };
    },
  }),

  define({
    name: "list_comments",
    title: "Kommentare lesen",
    description: "Kommentarfäden einer Datei (älteste zuerst): je Faden id, status (open/resolved), author (Agenten mit „(Agent)“), createdAt, body, anchor {nodeId (Adresse, auch in Instanzen), name, pageId, x, y, offsetX, offsetY}, resolvedAt, replies [{id, author, createdAt, body, editedAt?}], reactions (Anzahl je Emoji). Filter: nodeId (Fäden an dieser Ebene oder darin), status. Höchstens limit Fäden (truncated). Antworten mit add_comment(threadId).",
    input: {
      fileId, nodeId: nodeId.optional().describe("Nur Fäden an dieser Ebene oder Ebenen darin"),
      status: z.enum(["open", "resolved", "all"]).default("all"), limit: z.number().int().min(1).max(1000).default(200),
    },
    async run(ctx, { fileId, nodeId, status, limit }) {
      const all = await ctx.api<ApiComment[]>("GET", `/api/files/${fileId}/comments`);
      // Namen und Teilbaum-Prüfung brauchen nur die Seiten der verankerten Ebenen (große Dateien: deren Seitenpaket)
      const anchors = all.flatMap((c) => (c.nodeAddress ? [c.nodeAddress] : []));
      const d = anchors.length ? await ctx.loadDocFor(fileId, anchors) : undefined;
      const replies = new Map<string, ApiComment[]>();
      for (const c of all) if (c.threadId) replies.set(c.threadId, [...(replies.get(c.threadId) ?? []), c]);
      const roots = all.filter((c) => !c.threadId)
        .filter((c) => status === "all" || (status === "resolved") === c.resolved)
        .filter((c) => !nodeId || (!!c.nodeAddress && !!d && inSubtree(d.document, c.nodeAddress, nodeId)));
      const nameOf = (address: string) => (d ? (address.includes(";") ? findLayer(d, address)?.node.name : d.document.nodes[address]?.name) : undefined);
      const threads = roots.slice(0, limit).map((c) => {
        const name = c.nodeAddress ? nameOf(c.nodeAddress) : undefined;
        const anchor = Object.fromEntries(Object.entries({ nodeId: c.nodeAddress, name, pageId: c.pageId, x: c.x, y: c.y, offsetX: c.offsetX, offsetY: c.offsetY }).filter(([, v]) => v !== null && v !== undefined));
        const reactions = Object.fromEntries(c.reactions.map((r) => [r.emoji, r.users.length]));
        return {
          id: c.id, status: c.resolved ? "resolved" : "open", author: authorOf(c), createdAt: c.createdAt, body: c.body,
          anchor, ...(c.nodeAddress && !name ? { missing: true } : {}), ...(c.resolvedAt ? { resolvedAt: c.resolvedAt } : {}),
          ...(c.editedAt ? { editedAt: c.editedAt } : {}), ...(Object.keys(reactions).length ? { reactions } : {}),
          ...(c.attachments.length ? { attachments: c.attachments.length } : {}),
          replies: (replies.get(c.id) ?? []).map((x) => ({ id: x.id, author: authorOf(x), createdAt: x.createdAt, body: x.body, ...(x.editedAt ? { editedAt: x.editedAt } : {}) })),
        };
      });
      return { json: { threads, ...(roots.length > limit ? { truncated: true, total: roots.length } : {}) } };
    },
  }),

  define({
    name: "update_annotation",
    title: "Annotation ändern",
    description: `Ändert eine Annotation (ID aus list_annotations): text (Notiz, "" leert), properties (ersetzt die angehefteten Eigenschaften, Auswahl aus ${ANNOTATION_PROPERTIES.join(", ")}), category (Kategorie-ID, null = ohne Kategorie). Fehlende Felder bleiben. Braucht Rolle Entwickeln und Scope write (wie add_annotation).`,
    input: {
      fileId, id: z.string().uuid(), text: z.string().max(2000).optional(), properties: z.array(z.enum(ANNOTATION_PROPERTIES)).optional(),
      category: z.string().max(64).regex(/^[a-z0-9-]*$/).nullable().optional().describe("Kategorie-ID, z. B. development; null entfernt sie"),
    },
    action: "develop",
    async run(ctx, { fileId, id, text, properties, category }) {
      if (!(await ctx.roundtrip.annotations(fileId)).some((a) => a.id === id)) throw notFound("Annotation");
      if (text === undefined && properties === undefined && category === undefined) throw Object.assign(new Error("text, properties oder category angeben"), { statusCode: 400 });
      return { json: compactAnnotation(await ctx.roundtrip.updateAnnotation(ctx.principal, id, { text, properties, category })) };
    },
  }),
];

