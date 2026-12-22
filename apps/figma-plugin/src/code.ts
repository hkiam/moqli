/**
 * Moqli – Figma-Plugin mit zwei Aufgaben:
 *
 * 1. „Aus Moqli importieren“: baut eine in Moqli exportierte Datei („Für Figma exportieren“, *.moqli-figma.json)
 *    in der geöffneten Figma-Datei auf (siehe importer.ts).
 * 2. „Referenzen für Moqli“ (Treue-Prüfstand): exportiert die Auswahl (oder alle obersten Frames der aktuellen
 *    Seite) als PNG in 2-facher Größe mit Knotenbeschreibung und lokalen Variablen. Ergebnis ist eine JSON-Datei,
 *    die `npm run fidelity:refs -- <datei.json>` in tools/fidelity/refs/ entpackt.
 */
import { importBundle } from "./importer.ts";

const SCALE = 2;

interface ExportedNode { id: string; name: string; type: string; width: number; height: number; png: string }

function toBase64(bytes: Uint8Array): string {
  return figma.base64Encode(bytes);
}

async function collectVariables() {
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  const variables = await figma.variables.getLocalVariablesAsync();
  return {
    collections: collections.map((c) => ({ id: c.id, name: c.name, modes: c.modes, defaultModeId: c.defaultModeId })),
    variables: variables.map((v) => ({ id: v.id, name: v.name, collectionId: v.variableCollectionId, type: v.resolvedType, valuesByMode: v.valuesByMode, codeSyntax: v.codeSyntax, description: v.description })),
  };
}

async function run() {
  const page = figma.currentPage;
  const targets: SceneNode[] = page.selection.length
    ? [...page.selection]
    : page.children.filter((n) => n.visible && "exportAsync" in n && (n.type === "FRAME" || n.type === "COMPONENT" || n.type === "COMPONENT_SET" || n.type === "INSTANCE" || n.type === "SECTION"));

  if (!targets.length) { figma.notify("Nichts zu exportieren – bitte Frames auswählen."); figma.ui.postMessage({ type: "idle" }); return; }

  const nodes: ExportedNode[] = [];
  for (const [i, node] of targets.entries()) {
    figma.ui.postMessage({ type: "progress", done: i, total: targets.length, name: node.name });
    try {
      const bytes = await node.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: SCALE } });
      nodes.push({ id: node.id, name: node.name, type: node.type, width: node.width, height: node.height, png: toBase64(bytes) });
    } catch (e) {
      figma.notify(`Export von „${node.name}“ fehlgeschlagen: ${String(e)}`);
    }
  }

  const payload = {
    format: "moqli-figma-refs",
    version: 1,
    fileName: figma.root.name,
    pageId: page.id,
    pageName: page.name,
    scale: SCALE,
    exportedAt: new Date().toISOString(),
    nodes,
    variables: await collectVariables(),
  };
  figma.ui.postMessage({ type: "done", fileName: `${figma.root.name.replace(/[^\p{L}\p{N}_-]+/gu, "_")}.moqli-refs.json`, json: JSON.stringify(payload) });
}

figma.showUI(__html__, { width: 360, height: 280 });
figma.ui.onmessage = async (msg: { type: string; json?: string }) => {
  if (msg.type === "close") figma.closePlugin();
  else if (msg.type === "export-refs") run().catch((e) => { figma.notify(`Fehler: ${String(e)}`); figma.ui.postMessage({ type: "idle" }); });
  else if (msg.type === "import" && msg.json) {
    try {
      const report = await importBundle(figma, JSON.parse(msg.json), (text) => figma.ui.postMessage({ type: "status", text }));
      figma.notify(`Aus Moqli importiert: ${report.pages} Seite(n), ${report.nodes} Ebenen`);
      figma.ui.postMessage({ type: "imported", report });
    } catch (e) {
      figma.notify(`Import fehlgeschlagen: ${String(e)}`, { error: true });
      figma.ui.postMessage({ type: "failed", error: String(e) });
    }
  }
};
