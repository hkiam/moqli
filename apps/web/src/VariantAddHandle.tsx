/**
 * „+“-Griff am Komponentenset auf der Fläche (wie Figma): Ist ein Set oder eine seiner Varianten gewählt, sitzt
 * mittig unter dem Set ein runder Plus-Knopf. Ein Klick legt eine neue Variante an – Kopie der zuletzt gewählten.
 */
import { useSyncExternalStore } from "react";
import { AddRegular } from "@fluentui/react-icons";
import type { ViewStore } from "./CanvasView.tsx";

export interface SetBounds { x: number; y: number; w: number; h: number }

/** Lage des Knopfs auf dem Bildschirm: mittig unter dem Set, unter der Größenmarke (34 px, unabhängig vom Zoom) */
export function variantHandlePos(b: SetBounds, view: { x: number; y: number; zoom: number }, gap = 34): { x: number; y: number } {
  return { x: (b.x + b.w / 2 - view.x) * view.zoom, y: (b.y + b.h - view.y) * view.zoom + gap };
}

export function VariantAddHandle({ store, bounds, onAdd }: { store: ViewStore; bounds: SetBounds | undefined; onAdd(): void }) {
  const v = useSyncExternalStore(store.subscribe, store.get);
  if (!bounds) return null;
  const p = variantHandlePos(bounds, v);
  return (
    <div className="pins variant-add-pin">
      <button type="button" className="variant-add-handle" style={{ left: p.x, top: p.y }} title="Variante hinzufügen" aria-label="Variante hinzufügen"
        onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onAdd(); }}>
        <AddRegular />
      </button>
    </div>
  );
}
