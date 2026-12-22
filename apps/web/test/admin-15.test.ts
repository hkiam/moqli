import { describe, expect, it } from "vitest";
import { deliveryStatus, describeUserAgent, disableText, filterMembers, fmtDuration, roleChangeText } from "../src/admin15.ts";
import type { Member } from "../src/api.ts";

const members: Member[] = [
  { id: "1", name: "Olga Müller", email: "olga@firma.de", role: "owner" },
  { id: "2", name: "Ida Kern", email: "ida@extern.org", role: "guest", expiresAt: "2026-12-01T00:00:00Z" },
  { id: "3", name: "Max Weber", email: "max@firma.de", role: "admin", disabled: true },
  { id: "4", name: "Mia Lang", email: "mia@firma.de", role: "member" },
];

describe("Mitgliedersuche (Welle 15.3)", () => {
  const ids = (q: string) => filterMembers(members, q).map((m) => m.id);
  it("sucht in Name, E-Mail und Rolle, ohne Groß-/Kleinschreibung und Akzente", () => {
    expect(ids("")).toEqual(["1", "2", "3", "4"]);
    expect(ids("muller")).toEqual(["1"]);
    expect(ids("EXTERN")).toEqual(["2"]);
    expect(ids("gast")).toEqual(["2"]);
    expect(ids("admin")).toEqual(["3"]);
    expect(ids("Administration")).toEqual(["3"]);
    expect(ids("firma mitglied")).toEqual(["4"]);
    expect(ids("deaktiviert")).toEqual(["3"]);
    expect(ids("befristet")).toEqual(["2"]);
    expect(ids("niemand")).toEqual([]);
  });
});

describe("Bestätigungstexte", () => {
  it("Rollenwechsel nennt alte und neue Rolle und Folgen", () => {
    const t = roleChangeText("Mia", "member", "owner");
    expect(t.title).toBe("Rolle von Mia ändern?");
    expect(t.body).toContain("Mitglied → Eigentümer");
    expect(t.body).toContain("Eigentümer können alles verwalten");
    expect(roleChangeText("Ida", "guest", "member").body).toContain("belegt einen Platz");
    expect(disableText("Max").body).toContain("abgemeldet");
  });
});

describe("Geräte aus dem User-Agent", () => {
  it("erkennt verbreitete Browser und Systeme", () => {
    expect(describeUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36").label).toBe("Chrome auf Windows");
    expect(describeUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15").label).toBe("Safari auf macOS");
    expect(describeUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36 Edg/130.0").label).toBe("Edge auf Windows");
    expect(describeUserAgent("Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0").label).toBe("Firefox auf Linux");
    const phone = describeUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1");
    expect(phone).toMatchObject({ label: "Safari auf iPhone", kind: "mobile" });
    expect(describeUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36")).toMatchObject({ label: "Chrome auf Android", kind: "mobile" });
    expect(describeUserAgent("Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/130.0 Safari/537.36").kind).toBe("tablet");
    expect(describeUserAgent("curl/8.4.0").label).toBe("curl");
    expect(describeUserAgent(null).label).toBe("Unbekanntes Gerät");
  });
});

describe("Webhook-Zustellungen", () => {
  it("Status und Dauer", () => {
    expect(deliveryStatus({ status: 200, error: null })).toEqual({ text: "200", color: "success" });
    expect(deliveryStatus({ status: 500, error: "HTTP 500" })).toEqual({ text: "500", color: "danger" });
    expect(deliveryStatus({ status: 302, error: "Weiterleitung" }).color).toBe("warning");
    expect(deliveryStatus({ status: null, error: "fetch failed" })).toEqual({ text: "Fehler", color: "danger" });
    expect(fmtDuration(85)).toBe("85 ms");
    expect(fmtDuration(1234)).toBe("1,2 s");
  });
});
