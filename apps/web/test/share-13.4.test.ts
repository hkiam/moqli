import { describe, expect, it } from "vitest";
import { overflowLabel, splitPresence } from "../src/presenceoverflow.ts";

const people = (n: number) => Array.from({ length: n }, (_, i) => ({ clientId: `c${i + 1}` }));
const ids = (l: { clientId: string }[]) => l.map((p) => p.clientId);

describe("Avatar-Überlauf im Kopf", () => {
  it("bis zur Höchstzahl alle, darüber Plätze minus eins und „+n“", () => {
    expect(splitPresence(people(5), 5)).toEqual({ shown: people(5), rest: [] });
    const r = splitPresence(people(7), 5);
    expect(ids(r.shown)).toEqual(["c1", "c2", "c3", "c4"]);
    expect(ids(r.rest)).toEqual(["c5", "c6", "c7"]);
    expect(overflowLabel(r.rest.length)).toBe("+3");
    expect(overflowLabel(150)).toBe("+99");
  });

  it("wem ich folge und wer präsentiert, bleibt sichtbar; Reihenfolge bleibt", () => {
    const r = splitPresence(people(8), 5, ["c7", undefined, "c8"]);
    expect(ids(r.shown)).toEqual(["c1", "c2", "c7", "c8"]);
    expect(ids(r.rest)).toEqual(["c3", "c4", "c5", "c6"]);
    expect(r.shown.length + r.rest.length).toBe(8);
  });
});
