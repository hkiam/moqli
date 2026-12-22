/**
 * Entwickeln-Übersicht im Viewer (Modus „Entwickeln“ unter dem Inspektor, sonst als eigenes Panel): Status und Code-Link der Auswahl, offene Aufgaben; der Versionsverlauf hat ein eigenes Panel (VersionsPanel.tsx).
 * Dieselben Funktionen gibt es über REST und MCP (docs/08-entwickler-roundtrip.md).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { scanReactComponents } from "@moqli/io-code";
import { api, type RepoLinkCheck, type RepoMention, type CodeConnectReport, ASPECT_LABEL, type TokenFormat, DEV_STATUS_LABEL, type ChangeSet, type CodeLink, type DevItem, type DevStatus, type FileMeta } from "./api.ts";
import { Badge, Button, CounterBadge, Field, Input, Select, Textarea, ToggleButton } from "@fluentui/react-components";
import { BranchForkRegular, ScanRegular, ArrowDownloadRegular, BotRegular, HistoryRegular, ColumnDoubleCompareRegular, CopyRegular, FolderOpenRegular, LinkRegular } from "@fluentui/react-icons";
import { attempt, clickable, ErrorNote, Modal, notify, relTime } from "./ui.tsx";
import { ReviewsSection } from "./Reviews.tsx";
import { RequirementsSection } from "./Requirements.tsx";

interface Props {
  meta: FileMeta;
  /** Ausgewählte Ebene (Adresse; in Instanzen zählt der Instanzknoten) */
  /** `component`: bei Instanzen die Komponente (bzw. ihr Satz), an der der Code-Link hängt */
  selected: { address: string; name: string; component?: { id: string; name: string } | undefined } | undefined;
  canDevelop: boolean;
  canWrite: boolean;
  /** Ändert sich bei Live-Ereignissen → neu laden */
  refreshKey: number;
  onZoomTo(nodeId: string): void;
  /** Fokusansicht auf eine Ebene (ggf. auf einer anderen Seite) */
  onFocus?(nodeId: string, pageId?: string | null): void;
  /** Versionsverlauf öffnen (eigenes Panel, Welle 13.1) */
  onShowVersions?(): void;
  /** Abschnitt ganz oben (Vorschläge von Agenten) */
  top?: React.ReactNode;
  /** Asset-Liste der Datei (Welle 14.2; braucht Dokument und Renderer aus dem Viewer) */
  assets?: React.ReactNode;
}

const STATUS: DevStatus[] = ["ready", "in_progress", "done"];

