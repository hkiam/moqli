import { describe, expect, it } from "vitest";
import { filterCandidates, type PickCandidate } from "../src/AccessPanel.tsx";

describe("filterCandidates", () => {
  const list: PickCandidate[] = [
    { kind: "user", id: "1", name: "Edda Ernst", detail: "edda@example.org" },
    { kind: "user", id: "2", name: "Moritz Maier", detail: "moritz@partner.example · Gast" },
    { kind: "team", id: "3", name: "Team Design", detail: "4 Personen" },
  ];
  it("sucht in Name, E-Mail und Team, ohne Groß-/Kleinschreibung", () => {
    expect(filterCandidates(list, "edd").map((c) => c.id)).toEqual(["1"]);
    expect(filterCandidates(list, "PARTNER").map((c) => c.id)).toEqual(["2"]);
    expect(filterCandidates(list, "design").map((c) => c.id)).toEqual(["3"]);
    expect(filterCandidates(list, "  ").map((c) => c.id)).toEqual(["1", "2", "3"]);
    expect(filterCandidates(list, "", 2)).toHaveLength(2);
    expect(filterCandidates(list, "niemand")).toEqual([]);
  });
});
