/**
 * Komponenten-Spielwiese im Code-Reiter (wie die Component Playground im Dev Mode von Figma): Variante und
 * Eigenschaften einer Komponente ausprobieren, ohne die Datei zu ändern. Vorschau und der passende
 * React-Aufruf folgen jeder Änderung; geänderte Texte werden mit der echten Schrift neu gesetzt.
 */
import { useEffect, useMemo, useState } from "react";
import { Button, Select, Tooltip } from "@fluentui/react-components";
import { ArrowResetRegular, CopyRegular } from "@fluentui/react-icons";
import {
  boundTextAddresses, buildChildIndex, componentPropDefs, findByAddress, findVariant, pageOf, parseVariantName, playgroundDoc, playgroundStart, PLAYGROUND_ID,
  setOverride, splitAddress, variantInfo, type ComponentPropValue, type InstanceOverride, type MoqliDocument, type Node,
} from "@moqli/model";
import { renderToPng, type RenderContext } from "@moqli/render";
import { instanceUsage } from "@moqli/io-code";
import { ValueEditor } from "./ComponentSection.tsx";
import type { FontService } from "./fonts.ts";
import { textFields } from "./textedit.ts";

/** Vorschau höchstens so groß (CSS-Pixel); Rand für Schatten */
const MAX_W = 260, MAX_H = 180, MARGIN = 12;

type Links = Parameters<typeof instanceUsage>[2];

/** Spielwiese für eine Instanz, Komponente oder ein Set; `undefined` für andere Ebenen */
export function canPlay(doc: MoqliDocument, n: Node): boolean {
  return !!playgroundStart(doc, n);
}