export function DevPanel({ meta, selected, canDevelop, canWrite, refreshKey, onZoomTo, onFocus, onShowVersions, top, assets }: Props) {
  const [items, setItems] = useState<DevItem[]>([]);
  const [error, setError] = useState<string>();
  /** Prüfung der Code-Links gegen das verbundene Repository (undefined = keines verbunden) */
  const [links, setLinks] = useState<Map<string, RepoLinkCheck>>();
  const reload = useCallback(() => {
    api.devItems(meta.id).then(setItems).catch((e: Error) => setError(e.message));
    api.repoLinks(meta.id).then((l) => setLinks(new Map(l.map((x) => [x.nodeId, x])))).catch(() => setLinks(undefined));
  }, [meta.id]);
  useEffect(reload, [reload, refreshKey, meta.version]);

  const nodeId = selected?.address.split(";")[0];
  const item = items.find((i) => i.nodeId === nodeId);
  const open = items.filter((i) => i.status && (i.status !== "done" || i.changedSince));

  return (
    <div className="dev-panel">
      <ErrorNote error={error} />
      {top}
      {selected && nodeId
        ? <Selection key={`sel-${nodeId}`} fileId={meta.id} nodeId={nodeId} name={selected.name} inInstance={selected.address.includes(";")} item={item}
            codeOf={selected.component ? { ...selected.component, item: items.find((i) => i.nodeId === selected.component!.id) } : undefined} canDevelop={canDevelop} onChanged={reload} setError={setError} link={links?.get(selected.component?.id ?? nodeId)} repo={!!links}
            {...(onFocus && !selected.address.includes(";") ? { onFocus: () => onFocus(nodeId) } : {})} />
        : <section className="hint">Frame oder Komponente auswählen, um sie für die Entwicklung zu markieren oder mit Code zu verknüpfen.</section>}
      {selected && nodeId && !selected.address.includes(";") && <RequirementsSection key={`req-${nodeId}`} fileId={meta.id} nodeId={nodeId} name={selected.name} canWrite={canWrite} canDevelop={canDevelop} refreshKey={refreshKey} setError={setError} />}

      <ReviewsSection meta={meta} selected={selected && nodeId && !selected.address.includes(";") ? { nodeId, name: selected.name } : undefined} canWrite={canWrite} refreshKey={refreshKey} onZoomTo={onZoomTo} setError={setError} />

      <section>
        <h3>Aufgaben {open.length > 0 && <CounterBadge count={open.length} size="small" />}</h3>
        {open.length === 0 && <p className="hint">Nichts offen. Markierte Frames erscheinen hier – auch für KI-Agenten über MCP (<code>list_dev_items</code>).</p>}
        <ul className="dev-list">
          {open.map((i) => (
            <li key={i.nodeId} {...clickable(() => onZoomTo(i.nodeId))} className={i.nodeId === nodeId ? "on" : ""}>
              <span className={`status-dot ${i.status}`} title={i.status ? DEV_STATUS_LABEL[i.status] : ""} />
              <span className="name" title={i.name}>{i.name}</span>
              {i.changedSince && <Badge appearance="tint" color="warning" size="small" title={`Seit Version ${i.statusVersion} geändert`}>geändert</Badge>}
              {i.code?.component && <code className="small">{i.code.component}</code>}
              {links?.get(i.nodeId)?.ok === false && <Badge appearance="tint" color="danger" size="small" title={`${links.get(i.nodeId)!.path} gibt es im Repository nicht`}>Link kaputt</Badge>}
              {onFocus && <Button size="small" appearance="subtle" icon={<ScanRegular />} aria-label={`${i.name} in der Fokusansicht öffnen`} title="Fokusansicht"
                onClick={(e) => { e.stopPropagation(); onFocus(i.nodeId, i.pageId); }} />}
            </li>
          ))}
        </ul>
      </section>

      {assets}

      <Tokens fileId={meta.id} version={meta.version} canWrite={canWrite} />

      <section>
        <h3>Doku-Seite</h3>
        <div className="row-form">
          <Button size="small" as="a" href={api.docsUrl(meta.id)} target="_blank" rel="noreferrer">Öffnen</Button>
          <Button size="small" icon={<ArrowDownloadRegular />} as="a" href={api.docsUrl(meta.id, "zip")} download>Als Paket</Button>
        </div>
        <p className="hint">Komponenten mit Bild, Varianten, Eigenschaften und Code-Nutzung, dazu alle Tokens. Das Paket ist statisch (zum Hosten) und enthält Storybook-Stories für verbundene Komponenten.</p>
      </section>

      {canDevelop && <RepoConnect fileId={meta.id} onZoomTo={onZoomTo} onConnected={reload} />}

      {onShowVersions && (
        <section id="dev-versions">
          <h3>Versionen</h3>
          <div className="row-form">
            <Button size="small" icon={<HistoryRegular />} onClick={onShowVersions}>Versionsverlauf</Button>
            <span className="hint">v{meta.version}</span>
          </div>
        </section>
      )}
    </div>
  );
}

