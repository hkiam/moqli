import { resolveTree, type MoqliDocument, type Node, type ResolvedNode } from "@moqli/model";

/** Beschriftung überschriebener Felder einer Instanz (wie Figma: was weicht von der Komponente ab) */
const FIELD: Record<string, string> = {
  text: "Text", fills: "Füllung", stroke: "Kontur", strokeProps: "Kontur", visible: "Sichtbarkeit", opacity: "Deckkraft", size: "Größe",
  transform: "Position", name: "Name", effects: "Effekte", cornerRadius: "Eckenradius", cornerSmoothing: "Eckenradius", autoLayout: "Auto Layout",
  bindings: "Variablen", swapComponentId: "Getauscht", layoutGrids: "Raster", visibleVariable: "Sichtbarkeit", fontStyle: "Schrift", locked: "Sperre",
};
const IGNORED = new Set(["derived"]);

export interface OverrideMarks {
  /** je Pfad innerhalb der Instanz („key/key“): überschriebene Felder */
  own: Map<string, string[]>;
  /** Pfade, unter denen etwas überschrieben ist (zum Wiederfinden zugeklappter Ebenen) */
  below: Set<string>;
}

/** Overrides einer Instanz nach Pfad – nur die eigenen, nicht die schon in der Komponente gesetzten */
export function overrideMarks(inst: Node | undefined): OverrideMarks {
  const own = new Map<string, string[]>(), below = new Set<string>();
  for (const o of inst?.component?.overrides ?? []) {
    const fields = [...new Set(Object.keys(o.props).filter((k) => !IGNORED.has(k)).map((k) => FIELD[k] ?? k))];
    if (!fields.length) continue;
    const key = o.path.join("/");
    own.set(key, [...new Set([...(own.get(key) ?? []), ...fields])]);
    for (let i = 0; i < o.path.length; i++) below.add(o.path.slice(0, i).join("/"));
  }
  return { own, below };
}

/** Pfad einer Adresse innerhalb ihrer obersten Instanz („inst;a/b“ → „a/b“, oberste Instanz → „“) */
export const pathOf = (address: string) => address.split(";")[1] ?? "";

/** Inhalt einer Instanz für die Ebenenliste (auch ausgeblendete Ebenen, wie Figma) */
export function instanceChildren(doc: MoqliDocument, instanceId: string, children: Map<string, Node[]>): ResolvedNode[] {
  return resolveTree(doc, instanceId, { children, includeHidden: true })?.children ?? [];
}

/** Adressen, die aufgeklappt sein müssen, damit eine Ebene in einer Instanz sichtbar ist („i;a/b“ → i, i;a) */
export function revealAddresses(address: string): string[] {
  const [inst, path] = address.split(";");
  if (!path) return [];
  const keys = path.split("/");
  return [inst!, ...keys.slice(0, -1).map((_, i) => `${inst};${keys.slice(0, i + 1).join("/")}`)];
}

/**
 * Schlüssel, die aufgeklappt sein müssen, damit eine gewählte Ebene in der Liste der Seite steht (von oben nach unten):
 * ihre Vorfahren unterhalb der Seite, bei Ebenen in Instanzen dazu die Instanz und die Zwischenebenen („i;a“). Fehlt ein
 * Vorfahre im Dokument (Seite bzw. Hülle noch nicht geladen), endet der Weg dort – die Liste versucht es nach dem
 * Nachladen erneut.
 */
export function revealKeys(doc: MoqliDocument, address: string, pageId: string): string[] {
  const up: string[] = [];
  let cur = doc.nodes[address.split(";")[0]!];
  for (let i = 0; cur?.parentId && cur.parentId !== pageId && i < 1000; i++) {
    const parent: Node | undefined = doc.nodes[cur.parentId];
    if (!parent || parent.type === "page" || parent.type === "document") break;
    up.push(parent.id);
    cur = parent;
  }
  return [...up.reverse(), ...revealAddresses(address)];
}

/**
 * Zeile im Listenbereich sichtbar machen (wie `scrollIntoView({ block: "nearest" })`, aber nur innerhalb der Liste –
 * die Seite selbst bleibt stehen). Liefert den neuen `scrollTop` oder `undefined`, wenn die Zeile schon ganz sichtbar ist.
 * `rowTop`/`rowBottom` relativ zum Inhalt der Liste; `margin`: etwas Luft, damit die Zeile nicht am Rand klebt.
 */