export function Playground({ doc, ctx, node, fonts, codeLinks }: { doc: MoqliDocument; ctx: RenderContext; node: Node; fonts: FontService | undefined; codeLinks?: NonNullable<Links>["codeLinks"] }) {
  const start = useMemo(() => playgroundStart(doc, node), [doc, node]);
  const [componentId, setComponentId] = useState(start?.componentId);
  const [props, setProps] = useState<Record<string, ComponentPropValue>>(start?.props ?? {});
  const comp = componentId ? doc.nodes[componentId] : undefined;
  const info = useMemo(() => (componentId ? variantInfo(doc, componentId) : undefined), [doc, componentId]);
  const defs = useMemo(() => (componentId ? componentPropDefs(doc, componentId).filter((d) => d.type !== "slot") : []), [doc, componentId]);
  const current = comp ? parseVariantName(comp.name) : {};

  // Texte, deren Eigenschaft vom Standard abweicht, mit der Schrift neu setzen (Glyphen, Größe) – asynchron
  const [texts, setTexts] = useState<{ key: string; derived?: InstanceOverride[]; paths: Record<string, string> }>();
  const textKey = JSON.stringify([componentId, defs.filter((d) => d.type === "text").map((d) => props[d.id])]);
  useEffect(() => {
    if (!componentId || !fonts) return;
    const changed = defs.filter((d) => d.type === "text" && props[d.id] !== undefined && props[d.id] !== d.default);
    if (!changed.length) { setTexts(undefined); return; }
    let off = false;
    void (async () => {
      const base = playgroundDoc(doc, componentId, props);
      if (!base) return;
      const children = buildChildIndex(base);
      const paths: Record<string, string> = {};
      let derived: InstanceOverride[] | undefined;
      for (const d of changed) {
        for (const address of boundTextAddresses(base, PLAYGROUND_ID, d.id, children)) {
          const r = findByAddress(base, address, children);
          const sp = splitAddress(address);
          const style = r?.node.text?.style;
          if (!r || !sp || !style) continue;
          try { await fonts.ensure(style.fontFamily, style.fontStyle ?? "Regular", style.fontWeight); } catch { continue; }
          const t = textFields(fonts.lib, r.node, {}, { ...doc.paths, ...paths });
          Object.assign(paths, t.paths);
          derived = setOverride(derived, sp.path, { derived: { text: t.fields.derived!.text! }, size: t.fields.size! });
        }
      }
      if (!off) setTexts({ key: textKey, ...(derived ? { derived } : {}), paths });
    })();
    return () => { off = true; };
  }, [textKey, fonts]); // eslint-disable-line react-hooks/exhaustive-deps

  const fresh = texts?.key === textKey ? texts : undefined;
  const build = (d: MoqliDocument) => {
    if (!componentId) return undefined;
    const v = playgroundDoc(d, componentId, props, fresh?.derived ? { instance: fresh.derived } : undefined);
    return v && fresh ? { ...v, paths: { ...v.paths, ...fresh.paths } } : v;
  };
  const codeDoc = useMemo(() => build(doc), [doc, componentId, props, fresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const renderDoc = useMemo(() => (ctx.doc === doc ? codeDoc : build(ctx.doc)), [ctx.doc, doc, codeDoc, componentId, props, fresh]); // eslint-disable-line react-hooks/exhaustive-deps

  const code = useMemo(() => {
    if (!codeDoc) return "";
    try { return instanceUsage(codeDoc, PLAYGROUND_ID, codeLinks ? { codeLinks } : {}); } catch (e) { return `// ${(e as Error).message}`; }
  }, [codeDoc, codeLinks]);

  // Vorschau als Bild (gebündelt, Eingaben ändern sich schnell)
  const [img, setImg] = useState<{ url: string; w: number; h: number }>();
  useEffect(() => {
    const inst = renderDoc?.nodes[PLAYGROUND_ID];
    const pageId = renderDoc && componentId ? pageOf(renderDoc, componentId) : undefined;
    if (!renderDoc || !inst || !pageId) return;
    const t = setTimeout(() => {
      const w = inst.size.x + 2 * MARGIN, h = inst.size.y + 2 * MARGIN;
      const fit = Math.min(1, MAX_W / w, MAX_H / h);
      const scale = Math.min(4, fit * (window.devicePixelRatio || 1) * 1.5);
      try {
        const png = renderToPng({ ...ctx, doc: renderDoc, children: buildChildIndex(renderDoc) }, { pageId, nodeId: PLAYGROUND_ID, region: { x: -MARGIN, y: -MARGIN, width: w, height: h }, scale, background: null });
        const url = URL.createObjectURL(new Blob([png as BlobPart], { type: "image/png" }));
        setImg((old) => { if (old) URL.revokeObjectURL(old.url); return { url, w: w * fit, h: h * fit }; });
      } catch { /* Vorschau bleibt */ }
    }, 60);
    return () => clearTimeout(t);
  }, [renderDoc, ctx, componentId]);
  useEffect(() => () => { setImg((old) => { if (old) URL.revokeObjectURL(old.url); return undefined; }); }, []);

  if (!start || !comp) return null;
  const changed = componentId !== start.componentId || JSON.stringify(props) !== JSON.stringify(start.props);
  const setProp = (id: string, v: ComponentPropValue | undefined) => setProps((p) => { const n = { ...p }; if (v === undefined) delete n[id]; else n[id] = v; return n; });
  return (
    <section className="playground">
      <div className="playground-preview">
        {img ? <img src={img.url} alt={`Vorschau ${comp.name}`} style={{ width: img.w, height: img.h }} /> : <span className="hint">Vorschau …</span>}
      </div>
      {info?.props.map((p) => (
        <label key={p.name} className="variant-prop">
          <span title={p.name}>{p.name}</span>
          <Select size="small" value={current[p.name] ?? ""} aria-label={p.name}
            onChange={(_, d) => { const id = findVariant(info, current, p.name, d.value); if (id) setComponentId(id); }}>
            {current[p.name] === undefined && <option value="">–</option>}
            {p.values.map((v) => <option key={v} value={v}>{v}</option>)}
          </Select>
        </label>
      ))}
      {defs.map((d) => (
        <label key={d.id} className="variant-prop">
          <span title={d.name}>{d.name}</span>
          <span className="prop-value">
            <ValueEditor doc={doc} def={d} value={props[d.id] ?? d.default} label={d.name} onChange={(v) => setProp(d.id, v === d.default ? undefined : v)} />
          </span>
        </label>
      ))}
      <div className="code">
        <div className="tabs">
          <span className="muted">React-Aufruf</span>
          <span className="spacer" />
          <Tooltip content="Auf die Ebene zurücksetzen" relationship="label">
            <Button size="small" appearance="subtle" icon={<ArrowResetRegular />} disabled={!changed} onClick={() => { setComponentId(start.componentId); setProps(start.props); }} />
          </Tooltip>
          <Tooltip content="Kopieren" relationship="label">
            <Button size="small" appearance="subtle" icon={<CopyRegular />} onClick={() => void navigator.clipboard.writeText(code)} />
          </Tooltip>
        </div>
        <pre>{code}</pre>
      </div>
      <p className="hint">Nur zum Ausprobieren – die Datei bleibt unverändert.</p>
    </section>
  );
}
