/**
 * Rechte Leiste mit einer Reiterebene (Welle 7.1): Kommentare sind ein eigenes Panel im Kommentarmodus. Wer danach eine
 * Ebene wählt oder das Kommentarwerkzeug verlässt, sieht wieder den Inspektor (wie in Figma).
 */
export type RightPanel = "inspect" | "comments" | "dev" | "versions";

export function leaveComments(s: { panel: RightPanel; tool: string; prevTool: string; selected: string | undefined; prevSelected: string | undefined }): boolean {
  if (s.panel !== "comments" || s.tool === "comment") return false;
  const picked = !!s.selected && s.selected !== s.prevSelected;
  return picked || s.prevTool === "comment";
}
