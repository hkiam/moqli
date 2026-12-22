/**
 * Schnittstelle für Integrations-Plugins (docs/15). Eingebaute und externe Plugins (MOQLI_PLUGIN_DIR) erfüllen dieselbe
 * Form; ein externes Plugin ist ein ES-Modul mit `export default { api: 1, id, name, … }`.
 *
 * Fähigkeiten:
 *  - issues:  Ticketadressen erkennen, Tickets zu Anforderungen anlegen und ihren Stand abfragen
 *  - reviews: je Freigabe ein Ticket anlegen und mit Entscheidungen fortschreiben
 *  - notify:  Ereignisse als Nachricht zustellen (der Kern übernimmt Versand, Prüfung des Ziels und Wiederholungen)
 *  - repository: Code-Repository eines Projekts (Code-Links prüfen, Quelltext lesen, MRs am Frame, Tokens-MR, Tags)
 *  - codeExport: Code-Ziel für generate_code und den Prüfen-Tab (z. B. Fluent UI 2, eigenes Designsystem)
 *  - tests:   Testfälle zu Anforderungen anlegen (mit Bild des Frames), verknüpfen, Ergebnis abfragen und per Webhook empfangen
 */
import type { MoqliDocument, ResolvedNode } from "@moqli/model";

/** Ereignisse, die Moqli meldet */
export type IntegrationEvent = "version.created" | "dev_status.changed" | "code.linked" | "comment.created" | "review.requested" | "review.decided" | "review.cancelled";

export interface EventPayload {
  id: string; event: IntegrationEvent; at: string;
  project: { id: string; name: string };
  file?: { id: string; name: string; version: number; url: string };
  data: unknown;
}

/** Eine eingerichtete Verbindung eines Projekts */
export interface Connection {
  id: string;
  /** Plugin-ID */
  plugin: string;
  url: string;
  /** Token bzw. Schlüssel (nur auf dem Server) */
  secret: string;
  config: Record<string, string | undefined>;
}

export interface IssueLink {
  /** Plugin-ID des Systems */
  system: string; key: string; url: string;
  title?: string; state?: string; closed?: boolean; syncedAt?: string; error?: string;
}

/** Inhalt eines neuen Tickets aus einer Anforderung, in mehreren Schreibweisen */
export interface NewIssue { title: string; markdown: string; html: string; plain: string[]; criteria: string[]; link: string }

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Textbausteine für Freigaben, damit alle Systeme gleich formulieren */
export interface ReviewTexts {
  /** Titel der Freigabe */
  title(p: EventPayload): string;
  /** Beschreibung als Zeilen (Anfrage, Beschreibung, Prüfende, Frist) */
  lines(p: EventPayload): string[];
  /** Entscheidung bzw. Rückzug als Satz */
  decision(p: EventPayload): string;
  /** Link zur Freigabe in Moqli */
  url(p: EventPayload): string;
  /** Stand der Freigabe: open, approved, changes_requested, cancelled */
  status(p: EventPayload): string;
  /** Frist als YYYY-MM-DD oder undefined */
  due(p: EventPayload): string | undefined;
}

