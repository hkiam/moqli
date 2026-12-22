/**
 * Stile als Ordnerbaum (wie Figma): Ordner ergeben sich aus „/“ im Namen („Farben/Marke/Primär“). Reihenfolge über
 * `position` (Bruchindex), sonst nach Name. Verschieben schreibt neue Namen (anderer Ordner) und Positionen,
 * Umbenennen eines Ordners ändert den Namensanfang aller Stile darin.
 */
import { betweenN, type Style } from "@moqli/model";

export type StyleWrite = Record<string, Style | undefined>;

export interface StyleFolder { kind: "folder"; /** voller Pfad („Farben/Marke“) */ path: string; name: string; children: StyleTreeItem[]; /** Stile darin (alle Ebenen) */ count: number }
export interface StyleLeaf { kind: "style"; style: Style; /** letzter Namensteil */ label: string }
export type StyleTreeItem = StyleFolder | StyleLeaf;

/** Namensteile ohne Leerraum am Rand und ohne leere Teile */
export const nameParts = (name: string): string[] => name.split("/").map((p) => p.trim()).filter(Boolean);
/** Ordner eines Stils („“ = oberste Ebene) */
export const folderOf = (name: string): string => nameParts(name).slice(0, -1).join("/");
/** letzter Namensteil */
export const leafOf = (name: string): string => nameParts(name).at(-1) ?? name;
const inFolder = (name: string, folder: string) => !folder || nameParts(name).slice(0, -1).join("/").concat("/").startsWith(`${folder}/`);

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Stile in Anzeigereihenfolge: Position, dann Name */
export function sortStyles(styles: readonly Style[]): Style[] {
  // Bruchindex nach Codeeinheiten vergleichen (localeCompare sortiert „g“ vor „O“)
  return [...styles].sort((a, b) => cmp(a.position ?? "", b.position ?? "") || a.name.localeCompare(b.name));
}

/** Baum aus Stilen (in Anzeigereihenfolge; ein Ordner steht dort, wo sein erster Stil steht) */
export function styleTree(styles: readonly Style[]): StyleTreeItem[] {
  const root: StyleTreeItem[] = [];
  const folders = new Map<string, StyleFolder>();
  for (const s of sortStyles(styles)) {
    const parts = nameParts(s.name);
    let list = root;
    for (let k = 0; k < parts.length - 1; k++) {
      const path = parts.slice(0, k + 1).join("/");
      let f = folders.get(path);
      if (!f) { f = { kind: "folder", path, name: parts[k]!, children: [], count: 0 }; folders.set(path, f); list.push(f); }
      f.count++;
      list = f.children;
    }
    list.push({ kind: "style", style: s, label: parts.at(-1) ?? s.name });
  }
  return root;
}

export interface StyleRow { item: StyleTreeItem; depth: number; /** Ordner des Eintrags („“ = oben) */ parent: string }

/** sichtbare Zeilen (zugeklappte Ordner ohne Inhalt); `openAll` z. B. beim Filtern */
export function flattenTree(items: readonly StyleTreeItem[], collapsed: ReadonlySet<string>, openAll = false, depth = 0, parent = ""): StyleRow[] {
  const out: StyleRow[] = [];
  for (const it of items) {
    out.push({ item: it, depth, parent });
    if (it.kind === "folder" && (openAll || !collapsed.has(it.path))) out.push(...flattenTree(it.children, collapsed, openAll, depth + 1, it.path));
  }
  return out;
}

/** Was gezogen wird: ein Stil oder ein ganzer Ordner */
export type StyleDrag = { style: string } | { folder: string };
/** Wohin: in Ordner `parent` („“ = oben), vor bzw. hinter einen Stil – ohne beides ans Ende des Ordners */
export interface StyleDrop { parent: string; before?: string; after?: string }

/**
 * Stil oder Ordner verschieben (Sortieren und in einen anderen Ordner). Liefert die geänderten Stile; leer, wenn
 * sich nichts ändert oder der Ordner in sich selbst landen würde. `styles` = alle Stile einer Art.
 */
