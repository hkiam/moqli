import { describe, expect, it } from "vitest";
import { groupChecks, summarizeChecks, type CheckItem } from "../src/index.ts";

const item = (severity: CheckItem["severity"], rule: string, name: string, address = name): CheckItem => ({ severity, rule, name, address, message: `${rule} ${name}` });

describe("Prüfbefunde zusammenfassen", () => {
  const list = [
    item("info", "off-grid", "Zeile"), item("warning", "hardcoded-color", "Karte", "1"), item("error", "missing-name", "Icon button", "a"),
    item("warning", "hardcoded-color", "Karte", "2"), item("warning", "hardcoded-color", "Kopf"), item("error", "missing-name", "Icon button", "b"),
    item("warning", "unlinked-style", "Titel"), item("error", "contrast", "Hinweis"),
  ];

  it("ordnet nach Schwere, dann nach Häufigkeit; gleichnamige Ebenen werden eine Zeile", () => {
    const g = groupChecks(list);
    expect(g.map((x) => `${x.severity}:${x.rule}:${x.count}`)).toEqual(["error:missing-name:2", "error:contrast:1", "warning:hardcoded-color:3", "warning:unlinked-style:1", "info:off-grid:1"]);
    expect(g[0]!.entries).toEqual([{ name: "Icon button", items: [list[2], list[5]] }]);
    expect(g[2]!.entries.map((e) => [e.name, e.items.map((i) => i.address)])).toEqual([["Karte", ["1", "2"]], ["Kopf", ["Kopf"]]]);
  });

  it("zählt je Schwere", () => {
    expect(summarizeChecks(list)).toEqual({ errors: 3, warnings: 4, infos: 1, total: 8 });
    expect(groupChecks([])).toEqual([]);
  });
});
