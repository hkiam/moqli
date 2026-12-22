import { describe, expect, it } from "vitest";
import type { CodeChatMessage, CodeLayer } from "@moqli/model";
import { actionableProposal, applyProposal, chatHistory, codeFingerprint, proposalState, setProposalStatus } from "../src/codechat.ts";

const before: CodeLayer = { source: "export default () => <button>Alt</button>;", props: { size: "m" } };
const chat: CodeChatMessage[] = [
  { role: "user", content: "Mach den Text neu", at: 1 },
  { role: "assistant", content: "Bitte schön", at: 2, proposal: { source: "export default () => <button>Neu</button>;", status: "open" } },
];

describe("Chat-Status folgt Rückgängig/Wiederholen (Welle 17.1)", () => {
  it("Übernehmen merkt sich den Stand davor", () => {
    const list = setProposalStatus(chat, 2, "applied", before);
    expect(list[1]!.proposal).toMatchObject({ status: "applied", base: codeFingerprint(before) });
    // Verwerfen braucht keinen Fingerabdruck
    expect(setProposalStatus(chat, 2, "discarded").at(1)!.proposal!.base).toBeUndefined();
  });

  it("⌘Z: Code steht wieder auf dem alten Stand → „rückgängig gemacht“ und erneut übernehmbar", () => {
    const list = setProposalStatus(chat, 2, "applied", before);
    const p = list[1]!.proposal!;
    const after = applyProposal(before, p);
    // nach dem Übernehmen
    expect(proposalState(p, after)).toBe("applied");
    expect(actionableProposal(list, after)).toBeUndefined();
    // nach ⌘Z
    expect(proposalState(p, before)).toBe("undone");
    expect(actionableProposal(list, before)).toBe(list[1]);
    expect(chatHistory(list, before).at(-1)!.content).toContain("[Codevorschlag rückgängig gemacht]");
    // nach ⇧⌘Z wieder übernommen
    expect(proposalState(p, after)).toBe("applied");
    expect(chatHistory(list, after).at(-1)!.content).toContain("[Codevorschlag übernommen]");
  });

  it("spätere eigene Änderungen am Code lassen den Vorschlag übernommen", () => {
    const list = setProposalStatus(chat, 2, "applied", before);
    const edited: CodeLayer = { ...applyProposal(before, list[1]!.proposal!), source: "export default () => <button>Eigenes</button>;" };
    expect(proposalState(list[1]!.proposal!, edited)).toBe("applied");
  });

  it("CSS zählt mit; Props zählen nicht", () => {
    expect(codeFingerprint({ source: "a", css: "x" })).not.toBe(codeFingerprint({ source: "a" }));
    expect(codeFingerprint({ ...before, props: { size: "l" } } as CodeLayer)).toBe(codeFingerprint(before));
  });

  it("Vorschlag ohne Änderung gilt nicht als rückgängig gemacht; ältere Verläufe ohne Fingerabdruck bleiben übernommen", () => {
    const same: CodeChatMessage[] = [{ role: "assistant", content: "nichts zu tun", at: 3, proposal: { source: before.source, status: "open" } }];
    const list = setProposalStatus(same, 3, "applied", before);
    expect(proposalState(list[0]!.proposal!, before)).toBe("applied");
    expect(proposalState({ source: "x", status: "applied" }, before)).toBe("applied");
  });

  it("nach erneutem Übernehmen zählt der neue Stand davor", () => {
    const first = setProposalStatus(chat, 2, "applied", before);
    const again = setProposalStatus(first, 2, "applied", before);
    expect(again[1]!.proposal!.base).toBe(codeFingerprint(before));
    expect(Object.keys(again[1]!.proposal!).filter((k) => k === "base")).toHaveLength(1);
  });
});
