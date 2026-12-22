/**
 * Konfiguration aus Umgebungsvariablen. Alles hat sinnvolle Standardwerte für den Einzelserver.
 * Übersicht: docs/07-phase1-stand.md, Abschnitt „Konfiguration“.
 */
import { join } from "node:path";
import type { S3Options } from "./blobs.ts";

export interface OidcProviderConfig {
  id: string;
  name: string;
  issuer: string;
  clientId: string;
  clientSecret?: string | undefined;
  scopes: string;
  /** Neue Personen automatisch anlegen (sonst nur bereits eingeladene E-Mail-Adressen). */
  autoCreate: boolean;
  /** Rolle neuer Personen in der Organisation. */
  defaultOrgRole: "member" | "guest";
  /** Claim mit Gruppen-IDs für die Team-Zuordnung (Entra ID: "groups"). */
  groupsClaim: string;
  /** Zusätzliche Parameter für die Anmeldeseite, z. B. kc_idp_hint=firma (Keycloak springt direkt zum SAML-Anbieter). */
  authParams?: Record<string, string> | undefined;
  /** Abweichende Adresse für Discovery und Server-zu-Server-Aufrufe (z. B. http://keycloak:8080/realms/moqli im Container-Netz); der Issuer bleibt die öffentliche Adresse. */
  discoveryUrl?: string | undefined;
  /** Beim Abmelden auch die Sitzung beim Anbieter beenden (Standard an). */
  logout?: boolean | undefined;
}

export interface Config {
  dataDir: string;
  /** postgres://… oder Verzeichnis für eingebettetes PostgreSQL (PGlite) oder "memory". */
  database: string;
  s3: S3Options | undefined;
  /** Öffentliche Adresse, z. B. https://moqli.example.org – nötig für SSO-Rücksprung und sichere Cookies. */
  publicUrl: string | undefined;
  localLogin: boolean;
  oidc: OidcProviderConfig[];
  sessionDays: number;
  maxUploadMb: number;
  webDist: string | undefined;
  /** Zeitgesteuerte Sicherungen: Ziel, Uhrzeit (HH:MM, Ortszeit) oder null (aus), Anzahl aufzubewahrender Sicherungen. */
  backup: { dir: string; at: string | null; keep: number };
  /** Automatische Stände: nach so vielen Minuten Ruhe bzw. spätestens Dauerbearbeitung (0 = aus) */
  autosave: { idleMinutes: number; maxMinutes: number };
  /** Erlaubt http-Issuer (nur für Tests und lokale Keycloak-Instanzen). */
  oidcAllowInsecure: boolean;
  /** Webhook-Ziele in internen Netzen, die trotzdem erlaubt sind (Hostnamen, IPs oder CIDR, z. B. „ci.intern,10.20.0.0/16“; „*“ = alle). */
  webhookAllowPrivate: string[];
  /** Verzeichnis mit externen Integrations-Plugins (docs/15), z. B. /opt/moqli/plugins */
  pluginDir: string | undefined;
  /**
   * Freie Schriften bei Bedarf von Google Fonts holen (MOQLI_GOOGLE_FONTS=1). Der Server lädt sie auf Knopfdruck der
   * Verwaltung als TTF und legt sie wie hochgeladene Schriften in der Organisation ab; Browser fragen Google nie an.
   * Aus für abgeschottete Netze. `googleFontsBase` nur für Tests oder einen Spiegel.
   */
  googleFonts: boolean;
  googleFontsBase: string;
  /** Microsoft Graph (App-Registrierung mit Sites.Read.All/Files.Read.All) für Datenquellen aus SharePoint und OneDrive */
  graph: { tenantId: string; clientId: string; clientSecret: string } | undefined;
  /** SMTP für E-Mail-Benachrichtigungen (smtp://…, smtps://…, "json:" nur Protokoll) */
  smtpUrl: string | undefined;
  mailFrom: string;
  /**
   * KI im Editor über eine OpenAI-kompatible API (OpenAI, Azure OpenAI v1, Ollama, vLLM …).
   * Aktiv, sobald ein Modell gesetzt ist; ohne Schlüssel nur für eigene Endpunkte.
   */
  /** maxNodes: Ebenen im Kontext je Anfrage (kleine lokale Modelle: weniger) */
  ai: { baseUrl: string; apiKey: string | undefined; model: string | undefined; timeoutMs: number; maxNodes: number; orgProviders: boolean };
  /**
   * externer Coding-Agent (Welle 10.4): Code-Ebenen mit angebundenem Repository (GitLab, Branch, Pfad) schicken
   * ihre Chat-Aufträge dorthin. Ohne Adresse arbeitet der Chat der Code-Ebene mit dem KI-Modell oben (lokal, ohne Repo).
   */
  codingAgent: { url: string; token: string | undefined; name: string; timeoutMs: number } | undefined;
  /** Schlüssel für Geheimnisse in der Datenbank (API-Schlüssel der KI-Anbieter je Organisation); ohne: Klartext */
  secretKey: string | undefined;
  /**
   * Speicherbudgets (MB, geschätzter Heap): Live-Dokumente zum gemeinsamen Bearbeiten (MOQLI_LIVE_CACHE_MB) und
   * geladene Volldokumente (MOQLI_DOC_CACHE_MB). Am längsten unbenutzte Einträge werden darüber verdrängt.
   */
  /**
   * pageDocs: Seiten-Y.Docs beim Bearbeiten (ADR 0006, docs/19a) – „auto“ (Standard: ab 20.000 Ebenen bzw. Schalter je
   * Datei), „on“ (alle Dateien), „off“ (keine; MOQLI_PAGE_DOCS=0 schaltet global ab, auch gegen den Schalter je Datei)
   */
  memory: {
    liveCacheMb: number; docCacheMb: number; pageDocs?: "auto" | "on" | "off";
    /** Seiten-Docs im kompakten Knotenformat (ADR 0007, angenommen; docs/19 Phase 5): Standard an, MOQLI_COMPACT_PAGES=0 schaltet ab */
    compactPages?: boolean;
    /**
     * Ruhezeit der Seiten-Docs (Sekunden, MOQLI_PAGE_IDLE_S, Standard 60, 0 = nie): ohne Zugriff so lange → verdichten
     * und nur noch kodiert halten (ADR 0007 Option G, livedormant.ts)
     */
    pageIdleSeconds?: number;
  };
}

