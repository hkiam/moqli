/**
 * Reiter der Verwaltung, in Gruppen (Welle 15.2): oben die Gruppen, darunter die Reiter der gewählten Gruppe.
 * Neue Bereiche hier eintragen (Gruppe wählen); die Adresse bleibt /admin/<Reiter>.
 */
export interface AdminTab { id: string; label: string }
export interface AdminGroup { id: string; label: string; tabs: AdminTab[]; /** nur für die Instanz-Administration */ instance?: boolean }

export const ADMIN_GROUPS: AdminGroup[] = [
  { id: "people", label: "Mitglieder & Zugriff", tabs: [{ id: "members", label: "Mitglieder" }, { id: "teams", label: "Teams" }, { id: "seats", label: "Plätze" }, { id: "provisioning", label: "Bereitstellung" }] },
  { id: "org", label: "Organisation", tabs: [{ id: "org", label: "Einstellungen" }, { id: "storage", label: "Speicher" }, { id: "audit", label: "Protokoll" }] },
  { id: "security", label: "Sicherheit", tabs: [{ id: "policy", label: "Richtlinien" }, { id: "login", label: "Anmeldedienste" }] },
  { id: "content", label: "Inhalte", tabs: [{ id: "libraries", label: "Bibliotheken" }, { id: "fonts", label: "Schriften" }, { id: "rules", label: "Regelwerk" }] },
  { id: "integrations", label: "Integrationen", tabs: [{ id: "integrations", label: "Integrationen" }] },
  { id: "ai", label: "KI", tabs: [{ id: "ai", label: "KI" }] },
  { id: "instance", label: "Instanz", instance: true, tabs: [{ id: "backup", label: "Sicherung" }, { id: "feedback", label: "Rückmeldungen" }] },
];

export const DEFAULT_ADMIN_TAB = "members";

/** Sichtbare Gruppen (Instanz-Bereiche nur für die Instanz-Administration) */
export const adminGroups = (instanceAdmin: boolean) => ADMIN_GROUPS.filter((g) => !g.instance || instanceAdmin);

/** Gruppe und gültigen Reiter zu einer Adresse; Unbekanntes führt zu den Mitgliedern */
export function resolveAdminTab(tab: string | undefined, instanceAdmin: boolean): { group: AdminGroup; tab: string } {
  const groups = adminGroups(instanceAdmin);
  for (const g of groups) if (g.tabs.some((t) => t.id === tab)) return { group: g, tab: tab! };
  return { group: groups.find((g) => g.tabs.some((t) => t.id === DEFAULT_ADMIN_TAB))!, tab: DEFAULT_ADMIN_TAB };
}
