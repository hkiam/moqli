/**
 * Sicherungen über MCP und REST (/api/q/…), nur für die Instanz-Administration (Tokens mit Scope „admin“):
 * Sicherungen auflisten, Inhalt ansehen, Dateien oder ein Projekt zurückholen, Wiederherstellungstest.
 */
import { z } from "zod";
import { httpError } from "./access.ts";
import type { Query, QueryContext } from "./queries.ts";

const backup = z.string().regex(/^moqli-[\w.-]+\.moqli-backup$/).describe("Name der Sicherung aus list_backups");

function requireInstanceAdmin(ctx: QueryContext, write = false) {
  const u = ctx.principal.user;
  if (!u) throw httpError(401, "Anmeldung erforderlich");
  if (!u.isAdmin) throw httpError(403, "Nur für die Administration der Instanz");
  if (ctx.principal.scopes && !ctx.principal.scopes.includes("admin")) throw httpError(403, `Token ohne Scope „admin“${write ? "" : " (auch zum Lesen nötig)"}`);
}

export const backupQueries: Query[] = [
  {
    name: "list_backups",
    title: "Sicherungen auflisten",
    description: "Sicherungen der Instanz (neueste zuerst) mit Größe und Ergebnis des Wiederherstellungstests, dazu Zeitplan und letzter Lauf. Nur Instanz-Administration.",
    input: {},
    async run(ctx) {
      requireInstanceAdmin(ctx);
      await ctx.backups.load();
      return { json: { status: ctx.backups.status(), backups: await ctx.backups.list() } };
    },
  },
  {
    name: "get_backup_contents",
    title: "Inhalt einer Sicherung",
    description: "Organisationen, Projekte und Dateien in einer Sicherung; exists=false heißt: heute endgültig gelöscht; trashed=true: liegt im Papierkorb (dort wiederherstellen). Danach restore_from_backup.",
    input: { backup },
    async run(ctx, i) {
      requireInstanceAdmin(ctx);
      return { json: await ctx.backups.contents((i as { backup: string }).backup) };
    },
  },
  {
    name: "restore_from_backup",
    title: "Aus Sicherung wiederherstellen",
    description: "Holt einzelne Dateien (fileIds) oder ein ganzes Projekt (projectId) aus einer Sicherung zurück – mit Versionen, ungesicherten Änderungen, Kommentaren und Anmerkungen. Gelöschtes kommt mit alter ID zurück, Vorhandenes als Kopie „(Sicherung JJJJ-MM-TT)“. Der Rest der Instanz bleibt unverändert.",
    input: {
      backup,
      fileIds: z.array(z.string()).optional().describe("Datei-IDs aus get_backup_contents"),
      projectId: z.string().optional().describe("Oder: Projekt-ID aus get_backup_contents"),
      targetProjectId: z.string().optional().describe("Zielprojekt für Dateien (Standard: ihr bisheriges, falls es noch existiert)"),
    },
    action: "manage",
    async run(ctx, i) {
      requireInstanceAdmin(ctx, true);
      const { backup: name, ...input } = i as { backup: string; fileIds?: string[]; projectId?: string; targetProjectId?: string };
      if (!!input.fileIds?.length === !!input.projectId) throw httpError(400, "Entweder fileIds oder projectId angeben");
      return { json: await ctx.backups.restore(ctx.principal, name, input, (p, e) => ctx.audit(p, e)) };
    },
  },
  {
    name: "verify_backup",
    title: "Wiederherstellungstest",
    description: "Spielt eine Sicherung probeweise in eine leere, flüchtige Datenbank ein und prüft Vollständigkeit (Zeilen, Objekte, Inhalt jeder Datei). Ändert nichts an der Instanz; dauert je nach Größe Sekunden bis Minuten.",
    input: { backup },
    async run(ctx, i) {
      requireInstanceAdmin(ctx);
      return { json: await ctx.backups.verify((i as { backup: string }).backup) };
    },
  },
];
