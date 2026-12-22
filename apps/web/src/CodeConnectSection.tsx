/**
 * Code Connect im Code-Reiter (Welle 14.2): Schnipsel der ausgewählten Instanz bzw. Komponente in der gewählten
 * Sprache (React, React Native, SwiftUI, Jetpack Compose, Fluent UI v9) – mit den Props der Instanz. Wer entwickeln
 * darf, ordnet je Sprache Komponente, Import, Props und Werte zu oder schreibt eine eigene Vorlage (wie Figma Code
 * Connect). Gespeichert wird am Code-Link der Komponente bzw. des Komponentensets.
 */
import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Field, Input, Select, Textarea } from "@fluentui/react-components";
import { CheckmarkRegular, CopyRegular, EditRegular } from "@fluentui/react-icons";
import { cleanSnippets, codeConnectSnippet, CONNECT_LANGS, connectHolder, connectProps, langComponent, langMapping, snippetText, type ConnectLang, type ConnectLink, type LangSnippet } from "@moqli/io-code";
import type { MoqliDocument, Node } from "@moqli/model";
import { api, type CodeLink } from "./api.ts";
import { notify } from "./ui.tsx";

const LANG_KEY = "moqli.codeconnect.lang";

/** Sprache passend zum Reiter der Code-Ansicht (CSS und externe Ziele: zuletzt gewählte) */
export function langForTab(tab: string): ConnectLang | undefined {
  if (tab === "react") return "react";
  if (tab === "swiftui") return "swiftui";
  if (tab === "compose") return "compose";
  if (tab === "t:fluent-ui") return "fluent";
  return undefined;
}

function storedLang(): ConnectLang {
  try { const v = localStorage.getItem(LANG_KEY); return CONNECT_LANGS.some((l) => l.id === v) ? v as ConnectLang : "react"; } catch { return "react"; }
}

/** Ebene, für die Code Connect gilt: Instanz, Komponente oder Komponentenset */
export const hasCodeConnect = (doc: MoqliDocument, n: Node) => !!connectHolder(doc, n);

interface Props {
  doc: MoqliDocument;
  node: Node;
  fileId: string;
  /** Reiter der Code-Ansicht (wählt die Sprache vor) */
  tab: string;
  /** Zuordnung bearbeiten (Rolle „Entwickeln“) */
  canEdit: boolean;
}