function Selection({ fileId, nodeId, name, inInstance, item: ownItem, codeOf, canDevelop, onChanged, setError, onFocus, link, repo }: {
  fileId: string; nodeId: string; name: string; inInstance: boolean; item: DevItem | undefined; canDevelop: boolean; onChanged(): void; setError(e: string | undefined): void; onFocus?(): void;
  /** Instanz: Code-Link gehört zur Komponente – dort lesen und speichern (der Code-Export sucht ihn dort) */
  codeOf?: { id: string; name: string; item: DevItem | undefined } | undefined;
  /** Prüfung des Code-Links im Repository */ link?: RepoLinkCheck | undefined; /** Repository verbunden */ repo?: boolean;
}) {
  const item = ownItem;
  const codeItem = codeOf ? codeOf.item : ownItem;
  const codeId = codeOf?.id ?? nodeId;
  const [code, setCode] = useState<CodeLink>(codeItem?.code ?? {});
  const [note, setNote] = useState(codeItem?.note ?? "");
  const [editing, setEditing] = useState(false);
  const [story, setStory] = useState(false);
  const [diff, setDiff] = useState(false);
  const save = (b: Parameters<typeof api.setDev>[2], msg = "Gespeichert", id = nodeId) => void attempt(async () => { const r = await api.setDev(fileId, id, b); onChanged(); setEditing(false); notify(r?.rules ? rulesNote(r.rules) : msg, r?.rules ? "info" : undefined); }, setError);

  return (
    <section>
      <h3>Auswahl</h3>
      <p className="dev-target"><strong title={name}>{name}</strong>{inInstance && <small className="muted"> (Instanz)</small>}
        {onFocus && <Button size="small" appearance="subtle" icon={<ScanRegular />} onClick={onFocus} title="Nur diese Ebene zeigen, mit Status und Vor/Zurück durch alle markierten Ebenen (Esc beendet)">Fokusansicht</Button>}</p>
      {item?.changedSince && <div className="notice warn">Das Design hat sich seit Version {item.statusVersion} geändert – Umsetzung prüfen.
        {item.statusVersion && item.currentVersion && <div><Button size="small" icon={<ColumnDoubleCompareRegular />} onClick={() => setDiff(true)}>Änderungen ansehen</Button></div>}</div>}
      {diff && item?.statusVersion && item.currentVersion && <CompareDialog fileId={fileId} from={item.statusVersion} to={item.currentVersion} frame={{ id: nodeId, name, status: "changed" }} onClose={() => setDiff(false)} />}
      <div className="status-group" role="group" aria-label="Entwicklungsstatus">
        {STATUS.map((s) => (
          <ToggleButton key={s} size="small" checked={item?.status === s} disabled={!canDevelop} icon={<span className={`status-dot ${s}`} />}
            onClick={() => save({ status: item?.status === s ? null : s }, item?.status === s ? "Status entfernt" : `Status: ${DEV_STATUS_LABEL[s]}`)}
            title={item?.status === s ? "Status entfernen" : DEV_STATUS_LABEL[s]}>
            {DEV_STATUS_LABEL[s].replace(" für Entwicklung", "")}
          </ToggleButton>
        ))}
      </div>
      {item?.updatedBy && <p className="hint">{item.updatedVia === "token" && <BotRegular className="inline-icon" aria-label="Agent" />}{item.updatedBy.name} · {relTime(item.updatedAt)}{item.statusVersion ? ` · Version ${item.statusVersion}` : ""}</p>}

      <h3>Code</h3>
      {codeOf && <p className="hint">Gilt für die Komponente „{codeOf.name}“ und damit für alle ihre Instanzen.</p>}
      {!editing && (codeItem?.code
        ? <div className="code-link">
            {codeItem.code.component && <div><code>{`<${codeItem.code.component} />`}</code></div>}
            {codeItem.code.path && <div className="muted small">{codeItem.code.repo ? `${codeItem.code.repo} · ` : ""}{link?.url ? <a href={link.url} target="_blank" rel="noreferrer noopener">{codeItem.code.path}</a> : codeItem.code.path}
              {link?.ok === false && <Badge appearance="tint" color="danger" size="small" className="ml-s">nicht im Repository</Badge>}
              {link?.ok === null && <Badge appearance="tint" size="small" className="ml-s" title={link.error}>nicht prüfbar</Badge>}</div>}
            {codeItem.code.url && <a href={codeItem.code.url} target="_blank" rel="noreferrer noopener">{codeItem.code.url.replace(/^https?:\/\//, "")}</a>}
            {codeItem.code.storybook && <div><Button size="small" icon={<ColumnDoubleCompareRegular />} onClick={() => setStory(true)}>Storybook vergleichen</Button></div>}
            {codeItem.code.props && Object.keys(codeItem.code.props).length > 0 && <div className="muted small">Props: {Object.values(codeItem.code.props).map((p) => p.prop).join(", ")}</div>}
            {codeItem.note && <p className="small">{codeItem.note}</p>}
          </div>
        : <p className="hint">Noch nicht verknüpft. Agenten tun das mit <code>link_code</code>; <code>generate_code</code> nutzt verknüpfte Komponenten dann direkt.</p>)}
      {canDevelop && !editing && <div><Button size="small" icon={<LinkRegular />} onClick={() => setEditing(true)}>{codeItem?.code ? "Bearbeiten" : "Mit Code verknüpfen"}</Button></div>}
      {editing && (
        <form className="form compact" onSubmit={(e) => { e.preventDefault(); save({ code: code.component || code.path || code.url || code.repo ? code : null, note: note || null }, "Gespeichert", codeId); }}>
          <Field label="Komponente" size="small"><Input size="small" placeholder="z. B. Button" value={code.component ?? ""} onChange={(_, d) => setCode({ ...code, component: d.value })} /></Field>
          <Field label="Pfad" size="small"><Input size="small" placeholder="src/components/Button.tsx" value={code.path ?? ""} onChange={(_, d) => setCode({ ...code, path: d.value })} /></Field>
          <Field label="Repository" size="small"><Input size="small" placeholder="optional" value={code.repo ?? ""} onChange={(_, d) => setCode({ ...code, repo: d.value })} /></Field>
          <Field label="URL" size="small"><Input size="small" type="url" placeholder="PR, Quelltext … (optional)" value={code.url ?? ""} onChange={(_, d) => setCode({ ...code, url: d.value || undefined })} /></Field>
          <Field label="Storybook-Story" size="small" hint="iframe-Adresse, z. B. …/iframe.html?id=button--primary"><Input size="small" type="url" placeholder="optional" value={code.storybook ?? ""} onChange={(_, d) => setCode({ ...code, storybook: d.value || undefined })} /></Field>
          <Field label="Notiz" size="small"><Textarea size="small" rows={2} value={note} onChange={(_, d) => setNote(d.value)} /></Field>
          <div className="buttons"><Button size="small" onClick={() => setEditing(false)}>Abbrechen</Button><Button size="small" appearance="primary" type="submit">Speichern</Button></div>
        </form>
      )}
      {repo && <Mentions fileId={fileId} nodeId={codeId} />}
      {story && codeItem?.code?.storybook && <StoryCompareDialog fileId={fileId} nodeId={codeId} name={name} url={codeItem.code.storybook} onClose={() => setStory(false)} />}
    </section>
  );
}

/**
 * Design ↔ Storybook: das Bild der Komponente und die Story (iframe) nebeneinander oder übereinander mit
 * einstellbarer Deckkraft – für den Sichtvergleich der Umsetzung. Die Story wird in Design-Größe gezeigt.
 */
const MR_STATE: Record<string, string> = { opened: "offen", merged: "gemergt", closed: "geschlossen", pushed: "Commit" };

/** Merge Requests und Commits aus dem Repository, die diesen Frame nennen */
function Mentions({ fileId, nodeId }: { fileId: string; nodeId: string }) {
  const [list, setList] = useState<RepoMention[]>();
  useEffect(() => { api.repoMentions(fileId, nodeId).then(setList).catch(() => setList([])); }, [fileId, nodeId]);
  if (!list) return null;
  return (
    <div className="repo-mentions">
      <h4>Merge Requests</h4>
      {!list.length ? <p className="hint">Noch keiner. MRs und Commits, die einen Link auf diesen Frame (oder <code>moqli:{fileId}#{nodeId}</code>) enthalten, erscheinen hier; gemergt setzen sie den Frame auf „umgesetzt“.</p> : (
        <ul className="dev-list">
          {list.map((m) => (
            <li key={`${m.kind}:${m.ref}`}>
              <span className={`status-dot ${m.state === "merged" ? "done" : m.state === "opened" ? "in_progress" : ""}`} />
              <a className="name" href={m.url} target="_blank" rel="noreferrer noopener" title={m.title}>{m.kind === "mr" ? `!${m.ref}` : m.ref.slice(0, 8)} {m.title}</a>
              <small className="muted">{MR_STATE[m.state] ?? m.state}{m.pipeline ? ` · Pipeline ${m.pipeline}` : ""}{m.author ? ` · ${m.author}` : ""}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function StoryCompareDialog({ fileId, nodeId, name, url, onClose }: { fileId: string; nodeId: string; name: string; url: string; onClose(): void }) {
  const [mode, setMode] = useState<"side" | "overlay">("side");
  const [opacity, setOpacity] = useState(50);
  const [size, setSize] = useState<{ w: number; h: number }>();
  const src = api.nodeImageUrl(fileId, nodeId, 1);
  const frame = <iframe src={url} title={`Storybook: ${name}`} className="story-frame" style={size ? { width: size.w, height: size.h } : undefined} sandbox="allow-scripts allow-same-origin" />;
  return (
    <Modal title={`${name}: Design ↔ Storybook`} onClose={onClose} wide>
      <div className="row compare-modes">
        <ToggleButton size="small" checked={mode === "side"} onClick={() => setMode("side")}>Nebeneinander</ToggleButton>
        <ToggleButton size="small" checked={mode === "overlay"} onClick={() => setMode("overlay")}>Überlagert</ToggleButton>
        <a className="small" href={url} target="_blank" rel="noreferrer noopener">In Storybook öffnen</a>
      </div>
      {mode === "side" ? (
        <div className="compare-side">
          <figure><figcaption>Design</figcaption><img src={src} alt={name} onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} /></figure>
          <figure><figcaption>Storybook</figcaption>{frame}</figure>
        </div>
      ) : (
        <>
          <div className="story-overlay">
            {frame}
            <img src={src} alt={name} style={{ opacity: opacity / 100 }} onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
          </div>
          <label className="row small">
            <span>Storybook</span>
            <input type="range" min={0} max={100} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} aria-label="Deckkraft des Designs" className="grow" />
            <span>Design</span>
          </label>
        </>
      )}
      <p className="hint">Die Story muss Einbetten erlauben (Storybook-<code>iframe.html</code>); Ränder der Story-Vorschau ggf. mit <code>layout: "centered"</code> bzw. <code>"fullscreen"</code> angleichen.</p>
    </Modal>
  );
}

export interface CompareFrame { id: string; name: string; status: "added" | "removed" | "changed" }

/** Eigene Bildquellen statt zweier Versionen (z. B. Branch-Vergleich vorher/nachher, Welle 13.2) */
export interface CompareImages { before: string; after: string; beforeLabel: string; afterLabel: string }

/** Eine Ebene in zwei Versionen (oder zwei beliebigen Ständen): nebeneinander oder übereinander mit Schieberegler */
export function CompareDialog({ fileId, from, to, frame, images, onClose }: { fileId: string; from: number; to: number; frame: CompareFrame; images?: CompareImages; onClose(): void }) {
  const [mode, setMode] = useState<"side" | "slider" | "fade" | "diff">(frame.status === "changed" ? "slider" : "side");
  const [pos, setPos] = useState(50);
  const src = { from: images?.before ?? api.versionImageUrl(fileId, from, frame.id, 1), to: images?.after ?? api.versionImageUrl(fileId, to, frame.id, 1) };
  const label = { from: images?.beforeLabel ?? `v${from}`, to: images?.afterLabel ?? `v${to}` };
  const before = frame.status !== "added", after = frame.status !== "removed";
  const Empty = ({ v }: { v: "from" | "to" }) => <div className="compare-empty">In {label[v]} nicht vorhanden</div>;
  return (
    <Modal title={`${frame.name}: ${label.from} ↔ ${label.to}`} onClose={onClose} wide>
      <div className="row compare-modes">
        <ToggleButton size="small" checked={mode === "side"} onClick={() => setMode("side")}>Nebeneinander</ToggleButton>
        <ToggleButton size="small" checked={mode === "slider"} disabled={!before || !after} onClick={() => setMode("slider")}>Schieber</ToggleButton>
        <ToggleButton size="small" checked={mode === "fade"} disabled={!before || !after} onClick={() => setMode("fade")}>Überblenden</ToggleButton>
        <ToggleButton size="small" checked={mode === "diff"} disabled={!before || !after} onClick={() => setMode("diff")} title="Gleiche Bereiche werden schwarz, Unterschiede leuchten">Differenz</ToggleButton>
      </div>
      {mode === "side" ? (
        <div className="compare-side">
          <figure><figcaption>{label.from}</figcaption>{before ? <img src={src.from} alt={`${frame.name} in ${label.from}`} /> : <Empty v="from" />}</figure>
          <figure><figcaption>{label.to}</figcaption>{after ? <img src={src.to} alt={`${frame.name} in ${label.to}`} /> : <Empty v="to" />}</figure>
        </div>
      ) : mode === "diff" ? (
        <div className="compare-slider compare-diff">
          <img src={src.from} alt={`${frame.name} in ${label.from}`} />
          <img src={src.to} alt={`Unterschiede zu ${label.to}`} className="top" />
        </div>
      ) : (
        <>
          <div className="compare-slider">
            <img src={src.to} alt={`${frame.name} in ${label.to}`} />
            <img src={src.from} alt={`${frame.name} in ${label.from}`} className="top" style={mode === "fade" ? { opacity: (100 - pos) / 100 } : { clipPath: `inset(0 ${100 - pos}% 0 0)` }} />
            {mode === "slider" && <div className="compare-line" style={{ left: `${pos}%` }} />}
          </div>
          <label className="row small">
            <span>{label.from}</span>
            <input type="range" min={0} max={100} value={pos} onChange={(e) => setPos(Number(e.target.value))} aria-label="Anteil des älteren Stands" className="grow" />
            <span>{label.to}</span>
          </label>
        </>
      )}
    </Modal>
  );
}

export function Changes({ c, onZoomTo, onCompare }: { c: ChangeSet; onZoomTo: ((id: string) => void) | undefined; onCompare?: (f: CompareFrame) => void }) {
  const s = c.summary;
  if (!s.nodesAdded && !s.nodesRemoved && !s.nodesChanged && !s.variables) return <p className="hint">Keine Änderungen gegenüber v{c.from}.</p>;
  const STATUS = { added: "neu", removed: "entfernt", changed: "geändert" } as const;
  return (
    <div className="changes">
      <p className="small muted">+{s.nodesAdded} · −{s.nodesRemoved} · ~{s.nodesChanged} Ebenen in {s.frames} {s.frames === 1 ? "Frame" : "Frames"}{s.variables ? ` · ${s.variables} ${s.variables === 1 ? "Variable" : "Variablen"}` : ""}</p>
      <ul>
        {c.frames.slice(0, 50).map((f) => (
          <li key={f.id} className={onZoomTo && f.status !== "removed" ? "link" : ""} {...(onZoomTo && f.status !== "removed" ? clickable(() => onZoomTo(f.id)) : {})}>
            <span className={`chg ${f.status}`}>{STATUS[f.status]}</span> {f.name}
            {f.aspects.length > 0 && <small className="muted"> – {f.aspects.map((a) => ASPECT_LABEL[a]).join(", ")}</small>}
            {onCompare && <CompareButton onClick={() => onCompare({ id: f.id, name: f.name, status: f.status })} />}
          </li>
        ))}
        {c.indirect.slice(0, 20).map((f) => (
          <li key={f.id} className={onZoomTo ? "link" : ""} {...(onZoomTo ? clickable(() => onZoomTo(f.id)) : {})}>
            <span className="chg indirect">über Komponente</span> {f.name} <small className="muted">– {f.viaComponents.join(", ")}</small>
            {onCompare && <CompareButton onClick={() => onCompare({ id: f.id, name: f.name, status: "changed" })} />}
          </li>
        ))}
      </ul>
      {c.components.length > 0 && (
        <>
          <p className="small muted">Komponenten</p>
          <ul>
            {c.components.slice(0, 30).map((k) => (
              <li key={k.id} className={onZoomTo && k.status !== "removed" ? "link" : ""} {...(onZoomTo && k.status !== "removed" ? clickable(() => onZoomTo(k.id)) : {})}>
                <span className={`chg ${k.status}`}>{STATUS[k.status as keyof typeof STATUS] ?? k.status}</span> {k.name}
                {k.aspects.length > 0 && <small className="muted"> – {k.aspects.map((a) => ASPECT_LABEL[a]).join(", ")}</small>}
                {k.usedInFrames.length > 0 && <small className="muted"> · in {k.usedInFrames.length} {k.usedInFrames.length === 1 ? "Frame" : "Frames"}</small>}
                {onCompare && <CompareButton onClick={() => onCompare({ id: k.id, name: k.name, status: k.status as CompareFrame["status"] })} />}
              </li>
            ))}
          </ul>
        </>
      )}
      {c.variables.length > 0 && <p className="small">Variablen: {c.variables.slice(0, 10).map((v) => `${v.name} (${STATUS[v.status as keyof typeof STATUS] ?? v.status})`).join(", ")}</p>}
    </div>
  );
}

function CompareButton({ onClick }: { onClick(): void }) {
  return <Button size="small" appearance="subtle" className="compare-btn" icon={<ColumnDoubleCompareRegular />} aria-label="Vergleichen" title="Mit der vorigen Version vergleichen"
    onClick={(e) => { e.stopPropagation(); onClick(); }} onKeyDown={(e) => e.stopPropagation()} />;
}

const TOKEN_FORMATS: [TokenFormat, string][] = [["css", "CSS-Variablen"], ["tailwind", "Tailwind v4"], ["json", "JSON (W3C Design Tokens)"], ["style-dictionary", "Style Dictionary (Paket, ZIP)"]];

/** Design-Tokens der Datei als CSS, Tailwind oder JSON – dieselben Namen wie im erzeugten Code. */
function Tokens({ fileId, version, canWrite }: { fileId: string; version: number; canWrite: boolean }) {
  const [format, setFormat] = useState<TokenFormat>("css");
  const [mrBusy, setMrBusy] = useState(false);
  /** Tokens als Merge Request bzw. Pull Request ins verbundene Repository */
  const tokensMr = async () => {
    setMrBusy(true);
    try {
      const r = await api.tokensMr(fileId, format === "json" || format === "tailwind" ? format : "css");
      if (r.unchanged) notify(`Im Repository schon aktuell (${r.path})`);
      else { notify(`Merge Request angelegt: ${r.path}`, "success"); if (r.url) window.open(r.url, "_blank", "noopener"); }
    } catch (e) { notify((e as Error).message, "error"); }
    setMrBusy(false);
  };
  const [bp, setBp] = useState<"media" | "container">("media");
  const [info, setInfo] = useState<{ count: number; warnings: string[] }>();
  const [showWarnings, setShowWarnings] = useState(false);
  useEffect(() => { api.tokenInfo(fileId).then(setInfo).catch(() => setInfo(undefined)); }, [fileId, version]);
  if (info && info.count === 0) return null;
  const copy = async () => {
    try { await navigator.clipboard.writeText(await api.designTokens(fileId, format, bp)); notify("Tokens kopiert"); } catch (e) { notify((e as Error).message, "error"); }
  };
  return (
    <section>
      <h3>Design-Tokens {info && <small className="muted">{info.count.toLocaleString("de-DE")}</small>}</h3>
      <div className="row-form">
        <Select size="small" className="grow" value={format} onChange={(_, d) => setFormat(d.value as TokenFormat)} aria-label="Format">
          {TOKEN_FORMATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        {(format === "css" || format === "tailwind") && (
          <Select size="small" value={bp} onChange={(_, d) => setBp(d.value as "media" | "container")} aria-label="Breakpoints als" title="Collections mit Breakpoints (Mode „Breite“) als Media oder Container Queries">
            <option value="media">@media</option>
            <option value="container">@container</option>
          </Select>
        )}
        <Button size="small" icon={<ArrowDownloadRegular />} as="a" href={api.tokensUrl(fileId, format, bp)} download>Laden</Button>
        {format !== "style-dictionary" && <Button size="small" icon={<CopyRegular />} aria-label="Kopieren" title="Kopieren" onClick={() => void copy()} />}
        {canWrite && format !== "style-dictionary" && <Button size="small" icon={<BranchForkRegular />} disabled={mrBusy} title="Token-Datei als Merge Request bzw. Pull Request ins verbundene Repository (nie direkt auf den Standard-Branch)" onClick={() => void tokensMr()}>{mrBusy ? "…" : "Als MR"}</Button>}
      </div>
      {info && info.warnings.length > 0 && (
        <p className="hint">
          {info.warnings.length} Widersprüche in den Variablen (gleicher Code-Name, anderer Wert).{" "}
          <Button size="small" appearance="transparent" onClick={() => setShowWarnings(!showWarnings)}>{showWarnings ? "Ausblenden" : "Anzeigen"}</Button>
        </p>
      )}
      {showWarnings && info && <ul className="warn-list">{info.warnings.slice(0, 100).map((w) => <li key={w}>{w}</li>)}</ul>}
      {format === "style-dictionary" && <p className="hint">Je Collection und Mode (auch Marken) eine Token-Datei; <code>npm install && npm run build</code> erzeugt CSS, SCSS, JS, iOS und Android je Thema.</p>}
      <p className="hint">Auch über MCP (<code>export_tokens</code>) und REST (<code>/api/files/{"{id}"}/tokens?format=…</code>).</p>
    </section>
  );
}

const SKIP_DIR = /(^|\/)(node_modules|\.git|dist|build|coverage|\.next|storybook-static)\//;

/**
 * Repo verbinden: Ordner mit React-Code wählen (wird nur im Browser gelesen), Komponenten und Props einlesen und
 * den Komponenten der Datei zuordnen. Erst Vorschau, dann speichern – danach schreibt die Code-Ansicht echte Props.
 */
function RepoConnect({ fileId, onZoomTo, onConnected }: { fileId: string; onZoomTo(id: string): void; onConnected(): void }) {
  const input = useRef<HTMLInputElement>(null);
  const [scan, setScan] = useState<{ files: number; components: ReturnType<typeof scanReactComponents>; repo: string }>();
  const [report, setReport] = useState<CodeConnectReport>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const pick = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true); setSaved(false);
    try {
      const files = await Promise.all([...list]
        .filter((f) => /\.(tsx|jsx)$/.test(f.name) && !/\.(test|spec|stories)\.[jt]sx$/.test(f.name) && !SKIP_DIR.test(f.webkitRelativePath))
        .slice(0, 5000)
        .map(async (f) => ({ path: f.webkitRelativePath.split("/").slice(1).join("/") || f.name, text: await f.text() })));
      const components = scanReactComponents(files);
      const repo = list[0]!.webkitRelativePath.split("/")[0] ?? "";
      setScan({ files: files.length, components, repo });
      setReport(await api.connectCode(fileId, { components, dryRun: true }));
    } catch (e) { notify((e as Error).message, "error"); } finally { setBusy(false); if (input.current) input.current.value = ""; }
  };
  const save = () => attempt(async () => {
    if (!scan) return;
    setReport(await api.connectCode(fileId, { components: scan.components, ...(scan.repo ? { repo: scan.repo } : {}) }));
    setSaved(true);
    onConnected();
    notify("Code-Komponenten verbunden");
  }, (e) => { if (e) notify(e, "error"); });
  return (
    <section>
      <h3>Repo verbinden</h3>
      <input ref={input} type="file" hidden multiple {...{ webkitdirectory: "" }} onChange={(e) => void pick(e.target.files)} />
      <div className="row-form">
        <Button size="small" icon={<FolderOpenRegular />} disabled={busy} onClick={() => input.current?.click()}>{busy ? "Lese …" : "Ordner wählen"}</Button>
        {report && !saved && report.connections.length > 0 && <Button size="small" appearance="primary" onClick={() => void save()}>{report.connections.length} verbinden</Button>}
      </div>
      {!scan && <p className="hint">React-Komponenten (.tsx/.jsx) werden im Browser gelesen, nur Namen und Props gehen an den Server. Danach nutzt die Code-Ansicht die echten Props. Für CI: <code>moqli code-scan</code>.</p>}
      {scan && <p className="hint">{scan.files} Dateien, {scan.components.length} Komponenten{report && `: ${report.connections.length} zugeordnet, ${report.unconnected.length} ohne Code, ${report.unused.length} ohne Design`}{saved && " – gespeichert"}</p>}
      {report && report.connections.length > 0 && (
        <ul className="dev-list repo-list">
          {report.connections.map((c) => (
            <li key={c.nodeId} {...clickable(() => onZoomTo(c.nodeId))} title={c.path}>
              <span className="name">{c.name}</span>
              <code className="small">{`<${c.component}>`}</code>
              <small className="muted">{Object.keys(c.props).length} Props</small>
              {(c.unmatched.length > 0 || c.missing.length > 0) && <Badge appearance="tint" color="warning" size="small" title={[c.unmatched.length ? `Ohne Prop: ${c.unmatched.join(", ")}` : "", c.missing.length ? `Pflicht-Props ohne Gegenstück: ${c.missing.join(", ")}` : ""].filter(Boolean).join("\n")}>{c.unmatched.length + c.missing.length}</Badge>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Hinweis nach „Bereit für Entwicklung“, wenn das Regelwerk warnt */
export function rulesNote(r: NonNullable<DevItem["rules"]>): string {
  const first = r.issues[0];
  const lint = r.errors || r.warnings ? `${r.errors ? `${r.errors} Fehler` : ""}${r.errors && r.warnings ? " und " : ""}${r.warnings ? `${r.warnings} Warnungen` : ""}${first ? ` (z. B. ${first.name}: ${first.message})` : ""}` : "";
  const cov = r.coverage ? `Designset-Abdeckung ${r.coverage.score} % statt mindestens ${r.coverage.min} %` : "";
  return `Markiert – das Regelwerk meldet ${[lint, cov].filter(Boolean).join("; ")}. Details im Prüfmodus.`;
}
