/**
 * Plattform-Prüfung für App-Bildschirme nach Apple HIG bzw. Material Design (lesend):
 *
 *  - touch-target  Bedienelemente kleiner als 44 × 44 pt (iOS) bzw. 48 × 48 dp (Android)
 *  - safe-area     Texte und Bedienelemente im unsicheren Rand (Statusleiste, Dynamic Island, Home-Indikator)
 *  - small-text    Schrift unter 11 pt (Tab-Leisten: 10 pt)
 *  - tab-bar       Tab-Leiste mit mehr als 5 Einträgen (Material: 3 bis 5 Ziele)
 *
 * Die Plattform kommt aus dem Gerät des Bildschirms (`device`) oder einem passenden Geräteprofil zur Rahmengröße.
 * Bildschirme ohne Telefon- oder Tablet-Gerät werden nicht geprüft.
 */
import type { DevicePlatform, Matrix, MoqliDocument, Node, ResolvedNode } from "@moqli/model";
import { deviceProfile, matchDeviceProfile, multiply, safeInsets } from "@moqli/model";
import { INTERACTIVE, NOT_INTERACTIVE, isLibraryInstance } from "./a11y.ts";

export type PlatformRule = "touch-target" | "safe-area" | "small-text" | "tab-bar";
type Box = { x: number; y: number; w: number; h: number };

export interface PlatformIssue {
  rule: PlatformRule;
  severity: "error" | "warning" | "info";
  platform: "ios" | "android";
  address: string;
  name: string;
  /** relativ zum Bildschirm */
  bounds: Box;
  message: string;
}

const TAB_BAR = /\b(tab ?bar|tab-?leiste|bottom ?nav(igation)?( ?bar)?|navigation ?bar ?bottom|nav ?bar ?bottom)\b/i;
/** Systemleisten des Mockups: dürfen im unsicheren Rand liegen */
const SYSTEM_BAR = /\b(status ?bar|statusleiste|home ?indicator|home-?indikator|dynamic ?island|notch|system ?bar|systemleiste)\b/i;

