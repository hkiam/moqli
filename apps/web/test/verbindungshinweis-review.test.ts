/**
 * Review-Korrekturen Browser (28.11.2026), Verbindungshinweis:
 * - Befund 5: vorsichtiger Text (ausgelasteter Server oder viele Tabs) mit nächstem Schritt; Zahl offener Moqli-Tabs über
 *   einen `BroadcastChannel`.
 * - Befund 6: Mit ungesendeten Änderungen lädt „Erneut …“ nicht neu, sondern sendet erneut; `beforeunload` fragt nach.
 */
import { describe, expect, it } from "vitest";
import { connectionHintText, retryChoice, unloadGuard } from "../src/loadwatch.ts";
import { answerTabCensus, countTabs, markFileOpen } from "../src/tabcensus.ts";
import type { ChannelLike } from "../src/sharedevents.ts";

/** Kanal wie `BroadcastChannel`: an alle anderen Teilnehmer gleichen Namens, nie an sich selbst */
function fakeBus() {
  const members = new Set<ChannelLike>();
  return (): ChannelLike => {
    const ch: ChannelLike = {
      onmessage: null,
      postMessage(m) { for (const o of members) if (o !== ch) { const data = structuredClone(m); queueMicrotask(() => o.onmessage?.({ data })); } },
      close() { members.delete(ch); },
    };
    members.add(ch);
    return ch;
  };
}

describe("Verbindungshinweis (Review 28.11.2026)", () => {
  it("Befund 5: Text nennt Server-Auslastung und Tabs als mögliche Ursache und den nächsten Schritt", () => {
    const t = connectionHintText(undefined, false);
    expect(t.title).toBe("Das Laden wartet auf eine freie Verbindung");
    expect(t.body).toContain("Der Server ist ausgelastet, oder es sind viele Moqli-Tabs mit geöffneten Dateien offen");
    expect(t.body).toContain("Andere Moqli-Tabs schließen oder kurz warten");
    // nicht mehr als Tatsache behauptet
    expect(t.body).not.toContain("zu viele Verbindungen");
    expect(t.tabs).toBeUndefined();
    expect(t.button).toBe("Erneut versuchen");
    expect(connectionHintText({ others: 0, withFiles: 0 }, false).tabs).toContain("kein weiterer Moqli-Tab offen");
    expect(connectionHintText({ others: 1, withFiles: 1 }, false).tabs).toBe("In diesem Browser ist gerade 1 weiterer Moqli-Tab offen, mit geöffneter Datei.");
    expect(connectionHintText({ others: 4, withFiles: 2 }, false).tabs).toBe("In diesem Browser sind gerade 4 weitere Moqli-Tabs offen, 2 davon mit geöffneter Datei.");
    expect(connectionHintText({ others: 3, withFiles: 0 }, false).tabs).toBe("In diesem Browser sind gerade 3 weitere Moqli-Tabs offen.");
  });

  it("Befund 5: offene Tabs zählen (andere antworten über den Kanal, mit bzw. ohne geöffnete Datei)", async () => {
    const bus = fakeBus();
    const a = answerTabCensus(bus, () => true, "a");
    const b = answerTabCensus(bus, () => false, "b");
    const c = answerTabCensus(bus, () => true, "c");
    // der fragende Tab („a“) zählt sich selbst nicht mit
    expect(await countTabs(30, bus, "a")).toEqual({ others: 2, withFiles: 1 });
    b();
    expect(await countTabs(30, bus, "x")).toEqual({ others: 2, withFiles: 2 });
    a(); c();
    expect(await countTabs(30, () => undefined)).toBeUndefined();
    // anderer Tab: Datei geöffnet bzw. wieder geschlossen (markFileOpen)
    const bus2 = fakeBus();
    const other = answerTabCensus(bus2, undefined, "anderer");
    const unmark = markFileOpen();
    expect(await countTabs(30, bus2, "ich")).toEqual({ others: 1, withFiles: 1 });
    unmark();
    expect(await countTabs(30, bus2, "ich")).toEqual({ others: 1, withFiles: 0 });
    // eigener Tab ohne andere: niemand
    expect(await countTabs(30, bus2, "anderer")).toEqual({ others: 0, withFiles: 0 });
    other();
  });

  it("Befund 6: mit ungesendeten Änderungen nicht neu laden, sondern erneut senden; Text sagt es", () => {
    expect(retryChoice(false)).toBe("reload");
    expect(retryChoice(true)).toBe("send");
    const t = connectionHintText({ others: 2, withFiles: 1 }, true);
    expect(t.button).toBe("Erneut senden");
    expect(t.unsaved).toContain("noch nicht gespeichert");
    expect(t.unsaved).toContain("nicht neu laden");
  });

  it("Befund 6: `beforeunload` fragt nur nach, solange Änderungen ausstehen", () => {
    let pending = true;
    const guard = unloadGuard(() => pending);
    const e = { prevented: false, returnValue: undefined as unknown, preventDefault() { this.prevented = true; } };
    guard(e);
    expect(e.prevented).toBe(true);
    expect(e.returnValue).toBe("");
    pending = false;
    const f = { prevented: false, returnValue: undefined as unknown, preventDefault() { this.prevented = true; } };
    guard(f);
    expect(f.prevented).toBe(false);
  });
});
