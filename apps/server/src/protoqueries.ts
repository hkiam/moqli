/**
 * Prototyp über REST (/api/q/<name>) und MCP: Interaktionen lesen und setzen – mit Variablen, Bedingungen und
 * Ausdrücken als Text (`{Zähler} + 1`). Arbeitet auf dem Live-Stand.
 */
import { z } from "zod";
import {
  ExprError, findVariableByName, nodeOfYDoc, refreshFromYDoc, parseExpr, setNodeFields, SPRING_PRESETS, EASING_PRESETS, SHEET_DETENTS,
  buildChildIndex, effectiveInteractions, findByAddress, isPartial, prototypeGraph, prototypeLayers, prototypeScreens, setInstanceInteractions,
  type MoqliDocument, type Node, type OpAction, type OpInteraction, type PrototypeAction, type PrototypeInfo, type PrototypeInteraction, type ProtoExpr,
} from "@moqli/model";
import { describeAction, describeInteraction, describeOverlay, namePath, nodeInteractionTargets, originOf } from "./protoinfo.ts";
import { packageForNodes } from "./scopedread.ts";
import { buildCodeProject } from "./codeproject.ts";
import { buildComposeProject, buildReactNativeProject, buildReactProject, buildSwiftUIProject, findAppIcon } from "@moqli/io-code";
import { loadLiveDocument } from "./livedocument.ts";
import type { Query } from "./queries.ts";

const define = <S extends z.ZodRawShape>(q: Query<S>): Query<S> => q;
const fileId = z.uuid().describe("Datei-ID");
const bad = (msg: string) => Object.assign(new Error(msg), { statusCode: 400 });
const notFound = (what: string) => Object.assign(new Error(`${what} nicht gefunden`), { statusCode: 404 });

const TRIGGERS = ["click", "hover", "press", "mouse-enter", "mouse-leave", "after-delay", "drag", "key", "swipe-left", "swipe-right", "swipe-up", "swipe-down", "long-press", "pull-to-refresh"] as const;
const ACTION_TYPES = ["navigate", "change-to", "overlay", "swap-overlay", "back", "close", "url", "scroll-to", "set-variable", "set-mode", "conditional", "keyboard"] as const;
const SPRINGS = ["gentle", "quick", "bouncy", "slow", "ios-smooth", "ios-snappy", "ios-bouncy", "material-standard", "material-fast", "material-expressive"] as const;

const transitionInput = z.object({
  type: z.enum(["instant", "dissolve", "smart-animate", "move-in", "move-out", "push", "slide-in", "slide-out"]),
  duration: z.number().min(0).max(10).default(0.3),
  direction: z.enum(["left", "right", "top", "bottom"]).optional(),
  easing: z.union([z.tuple([z.number(), z.number(), z.number(), z.number()]), z.enum(["ease-out", "ease-in", "ease-in-out", "linear", "ios-default", "material-standard", "material-emphasized-decelerate", "material-emphasized-accelerate"])]).optional(),
  spring: z.union([z.enum(SPRINGS), z.object({ mass: z.number().positive(), stiffness: z.number().positive(), damping: z.number().min(0) })]).optional(),
});

interface ActionIn {
  type: (typeof ACTION_TYPES)[number]; target?: string | undefined; url?: string | undefined; transition?: z.infer<typeof transitionInput> | undefined;
  variable?: string | undefined; value?: string | undefined; collection?: string | undefined; mode?: string | undefined;
  branches?: { if?: string | undefined; actions: ActionIn[] }[] | undefined;
  sheet?: { detents?: number[] | undefined; grabber?: boolean | undefined; dismissible?: boolean | undefined } | undefined;
  keyboard?: "show" | "hide" | "toggle" | undefined;
}
const actionInput: z.ZodType<ActionIn> = z.lazy(() => z.object({
  type: z.enum(ACTION_TYPES),
  target: z.string().optional().describe("Ziel: Frame (navigate/overlay), Variante (change-to), Ebene (scroll-to)"),
  url: z.string().optional(),
  transition: transitionInput.optional(),
  variable: z.string().optional().describe("set-variable: ID oder Name der Variable"),
  value: z.string().optional().describe("set-variable: Ausdruck, z. B. {Zähler} + 1, \"Text\", true"),
  collection: z.string().optional().describe("set-mode: ID oder Name der Collection"),
  mode: z.string().optional().describe("set-mode: ID oder Name des Modes"),
  branches: z.array(z.object({ if: z.string().optional().describe("Bedingung; ohne = Sonst"), actions: z.array(actionInput) })).optional(),
  sheet: z.object({ detents: z.array(z.number().min(0.1).max(1)).min(1).max(4).optional().describe("Rastpunkte als Anteil der Bildschirmhöhe, Standard [0.5, 0.92] wie iOS medium/large"), grabber: z.boolean().optional(), dismissible: z.boolean().optional() }).optional().describe("overlay: als Sheet von unten (ziehbar zwischen den Rastpunkten, nach unten wegwischen)"),
  keyboard: z.enum(["show", "hide", "toggle"]).optional().describe("keyboard: Bildschirmtastatur des Geräts"),
}));

const EASE: Record<string, [number, number, number, number]> = { "ease-out": [0, 0, 0.58, 1], "ease-in": [0.42, 0, 1, 1], "ease-in-out": [0.42, 0, 0.58, 1], linear: [0, 0, 1, 1], ...EASING_PRESETS };
const SCREEN = new Set(["frame", "component", "instance", "section"]);

