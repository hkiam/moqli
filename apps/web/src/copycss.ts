/**
 * „Als CSS kopieren“ (Kontextmenü „Kopieren als“, Welle 14.3) wie in Figma: je Ebene ein Kommentar mit dem Namen,
 * darunter die CSS-Eigenschaften aus dem Inspektor (Bereich Code › CSS); mehrere Ebenen durch Leerzeilen getrennt.
 */
import { cssText, nodeToCss } from "@moqli/io-code";
import type { MoqliDocument, Node } from "@moqli/model";

export function selectionCss(doc: MoqliDocument, layers: { node: Node; parent?: Node | undefined }[]): string {
  return layers.map(({ node, parent }) => {
    const css = cssText(nodeToCss(doc, node, parent ? { parent } : { isRoot: true }));
    return `/* ${node.name.replace(/\*\//g, "* /")} */\n\n${css}`;
  }).join("\n\n\n");
}
