import { describe, expect, it } from "vitest";
import { chatHistory, fitSize, type ChatMessage } from "../src/AiChat.tsx";

describe("chatHistory", () => {
  it("nimmt Fehler und laufende Antworten heraus, nennt Bilder und den Ausgang von Vorschlägen", () => {
    const list: ChatMessage[] = [
      { id: "1", role: "user", text: "Bau das nach", images: ["data:image/png;base64,AA=="] },
      { id: "2", role: "assistant", text: "Login angelegt.", ops: [{ op: "delete", id: "x" }], summary: "Login-Frame", outcome: "discarded" },
      { id: "3", role: "assistant", text: "KI-Anbieter: 500", error: true },
      { id: "4", role: "user", text: "Mach ihn breiter", imageCount: 2 },
      { id: "5", role: "assistant", text: "Breiter.", ops: [{ op: "delete", id: "y" }] },
      { id: "6", role: "assistant", text: "Ich schreib", streaming: true },
    ];
    expect(chatHistory(list, { "2": "applied" })).toEqual([
      { role: "user", content: "Bau das nach\n[1 Bild angehängt]" },
      { role: "assistant", content: "Login angelegt.\n[Vorschlag mit 1 Befehlen (Login-Frame): angewendet]" },
      { role: "user", content: "Mach ihn breiter\n[2 Bilder angehängt]" },
      { role: "assistant", content: "Breiter.\n[Vorschlag mit 1 Befehlen: noch offen]" },
    ]);
  });
});

describe("fitSize", () => {
  it("verkleinert auf die längste Seite, vergrößert nie", () => {
    expect(fitSize(3200, 1600)).toEqual({ w: 1600, h: 800 });
    expect(fitSize(900, 2400)).toEqual({ w: 600, h: 1600 });
    expect(fitSize(400, 300)).toEqual({ w: 400, h: 300 });
  });
});
