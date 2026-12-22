/**
 * Inspect für Werkzeuge außerhalb des Browsers (Welle 14.2, VS-Code-Erweiterung): eine Ebene so, wie der Dev Mode
 * sie zeigt – Maße, CSS, Code Connect je Sprache und die Assets darin – über REST (/api/q/<name>) und MCP.
 * `export_asset` lädt ein Asset als SVG oder PNG.
 */
import { z } from "zod";
import { CONNECT_LANGS, codeConnectSnippet, collectDevAssets, connectHolder, cssText, exportSvg, nodeToCss, snippetText, type ConnectLink } from "@moqli/io-code";
import { effectiveInteractions, findByAddress, isPartial, pageOf, resolveTree, worldTransform, type MoqliDocument, type Node, type ResolvedNode } from "@moqli/model";
import { loadForCode, renderNodePng, type Query } from "./queries.ts";
import { interactionsField, interactionTargets } from "./protoinfo.ts";

const define = <S extends z.ZodRawShape>(q: Query<S>): Query<S> => q;
const fileId = z.string().describe("Datei-ID aus list_files");
const nodeId = z.string().describe('Knoten-ID (z. B. "3:4") oder Adresse innerhalb einer Instanz ("70:78;59:5042")');
const notFound = (what: string) => Object.assign(new Error(`${what} nicht gefunden`), { statusCode: 404 });
const bad = (msg: string) => Object.assign(new Error(msg), { statusCode: 400 });
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Ganzer Teilbaum einer Ebene (Adressen in Instanzen über den Weg dorthin) */
const subtree = (d: { document: MoqliDocument; children: Map<string, Node[]> }, address: string): ResolvedNode | undefined =>
  address.includes(";") ? findByAddress(d.document, address, d.children, 64) : d.document.nodes[address] ? resolveTree(d.document, address, { children: d.children }) : undefined;

/** Höchstzahl Assets in der Antwort */
const MAX_ASSETS = 500;

export const inspectQueries = [
  define({
    name: "inspect_node",
    title: "Ebene untersuchen (Dev Mode)",
    description: "Eine Ebene wie im Dev Mode: Maße und Lage (zum Elternelement und zur Seite), CSS, Code Connect je Sprache (React, React Native, SwiftUI, Jetpack Compose, Fluent UI v9) bei Instanzen und Komponenten sowie die exportierbaren Assets darin (Exporte, Icons, Bilder) mit Formaten für export_asset. Grundlage der VS-Code-Erweiterung.",
    input: { fileId, nodeId },
    async run(ctx, { fileId, nodeId }) {
      // große Dateien: Seitenpaket mit ganzen Sets (Code Connect braucht alle Varianten, Strang V); Ziele von
      // Interaktionen auf anderen Seiten (Namen) bzw. ein unbekannter Knoten: ganzes Dokument
      let d = await loadForCode(ctx, fileId, [nodeId]);
      let r = subtree(d, nodeId);
      if (isPartial(d.document) && (!r || interactionTargets(effectiveInteractions(d.document, r)).some((t) => !d.document.nodes[t]))) {
        d = await ctx.loadDoc(fileId);
        r = subtree(d, nodeId);
      }
      const doc = d.document;
      if (!r) throw notFound(`Knoten ${nodeId}`);
      const n = r.node;
      const topId = nodeId.split(";")[0]!;
      const pid = pageOf(doc, topId);
      const parentId = nodeId.includes(";") ? undefined : n.parentId;
      const parent = parentId ? doc.nodes[parentId] : undefined;
      const world = worldTransform(doc, topId);
      const inInstance = nodeId.includes(";");
      const css = cssText(nodeToCss(doc, n, parent && parent.type !== "page" ? { parent } : { isRoot: true }));
      const links = connectHolder(doc, n) ? await ctx.roundtrip.codeLinks(d.meta, doc) : {};
      const h = connectHolder(doc, n);
      const link = (h ? links[h.holderId] ?? links[h.compId] : undefined) as ConnectLink | undefined;
      const codeConnect = h ? CONNECT_LANGS.flatMap((l) => {
        const s = codeConnectSnippet(doc, n, link, l.id);
        return s ? [{ lang: l.id, label: l.label, component: s.component, connected: s.connected, code: snippetText(s) }] : [];
      }) : [];
      const assets = collectDevAssets(r, inInstance ? [1, 0, 0, 1, 0, 0] : world);
      return {
        json: {
          file: { id: d.meta.id, name: d.meta.name },
          node: { id: nodeId, name: n.name, type: n.type, page: pid ? { id: pid, name: doc.nodes[pid]?.name ?? "" } : null },
          size: { width: r2(n.size.x), height: r2(n.size.y) },
          position: { x: r2(n.transform[4]), y: r2(n.transform[5]), ...(inInstance ? {} : { pageX: r2(world[4]), pageY: r2(world[5]) }) },
          ...(Math.abs(Math.atan2(n.transform[1], n.transform[0])) > 1e-6 ? { rotation: r2((-Math.atan2(n.transform[1], n.transform[0]) * 180) / Math.PI) } : {}),
          ...(parent && parent.type !== "page" ? { parent: { id: parent.id, name: parent.name, type: parent.type } } : {}),
          ...(n.type === "text" && n.text ? { text: n.text.characters.slice(0, 2000) } : {}),
          css,
          ...interactionsField(doc, r),
          ...(codeConnect.length ? { codeConnect } : {}),
          assets: assets.slice(0, MAX_ASSETS).map((a) => ({
            kind: a.kind, nodeId: a.resolved.address, name: a.resolved.node.name,
            width: r2(a.resolved.node.size.x), height: r2(a.resolved.node.size.y),
            formats: a.settings.map((s) => ({ format: s.format, ...(s.constraint.type === "scale" ? { scale: s.constraint.value } : { [s.constraint.type]: s.constraint.value }), suffix: s.suffix })),
          })),
          ...(assets.length > MAX_ASSETS ? { assetsTruncated: assets.length } : {}),
        },
      };
    },
  }),

  define({
    name: "export_asset",
    title: "Asset herunterladen",
    export: true,
    description: "Eine Ebene als Asset: format \"svg\" liefert den SVG-Text, \"png\" ein Bild (scale 0,1–4). Ebenen in Instanzen (Adressen mit „;“) gibt es nur als SVG. Formate und Maßstäbe nennt inspect_node unter assets.",
    input: { fileId, nodeId, format: z.enum(["svg", "png"]).default("svg"), scale: z.number().min(0.1).max(4).default(1) },
    async run(ctx, { fileId, nodeId, format, scale }) {
      const d = await ctx.loadDocFor(fileId, [nodeId]);
      const r = subtree(d, nodeId);
      if (!r) throw notFound(`Knoten ${nodeId}`);
      if (format === "svg") {
        const x = exportSvg(d.document, r, { images: d.images });
        return { text: x.svg };
      }
      if (nodeId.includes(";")) throw bad("Ebenen in Instanzen gibt es nur als SVG – oder die Instanz selbst als PNG laden");
      const p = await renderNodePng(d, nodeId, scale, 8192);
      return { image: { data: Buffer.from(p.png).toString("base64"), mimeType: "image/png" }, json: { width: p.width, height: p.height, scale: p.scale } };
    },
  }),
];
