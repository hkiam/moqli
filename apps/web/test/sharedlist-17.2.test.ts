import { describe, expect, it } from "vitest";
import type { SharedItem } from "../src/api.ts";
import { parseSharedPrefs, searchShared, sharedByText, sharedDefaultDir, sortShared } from "../src/sharedlist.ts";

const item = (p: Partial<SharedItem>): SharedItem => ({
  kind: "file", id: p.name ?? "x", name: "X", orgId: "o", orgName: "Testorg", projectId: "p", project: "Marketing", role: "viewer", team: null,
  sharedBy: { id: "u", name: "Olga" }, sharedAt: "2026-11-01T00:00:00Z", guest: false, ...p,
});
const list = [
  item({ name: "Zebra", role: "editor", sharedAt: "2026-11-20T00:00:00Z", sharedBy: { id: "b", name: "Bernd" } }),
  item({ name: "Apfel", role: "commenter", sharedAt: "2026-11-02T00:00:00Z", team: "Design" }),
  item({ kind: "project", name: "Kampagne", project: "Kampagne", role: "viewer", sharedAt: null, sharedBy: null }),
  item({ name: "äpfel 10", role: "viewer", sharedAt: "2026-11-10T00:00:00Z" }),
];
const names = (l: SharedItem[]) => l.map((i) => i.name);

describe("Mit mir geteilt – Liste (Welle 17.2)", () => {
  it("sortiert nach Name, geteilt am (unbekannt zuletzt), Rolle und geteilt von", () => {
    expect(names(sortShared(list, { sort: "name", dir: "asc", kind: "all" }))).toEqual(["Apfel", "äpfel 10", "Kampagne", "Zebra"]);
    expect(names(sortShared(list, { sort: "sharedAt", dir: "desc", kind: "all" }))).toEqual(["Zebra", "äpfel 10", "Apfel", "Kampagne"]);
    expect(names(sortShared(list, { sort: "sharedAt", dir: "asc", kind: "all" }))).toEqual(["Apfel", "äpfel 10", "Zebra", "Kampagne"]);
    expect(names(sortShared(list, { sort: "role", dir: "desc", kind: "all" }))).toEqual(["Zebra", "Apfel", "äpfel 10", "Kampagne"]);
    expect(names(sortShared(list, { sort: "sharedBy", dir: "asc", kind: "all" }))).toEqual(["Zebra", "äpfel 10", "Apfel", "Kampagne"]);
    expect(sharedDefaultDir("name")).toBe("asc");
    expect(sharedDefaultDir("sharedAt")).toBe("desc");
  });

  it("filtert nach Art und sucht über Name, Projekt, Person und Team ohne Akzente", () => {
    expect(names(sortShared(list, { sort: "name", dir: "asc", kind: "project" }))).toEqual(["Kampagne"]);
    expect(names(sortShared(list, { sort: "name", dir: "asc", kind: "file" }))).toHaveLength(3);
    expect(names(searchShared(list, "apfel"))).toEqual(["Apfel", "äpfel 10"]);
    expect(names(searchShared(list, "design"))).toEqual(["Apfel"]);
    expect(names(searchShared(list, "bernd zeb"))).toEqual(["Zebra"]);
    expect(names(searchShared(list, "marketing"))).toHaveLength(3);
    expect(searchShared(list, "  ")).toBe(list);
  });

  it("zeigt Team und unbekannte Herkunft, liest Einstellungen robust", () => {
    expect(sharedByText(list[1]!)).toBe("Olga (Team Design)");
    expect(sharedByText(list[2]!)).toBe("Unbekannt");
    expect(parseSharedPrefs(null)).toEqual({ sort: "sharedAt", dir: "desc", kind: "all" });
    expect(parseSharedPrefs('{"sort":"role","dir":"asc","kind":"project"}')).toEqual({ sort: "role", dir: "asc", kind: "project" });
    expect(parseSharedPrefs('{"sort":"quatsch"}').sort).toBe("sharedAt");
    expect(parseSharedPrefs("kaputt").kind).toBe("all");
  });
});
