import { describe, expect, it } from "vitest";
import { ADMIN_GROUPS, adminGroups, resolveAdminTab } from "../src/admintabs.ts";

describe("Reitergruppen der Verwaltung (Welle 15.2)", () => {
  it("jeder Reiter genau einmal, alle bisherigen Adressen bleiben gültig", () => {
    const ids = ADMIN_GROUPS.flatMap((g) => g.tabs.map((t) => t.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const old of ["members", "seats", "teams", "fonts", "org", "policy", "rules", "libraries", "integrations", "provisioning", "ai", "storage", "audit", "feedback", "backup"]) expect(ids).toContain(old);
    expect(ids).toContain("login");
  });

  it("Gruppen wie gefordert", () => {
    expect(adminGroups(false).map((g) => g.label)).toEqual(["Mitglieder & Zugriff", "Organisation", "Sicherheit", "Inhalte", "Integrationen", "KI"]);
    expect(adminGroups(true).at(-1)!.label).toBe("Instanz");
  });

  it("löst Reiter auf; Instanz-Bereiche nur für die Instanz-Administration", () => {
    expect(resolveAdminTab("login", false)).toMatchObject({ group: { id: "security" }, tab: "login" });
    expect(resolveAdminTab(undefined, false)).toMatchObject({ group: { id: "people" }, tab: "members" });
    expect(resolveAdminTab("backup", false).tab).toBe("members");
    expect(resolveAdminTab("backup", true)).toMatchObject({ group: { id: "instance" }, tab: "backup" });
    expect(resolveAdminTab("gibtsnicht", true).tab).toBe("members");
  });
});
