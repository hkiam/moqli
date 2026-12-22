import { describe, expect, it } from "vitest";
import { mentionedAgent } from "../src/Agents.tsx";

describe("mentionedAgent", () => {
  const agents = [{ name: "Prüfer" }, { name: "Prüfer Pro" }, { name: "Texte" }];
  it("erkennt @Name am Anfang und liefert den Rest", () => {
    expect(mentionedAgent("@texte übersetz die Auswahl", agents)).toEqual({ agent: agents[2], rest: "übersetz die Auswahl" });
    expect(mentionedAgent("  @Prüfer: schau mal", agents)).toEqual({ agent: agents[0], rest: "schau mal" });
  });
  it("nimmt den längsten passenden Namen", () => {
    expect(mentionedAgent("@Prüfer Pro bitte prüfen", agents)?.agent).toBe(agents[1]);
  });
  it("nur der Name schaltet um, ohne Rest", () => {
    expect(mentionedAgent("@Texte", agents)).toEqual({ agent: agents[2], rest: "" });
  });
  it("ignoriert unbekannte Namen, halbe Wörter und @ mitten im Text", () => {
    expect(mentionedAgent("@Textel mach was", agents)).toBeUndefined();
    expect(mentionedAgent("schreib an @Texte", agents)).toBeUndefined();
    expect(mentionedAgent("@Unbekannt", agents)).toBeUndefined();
  });
});
