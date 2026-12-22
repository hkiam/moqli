import { migrateDocument, type CatalogGroup, type ComponentStub, type DeprecatedUse, type ExportMark, type FindHit, type FrameEntry, type PatternSourceEntry, type FindOptions, type LibraryImport, type LibrarySnapshot, type MoqliDocument, type Node, type Op, type PartialDocument, type PluginManifest, type SourceText, isMotionMime } from "@moqli/model";
import type { DevAssetMark, LintSummary } from "@moqli/io-code";
import { pushLog, type LogEntry } from "./feedback.ts";
import { createDocLoader } from "./docloader.ts";
import { isMissingEndpoint } from "./pageloader.ts";
import { watchedBytes, watchedFetch } from "./loadwatch.ts";
import type { SearchResult } from "./searchsource.ts";
import type { NotificationItem } from "./bell.ts";
export type { SearchResult };

export type Role = "viewer" | "commenter" | "developer" | "editor" | "admin" | "owner";
export type TokenFormat = "css" | "tailwind" | "json" | "style-dictionary";
export type OrgRole = "owner" | "admin" | "member" | "guest";

export const ROLE_LABEL: Record<Role, string> = {
  viewer: "Ansehen", commenter: "Kommentieren", developer: "Entwickeln", editor: "Bearbeiten", admin: "Verwalten", owner: "Eigentümer",
};
export const ORG_ROLE_LABEL: Record<OrgRole, string> = { owner: "Eigentümer", admin: "Administration", member: "Mitglied", guest: "Gast" };
const RANK: Record<Role, number> = { viewer: 1, commenter: 2, developer: 3, editor: 4, admin: 5, owner: 6 };
export const can = (role: Role | undefined | null, need: Role) => !!role && RANK[role] >= RANK[need];

export interface User { id: string; email: string; name: string; isAdmin: boolean; disabled: boolean }
export interface Me {
  user: User | null;
  via?: string;
  orgs?: { id: string; name: string; role: OrgRole; allowPublicLinks: boolean }[];
  hasPassword?: boolean;
  notifyEmail?: boolean;
  /** eigene Tastaturkürzel (Befehls-ID → Belegungen) */
  shortcuts?: Record<string, string[]>;
  /** Server hat SMTP konfiguriert */
  mailEnabled?: boolean;
  identities?: string[];
  share?: { fileId: string; role: string } | null;
  /** Organisation verlangt 2FA, die Person hat noch keinen zweiten Faktor (Welle 15.1) */
  mfaSetupRequired?: boolean;
  /** IP-Sperre einer Organisation: diese Adresse liegt außerhalb ihrer Netze, alles außer Konto und Abmelden ist gesperrt */
  ipBlocked?: { org: string; ip: string };
}
export interface AuthConfig { setupRequired: boolean; localLogin: boolean; providers: { id: string; name: string }[] }


export interface FileMeta {
  id: string;
  name: string;
  projectId: string;
  createdAt: string;
  updatedAt: string;
  createdBy: { id: string; name: string } | null;
  version: number;
  source: { originalName: string; bytes: number; format?: string };
  stats: { nodes: number; pages: number; variables: number; images: number };
  pages: { id: string; name: string; internal: boolean; nodeCount: number }[];
  project?: string | { id: string; name: string } | null;
  role?: Role;
  orgId?: string;
  /** Live-Stand hat Änderungen, die noch keine Version sind */
  liveChanged?: boolean;
  /** geschützter Hauptstand: Änderungen nur über Branches */
  protectedMain?: boolean;
  /** darf trotz Schutz einen Branch anlegen (Bearbeitungsrecht ohne Schutz) */
  canBranch?: boolean;
  /** Betrachter und Kommentierende dürfen exportieren (Dateieinstellung, Standard ja) */
  viewerExport?: boolean;
  /** nur eingeladene Personen (Projekt-Rechte gelten nicht, außer für Admins) */
  restricted?: boolean;
  /** allgemeiner Zugriff „Organisation“: alle Mitglieder (keine Gäste) mit dieser Rolle (Welle 13.4) */
  orgRole?: FileGrantRole | null;
  /** offene Zugriffsanfragen (nur für Personen, die freigeben dürfen) */
  accessRequests?: number;
  /** Favorit der angemeldeten Person (Dateiliste, Welle 11.2) */
  favorite?: boolean;
  /** veröffentlichte Bibliothek (Dateiliste, Welle 11.3) */
  library?: boolean;
  /** als Vorlage angeboten: für mich bzw. für die Organisation (Welle 11.4) */
  template?: "user" | "org";
  /** Diese Person darf exportieren, als Bild kopieren und Prototypen aufnehmen */
  canExport?: boolean;
  /** Löschschutz: nicht löschen, nicht in ein anderes Projekt verschieben */
  protected?: boolean;
  /** Vorschaubild: Seite oder Frame (sonst erste Seite mit Inhalt) */
  cover?: { pageId: string; nodeId?: string };
}
export interface FontUse {
  family: string; texts: number; status: "available" | "partial" | "missing"; source?: "uploaded" | "builtin"; google?: boolean;
  styles: { style: string; weight: number; italic: boolean; available: boolean }[];
}
export interface FontReport { families: FontUse[]; missing: number; partial: number; fallback: string; googleFonts: boolean }
export interface FontEntry { id: string; family: string; style: string; weight: number; italic: boolean; builtin: boolean; bytes: number; fileName?: string; createdAt?: string | null }
/** Eigene Datei als Vorlage (Welle 11.4) */
export interface FileTemplate {
  fileId: string; name: string; description: string; scope: "user" | "org"; orgId: string; version: number; updatedAt: string;
  createdBy: { id: string; name: string } | null; mine: boolean; pages: number;
}
export interface Project { id: string; name: string; description: string; defaultRole: Role | null; createdAt: string; fileCount: number; role: Role; orgId?: string; /** Löschschutz */ protected?: boolean; /** wer Bibliotheken veröffentlicht */ libraryPublish?: LibraryPublishMode;
  /** Hauptstand geschützt: Bearbeitende arbeiten in Branches */ protectMain?: boolean; /** abgeleitet von */ parentId?: string | null; parentName?: string | null;
  /** eigene Entwürfe (privates Projekt, Welle 11.2) */ draft?: boolean }
export type LibraryPublishMode = "editors" | "admins" | "review";
export interface AccessExplanation {
  user: { id: string; name: string; email: string };
  orgRole: "owner" | "admin" | "member" | "guest" | null;
  role: Role | null;
  sources: { via: "org" | "default" | "user" | "team" | "file-user" | "file-team" | "file-org"; role: Role; label: string; counted: boolean }[];
  notes: string[];
}
/** Zugriffsübersicht einer Person (Verwaltung) */
export interface AccessOverview {
  user: { id: string; name: string; email: string };
  orgRole: OrgRole | null;
  notes: string[];
  teams: string[];
  projects: { id: string; name: string; role: Role | null; sources: AccessExplanation["sources"] }[];
  files: { id: string; name: string; projectId: string; project: string; role: Role; restricted: boolean; label: string }[];
}
export interface TrashInfo {
  days: number;
  files: { id: string; name: string; projectId: string; projectName: string; deletedAt: string; deletedBy: { id: string; name: string } | null; purgeAt: string; canPurge: boolean }[];
  projects: { id: string; name: string; files: number; deletedAt: string; deletedBy: { id: string; name: string } | null; purgeAt: string }[];
}
export interface Trashed { id: string; name: string; trashed: true; purgeAt: string }
export interface Grant { subjectType: "user" | "team"; subjectId: string; role: Role; name: string; email?: string | null }
export interface Member { id: string; email: string; name: string; role: OrgRole; disabled?: boolean; lastLoginAt?: string | null; hasPassword?: boolean; identities?: string[]; expiresAt?: string | null; /** zweiter Faktor eingerichtet */ mfa?: boolean }
export interface OrgPolicy {
  allowPublicLinks: boolean; linkMaxDays: number | null; memberDomains: string[]; guestDomains: string[]; guestExpiryDays: number | null;
  fileSharing: "editors" | "admins" | "off"; guestFileSharing: boolean; guestInvites: boolean; auditRetentionDays: number | null; seatLimit: number | null;
  /** Abmelden nach so vielen Minuten ohne Eingabe (null = nie) */
  idleTimeoutMinutes: number | null;
  /** Tage im Papierkorb bis zum endgültigen Löschen */
  trashDays: number;
  /** Zwei-Faktor-Anmeldung für Konten mit Passwort verlangen (Welle 15.1) */
  require2fa?: boolean;
  /** Zugriff nur aus diesen Netzen (IP oder CIDR); nur für die Verwaltung sichtbar */
  ipAllowlist?: string[];
  /** Adresse, von der die Verwaltung gerade zugreift (zum Übernehmen in die Liste) */
  currentIp?: string;
}

/** Bereitstellung über SCIM: Endpunkt, Tokens (ohne Klartext), Zahl bereitgestellter Nutzer und Gruppen */
export interface ScimInfo {
  endpoint: string;
  tokens: { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null; createdBy: string | null }[];
  users: number; groups: number;
}

export interface SeatReport {
  byRole: Record<OrgRole, number>; used: number; limit: number | null; disabled: number; inactiveDays: number;
  inactive: { id: string; name: string; email: string; role: OrgRole; lastActiveAt: string | null; createdAt: string }[];
}

export interface OrgAiSettings {
  /** KI organisationsweit abgeschaltet (Welle 10.2) */
  disabled: boolean;
  provider: { baseUrl: string; model: string; hasKey: boolean } | null;
  monthlyTokens: number | null; userMonthlyTokens: number | null;
}

export interface AiUsageReport {
  month: string; total: { tokens: number; runs: number };
  budget: { monthlyTokens: number | null; userMonthlyTokens: number | null };
  users: { userId: string | null; name: string; email: string | null; tokens: number; runs: number }[];
  tasks: { task: string; tokens: number; runs: number }[];
  days: { day: string; tokens: number }[];
}

