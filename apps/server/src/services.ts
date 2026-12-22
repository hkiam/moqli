/**
 * Gemeinsame Dienste aller Routen und Hilfsfunktionen für Routen.
 */
import type { AgentRunner } from "./agentrunner.ts";
import type { ServerFonts } from "./textfonts.ts";
import type { GoogleFonts } from "./fontreport.ts";
import type { AiService } from "./ai.ts";
import type { CodeAgentService } from "./codeagent.ts";
import type { Autosave } from "./autosave.ts";
import type { LiveDocs } from "./livedoc.ts";
import type { ChangeSets } from "./changesets.ts";
import type { Mailer } from "./mailer.ts";
import type { Notifications } from "./notifications.ts";
import type {} from "@fastify/cookie"; // Typen für req.cookies / reply.setCookie
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { httpError, type Access, type Principal, type User } from "./access.ts";
import type { Auth } from "./auth.ts";
import type { BackupService } from "./backups.ts";
import type { StorageReports } from "./orgadmin.ts";
import type { Roundtrip } from "./roundtrip.ts";
import type { Webhooks } from "./webhooks.ts";
import type { DataFetcher } from "./datafetch.ts";
import type { BlobStore } from "./blobs.ts";
import type { Secrets } from "./secrets.ts";
import type { Mfa } from "./mfa.ts";
import type { Config } from "./config.ts";
import type { Database } from "./db.ts";
import type { DocumentService } from "./documents.ts";
import type { EventHub } from "./events.ts";
import type { QueryContext } from "./queries.ts";
import type { FileStore } from "./storage.ts";
import type { Libraries } from "./libraries.ts";
import type { Repos } from "./repos.ts";
import type { Releases } from "./releases.ts";
import type { Derivations } from "./derived.ts";
import type { Trash } from "./trash.ts";
import type { Feedback } from "./feedback.ts";
import type { UsabilityTests } from "./usability.ts";
import type { Branches } from "./branches.ts";
import type { Requirements } from "./requirements.ts";
import type { Integrations } from "./integrations/service.ts";
import type { DesignRulesService } from "./designrules.ts";

declare module "fastify" {
  interface FastifyRequest { principal: Principal }
}

export interface AuditEntry {
  orgId?: string | null | undefined;
  action: string;
  targetType?: string;
  targetId?: string;
  data?: unknown;
}

export interface Services {
  config: Config;
  db: Database;
  blobs: BlobStore;
  /** Geheimnisse versiegeln (MOQLI_SECRET_KEY), z. B. Tokens der Freigabelinks */
  secrets: Secrets;
  /** Zwei-Faktor-Anmeldung (Welle 15.1) */
  mfa: Mfa;
  files: FileStore;
  docs: DocumentService;
  access: Access;
  auth: Auth;
  hub: EventHub;
  backups: BackupService;
  webhooks: Webhooks;
  data: DataFetcher;
  mailer: Mailer;
  /** Glocke: Benachrichtigungen je Person (Welle 11.5) */
  notifications: Notifications;
  roundtrip: Roundtrip;
  live: LiveDocs;
  autosave: Autosave;
  changeSets: ChangeSets;
  ai: AiService;
  /** Chat je Code-Ebene (lokales Modell oder externer Coding-Agent) */
  codeAgent: CodeAgentService;
  agentRunner: AgentRunner;
  storage: StorageReports;
  libraries: Libraries;
  trash: Trash;
  repos: Repos;
  releases: Releases;
  derivations: Derivations;
  feedback: Feedback;
  usability: UsabilityTests;
  branches: Branches;
  requirements: Requirements;
  /** Regelwerk für einheitliche Designs (Organisation, Projekt) */
  designRules: DesignRulesService;
  integrations: Integrations;
  fonts: ServerFonts;
  /** Google Fonts nachladen (nur mit MOQLI_GOOGLE_FONTS=1) */
  googleFonts?: GoogleFonts | undefined;
  audit(p: Principal, e: AuditEntry): Promise<void>;
  /** host: Host der ursprünglichen Anfrage (für Adressen in internen Aufrufen ohne MOQLI_PUBLIC_URL) */
  queryContext(p: Principal, host?: string, mcp?: boolean): QueryContext;
}

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const r = schema.safeParse(value ?? {});
  if (!r.success) throw httpError(400, z.prettifyError(r.error));
  return r.data;
}

export function requireUser(req: FastifyRequest): User {
  const u = req.principal.user;
  if (!u) throw httpError(401, "Anmeldung erforderlich");
  return u;
}

/** Basis-URL für Links und SSO-Rücksprünge. */
export function baseUrl(s: Services, req: FastifyRequest) {
  return s.config.publicUrl ?? `${req.protocol}://${req.host}`;
}

export const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

export type Reply = FastifyReply;
export const idParam = z.object({ id: z.uuid() });
