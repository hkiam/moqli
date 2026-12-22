/** Glocke (Welle 11.5): Live-Ereignisse, lokal gelesen markieren, Zähler */
import { describe, expect, it } from "vitest";
import { applyBellEvent, badgeText, EMPTY_BELL, markLocal, parseBellEvent, visibleItems, type BellState, type NotificationItem } from "../src/bell.ts";

const n = (id: string, read = false): NotificationItem => ({ id, kind: "mention", title: `T${id}`, body: "", link: `/file/f?comment=${id}`, file: null, actor: null, createdAt: "2026-11-23T10:00:00Z", read });
const state = (items: NotificationItem[]): BellState => ({ items, unread: items.filter((x) => !x.read).length, loaded: true });

describe("applyBellEvent", () => {
  it("hello setzt den Zähler, notification stellt vorn an (ohne Doppelte)", () => {
    let s = applyBellEvent(EMPTY_BELL, { type: "hello", unread: 4 });
    expect(s.unread).toBe(4);
    s = applyBellEvent(state([n("a")]), { type: "notification", notification: n("b"), unread: 2 });
    expect(s.items.map((x) => x.id)).toEqual(["b", "a"]);
    expect(applyBellEvent(s, { type: "notification", notification: n("b"), unread: 2 }).items).toHaveLength(2);
    expect(applyBellEvent(s, { type: "notification", notification: null, unread: 5 })).toMatchObject({ unread: 5, items: s.items });
  });
  it("read: einzelne bzw. alle, auch wieder ungelesen", () => {
    const s = state([n("a"), n("b")]);
    expect(applyBellEvent(s, { type: "read", unread: 1, ids: ["a"], read: true }).items.map((x) => x.read)).toEqual([true, false]);
    expect(applyBellEvent(s, { type: "read", unread: 0, all: true }).items.every((x) => x.read)).toBe(true);
    const r = state([n("a", true)]);
    expect(applyBellEvent(r, { type: "read", unread: 1, ids: ["a"], read: false }).items[0]!.read).toBe(false);
  });
});

describe("markLocal und Anzeige", () => {
  it("zählt nur tatsächlich geänderte herunter", () => {
    const s = state([n("a"), n("b"), n("c", true)]);
    expect(markLocal(s, { ids: ["a", "c"] })).toMatchObject({ unread: 1 });
    expect(markLocal(s, { all: true })).toMatchObject({ unread: 0 });
    expect(visibleItems(markLocal(s, { ids: ["a"] }), "unread").map((x) => x.id)).toEqual(["b"]);
    expect(visibleItems(s, "all")).toHaveLength(3);
  });
  it("Zähler am Symbol", () => {
    expect(badgeText(0)).toBe("");
    expect(badgeText(7)).toBe("7");
    expect(badgeText(120)).toBe("99+");
  });
  it("SSE-Nachrichten lesen", () => {
    expect(parseBellEvent("hello", '{"unread":3}')).toEqual({ type: "hello", unread: 3 });
    expect(parseBellEvent("read", '{"unread":0,"all":true}')).toEqual({ type: "read", unread: 0, all: true });
    expect(parseBellEvent("notification", JSON.stringify({ unread: 1, notification: n("x") }))).toMatchObject({ type: "notification", notification: { id: "x" } });
    expect(parseBellEvent("presence", '{"unread":1}')).toBeUndefined();
    expect(parseBellEvent("hello", "kaputt")).toBeUndefined();
  });
});