export interface StorageFile { id: string; name: string; projectId: string; projectName: string; current: number; versions: number; assets: number; live: number; total: number }
export interface StorageReport { at: string; total: number; fonts: number; files: number; projects: { id: string; name: string; files: number; total: number }[]; largest: StorageFile[] }
export type FileGrantRole = "viewer" | "commenter" | "developer" | "editor";
/** Wer hat Zugriff auf eine Datei (Teilen-Dialog) */
export interface FileAccess {
  canEdit: boolean; maxRole: FileGrantRole | null; guests: boolean; canInvite: boolean; restricted: boolean;
  /** allgemeiner Zugriff „Organisation“ (Welle 13.4) */
  orgRole: FileGrantRole | null; orgName: string;
  projectName: string; links: number; myRole: Role;
  grants: FileGrant[];
  /** Zugriff aus Organisation und Projekt (nicht hier änderbar); active = false, wenn die Datei eingeschränkt ist */
  inherited: { kind: "user" | "team" | "org"; id: string; name: string; email?: string; members?: number; role: Role; source: "org" | "project" | "default"; active: boolean }[];
  requests: { id: string; userId: string; name: string; email: string; role: FileGrantRole; message: string; createdAt: string }[];
}
export interface FileGrant { subjectType: "user" | "team"; subjectId: string; role: FileGrantRole; name: string; email?: string; orgRole?: OrgRole; expiresAt?: string }
export interface AuditFilter { action?: string; actor?: string; target?: string; from?: string; to?: string; q?: string; before?: number }
export interface Team { id: string; name: string; idpGroup: string | null; members: { id: string; name: string }[] }
/** Eigene Sitzung (Welle 15.3): IP nur grob, `current` = diese Sitzung */
export interface OwnSession { id: string; userAgent: string | null; ip: string | null; createdAt: string; lastActiveAt: string; current: boolean; sso: string | null }
/** Zustellung eines Webhooks (Welle 15.4); response = Anfang der Antwort (höchstens 500 Zeichen) */
export interface WebhookDelivery {
  id: string; event: string; at: string; status: number | null; durationMs: number; error: string | null;
  response: string | null; attempt: number; redelivery: boolean;
}
export interface Token { id: string; name: string; prefix: string; scopes: string[]; createdAt: string; lastUsedAt: string | null; expiresAt: string | null; oauth: boolean }
export type DevStatus = "ready" | "in_progress" | "done";
export const DEV_STATUS_LABEL: Record<DevStatus, string> = { ready: "Bereit für Entwicklung", in_progress: "In Arbeit", done: "Umgesetzt" };
export interface CodeConnectReport {
  connections: { nodeId: string; name: string; component: string; path: string; props: Record<string, { prop: string; kind: string }>; unmatched: string[]; missing: string[] }[];
  unconnected: { nodeId: string; name: string }[];
  unused: string[];
}
export interface CodeLink { path?: string; component?: string; repo?: string; url?: string; storybook?: string; props?: Record<string, { prop: string; kind: string; values?: Record<string, string>; default?: string | boolean | number; boolean?: boolean }>; snippets?: LangSnippets }
export type { A11yAnnotation, A11yRole } from "@moqli/io-code";
import type { LangSnippets } from "@moqli/io-code";
import type { A11yAnnotation, A11ySuggestion, DesignCoverage, DesignRules, LintConfig, LintIssue } from "@moqli/io-code";
export type { A11ySuggestion } from "@moqli/io-code";
export type { AnnotationProperty } from "@moqli/io-code";
export interface Annotation {
  id: string; fileId: string; kind: "note" | "measure"; address: string; name: string | null; text: string;
  properties: Record<string, string>; measureTo: { address: string; name: string | null } | null;
  values: { axis: "x" | "y"; value: number }[]; missing: boolean;
  /** Kategorie (Welle 14.1); fehlt bei älteren Servern */
  category?: { id: string; name: string; color: string } | null;
  /** Herkunft aus einem Import (z. B. figma:…); null bzw. fehlt = in Moqli angelegt */
  origin?: string | null;
  createdAt: string; updatedAt: string; createdBy: { id: string; name: string } | null; createdVia: string;
}
export interface A11yItem extends A11yAnnotation { address: string; updatedAt: string; updatedBy: { id: string; name: string } | null; updatedVia: string }

export type ReviewStatus = "open" | "approved" | "changes_requested" | "cancelled";
export const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = { open: "offen", approved: "freigegeben", changes_requested: "Änderungen gewünscht", cancelled: "zurückgezogen" };
export interface Review {
  id: string; fileId: string; version: number; currentVersion: number; outdated: boolean;
  node: { id: string; name: string; pageId: string | null } | null;
  title: string; description: string | null; status: ReviewStatus;
  requestedBy: { id: string; name: string } | null; requestedVia: string;
  dueAt: string | null; overdue: boolean; createdAt: string; decidedAt: string | null;
  reviewers: { id: string; name: string; decision: "approved" | "changes_requested" | null; comment: string | null; decidedAt: string | null }[];
  /** Tickets in Jira bzw. Azure DevOps */
  issues?: { system: string; key: string; url: string }[];
}
export interface MyReview { id: string; fileId: string; fileName: string; title: string; nodeId: string | null; requestedBy: string | null; dueAt: string | null; createdAt: string }

/** Regelwerk für einheitliche Designs (Organisation, Projekt; siehe docs/14) */
export interface ProjectCoverage { projectId: string; libraries: string[]; libraryNames: Record<string, string>; score: number | null; truncated: boolean; files: (DesignCoverage & { fileId: string; name: string; version: number; isLibrary: boolean })[] }
export interface DesignRulesView { orgId: string; projectId?: string; org: DesignRules; project?: DesignRules; effective: DesignRules; libraryNames: Record<string, string> }
export interface DevItem {
  fileId: string; nodeId: string; name: string; type: string; pageId: string | null; pageName: string | null;
  status: DevStatus | null; statusVersion: number | null; currentVersion: number; changedSince: boolean;
  /** Befunde des Regelwerks beim Markieren als „Bereit für Entwicklung“ (nur mit readyGate warn) */
  rules?: { gate: "warn" | "block"; errors: number; warnings: number; issues: LintIssue[]; /** Designset-Abdeckung unter der Vorgabe */ coverage?: { score: number; min: number } };
  code: CodeLink | null; note: string | null; updatedAt: string; updatedBy: { id: string; name: string } | null; updatedVia: string;
}
/** Änderungssatz, von einem Agenten vorgeschlagen (MCP propose_changes) */
export interface Proposal {
  id: string; fileId: string; title: string; description: string | null; status: "open" | "applied" | "discarded"; ops: unknown[];
  summary: { created: number; updated: number; deleted: number; refs: Record<string, string> }; error: string | null;
  createdBy: { id: string; name: string } | null; createdVia: string; createdAt: string;
  decidedBy: { id: string; name: string } | null; decidedAt: string | null;
}
/** Plan gegen den aktuellen Stand; in `updated` stehen entfernte Felder als null */
export interface ProposalPlan { created: Node[]; updated: Record<string, Record<string, unknown>>; deleted: string[]; paths: Record<string, string>; refs: Record<string, string>; direct: string[]; /** vorab aus Bibliotheken übernommen */ library?: LibraryImport }
export interface VersionInfo { number: number; label: string | null; createdAt: string; createdBy: { id: string; name: string } | null; stats: FileMeta["stats"]; /** automatisch gespeicherter Stand */ auto?: boolean }
export type Aspect = "geometry" | "style" | "text" | "structure" | "component";
export const ASPECT_LABEL: Record<Aspect, string> = { geometry: "Größe/Lage", style: "Stil", text: "Text", structure: "Struktur", component: "Komponente" };
export interface ChangeSet {
  from: number; to: number;
  summary: { frames: number; components: number; variables: number; nodesAdded: number; nodesRemoved: number; nodesChanged: number };
  frames: { id: string; name: string; pageId: string | null; pageName: string | null; status: "added" | "removed" | "changed"; added: number; removed: number; changed: number; aspects: Aspect[] }[];
  components: { id: string; name: string; status: string; aspects: Aspect[]; usedInFrames: string[] }[];
  indirect: { id: string; name: string; viaComponents: string[] }[];
  variables: { id: string; name: string; status: string }[];
}
/** „moqli“ (signiert) oder die ID eines Integrations-Plugins */
export type WebhookFormat = string;
export type TrackerConfig = Record<string, string | undefined>;
export interface ConnectionField { key: string; label: string; placeholder?: string; hint?: string; required?: boolean; pattern?: string; patternMessage?: string; type?: "text" | "email" | "secret" }
export interface ConnectionSchema {
  url: { label?: string; placeholder: string; hint?: string };
  token?: { label?: string; placeholder: string; hint?: string; required?: boolean };
  fields?: ConnectionField[];
  hint?: string;
}
export interface Integration {
  id: string; name: string; description: string; version: string | null; source: "builtin" | "extern";
  category: "tickets" | "tests" | "chat" | "automation" | "export";
  capabilities: ("issues" | "reviews" | "notify" | "repository" | "codeExport" | "tests")[]; connection: ConnectionSchema | null; enabled: boolean; inUse: number;
  /** Beschriftungen des Repository-Formulars (Fähigkeit repository) */
  repository?: { urlPlaceholder: string; repoPlaceholder: string; tokenPlaceholder: string; hint?: string };
}
export interface ServerVersion { commit: string | null; commitDate: string | null; subject: string | null; dirty: boolean; builtAt: string | null; source: "build-info" | "git" | "unknown"; schema: number; startedAt: string }
/** Code-Ziel aus einem Integrations-Plugin (codeExport) */
export interface CodeTarget { id: string; name: string; label: string; language: string; builtin: boolean; options: { key: string; label: string; default: string; values: { value: string; label: string }[] }[]; /** erzeugt ganze Projekte aus einer Seite */ project?: boolean }
export interface Webhook { id: string; url: string; format: WebhookFormat; events: string[]; active: boolean; config: TrackerConfig; createdAt: string; lastAt: string | null; lastStatus: number | null; lastError: string | null; /** Adresse für eingehende Ergebnisse (Testmanagement) */ incoming?: string }

export interface OAuthRequest { client: { name: string; uri: string | null; redirectHost: string }; scopes: string[]; user: { name: string; email: string } | null }
export interface BackupCheck { ok: boolean; at: string; durationMs: number; error?: string; tables?: Record<string, number>; blobs?: number; files?: number; incomplete?: string[] }
export interface BackupInfo { name: string; bytes: number; createdAt: string; check: BackupCheck | null }
export interface BackupStatus {
  dir: string; at: string | null; keep: number; verify: boolean; fromSettings: boolean; nextRun: string | null; running: boolean; checking: string | null;
  last: { ok: true; summary: { file: string; bytes: number; blobs: number; createdAt: string } } | { ok: false; error: string; at: string } | null;
}
export interface BackupContents {
  createdAt: string; schemaVersion: number; orgs: { id: string; name: string }[];
  projects: { id: string; orgId: string; name: string; exists: boolean }[];
  files: { id: string; projectId: string; name: string; version: number; updatedAt: string; exists: boolean }[];
}
export interface RestoreResult {
  project?: { id: string; name: string; recreated: boolean };
  files: { id: string; sourceId: string; name: string; copy: boolean }[];
  rows: Record<string, number>; blobs: number;
}
export interface ShareLink { id: string; role: "viewer" | "commenter"; createdAt: string; expiresAt: string | null; createdBy: string | null; protected?: boolean; /** Adresse zum erneuten Kopieren (fehlt bei älteren Links) */ url?: string }
export interface Comment {
  id: string; threadId: string | null; author: { id: string; name: string } | null; body: string;
  pageId: string | null; nodeAddress: string | null; x: number | null; y: number | null;
  /** Versatz zur linken oberen Ecke der Ebene `nodeAddress` – der Pin wandert mit ihr (fehlt bei Altkommentaren) */
  offsetX?: number | null; offsetY?: number | null;
  resolved: boolean; createdAt: string; editedAt: string | null; mentions: string[];
  /** Antwort eines automatisch gestarteten KI-Agenten (im Auftrag von `author`) */
  agent?: { id: string | null; name: string } | null;
  reactions?: { emoji: string; users: { id: string; name: string }[] }[];
  /** Bilder und Dateien am Kommentar (Welle 13.3) */
  attachments?: CommentAttachment[];
}
export interface CommentAttachment { id: string; name: string; mime: string; size: number }
/** Gelesen-Stand der angemeldeten Person: Stichtag (ältere Kommentare gelten als gelesen) und Zeitpunkt je Faden */
export interface CommentReads { since: string | null; reads: Record<string, string> }
export interface Mention { id: string; fileId: string; fileName: string; body: string; author: string | null; createdAt: string; threadId: string; resolved: boolean }
export interface AuditEntry { id: number; actor: { id: string; name: string; email?: string | null } | null; via: string; action: string; targetType: string | null; targetId: string | null; data: unknown; at: string }