/** Eingabe → Aktion (Ziele und Variablen geprüft, Ausdrücke gelesen) */
/** Ziele (`target`) aller Aktionen, auch verschachtelt – deren Teilbäume braucht der Plan (Seitenpaket, Strang S) */
function actionTargets(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) actionTargets(x, out);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k === "target" && typeof x === "string") out.push(x); else actionTargets(x, out); }
  return out;
}

function toAction(doc: MoqliDocument, a: ActionIn, path: string): PrototypeAction {
  const expr = (text: string | undefined, what: string): ProtoExpr => {
    if (text === undefined) throw bad(`${path}: ${what} fehlt`);
    try { return parseExpr(text, doc); } catch (e) { throw bad(`${path}: ${e instanceof ExprError ? e.message : String(e)}`); }
  };
  const target = () => {
    if (!a.target) throw bad(`${path}: target fehlt`);
    const n = doc.nodes[a.target];
    if (!n) throw bad(`${path}: Ziel ${a.target} gibt es nicht`);
    if ((a.type === "navigate" || a.type === "overlay" || a.type === "swap-overlay") && (!SCREEN.has(n.type) || doc.nodes[n.parentId ?? ""]?.type !== "page")) throw bad(`${path}: ${a.target} ist kein oberster Frame`);
    if (a.type === "change-to" && n.type !== "component") throw bad(`${path}: ${a.target} ist keine Variante (Komponente)`);
    return n.id;
  };
  const tr = a.transition && a.transition.type !== "instant" ? {
    type: a.transition.type, duration: a.transition.duration,
    ...(a.transition.direction ? { direction: a.transition.direction } : {}),
    ...(a.transition.easing ? { easing: typeof a.transition.easing === "string" ? EASE[a.transition.easing]! : a.transition.easing } : {}),
    ...(a.transition.spring ? { spring: typeof a.transition.spring === "string" ? SPRING_PRESETS[a.transition.spring] : a.transition.spring } : {}),
  } : undefined;
  switch (a.type) {
    case "overlay": {
      if (!a.sheet) return { type: a.type, target: target(), ...(tr ? { transition: tr } : {}) };
      const detents = [...new Set(a.sheet.detents ?? [SHEET_DETENTS.medium, SHEET_DETENTS.large])].sort((x, y) => x - y);
      return { type: "overlay", target: target(), transition: tr ?? { type: "move-in", direction: "bottom", duration: 0.4, spring: SPRING_PRESETS["ios-smooth"] }, sheet: { detents, grabber: a.sheet.grabber ?? true, dismissible: a.sheet.dismissible ?? true } };
    }
    case "keyboard": return { type: "keyboard", keyboard: a.keyboard ?? "toggle" };
    case "navigate": case "swap-overlay": case "change-to": case "scroll-to":
      return { type: a.type, target: target(), ...(tr ? { transition: tr } : {}) };
    case "back": case "close": return { type: a.type };
    case "url":
      if (!a.url || !/^https?:\/\//i.test(a.url)) throw bad(`${path}: url muss mit http(s):// beginnen`);
      return { type: "url", url: a.url };
    case "set-variable": {
      const v = a.variable ? (doc.variables[a.variable] ?? findVariableByName(doc, a.variable)) : undefined;
      if (!v) throw bad(`${path}: Variable „${a.variable ?? ""}“ gibt es nicht`);
      if (v.type === "color") throw bad(`${path}: Farbvariablen lassen sich nicht setzen (Mode wechseln verwenden)`);
      return { type: "set-variable", variableId: v.id, value: expr(a.value, "value") };
    }
    case "set-mode": {
      const want = (a.collection ?? "").toLowerCase();
      const c = Object.values(doc.variableCollections).find((x) => x.id === a.collection || x.name.toLowerCase() === want);
      if (!c) throw bad(`${path}: Collection „${a.collection ?? ""}“ gibt es nicht`);
      const m = c.modes.find((x) => x.id === a.mode || x.name.toLowerCase() === (a.mode ?? "").toLowerCase());
      if (!m) throw bad(`${path}: Mode „${a.mode ?? ""}“ gibt es in ${c.name} nicht`);
      return { type: "set-mode", collectionId: c.id, modeId: m.id };
    }
    case "conditional": {
      const branches = (a.branches ?? []).map((b, i) => ({
        ...(b.if !== undefined && b.if.trim() ? { condition: expr(b.if, "if") } : {}),
        actions: b.actions.map((x, k) => toAction(doc, x, `${path}.branches[${i}].actions[${k}]`)),
      }));
      if (!branches.length) throw bad(`${path}: branches fehlen`);
      return { type: "conditional", branches };
    }
  }
}

/** set_interactions-Eingabe als Befehl für propose_changes (Änderungssatz statt Live-Stand) */
function toOpAction(a: ActionIn): OpAction {
  const tr: Partial<OpAction> = a.transition ? {
    transition: a.transition.type, duration: a.transition.duration,
    ...(a.transition.direction ? { direction: a.transition.direction } : {}),
    ...(a.transition.easing ? { easing: a.transition.easing } : {}),
    ...(a.transition.spring ? { spring: a.transition.spring } : {}),
  } : {};
  switch (a.type) {
    case "navigate": return { navigate: a.target ?? "", ...tr };
    case "overlay": return { overlay: a.target ?? "", ...(a.sheet ? { sheet: a.sheet } : {}), ...tr };
    case "swap-overlay": return { swapOverlay: a.target ?? "", ...tr };
    case "change-to": return { changeTo: a.target ?? "", ...tr };
    case "scroll-to": return { scrollTo: a.target ?? "", ...tr };
    case "back": return { back: true };
    case "close": return { close: true };
    case "url": return { url: a.url ?? "" };
    case "keyboard": return { keyboard: a.keyboard ?? "toggle" };
    case "set-variable": return { setVariable: { variable: a.variable ?? "", value: a.value ?? "" } };
    case "set-mode": return { setMode: { collection: a.collection ?? "", mode: a.mode ?? "" } };
    case "conditional": return { conditional: (a.branches ?? []).map((b) => ({ ...(b.if !== undefined ? { if: b.if } : {}), actions: b.actions.map(toOpAction) })) };
  }
}

const SCREEN_LIMIT = 2000;

/** höchstens so viele Seitenpakete, um die erste Seite mit Bildschirmen zu finden (sonst ganzes Dokument) */
const FIRST_PAGE_TRIES = 6;

/**
 * Große Dateien (docs/19 Phase 4, Strang V/X): Seitenpaket der Seite `pageId` – ohne `pageId` der ersten Seite (nach
 * Lage), auf der `hasScreens` zutrifft, Seite für Seite über Pakete gesucht (Seitenliste und Knotenzahlen kommen aus
 * dem ersten Paket; leere Seiten werden übersprungen). Liefert undefined, wenn ein Interaktionsziel nicht im Paket
 * liegt (dessen Name fehlte), bei kleinen Dateien bzw. wenn die Suche nicht bald trifft – dann das ganze Dokument.
 */
async function prototypePackage(ctx: Parameters<Query["run"]>[0], fileId: string, pageId: string | undefined, hasScreens: (doc: MoqliDocument, children: Map<string, Node[]>, pageId: string) => boolean): Promise<{ doc: MoqliDocument; pageId: string } | undefined> {
  const usable = (doc: MoqliDocument) => !Object.values(doc.nodes).some((n) => nodeInteractionTargets(n).some((t) => !doc.nodes[t]));
  if (pageId) {
    const pkg = await packageForNodes(ctx, fileId, [pageId]);
    return pkg && pkg.document.nodes[pageId]?.type === "page" && usable(pkg.document) ? { doc: pkg.document, pageId } : undefined;
  }
  const seed = (await ctx.files.get(fileId))?.pages[0]?.id;
  let pkg = seed ? (await packageForNodes(ctx, fileId, [seed]))?.document : undefined;
  if (!pkg) return undefined;
  const counts = isPartial(pkg) ? pkg.partial.nodeCounts ?? {} : {};
  const pages = Object.values(pkg.nodes).filter((n) => n.type === "page").sort((x, y) => (x.position < y.position ? -1 : x.position > y.position ? 1 : 0));
  let tries = 1;
  for (const pg of pages) {
    if (counts[pg.id] === 0) continue;
    if (!(isPartial(pkg) && pkg.partial.pages.includes(pg.id))) {
      if (++tries > FIRST_PAGE_TRIES) return undefined;
      pkg = (await packageForNodes(ctx, fileId, [pg.id]))?.document;
      if (!pkg || !pkg.nodes[pg.id]) return undefined;
    }
    if (hasScreens(pkg, buildChildIndex(pkg), pg.id)) return usable(pkg) ? { doc: pkg, pageId: pg.id } : undefined;
  }
  return undefined;
}

export const protoQueries = [
  define({
    name: "get_prototype",
    title: "Prototyp einer Seite",
    description: [
      "Prototyp lesen (wie Figmas get_reactions, aber vollständig): Bildschirme (oberste Frames, auch in Abschnitten) mit Abläufen (flow) und Overlay-Einstellungen (overlay: position, offset, background, closeOnOutside), alle Ebenen mit Interaktionen – Auslöser (auch key mit Taste, after-delay mit delay), Aktionen mit Zielen (id und Name) und allen Feldern (transition mit easing/spring, sheet, sheetOn, adaptive je Größenklasse, overlay je Aktion, keyboard, preserveScroll, offset, video, Variablen und Bedingungen als Ausdruckstext) – Scrollen und Scrollverhalten, an Variablen gebundene Texte; dazu die setzbaren Variablen und Collections mit Modes.",
      "Jede Ebene nennt path (voller Namenspfad „Seite > Bildschirm > … > Ebene“) und je Interaktion origin: own (an der Ebene), inherited (vom Master/der Komponente geerbt) oder override (in dieser Instanz überschrieben).",
      "Ebenen in Instanzen stehen mit ihrer Adresse (id = address = \"<Instanz>;<Pfad>\", schreibbar mit set_interactions bzw. propose_changes update) und masterId (Ebene in der Hauptkomponente); instances: false lässt sie weg.",
      "masters: Ebenen in Hauptkomponenten mit Interaktionen, die auf der Seite über Instanzen wirken – egal, auf welcher Seite der Master liegt (page nennt sie).",
      "allPages: true liefert alle Seiten (pages[]), sonst eine (pageId; ohne: erste Seite mit Frames). Höchstens limit Ebenen (Standard 500) – truncated nennt die Zahl der weggelassenen. Live-Stand. Verdrahtungsübersicht: get_prototype_graph.",
    ].join(" "),
    input: {
      fileId, pageId: z.string().optional().describe("ohne: erste Seite mit Frames"),
      allPages: z.boolean().optional().describe("alle Seiten statt einer"),
      instances: z.boolean().optional().describe("Ebenen in Instanzen mit Adresse aufführen (Standard: ja)"),
      limit: z.number().int().min(1).max(SCREEN_LIMIT).optional().describe("höchstens so viele Ebenen (Standard 500)"),
    },
    async run(ctx, { fileId, pageId, allPages, instances = true, limit = 500 }) {
      // große Dateien, eine Seite: Seitenpaket (Seite ganz, Master in der Hülle, Vorfahren flach, alle Tabellen); ohne
      // pageId die erste Seite mit Bildschirmen (Strang X). Ziele von Interaktionen auf anderen Seiten fehlen darin
      // (ihr Name) – dann wie bisher das ganze Dokument.
      const pkg = allPages ? undefined : await prototypePackage(ctx, fileId, pageId, (d, ch, pg) => (ch.get(pg) ?? []).some((c) => SCREEN.has(c.type)));
      if (pkg) pageId = pkg.pageId;
      const doc = pkg?.doc ?? (await loadLiveDocument(ctx.docs, ctx.live, fileId)).document;
      const children = buildChildIndex(doc);
      const pages = Object.values(doc.nodes).filter((n) => n.type === "page").sort((x, y) => (x.position < y.position ? -1 : x.position > y.position ? 1 : 0));
      const kids = (id: string) => children.get(id) ?? [];
      const first = pageId ? doc.nodes[pageId] : pages.find((p) => kids(p.id).some((c) => SCREEN.has(c.type)));
      if (!allPages && (!first || first.type !== "page")) throw notFound(`Seite ${pageId ?? ""}`);
      const scope = allPages ? pages : [first!];
      let budget = limit, truncated = 0;
      const pageOf = (n: Node) => { let c: Node | undefined = n; while (c && c.type !== "page") c = c.parentId ? doc.nodes[c.parentId] : undefined; return c; };
      const describePage = (page: Node) => {
        const inPage = (n: Node) => pageOf(n)?.id === page.id;
        const own = Object.values(doc.nodes).filter((n) => inPage(n) && (n.prototype?.interactions?.length || n.prototype?.scroll || n.prototype?.scrollBehavior || n.textVariable));
        const entries: Record<string, unknown>[] = [];
        const byId = new Map<string, Record<string, unknown>>();
        for (const n of own) {
          if (budget <= 0) { truncated++; continue; }
          budget--;
          const e: Record<string, unknown> = {
            id: n.id, name: n.name, type: n.type, path: namePath(doc, n.id).join(" > "),
            ...(n.prototype?.scroll ? { scroll: n.prototype.scroll } : {}),
            ...(n.prototype?.scrollBehavior ? { scrollBehavior: n.prototype.scrollBehavior } : {}),
            ...(n.textVariable ? { textVariable: { id: n.textVariable, name: doc.variables[n.textVariable]?.name ?? null } } : {}),
            interactions: (n.prototype?.interactions ?? []).map((i) => ({ ...describeInteraction(doc, i, false), origin: "own" })),
          };
          entries.push(e);
          byId.set(n.id, e);
        }
        // Ebenen in Instanzen (Adresse) und geerbte Interaktionen an Instanzen; Master-Ebenen sammeln
        const masters = new Map<string, number>();
        for (const s of prototypeScreens(doc, page.id, children)) {
          for (const l of prototypeLayers(doc, s.id, { children })) {
            const inherited = l.interactions.filter((x) => x.origin === "inherited");
            for (const x of inherited) {
              const src = l.node.type === "instance" && l.node.component && !(l.node.prototype?.interactions ?? []).includes(x.interaction) ? l.node.component.componentId : l.address.includes(";") ? l.node.id : undefined;
              if (src) masters.set(src, (masters.get(src) ?? 0) + 1);
            }
            if (!l.address.includes(";")) {
              // Instanz auf der Seite: geerbte Interaktionen der Komponente ergänzen
              if (!inherited.length) continue;
              let e = byId.get(l.address);
              if (!e) {
                if (budget <= 0) { truncated++; continue; }
                budget--;
                e = { id: l.address, name: l.node.name, type: l.node.type, path: [page.name, ...l.names].join(" > "), interactions: [] };
                entries.push(e);
                byId.set(l.address, e);
              }
              (e.interactions as unknown[]).push(...inherited.map((x) => describeInteraction(doc, x)));
              continue;
            }
            if (!instances) continue;
            if (budget <= 0) { truncated++; continue; }
            budget--;
            entries.push({
              id: l.address, address: l.address, name: l.node.name, type: l.node.type, path: [page.name, ...l.names].join(" > "),
              screen: s.id, masterId: l.node.id, origin: originOf(l.interactions), ...(l.hidden ? { hidden: true } : {}),
              interactions: l.interactions.map((x) => describeInteraction(doc, x)),
            });
          }
        }
        return {
          page: { id: page.id, name: page.name, device: page.prototype?.device ?? null },
          screens: prototypeScreens(doc, page.id, children).map((n) => ({
            id: n.id, name: n.name, ...(n.prototype?.start ? { flow: n.prototype.start } : {}),
            ...(n.prototype?.overlay ? { overlay: describeOverlay(n.prototype.overlay) } : {}),
            ...(!n.visible ? { hidden: true } : {}),
          })),
          nodes: entries,
          masters: [...masters].map(([id, uses]) => {
            const m = doc.nodes[id];
            const pg = m ? pageOf(m) : undefined;
            return { id, name: m?.name ?? null, path: m ? namePath(doc, id).join(" > ") : null, page: pg ? { id: pg.id, name: pg.name } : null, uses, interactions: (m?.prototype?.interactions ?? []).map((i) => describeInteraction(doc, i, false)) };
          }),
        };
      };
      const described = scope.map(describePage);
      const common = {
        variables: Object.values(doc.variables).filter((v) => v.type !== "color").map((v) => ({ id: v.id, name: v.name, collection: doc.variableCollections[v.collectionId]?.name ?? null, type: v.type })),
        collections: Object.values(doc.variableCollections).filter((c) => c.modes.length > 1).map((c) => ({ id: c.id, name: c.name, modes: c.modes.map((m) => m.name) })),
        ...(truncated ? { truncated } : {}),
      };
      return { json: allPages ? { pages: described, ...common } : { ...described[0]!, ...common } };
    },
  }),

  define({
    name: "get_prototype_graph",
    title: "Verdrahtungsstand des Prototyps",
    description: [
      "Wer führt wohin – je Seite oder für die ganze Datei (allPages): Bildschirme (oberste Frames) mit ausgehenden Verbindungen (out: to, kind navigate/overlay/swap-overlay, trigger, via = Adresse der auslösenden Ebene, viaPath = Namenspfad ab dem Bildschirm, origin own/inherited/override – auch über Instanzen vom Master geerbt) und eingehenden (in).",
      "Befunde: deadEnds (verdrahtete Bildschirme – Ziel einer Verbindung oder Ablauf-Start – ohne ausgehende Navigation und ohne Zurück), isolated (oberste Frames ganz ohne Verbindung: Doku, Komponenten oder noch nicht verdrahtete Screens – z. B. eine Startseite ohne Reactions; gegen Bild und Seitenzweck prüfen, höchstens 200 IDs), unreachable (verdrahtete Bildschirme, die vom Ablauf-Start nicht erreichbar sind; null ohne Startpunkt), conflicts (gleiche Stelle – z. B. dieselbe Kachel in kopierten Screens – führt zu verschiedenen Zielen), duplicates (Bildschirme mit identischen eigenen bzw. überschriebenen Verbindungen: Kopie-Verdacht), leverage (Navigation am Master gegen Overrides je Instanz; byMasterLayer.movable = viele Overrides mit einem Ziel, besser einmal am Master setzen).",
      "Kompakt: Namen nur in screens; Ziele außerhalb des Umfangs stehen in externalTargets. Ausgeblendete Ebenen zählen nicht. Live-Stand.",
    ].join(" "),
    input: {
      fileId, pageId: z.string().optional().describe("ohne (und ohne allPages): erste Seite mit Frames"),
      allPages: z.boolean().optional().describe("alle Seiten"),
    },
    async run(ctx, { fileId, pageId, allPages }) {
      // eine Seite (große Dateien): Seitenpaket wie get_prototype (Strang X); alle Seiten bzw. Ziele auf anderen Seiten
      // (deren Namen in externalTargets): ganzes Dokument
      const pkg = allPages ? undefined : await prototypePackage(ctx, fileId, pageId, (d, ch, pg) => prototypeScreens(d, pg, ch).length > 0);
      if (pkg) pageId = pkg.pageId;
      const doc = pkg?.doc ?? (await loadLiveDocument(ctx.docs, ctx.live, fileId)).document;
      const children = buildChildIndex(doc);
      const pages = Object.values(doc.nodes).filter((n) => n.type === "page").sort((x, y) => (x.position < y.position ? -1 : x.position > y.position ? 1 : 0));
      const first = pageId ? doc.nodes[pageId] : pages.find((p) => prototypeScreens(doc, p.id, children).length);
      if (!allPages && (!first || first.type !== "page")) throw notFound(`Seite ${pageId ?? ""}`);
      const g = prototypeGraph(doc, allPages ? pages.map((p) => p.id) : [first!.id], children);
      const known = new Set(g.screens.map((s) => s.id));
      const external = new Map<string, string>();
      for (const s of g.screens) for (const e of s.out) if (!known.has(e.to)) external.set(e.to, doc.nodes[e.to]?.name ?? "?");
      const edges = g.screens.reduce((n, s) => n + s.out.length, 0);
      return { json: {
        pages: g.pages,
        summary: {
          screens: g.screens.length, edges, deadEnds: g.deadEnds.length, isolated: g.isolated.length, unreachable: g.unreachable?.length ?? null,
          conflicts: g.conflicts.length, duplicateGroups: g.duplicates.length,
          masterLayers: g.leverage.masterLayers, inheritedEdges: g.leverage.inheritedEdges, overrideEdges: g.leverage.overrideEdges, ownEdges: g.leverage.ownEdges,
        },
        screens: g.screens.map((s) => ({
          id: s.id, name: s.name, ...(allPages ? { page: s.page } : {}), ...(s.flow ? { flow: s.flow } : {}), ...(s.hidden ? { hidden: true } : {}), ...(s.back ? { back: true } : {}),
          out: s.out.map((e) => ({ to: e.to, kind: e.kind, trigger: e.trigger, via: e.via, viaPath: e.viaPath, origin: e.origin, ...(e.conditional ? { conditional: true } : {}) })),
          in: s.in,
        })),
        ...(external.size ? { externalTargets: Object.fromEntries(external) } : {}),
        deadEnds: g.deadEnds, isolated: g.isolated.slice(0, 200), ...(g.isolated.length > 200 ? { isolatedTruncated: true } : {}), unreachable: g.unreachable, conflicts: g.conflicts, duplicates: g.duplicates,
        leverage: { ...g.leverage, byMasterLayer: g.leverage.byMasterLayer.slice(0, 30) },
      } };
    },
  }),

  define({
    name: "set_interactions",
    title: "Interaktionen einer Ebene setzen",
    description: "Ersetzt die Interaktionen einer Ebene (interactions; leer = entfernen) – auch einer Ebene in einer Instanz: nodeId = Adresse \"<Instanz>;<Pfad>\" (wie get_node/get_prototype, Pfadsegmente als Override-IDs oder Namen) setzt einen Prototyp-Override, der die vom Master geerbten Interaktionen nur in dieser Instanz ersetzt (leere Liste = hier keine); inherit: true entfernt den Override wieder (die Ebene erbt vom Master). In Instanzen geht nur interactions/inherit. Schreibt sofort in den Live-Stand (ohne Änderungssatz, Ziele müssen existieren); propose: true legt stattdessen einen Änderungssatz an (wie propose_changes, ohne textVariable) – für $ref-Ziele aus neuen Ebenen direkt propose_changes mit update/interactions verwenden. Setzt optional scroll, scrollBehavior, flow (Startpunkt eines Ablaufs), textVariable und overlay (Lage/Hintergrund, wenn dieser Frame als Overlay erscheint). Aktionen: navigate/overlay/swap-overlay (target: oberster Frame), change-to (target: Variante), scroll-to, back, close, url, set-variable (variable + value als Ausdruck, z. B. \"{Zähler} + 1\"), set-mode (collection + mode, Namen erlaubt), conditional (branches: [{if: \"{Zähler} > 3\", actions}, {actions}] – ohne if = Sonst). keyboard (keyboard: show/hide/toggle – Bildschirmtastatur). overlay mit sheet ({detents, grabber, dismissible}) zeigt das Ziel als Sheet von unten. Auslöser auch Gesten: swipe-left/right/up/down, long-press, pull-to-refresh (an einem scrollenden Rahmen); key mit key: Taste wie \"ArrowRight\", \"Space\", \"Shift+a\", \"Mod+Enter\". transition: type, duration (s), direction, easing (auch ios-default, material-standard, material-emphasized-decelerate/-accelerate) oder spring (gentle/quick/bouncy/slow, ios-smooth/-snappy/-bouncy, material-standard/-fast/-expressive). Braucht Scope write.",
    input: {
      fileId, nodeId: z.string().describe('Knoten-ID oder Ebene in einer Instanz als "<Instanz-ID>;<Pfad>"'),
      inherit: z.boolean().optional().describe("nur Ebenen in Instanzen: Prototyp-Override entfernen, die Ebene erbt wieder die Interaktionen des Masters"),
      propose: z.boolean().optional().describe("als Änderungssatz vorschlagen statt live zu schreiben (Vorschau im Editor, annehmen mit apply_change_set)"),
      title: z.string().min(1).max(200).optional().describe("Titel des Änderungssatzes (mit propose)"),
      interactions: z.array(z.object({ trigger: z.enum(TRIGGERS), delay: z.number().min(0).max(60).optional(), key: z.string().min(1).max(40).optional(), actions: z.array(actionInput).min(1) })).optional(),
      scroll: z.enum(["none", "vertical", "horizontal", "both"]).optional(),
      scrollBehavior: z.enum(["scrolls", "fixed", "sticky"]).optional(),
      flow: z.string().max(100).nullable().optional().describe("Name des Ablaufs (Startpunkt); null entfernt"),
      textVariable: z.string().nullable().optional().describe("Text an Variable (ID oder Name); null löst"),
      overlay: z.object({
        position: z.enum(["center", "top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right"]).optional(),
        offsetX: z.number().optional(), offsetY: z.number().optional(),
        background: z.string().regex(/^(none|#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?)$/).optional().describe("#RRGGBB oder #RRGGBBAA, none = kein Hintergrund"),
        closeOnOutside: z.boolean().optional(),
      }).nullable().optional().describe("Oberster Frame als Overlay: Lage, Versatz, Hintergrund, Schließen bei Klick außerhalb; null = Standard"),
    },
    action: "write",
    async run(ctx, input) {
      await ctx.access.requireFile(ctx.principal, input.fileId, "write");
      const inInstance = input.nodeId.includes(";");
      if (inInstance) {
        const extra = (["scroll", "scrollBehavior", "flow", "textVariable", "overlay"] as const).filter((k) => input[k] !== undefined);
        if (extra.length) throw bad(`In Instanzen lassen sich nur interactions setzen (bzw. inherit) – nicht ${extra.join(", ")}`);
        if (input.inherit && input.interactions) throw bad("inherit und interactions schließen sich aus");
        if (!input.inherit && !input.interactions) throw bad("interactions oder inherit angeben");
      } else if (input.inherit) throw bad("inherit gilt nur für Ebenen in Instanzen (\"<Instanz>;<Pfad>\")");
      if (input.propose) {
        if (input.textVariable !== undefined) throw bad("textVariable geht nicht als Änderungssatz – ohne propose setzen");
        const props: Record<string, unknown> = {};
        if (input.inherit) props.interactions = null;
        else if (input.interactions) props.interactions = input.interactions.map((i): OpInteraction => ({ trigger: i.trigger, ...(i.delay !== undefined ? { delay: i.delay } : {}), ...(i.key ? { key: i.key } : {}), actions: i.actions.map(toOpAction) }));
        if (input.scroll) props.scroll = input.scroll === "none" ? null : input.scroll;
        if (input.scrollBehavior) props.scrollBehavior = input.scrollBehavior === "scrolls" ? null : input.scrollBehavior;
        if (input.flow !== undefined) props.flowStart = input.flow;
        if (input.overlay !== undefined) props.overlaySettings = input.overlay === null ? null : {
          ...(input.overlay.position ? { position: input.overlay.position } : {}),
          ...(input.overlay.offsetX !== undefined || input.overlay.offsetY !== undefined ? { offset: { x: input.overlay.offsetX ?? 0, y: input.overlay.offsetY ?? 0 } } : {}),
          ...(input.overlay.background ? { background: input.overlay.background === "none" ? null : input.overlay.background } : {}),
          ...(input.overlay.closeOnOutside !== undefined ? { closeOnOutside: input.overlay.closeOnOutside } : {}),
        };
        const r = await ctx.changeSets.propose(ctx.principal, input.fileId, { title: input.title ?? `Interaktionen: ${input.nodeId}`, ops: [{ op: "update", id: input.nodeId, props } as never] });
        return { json: { changeSet: r.changeSet.id, status: r.changeSet.status, ...r.preview, hint: "Vorgeschlagen; angenommen wird im Editor oder mit apply_change_set." } };
      }
      if (inInstance) {
        // seitenweise: planen gegen das ganze Dokument, schreiben nur die Seite der Instanz (docs/19 Phase 4)
        return { json: await ctx.live.changeScoped(ctx.principal, input.fileId, (doc) => {
          const hit = findByAddress(doc, input.nodeId);
          if (!hit) throw notFound(`Ebene ${input.nodeId}`);
          const list: PrototypeInteraction[] | null = input.inherit ? null : input.interactions!.map((i, k) => ({
            trigger: i.trigger, ...(i.trigger === "after-delay" ? { delay: i.delay ?? 0.8 } : {}), ...(i.trigger === "key" ? { key: i.key ?? "ArrowRight" } : {}),
            actions: i.actions.map((a, j) => toAction(doc, a, `interactions[${k}].actions[${j}]`)),
          }));
          const r = setInstanceInteractions(doc, hit.address, list);
          if (typeof r === "string") throw bad(r);
          const inst = doc.nodes[r.instanceId]!;
          return { state: { doc, inst, address: hit.address, overrides: r.overrides }, nodes: [inst.id] };
        }, (ydoc, _doc, { doc, inst, address, overrides }) => {
          setNodeFields(ydoc, inst.id, { component: { ...inst.component!, overrides } }, "server");
          // nur die geänderte Instanz nachlesen statt das Y.Doc erneut umzuwandeln
          const after = refreshFromYDoc(ydoc, doc, [inst.id]);
          const now = findByAddress(after, address);
          const eff = now ? effectiveInteractions(after, now) : [];
          return { nodeId: address, origin: eff.length ? originOf(eff) : (input.inherit ? "inherited" : "override"), interactions: eff.map((e) => describeInteraction(after, e)) };
        }, { read: { pagesOf: [input.nodeId], nodes: actionTargets(input.interactions) } }) };
      }
      return { json: await ctx.live.changeScoped(ctx.principal, input.fileId, (doc) => {
        const n = doc.nodes[input.nodeId];
        if (!n) throw notFound(`Knoten ${input.nodeId}`);
        const proto: PrototypeInfo = { ...(n.prototype ?? {}) };
        if (input.interactions) {
          const list: PrototypeInteraction[] = input.interactions.map((i, k) => ({
            trigger: i.trigger, ...(i.trigger === "after-delay" ? { delay: i.delay ?? 0.8 } : {}), ...(i.trigger === "key" ? { key: i.key ?? "ArrowRight" } : {}),
            actions: i.actions.map((a, j) => toAction(doc, a, `interactions[${k}].actions[${j}]`)),
          }));
          if (list.length) proto.interactions = list; else delete proto.interactions;
        }
        if (input.scroll) { if (input.scroll === "none") delete proto.scroll; else proto.scroll = input.scroll; }
        if (input.scrollBehavior) { if (input.scrollBehavior === "scrolls") delete proto.scrollBehavior; else proto.scrollBehavior = input.scrollBehavior; }
        if (input.flow !== undefined) {
          if (doc.nodes[n.parentId ?? ""]?.type !== "page") throw bad("Abläufe beginnen an obersten Frames");
          if (input.flow) proto.start = { ...(proto.start ?? {}), name: input.flow }; else delete proto.start;
        }
        if (input.overlay !== undefined) {
          const o = input.overlay;
          if (!o) delete proto.overlay;
          else {
            const ov: NonNullable<PrototypeInfo["overlay"]> = { ...(proto.overlay ?? {}) };
            if (o.position) { if (o.position === "center") delete ov.position; else ov.position = o.position; }
            if (o.offsetX !== undefined || o.offsetY !== undefined) ov.offset = { x: o.offsetX ?? ov.offset?.x ?? 0, y: o.offsetY ?? ov.offset?.y ?? 0 };
            if (o.background === "none") ov.background = null;
            else if (o.background) {
              const h = o.background, c = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
              ov.background = { r: c(1), g: c(3), b: c(5), a: h.length > 7 ? c(7) : 1 };
            }
            if (o.closeOnOutside !== undefined) { if (o.closeOnOutside) delete ov.closeOnOutside; else ov.closeOnOutside = false; }
            if (Object.keys(ov).length) proto.overlay = ov; else delete proto.overlay;
          }
        }
        const patch: Partial<Node> = { prototype: Object.keys(proto).length ? proto : undefined };
        if (input.textVariable !== undefined) {
          if (n.type !== "text") throw bad("textVariable nur an Textebenen");
          const v = input.textVariable ? (doc.variables[input.textVariable] ?? findVariableByName(doc, input.textVariable)) : undefined;
          if (input.textVariable && (!v || (v.type !== "string" && v.type !== "number"))) throw bad(`Text- oder Zahlenvariable „${input.textVariable}“ gibt es nicht`);
          patch.textVariable = v?.id;
        }
        return { state: { doc, id: n.id, patch }, nodes: [n.id] };
      }, (ydoc, _doc, { doc, id, patch }) => {
        setNodeFields(ydoc, id, patch, "server");
        const after = nodeOfYDoc(ydoc, id)!;
        return { nodeId: id, interactions: (after.prototype?.interactions ?? []).map((i) => describeInteraction(doc, i, false)), scroll: after.prototype?.scroll ?? null, scrollBehavior: after.prototype?.scrollBehavior ?? null };
      }, { read: { pagesOf: [input.nodeId], nodes: actionTargets(input.interactions) } }) };
    },
  }),
  define({
    name: "export_react_project",
    title: "Prototyp als React-Projekt",
    description: "Erzeugt aus einer Seite ein lauffähiges React-Projekt (Vite, TypeScript, CSS-Module): je oberstem Frame ein Bildschirm, Komponenten und Sets als eigene React-Komponenten mit Props (Varianten, Text, Boolean, Slots) unter src/components, Interaktionen als Daten mit einer kleinen Laufzeit (Navigation, Overlays, Zurück, Links, Scrollen, Variablen, Modes, Bedingungen). Schriften der Organisation unter public/fonts. Mit target (z. B. fluent-ui) stattdessen das Projekt eines aktivierten Code-Ziels: bei Fluent UI 2 Vite + @fluentui/react-components, Bildschirme mit Navigation aus den Klicks, i18n-Dateien, mit Code verknüpfte eigene Komponenten als Import, installierbar als PWA. Liefert die Textdateien, Bilder und Schriften als Download-Adressen; das ganze Projekt als ZIP unter downloadUrl. withFiles=false nur Übersicht.",
    input: {
      fileId, pageId: z.string().max(200).describe("Seiten-ID"), start: z.string().max(200).optional().describe("Frame zum Start"), withFiles: z.boolean().default(true),
      target: z.string().max(64).default("react").describe("react oder ein aktiviertes Code-Ziel mit Projekten (z. B. fluent-ui: Vite + Fluent UI 2 als PWA)"),
      options: z.record(z.string(), z.string().max(100)).optional().describe("Optionen des Code-Ziels, z. B. { i18n: \"off\" }"),
    },
    action: "inspect",
    async run(ctx, { fileId, pageId, start, withFiles, target, options }) {
      const doc = (await loadLiveDocument(ctx.docs, ctx.live, fileId)).document;
      if (!doc.nodes[pageId] || doc.nodes[pageId]!.type !== "page") throw notFound("Seite");
      const { orgId } = await ctx.access.requireFile(ctx.principal, fileId, "inspect");
      if (target !== "react") {
        const p = await buildCodeProject(ctx, orgId, (await ctx.files.get(fileId))!, doc, { target, pageId, start, options });
        const qs = new URLSearchParams({ page: pageId, ...(start ? { start } : {}), ...(options ?? {}) });
        return { json: { target, warnings: p.warnings, downloadUrl: `/api/files/${fileId}/export/code/${target}?${qs}`, ...(withFiles ? { files: p.files } : { files: Object.keys(p.files) }) } };
      }
      const fonts = await ctx.fonts.files(orgId);
      let p;
      try { p = buildReactProject(doc, { pageId, ...(start ? { start } : {}), fonts }); } catch (e) { throw bad((e as Error).message); }
      const qs = new URLSearchParams({ page: pageId, ...(start ? { start } : {}) });
      return {
        json: {
          start: p.start, screens: p.screens, warnings: p.warnings,
          downloadUrl: `/api/files/${fileId}/export/react?${qs}`,
          assets: Object.entries(p.assets).map(([hash, path]) => ({ path, url: `/api/files/${fileId}/assets/${hash}` })),
          fonts: Object.entries(p.fontFiles).map(([id, path]) => ({ path, url: `/api/orgs/${orgId}/fonts/${id}` })),
          ...(withFiles ? { files: p.files } : { files: Object.keys(p.files) }),
        },
      };
    },
  }),
  define({
    name: "export_native_project",
    title: "Prototyp als native App",
    description: "Erzeugt aus einer Seite ein natives App-Projekt: platform=expo (React Native mit Expo Router, TypeScript), swiftui (SwiftUI für iPhone/iPad, XcodeGen, Asset-Katalog) oder compose (Android, Jetpack Compose, Gradle Kotlin DSL). Je oberstem Frame ein Bildschirm, Auto Layout als Stapel, Navigation aus den Interaktionen, Farbvariablen als Theme mit Hell/Dunkel, Vektorformen gerendert in den Maßstäben der Plattform (@2x/@3x bzw. mdpi–xxxhdpi), App-Icon aus dem Rahmen „App-Icon“. Liefert Textdateien und die Pfade der Bilddateien; das ganze Projekt als ZIP unter downloadUrl. withFiles=false nur Übersicht.",
    input: { fileId, pageId: z.string().max(200).describe("Seiten-ID"), platform: z.enum(["expo", "swiftui", "compose"]), start: z.string().max(200).optional().describe("Frame zum Start"), withFiles: z.boolean().default(true) },
    action: "inspect",
    async run(ctx, { fileId, pageId, platform, start, withFiles }) {
      const doc = (await loadLiveDocument(ctx.docs, ctx.live, fileId)).document;
      if (!doc.nodes[pageId] || doc.nodes[pageId]!.type !== "page") throw notFound("Seite");
      await ctx.access.requireFile(ctx.principal, fileId, "inspect");
      const build = { expo: buildReactNativeProject, swiftui: buildSwiftUIProject, compose: buildComposeProject }[platform];
      let p;
      try { p = build(doc, { pageId, ...(start ? { start } : {}), icon: !!findAppIcon(doc) }); } catch (e) { throw bad((e as Error).message); }
      const qs = new URLSearchParams({ platform, page: pageId, ...(start ? { start } : {}) });
      return {
        json: {
          base: p.base, screens: p.screens, warnings: p.warnings,
          downloadUrl: `/api/files/${fileId}/export/native?${qs}`,
          binary: [...p.images.map((i) => i.path), ...p.renders.flatMap((r) => r.outputs.map((o) => o.path)), ...p.icon.map((i) => i.path)],
          ...(withFiles ? { files: p.files } : { files: Object.keys(p.files) }),
        },
      };
    },
  }),
];