const bool = (v: string | undefined, d: boolean) => (v === undefined || v === "" ? d : /^(1|true|yes|ja|on)$/i.test(v));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = env["MOQLI_DATA_DIR"] ?? "data";
  const bucket = env["MOQLI_S3_BUCKET"];
  const oidcIds = (env["MOQLI_OIDC"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return {
    dataDir,
    database: env["DATABASE_URL"] ?? join(dataDir, "pg"),
    s3: bucket ? {
      bucket,
      region: env["MOQLI_S3_REGION"] ?? "us-east-1",
      endpoint: env["MOQLI_S3_ENDPOINT"],
      accessKeyId: env["MOQLI_S3_ACCESS_KEY"],
      secretAccessKey: env["MOQLI_S3_SECRET_KEY"],
      forcePathStyle: bool(env["MOQLI_S3_PATH_STYLE"], true),
    } : undefined,
    publicUrl: env["MOQLI_PUBLIC_URL"]?.replace(/\/$/, ""),
    localLogin: bool(env["MOQLI_LOCAL_LOGIN"], true),
    oidc: oidcIds.map((id) => {
      const k = (s: string) => env[`MOQLI_OIDC_${id.toUpperCase()}_${s}`];
      const issuer = k("ISSUER"), clientId = k("CLIENT_ID");
      if (!issuer || !clientId) throw new Error(`OIDC-Anbieter „${id}“: MOQLI_OIDC_${id.toUpperCase()}_ISSUER und _CLIENT_ID fehlen`);
      const role = k("DEFAULT_ROLE") ?? "member";
      if (role !== "member" && role !== "guest") throw new Error(`OIDC-Anbieter „${id}“: DEFAULT_ROLE muss member oder guest sein`);
      return {
        id, issuer, clientId,
        name: k("NAME") ?? (/microsoftonline/.test(issuer) ? "Microsoft" : id),
        clientSecret: k("CLIENT_SECRET"),
        scopes: k("SCOPES") ?? "openid profile email",
        autoCreate: bool(k("AUTO_CREATE"), true),
        defaultOrgRole: role,
        groupsClaim: k("GROUPS_CLAIM") ?? "groups",
        authParams: k("AUTH_PARAMS") ? Object.fromEntries(new URLSearchParams(k("AUTH_PARAMS"))) : undefined,
        discoveryUrl: k("DISCOVERY_URL") || undefined,
        logout: bool(k("LOGOUT"), true),
      };
    }),
    sessionDays: Number(env["MOQLI_SESSION_DAYS"] ?? 14),
    maxUploadMb: Number(env["MOQLI_MAX_UPLOAD_MB"] ?? 500),
    webDist: env["MOQLI_WEB_DIST"] ?? "apps/web/dist",
    oidcAllowInsecure: bool(env["MOQLI_OIDC_ALLOW_INSECURE"], false),
    graph: env["MOQLI_GRAPH_TENANT_ID"] && env["MOQLI_GRAPH_CLIENT_ID"] && env["MOQLI_GRAPH_CLIENT_SECRET"]
      ? { tenantId: env["MOQLI_GRAPH_TENANT_ID"], clientId: env["MOQLI_GRAPH_CLIENT_ID"], clientSecret: env["MOQLI_GRAPH_CLIENT_SECRET"] } : undefined,
    googleFonts: bool(env["MOQLI_GOOGLE_FONTS"], false),
    googleFontsBase: (env["MOQLI_GOOGLE_FONTS_BASE"] || "https://fonts.googleapis.com").replace(/\/$/, ""),
    webhookAllowPrivate: (env["MOQLI_WEBHOOK_ALLOW_PRIVATE"] ?? "").split(",").map((x) => x.trim()).filter(Boolean),
    pluginDir: env["MOQLI_PLUGIN_DIR"] || undefined,
    smtpUrl: env["MOQLI_SMTP_URL"] || undefined,
    mailFrom: env["MOQLI_MAIL_FROM"] ?? "Moqli <moqli@localhost>",
    ai: {
      baseUrl: (env["MOQLI_AI_BASE_URL"] || "https://api.openai.com/v1").replace(/\/$/, ""),
      apiKey: env["MOQLI_AI_API_KEY"] || undefined,
      model: env["MOQLI_AI_MODEL"] || undefined,
      timeoutMs: (Number(env["MOQLI_AI_TIMEOUT_SECONDS"] ?? 90) || 90) * 1000,
      maxNodes: Math.max(20, Math.min(2000, Number(env["MOQLI_AI_MAX_LAYERS"] ?? 400) || 400)),
      orgProviders: bool(env["MOQLI_AI_ORG_PROVIDERS"], true),
    },
    codingAgent: env["MOQLI_CODING_AGENT_URL"] ? {
      url: env["MOQLI_CODING_AGENT_URL"].replace(/\/$/, ""),
      token: env["MOQLI_CODING_AGENT_TOKEN"] || undefined,
      name: env["MOQLI_CODING_AGENT_NAME"] || "Coding-Agent",
      timeoutMs: (Number(env["MOQLI_CODING_AGENT_TIMEOUT_SECONDS"] ?? 300) || 300) * 1000,
    } : undefined,
    secretKey: env["MOQLI_SECRET_KEY"] || undefined,
    memory: {
      liveCacheMb: Math.max(16, Number(env["MOQLI_LIVE_CACHE_MB"] ?? 2048) || 2048),
      docCacheMb: Math.max(16, Number(env["MOQLI_DOC_CACHE_MB"] ?? 2048) || 2048),
      pageDocs: /^(0|off|aus|false|nein)$/i.test(env["MOQLI_PAGE_DOCS"] ?? "") ? "off" : /^(1|on|an|true|ja|all|alle)$/i.test(env["MOQLI_PAGE_DOCS"] ?? "") ? "on" : "auto",
      // nicht gesetzt: undefined (LiveDocs liest dann die Prozessumgebung, Standard an)
      ...(env["MOQLI_COMPACT_PAGES"] ? { compactPages: bool(env["MOQLI_COMPACT_PAGES"], true) } : {}),
      ...(env["MOQLI_PAGE_IDLE_S"] && Number.isFinite(Number(env["MOQLI_PAGE_IDLE_S"])) ? { pageIdleSeconds: Math.max(0, Number(env["MOQLI_PAGE_IDLE_S"])) } : {}),
    },
    autosave: {
      idleMinutes: /^(off|aus|false)$/i.test(env["MOQLI_AUTOSAVE_IDLE_MINUTES"] ?? "") ? 0 : Number(env["MOQLI_AUTOSAVE_IDLE_MINUTES"] ?? 10) || 0,
      maxMinutes: Number(env["MOQLI_AUTOSAVE_MAX_MINUTES"] ?? 30) || 30,
    },
    backup: {
      dir: env["MOQLI_BACKUP_DIR"] ?? join(dataDir, "backups"),
      at: /^(off|aus|false|0|)$/i.test(env["MOQLI_BACKUP_AT"] ?? "03:00") ? null : env["MOQLI_BACKUP_AT"] ?? "03:00",
      keep: Number(env["MOQLI_BACKUP_KEEP"] ?? 7),
    },
  };
}