export function CodeConnectSection({ doc, node, fileId, tab, canEdit }: Props) {
  const [lang, setLangState] = useState<ConnectLang>(() => langForTab(tab) ?? storedLang());
  const setLang = (l: ConnectLang) => { setLangState(l); try { localStorage.setItem(LANG_KEY, l); } catch { /* ohne Speicher */ } };
  useEffect(() => { const l = langForTab(tab); if (l) setLangState(l); }, [tab]);
  const [links, setLinks] = useState<Record<string, CodeLink>>({});
  const [rev, setRev] = useState(0);
  useEffect(() => {
    let off = false;
    api.codeLinks(fileId).then((l) => { if (!off) setLinks(l); }).catch(() => {});
    return () => { off = true; };
  }, [fileId, rev]);
  const holder = connectHolder(doc, node);
  // Prop-Zuordnung aus „Repo verbinden“ (kind als Text vom Server) entspricht PropMap
  const link = (holder ? links[holder.holderId] ?? links[holder.compId] : undefined) as ConnectLink | undefined;
  const snippet = useMemo(() => codeConnectSnippet(doc, node, link, lang), [doc, node, link, lang]);
  const [editing, setEditing] = useState(false);
  useEffect(() => setEditing(false), [holder?.holderId, lang]);
  if (!holder || !snippet) return null;
  const text = snippetText(snippet);
  return (
    <section className="code code-connect">
      <div className="tabs">
        <Select size="small" value={lang} onChange={(_, d) => setLang(d.value as ConnectLang)} aria-label="Sprache für Code Connect">
          {CONNECT_LANGS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </Select>
        {snippet.connected
          ? <Badge size="small" appearance="tint" color="success" title={snippet.template ? "Eigene Vorlage" : "Mit Code verbunden"}>{snippet.template ? "Vorlage" : "verbunden"}</Badge>
          : <Badge size="small" appearance="tint" color="informative" title="Noch nicht zugeordnet – Name und Props nach Konvention">Vorschlag</Badge>}
        <span className="spacer" />
        {canEdit && <Button size="small" appearance="subtle" icon={<EditRegular />} aria-label="Zuordnung bearbeiten" title="Zuordnung bearbeiten" aria-pressed={editing} onClick={() => setEditing((e) => !e)} />}
        <CopyButton text={text} />
      </div>
      <pre>{text}</pre>
      {editing && <MappingEditor key={`${holder.holderId}:${lang}`} doc={doc} holderId={holder.holderId} lang={lang} link={link}
        onCancel={() => setEditing(false)}
        onSave={async (draft) => {
          const snippets = cleanSnippets({ ...(link?.snippets ?? {}), [lang]: draft });
          const base: CodeLink = { ...(links[holder.holderId] ?? {}) };
          delete base.snippets;
          await api.setDev(fileId, holder.holderId, { code: { ...base, ...(snippets ? { snippets } : {}) } });
          setEditing(false);
          setRev((r) => r + 1);
          notify(`Code Connect für ${CONNECT_LANGS.find((l) => l.id === lang)?.label} gespeichert`);
        }} />}
    </section>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const label = done ? "Kopiert" : "Kopieren";
  return <Button size="small" appearance="subtle" className="copy" icon={done ? <CheckmarkRegular /> : <CopyRegular />} aria-label={label} title={label}
    onClick={() => { void navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1200); }} />;
}

function MappingEditor({ doc, holderId, lang, link, onSave, onCancel }: { doc: MoqliDocument; holderId: string; lang: ConnectLang; link: ConnectLink | undefined; onSave(d: LangSnippet): Promise<void>; onCancel(): void }) {
  const own = link?.snippets?.[lang];
  const [draft, setDraft] = useState<LangSnippet>(() => ({ ...own, props: { ...(own?.props ?? {}) } }));
  const [busy, setBusy] = useState(false);
  const props = useMemo(() => connectProps(doc, holderId), [doc, holderId]);
  const fallback = langComponent(doc, holderId, { ...link, snippets: {} }, lang).name;
  const setProp = (key: string, patch: { prop?: string; value?: [string, string] }) => setDraft((d) => {
    const cur = d.props?.[key] ?? { prop: "" };
    const values = patch.value ? { ...(cur.values ?? {}), [patch.value[0]]: patch.value[1] } : cur.values;
    if (values && patch.value && !patch.value[1]) delete values[patch.value[0]];
    return { ...d, props: { ...d.props, [key]: { prop: patch.prop ?? cur.prop, ...(values && Object.keys(values).length ? { values } : {}) } } };
  });
  const save = async () => {
    setBusy(true);
    // Werte ohne Prop-Namen gelten für den Namen nach Zuordnung bzw. Konvention
    const filled: LangSnippet = { ...draft, props: Object.fromEntries(Object.entries(draft.props ?? {}).map(([k, m]) => {
      const p = props.find((x) => x.key === k);
      return [k, !m.prop.trim() && m.values && p ? { ...m, prop: langMapping(link, lang, p).prop } : m];
    })) };
    try { await onSave(filled); } catch (e) { notify((e as Error).message, "error"); } finally { setBusy(false); }
  };
  return (
    <div className="code-connect-edit">
      <Field label="Komponente" size="small"><Input size="small" value={draft.component ?? ""} placeholder={fallback} onChange={(_, d) => setDraft((x) => ({ ...x, component: d.value }))} /></Field>
      <Field label="Import" size="small"><Input size="small" value={draft.import ?? ""} placeholder={lang === "swiftui" ? "import DesignSystem" : lang === "compose" ? "import com.firma.ui.Button" : `import { ${fallback} } from "…"`} onChange={(_, d) => setDraft((x) => ({ ...x, import: d.value }))} /></Field>
      {props.length > 0 && (
        <table className="code-connect-props">
          <thead><tr><th>Eigenschaft</th><th>Prop im Code</th></tr></thead>
          <tbody>
            {props.map((p) => {
              const m = langMapping(link, lang, p);
              const own = draft.props?.[p.key];
              return [
                <tr key={p.key}>
                  <td title={p.kind === "variant" ? "Variante" : p.kind}>{p.name}</td>
                  <td><Input size="small" value={own?.prop ?? ""} placeholder={m.prop} aria-label={`Prop für ${p.name}`} onChange={(_, d) => setProp(p.key, { prop: d.value })} /></td>
                </tr>,
                ...(p.kind === "variant" && !m.boolean ? (p.values ?? []).map((v) => (
                  <tr key={`${p.key}=${v}`} className="value">
                    <td>= {v}</td>
                    <td><Input size="small" value={own?.values?.[v] ?? ""} placeholder={m.values?.[v] ?? (lang === "swiftui" ? "." : "") + v} aria-label={`Wert im Code für ${p.name} = ${v}`} onChange={(_, d) => setProp(p.key, { value: [v, d.value] })} /></td>
                  </tr>
                )) : []),
              ];
            })}
          </tbody>
        </table>
      )}
      <Field label="Eigene Vorlage (optional)" size="small" hint={<>Platzhalter: <code>{"{{props}}"}</code>, <code>{"{{children}}"}</code>, <code>{"{{component}}"}</code> und <code>{"{{Prop}}"}</code> (Name im Code oder in Moqli).</>}>
        <Textarea size="small" resize="vertical" value={draft.template ?? ""} placeholder={lang === "swiftui" ? "{{component}}({{props}})" : lang === "compose" ? "{{component}}({{props}})" : "<{{component}} {{props}} />"} onChange={(_, d) => setDraft((x) => ({ ...x, template: d.value }))} />
      </Field>
      <div className="row-form">
        <Button size="small" appearance="primary" disabled={busy} onClick={() => void save()}>Speichern</Button>
        <Button size="small" disabled={busy} onClick={onCancel}>Abbrechen</Button>
      </div>
    </div>
  );
}
