/**
 * Kürzel je Plattform: Unter Windows/Linux ist Mod = Strg, ⌃⌥X vom Mac fällt dort mit Mod+Alt+X zusammen
 * (Strg+Alt+K, +V, +T waren doppelt belegt). Der Test lädt das Modul mit vorgetäuschter Plattform neu, damit
 * beide Seiten unabhängig vom Rechner geprüft werden, auf dem er läuft.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

type Modul = typeof import("../src/shortcuts.ts");

async function laden(platform: string): Promise<Modul> {
  vi.resetModules();
  vi.stubGlobal("navigator", { ...globalThis.navigator, platform, language: "de-DE", languages: ["de-DE"] });
  return import("../src/shortcuts.ts");
}

const key = (k: string, code: string, mods: Partial<Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">> = {}) =>
  ({ key: k, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe("Kürzel je Plattform", () => {
  for (const platform of ["MacIntel", "Win32", "Linux x86_64"]) {
    it(`${platform}: keine Standardbelegung ist doppelt vergeben`, async () => {
      const m = await laden(platform);
      expect(m.IS_MAC).toBe(platform === "MacIntel");
      const dupes = m.COMMANDS.flatMap((c) => c.keys.flatMap((b) => m.conflictsOf(c.id, b).map((o) => `${c.id} ↔ ${o.id} (${b})`)));
      expect(dupes).toEqual([]);
    });
  }

  it("Windows: Strg+Alt+K/V/T gehören Komponente, Eigenschaften einfügen und Text zentrieren", async () => {
    const m = await laden("Win32");
    const ca = { ctrlKey: true, altKey: true };
    const alle = m.COMMANDS.map((c) => c.id);
    expect(m.commandFor(key("k", "KeyK", ca), alle)).toBe("component.create");
    expect(m.commandFor(key("v", "KeyV", ca), alle)).toBe("edit.pasteProps");
    expect(m.commandFor(key("t", "KeyT", ca), alle)).toBe("text.alignCenter");
    expect(m.matches(key("K", "KeyK", { ...ca, shiftKey: true }), "edit.aiChat")).toBe(true);
    expect(m.matches(key("T", "KeyT", { ...ca, shiftKey: true }), "align.tidy")).toBe(true);
    expect(m.matches(key("V", "KeyV", { altKey: true, shiftKey: true }), "align.vertical")).toBe(true);
    expect(m.matches(key("H", "KeyH", { altKey: true, shiftKey: true }), "align.horizontal")).toBe(true);
  });

  it("Mac: ⌃⌥K/T/H/V wie bisher", async () => {
    const m = await laden("MacIntel");
    const ca = { ctrlKey: true, altKey: true };
    expect(m.matches(key("k", "KeyK", ca), "edit.aiChat")).toBe(true);
    expect(m.matches(key("t", "KeyT", ca), "align.tidy")).toBe(true);
    expect(m.matches(key("v", "KeyV", ca), "align.vertical")).toBe(true);
    expect(m.matches(key("h", "KeyH", ca), "align.horizontal")).toBe(true);
    expect(m.matches(key("k", "KeyK", { metaKey: true, altKey: true }), "component.create")).toBe(true);
  });
});
