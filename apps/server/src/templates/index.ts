/**
 * Vorlagen: App-Starter (neue Datei) und Muster-Bildschirme (in eine Seite einfügen). Beides sind Befehlslisten
 * (planOps); Muster bringen Thema und UI-Kit mit, wenn die Datei sie noch nicht hat.
 */
import { childrenOf, DEVICE_PROFILES, findComponent, type MoqliDocument, type Op } from "@moqli/model";
import { Build, type Platform } from "./build.ts";
import { KIT_EXTRAS, KIT_MARKER, kit, kitExtras, tokenOp } from "./kits.ts";
import { pattern, PATTERNS, type PatternKind } from "./patterns.ts";
import { STARTERS, starterOps, type StarterKind } from "./starters.ts";
import { Ui } from "./ui.ts";

export { PATTERNS, STARTERS, starterOps, type PatternKind, type StarterKind };

export const PLATFORMS: { id: Platform | "tablet"; name: string }[] = [
  { id: "ios", name: "iPhone (iOS)" }, { id: "tablet", name: "iPad (iOS)" }, { id: "android", name: "Android (Material 3)" }, { id: "desktop", name: "Desktop / Web" },
];

/** Übersicht für Startdialog, Musterauswahl und Agenten */
export function templateCatalog() {
  return {
    starters: STARTERS.map(({ id, name, description, platform, device }) => ({ id, name, description, platform, device })),
    patterns: PATTERNS,
    platforms: PLATFORMS,
    devices: DEVICE_PROFILES.map((p) => ({ id: p.id, name: p.name, group: p.group, platform: p.platform, width: p.width, height: p.height })),
  };
}

/** Hat die Datei ein Thema mit Hell/Dunkel und den Farben der Vorlagen? */
const hasTheme = (doc: MoqliDocument) => Object.values(doc.variables).some((v) => v.name === "Primär" && doc.variableCollections[v.collectionId]?.name === "Thema");

/**
 * Thema und UI-Kit sicherstellen: fehlt das Kit, kommt es ganz (auf eine leere bzw. eigene Seite); hat die Datei ein
 * älteres Kit, kommen nur die Ergänzungen dazu – auf die Seite des Kits, unter dessen Inhalt.
 */
function ensureKit(doc: MoqliDocument, b: Build, p: Platform): "kit" | "extras" | null {
  if (!hasTheme(doc)) b.push(tokenOp(p));
  const core = findComponent(doc, KIT_MARKER[p]);
  if (!core) {
    // leere Seite „Komponenten“ weiterverwenden, sonst eine eigene Seite je Kit (nichts überlagern)
    const label = { ios: "iOS", android: "Material", desktop: "Desktop" }[p];
    const existing = childrenOf(doc, doc.rootId).find((n) => n.type === "page" && n.name === "Komponenten" && !childrenOf(doc, n.id).length);
    kit(b, p, existing ? existing.id : b.page(childrenOf(doc, doc.rootId).some((n) => n.name === "Komponenten") ? `Komponenten ${label}` : "Komponenten"));
    return "kit";
  }
  const has = (name: string) => !!findComponent(doc, name);
  if (KIT_EXTRAS[p].every(has)) return null;
  let page = core;
  while (page.type !== "page" && page.parentId && doc.nodes[page.parentId]) page = doc.nodes[page.parentId]!;
  const top = childrenOf(doc, page.id);
  const bottom = top.length ? Math.max(...top.map((n) => n.transform[5] + n.size.y)) + 120 : 0;
  kitExtras(b, p, page.id, Math.round(bottom), has);
  return "extras";
}

/** UI-Kit einer Plattform in eine Datei bringen (ganz oder nur die fehlenden Ergänzungen) */
export function uiKitOps(doc: MoqliDocument, platform: Platform | "tablet"): { ops: Op[]; added: "kit" | "extras" | null } {
  const b = new Build("k");
  const added = ensureKit(doc, b, platform === "tablet" ? "ios" : platform);
  return { ops: b.ops, added };
}

/** Befehle für ein Muster auf einer Seite (rechts neben dem vorhandenen Inhalt, sofern keine Lage angegeben ist) */
export function patternOps(doc: MoqliDocument, kind: PatternKind, platform: Platform | "tablet", pageId: string, at?: { x: number; y: number }): { ops: Op[]; screen: string } {
  const p: Platform = platform === "tablet" ? "ios" : platform;
  const b = new Build("m");
  ensureKit(doc, b, p);
  let x = at?.x, y = at?.y ?? 0;
  if (x === undefined) {
    const top = childrenOf(doc, pageId).filter((n) => n.visible);
    x = top.length ? Math.max(...top.map((n) => n.transform[4] + n.size.x)) + 120 : 0;
    y = at?.y ?? (top.length ? Math.min(...top.map((n) => n.transform[5])) : 0);
  }
  const s = pattern(new Ui(b, p), kind, pageId, Math.round(x), Math.round(y), { tablet: platform === "tablet" });
  b.alias(s.screen, "$muster");
  return { ops: b.ops, screen: "muster" };
}