export function scrollToShow(scrollTop: number, viewHeight: number, rowTop: number, rowBottom: number, margin = 8): number | undefined {
  if (rowTop >= scrollTop && rowBottom <= scrollTop + viewHeight) return undefined;
  // höher als die Liste: oben ausrichten
  if (rowTop < scrollTop || rowBottom - rowTop > viewHeight) return Math.max(0, rowTop - margin);
  return Math.max(0, rowBottom - viewHeight + margin);
}

/**
 * Knoten samt allen Nachkommen auf- bzw. zuklappen (⌥-Klick auf den Pfeil, wie in Figma). `kidsOf` liefert die
 * Schlüssel der Kinder, die selbst Kinder haben (Knoten-IDs bzw. Adressen in Instanzen). Aufgeklappt werden
 * höchstens `limit` weitere Knoten, damit ein ⌥-Klick auf einen riesigen Frame die Liste nicht lahmlegt
 * (in Breitensuche: die oberen Ebenen zuerst); zugeklappt wird immer ganz.
 */
export function toggleDeep(open: ReadonlySet<string>, root: string, want: boolean, kidsOf: (key: string) => readonly string[], limit = 5000): Set<string> {
  const next = new Set(open);
  const queue = [root];
  let added = 0;
  for (let i = 0; i < queue.length; i++) {
    const k = queue[i]!;
    if (!want) next.delete(k);
    else if (!next.has(k)) { if (added >= limit) break; next.add(k); added++; }
    queue.push(...kidsOf(k));
  }
  return next;
}

/** Elternpfad eines Suchtreffers („Startseite › Karte“): Namen von oben nach unten, ohne Seite und ohne den Treffer selbst */
export function parentNames(doc: MoqliDocument, id: string, pageId: string): string[] {
  const out: string[] = [];
  const self = doc.nodes[id];
  let cur = self?.parentId ? doc.nodes[self.parentId] : undefined;
  for (let i = 0; cur && cur.id !== pageId && cur.type !== "page" && i < 500; i++) {
    out.push(cur.name || "(ohne Namen)");
    cur = cur.parentId ? doc.nodes[cur.parentId] : undefined;
  }
  return out.reverse();
}

const SEP = " › ";
/**
 * Pfad gekürzt auf etwa `max` Zeichen: vorn fallen Ebenen weg („… › Karte › Inhalt“), die unmittelbare Elternebene
 * bleibt immer stehen; ist schon sie zu lang, wird ihr Name in der Mitte gekürzt.
 */
export function shortPath(names: readonly string[], max = 40): string {
  if (!names.length) return "";
  const full = names.join(SEP);
  if (full.length <= max) return full;
  const lead = `…${SEP}`;
  let tail: string[] = [];
  for (let i = names.length - 1; i >= 0; i--) {
    const cand = [names[i]!, ...tail];
    if (lead.length + cand.join(SEP).length > max) break;
    tail = cand;
  }
  if (tail.length) return lead + tail.join(SEP);
  const last = names[names.length - 1]!, room = Math.max(4, max - lead.length);
  const head = Math.ceil((room - 1) / 2), end = Math.floor((room - 1) / 2);
  return `${lead}${last.slice(0, head)}…${last.slice(last.length - end)}`;
}

/** Schrittweite beim automatischen Scrollen am Rand der Liste während des Ziehens (negativ = nach oben, 0 = nicht scrollen) */
export function edgeScroll(y: number, top: number, bottom: number, zone = 28, maxStep = 14): number {
  if (bottom - top < zone * 3) return 0;
  if (y < top + zone) return -Math.ceil(maxStep * Math.min(1, (top + zone - y) / zone));
  if (y > bottom - zone) return Math.ceil(maxStep * Math.min(1, (y - (bottom - zone)) / zone));
  return 0;
}

/** Verweildauer über einem zugeklappten Container beim Ziehen, bis er aufklappt (Figma: rund eine halbe Sekunde) */
export const DRAG_EXPAND_MS = 500;
