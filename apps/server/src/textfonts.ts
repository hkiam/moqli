/**
 * Textsatz auf dem Server (für Änderungen von Agenten): Schriften je Organisation – mitgelieferte und
 * hochgeladene – werden bei Bedarf familienweise geladen und kurz zwischengespeichert.
 */
import { readFileSync } from "node:fs";
import { FontLibrary, layoutText } from "@moqli/text";
import { opFonts, type BreakpointTextLayouter, type MoqliDocument, type Node, type NodeId, type Op, type TextLayouter } from "@moqli/model";
import type { BlobStore } from "./blobs.ts";
import type { Sql } from "./db.ts";
import { builtinFonts } from "./routes/fonts.ts";

const norm = (s: string) => s.trim().toLowerCase();

export class ServerFonts {
  private builtin = builtinFonts();
  private libs = new Map<string, { lib: FontLibrary; families: Set<string>; at: number }>();

  constructor(private readonly d: { sql: Sql; blobs: BlobStore; ttlMs?: number }) {}

  /** Nach Hochladen oder Löschen: Bibliothek der Organisation neu aufbauen */
  invalidate(orgId: string) { this.libs.delete(orgId); }

  /** Schriftdateien der Organisation samt mitgelieferten (für Exporte wie das React-Projekt) */
  async files(orgId: string): Promise<{ id: string; family: string; weight: number; italic: boolean; ext: string }[]> {
    const rows = await this.d.sql.query<{ id: string; family: string; weight: number; italic: boolean; file_name: string | null }>("select id, family, weight, italic, file_name from fonts where org_id = $1", [orgId]);
    const ext = (name: string | null) => { const e = name?.toLowerCase().match(/\.(ttf|otf|woff2?)$/)?.[1]; return e ?? "ttf"; };
    const own = rows.map((r) => ({ id: r.id, family: r.family, weight: r.weight, italic: r.italic, ext: ext(r.file_name) }));
    const families = new Set(own.map((r) => norm(r.family)));
    return [...own, ...this.builtin.filter((b) => !families.has(norm(b.family))).map((b) => ({ id: b.id, family: b.family, weight: b.weight, italic: b.italic, ext: "ttf" }))];
  }

  /** Bytes einer Schriftdatei (hochgeladen oder mitgeliefert) */
  async bytes(orgId: string, id: string): Promise<Uint8Array | undefined> {
    const b = this.builtin.find((x) => x.id === id);
    if (b) return new Uint8Array(readFileSync(b.path));
    return this.d.blobs.get(`fonts/${orgId}/${id}`);
  }

  /** Bibliothek einer Organisation mit den gewünschten Familien (plus Inter als Ersatz) */
  async library(orgId: string, families: Iterable<string>): Promise<FontLibrary> {
    let e = this.libs.get(orgId);
    if (!e || Date.now() - e.at > (this.d.ttlMs ?? 5 * 60_000)) {
      e = { lib: new FontLibrary("Inter"), families: new Set(), at: Date.now() };
      this.libs.set(orgId, e);
    }
    for (const fam of new Set([...families, "Inter"].map(norm))) {
      if (e.families.has(fam)) continue;
      e.families.add(fam);
      // Familie und Schnitt aus der Datenbank (nicht aus der Datei: Google-Instanzen tragen verfälschte Namen)
      const rows = await this.d.sql.query<{ id: string; family: string; style: string; weight: number; italic: boolean }>("select id, family, style, weight, italic from fonts where org_id = $1 and lower(family) = $2", [orgId, fam]);
      for (const r of rows) {
        const bytes = await this.d.blobs.get(`fonts/${orgId}/${r.id}`);
        if (bytes) try { e.lib.add(bytes, { family: r.family, style: r.style, weight: r.weight, italic: r.italic }); } catch { /* defekte Datei überspringen */ }
      }
      if (!rows.length) for (const b of this.builtin) if (norm(b.family) === fam) e.lib.add(readFileSync(b.path), { family: b.family, weight: b.weight, italic: b.italic });
    }
    return e.lib;
  }

  /** Textsatz für einen Plan: lädt die benötigten Familien vorab, setzt dann synchron */
  async layouter(orgId: string, nodes: Record<NodeId, Node>, ops: Op[]): Promise<TextLayouter> {
    const families = new Set<string>();
    for (const op of ops) {
      if (op.op === "create" || op.op === "update") if (op.props?.fontFamily) families.add(op.props.fontFamily);
      if (op.op === "update" && !op.id.startsWith("$")) { const f = nodes[op.id]?.text?.style.fontFamily; if (f) families.add(f); }
    }
    for (const f of opFonts({ nodes } as MoqliDocument, ops)) families.add(f.family);
    const lib = await this.library(orgId, families);
    return (node) => {
      if (!node.text) return undefined;
      const r = layoutText(lib, node.text, node.size, {});
      return { size: r.size, derived: r.derived, paths: r.paths };
    };
  }

  /** Textsatz für importierte Dokumente (Sketch, Penpot): lädt die Familien vorab, setzt dann synchron */
  async importLayouter(orgId: string, families: Iterable<string>): Promise<TextLayouter> {
    const lib = await this.library(orgId, families);
    return (node) => {
      if (!node.text) return undefined;
      try { const r = layoutText(lib, node.text, node.size, {}); return { size: r.size, derived: r.derived, paths: r.paths }; }
      catch { return undefined; }
    };
  }

  /** Textsatz für Prüfungen (Sprachvorschau): alle Familien der Datei, mit benötigter Höhe und fehlenden Glyphen */
  async checkLayouter(orgId: string, doc: MoqliDocument): Promise<BreakpointTextLayouter> {
    const families = new Set<string>();
    for (const n of Object.values(doc.nodes)) if (n.text) { families.add(n.text.style.fontFamily); for (const r of n.text.runs ?? []) if (r.style?.fontFamily) families.add(r.style.fontFamily); }
    const lib = await this.library(orgId, families);
    return (node) => {
      if (!node.text) return undefined;
      try {
        const r = layoutText(lib, node.text, node.size, doc.paths);
        const contentHeight = node.text.autoResize === "none" ? layoutText(lib, { ...node.text, autoResize: "height" }, node.size, doc.paths).size.y : r.size.y;
        return { size: r.size, derived: r.derived, paths: r.paths, contentHeight, missing: r.missing };
      } catch { return undefined; }
    };
  }
}