/** Abfrage des Protokolls ohne leere Felder */
function auditQuery(f: Record<string, string | number | undefined>): string {
  return new URLSearchParams(Object.entries(f).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])).toString();
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

/** Wird bei 401 aufgerufen (Sitzung abgelaufen). */
export const onUnauthorized = { current: () => {} };

export async function request<T>(method: string, url: string, body?: unknown, cache?: RequestCache): Promise<T> {
  const res = await watchedFetch(url, {
    method, ...(cache ? { cache } : {}),
    ...(body instanceof FormData ? { body } : body !== undefined ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    throw httpError(method, url, res.status, res.statusText, data);
  }
  if (res.status === 204) return undefined as T;
  const type = res.headers.get("content-type") ?? "";
  return (type.includes("json") ? res.json() : res.text()) as Promise<T>;
}

/** Fehler einer Antwort wie in `request` (auch für den Lade-Worker): Abmeldung bei 401, sonst Protokoll */
function httpError(method: string, url: string, status: number, statusText: string, data: { error?: string; code?: string }): ApiError {
  // 2FA-Pflicht der Organisation (Welle 15.1): Sitzung neu laden, die App führt dann zur Einrichtung
  if (status === 401 || data.code === "MFA_SETUP_REQUIRED") onUnauthorized.current();
  else pushLog(status >= 500 ? "error" : "warn", `${method} ${url.split("?")[0]} → ${status}`, data.error ?? "");
  return new ApiError(status, data.error ?? `${status} ${statusText}`, data.code);
}

/**
 * Dokumente und Seitenpakete laden: Abrufen, Einlesen und Umwandeln im Lade-Worker, ohne Worker wie bisher
 * (docs/19, Phase 1.2; docloader.ts)
 */
const loadDoc = createDocLoader({
  fallback: (r) => request<MoqliDocument>(r.method, r.url, r.body, r.cache).then(migrateDocument),
  httpError,
});

// ---------- Dateiweite Abfragen großer Dateien (docs/19, Phase 2.5; Server: fileindex.ts) ----------

/** Komponentenkatalog, Verzeichnis für Prüfregeln und Instanzzahlen der ganzen Datei (gespeicherter Stand) */
export interface ComponentIndex { version: number; groups: CatalogGroup[]; components: ComponentStub[]; instanceCounts: Record<string, number> }
/** Bibliotheksnutzung, Figma-Kopien und veraltete Inhalte der ganzen Datei */
export interface LibraryUseIndex {
  version: number;
  libraries: { id: string; version: number; components: string[]; styles: string[]; variables: string[]; localIds: string[] }[];
  figmaCopies: { components: number; styles: number; variables: number; total: number };
  deprecated: (DeprecatedUse & { count: number })[];
}
export interface InstanceList { version: number; componentId: string; total: number; instances: { id: string; name: string; pageId?: string }[]; truncated: boolean }
export interface FileSearchResult { version: number; total: number; hits: FindHit[]; truncated: boolean }
/** Markierte Ebenen aller sichtbaren Seiten (Export über nicht geladene Seiten, Strang M) */
export interface ExportIndex { version: number; pages: { id: string; name: string; marks: ExportMark[] }[]; total: number; truncated: boolean }
/** Ersetzen über alle Seiten des Live-Stands (Server, Strang M) */
/** Dateiweite Listen aus Strang Q (docs/19): Dev-Mode-Assets, Bildschirme, Musterquellen je Seite */
export interface DevAssetIndex { version: number; pages: { id: string; name: string; assets: DevAssetMark[] }[]; total: number; truncated: boolean }
export interface FrameIndex { version: number; live: boolean; pages: { id: string; name: string; frames: FrameEntry[] }[] }
export interface PatternIndex { version: number; live: boolean; pages: { id: string; name: string; sources: PatternSourceEntry[]; uses: Record<string, number> }[] }
export interface LiveBindingsResult { nodes: number; texts: number; pages: string[] }
export interface LiveReplaceResult { opId: string; label: string; count: number; nodes: number; pages: string[]; skipped: number }
export interface FileLintResult { version: number; summary: LintSummary; issues: LintIssue[]; truncated: boolean; pages: { id: string; name: string; issues: number }[] }

/** Fortschritt eines Uploads: erst die Übertragung, dann die Verarbeitung auf dem Server (ohne Prozentangabe) */
export type UploadProgress = { phase: "upload"; loaded: number; total: number } | { phase: "processing" };

/**
 * Formular mit Fortschrittsmeldung senden (XMLHttpRequest, weil fetch keinen Upload-Fortschritt meldet);
 * Fehler und Abmeldung wie bei request().
 */
function sendForm<T>(url: string, form: FormData, onProgress?: (p: UploadProgress) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.({ phase: "upload", loaded: e.loaded, total: e.total }); };
    xhr.upload.onload = () => onProgress?.({ phase: "processing" });
    xhr.onerror = () => reject(new ApiError(0, "Netzwerkfehler beim Hochladen"));
    xhr.onload = () => {
      let data: unknown;
      try { data = JSON.parse(xhr.responseText); } catch { data = undefined; }
      if (xhr.status >= 200 && xhr.status < 300) { resolve(data as T); return; }
      const err = (data ?? {}) as { error?: string; code?: string };
      if (xhr.status === 401) onUnauthorized.current();
      else pushLog(xhr.status >= 500 ? "error" : "warn", `POST ${url.split("?")[0]} → ${xhr.status}`, err.error ?? "");
      reject(new ApiError(xhr.status, err.error ?? `${xhr.status} ${xhr.statusText}`, err.code));
    };
    xhr.send(form);
  });
}

export interface AiRunBody {
  task: "rename" | "rewrite" | "translate" | "prompt" | "generate" | "variants" | "chat" | "interactions";
  targets: string[]; prompt?: string; language?: string; pageId?: string;
  history?: { role: "user" | "assistant"; content: string }[];
  /** Chat: Bilder als data:-URL */
  images?: string[];
  /** Chat: gespeicherter Agent */
  agentId?: string;
}

/** KI-Agent: gespeicherter Assistent mit eigenen Anweisungen (privat, im Projekt oder in der Organisation geteilt) */
export type AgentScope = "private" | "project" | "org";
export interface Agent {
  id: string; scope: AgentScope; projectId: string | null; name: string; icon: string; description: string; instructions: string;
  starters: string[]; canEdit: boolean; triggers: AgentTrigger[]; autoPrompt: string;
  owner: string | null; mine: boolean; canManage: boolean; updatedAt: string | null;
}
/** automatische Auslöser: „@Name“ in einem Kommentar, gespeicherte Version, angeforderte Freigabe */
export type AgentTrigger = "comment.mention" | "version.created" | "review.requested";
export type AgentInput = Pick<Agent, "scope" | "name" | "icon" | "description" | "instructions" | "starters" | "canEdit" | "triggers" | "autoPrompt">;
export interface AgentRun { id: string; fileId: string; fileName: string; trigger: AgentTrigger; status: "ok" | "error" | "skipped"; message: string | null; commentId: string | null; changeSetId: string | null; at: string }
export interface AiRunResult {
  ops: Op[]; summary: string; model: string; usage?: { prompt: number; completion: number }; reply?: string;
  /** Interaktionen vorschlagen (Welle 10.3): geprüfte Verbindungen zur Durchsicht */
  links?: import("./aiactions.ts").InteractionSuggestion[];
}

/** NDJSON-Strom des Servers lesen (eine Zeile je Ereignis) */
async function aiStream(id: string, b: AiRunBody, on: { onDelta(text: string): void; onStatus?(text: string): void; signal?: AbortSignal }): Promise<AiRunResult> {
  const res = await fetch(`/api/files/${id}/ai/stream`, { method: "POST", body: JSON.stringify(b), headers: { "content-type": "application/json" }, ...(on.signal ? { signal: on.signal } : {}) });
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (res.status === 401) onUnauthorized.current();
    throw new ApiError(res.status, data.error ?? `${res.status} ${res.statusText}`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let result: AiRunResult | undefined;
  const handle = (line: string) => {
    if (!line.trim()) return;
    const e = JSON.parse(line) as { type: string; text?: string; result?: AiRunResult; status?: number; message?: string };
    if (e.type === "delta" && e.text) on.onDelta(e.text);
    else if (e.type === "status" && e.text) on.onStatus?.(e.text);
    else if (e.type === "done") result = e.result;
    else if (e.type === "error") {
      pushLog((e.status ?? 500) >= 500 ? "error" : "warn", `POST /api/files/${id}/ai/stream → ${e.status}`, e.message ?? "");
      throw new ApiError(e.status ?? 500, e.message ?? "Fehler");
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); }
  }
  handle(buf);
  if (!result) throw new ApiError(502, "Antwort unvollständig – Verbindung unterbrochen");
  return result;
}

const get = <T>(url: string) => request<T>("GET", url);
const post = <T>(url: string, body: unknown = {}) => request<T>("POST", url, body);
const patch = <T>(url: string, body: unknown) => request<T>("PATCH", url, body);
const put = <T>(url: string, body: unknown) => request<T>("PUT", url, body);
const del = (url: string) => request<void>("DELETE", url);

export interface OrgPlugin { id: string; manifest: PluginManifest; bytes: number; createdAt: string | null; createdBy: string | null }

export type BranchStatus = "open" | "review" | "merged" | "closed";
export interface Branch {
  id: string; mainId: string; mainName: string; name: string; title: string; description: string; status: BranchStatus;
  createdBy: { id: string; name: string } | null; createdVia: string; createdAt: string; baseAt: string;
  decidedBy: { id: string; name: string } | null; decidedAt: string | null;
  mergeSummary: { added: number; removed: number; changed: number; tables: number; conflicts: number; version: number } | null;
  reviews: { id: string; user: { id: string; name: string } | null; verdict: "approve" | "changes" | "comment"; comment: string; createdAt: string }[];
  approvals: number; changesRequested: number;
  /** angefragte Prüfende mit ihrem jüngsten Urteil (Welle 13.2) */
  reviewers: { id: string; name: string; verdict: "approve" | "changes" | "comment" | null }[];
}
export interface BranchNodeDiff { id: string; name: string; type: string; change: "added" | "removed" | "changed"; fields?: string[]; frame: { id: string; name: string } | null; page: { id: string; name: string } | null }
export interface BranchDocDiff { nodes: BranchNodeDiff[]; tables: { table: string; id: string; name: string; change: "added" | "removed" | "changed" }[]; counts: { added: number; removed: number; changed: number; tables: number }; truncated?: number }
export interface BranchConflict { key: string; kind: "field" | "delete" | "table"; nodeId?: string; field?: string; name: string; label: string; main: string; branch: string; frame?: { id: string; name: string } | null; page?: { id: string; name: string } | null }
export interface Derivation {
  fileId: string; name: string; baseId: string | null; baseName: string; baseVersion: number; baseCurrentVersion: number | null;
  baseChanged: boolean; syncedAt: string; createdAt: string; createdBy: { id: string; name: string } | null;
}
export interface DerivedPreview {
  derivation: Derivation; baseChanges: BranchDocDiff; deviations: BranchDocDiff; result: BranchDocDiff;
  conflicts: { key: string; name: string; label: string; derived: unknown; base: unknown; resolution?: "derived" | "base" }[];
}
export interface BranchPreview { branch: Branch; branchChanges: BranchDocDiff; mainChanges: BranchDocDiff; conflicts: BranchConflict[]; result: BranchDocDiff; dropped: string[] }

