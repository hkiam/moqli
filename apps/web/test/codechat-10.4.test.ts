import { describe, expect, it } from "vitest";
import type { CodeChatMessage } from "@moqli/model";
import { appendChat, applyProposal, chatHistory, lineDiff, MAX_CHAT, repoFrom, setProposalStatus } from "../src/codechat.ts";

const msg = (i: number, extra: Partial<CodeChatMessage> = {}): CodeChatMessage => ({ role: i % 2 ? "assistant" : "user", content: `m${i}`, at: i, ...extra });

describe("Chat der Code-Ebene", () => {
  it("Verlauf wird begrenzt fortgeschrieben", () => {
    const list = Array.from({ length: MAX_CHAT }, (_, i) => msg(i));
    const next = appendChat(list, msg(100), msg(101));
    expect(next).toHaveLength(MAX_CHAT);
    expect(next.at(-1)!.content).toBe("m101");
    expect(appendChat(undefined, msg(0))).toEqual([msg(0)]);
  });

  it("Verlauf für die Anfrage vermerkt Vorschläge statt Code", () => {
    const h = chatHistory([msg(0), msg(1, { proposal: { source: "x", status: "applied" } }), msg(3, { proposal: { source: "y", status: "open" } })]);
    expect(h).toEqual([
      { role: "user", content: "m0" },
      { role: "assistant", content: "m1\n[Codevorschlag übernommen]" },
      { role: "assistant", content: "m3\n[Codevorschlag offen]" },
    ]);
    expect(chatHistory(Array.from({ length: 30 }, (_, i) => msg(i)))).toHaveLength(12);
  });

  it("Vorschlag übernehmen bzw. verwerfen", () => {
    const list = [msg(1, { proposal: { source: "a", status: "open" } }), msg(2)];
    expect(setProposalStatus(list, 1, "applied")[0]!.proposal!.status).toBe("applied");
    expect(setProposalStatus(list, 2, "discarded")[1]).toEqual(msg(2));
    const code = { source: "alt", css: ".a{}", props: { n: 1 }, repo: { url: "https://git.example.test/a.git", branch: "main" } };
    expect(applyProposal(code, { source: "neu" })).toEqual({ ...code, source: "neu" });
    expect(applyProposal(code, { source: "neu", css: ".b{}" })).toEqual({ ...code, source: "neu", css: ".b{}" });
    expect(applyProposal({ source: "alt" }, { source: "neu", css: "  " })).toEqual({ source: "neu" });
  });

  it("Repository aus den Feldern, Umfang einer Änderung", () => {
    expect(repoFrom(" https://git.example.test/a.git ", " feature/x ", "")).toEqual({ url: "https://git.example.test/a.git", branch: "feature/x" });
    expect(repoFrom("", "main", "src")).toBeUndefined();
    expect(lineDiff("a\nb\nc", "a\nB\nc\nd")).toEqual({ added: 2, removed: 1 });
    expect(lineDiff("x", "x")).toEqual({ added: 0, removed: 0 });
  });
});
