/**
 * Datenbankschema als fortlaufende Migrationen. Nie bestehende Einträge ändern, nur neue anhängen.
 */
export const migrations: { version: number; up: string }[] = [
  {
    version: 1,
    up: `
create table orgs (
  id uuid primary key,
  name text not null,
  allow_public_links boolean not null default true,
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key,
  email text not null unique,
  name text not null,
  password_hash text,
  is_admin boolean not null default false,
  disabled boolean not null default false,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

create table identities (
  provider text not null,
  subject text not null,
  user_id uuid not null references users(id) on delete cascade,
  email text,
  created_at timestamptz not null default now(),
  primary key (provider, subject)
);

create table org_members (
  org_id uuid not null references orgs(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('owner','admin','member','guest')),
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

create table teams (
  id uuid primary key,
  org_id uuid not null references orgs(id) on delete cascade,
  name text not null,
  idp_group text,
  created_at timestamptz not null default now(),
  unique (org_id, name)
);

create table team_members (
  team_id uuid not null references teams(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  primary key (team_id, user_id)
);

create table projects (
  id uuid primary key,
  org_id uuid not null references orgs(id) on delete cascade,
  name text not null,
  description text not null default '',
  default_role text check (default_role in ('viewer','commenter','developer','editor')),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table project_grants (
  project_id uuid not null references projects(id) on delete cascade,
  subject_type text not null check (subject_type in ('user','team')),
  subject_id uuid not null,
  role text not null check (role in ('viewer','commenter','developer','editor','admin')),
  primary key (project_id, subject_type, subject_id)
);

create table files (
  id uuid primary key,
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  meta jsonb not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index files_project on files(project_id);

create table sessions (
  id text primary key,
  user_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  user_agent text
);
create index sessions_user on sessions(user_id);

create table access_tokens (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  prefix text not null,
  scopes text[] not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz
);

create table share_links (
  id uuid primary key,
  token_hash text not null unique,
  file_id uuid not null references files(id) on delete cascade,
  role text not null check (role in ('viewer','commenter')),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz
);

create table comments (
  id uuid primary key,
  file_id uuid not null references files(id) on delete cascade,
  thread_id uuid references comments(id) on delete cascade,
  author_id uuid references users(id) on delete set null,
  body text not null,
  page_id text,
  node_address text,
  x double precision,
  y double precision,
  resolved_at timestamptz,
  resolved_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  edited_at timestamptz
);
create index comments_file on comments(file_id);

create table comment_mentions (
  comment_id uuid not null references comments(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  primary key (comment_id, user_id)
);

create table audit_log (
  id bigserial primary key,
  org_id uuid,
  actor_id uuid,
  actor_via text not null,
  action text not null,
  target_type text,
  target_id text,
  data jsonb,
  at timestamptz not null default now()
);
create index audit_org on audit_log(org_id, at desc)
`,
  },
  {
    // MCP mit OAuth 2.1: dynamisch registrierte Clients, Autorisierungscodes, Tokens mit Refresh
    version: 2,
    up: `
create table oauth_clients (
  id text primary key,
  name text not null,
  redirect_uris text[] not null,
  client_uri text,
  created_at timestamptz not null default now()
);

create table oauth_codes (
  code_hash text primary key,
  client_id text not null references oauth_clients(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  redirect_uri text not null,
  code_challenge text not null,
  scopes text[] not null,
  resource text,
  expires_at timestamptz not null
);

alter table access_tokens add column client_id text references oauth_clients(id) on delete cascade;
alter table access_tokens add column refresh_hash text unique;
alter table access_tokens add column refresh_expires_at timestamptz
`,
  },
  {
    // Roundtrip mit der Entwicklung: Versionen, Dev-Status und Code-Links, Webhooks (docs/08-entwickler-roundtrip.md)
    version: 3,
    up: `
alter table files add column version int not null default 1;

create table file_versions (
  file_id uuid not null references files(id) on delete cascade,
  number int not null,
  label text,
  meta jsonb not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (file_id, number)
);
insert into file_versions (file_id, number, meta, created_by, created_at) select id, 1, meta, created_by, created_at from files;

create table dev_items (
  file_id uuid not null references files(id) on delete cascade,
  node_id text not null,
  status text check (status in ('ready','in_progress','done')),
  status_version int,
  code jsonb,
  note text,
  updated_by uuid references users(id) on delete set null,
  updated_via text not null default 'session',
  updated_at timestamptz not null default now(),
  primary key (file_id, node_id)
);

create table webhooks (
  id uuid primary key,
  project_id uuid not null references projects(id) on delete cascade,
  url text not null,
  format text not null default 'moqli' check (format in ('moqli','github')),
  secret text not null,
  events text[] not null,
  active boolean not null default true,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_at timestamptz,
  last_status int,
  last_error text
);

alter table comments add column via text
`,
  },
  {
    version: 4,
    up: `
create table a11y_annotations (
  file_id uuid not null references files(id) on delete cascade,
  address text not null,
  data jsonb not null,
  updated_by uuid references users(id) on delete set null,
  updated_via text not null default 'session',
  updated_at timestamptz not null default now(),
  primary key (file_id, address)
)
`,
  },
  {
    version: 5,
    up: `
create table reviews (
  id uuid primary key,
  file_id uuid not null references files(id) on delete cascade,
  version int not null,
  node_id text,
  title text not null,
  description text,
  requested_by uuid references users(id) on delete set null,
  requested_via text not null default 'session',
  due_at timestamptz,
  status text not null default 'open' check (status in ('open','approved','changes_requested','cancelled')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index reviews_file on reviews(file_id);

create table review_reviewers (
  review_id uuid not null references reviews(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  decision text check (decision in ('approved','changes_requested')),
  comment text,
  decided_at timestamptz,
  primary key (review_id, user_id)
)
`,
  },
  {
    version: 6,
    up: `
alter table users add column notify_email boolean not null default true;

create table comment_reactions (
  comment_id uuid not null references comments(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  emoji text not null,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id, emoji)
);

alter table webhooks drop constraint webhooks_format_check;
alter table webhooks add constraint webhooks_format_check check (format in ('moqli','github','teams'))
`,
  },
  {
    version: 7,
    up: `
create table annotations (
  id uuid primary key,
  file_id uuid not null references files(id) on delete cascade,
  address text not null,
  text text not null default '',
  properties text[] not null default '{}',
  measure_to text,
  created_by uuid references users(id) on delete set null,
  created_via text not null default 'session',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index annotations_file on annotations(file_id)
`,
  },
  {
    version: 8,
    up: `
create table live_docs (
  file_id uuid primary key references files(id) on delete cascade,
  base_version int not null,
  updated_at timestamptz not null default now()
);

create table live_updates (
  seq bigserial primary key,
  file_id uuid not null references files(id) on delete cascade,
  data bytea not null,
  user_id uuid references users(id) on delete set null,
  via text not null default 'session',
  created_at timestamptz not null default now()
);
create index live_updates_file on live_updates(file_id, seq)
`,
  },
  {
    version: 9,
    up: `alter table live_docs add column changed boolean not null default false`,
  },
  {
    version: 10,
    up: `
create table fonts (
  id uuid primary key,
  org_id uuid not null references orgs(id) on delete cascade,
  family text not null,
  style text not null,
  weight int not null,
  italic boolean not null,
  file_name text not null,
  bytes int not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, family, weight, italic)
);
`,
  },
  {
    version: 11,
    up: `
create table change_sets (
  id uuid primary key,
  file_id uuid not null references files(id) on delete cascade,
  title text not null,
  description text,
  ops jsonb not null,
  status text not null default 'open',
  summary jsonb not null,
  error text,
  created_by uuid references users(id) on delete set null,
  created_via text not null,
  created_at timestamptz not null default now(),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz
);
create index change_sets_file on change_sets(file_id, created_at desc);
`,
  },
  {
    version: 12,
    up: `
alter table file_versions add column auto boolean not null default false;
alter table live_docs add column changed_since timestamptz;
alter table live_docs add column last_change timestamptz;
alter table live_docs add column last_user uuid references users(id) on delete set null
`,
  },
  {
    // Bibliotheken: veröffentlichte Stände einer Datei, aktivierte Bibliotheken je Datei
    version: 13,
    up: `
create table libraries (
  file_id uuid primary key references files(id) on delete cascade,
  version int not null,
  description text,
  counts jsonb not null,
  published_by uuid references users(id) on delete set null,
  published_at timestamptz not null default now()
);
create table file_libraries (
  file_id uuid not null references files(id) on delete cascade,
  library_id uuid not null references files(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (file_id, library_id)
);
create index file_libraries_library on file_libraries(library_id);
`,
  },
  {
    // Rückmeldungen aus der Anwendung (Fehler, Wünsche, Fragen) mit Kontext; Bildschirmfoto im Objektspeicher
    version: 14,
    up: `
create table feedback (
  id uuid primary key,
  kind text not null,
  title text not null,
  description text not null default '',
  context jsonb not null default '{}',
  log jsonb,
  screenshot text,
  status text not null default 'new',
  resolution text,
  user_id uuid references users(id) on delete set null,
  org_id uuid references orgs(id) on delete set null,
  file_id uuid references files(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  handled_by uuid references users(id) on delete set null
);
create index feedback_status on feedback(status, created_at desc);
create index feedback_user on feedback(user_id, created_at desc);
`,
  },
  {
    // Freigaben in Ticketsystemen (Jira, Azure DevOps) und Erinnerungen vor der Frist
    version: 15,
    up: `
alter table webhooks add column config jsonb not null default '{}';
alter table webhooks drop constraint webhooks_format_check;
alter table webhooks add constraint webhooks_format_check check (format in ('moqli','github','teams','jira','azure-devops'));
create table review_issues (
  review_id uuid not null references reviews(id) on delete cascade,
  webhook_id uuid not null references webhooks(id) on delete cascade,
  system text not null,
  external_key text not null,
  url text not null,
  created_at timestamptz not null default now(),
  primary key (review_id, webhook_id)
);
alter table reviews add column reminded_at timestamptz;
`,
  },
  {
    version: 16,
    up: `
create table usability_tests (
  id uuid primary key,
  file_id uuid not null references files(id) on delete cascade,
  title text not null,
  intro text not null default '',
  tasks jsonb not null default '[]',
  status text not null default 'draft' check (status in ('draft','open','closed')),
  token text not null unique,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index usability_tests_file on usability_tests(file_id);
create table usability_sessions (
  id uuid primary key,
  test_id uuid not null references usability_tests(id) on delete cascade,
  participant text,
  user_agent text,
  viewport jsonb,
  results jsonb not null default '[]',
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index usability_sessions_test on usability_sessions(test_id);
`,
  },
  {
    version: 17,
    up: `
create table branches (
  file_id uuid primary key references files(id) on delete cascade,
  main_id uuid not null references files(id) on delete cascade,
  title text not null,
  description text not null default '',
  status text not null default 'open' check (status in ('open','review','merged','closed')),
  created_by uuid references users(id) on delete set null,
  created_via text not null default 'session',
  created_at timestamptz not null default now(),
  base_at timestamptz not null default now(),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  merge_summary jsonb
);
create index branches_main on branches(main_id);
create table branch_reviews (
  id uuid primary key,
  branch_id uuid not null references branches(file_id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  verdict text not null check (verdict in ('approve','changes','comment')),
  comment text not null default '',
  created_at timestamptz not null default now()
);
create index branch_reviews_branch on branch_reviews(branch_id);
`,
  },
  {
    version: 18,
    up: `
create table requirements (
  id uuid primary key,
  file_id uuid not null references files(id) on delete cascade,
  node_id text not null,
  node_name text not null default '',
  title text not null,
  story text not null default '',
  criteria jsonb not null default '[]',
  status text not null default 'open' check (status in ('open','in_progress','done')),
  issues jsonb not null default '[]',
  position int not null default 0,
  created_by uuid references users(id) on delete set null,
  created_via text not null default 'session',
  created_at timestamptz not null default now(),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index requirements_file on requirements(file_id, node_id);
alter table webhooks drop constraint webhooks_format_check;
alter table webhooks add constraint webhooks_format_check check (format in ('moqli','github','teams','jira','azure-devops','gitlab'));
`,
  },
  {
    // Phase 5: Freigaben einzelner Dateien, befristete Gastzugänge, Richtlinien der Organisation, Protokoll-Suche
    version: 19,
    up: `
create table file_grants (
  file_id uuid not null references files(id) on delete cascade,
  subject_type text not null check (subject_type in ('user','team')),
  subject_id uuid not null,
  role text not null check (role in ('viewer','commenter','developer','editor')),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (file_id, subject_type, subject_id)
);
create index file_grants_subject on file_grants(subject_type, subject_id);
alter table org_members add column expires_at timestamptz;
alter table orgs add column policy jsonb not null default '{}';
create index audit_org_action on audit_log(org_id, action, at desc);
`,
  },
  {
    // Phase 5: KI-Anbieter und Budgets je Organisation, Verbrauch je Aufgabe
    version: 20,
    up: `
create table org_ai (
  org_id uuid primary key references orgs(id) on delete cascade,
  base_url text,
  model text,
  api_key text,
  monthly_tokens bigint,
  user_monthly_tokens bigint,
  updated_at timestamptz not null default now()
);
create table ai_usage (
  id bigserial primary key,
  org_id uuid not null references orgs(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  file_id uuid,
  task text not null,
  model text not null,
  prompt_tokens int not null default 0,
  completion_tokens int not null default 0,
  at timestamptz not null default now()
);
create index ai_usage_org_at on ai_usage(org_id, at desc);
create index ai_usage_user_at on ai_usage(org_id, user_id, at desc);
`,
  },
  {
    // Phase 5: Einstellungen der Instanz aus der Verwaltung (z. B. Zeitplan der Sicherung)
    version: 21,
    up: `
create table instance_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
`,
  },
  {
    // Phase 5: Bereitstellung über SCIM 2.0 (Tokens je Organisation, Kennungen des Verzeichnisses)
    version: 22,
    up: `
create table scim_tokens (
  id uuid primary key,
  org_id uuid not null references orgs(id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  prefix text not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index scim_tokens_org on scim_tokens (org_id);
alter table org_members add column scim_external_id text;
alter table org_members add column scim_managed boolean not null default false;
alter table teams add column scim_managed boolean not null default false;
`,
  },
  {
    // Phase 5: Abmelden beim Anbieter (RP-initiated und Back-Channel Logout, z. B. Keycloak)
    version: 23,
    up: `
alter table sessions add column oidc_provider text;
alter table sessions add column oidc_sid text;
alter table sessions add column oidc_subject text;
alter table sessions add column id_token text;
create index sessions_oidc on sessions (oidc_provider, oidc_sid);
`,
  },
  {
    // eigene Tastaturkürzel je Konto (Befehls-ID → Belegungen)
    version: 24,
    up: `alter table users add column shortcuts jsonb not null default '{}'::jsonb;`,
  },
  {
    // Freigabelinks mit Passwort (scrypt wie Kontopasswörter)
    version: 25,
    up: `alter table share_links add column password_hash text;`,
  },
  {
    // Plugins der Organisation (Manifest + JavaScript, laufen nur im Browser)
    version: 26,
    up: `
create table plugins (
  id uuid primary key,
  org_id uuid not null references orgs(id) on delete cascade,
  plugin_key text not null,
  manifest jsonb not null,
  code text not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, plugin_key)
);
`,
  },
  {
    // Exportsperre je Datei: Betrachter und Kommentierende dürfen nicht exportieren oder kopieren (wie Figma)
    version: 27,
    up: `alter table files add column viewer_export boolean not null default true;`,
  },
  {
    // Leerlauf-Timeout: letzte Aktivität der Person in dieser Sitzung (Eingaben im Browser, Anmeldung)
    version: 28,
    up: `alter table sessions add column last_active_at timestamptz not null default now();`,
  },
  {
    // Teilen wie in Figma: Datei auf eingeladene Personen beschränken, Zugriff anfragen
    version: 29,
    up: `
alter table files add column restricted boolean not null default false;
create table access_requests (
  id uuid primary key,
  file_id uuid not null references files(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null,
  message text not null default '',
  status text not null default 'open',
  created_at timestamptz not null default now(),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz
);
create unique index access_requests_open on access_requests(file_id, user_id) where status = 'open';
`,
  },
  {
    // KI-Agenten: gespeicherte Assistenten mit eigenen Anweisungen und Startaufgaben, privat, im Projekt oder in der Organisation geteilt
    version: 30,
    up: `
create table ai_agents (
  id uuid primary key,
  org_id uuid not null references orgs(id) on delete cascade,
  project_id uuid references projects(id) on delete cascade,
  owner_id uuid references users(id) on delete set null,
  scope text not null check (scope in ('private', 'project', 'org')),
  name text not null,
  icon text not null default '',
  description text not null default '',
  instructions text not null default '',
  starters jsonb not null default '[]',
  can_edit boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ai_agents_org on ai_agents(org_id);
`,
  },
  {
    // Automatisch ausgelöste Agenten: Auslöser und Aufgabe je Agent, Antworten als Kommentar des Agenten, Protokoll der Läufe
    version: 31,
    up: `
alter table ai_agents add column triggers jsonb not null default '[]';
alter table ai_agents add column auto_prompt text not null default '';
alter table comments add column agent_id uuid;
alter table comments add column agent_name text;
create table ai_agent_runs (
  id uuid primary key,
  agent_id uuid not null references ai_agents(id) on delete cascade,
  file_id uuid not null references files(id) on delete cascade,
  trigger text not null,
  status text not null check (status in ('ok', 'error', 'skipped')),
  message text,
  comment_id uuid,
  change_set_id uuid,
  created_at timestamptz not null default now()
);
create index ai_agent_runs_agent on ai_agent_runs(agent_id, created_at desc);
`,
  },
  {
    // Papierkorb und Löschschutz: weich gelöschte Projekte und Dateien (endgültig nach der Frist der Organisation)
    version: 32,
    up: `
alter table projects add column deleted_at timestamptz;
alter table projects add column deleted_by uuid references users(id) on delete set null;
alter table projects add column protected boolean not null default false;
alter table files add column deleted_at timestamptz;
alter table files add column deleted_by uuid references users(id) on delete set null;
alter table files add column protected boolean not null default false;
create index files_trash on files(deleted_at) where deleted_at is not null;
create index projects_trash on projects(deleted_at) where deleted_at is not null;
`,
  },
  {
    // Vorschaubild der Datei: gewählte Seite oder gewählter Frame (sonst erste Seite mit Inhalt)
    version: 33,
    up: `
alter table files add column cover jsonb;
`,
  },
  {
    // Bibliotheksketten: Festhalten einer Version je Datei, vorgelagerte Bibliotheken, Versionsverlauf mit Hinweisen
    version: 34,
    up: `
alter table file_libraries add column pinned int;
alter table libraries add column upstream jsonb not null default '[]';
create table library_versions (
  file_id uuid not null references files(id) on delete cascade,
  version int not null,
  description text,
  summary text not null default '',
  changes jsonb not null default '[]',
  breaking boolean not null default false,
  counts jsonb not null default '{}',
  published_by uuid references users(id) on delete set null,
  published_at timestamptz not null default now(),
  primary key (file_id, version)
);
insert into library_versions (file_id, version, description, counts, published_by, published_at)
  select file_id, version, description, counts, published_by, published_at from libraries;
`,
  },
  {
    // Rechte für Bibliotheken: „verwenden“ ohne Leserecht, Veröffentlichungsregel je Projekt, Freigabeanträge
    version: 35,
    up: `
create table library_grants (
  library_id uuid not null references files(id) on delete cascade,
  subject_type text not null check (subject_type in ('org', 'team', 'project')),
  subject_id uuid not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (library_id, subject_type, subject_id)
);
alter table projects add column library_publish text not null default 'editors' check (library_publish in ('editors', 'admins', 'review'));
create table library_publish_requests (
  id uuid primary key,
  file_id uuid not null references files(id) on delete cascade,
  description text,
  summary text not null default '',
  changes jsonb not null default '[]',
  breaking boolean not null default false,
  requested_by uuid references users(id) on delete set null,
  requested_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'approved', 'rejected', 'withdrawn')),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  note text,
  version int
);
create index library_publish_requests_file on library_publish_requests(file_id, requested_at desc);
`,
  },
  {
    // Repository-Verbindung je Projekt (GitLab/GitHub, lesend) und Verweise aus MRs/Commits auf Dateien und Frames
    version: 36,
    up: `
create table project_repos (
  project_id uuid primary key references projects(id) on delete cascade,
  provider text not null check (provider in ('gitlab', 'github')),
  url text not null,
  repo text not null,
  branch text not null,
  root text not null default '',
  token text,
  webhook_secret text not null,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create table repo_mentions (
  project_id uuid not null references projects(id) on delete cascade,
  kind text not null check (kind in ('mr', 'commit')),
  ref text not null,
  file_id uuid not null references files(id) on delete cascade,
  node_id text not null default '',
  title text not null default '',
  url text not null default '',
  state text not null default '',
  pipeline text,
  author text,
  updated_at timestamptz not null default now(),
  primary key (project_id, kind, ref, file_id, node_id)
);
create index repo_mentions_file on repo_mentions(file_id, updated_at desc);
`,
  },
  {
    // Projekt-Releases: benannter Stand über mehrere Dateien (Version und Bibliotheksversion je Datei)
    version: 37,
    up: `
create table project_releases (
  id uuid primary key,
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  description text,
  git_tag text,
  files jsonb not null default '[]',
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index project_releases_name on project_releases(project_id, lower(name));
`,
  },
  {
    // Stufe 6: geschützter Hauptstand, abgeleitete Projekte und Dateien
    version: 38,
    up: `
alter table projects add column protect_main boolean not null default false;
alter table projects add column parent_id uuid references projects(id) on delete set null;
create table derived_files (
  file_id uuid primary key references files(id) on delete cascade,
  base_id uuid references files(id) on delete set null,
  base_name text not null,
  base_version integer not null,
  -- letzte Live-Änderung der Basis beim Abgleich (erkennt ungespeicherte Änderungen seither)
  base_seen timestamptz,
  synced_at timestamptz not null default now(),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index derived_files_base on derived_files(base_id);
`,
  },
  {
    // Regelwerk für einheitliche Designs (docs/14): Organisation als Grundlage, Projekte verschärfen
    version: 39,
    up: `
alter table orgs add column design_rules jsonb not null default '{}';
alter table projects add column design_rules jsonb not null default '{}';
`,
  },
  {
    // Redmine als Ticketsystem (AI Factory)
    version: 40,
    up: `
alter table webhooks drop constraint webhooks_format_check;
alter table webhooks add constraint webhooks_format_check check (format in ('moqli','github','teams','jira','azure-devops','gitlab','redmine'));
`,
  },
  {
    // Anbindungen als Integrations-Plugins (docs/15): Format = Plugin-ID, Aktivierung je Organisation;
    // bestehende Organisationen behalten die Plugins, die sie schon nutzen
    version: 41,
    up: `
alter table webhooks drop constraint webhooks_format_check;
alter table webhooks add constraint webhooks_format_check check (format ~ '^[a-z0-9][a-z0-9._-]{1,63}$');
alter table orgs add column integrations jsonb not null default '{}';
update orgs o set integrations = jsonb_build_object('enabled', coalesce((
  select jsonb_agg(distinct w.format) from webhooks w join projects p on p.id = w.project_id where p.org_id = o.id and w.format <> 'moqli'
), '[]'::jsonb));
`,
  },
  {
    // Repository-Anbieter als Integrations-Plugins (docs/15, Stufe 2): Anbieter = Plugin-ID;
    // Organisationen mit verbundenen Repositorys behalten deren Anbieter aktiviert
    version: 42,
    up: `
alter table project_repos drop constraint project_repos_provider_check;
alter table project_repos add constraint project_repos_provider_check check (provider ~ '^[a-z0-9][a-z0-9._-]{1,63}$');
update orgs o set integrations = jsonb_set(coalesce(o.integrations, '{}'), '{enabled}', (
  select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from (
    select jsonb_array_elements_text(coalesce(o.integrations->'enabled', '[]'::jsonb)) as x
    union select pr.provider from project_repos pr join projects p on p.id = pr.project_id where p.org_id = o.id
  ) t
));
`,
  },
  {
    // Testfälle an Anforderungen (Plugin-Fähigkeit tests) mit letztem Ergebnis
    version: 43,
    up: `alter table requirements add column tests jsonb not null default '[]';`,
  },
  {
    // Abhängigkeitsgraph: verwendete Bibliotheksversionen je Datei mit Änderungsmarke (sonst jedes Mal alle Dateien laden)
    version: 44,
    up: `create table library_usage (
  file_id uuid primary key references files(id) on delete cascade,
  marker text not null,
  usage jsonb not null
);`,
  },
  {
    // Kommentar-Pins am Knoten verankern (docs/16, 6.4): Versatz zur linken oberen Ecke der Ebene node_address.
    // Altkommentare behalten null und bleiben an ihrer absoluten Position x/y.
    version: 45,
    up: `alter table comments add column offset_x double precision, add column offset_y double precision;`,
  },
  {
    // Bibliotheksanalyse (Welle 9.4): Nutzung je Bibliothek und Woche – erfasst ab Einführung (vorher gibt es keine
    // historischen Werte), jeweils mit dem letzten Stand der Woche
    version: 46,
    up: `create table library_stats (
  library_id uuid not null references files(id) on delete cascade,
  week date not null,
  files integer not null,
  instances integer not null,
  style_uses integer not null,
  variable_uses integer not null,
  detached integer not null,
  updated_at timestamptz not null default now(),
  primary key (library_id, week)
);`,
  },
  {
    // Schalter „KI aus“ in der Verwaltung (Welle 10.2): Server verweigert alle KI-Aufrufe der Organisation
    version: 47,
    up: `alter table org_ai add column disabled boolean not null default false;`,
  },
  {
    // Dateibrowser (Welle 11.2): Favoriten je Person; Entwürfe = ein privates Projekt je Person und Organisation
    version: 48,
    up: `
create table file_favorites (
  user_id uuid not null references users(id) on delete cascade,
  file_id uuid not null references files(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, file_id)
);
alter table projects add column draft_of uuid references users(id) on delete set null;
create unique index projects_draft on projects(org_id, draft_of) where draft_of is not null;
`,
  },
  {
    // Eigene Dateien als Vorlage (Welle 11.4): nur für die Person („user“) oder für alle Mitglieder der Organisation („org“)
    version: 49,
    up: `
create table file_templates (
  file_id uuid primary key references files(id) on delete cascade,
  scope text not null check (scope in ('user', 'org')),
  description text not null default '',
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
`,
  },
  {
    // Benachrichtigungen (Welle 11.5): Glocke mit gelesen/ungelesen je Person
    version: 50,
    up: `
create table notifications (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('mention', 'reply', 'review', 'library')),
  title text not null,
  body text not null default '',
  link text not null,
  file_id uuid references files(id) on delete cascade,
  actor_id uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_user on notifications(user_id, created_at desc);
`,
  },
  {
    // Kommentare (Welle 13.3): Gelesen-Status je Person und Faden; Anhänge (Bilder, Dateien) in der Blob-Ablage unter
    // files/<Datei>/comments/<Anhang>. Anhänge entstehen beim Hochladen ohne Kommentar und werden beim Absenden zugeordnet.
    // Kommentare von vor dieser Migration gelten als gelesen (Stichtag = applied_at in schema_migrations).
    version: 51,
    up: `create table comment_reads (
  thread_id uuid not null references comments(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (thread_id, user_id)
);
create table comment_attachments (
  id uuid primary key,
  file_id uuid not null references files(id) on delete cascade,
  comment_id uuid references comments(id) on delete cascade,
  uploaded_by uuid references users(id) on delete set null,
  name text not null,
  mime text not null,
  size integer not null,
  created_at timestamptz not null default now()
);
create index comment_attachments_comment on comment_attachments(comment_id);
create index comment_attachments_file on comment_attachments(file_id);`,
  },
  {
    // Teilen (Welle 13.4): allgemeiner Zugriff „Organisation“ (alle Mitglieder, keine Gäste, mit dieser Rolle) und
    // Freigabelinks wieder kopierbar (Token mit MOQLI_SECRET_KEY versiegelt; ältere Links haben keinen)
    version: 52,
    up: `alter table files add column org_role text check (org_role in ('viewer','commenter','developer','editor'));
alter table share_links add column token_sealed text;`,
  },
  {
    // Prüfende eines Branches (Welle 13.2): angefragt beim Review, bekommen eine E-Mail
    version: 53,
    up: `create table branch_reviewers (
  branch_id uuid not null references branches(file_id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  requested_by uuid references users(id) on delete set null,
  requested_at timestamptz not null default now(),
  primary key (branch_id, user_id)
);`,
  },
  {
    // Zwei-Faktor-Anmeldung mit Authenticator-App (Welle 15.1): Geheimnis mit MOQLI_SECRET_KEY versiegelt, aktiv ab
    // totp_enabled_at (vorher nur angefangene Einrichtung), zuletzt angenommener Zeitschritt gegen Wiederverwendung.
    // Wiederherstellungscodes nur als SHA-256-Hash, je Code einmal nutzbar.
    version: 54,
    up: `alter table users add column totp_secret text;
alter table users add column totp_enabled_at timestamptz;
alter table users add column totp_last_step bigint;
create table recovery_codes (
  user_id uuid not null references users(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  primary key (user_id, code_hash)
);`,
  },
  {
    // Passkeys (WebAuthn) als zweiter Faktor (Welle 15.1): öffentlicher Schlüssel als JWK, Zähler gegen geklonte Geräte
    version: 55,
    up: `create table passkeys (
  id text primary key,
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  public_key jsonb not null,
  alg integer not null,
  sign_count bigint not null default 0,
  rp_id text not null,
  transports text[] not null default '{}',
  backed_up boolean not null default false,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index passkeys_user on passkeys(user_id);`,
  },
  {
    // Eigene Sitzungen (Welle 15.3): grobe IP (IPv4 /24, IPv6 /48) zur Anzeige in den Kontoeinstellungen.
    // Webhook-Zustellungen (Welle 15.4): die letzten 20 je Webhook mit Ereignis, Status, Dauer und Antwortauszug;
    // der Rumpf bleibt gespeichert, damit eine Zustellung erneut gesendet werden kann.
    version: 57,
    up: `alter table sessions add column ip text;
create table webhook_deliveries (
  id uuid primary key,
  webhook_id uuid not null references webhooks(id) on delete cascade,
  event text not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  status int,
  duration_ms int not null default 0,
  error text,
  response text,
  attempt int not null default 1,
  redelivery boolean not null default false
);
create index webhook_deliveries_hook on webhook_deliveries(webhook_id, created_at desc);`,
  },
  {
    // Kategorien der Dev-Mode-Annotationen (Welle 14.1): ID aus annotationCategories() des Dokuments; null = ohne.
    version: 56,
    up: `alter table annotations add column if not exists category text`,
  },
  {
    // „Mit mir geteilt“ (Welle 17.2): wer ein Projekt wann geteilt hat. Bestehende Einträge bleiben ohne Angabe (null).
    version: 60,
    up: `alter table project_grants add column created_by uuid references users(id) on delete set null;
alter table project_grants add column created_at timestamptz;
alter table project_grants alter column created_at set default now();`,
  },
  {
    // Zwischenspeicher der Bibliotheksanalyse (Welle 17.2): Nutzungswerte je Bibliothek und nutzender Datei mit
    // Änderungsmarke (Datei-Stand und Bibliotheksversion); veraltete Einträge werden im Hintergrund neu berechnet.
    version: 61,
    up: `create table library_file_stats (
  library_id uuid not null references files(id) on delete cascade,
  file_id uuid not null references files(id) on delete cascade,
  marker text not null,
  version integer,
  stats jsonb not null,
  computed_at timestamptz not null default now(),
  primary key (library_id, file_id)
);
create index library_file_stats_file on library_file_stats(file_id);`,
  },
  {
    // Anmeldung mit Passkey ohne Passwort (Welle 17.3): auffindbare Passkeys (resident key mit Benutzerprüfung) taugen
    // zur Anmeldung; ältere bleiben zweiter Faktor, bis sie sich bei einer Anmeldung ohne Passwort als auffindbar zeigen.
    version: 58,
    up: `alter table passkeys add column discoverable boolean not null default false`,
  },
  {
    // Annotationen aus dem .fig-Import: Herkunft (figma:<Adresse>:<Index> bzw. figma:m:<Mess-ID>), damit ein erneuter
    // Import die übernommenen ersetzt statt verdoppelt; von Hand angelegte haben keine (null) und bleiben unberührt.
    version: 62,
    up: `alter table annotations add column if not exists origin text;
create unique index if not exists annotations_origin on annotations(file_id, origin) where origin is not null`,
  },
  {
    // Seiten-Y.Docs (ADR 0006, docs/19a, Strang I): Live-Updates je Doc („file“ = bisheriges Datei-Y.Doc, „head“, „page:<id>“),
    // live_docs.paged = Formatstand der Aufteilung (null = ein Y.Doc je Datei), files.page_docs = Schalter je Datei
    // (null = automatisch ab 20.000 Ebenen, true/false = erzwungen). Versionsnummer mit Abstand (parallele Stränge).
    version: 70,
    up: `alter table live_updates add column if not exists doc_id text not null default 'file';
create index if not exists live_updates_doc on live_updates(file_id, doc_id, seq);
alter table live_docs add column if not exists paged smallint;
alter table files add column if not exists page_docs boolean`,
  },
];
