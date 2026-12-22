import { describe, expect, it } from "vitest";
import { mergeInherited } from "../src/AccessPanel.tsx";

describe("Teilen: geerbte Zugriffe", () => {
  it("zeigt jede Person einmal mit dem höchsten geltenden Recht und allen Herkünften", () => {
    const m = mergeInherited([
      { kind: "user", id: "a", name: "Ada", role: "owner", source: "org", active: true },
      { kind: "user", id: "a", name: "Ada", role: "admin", source: "project", active: true },
      { kind: "user", id: "b", name: "Ben", role: "editor", source: "project", active: false },
      { kind: "user", id: "b", name: "Ben", role: "viewer", source: "default", active: true },
    ]);
    expect(m).toHaveLength(2);
    expect(m[0]).toMatchObject({ id: "a", role: "owner", active: true });
    expect(m[0]!.sources.map((s) => s.source)).toEqual(["org", "project"]);
    // nicht geltende Quelle (eingeschränkte Datei) zählt nicht für das Recht
    expect(m[1]).toMatchObject({ id: "b", role: "viewer", active: true });
  });
});