export function moveInStyleTree(styles: readonly Style[], drag: StyleDrag, drop: StyleDrop): StyleWrite {
  const sorted = sortStyles(styles);
  const target = nameParts(drop.parent).join("/");
  let moved: Style[];
  let rel: (s: Style) => string;
  if ("style" in drag) {
    const s = sorted.find((x) => x.id === drag.style);
    if (!s) return {};
    moved = [s];
    rel = (x) => leafOf(x.name);
  } else {
    const f = nameParts(drag.folder).join("/");
    if (!f || target === f || target.startsWith(`${f}/`)) return {};
    moved = sorted.filter((x) => inFolder(x.name, f));
    if (!moved.length) return {};
    const strip = folderOf(f) ? folderOf(f).length + 1 : 0;
    rel = (x) => nameParts(x.name).join("/").slice(strip);
  }
  const ids = new Set(moved.map((s) => s.id));
  const rest = sorted.filter((s) => !ids.has(s.id));
  let at: number;
  if (drop.after && rest.some((s) => s.id === drop.after)) at = rest.findIndex((s) => s.id === drop.after) + 1;
  else if (drop.before && rest.some((s) => s.id === drop.before)) at = rest.findIndex((s) => s.id === drop.before);
  else {
    // ans Ende des Zielordners; leerer bzw. neuer Ordner: ans Ende der Liste
    let last = -1;
    rest.forEach((s, k) => { if (inFolder(s.name, target)) last = k; });
    at = last < 0 ? rest.length : last + 1;
  }
  const order = [...rest.slice(0, at), ...moved, ...rest.slice(at)];
  // Name nur ändern, wenn sich der Ordner ändert (Schreibweise wie „Marke / Primär“ bleibt sonst erhalten)
  const names = new Map(moved.map((s) => { const n = target ? `${target}/${rel(s)}` : rel(s); return [s.id, nameParts(n).join("/") === nameParts(s.name).join("/") ? s.name : n]; }));
  // Positionen: zwischen die Nachbarn, wenn die Reihenfolge dort schon über Positionen eindeutig ist, sonst alle neu
  const prev = order[at - 1]?.position ?? null, next = order[at + moved.length]?.position ?? null;
  const fits = rest.every((s, k) => s.position && (k === 0 || rest[k - 1]!.position! < s.position));
  const pos = new Map<string, string>();
  if (fits) betweenN(prev, next, moved.length).forEach((p, k) => pos.set(moved[k]!.id, p));
  else betweenN(null, null, order.length).forEach((p, k) => pos.set(order[k]!.id, p));
  const out: StyleWrite = {};
  for (const s of order) {
    const name = names.get(s.id) ?? s.name, position = pos.get(s.id) ?? s.position;
    if (name !== s.name || position !== s.position) out[s.id] = { ...s, name, ...(position ? { position } : {}) };
  }
  // nur umsortiert, ohne neue Reihenfolge? (z. B. auf den eigenen Platz gezogen)
  const before = sorted.map((s) => s.id).join(), after = order.map((s) => s.id).join();
  if (before === after && [...names].every(([id, n]) => sorted.find((s) => s.id === id)!.name === n)) return {};
  return out;
}

/** Ordner umbenennen bzw. – mit „/“ im neuen Namen – verschieben; leerer Name löst den Ordner auf */
export function renameStyleFolder(styles: readonly Style[], path: string, name: string): StyleWrite {
  const f = nameParts(path).join("/");
  const parent = folderOf(f);
  const nn = nameParts(name).join("/");
  const dest = [parent, nn].filter(Boolean).join("/");
  if (!f || dest === f) return {};
  const out: StyleWrite = {};
  for (const s of styles) {
    if (!inFolder(s.name, f)) continue;
    const tail = nameParts(s.name).join("/").slice(f.length + 1);
    out[s.id] = { ...s, name: dest ? `${dest}/${tail}` : tail };
  }
  return out;
}

/** Ordner auflösen: Inhalt eine Ebene höher */
export const ungroupStyleFolder = (styles: readonly Style[], path: string): StyleWrite => renameStyleFolder(styles, path, "");

/** Ein Schritt nach oben/unten (für Tastatur): Stil vor den vorigen bzw. hinter den nächsten Eintrag desselben Ordners */
export function stepStyle(styles: readonly Style[], id: string, dir: -1 | 1): StyleWrite {
  const s = styles.find((x) => x.id === id);
  if (!s) return {};
  const f = folderOf(s.name);
  const sibs = sortStyles(styles).filter((x) => folderOf(x.name) === f);
  const k = sibs.findIndex((x) => x.id === id), o = sibs[k + dir];
  if (!o) return {};
  return moveInStyleTree(styles, { style: id }, dir < 0 ? { parent: f, before: o.id } : { parent: f, after: o.id });
}
