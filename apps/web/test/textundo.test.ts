import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { beginEditStep } from "../src/textundo.ts";

const LOCAL = "local";
const setup = () => {
  const doc = new Y.Doc();
  const m = doc.getMap<string>("nodes");
  const undo = new Y.UndoManager([m], { trackedOrigins: new Set([LOCAL]), captureTimeout: 400 });
  const set = (v: string) => doc.transact(() => m.set("t", v), LOCAL);
  return { m, undo, set };
};
// Pause zwischen zwei Eingaben vortäuschen (länger als captureTimeout)
const pause = (undo: Y.UndoManager) => { (undo as unknown as { lastChange: number }).lastChange -= 10_000; };

describe("Textbearbeitung als ein Rückgängig-Schritt", () => {
  it("Eingaben mit Pausen ergeben einen Schritt; ⌘Z stellt den Ausgangstext her", () => {
    const { m, undo, set } = setup();
    set("Alt"); undo.stopCapturing();
    const step = beginEditStep(undo);
    set("A"); pause(undo); set("Ab"); pause(undo); set("Abc");
    step.end();
    expect(undo.undoStack.length).toBe(2);
    expect(undo.captureTimeout).toBe(400);
    undo.undo();
    expect(m.get("t")).toBe("Alt");
    undo.redo();
    expect(m.get("t")).toBe("Abc");
  });

  it("Verwerfen nimmt die ganze Bearbeitung zurück", () => {
    const { m, undo, set } = setup();
    set("Alt"); undo.stopCapturing();
    const step = beginEditStep(undo);
    set("Neu"); pause(undo); set("Neuer Text");
    step.end(true);
    expect(m.get("t")).toBe("Alt");
    expect(undo.undoStack.length).toBe(1);
  });

  it("Verwerfen ohne Eingabe lässt frühere Schritte stehen", () => {
    const { m, undo, set } = setup();
    set("Alt"); undo.stopCapturing();
    const step = beginEditStep(undo);
    step.end(true);
    expect(m.get("t")).toBe("Alt");
    expect(undo.undoStack.length).toBe(1);
  });

  it("nach dem Beenden wird wieder normal geteilt", () => {
    const { undo, set } = setup();
    beginEditStep(undo).end();
    set("a"); pause(undo); set("b");
    expect(undo.undoStack.length).toBe(2);
  });
});
