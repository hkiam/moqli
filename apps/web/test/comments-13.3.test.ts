import { describe, expect, it } from "vitest";
import type { Comment } from "../src/api.ts";
import { activeFilters, fmtSize, groupByPage, isUnread, lastActivity, listThreads, matchesQuery, NO_FILTER, unreadIds, type ThreadLike } from "../src/commentfilter.ts";

const ME = "me", ANNA = "anna";
let n = 0;
function c(p: Partial<Comment> & { at: string; by?: string }): Comment {
  const { at, by = ANNA, ...rest } = p;
  return { id: `c${++n}`, threadId: null, author: { id: by, name: by === ME ? "Ich" : "Anna" }, body: "", pageId: "p1", nodeAddress: null, x: 0, y: 0,
    resolved: false, createdAt: at, editedAt: null, mentions: [], ...rest };
}
const t = (root: Comment, ...replies: Comment[]): ThreadLike => ({ root, replies: replies.map((r) => ({ ...r, threadId: root.id })) });
const reads = (map: Record<string, string> = {}) => ({ since: "2026-01-01T00:00:00.000Z", reads: map });

describe("Kommentare: ungelesen", () => {
  it("fremde Kommentare nach dem letzten Lesen und nach dem Stichtag", () => {
    const a = t(c({ at: "2026-02-01T10:00:00.000Z" }));
    expect(isUnread(a, ME, reads())).toBe(true);
    expect(isUnread(a, ME, reads({ [a.root.id]: "2026-02-01T11:00:00.000Z" }))).toBe(false);
    // vor dem Stichtag: gelesen
    expect(isUnread(t(c({ at: "2025-12-01T00:00:00.000Z" })), ME, reads())).toBe(false);
    // eigene Kommentare machen nichts ungelesen
    expect(isUnread(t(c({ at: "2026-02-01T10:00:00.000Z", by: ME })), ME, reads())).toBe(false);
    // neue Antwort nach dem Lesen
    const b = t(c({ at: "2026-02-01T10:00:00.000Z", by: ME }), c({ at: "2026-02-03T10:00:00.000Z" }));
    expect(isUnread(b, ME, reads({ [b.root.id]: "2026-02-02T00:00:00.000Z" }))).toBe(true);
    // ohne Konto oder Stichtag nie ungelesen
    expect(isUnread(a, undefined, reads())).toBe(false);
    expect(isUnread(a, ME, { since: null, reads: {} })).toBe(false);
    expect([...unreadIds([a, b], ME, reads())]).toEqual([a.root.id, b.root.id]);
  });
});

describe("Kommentare: Filter, Suche, Sortierung", () => {
  const pages = new Map([["p1", "Start"], ["p2", "Details"]]);
  const alt = t(c({ at: "2026-02-01T10:00:00.000Z", body: "Abstand prüfen", pageId: "p2" }), c({ at: "2026-02-05T10:00:00.000Z", body: "erledigt", by: ME }));
  const mitte = t(c({ at: "2026-02-03T10:00:00.000Z", body: "Farbe zu hell", attachments: [{ id: "a", name: "screenshot.png", mime: "image/png", size: 10 }] }));
  const neu = t(c({ at: "2026-02-04T10:00:00.000Z", body: "Text @Ich", mentions: [ME], pageId: "p2" }));
  const erledigt = t(c({ at: "2026-02-02T10:00:00.000Z", body: "alt", resolved: true }));
  const all = [alt, mitte, neu, erledigt];
  const base = { filter: NO_FILTER, query: "", sort: "newest" as const, me: ME, pageId: "p1", unread: new Set([mitte.root.id]), pages };
  const ids = (l: ThreadLike[]) => l.map((x) => x.root.body);

  it("Sortierung: neueste Aktivität, älteste, ungelesene zuerst, nach Seite", () => {
    expect(lastActivity(alt)).toBe("2026-02-05T10:00:00.000Z");
    expect(ids(listThreads(all, base))).toEqual(["Abstand prüfen", "Text @Ich", "Farbe zu hell"]);
    expect(ids(listThreads(all, { ...base, sort: "oldest" }))).toEqual(["Abstand prüfen", "Farbe zu hell", "Text @Ich"]);
    expect(ids(listThreads(all, { ...base, sort: "unread" }))).toEqual(["Farbe zu hell", "Abstand prüfen", "Text @Ich"]);
    const byPage = listThreads(all, { ...base, sort: "page" });
    expect(ids(byPage)).toEqual(["Farbe zu hell", "Abstand prüfen", "Text @Ich"]);
    expect(groupByPage(byPage, pages).map((g) => [g.name, g.threads.length])).toEqual([["Start", 1], ["Details", 2]]);
  });

  it("Filter: erledigte, ungelesen, nur meine, aktuelle Seite", () => {
    expect(ids(listThreads(all, { ...base, filter: { ...NO_FILTER, resolved: true } }))).toContain("alt");
    expect(ids(listThreads(all, { ...base, filter: { ...NO_FILTER, unread: true } }))).toEqual(["Farbe zu hell"]);
    // beteiligt: geantwortet oder erwähnt
    expect(ids(listThreads(all, { ...base, filter: { ...NO_FILTER, mine: true } }))).toEqual(["Abstand prüfen", "Text @Ich"]);
    expect(ids(listThreads(all, { ...base, filter: { ...NO_FILTER, page: true } }))).toEqual(["Farbe zu hell"]);
    expect(activeFilters({ unread: true, mine: true, page: false, resolved: true })).toBe(2);
  });

  it("Suche: Text, Antworten, Namen, Anhänge und Seite; alle Wörter", () => {
    expect(matchesQuery(alt, "ERLEDIGT")).toBe(true);
    expect(matchesQuery(mitte, "screenshot")).toBe(true);
    expect(matchesQuery(mitte, "anna farbe")).toBe(true);
    expect(matchesQuery(mitte, "anna blau")).toBe(false);
    expect(ids(listThreads(all, { ...base, query: "details" }))).toEqual(["Abstand prüfen", "Text @Ich"]);
  });

  it("Größen", () => {
    expect(fmtSize(512)).toBe("512 B");
    expect(fmtSize(2048)).toBe("2 KB");
    expect(fmtSize(1.5 * 1024 * 1024)).toBe("1,5 MB");
  });
});
