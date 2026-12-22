/**
 * Prototyp-Einstellungen der Seite (Welle 12.1) – reine Logik: Gerät und Hintergrund fürs Präsentieren stehen im
 * Dokument (Seite, `prototype.device`/`prototype.background`) statt im Browser; Übernahme der alten Browser-Einstellung.
 */
import type { Color, MoqliDocument, Node, NodeId, PrototypeInfo } from "@moqli/model";

export type PresentDevice = NonNullable<PrototypeInfo["device"]>;

/** Gerät beim Präsentieren: „auto“ wählt nach Breite des Bildschirms */
export const PRESENT_DEVICES: [PresentDevice | "auto", string][] = [["auto", "Automatisch (nach Breite)"], ["phone", "Smartphone"], ["tablet", "Tablet"], ["desktop", "Browserfenster"], ["none", "Ohne Rahmen"]];

/** Hintergrund des Players, wenn die Seite keinen eigenen hat (wie bisher) */
export const PRESENT_BACKGROUND: Color = { r: 0.12, g: 0.12, b: 0.13, a: 1 };

/** Früher im Browser gemerktes Gerät (für alle Dateien gleich) */
export const LEGACY_DEVICE_KEY = "moqli.proto.device";
/** Merker je Datei: alte Einstellung schon übernommen */
export const migratedKey = (fileId: string) => `moqli.proto.device.migrated.${fileId}`;

/** Gespeicherten Wert prüfen: nur ein ausdrücklich gewähltes Gerät zählt („auto“ ist der Normalfall) */
export function legacyDevice(stored: string | null | undefined): PresentDevice | undefined {
  return stored && PRESENT_DEVICES.some(([k]) => k === stored) && stored !== "auto" ? stored as PresentDevice : undefined;
}

/**
 * Übernahme beim ersten Öffnen einer Datei: Das alte Gerät galt für jede Seite, also bekommen es alle Seiten ohne
 * eigenes Gerät. Ergebnis: Änderungen je Seite (leer = nichts zu tun).
 */
export function deviceMigration(doc: MoqliDocument, stored: string | null | undefined): Record<NodeId, Partial<Node>> {
  const device = legacyDevice(stored);
  const out: Record<NodeId, Partial<Node>> = {};
  if (!device) return out;
  for (const n of Object.values(doc.nodes)) {
    if (n.type !== "page" || n.prototype?.device) continue;
    out[n.id] = { prototype: { ...(n.prototype ?? {}), device } };
  }
  return out;
}

/** Prototyp-Feld der Seite setzen bzw. entfernen (undefined), leere Angaben fallen weg */
export function pagePrototype(page: Node, patch: Partial<PrototypeInfo>): Partial<Node> {
  const next: PrototypeInfo = { ...(page.prototype ?? {}), ...patch };
  for (const k of Object.keys(next) as (keyof PrototypeInfo)[]) if (next[k] === undefined) delete next[k];
  return { prototype: Object.keys(next).length ? next : undefined };
}

/** Abläufe einer Seite in Ebenenreihenfolge (oberste Frames, auch in Abschnitten), mit Beschreibung */
export function pageFlows(doc: MoqliDocument, pageId: NodeId, children?: Map<NodeId, Node[]>): { id: NodeId; name: string; description?: string; frame: string }[] {
  const kids = (id: NodeId) => children?.get(id) ?? Object.values(doc.nodes).filter((n) => n.parentId === id).sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
  const out: { id: NodeId; name: string; description?: string; frame: string }[] = [];
  const walk = (id: NodeId) => {
    for (const n of kids(id)) {
      if (n.type === "section") { walk(n.id); continue; }
      const s = n.prototype?.start;
      if (s) out.push({ id: n.id, name: s.name, frame: n.name, ...(s.description ? { description: s.description } : {}) });
    }
  };
  walk(pageId);
  return out;
}
