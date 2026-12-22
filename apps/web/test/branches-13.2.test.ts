import { describe, expect, it } from "vitest";
import { branchImageUrl, compareImages, compareTargets, reviewRequestNote } from "../src/branchcompare.ts";

describe("Branch-Vergleich (Welle 13.2)", () => {
  it("fasst Änderungen je oberster Ebene zusammen und erkennt neue und gelöschte Frames", () => {
    const f1 = { id: "1:1", name: "Start" }, f2 = { id: "1:2", name: "Neu" }, f3 = { id: "1:3", name: "Weg" };
    const targets = compareTargets([
      { id: "2:1", name: "Titel", change: "changed", frame: f1 },
      { id: "2:2", name: "Knopf", change: "added", frame: f1 },
      { id: "1:2", name: "Neu", change: "added", frame: f2 },
      { id: "2:3", name: "Kind", change: "added", frame: f2 },
      { id: "1:3", name: "Weg", change: "removed", frame: f3 },
      { id: "0:1", name: "Seite", change: "changed", frame: null },
    ]);
    expect(targets).toEqual([
      { id: "1:1", name: "Start", status: "changed", count: 2 },
      { id: "1:2", name: "Neu", status: "added", count: 2 },
      { id: "1:3", name: "Weg", status: "removed", count: 1 },
    ]);
  });

  it("baut Bildquellen vorher/nachher je Seite", () => {
    expect(branchImageUrl("b", "base", "1:1")).toBe("/api/files/b/branch/render.png?side=base&node=1%3A1&scale=1");
    const img = compareImages("b", "main", "1:1");
    expect(img).toMatchObject({ beforeLabel: "Bei der Abzweigung", afterLabel: "In der Hauptdatei" });
    expect(img.after).toContain("side=main");
    expect(compareImages("b", "branch", "1:1").afterLabel).toBe("Im Branch");
  });

  it("meldet nach dem Anfragen, ob E-Mails verschickt wurden", () => {
    expect(reviewRequestNote({ requested: [], mailed: false })).toBe("Review angefragt");
    expect(reviewRequestNote({ requested: ["a"], mailed: true })).toBe("Review angefragt – E-Mail an eine prüfende Person verschickt");
    expect(reviewRequestNote({ requested: ["a", "b"], mailed: true })).toBe("Review angefragt – E-Mail an 2 Prüfende verschickt");
    expect(reviewRequestNote({ requested: ["a", "b"], mailed: false })).toContain("2 Prüfende sehen die Anfrage in der Glocke");
  });
});
