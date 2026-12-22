/**
 * Usability-Tests über REST (/api/q/<name>) und MCP: Tests mit Aufgaben anlegen und Ergebnisse abrufen.
 */
import { z } from "zod";
import { taskInput, TEST_STATUS } from "./usability.ts";
import type { Query } from "./queries.ts";

const define = <S extends z.ZodRawShape>(q: Query<S>): Query<S> => q;
const fileId = z.uuid().describe("Datei-ID");

export const usabilityQueries = [
  define({
    name: "list_usability_tests",
    title: "Usability-Tests einer Datei",
    description: "Tests mit Aufgaben (Start- und Ziel-Bildschirme), Status (draft/open/closed), Testlink-Pfad (/t/<token>) und Anzahl Testläufe.",
    input: { fileId },
    async run(ctx, { fileId }) { return { json: await ctx.usability.list(ctx.principal, fileId) }; },
  }),
  define({
    name: "create_usability_test",
    title: "Usability-Test anlegen",
    description: "Legt einen Aufgabentest auf dem Prototyp der gespeicherten Version an. Jede Aufgabe hat einen Start-Frame (start) und Ziel-Frames (success): gelöst, sobald einer davon erscheint. status open gibt den Testlink frei (ohne Anmeldung nutzbar). Braucht Scope write.",
    input: { fileId, title: z.string().min(1).max(200), intro: z.string().max(5000).default(""), tasks: z.array(taskInput).min(1).max(20), status: z.enum(TEST_STATUS).default("draft") },
    action: "write",
    async run(ctx, { fileId, ...input }) { return { json: await ctx.usability.create(ctx.principal, fileId, input) }; },
  }),
  define({
    name: "set_usability_test_status",
    title: "Usability-Test freigeben oder beenden",
    description: "Status setzen: draft (Link gesperrt), open (Link nutzbar), closed (beendet). Braucht Scope write.",
    input: { testId: z.uuid(), status: z.enum(TEST_STATUS) },
    action: "write",
    async run(ctx, { testId, status }) { return { json: await ctx.usability.update(ctx.principal, testId, { status }) }; },
  }),
  define({
    name: "get_usability_results",
    title: "Ergebnisse eines Usability-Tests",
    description: "Auswertung je Aufgabe: Versuche, Erfolgsquote, Median der Zeit bis zum Ziel, Fehlklicks je Versuch, Anteil direkter Lösungen, mittlere Einschätzung (SEQ 1–7), häufigste Klickpfade und Kommentare; dazu die Testläufe. Mit clicks auch die Klickpunkte je Bildschirm.",
    input: { testId: z.uuid(), clicks: z.boolean().default(false) },
    async run(ctx, { testId, clicks }) {
      const r = await ctx.usability.results(ctx.principal, testId);
      return { json: clicks ? r : { ...r, tasks: r.tasks.map(({ clicks: _c, ...t }) => t) } };
    },
  }),
];
