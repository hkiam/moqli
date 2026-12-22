import { describe, expect, it } from "vitest";
import { ago, freshnessText, pollDelay } from "../src/libstats.ts";

const now = Date.parse("2026-11-24T12:00:00Z");
const f = (computedAt: string | null, pending = 0) => ({ computedAt, pending, cached: 0, computed: 0 });

describe("Stand der Bibliotheksanalyse (Welle 17.2)", () => {
  it("nennt das Alter des ältesten Werts", () => {
    expect(ago("2026-11-24T11:59:30Z", now)).toBe("gerade eben");
    expect(ago("2026-11-24T11:55:00Z", now)).toBe("vor 5 Min.");
    expect(ago("2026-11-24T09:00:00Z", now)).toBe("vor 3 Std.");
    expect(ago("2026-11-23T11:00:00Z", now)).toBe("vor 1 Tag");
    expect(ago("2026-11-20T11:00:00Z", now)).toBe("vor 4 Tagen");
    expect(freshnessText(f("2026-11-24T11:48:00Z"), now)).toEqual({ stand: "Stand: vor 12 Min.", pending: null });
    expect(freshnessText(f(null), now).stand).toBe("Stand: noch nicht berechnet");
  });

  it("meldet Dateien in Neuberechnung und lädt dann mit wachsendem Abstand nach", () => {
    expect(freshnessText(f("2026-11-24T11:59:00Z", 1), now).pending).toBe("1 Datei wird im Hintergrund neu berechnet …");
    expect(freshnessText(f("2026-11-24T11:59:00Z", 40), now).pending).toBe("40 Dateien werden im Hintergrund neu berechnet …");
    expect(pollDelay(f(null, 0), 0)).toBeNull();
    expect(pollDelay(f(null, 3), 0)).toBe(1500);
    expect(pollDelay(f(null, 3), 1)).toBe(3000);
    expect(pollDelay(f(null, 3), 9)).toBe(10_000);
  });
});
