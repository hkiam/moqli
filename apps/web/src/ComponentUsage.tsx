/**
 * Inspektor (Ansicht): Instanzen einer Komponente bzw. eines Sets in der ganzen Datei, mit Seite und Sprung dorthin.
 * Kleine Dateien zählen im Browser; seitenweise geöffnete große Dateien fragen den Server (docs/19, Phase 2.5), weil
 * der Browser nur die geladenen Seiten kennt.
 */
import { useMemo } from "react";
import { instancesByComponent, pageOf, type MoqliDocument } from "@moqli/model";
import { Button, Spinner } from "@fluentui/react-components";
import { api, type InstanceList } from "./api.ts";
import { useIndexed } from "./fileindex.ts";

const SHOWN = 30;

/** Komponente, deren Verwendung zu einer Auswahl passt: die Komponente selbst, bei Varianten und Instanzen das Set */
export function usageTarget(doc: MoqliDocument, id: string | undefined): string | undefined {
  const n = id && !id.includes(";") ? doc.nodes[id] : undefined;
  if (!n) return undefined;
  const comp = n.type === "instance" ? (n.component ? doc.nodes[n.component.componentId] : undefined) : n.type === "component" || n.type === "component-set" ? n : undefined;
  if (!comp) return n.type === "instance" ? n.component?.componentId : undefined;
  const set = comp.type === "component" && comp.parentId ? doc.nodes[comp.parentId] : undefined;
  return set?.type === "component-set" ? set.id : comp.id;
}

/** Instanzen im Volldokument (gleiche Zählung wie der Server) */
function localList(doc: MoqliDocument, componentId: string): InstanceList {
  const ids = instancesByComponent(doc).get(componentId) ?? [];
  const shown = ids.slice(0, 2000);
  return { version: 0, componentId, total: ids.length, truncated: shown.length < ids.length, instances: shown.map((id) => { const p = pageOf(doc, id); return { id, name: doc.nodes[id]?.name ?? id, ...(p ? { pageId: p } : {}) }; }) };
}

export function ComponentUsage({ fileId, doc, componentId, partial, version, pageNames, onJump, pageId, onSelectAll }: {
  fileId: string; doc: MoqliDocument; componentId: string;
  /** seitenweise geöffnet: Zahlen vom Server */
  partial: boolean; version: number | undefined; pageNames: Map<string, string>;
  onJump(id: string, pageId: string | undefined): void;
  /** angezeigte Seite und „Alle auf dieser Seite auswählen“ (wie Figma „Select all instances“) */
  pageId?: string | undefined; onSelectAll?(ids: string[]): void;
}) {
  const remote = useIndexed(partial, fileId, version, `instances:${componentId}`, () => api.fileIndex.instances(fileId, componentId));
  const local = useMemo(() => (partial ? undefined : localList(doc, componentId)), [partial, doc, componentId]);
  const list = partial ? remote : local;
  if (list === undefined) return <Spinner size="tiny" label="Instanzen zählen …" />;
  if (list === null) return <p className="hint">Instanzen in der ganzen Datei ließen sich nicht ermitteln (nur geladene Seiten bekannt).</p>;
  const pages = new Set(list.instances.map((i) => i.pageId));
  // nur die vollständig bekannten (bei abgeschnittener Liste fehlen Instanzen dieser Seite ggf.)
  const here = pageId ? list.instances.filter((i) => i.pageId === pageId).map((i) => i.id) : [];
  return (
    <section data-testid="component-usage">
      <div className="prop">{list.total === 0 ? "Keine Instanzen in dieser Datei" : `${list.total.toLocaleString("de-DE")} ${list.total === 1 ? "Instanz" : "Instanzen"} auf ${pages.size} ${pages.size === 1 ? "Seite" : "Seiten"}`}</div>
      {onSelectAll && here.length > 1 && (
        <Button size="small" onClick={() => onSelectAll(here)} title="Alle Instanzen dieser Komponente auf der angezeigten Seite auswählen, z. B. um sie gemeinsam zu ändern">
          {list.truncated ? "Instanzen" : `Alle ${here.length}`} auf dieser Seite auswählen
        </Button>
      )}
      {list.instances.length > 0 && (
        <ul className="usage-list" role="list">
          {list.instances.slice(0, SHOWN).map((i) => (
            <li key={i.id}><button type="button" className="link" onClick={() => onJump(i.id, i.pageId)} title={`Zur Instanz „${i.name}“ springen`}>
              {i.name}{i.pageId ? <small className="muted"> · {pageNames.get(i.pageId) ?? i.pageId}</small> : null}
            </button></li>
          ))}
          {list.instances.length > SHOWN && <li className="hint">… und {(list.total - SHOWN).toLocaleString("de-DE")} weitere</li>}
        </ul>
      )}
    </section>
  );
}