const boxOf = (m: Matrix, size: { x: number; y: number }): Box => {
  const pts = [[0, 0], [size.x, 0], [0, size.y], [size.x, size.y]].map(([x, y]) => [m[0] * x! + m[2] * y! + m[4], m[1] * x! + m[3] * y! + m[5]] as const);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

/** Plattform eines Bildschirms (nur Telefone und Tablets mit iOS bzw. Android) */
export function screenPlatform(screen: Node): { platform: "ios" | "android"; landscape: boolean; device: NonNullable<Node["device"]> } | undefined {
  let device = screen.device;
  if (!device) {
    const m = matchDeviceProfile(screen.size.x, screen.size.y);
    if (m) device = { profile: m.profile.id, landscape: m.landscape };
  }
  const p = deviceProfile(device?.profile);
  if (!p || !device || (p.group !== "phone" && p.group !== "tablet")) return undefined;
  const platform: DevicePlatform = p.platform;
  if (platform !== "ios" && platform !== "android") return undefined;
  return { platform, landscape: !!device.landscape, device };
}

export function checkPlatform(doc: MoqliDocument, tree: ResolvedNode, opts: { includeLibrary?: boolean } = {}): PlatformIssue[] {
  const scr = screenPlatform(tree.node);
  if (!scr) return [];
  const { platform } = scr;
  const ios = platform === "ios";
  const minTarget = ios ? 44 : 48, unit = ios ? "pt" : "dp";
  const W = tree.node.size.x, H = tree.node.size.y;
  const safe = safeInsets(scr.device);
  const out: PlatformIssue[] = [];
  const libCache = new Map<string, boolean>();
  const add = (rule: PlatformRule, severity: PlatformIssue["severity"], r: ResolvedNode, bounds: Box, message: string) =>
    out.push({ rule, severity, platform, address: r.address, name: r.node.name || r.address, bounds, message });
  const kindName = (n: Node) => {
    const comp = n.component ? doc.nodes[n.component.componentId] : undefined;
    const set = comp?.parentId ? doc.nodes[comp.parentId] : undefined;
    return [set?.type === "component-set" ? set.name : comp?.name, n.name].filter(Boolean).join(" ");
  };
  const tappable = (n: Node) => !!n.prototype?.interactions?.some((i) => i.trigger === "click" || i.trigger === "press" || i.trigger === "long-press");
  /** Einträge einer Tab-Leiste: sichtbare Kinder bzw. die des einzigen Containers darin */
  const tabItems = (r: ResolvedNode): ResolvedNode[] => {
    let kids = r.children.filter((c) => c.node.visible && c.node.type !== "text");
    for (let i = 0; i < 3 && kids.length === 1 && kids[0]!.children.length > 1; i++) kids = kids[0]!.children.filter((c) => c.node.visible && c.node.type !== "text");
    return kids.filter((c) => c.node.type === "instance" || c.node.type === "frame" || c.node.type === "group" || c.node.type === "component");
  };

  const walk = (r: ResolvedNode, m: Matrix, isRoot: boolean, ctx: { lib: boolean; system: boolean; tabBar: boolean }) => {
    const n = r.node;
    if (!n.visible || n.type === "spec") return;
    const world = isRoot ? ([1, 0, 0, 1, 0, 0] as Matrix) : multiply(m, n.transform);
    const box = boxOf(world, n.size);
    if (!isRoot) {
      const kind = kindName(n);
      const libInst = !ctx.lib && !opts.includeLibrary && isLibraryInstance(doc, n, libCache);
      const system = ctx.system || SYSTEM_BAR.test(kind);
      const isTabBar = (n.type === "instance" || n.type === "frame" || n.type === "component" || n.type === "group") && TAB_BAR.test(kind);
      const interactive = !system && !isTabBar && !/\b(leiste|bar|navigation)\b/i.test(kind) && (tappable(n) || ((n.type === "instance" || n.type === "frame" || n.type === "component") && INTERACTIVE.test(kind) && !NOT_INTERACTIVE.test(kind)));

      if (interactive && !ctx.lib && !libInst && (box.w < minTarget - 0.5 || box.h < minTarget - 0.5)) {
        add("touch-target", "warning", r, box, `Zielfläche ${Math.round(box.w)} × ${Math.round(box.h)} ${unit} – ${ios ? "Apple HIG" : "Material"} empfiehlt mindestens ${minTarget} × ${minTarget} ${unit} (Fläche vergrößern oder unsichtbaren Rand geben)`);
      }
      if (!system && (interactive || (n.type === "text" && !!n.text?.characters.trim()))) {
        const sides: string[] = [];
        if (safe.top > 0 && box.y < safe.top - 0.5 && box.y + box.h > 0) sides.push(ios ? "Statusleiste/Dynamic Island" : "Statusleiste");
        if (safe.bottom > 0 && box.y + box.h > H - safe.bottom + 0.5 && box.y < H) sides.push(ios ? "Home-Indikator" : "Navigationsleiste des Systems");
        if (safe.left > 0 && box.x < safe.left - 0.5 && box.x + box.w > 0) sides.push("linker Rand");
        if (safe.right > 0 && box.x + box.w > W - safe.right + 0.5 && box.x < W) sides.push("rechter Rand");
        if (sides.length) add("safe-area", "warning", r, box, `${n.type === "text" ? "Text" : "Bedienelement"} ragt in den unsicheren Bereich (${sides.join(", ")}) – innerhalb der Safe Area platzieren`);
      }
      if (n.type === "text" && n.text?.characters.trim() && !ctx.lib && !libInst) {
        const sizes = [n.text.style.fontSize, ...(n.text.runs ?? []).map((x) => x.style?.fontSize).filter((s): s is number => typeof s === "number")];
        const min = Math.min(...sizes);
        const limit = ctx.tabBar ? 10 : 11;
        if (min < limit - 0.01) add("small-text", "warning", r, box, `Schrift ${+min.toFixed(1)} ${ios ? "pt" : "sp"} – ${ios ? "Apple HIG" : "Material"}: mindestens ${limit} ${ios ? "pt" : "sp"}${ctx.tabBar ? " in Tab-Leisten" : ""}`);
      }
      if (isTabBar && !ctx.tabBar) {
        const items = tabItems(r).length;
        if (items > 5) add("tab-bar", "warning", r, box, ios ? `Tab-Leiste mit ${items} Einträgen – höchstens 5, weitere unter „Mehr“` : `Navigationsleiste mit ${items} Zielen – Material sieht 3 bis 5 vor (sonst Navigation Drawer)`);
        else if (!ios && items > 0 && items < 3) add("tab-bar", "info", r, box, `Navigationsleiste mit ${items} Zielen – Material sieht 3 bis 5 vor (bei zwei: Tabs)`);
      }
      for (const c of r.children) walk(c, world, false, { lib: ctx.lib || libInst, system, tabBar: ctx.tabBar || isTabBar });
      return;
    }
    for (const c of r.children) walk(c, world, false, ctx);
  };
  walk(tree, [1, 0, 0, 1, 0, 0], true, { lib: false, system: false, tabBar: false });
  return out;
}