export type UsabilityStatus = "draft" | "open" | "closed";
export interface UsabilityTask { id: string; title: string; description: string; start: string; success: string[]; timeLimitSec?: number }
export interface UsabilityTest {
  id: string; fileId: string; title: string; intro: string; tasks: UsabilityTask[]; status: UsabilityStatus; token: string; path: string; url: string;
  sessions: number; completed: number; createdBy: { id: string; name: string } | null; createdAt: string | null; updatedAt: string | null;
}
export type UsabilityOutcome = "success" | "gave-up" | "timeout";
export interface UsabilityResult {
  taskId: string; outcome: UsabilityOutcome; durationMs: number; path: { screen: string; t: number }[];
  clicks: { screen: string; x: number; y: number; t: number; hit: boolean }[]; rating?: number; comment?: string;
}
export interface UsabilityTaskSummary {
  taskId: string; title: string; attempts: number; success: number; gaveUp: number; timeout: number;
  successRate: number | null; medianMs: number | null; misclicksPerAttempt: number | null; directRate: number | null; rating: number | null;
  paths: { screens: string[]; count: number; success: number }[];
  clicks: Record<string, { x: number; y: number; hit: boolean }[]>;
  comments: string[];
}
export interface UsabilityResults {
  test: UsabilityTest;
  sessions: { id: string; participant: string | null; startedAt: string | null; finishedAt: string | null; tasks: number; success: number }[];
  tasks: UsabilityTaskSummary[];
}
export interface PublicUsabilityTest { title: string; intro: string; fileId: string; version: number; tasks: (UsabilityTask & { pageId?: string })[] }

export interface LibraryInfo {
  fileId: string; name: string; projectId: string; version: number; description: string | null;
  counts: { components: number; styles: number; variables: number };
  publishedAt: string; publishedBy: { id: string; name: string } | null;
  /** vorgelagerte Bibliotheken (Kette) */
  upstream: { id: string; name: string; version: number }[];
}
export interface ReleaseFile { fileId: string; name: string; version: number; library: number | null }
export interface Release {
  id: string; projectId: string; name: string; description: string | null; gitTag: string | null;
  files: ReleaseFile[]; createdBy: { id: string; name: string } | null; createdAt: string;
}
export interface ReleaseStatus extends Release {
  current: { fileId: string; name: string; version: number | null; library: number | null; deleted: boolean; changed: boolean }[];
}

export interface RepoConfig {
  /** Plugin-ID des Anbieters */
  provider: string; url: string; repo: string; branch: string; root: string; hasToken: boolean;
  webhookUrl: string; webhookSecret?: string; updatedAt: string;
}
export interface RepoLinkCheck { nodeId: string; path: string; ok: boolean | null; url: string | null; error?: string }
export interface RepoMention { kind: "mr" | "commit"; ref: string; title: string; url: string; state: string; pipeline: string | null; author: string | null; fileId: string; nodeId: string | null; updatedAt: string }
export interface LibraryGrant { subjectType: "org" | "team" | "project"; subjectId: string; name: string }
export interface PublishRequest {
  id: string; fileId: string; description: string | null; summary: string; changes: LibraryChange[]; breaking: boolean;
  requestedBy: { id: string; name: string } | null; requestedAt: string;
  status: "open" | "approved" | "rejected" | "withdrawn"; decidedBy: { id: string; name: string } | null; decidedAt: string | null; note: string | null; version: number | null;
}
export interface LibraryRights {
  published: LibraryInfo | null; mode: LibraryPublishMode; canPublish: boolean; canRequest: boolean; canApprove: boolean; canManageAccess: boolean;
  openRequest: PublishRequest | null;
}
export interface LibraryChange { key: string; name: string; kind: "component" | "style" | "variable"; change: "added" | "removed" | "changed"; breaking?: string; /** neu als veraltet markiert (Hinweis) */ deprecated?: string }
export interface LibraryVersion {
  version: number; description: string | null; summary: string; changes: LibraryChange[]; breaking: boolean;
  publishedAt: string; publishedBy: { id: string; name: string } | null;
}
export interface LibraryImpact {
  from: number | null;
  diff: { changes: LibraryChange[]; breaking: boolean; counts: { added: number; changed: number; removed: number }; summary: string };
  files: { fileId: string; name: string; project: string; version: number | null; pinned: number | null; instances: number }[];
  hiddenFiles: number;
}
export interface LibraryGraph {
  nodes: { id: string; name: string; projectId: string; project: string; library: { version: number; upstream: { id: string; name: string; version: number }[] } | null }[];
  edges: { from: string; to: string; version: number | null; latest: number | null; pinned: number | null; outdated: boolean; indirect: boolean }[];
  cycles: string[][];
}
export interface LibraryUseEntry { key: string; name: string; uses: number; files: number; fileIds: string[] }
export interface LibraryDetachedEntry { fileId: string; file: string; nodeId: string; name: string; component: string; key: string; at: string }
export interface LibraryTotals { files: number; instances: number; styleUses: number; variableUses: number; detached: number }
export interface LibraryHistory {
  /** erfasste Wochenstände (Montag der Woche); erst ab Einführung der Analyse vorhanden */
  history: (LibraryTotals & { week: string })[];
  /** Veröffentlichungen je Woche (aus dem Versionsverlauf) */
  publications: { week: string; count: number }[];
  trackedSince: string | null;
}
/** „Mit mir geteilt“ (Welle 17.2): ausdrücklich an mich (oder meine Teams) freigegebene Datei bzw. Projekt */
export interface SharedItem {
  kind: "file" | "project"; id: string; name: string; orgId: string; orgName: string; projectId: string; project: string;
  role: Role; team: string | null; sharedBy: { id: string; name: string } | null; sharedAt: string | null; guest: boolean;
  fileCount?: number; file?: FileMeta;
}
/** Stand der Nutzungswerte (Zwischenspeicher, Welle 17.2): ältester Berechnungszeitpunkt, Dateien in Neuberechnung */
export interface AnalysisFreshness { computedAt: string | null; pending: number; cached: number; computed: number }
export interface LibraryUsage extends LibraryHistory, AnalysisFreshness {
  files: { fileId: string; name: string; version: number | null; instances: number; components: number; styles: number; variables: number; detached: number }[];
  hiddenFiles: number;
  components: { key: string; name: string; instances: number; files: number; fileIds: string[] }[];
  styles: LibraryUseEntry[];
  variables: LibraryUseEntry[];
  detached: LibraryDetachedEntry[];
  totals: LibraryTotals;
}
export interface OrgLibraryAnalytics extends AnalysisFreshness {
  libraries: (LibraryHistory & {
    fileId: string; name: string; projectId: string; version: number; publishedAt: string;
    totals: LibraryTotals; hiddenFiles: number; pendingFiles: number; outdatedFiles: number; unusedComponents: number;
    topComponents: LibraryUseEntry[]; topStyles: LibraryUseEntry[]; topVariables: LibraryUseEntry[];
    detached: LibraryDetachedEntry[];
  })[];
}

export type FeedbackKind = "bug" | "feature" | "question";
export type FeedbackStatus = "new" | "in_progress" | "done" | "rejected";
export interface FeedbackSummary {
  id: string; kind: FeedbackKind; title: string; status: FeedbackStatus;
  author: { id: string; name: string; email: string } | null; file: { id: string; name: string } | null;
  hasScreenshot: boolean; createdAt: string; updatedAt: string; resolution?: string | null;
}
export interface FeedbackItem extends FeedbackSummary {
  description: string; context: Record<string, unknown>; log: LogEntry[] | null; resolution: string | null; handledBy: { id: string; name: string } | null;
}

export interface CodeChatStatus { enabled: boolean; disabled?: boolean; local: { enabled: boolean; model: string | null }; agent: { enabled: boolean; name: string | null } }
export interface CodeChatResult { reply: string; proposal?: { source: string; css?: string; commit?: string }; by: string; via: "agent" | "local"; notice?: string }

