/**
 * Branches über REST (/api/q/<name>) und MCP: anlegen, vergleichen, Review, zusammenführen, Hauptdatei einholen.
 * Arbeitsweise für Agenten: create_branch → im Branch arbeiten (fileId = Branch) → request_branch_review;
 * ein Mensch prüft mit get_branch_diff und führt mit merge_branch zusammen.
 */
import { z } from "zod";
import type { Query } from "./queries.ts";

const define = <S extends z.ZodRawShape>(q: Query<S>): Query<S> => q;
const fileId = z.uuid().describe("Datei-ID (Hauptdatei bzw. Branch)");
const branchId = z.uuid().describe("Datei-ID des Branches");
const resolve = z.record(z.string(), z.enum(["main", "branch"])).optional()
  .describe("Entscheidungen je Konflikt-Schlüssel (aus get_branch_diff): main = Hauptdatei behalten, branch = Branch übernehmen");

export const branchQueries = [
  define({
    name: "list_branches",
    title: "Branches einer Datei",
    description: "Branches einer Hauptdatei mit Status (open, review, merged, closed), Review-Stand und Urheber. Mit fileId eines Branches: dieser Branch.",
    input: { fileId, all: z.boolean().optional().describe("auch zusammengeführte und geschlossene") },
    async run(ctx, { fileId, all }) {
      const own = await ctx.branches.of(ctx.principal, fileId);
      return { json: own ? { branch: own } : { branches: await ctx.branches.list(ctx.principal, fileId, all ?? false) } };
    },
  }),
  define({
    name: "create_branch",
    title: "Branch anlegen",
    description: "Legt einen Branch der Datei an (Kopie des aktuellen Live-Stands als neue Datei im selben Projekt). Danach im Branch arbeiten – alle schreibenden Werkzeuge mit der fileId des Branches. Braucht Bearbeitungsrecht.",
    input: { fileId, title: z.string().trim().min(1).max(120), description: z.string().max(4000).optional() },
    action: "read", // Rechte prüft branches.create (auch bei geschütztem Hauptstand)
    async run(ctx, { fileId, title, description }) {
      const b = await ctx.branches.create(ctx.principal, fileId, { title, description });
      return { json: { branch: b, url: `/file/${b.id}` } };
    },
  }),
  define({
    name: "get_branch_diff",
    title: "Branch vergleichen",
    description: "Semantischer Vergleich: Änderungen im Branch und in der Hauptdatei seit der Abzweigung (je Ebene mit geänderten Eigenschaften, dazu Variablen, Stile, …), Konflikte mit Schlüssel und beiden Werten, und was ein Merge mit den angegebenen Entscheidungen in der Hauptdatei ändern würde.",
    input: { branchId, resolve, limit: z.number().int().min(1).max(2000).default(200).describe("höchstens so viele Ebenen je Liste") },
    async run(ctx, { branchId, resolve, limit }) {
      const p = await ctx.branches.preview(ctx.principal, branchId, resolve ?? {});
      const cut = <T extends { nodes: unknown[] }>(d: T) => ({ ...d, nodes: d.nodes.slice(0, limit), ...(d.nodes.length > limit ? { truncated: d.nodes.length } : {}) });
      return { json: { ...p, branchChanges: cut(p.branchChanges), mainChanges: cut(p.mainChanges), result: cut(p.result) } };
    },
  }),
  define({
    name: "list_branch_reviewers",
    title: "Mögliche Prüfende",
    description: "Wer den Branch prüfen kann: Mitglieder mit Bearbeitungsrecht an der Hauptdatei (ohne die fragende Person). Die IDs gehen an request_branch_review.",
    input: { branchId },
    async run(ctx, { branchId }) {
      return { json: { reviewers: await ctx.branches.reviewerCandidates(ctx.principal, branchId) } };
    },
  }),
  define({
    name: "request_branch_review",
    title: "Review anfragen",
    description: "Setzt den Branch auf „Review“ (optional mit Notiz und Prüfenden aus list_branch_reviewers). Angefragte Prüfende bekommen eine E-Mail, wenn der Versand eingerichtet ist (mailed).",
    input: { branchId, note: z.string().max(4000).optional(), reviewers: z.array(z.uuid()).max(50).optional().describe("Benutzer-IDs der Prüfenden") },
    async run(ctx, { branchId, note, reviewers }) {
      return { json: await ctx.branches.requestReview(ctx.principal, branchId, note, reviewers ?? []) };
    },
  }),
  define({
    name: "review_branch",
    title: "Branch prüfen",
    description: "Urteil zum Branch: approve (freigeben), changes (Änderungen verlangen, mit Kommentar) oder comment.",
    input: { branchId, verdict: z.enum(["approve", "changes", "comment"]), comment: z.string().max(4000).optional() },
    async run(ctx, { branchId, verdict, comment }) {
      return { json: { branch: await ctx.branches.review(ctx.principal, branchId, verdict, comment ?? "") } };
    },
  }),
  define({
    name: "merge_branch",
    title: "Branch zusammenführen",
    description: "Übernimmt den Branch in die Hauptdatei (Drei-Wege-Merge je Ebene und Eigenschaft) und speichert dort eine Version „Merge: <Titel>“. Konflikte müssen über resolve entschieden sein. Braucht Bearbeitungsrecht an der Hauptdatei.",
    input: { branchId, resolve, requireApproval: z.boolean().optional().describe("nur mit mindestens einer Freigabe"), force: z.boolean().optional().describe("auch wenn Änderungen verlangt wurden") },
    async run(ctx, { branchId, resolve, requireApproval, force }) {
      return { json: await ctx.branches.merge(ctx.principal, branchId, resolve ?? {}, { requireApproval, force }) };
    },
  }),
  define({
    name: "update_branch_from_main",
    title: "Hauptdatei einholen",
    description: "Holt die Änderungen der Hauptdatei seit der Abzweigung in den Branch (Konflikte wie beim Merge entscheiden). Danach vergleicht der Branch gegen den neuen Stand.",
    input: { branchId, resolve },
    async run(ctx, { branchId, resolve }) {
      return { json: await ctx.branches.updateFromMain(ctx.principal, branchId, resolve ?? {}) };
    },
  }),
  define({
    name: "close_branch",
    title: "Branch schließen",
    description: "Schließt den Branch ohne Zusammenführen (die Datei bleibt erhalten).",
    input: { branchId },
    async run(ctx, { branchId }) {
      return { json: { branch: await ctx.branches.close(ctx.principal, branchId) } };
    },
  }),
];