/** Was ein Plugin vom Kern bekommt */
export interface PluginContext {
  /** fetch mit Prüfung des Ziels (keine internen Netze), ohne Weiterleitungen, mit Zeitlimit */
  fetch: Fetch;
  review: ReviewTexts;
  /** wirft mit Systemname und gekürzter Antwort, wenn die Antwort kein Erfolg ist; liefert sonst JSON (oder {}) */
  json(res: Response, what: string): Promise<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export interface ConnectionField {
  key: string;
  label: string;
  placeholder?: string;
  hint?: string;
  required?: boolean;
  /** regulärer Ausdruck (ohne Schrägstriche), gegen den der Wert geprüft wird */
  pattern?: string;
  /** Meldung, wenn das Muster nicht passt */
  patternMessage?: string;
  /** secret: wird gespeichert, aber nie wieder angezeigt (z. B. Signaturgeheimnis eines eingehenden Webhooks) */
  type?: "text" | "email" | "secret";
}

export interface ConnectionSchema {
  /** Beschriftung, Platzhalter und Hinweis der Adresse */
  url: { label?: string; placeholder: string; hint?: string; pattern?: string; patternMessage?: string };
  /** Token: weglassen, wenn die Adresse die Berechtigung selbst trägt (z. B. Teams-Workflow) */
  token?: { label?: string; placeholder: string; hint?: string; required?: boolean };
  fields?: ConnectionField[];
  /** allgemeiner Hinweis unter dem Formular */
  hint?: string;
}

export interface IssueCapability {
  /** Ticketadresse erkennen; null, wenn sie nicht zu diesem System gehört */
  parseUrl(u: URL): { key: string; url: string } | null;
  /** passt die Verbindung zur Ticketadresse? (Standard: gleicher Rechner) */
  matches?(c: Connection, url: URL): boolean;
  create(ctx: PluginContext, c: Connection, issue: NewIssue): Promise<IssueLink>;
  fetch(ctx: PluginContext, c: Connection, link: IssueLink): Promise<IssueLink>;
}

export interface ReviewCapability {
  /** Ticket zur angeforderten Freigabe anlegen */
  create(ctx: PluginContext, c: Connection, p: EventPayload): Promise<{ key: string; url: string }>;
  /** Entscheidung oder Rückzug am Ticket vermerken (bei approved/cancelled abschließen) */
  update(ctx: PluginContext, c: Connection, key: string, p: EventPayload): Promise<void>;
}

export interface NotifyCapability {
  /** Nachricht für ein Ereignis: Rumpf und Kopfzeilen; der Kern sendet sie per POST an die Adresse der Verbindung */
  message(c: Connection, p: EventPayload): { body: unknown; headers?: Record<string, string> };
}

/** Repository-Verbindung eines Projekts (Token bereits entschlüsselt) */
export interface RepoConnection {
  /** Web-Adresse des Servers ohne Pfad, z. B. https://gitlab.example.org */
  url: string;
  /** Pfad des Repositorys, z. B. gruppe/projekt */
  repo: string;
  branch: string;
  token?: string;
}

/** MR/PR oder Commit, der Moqli-Links nennen kann */
export interface RepoChange { kind: "mr" | "commit"; ref: string; title: string; text: string; url: string; state: "opened" | "merged" | "closed" | "pushed" | string; author: string | null; pipeline?: string | null }

/** Fehler eines Repository-Aufrufs mit HTTP-Status (401/403: Rechte, 404: fehlt) */
export class RepoError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export interface RepositoryCapability {
  /** Beschriftungen des Formulars */
  form: { urlPlaceholder: string; repoPlaceholder: string; tokenPlaceholder: string; hint?: string };
  /** Verbindung prüfen; liefert den Standard-Branch. Wirft RepoError. */
  probe(ctx: PluginContext, c: RepoConnection): Promise<{ defaultBranch?: string }>;
  /** gibt es die Datei im Branch? */
  exists(ctx: PluginContext, c: RepoConnection, path: string): Promise<boolean>;
  /** Rohtext einer Datei (undefined: gibt es nicht) samt Kennung für Änderungen (z. B. GitHub-SHA) */
  read(ctx: PluginContext, c: RepoConnection, path: string, ref: string): Promise<{ text: string; sha?: string } | undefined>;
  /** Deep-Link auf eine Datei */
  webUrl(c: RepoConnection, path: string, ref: string, line?: number): string;
  /** Deep-Link auf einen Tag */
  tagUrl(c: RepoConnection, tag: string): string;
  /**
   * Eingehender Webhook: Signatur bzw. Geheimnis prüfen (wirft RepoError 401) und Änderungen herauslesen.
   * pipeline: Stand der Pipeline eines MR (ohne neue Verweise).
   */
  hook?(secret: string, headers: (name: string) => string | undefined, raw: Buffer): { event: string; changes: RepoChange[]; pipeline?: { mr: string; status: string } };
  /** MRs/PRs suchen, die einen Text (Datei-ID) nennen */
  search?(ctx: PluginContext, c: RepoConnection, text: string): Promise<RepoChange[]>;
  /** neuer Branch vom Standard-Branch mit einer geänderten Datei und MR/PR darauf */
  proposeFile?(ctx: PluginContext, c: RepoConnection, f: { branch: string; path: string; content: string; previous?: { sha?: string } | undefined; message: string; title: string; description: string }): Promise<{ ref: string; url: string }>;
  /** Tag anlegen */
  createTag?(ctx: PluginContext, c: RepoConnection, t: { name: string; ref: string; message?: string | undefined }): Promise<{ sha: string | null }>;
}

/** Ergebnis eines Testfalls, auf vier Werte vereinheitlicht */
export type TestResult = "passed" | "failed" | "blocked" | "open";

export interface TestLink {
  /** Plugin-ID des Testmanagements */
  system: string; key: string; url: string;
  title?: string;
  /** letztes Ergebnis (vereinheitlicht) und wie das System es nennt */
  result?: TestResult; status?: string; executedAt?: string;
  syncedAt?: string; error?: string;
}

/** Inhalt eines neuen Testfalls: wie ein Ticket, dazu das Soll-Bild des Frames */
export interface NewTestCase extends NewIssue { image?: { name: string; png: Uint8Array } | undefined }

/** Ergebnis aus einem eingehenden Webhook */
export interface TestResultEvent { key: string; result: TestResult; status: string; at?: string | undefined }

export interface TestsCapability {
  /** Adresse eines Testfalls erkennen; null, wenn sie nicht zu diesem System gehört */
  parseUrl(u: URL): { key: string; url: string } | null;
  /** Testfall aus einer Anforderung anlegen (Abnahmekriterien als Schritte, Bild als Anhang) */
  create(ctx: PluginContext, c: Connection, t: NewTestCase): Promise<TestLink>;
  /** Titel und letztes Ergebnis abfragen */
  fetch(ctx: PluginContext, c: Connection, link: TestLink): Promise<TestLink>;
  /**
   * Eingehender Webhook (POST /api/hooks/tests/<Verbindung>): Signatur prüfen (wirft RepoError 401) und Ergebnisse
   * herauslesen; leer, wenn das Ereignis kein Ergebnis trägt.
   */
  hook?(c: Connection, headers: (name: string) => string | undefined, raw: Buffer): TestResultEvent[];
}

/** Eingaben für ein Code-Ziel */
export interface CodeExportInput {
  document: MoqliDocument;
  /** aufgelöster Teilbaum des Frames (Instanzen mit Overrides) */
  tree: ResolvedNode;
  /** Hinweise je Adresse: Annotationen und Anforderungen des Frames */
  notes: Record<string, string[]>;
  componentName?: string | undefined;
  /** Code-Links je Komponenten- oder Satz-ID (link_code, auch aus Bibliotheken): { component, path?, props? } – importieren statt ausschreiben */
  codeLinks: Record<string, { component?: string; path?: string; props?: import("@moqli/io-code").PropMap }>;
  /** Optionen, die das Ziel in `options` beschreibt */
  options: Record<string, string>;
}

/** Eingaben für ein ganzes Projekt aus einer Seite */
export interface CodeProjectInput {
  document: MoqliDocument;
  pageId: string;
  /** Bildschirm zum Start */
  start?: string | undefined;
  /** Projektname */
  name: string;
  codeLinks: CodeExportInput["codeLinks"];
  options: Record<string, string>;
}

export interface CodeExportCapability {
  /** Beschriftung im Prüfen-Tab, z. B. „Fluent UI“ */
  label: string;
  /** Sprache für die Anzeige (tsx, swift, kotlin …) */
  language: string;
  /** wählbare Optionen (Auswahllisten) */
  options?: { key: string; label: string; values: { value: string; label: string }[]; default: string }[];
  /**
   * Code für einen Frame. `io` ist @moqli/io-code (nodeToCss, variableCssName, componentInfo, generateFluent …), damit
   * externe Ziele auf denselben Bausteinen aufsetzen. Läuft auf dem Server; eingebaute Ziele laufen auch im Browser.
   */
  snippet(input: CodeExportInput, io: typeof import("@moqli/io-code")): { code: string; warnings?: string[] };
  /** optional: ganze Seite als lauffähiges Projekt (Pfad → Textinhalt), Download als ZIP */
  project?(input: CodeProjectInput, io: typeof import("@moqli/io-code")): { files: Record<string, string>; warnings?: string[] };
}

export interface IntegrationPlugin {
  /** Version der Schnittstelle */
  api: 1;
  /** eindeutige ID: Kleinbuchstaben, Ziffern, „.“, „-“, „_“ */
  id: string;
  name: string;
  description: string;
  version?: string;
  /** Gruppe in der Oberfläche */
  category: "tickets" | "tests" | "chat" | "automation" | "export";
  /** Formular der Verbindung (nicht nötig, wenn das Plugin nur codeExport oder repository kann) */
  connection?: ConnectionSchema;
  /** zusätzliche Prüfung beim Anlegen; liefert eine Meldung oder nichts */
  validate?(c: Omit<Connection, "id">): string | undefined;
  /** kurze Beschreibung des Ziels einer Verbindung (z. B. „jira.firma.de · DES“) */
  describe?(c: Connection): string;
  /** Ereignisse, die eine neue Verbindung standardmäßig bekommt (Standard: alle bzw. Freigaben bei reviews ohne notify) */
  defaultEvents?: IntegrationEvent[];
  issues?: IssueCapability;
  reviews?: ReviewCapability;
  notify?: NotifyCapability;
  repository?: RepositoryCapability;
  codeExport?: CodeExportCapability;
  tests?: TestsCapability;
}

/** Hilfe für externe Plugins: liefert die Definition unverändert zurück (nur für Typen) */
export const defineIntegration = (p: IntegrationPlugin): IntegrationPlugin => p;