export const api = {
  /** Bild in die Datei hochladen (PNG, JPEG, GIF, WebP); liefert den Hash für die Bildfüllung */
  async uploadImage(fileId: string, blob: Blob): Promise<{ hash: string; mime: string; bytes: number }> {
    const res = await fetch(`/api/files/${fileId}/assets`, { method: "POST", body: blob, headers: { "content-type": blob.type || "application/octet-stream" } });
    const data = (await res.json().catch(() => ({}))) as { hash: string; mime: string; bytes: number; error?: string };
    if (!res.ok) throw new ApiError(res.status, data.error ?? `${res.status} ${res.statusText}`);
    return data;
  },
  // Rückmeldungen
  sendFeedback: (b: { kind: FeedbackKind; title: string; description: string; context: Record<string, unknown>; log?: LogEntry[]; screenshot?: string }) => post<{ id: string }>("/api/feedback", b),
  myFeedback: () => request<FeedbackSummary[]>("GET", "/api/feedback/mine", undefined, "no-store"),
  feedbackList: (q: { status?: string; kind?: string }) => request<FeedbackSummary[]>("GET", `/api/feedback?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][])}`, undefined, "no-store"),
  feedbackItem: (id: string) => request<FeedbackItem>("GET", `/api/feedback/${id}`, undefined, "no-store"),
  deleteFeedback: (id: string) => del(`/api/feedback/${id}`),
  updateFeedback: (id: string, b: { status?: FeedbackStatus; resolution?: string | null }) => patch<FeedbackItem>(`/api/feedback/${id}`, b),

  // Bibliotheken
  libraryInfo: (fileId: string) => get<LibraryRights>(`/api/files/${fileId}/library`),
  requestLibraryPublish: (fileId: string, description?: string) => post<PublishRequest>(`/api/files/${fileId}/library/requests`, description ? { description } : {}),
  libraryRequests: (fileId: string) => get<PublishRequest[]>(`/api/files/${fileId}/library/requests`),
  openLibraryRequests: (orgId: string) => get<(PublishRequest & { fileName: string; project: string })[]>(`/api/orgs/${orgId}/library-requests`),
  decideLibraryRequest: (id: string, approve: boolean, note?: string) => post<{ request: PublishRequest; published?: LibraryInfo }>(`/api/library-requests/${id}/decide`, { approve, ...(note ? { note } : {}) }),
  withdrawLibraryRequest: (id: string) => del(`/api/library-requests/${id}`),
  libraryGrants: (fileId: string) => get<LibraryGrant[]>(`/api/files/${fileId}/library/grants`),
  setLibraryGrants: (fileId: string, grants: Omit<LibraryGrant, "name">[]) => put<LibraryGrant[]>(`/api/files/${fileId}/library/grants`, { grants }),
  publishLibrary: (fileId: string, description?: string) => post<LibraryInfo>(`/api/files/${fileId}/library`, description ? { description } : {}),
  unpublishLibrary: (fileId: string) => del(`/api/files/${fileId}/library`),
  /** Alle Bibliotheken, die die Person sehen darf (Regelwerk: Auswahl des Designsets) */
  allLibraries: () => get<LibraryInfo[]>("/api/libraries"),
  libraries: (fileId: string) => get<(LibraryInfo & { enabled: boolean; pinned: number | null; access: "read" | "use"; cycle?: true })[]>(`/api/libraries?fileId=${fileId}`),
  pinLibrary: (fileId: string, libraryId: string, pinned: number | null) => put<void>(`/api/files/${fileId}/libraries/${libraryId}`, { pinned }),
  libraryVersions: (fileId: string) => get<LibraryVersion[]>(`/api/files/${fileId}/library/versions`),
  libraryImpact: (fileId: string) => get<LibraryImpact>(`/api/files/${fileId}/library/impact`),
  releases: (projectId: string) => get<Release[]>(`/api/projects/${projectId}/releases`),
  release: (id: string) => get<ReleaseStatus>(`/api/releases/${id}`),
  createRelease: (projectId: string, b: { name: string; description?: string; gitTag?: string; saveLive?: boolean; createTag?: boolean }) => post<Release & { tag?: { tag: string; url: string }; tagError?: string }>(`/api/projects/${projectId}/releases`, b),
  updateRelease: (id: string, b: { description?: string | null; gitTag?: string | null }) => patch<Release>(`/api/releases/${id}`, b),
  deleteRelease: (id: string) => del(`/api/releases/${id}`),
  tokensMr: (fileId: string, format: "json" | "css" | "tailwind", path?: string) => post<{ unchanged: boolean; path: string; branch?: string; url?: string; ref?: string; count: number }>(`/api/files/${fileId}/repo/tokens-mr`, { format, ...(path ? { path } : {}) }),
  releaseTag: (id: string) => post<{ tag: string; url: string; sha: string | null }>(`/api/releases/${id}/tag`, {}),
  derivedInfo: (fileId: string) => get<{ derivation: Derivation | null; derivations: Derivation[] }>(`/api/files/${fileId}/derived`),
  deriveFile: (fileId: string, projectId: string, name?: string) => post<Derivation>(`/api/files/${fileId}/derive`, { projectId, ...(name ? { name } : {}) }),
  derivedPreview: (fileId: string, resolve: Record<string, "derived" | "base"> = {}) => post<DerivedPreview>(`/api/files/${fileId}/derived/preview`, { resolve }),
  derivedSync: (fileId: string, resolve: Record<string, "derived" | "base"> = {}) => post<{ derivation: Derivation }>(`/api/files/${fileId}/derived/sync`, { resolve }),
  derivedDetach: (fileId: string) => del(`/api/files/${fileId}/derived`),
  deriveProject: (projectId: string, b: { name: string; description?: string; inheritRepo?: boolean }) => post<{ id: string; files: Derivation[] }>(`/api/projects/${projectId}/derive`, b),
  projectDerived: (projectId: string) => get<Derivation[]>(`/api/projects/${projectId}/derived`),
  libraryGraph: (orgId: string) => get<LibraryGraph>(`/api/orgs/${orgId}/library-graph`),
  orgLibraryAnalytics: (orgId: string, refresh = false) => get<OrgLibraryAnalytics>(`/api/orgs/${orgId}/library-analytics${refresh ? "?refresh=1" : ""}`),
  enableLibrary: (fileId: string, libraryId: string, on: boolean) => (on ? put<void>(`/api/files/${fileId}/libraries/${libraryId}`, {}) : del(`/api/files/${fileId}/libraries/${libraryId}`)),
  libraryUsage: (fileId: string, refresh = false) => get<LibraryUsage>(`/api/files/${fileId}/library/usage${refresh ? "?refresh=1" : ""}`),
  librarySnapshot: (libraryId: string, version?: number) => get<LibrarySnapshot>(`/api/libraries/${libraryId}/snapshot${version ? `?version=${version}` : ""}`),

  // Anmeldung
  authConfig: () => get<AuthConfig>("/api/auth/config"),
  setup: (b: { orgName: string; name: string; email: string; password: string }) => post<{ adoptedFiles: number }>("/api/auth/setup", b),
  login: (email: string, password: string) => post("/api/auth/login", { email, password }),
  /** redirect: Abmelden auch beim Anmeldedienst (SSO), danach zurück zur Anmeldeseite */
  logout: () => post<{ ok: true; redirect?: string }>("/api/auth/logout"),
  /** Leerlauf-Timeout: Eingabe melden (active) oder nur nachfragen */
  activity: (active: boolean) => post<{ idleTimeoutMinutes: number | null; idleSeconds: number }>("/api/auth/activity", { active }),
  oidcStartUrl: (id: string, returnTo: string) => `/api/auth/oidc/${id}/start?returnTo=${encodeURIComponent(returnTo)}`,
  me: () => get<Me>("/api/me"),
  /** Stand des Servers (Commit, Schema) */
  version: () => get<ServerVersion>("/api/version"),
  updateMe: (name: string) => patch("/api/me", { name }),
  setNotifyEmail: (on: boolean) => patch("/api/me", { notifyEmail: on }),
  setShortcuts: (shortcuts: Record<string, string[]>) => patch("/api/me", { shortcuts }),
  react: (commentId: string, emoji: string) => post<Comment>(`/api/comments/${commentId}/reactions`, { emoji }),
  changePassword: (current: string | undefined, next: string) => post("/api/me/password", { current, next }),
  mentions: () => get<Mention[]>("/api/me/mentions"),
  /** Glocke (Welle 11.5) */
  notifications: (unreadOnly = false) => get<{ items: NotificationItem[]; unread: number }>(`/api/me/notifications${unreadOnly ? "?unread=1" : ""}`),
  markNotificationsRead: (sel: { ids?: string[]; all?: boolean; read?: boolean }) => post<{ unread: number }>("/api/me/notifications/read", sel),
  /** Suche über Dateien, Projekte und Personen (Welle 11.1) */
  async search(q: string, signal?: AbortSignal): Promise<SearchResult> {
    // eigenes fetch: ohne Anmeldung (Freigabelink) leer statt Abmelde-Weiterleitung
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, signal ? { signal } : {});
    if (res.status === 401) return { files: [], projects: [], people: [] };
    if (!res.ok) throw new ApiError(res.status, ((await res.json().catch(() => ({}))) as { error?: string }).error ?? `${res.status} ${res.statusText}`);
    return res.json() as Promise<SearchResult>;
  },
  tokens: () => get<Token[]>("/api/me/tokens"),
  createToken: (name: string, scopes: string[], expiresDays?: number) => post<{ id: string; token: string }>("/api/me/tokens", { name, scopes, ...(expiresDays ? { expiresDays } : {}) }),
  revokeToken: (id: string) => del(`/api/me/tokens/${id}`),
  /** Eigene Sitzungen und Geräte (Welle 15.3) */
  sessions: () => get<OwnSession[]>("/api/me/sessions"),
  endSession: (id: string) => del(`/api/me/sessions/${id}`),
  endOtherSessions: () => post<{ ended: number }>("/api/me/sessions/end-others", {}),
  oauthRequest: (query: string) => get<OAuthRequest>(`/api/oauth/authorize${query}`),
  oauthDecide: (params: Record<string, string>, approve: boolean) => post<{ redirect: string }>("/api/oauth/authorize", { ...params, approve }),

  // Instanz
  backups: () => get<{ status: BackupStatus; backups: BackupInfo[] }>("/api/admin/backups"),
  runBackup: () => post("/api/admin/backups"),
  backupSettings: (b: { at?: string | null; keep?: number; verify?: boolean }) => put<{ status: BackupStatus }>("/api/admin/backups/settings", b),
  verifyBackup: (name: string) => post(`/api/admin/backups/${encodeURIComponent(name)}/verify`),
  backupContents: (name: string) => get<BackupContents>(`/api/admin/backups/${encodeURIComponent(name)}/contents`),
  restoreBackup: (name: string, b: { fileIds?: string[]; projectId?: string; targetProjectId?: string }) => post<RestoreResult>(`/api/admin/backups/${encodeURIComponent(name)}/restore`, b),
  backupUrl: (name: string) => `/api/admin/backups/${encodeURIComponent(name)}`,

  // Organisation
  org: (orgId: string) => get<{ id: string; name: string; allowPublicLinks: boolean; role: OrgRole }>(`/api/orgs/${orgId}`),
  updateOrg: (orgId: string, b: { name?: string; allowPublicLinks?: boolean }) => patch(`/api/orgs/${orgId}`, b),
  members: (orgId: string) => get<Member[]>(`/api/orgs/${orgId}/members`),
  memberAccess: (orgId: string, userId: string) => get<AccessOverview>(`/api/orgs/${orgId}/members/${userId}/access`),
  addMember: (orgId: string, b: { email: string; name: string; role: OrgRole; password?: string; expiresDays?: number }) => post(`/api/orgs/${orgId}/members`, b),
  updateMember: (orgId: string, userId: string, b: { role?: OrgRole; disabled?: boolean; password?: string; name?: string; expiresDays?: number | null }) => patch(`/api/orgs/${orgId}/members/${userId}`, b),
  policy: (orgId: string) => get<OrgPolicy>(`/api/orgs/${orgId}/policy`),
  updatePolicy: (orgId: string, b: Partial<OrgPolicy>) => patch<OrgPolicy>(`/api/orgs/${orgId}/policy`, b),
  scim: (orgId: string) => get<ScimInfo>(`/api/orgs/${orgId}/scim`),
  createScimToken: (orgId: string, name: string) => post<{ id: string; name: string; token: string; prefix: string }>(`/api/orgs/${orgId}/scim/tokens`, { name }),
  revokeScimToken: (orgId: string, id: string) => del(`/api/orgs/${orgId}/scim/tokens/${id}`),
  seats: (orgId: string, inactiveDays = 90) => get<SeatReport>(`/api/orgs/${orgId}/seats?inactiveDays=${inactiveDays}`),
  orgAi: (orgId: string) => get<OrgAiSettings & { serverModel: string | null; orgProviders: boolean; keyEncrypted: boolean }>(`/api/orgs/${orgId}/ai`),
  updateOrgAi: (orgId: string, b: { disabled?: boolean; provider?: { baseUrl: string; model: string; apiKey?: string } | null; monthlyTokens?: number | null; userMonthlyTokens?: number | null }) => put<OrgAiSettings>(`/api/orgs/${orgId}/ai`, b),
  aiUsage: (orgId: string, month?: string) => get<AiUsageReport>(`/api/orgs/${orgId}/ai/usage${month ? `?month=${month}` : ""}`),
  storage: (orgId: string, fresh = false) => get<StorageReport>(`/api/orgs/${orgId}/storage${fresh ? "?fresh=1" : ""}`),
  removeMember: (orgId: string, userId: string) => del(`/api/orgs/${orgId}/members/${userId}`),
  teams: (orgId: string) => get<Team[]>(`/api/orgs/${orgId}/teams`),
  createTeam: (orgId: string, b: { name: string; idpGroup?: string | null; members?: string[] }) => post<{ id: string }>(`/api/orgs/${orgId}/teams`, b),
  updateTeam: (id: string, b: { name?: string; idpGroup?: string | null; members?: string[] }) => patch(`/api/teams/${id}`, b),
  deleteTeam: (id: string) => del(`/api/teams/${id}`),
  audit: (orgId: string, f: AuditFilter = {}) => get<AuditEntry[]>(`/api/orgs/${orgId}/audit?${auditQuery({ ...f, limit: 200 })}`),
  auditExportUrl: (orgId: string, format: "csv" | "jsonl", f: AuditFilter = {}) => `/api/orgs/${orgId}/audit?${auditQuery({ ...f, format })}`,

  // Projekte
  projects: (orgId: string) => get<Project[]>(`/api/orgs/${orgId}/projects`),
  project: (id: string) => get<Project>(`/api/projects/${id}`),
  createProject: (orgId: string, b: { name: string; description?: string; defaultRole: Role | null }) => post<{ id: string }>(`/api/orgs/${orgId}/projects`, b),
  updateProject: (id: string, b: { name?: string; description?: string; defaultRole?: Role | null; protected?: boolean; libraryPublish?: LibraryPublishMode; protectMain?: boolean }) => patch(`/api/projects/${id}`, b),
  projectRepo: (id: string) => get<{ repo: RepoConfig | null }>(`/api/projects/${id}/repo`),
  setProjectRepo: (id: string, b: { provider: string; url: string; repo: string; branch?: string; root?: string; token?: string | null }) => put<{ repo: RepoConfig }>(`/api/projects/${id}/repo`, b),
  removeProjectRepo: (id: string) => del(`/api/projects/${id}/repo`),
  syncProjectRepo: (id: string) => post<{ files: number; mentions: number; done: number }>(`/api/projects/${id}/repo/sync`, {}),
  repoLinks: (fileId: string) => get<RepoLinkCheck[]>(`/api/files/${fileId}/repo/links`),
  repoMentions: (fileId: string, nodeId?: string) => get<RepoMention[]>(`/api/files/${fileId}/repo/mentions${nodeId ? `?nodeId=${encodeURIComponent(nodeId)}` : ""}`),
  explainProjectAccess: (id: string, user?: string) => get<AccessExplanation>(`/api/projects/${id}/access/explain${user ? `?user=${encodeURIComponent(user)}` : ""}`),
  explainFileAccess: (id: string, user?: string) => get<AccessExplanation>(`/api/files/${id}/access/explain${user ? `?user=${encodeURIComponent(user)}` : ""}`),
  /** in den Papierkorb (samt Dateien); confirmName muss dem Namen entsprechen, inUse bestätigt verwendete Bibliotheken */
  deleteProject: (id: string, confirmName: string, inUse = false) => request<Trashed & { files: number }>("DELETE", `/api/projects/${id}?confirmName=${encodeURIComponent(confirmName)}${inUse ? "&inUse=1" : ""}`),
  restoreProject: (id: string) => post<{ id: string; name: string }>(`/api/projects/${id}/restore`),
  purgeProject: (id: string) => del(`/api/projects/${id}/purge`),
  trash: (orgId: string) => get<TrashInfo>(`/api/orgs/${orgId}/trash`),
  /** Papierkorb eines Projekts (Welle 11.2) */
  projectTrash: (projectId: string) => get<TrashInfo>(`/api/projects/${projectId}/trash`),
  /** Favorit setzen bzw. entfernen (Welle 11.2) */
  setFavorite: (id: string, on: boolean) => (on ? put<{ favorite: boolean }>(`/api/files/${id}/favorite`, {}) : request<{ favorite: boolean }>("DELETE", `/api/files/${id}/favorite`)),
  /** eigene Entwürfe der Organisation (legt sie beim ersten Mal an) */
  drafts: (orgId: string) => post<{ id: string }>(`/api/orgs/${orgId}/drafts`),
  /** Datei duplizieren; ohne Projekt: dasselbe (mit Schreibrecht) oder die eigenen Entwürfe */
  duplicateFile: (id: string, b: { projectId?: string; name?: string } = {}) => post<FileMeta>(`/api/files/${id}/duplicate`, b),
  grants: (id: string) => get<Grant[]>(`/api/projects/${id}/grants`),
  setGrants: (id: string, grants: { subjectType: "user" | "team"; subjectId: string; role: Role }[]) => put(`/api/projects/${id}/grants`, { grants }),

  // Dateien
  listFiles: (projectId?: string) => get<FileMeta[]>(`/api/files${projectId ? `?projectId=${projectId}` : ""}`),
  favoriteFiles: () => get<FileMeta[]>("/api/files?favorites=1"),
  sharedWithMe: () => get<{ items: SharedItem[] }>("/api/shared-with-me"),
  getFile: (id: string) => get<FileMeta>(`/api/files/${id}`),
  updateFile: (id: string, b: { name?: string; projectId?: string; viewerExport?: boolean; restricted?: boolean; orgRole?: FileGrantRole | null; protected?: boolean; cover?: { pageId: string; nodeId?: string } | null }) => patch<FileMeta>(`/api/files/${id}`, b),
  /** neue, leere Datei im Projekt */
  newFile: (projectId: string, name?: string) => post<FileMeta>(`/api/projects/${projectId}/files/new`, { name: name ?? "Unbenannt" }),
  /** in den Papierkorb; inUse bestätigt das Löschen einer verwendeten Bibliothek */
  deleteFile: (id: string, inUse = false) => request<Trashed>("DELETE", `/api/files/${id}${inUse ? "?inUse=1" : ""}`),
  restoreFile: (id: string) => post<{ id: string; name: string; projectId: string }>(`/api/files/${id}/restore`),
  purgeFile: (id: string) => del(`/api/files/${id}/purge`),
  /** Vorlagen: App-Starter, Muster, Plattformen, Geräte */
  templates: () => get<TemplateCatalog>("/api/templates"),
  /** eigene Vorlagen und Vorlagen der Organisation (Welle 11.4) */
  fileTemplates: () => get<FileTemplate[]>("/api/templates/files"),
  setTemplate: (fileId: string, scope: "user" | "org", description = "") => put<{ scope: string }>(`/api/files/${fileId}/template`, { scope, description }),
  removeTemplate: (fileId: string) => del(`/api/files/${fileId}/template`),
  newFileFromFileTemplate: (projectId: string, fileId: string, name?: string) => post<FileMeta>(`/api/projects/${projectId}/files/from-template`, { fileId, ...(name ? { name } : {}) }),
  templateThumbUrl: (fileId: string, version: number) => `/api/templates/files/${fileId}/thumbnail.png?v=${version}`,
  /** neue Datei aus einem App-Starter */
  newFileFromTemplate: (projectId: string, template: string, name?: string) => post<FileMeta>(`/api/projects/${projectId}/files/template`, { template, ...(name ? { name } : {}) }),
  /** Befehle für einen Muster-Bildschirm (angewendet wird im Editor) */
  patternOps: (fileId: string, b: { pattern: string; platform: string; pageId: string; x?: number; y?: number }) => post<{ ops: Op[]; screen: string }>(`/api/files/${fileId}/patterns`, { ...b, opsOnly: true }),
  exportUrl: (id: string) => `/api/files/${id}/export`,
  figmaExportUrl: (id: string, page?: string) => `/api/files/${id}/export/figma${page ? `?page=${encodeURIComponent(page)}` : ""}`,
  docsUrl: (id: string, format?: "zip") => `/api/files/${id}/docs${format ? `?format=${format}` : ""}`,
  nodeImageUrl: (id: string, nodeId: string, scale = 1) => `/api/files/${id}/render.png?node=${encodeURIComponent(nodeId)}&scale=${scale}`,
  tokensUrl: (id: string, format: TokenFormat, breakpoints: "media" | "container" = "media") => `/api/files/${id}/tokens?format=${format}${breakpoints === "container" ? "&breakpoints=container" : ""}`,
  async designTokens(id: string, format: TokenFormat, breakpoints: "media" | "container" = "media"): Promise<string> {
    const r = await fetch(`/api/files/${id}/tokens?format=${format}${breakpoints === "container" ? "&breakpoints=container" : ""}`, { credentials: "same-origin" });
    if (!r.ok) throw new Error(`Export fehlgeschlagen (${r.status})`);
    return r.text();
  },
  a11y: (id: string) => get<A11yItem[]>(`/api/files/${id}/a11y`),
  setA11y: (id: string, address: string, annotation: A11yAnnotation | null) => put<A11yItem | null>(`/api/files/${id}/a11y`, { address, annotation }),
  a11ySuggest: (id: string, nodeId: string, ai = false) => post<{ suggestions: A11ySuggestion[]; model: string | null }>(`/api/files/${id}/a11y/suggest`, { nodeId, ai }),
  a11yReportUrl: (id: string, page?: string) => `/api/files/${id}/a11y-report${page ? `?page=${encodeURIComponent(page)}` : ""}`,
  annotations: (id: string) => get<Annotation[]>(`/api/files/${id}/annotations`),
  addAnnotation: (id: string, body: { address: string; text?: string; properties?: string[]; measureTo?: string; category?: string | null }) => post<Annotation>(`/api/files/${id}/annotations`, body),
  updateAnnotation: (id: string, body: { text?: string; properties?: string[]; category?: string | null }) => patch<Annotation>(`/api/annotations/${id}`, body),
  deleteAnnotation: (id: string) => del(`/api/annotations/${id}`),
  tokenInfo: (id: string) => get<{ count: number; warnings: string[] }>(`/api/files/${id}/tokens/warnings`),
  fonts: (orgId: string) => get<FontEntry[]>(`/api/orgs/${orgId}/fonts`),
  fontBytes: async (orgId: string, id: string) => {
    const r = await fetch(`/api/orgs/${orgId}/fonts/${id}`, { credentials: "same-origin" });
    if (!r.ok) throw new Error(`Schrift ${id} nicht ladbar (${r.status})`);
    return r.arrayBuffer();
  },
  uploadFonts: (orgId: string, files: File[]) => {
    const form = new FormData();
    for (const f of files) form.append("file", f, f.name);
    return request<FontEntry[]>("POST", `/api/orgs/${orgId}/fonts`, form);
  },
  deleteFont: (orgId: string, id: string) => del(`/api/orgs/${orgId}/fonts/${id}`),
  plugins: (orgId: string) => get<OrgPlugin[]>(`/api/orgs/${orgId}/plugins`),
  pluginCode: (orgId: string, id: string) => get<string>(`/api/orgs/${orgId}/plugins/${id}/code`),
  installPlugin: (orgId: string, manifest: PluginManifest, code: string) => post<OrgPlugin>(`/api/orgs/${orgId}/plugins`, { manifest, code }),
  removePlugin: (orgId: string, id: string) => del(`/api/orgs/${orgId}/plugins/${id}`),
  fileFonts: (fileId: string) => get<FontReport>(`/api/files/${fileId}/fonts`),
  /** Bericht des letzten Imports (Figma, Sketch, Penpot); leer (`{}`) bei Dateien aus Moqli */
  importReport: (fileId: string) => get<unknown>(`/api/files/${fileId}/report`),
  googleFont: (orgId: string, family: string) => post<FontEntry[]>(`/api/orgs/${orgId}/fonts/google`, { family }),
  upload: (projectId: string, files: File[], onProgress?: (p: UploadProgress) => void) => {
    const form = new FormData();
    for (const f of files) form.append("file", f, f.name);
    return sendForm<FileMeta[]>(`/api/projects/${projectId}/files`, form, onProgress);
  },
  // Immer beim Server nachfragen (ETag je Version): neue Versionen kommen sofort an
  document: (id: string) => loadDoc({ method: "GET", url: `/api/files/${id}/document?packed=1`, cache: "no-cache" }),
  /**
   * Seitenpaket (ADR 0006, docs/19): Kopf plus Seiten samt Abhängigkeitshülle; mit `nodes` zusätzlich diese Teilbäume
   * (POST). Ohne Seiten und Knoten nur der Kopf.
   */
  package: (id: string, req: { pages?: string[]; nodes?: string[] }) => (req.nodes?.length
    ? loadDoc({ method: "POST", url: `/api/files/${id}/package`, body: { pages: req.pages ?? [], nodes: req.nodes, packed: true } })
    : loadDoc({ method: "GET", url: `/api/files/${id}/package?${new URLSearchParams({ ...(req.pages?.length ? { pages: req.pages.join(",") } : {}), packed: "1" })}`, cache: "no-cache" })
  ) as Promise<PartialDocument>,
  /**
   * Seite im Live-Stand als einfache Objekte (seitenweises Bearbeiten, angesehene Seite ohne Seiten-Y.Doc, Strang W),
   * über den Lade-Worker; undefined, wenn der Server das noch nicht kennt
   */
  liveView: (id: string, pageId: string) => loadDoc({ method: "GET", url: `/api/files/${id}/live/view/${encodeURIComponent(pageId)}`, cache: "no-store" })
    // `seq` (Nummer des letzten enthaltenen Knoten-Updates, Strang AH) mitgeben – sonst gälte jede Ansicht als Stand 0 (Review 28.11.)
    .then((d) => ({ nodes: d.nodes, paths: d.paths, ...(typeof (d as { seq?: unknown }).seq === "number" ? { seq: (d as unknown as { seq: number }).seq } : {}) }), (e: unknown) => { if (isMissingEndpoint(e)) return undefined; throw e; }),
  /** Seitenpaket aus einer gespeicherten Version (Versionsansicht großer Dateien) */
  versionPackage: (id: string, version: number, req: { pages?: string[]; nodes?: string[] }) => (req.nodes?.length
    ? loadDoc({ method: "POST", url: `/api/files/${id}/versions/${version}/package`, body: { pages: req.pages ?? [], nodes: req.nodes, packed: true } })
    : loadDoc({ method: "GET", url: `/api/files/${id}/versions/${version}/package?${new URLSearchParams({ ...(req.pages?.length ? { pages: req.pages.join(",") } : {}), packed: "1" })}` })
  ) as Promise<PartialDocument>,
  /** Dateiweite Abfragen (seitenweise geöffnete große Dateien): ganze Datei, gespeicherter Stand */
  fileIndex: {
    components: (id: string) => request<ComponentIndex>("GET", `/api/files/${id}/index/components`, undefined, "no-cache"),
    previewUrl: (id: string, nodeId: string, version: number) => `/api/files/${id}/index/components/${encodeURIComponent(nodeId)}/preview.png?v=${version}`,
    instances: (id: string, componentId: string) => request<InstanceList>("GET", `/api/files/${id}/index/instances/${encodeURIComponent(componentId)}`, undefined, "no-cache"),
    libraries: (id: string) => request<LibraryUseIndex>("GET", `/api/files/${id}/index/libraries`, undefined, "no-cache"),
    texts: (id: string) => request<{ version: number; texts: SourceText[] }>("GET", `/api/files/${id}/index/texts`, undefined, "no-cache"),
    search: (id: string, o: FindOptions) => request<FileSearchResult>("GET", `/api/files/${id}/index/search?${new URLSearchParams({ q: o.query, target: o.target, ...(o.caseSensitive ? { case: "1" } : {}), ...(o.wholeWord ? { word: "1" } : {}), ...(o.regex ? { regex: "1" } : {}) })}`),
    lint: (id: string) => request<FileLintResult>("GET", `/api/files/${id}/index/lint`),
    exports: (id: string) => request<ExportIndex>("GET", `/api/files/${id}/index/exports`, undefined, "no-cache"),
    devAssets: (id: string) => request<DevAssetIndex>("GET", `/api/files/${id}/index/devassets`, undefined, "no-cache"),
    /** `live`: beim seitenweisen Bearbeiten aus dem Live-Stand (auch ungespeicherte Änderungen) */
    frames: (id: string, live = false) => request<FrameIndex>("GET", `/api/files/${id}/index/frames${live ? "?live=1" : ""}`, undefined, "no-cache"),
    patterns: (id: string, live = false) => request<PatternIndex>("GET", `/api/files/${id}/index/patterns${live ? "?live=1" : ""}`, undefined, "no-cache"),
  },
  /** Suchen und Ersetzen über alle Seiten des Live-Stands (seitenweises Bearbeiten großer Dateien, Strang M) */
  liveFind: (id: string, o: FindOptions, skip: string[] = []) => post<FileSearchResult>(`/api/files/${id}/live/find`, { ...o, skip }),
  liveReplace: (id: string, o: FindOptions, replacement: string) => post<LiveReplaceResult>(`/api/files/${id}/live/replace`, { ...o, replacement }),
  liveReplaceUndo: (id: string, opId: string) => post<LiveReplaceResult>(`/api/files/${id}/live/replace/undo`, { opId }),
  /** Gebundene Werte auf den nicht geladenen Seiten nachziehen (Strang Q); `skip` = geladene Seiten */
  /** gebundene Werte nicht geladener Seiten nachziehen: nur an geänderte Variablen gebundene (Strang Y) bzw. `all` */
  liveBindings: (id: string, skip: string[], changed: { variables?: string[]; collections?: string[]; all?: boolean }) => post<LiveBindingsResult>(`/api/files/${id}/live/bindings`, { skip, ...changed }),

  // Roundtrip mit der Entwicklung
  versions: (id: string) => get<VersionInfo[]>(`/api/files/${id}/versions`),
  saveLiveVersion: (id: string, label?: string) => post<{ file: FileMeta; changes: ChangeSet; changed?: boolean }>(`/api/files/${id}/versions/live`, label ? { label } : {}),
  uploadVersion: (id: string, file: File, label?: string, onProgress?: (p: UploadProgress) => void) => {
    const form = new FormData();
    if (label) form.append("label", label);
    form.append("file", file, file.name);
    return sendForm<{ file: FileMeta; changes: ChangeSet }>(`/api/files/${id}/versions`, form, onProgress);
  },
  /** Bild einer Ebene in einer Version (für den Vergleich) */
  versionImageUrl: (id: string, version: number, nodeId: string, scale = 1) => `/api/files/${id}/versions/${version}/render.png?${new URLSearchParams({ node: nodeId, scale: String(scale) })}`,
  restoreVersion: (id: string, version: number) => post<{ file: FileMeta; changes: ChangeSet }>(`/api/files/${id}/versions/${version}/restore`),
  /** Versionsverlauf (Welle 13.1): Dokument einer Version schreibgeschützt, Bilder dazu, Umbenennen, „Als Kopie“ */
  versionDocument: (id: string, version: number) => loadDoc({ method: "GET", url: `/api/files/${id}/versions/${version}/document` }),
  /** Bilder einer Version (nur die übergebenen, z. B. die noch fehlenden) */
  versionImages: (id: string, version: number, assets: MoqliDocument["assets"]) => api.imagesFrom(`/api/files/${id}/versions/${version}`, { assets } as MoqliDocument),
  renameVersion: (id: string, version: number, label: string | null) => request<{ number: number; label: string | null }>("PATCH", `/api/files/${id}/versions/${version}`, { label }),
  copyVersion: (id: string, version: number, name?: string) => post<FileMeta>(`/api/files/${id}/versions/${version}/copy`, name ? { name } : {}),
  changes: (id: string, from?: number, to?: number) => get<ChangeSet>(`/api/files/${id}/changes?${new URLSearchParams({ ...(from ? { from: String(from) } : {}), ...(to ? { to: String(to) } : {}) })}`),
  proposals: (id: string) => get<Proposal[]>(`/api/files/${id}/changesets`),
  proposalPreview: (id: string, cs: string) => get<{ changeSet: Proposal; error: string | null; plan: ProposalPlan | null }>(`/api/files/${id}/changesets/${cs}/preview`),
  applyProposal: (id: string, cs: string) => post<Proposal>(`/api/files/${id}/changesets/${cs}/apply`),
  aiStatus: (fileId?: string) => get<{ enabled: boolean; model: string | null; disabled?: boolean }>(`/api/ai${fileId ? `?file=${fileId}` : ""}`),
  aiRun: (id: string, b: AiRunBody) => post<AiRunResult>(`/api/files/${id}/ai`, b),
  /** Chat je Code-Ebene (Welle 10.4): Status und Auftrag (Antwort mit Codevorschlag; gespeichert wird im Editor) */
  codeChatStatus: (id: string) => get<CodeChatStatus>(`/api/files/${id}/code-chat`),
  codeChat: (id: string, b: { nodeId: string; prompt: string; history?: { role: "user" | "assistant"; content: string }[] }) => post<CodeChatResult>(`/api/files/${id}/code-chat`, b),
  /** wie aiRun, aber als Strom: Antworttext live über onDelta; abbrechen mit signal */
  agents: (fileId: string) => get<Agent[]>(`/api/files/${fileId}/agents`),
  createAgent: (fileId: string, a: AgentInput) => post<Agent>("/api/agents", { fileId, ...a }),
  updateAgent: (id: string, a: Partial<AgentInput>) => patch<Agent>(`/api/agents/${id}`, a),
  deleteAgent: (id: string) => del(`/api/agents/${id}`),
  agentRuns: (id: string) => get<AgentRun[]>(`/api/agents/${id}/runs`),
  aiStream: (id: string, b: AiRunBody, on: { onDelta(text: string): void; onStatus?(text: string): void; signal?: AbortSignal }) => aiStream(id, b, on),
  discardProposal: (id: string, cs: string, reason?: string) => post<Proposal>(`/api/files/${id}/changesets/${cs}/discard`, reason ? { reason } : {}),
  devItems: (id: string) => get<DevItem[]>(`/api/files/${id}/dev`),
  /** Code-Links je Komponenten-ID (eigene und aus Bibliotheken) für die Code-Erzeugung */
  codeLinks: (id: string) => get<Record<string, NonNullable<DevItem["code"]>>>(`/api/files/${id}/code-links`),
  fileDesignRules: (id: string) => get<DesignRulesView & { lint: LintConfig }>(`/api/files/${id}/design-rules`),
  projectCoverage: (id: string) => get<ProjectCoverage>(`/api/projects/${id}/coverage`),
  projectDesignRules: (id: string) => get<DesignRulesView>(`/api/projects/${id}/design-rules`),
  setProjectDesignRules: (id: string, rules: DesignRules) => put<DesignRulesView>(`/api/projects/${id}/design-rules`, rules),
  orgDesignRules: (id: string) => get<DesignRulesView>(`/api/orgs/${id}/design-rules`),
  setOrgDesignRules: (id: string, rules: DesignRules) => put<DesignRulesView>(`/api/orgs/${id}/design-rules`, rules),
  connectCode: (id: string, b: { components: unknown[]; repo?: string; dryRun?: boolean }) => post<CodeConnectReport>(`/api/files/${id}/code-components`, b),
  setDev: (id: string, nodeId: string, b: { status?: DevStatus | null; code?: CodeLink | null; note?: string | null }) => put<DevItem | null>(`/api/files/${id}/dev/${encodeURIComponent(nodeId)}`, b),
  webhooks: (projectId: string) => get<Webhook[]>(`/api/projects/${projectId}/webhooks`),
  orgIntegrations: (orgId: string) => get<Integration[]>(`/api/orgs/${orgId}/integrations`),
  setIntegration: (orgId: string, id: string, enabled: boolean) => put<Integration[]>(`/api/orgs/${orgId}/integrations/${encodeURIComponent(id)}`, { enabled }),
  codeTargets: (fileId: string) => get<CodeTarget[]>(`/api/files/${fileId}/code-targets`),
  projectIntegrations: (projectId: string) => get<Integration[]>(`/api/projects/${projectId}/integrations`),
  createWebhook: (projectId: string, b: { url: string; format: WebhookFormat; events?: string[]; token?: string; config?: TrackerConfig }) => post<{ id: string; secret?: string }>(`/api/projects/${projectId}/webhooks`, b),
  updateWebhook: (id: string, b: { active?: boolean; config?: Record<string, string> }) => patch(`/api/webhooks/${id}`, b),
  deleteWebhook: (id: string) => del(`/api/webhooks/${id}`),
  /** Zustellungen (Welle 15.4): Test senden, letzte 20, erneut senden */
  webhookDeliveries: (id: string) => get<WebhookDelivery[]>(`/api/webhooks/${id}/deliveries`),
  testWebhook: (id: string) => post<WebhookDelivery>(`/api/webhooks/${id}/test`, {}),
  redeliverWebhook: (id: string, delivery: string) => post<WebhookDelivery>(`/api/webhooks/${id}/deliveries/${delivery}/redeliver`, {}),
  /** rev (z. B. Version und Vorschau-Wahl) umgeht den Browser-Cache, wenn sich das Bild geändert hat */
  thumbnailUrl: (id: string, rev?: string | number) => `/api/files/${id}/thumbnail.png${rev !== undefined ? `?r=${encodeURIComponent(String(rev))}` : ""}`,
  links: (fileId: string) => get<ShareLink[]>(`/api/files/${fileId}/links`),
  fileGrants: (fileId: string) => get<FileAccess>(`/api/files/${fileId}/grants`),
  inviteToFile: (fileId: string, email: string, role: FileGrantRole) => post<{ userId: string; invited: boolean }>(`/api/files/${fileId}/invite`, { email, role }),
  myAccessRequest: (fileId: string) => get<{ status: "open" | "approved" | "declined"; role: FileGrantRole; createdAt: string } | null>(`/api/files/${fileId}/access-request`),
  requestAccess: (fileId: string, role: FileGrantRole, message: string) => post<{ ok: true }>(`/api/files/${fileId}/access-requests`, { role, message }),
  decideAccessRequest: (fileId: string, requestId: string, decision: "approve" | "decline", role?: FileGrantRole) =>
    post<{ ok: true }>(`/api/files/${fileId}/access-requests/${requestId}`, { decision, ...(role ? { role } : {}) }),
  setFileGrants: (fileId: string, grants: Pick<FileGrant, "subjectType" | "subjectId" | "role">[]) => put(`/api/files/${fileId}/grants`, { grants }),
  createLink: (fileId: string, role: "viewer" | "commenter", expiresDays?: number, password?: string) => post<{ id: string; url: string }>(`/api/files/${fileId}/links`, { role, ...(expiresDays ? { expiresDays } : {}), ...(password ? { password } : {}) }),
  revokeLink: (id: string) => del(`/api/links/${id}`),
  openShare: (token: string, password?: string, embed?: boolean) => post<{ fileId: string; role: string }>(`/api/share/${token}`, { ...(password ? { password } : {}), ...(embed ? { embed } : {}) }),

  // Kommentare und Präsenz
  comments: (fileId: string) => get<Comment[]>(`/api/files/${fileId}/comments`),
  reviews: (fileId: string) => get<Review[]>(`/api/files/${fileId}/reviews`),
  requestReview: (fileId: string, b: { nodeId?: string; title: string; description?: string; reviewers: string[]; dueAt?: string }) => post<Review>(`/api/files/${fileId}/reviews`, b),
  decideReview: (id: string, decision: "approved" | "changes_requested", comment?: string) => post<Review>(`/api/reviews/${id}/decision`, { decision, ...(comment ? { comment } : {}) }),
  cancelReview: (id: string) => post<Review>(`/api/reviews/${id}/cancel`, {}),
  myReviews: () => get<MyReview[]>("/api/me/reviews"),
  people: (fileId: string) => get<{ id: string; name: string; email: string }[]>(`/api/files/${fileId}/people`),
  addComment: (fileId: string, b: { body: string; attachments?: string[]; threadId?: string; pageId?: string; nodeAddress?: string; x?: number; y?: number; offsetX?: number; offsetY?: number; mentions?: string[] }) => post<Comment>(`/api/files/${fileId}/comments`, b),
  updateComment: (id: string, b: { body?: string; resolved?: boolean }) => patch<Comment>(`/api/comments/${id}`, b),
  deleteComment: (id: string) => del(`/api/comments/${id}`),
  commentReads: (fileId: string) => request<CommentReads>("GET", `/api/files/${fileId}/comment-reads`, undefined, "no-store"),
  markCommentsRead: (fileId: string, b: { threadIds?: string[]; all?: boolean }) => post<{ reads: Record<string, string> }>(`/api/files/${fileId}/comment-reads`, b),
  /** Anhang hochladen (noch ohne Kommentar; beim Absenden über `attachments` zuordnen) */
  async uploadCommentAttachment(fileId: string, file: Blob, name: string): Promise<CommentAttachment> {
    const res = await fetch(`/api/files/${fileId}/comment-attachments?name=${encodeURIComponent(name)}`, { method: "POST", body: file, headers: { "content-type": file.type || "application/octet-stream" } });
    const data = (await res.json().catch(() => ({}))) as CommentAttachment & { error?: string };
    if (!res.ok) throw new ApiError(res.status, res.status === 413 ? "Anhang zu groß (höchstens 10 MB)" : data.error ?? `${res.status} ${res.statusText}`);
    return data;
  },
  discardCommentAttachment: (id: string) => del(`/api/comment-attachments/${id}`),
  commentAttachmentUrl: (id: string, download = false) => `/api/comment-attachments/${id}${download ? "?download=1" : ""}`,
  presence: (fileId: string, b: { clientId: string; pageId?: string; selection?: string; following?: string; spotlight?: boolean; mirror?: boolean }) => post(`/api/files/${fileId}/presence`, b),
  handoff: (fileId: string, b: { clientId: string; fileId: string; pageId?: string; nodeId?: string; next: string; spotlight?: boolean }) => post(`/api/files/${fileId}/handoff`, b),
  view: (fileId: string, b: { clientId: string; pageId: string; x: number; y: number; w: number; h: number }) => post(`/api/files/${fileId}/view`, b),
  cursor: (fileId: string, b: { clientId: string; pageId?: string; x?: number; y?: number; chat?: string }) => post(`/api/files/${fileId}/cursor`, b),

  /** Abfrage wie über REST /api/q/<name> und MCP */
  query: <T>(name: string, input: Record<string, unknown>) => post<T>(`/api/q/${name}`, input),

  /** Lädt alle Bilder eines Dokuments (parallel, begrenzt). */
  // Usability-Tests (Team)
  usabilityTests: (fileId: string) => get<UsabilityTest[]>(`/api/files/${fileId}/usability-tests`),
  createUsabilityTest: (fileId: string, body: { title: string; intro?: string; tasks: Omit<UsabilityTask, "id">[]; status?: UsabilityStatus }) => post<UsabilityTest>(`/api/files/${fileId}/usability-tests`, body),
  updateUsabilityTest: (id: string, body: Partial<{ title: string; intro: string; tasks: (Omit<UsabilityTask, "id"> & { id?: string })[]; status: UsabilityStatus }>) => patch<UsabilityTest>(`/api/usability-tests/${id}`, body),
  deleteUsabilityTest: (id: string) => del(`/api/usability-tests/${id}`),
  rotateUsabilityToken: (id: string) => post<UsabilityTest>(`/api/usability-tests/${id}/token`),
  usabilityResults: (id: string) => get<UsabilityResults>(`/api/usability-tests/${id}/results`),
  // Usability-Tests (öffentlich über den Testlink)
  publicTest: (token: string) => get<PublicUsabilityTest>(`/api/ut/${token}`),
  publicTestDocument: (token: string) => loadDoc({ method: "GET", url: `/api/ut/${token}/document?packed=1`, cache: "no-cache" }),
  startTestSession: (token: string, body: { participant?: string; viewport?: { w: number; h: number } }) => post<{ id: string }>(`/api/ut/${token}/sessions`, body),
  submitTestResult: (token: string, sid: string, r: UsabilityResult) => post<{ ok: true }>(`/api/ut/${token}/sessions/${sid}/results`, r),
  finishTestSession: (token: string, sid: string) => post<{ ok: true }>(`/api/ut/${token}/sessions/${sid}/finish`),

  images(id: string, doc: MoqliDocument, onProgress?: (done: number, total: number) => void): Promise<Map<string, Uint8Array>> {
    return api.imagesFrom(`/api/files/${id}`, doc, onProgress);
  },
  /** Bilder eines Dokuments laden (base: /api/files/<id> oder /api/ut/<token>) */
  async imagesFrom(base: string, doc: MoqliDocument, onProgress?: (done: number, total: number) => void): Promise<Map<string, Uint8Array>> {
    // Videos und Lottie lädt erst der Player (MediaPlayer), nicht als Bild
    const hashes = Object.keys(doc.assets).filter((h) => !isMotionMime(doc.assets[h]?.mime));
    const out = new Map<string, Uint8Array>();
    let next = 0, done = 0;
    const worker = async () => {
      while (next < hashes.length) {
        const h = hashes[next++]!;
        // Wartezeitmessung (Strang AH): Bilder zählen für den Hinweis „wartet auf eine freie Verbindung“
        const bytes = await watchedBytes(`${base}/assets/${h}`);
        if (bytes) out.set(h, bytes);
        onProgress?.(++done, hashes.length);
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    return out;
  },
};

export interface TemplateCatalog {
  starters: { id: string; name: string; description: string; platform: string; device?: string }[];
  patterns: { id: string; name: string; description: string }[];
  platforms: { id: string; name: string }[];
  devices: { id: string; name: string; group: string; platform: string; width: number; height: number }[];
}
