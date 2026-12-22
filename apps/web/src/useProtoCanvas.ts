/**
 * Prototyp auf der Fläche (Welle 12.1/12.2): gewählte Verbindung, Umhängen und Löschen von Pfeilen, Startfähnchen der
 * Abläufe, Übernahme des früher im Browser gemerkten Präsentationsgeräts. Jede Änderung ist ein Rückgängig-Schritt.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { MoqliDocument, Node } from "@moqli/model";
import { collectLinks, moveFlowStart, removeLink, retargetLink, sameRef, type LinkRef } from "./protolinks.ts";
import { deviceMigration, LEGACY_DEVICE_KEY, migratedKey } from "./protosettings.ts";
import type { ProtoLink } from "./CanvasView.tsx";

interface Args {
  /** Modus Prototyp aktiv */
  active: boolean;
  /** Bearbeiten erlaubt (sonst nur ansehen) */
  editing: boolean;
  /** aktueller Stand des Dokuments (Live-Spiegel) */
  doc: MoqliDocument | undefined;
  hits: { address: string; node: Node; depth: number }[] | undefined;
  selected: string | undefined;
  select(address: string | undefined): void;
  /** Änderungen je Knoten als ein Rückgängig-Schritt schreiben */
  write(patch: Record<string, Partial<Node>>): void;
  /** Änderung an einer Ebene in einer Instanz (wird zum Override der Instanz, hier: Prototyp-Override) */
  editInstance?(address: string, patch: Partial<Node>): void;
  showInspector(): void;
}

export function useProtoCanvas({ active, editing, doc, hits, selected, select, write, editInstance, showInspector }: Args) {
  const [picked, setPicked] = useState<LinkRef>();
  // Auswahl woanders hin oder Modus gewechselt: Verbindung nicht mehr gewählt
  useEffect(() => { if (picked && (!active || selected !== picked.node)) setPicked(undefined); }, [active, selected, picked]);

  const links = useMemo<ProtoLink[] | undefined>(() => {
    if (!active || !hits) return undefined;
    const tops = new Set(hits.filter((h) => h.depth === 0).map((h) => h.address));
    // Ebenen in Instanzen: umhängen und löschen als Prototyp-Override (sonst reine Anzeige)
    return collectLinks(hits, tops).map((l) => (l.from.includes(";") && !editInstance ? { from: l.from, to: l.to, kind: l.kind } : { ...l, ...(sameRef(l.ref, picked) ? { picked: true } : {}) }));
  }, [active, hits, picked, editInstance]);

  const flows = useMemo(() => (active && hits ? hits.filter((h) => h.depth === 0 && h.node.prototype?.start).map((h) => ({ address: h.address, name: h.node.prototype!.start!.name })) : undefined), [active, hits]);

  const onLinkPick = useCallback((ref: LinkRef) => {
    select(ref.node);
    setPicked(ref);
    showInspector();
  }, [select, showInspector]);

  const onLinkEnd = useCallback((ref: LinkRef, to: string | undefined) => {
    if (ref.node.includes(";")) {
      // Ebene in einer Instanz: vom aufgelösten Prototyp (geerbt oder überschrieben) ausgehen, Ergebnis als Override
      const proto = hits?.find((h) => h.address === ref.node)?.node.prototype;
      if (!editInstance || !proto) return;
      const next = to === undefined ? removeLink(proto, ref) : retargetLink(proto, ref, to);
      if (next === false || (to !== undefined && !next)) return;
      editInstance(ref.node, { prototype: next });
      if (to === undefined) setPicked(undefined);
      return;
    }
    const n = doc?.nodes[ref.node];
    if (!n) return;
    if (to === undefined) {
      const next = removeLink(n.prototype, ref);
      if (next === false) return;
      write({ [n.id]: { prototype: next } });
      setPicked(undefined);
      return;
    }
    const next = retargetLink(n.prototype, ref, to);
    if (next) write({ [n.id]: { prototype: next } });
  }, [doc, write, hits, editInstance]);

  const onFlowMove = useCallback((from: string, to: string) => {
    const patch = doc ? moveFlowStart(doc, from, to) : undefined;
    if (patch) { write(patch); select(to); }
  }, [doc, write, select]);

  /** Entf mit gewählter Verbindung: nur sie löschen, nicht die Ebene */
  const deleteLink = picked && editing ? () => onLinkEnd(picked, undefined) : undefined;

  return {
    picked,
    links,
    canvasProps: {
      ...(flows?.length ? { flows } : {}),
      ...(active ? { onLinkPick } : {}),
      ...(active && editing ? { onLinkEnd, onFlowMove } : {}),
    },
    deleteLink,
  };
}

/**
 * Gerät beim Präsentieren stand früher im Browser (für alle Dateien): beim ersten Öffnen einer Datei mit Schreibrecht
 * in die Seiten übernehmen – ohne Rückgängig-Schritt (`write` schreibt außerhalb der Aufnahme).
 */
export function useLegacyDeviceMigration(fileId: string | undefined, doc: MoqliDocument | undefined, editing: boolean, write: (patch: Record<string, Partial<Node>>) => void) {
  const ready = !!doc;
  useEffect(() => {
    if (!fileId || !doc || !editing) return;
    let stored: string | null = null;
    try {
      if (localStorage.getItem(migratedKey(fileId))) return;
      stored = localStorage.getItem(LEGACY_DEVICE_KEY);
      localStorage.setItem(migratedKey(fileId), "1");
    } catch { return; }
    const patch = deviceMigration(doc, stored);
    if (Object.keys(patch).length) write(patch);
  }, [fileId, ready, editing]); // eslint-disable-line react-hooks/exhaustive-deps
}
