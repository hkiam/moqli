import { describe, expect, it } from "vitest";
import { NO_FILTER, readCommentView, writeCommentView } from "../src/commentfilter.ts";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("Kommentarfilter für die Sitzung merken (Nachlese)", () => {
  it("ohne Speicher oder Eintrag: kein Filter, Neueste zuerst", () => {
    expect(readCommentView(undefined)).toEqual({ filter: NO_FILTER, sort: "newest" });
    expect(readCommentView(memory())).toEqual({ filter: NO_FILTER, sort: "newest" });
  });
  it("Filter und Sortierung überstehen Schließen und Öffnen", () => {
    const s = memory();
    const view = { filter: { unread: true, mine: false, page: true, resolved: true }, sort: "unread" as const };
    writeCommentView(s, view);
    expect(readCommentView(s)).toEqual(view);
  });
  it("kaputte oder fremde Einträge fallen auf den Standard zurück", () => {
    const s = memory();
    s.setItem("moqli.comments.view", "{kaputt");
    expect(readCommentView(s)).toEqual({ filter: NO_FILTER, sort: "newest" });
    s.setItem("moqli.comments.view", JSON.stringify({ filter: { unread: "ja", mine: true }, sort: "toString" }));
    expect(readCommentView(s)).toEqual({ filter: { ...NO_FILTER, mine: true }, sort: "newest" });
  });
  it("gesperrter Speicher wirft nicht", () => {
    const broken = { getItem: () => { throw new Error("gesperrt"); }, setItem: () => { throw new Error("voll"); } };
    expect(() => writeCommentView(broken, { filter: NO_FILTER, sort: "page" })).not.toThrow();
    expect(readCommentView(broken).sort).toBe("newest");
  });
});
