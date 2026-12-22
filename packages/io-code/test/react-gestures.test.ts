import { describe, expect, it } from "vitest";
import { PROJECT_RUNTIME, PROJECT_RUNTIME_CSS } from "../src/react-runtime.ts";

describe("React-Laufzeit: Gesten und Sheets", () => {
  it("kennt Wischen, langes Drücken, Ziehen zum Aktualisieren und Sheets", () => {
    for (const t of ["swipe-left", "swipe-right", "swipe-up", "swipe-down", "long-press", "pull-to-refresh"]) expect(PROJECT_RUNTIME).toContain(`"${t}"`);
    expect(PROJECT_RUNTIME).toContain("moqli-sheet");
    expect(PROJECT_RUNTIME).toContain("onPointerDown={onPointerDown}");
    expect(PROJECT_RUNTIME_CSS).toMatch(/\.moqli-sheet \{[^}]*border-radius: 12px 12px 0 0/);
    expect(PROJECT_RUNTIME_CSS).toContain(".moqli-grabber::after");
  });
});

describe("React-Laufzeit: Ziehen", () => {
  it("löst „Ziehen“ erst nach Bewegung aus, nicht beim Klick", () => {
    expect(PROJECT_RUNTIME).toContain('fire(find(e.target, ["click"]));');
    expect(PROJECT_RUNTIME).not.toContain('["click", "drag"]');
    expect(PROJECT_RUNTIME).toContain('const drag = find(g.target, ["drag"]);');
    expect(PROJECT_RUNTIME).toContain("if (g.done || g.dragged) return;");
  });
});

describe("React-Laufzeit: Tastenauslöser", () => {
  it("hört auf Tasten des sichtbaren Bildschirms", () => {
    expect(PROJECT_RUNTIME).toContain("function keyMatches(");
    expect(PROJECT_RUNTIME).toContain('x.trigger === "key" && keyMatches(e, x.key)');
  });
});

describe("React-Laufzeit: Overlays und Sichtbarkeit", () => {
  it("setzt Overlay-Lage und Sichtbarkeit aus Variablen", () => {
    expect(PROJECT_RUNTIME).toContain("function overlayStyle(");
    expect(PROJECT_RUNTIME).toContain("closeOnOutside === false");
    expect(PROJECT_RUNTIME).toContain("p === \"manual\" && anchor");
    expect(PROJECT_RUNTIME).toContain('querySelectorAll("[data-visible-var]")');
  });
});
