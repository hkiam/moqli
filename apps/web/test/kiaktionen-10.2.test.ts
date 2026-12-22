/**
 * Welle 10.2/10.3: KI-Untermenü im Kontextmenü, Reiter des Aktionen-Panels, Assets-Liste und das Übernehmen
 * vorgeschlagener Prototyp-Verbindungen als ein Schritt.
 */
import { describe, expect, it } from "vitest";
import { buildChildIndex, type MoqliDocument, type Node } from "@moqli/model";
import { AI_ACTIONS, aiMenu, EASY, groupByScreen, interactionPatch, localAssets, runLabel, searchItems, selectionHasText, SHORTEN, suggestionLinks, type AiAction, type InteractionSuggestion } from "../src/aiactions.ts";
import type { MenuEntry } from "../src/ContextMenu.tsx";

const node = (id: string, type: Node["type"], parentId: string | null, extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position: id, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 40 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const doc = (...nodes: Node[]): MoqliDocument => ({
  modelVersion: 1, name: "", rootId: "doc", paths: {}, assets: {}, variables: {}, variableCollections: {}, styles: {},
  nodes: Object.fromEntries([node("doc", "document", null), node("page", "page", "doc"), ...nodes].map((n) => [n.id, n])),
} as MoqliDocument);

type Item = Exclude<MenuEntry, "-" | { header: string } | false | null | undefined>;
const labels = (e: MenuEntry) => ((e as Item).items ?? []).map((x) => (x === "-" ? "-" : (x as Item).label));
const find = (e: MenuEntry, label: string) => ((e as Item).items ?? []).find((x) => x !== "-" && (x as Item).label === label) as Item;

describe("KI-Untermenü (Fläche und Ebenenliste)", () => {
  it("bietet Benennen, Übersetzen, Umschreiben, Kürzen und Leichte Sprache; Text-Aktionen nur mit Texten", () => {
    const runs: AiAction[] = [];
    const menu = aiMenu({ enabled: true, hasText: false, run: (a) => runs.push(a) });
    expect((menu as Item).label).toBe("KI");
    expect(labels(menu)).toEqual(["Ebenen benennen", "Übersetzen", "-", "Umschreiben", "Kürzen", "Leichte Sprache"]);
    expect(find(menu, "Kürzen").disabled).toBe(true);
    expect(find(menu, "Ebenen benennen").disabled).toBe(false);
    const withText = aiMenu({ enabled: true, hasText: true, run: (a) => runs.push(a) });
    find(withText, "Kürzen").onClick!();
    find(withText, "Leichte Sprache").onClick!();
    (find(withText, "Übersetzen").items![0] as Item).onClick!();
    expect(runs).toEqual([
      { kind: "ai", task: "rewrite", prompt: SHORTEN, title: "Texte kürzen" },
      { kind: "ai", task: "rewrite", prompt: EASY, title: "Leichte Sprache" },
      { kind: "ai", task: "translate", language: "Englisch", title: "Übersetzen nach Englisch" },
    ]);
  });

  it("abgeschaltet: kein Eintrag; nicht eingerichtet: Hinweis; während eines Laufs alles grau", () => {
    expect(aiMenu({ enabled: false, disabled: true, hasText: true, run: () => {} })).toBeNull();
    const none = aiMenu({ enabled: false, hasText: true, run: () => {} });
    expect(find(none, "KI ist nicht eingerichtet").disabled).toBe(true);
    const busy = aiMenu({ enabled: true, busy: true, hasText: true, run: () => {} });
    expect(((busy as Item).items ?? []).filter((x) => x !== "-").every((x) => (x as Item).disabled)).toBe(true);
  });

  it("Laufbeschriftung und Umschreiben mit eigener Anweisung", () => {
    expect(runLabel(AI_ACTIONS.translate("Polnisch"))).toBe("Übersetze nach Polnisch …");
    expect(runLabel(AI_ACTIONS.shorten())).toBe("Texte kürzen …");
    expect(AI_ACTIONS.rewrite(" freundlicher ")).toMatchObject({ prompt: "freundlicher", title: "Texte umschreiben: freundlicher" });
  });

  it("erkennt Texte in der Auswahl, auch tiefer, nicht in Instanz-Inhalten", () => {
    const d = doc(node("f", "frame", "page"), node("g", "group", "f"), node("t", "text", "g", { text: { characters: "Hallo", style: {} } as unknown as Node["text"] }), node("r", "rectangle", "page"));
    const kids = buildChildIndex(d);
    expect(selectionHasText(d, kids, ["f"])).toBe(true);
    expect(selectionHasText(d, kids, ["r"])).toBe(false);
    expect(selectionHasText(d, kids, ["f;t"])).toBe(false);
  });
});

describe("Aktionen-Panel", () => {
  it("Suche über Text und Gruppe, Treffer am Anfang zuerst", () => {
    const items = [{ label: "Ebene sperren", group: "Anordnen" }, { label: "Anordnen nach vorn", group: "Anordnen" }, { label: "Lineale", group: "Ansicht" }];
    expect(searchItems(items, "anord").map((i) => i.label)).toEqual(["Anordnen nach vorn", "Ebene sperren"]);
    expect(searchItems(items, "")).toBe(items);
  });

  it("Assets: Sets und einzelne Komponenten, ohne Varianten und versteckte", () => {
    const d = doc(node("set", "component-set", "page", { name: "Button" }), node("v1", "component", "set", { name: "State=Default" }),
      node("c", "component", "page", { name: "Avatar" }), node("h", "component", "page", { name: "_intern" }));
    expect(localAssets(d)).toEqual([{ id: "c", label: "Avatar", group: "Komponente" }, { id: "set", label: "Button", group: "Komponentenset" }]);
  });
});

describe("Vorgeschlagene Interaktionen übernehmen", () => {
  const links: InteractionSuggestion[] = [
    { from: "btn", to: "start", fromFrame: "login", label: "Anmelden", target: "Startseite", reason: "" },
    { from: "tab", to: "profil", fromFrame: "start", label: "Profil", target: "Profil", reason: "" },
    { from: "weg", to: "start", fromFrame: "login", label: "Weg", target: "Startseite", reason: "" },
    { from: "hat", to: "start", fromFrame: "profil", label: "Hat schon", target: "Startseite", reason: "" },
  ];
  const d = doc(node("login", "frame", "page"), node("start", "frame", "page"), node("profil", "frame", "page"),
    node("btn", "frame", "login", { prototype: { scroll: "vertical", interactions: [{ trigger: "hover", actions: [{ type: "back" }] }] } }),
    node("tab", "frame", "start"),
    node("hat", "frame", "profil", { prototype: { interactions: [{ trigger: "click", actions: [{ type: "navigate", target: "login" }] }] } }));

  it("hängt je angenommener Quelle eine Klick-Navigation an; Fehlendes und schon Verbundenes fällt weg", () => {
    const r = interactionPatch(d, links, new Set(["btn", "weg", "hat"]));
    expect(r.applied).toBe(1);
    expect(r.skipped).toBe(2);
    expect(Object.keys(r.patch)).toEqual(["btn"]);
    expect(r.patch.btn!.prototype).toEqual({
      scroll: "vertical",
      interactions: [
        { trigger: "hover", actions: [{ type: "back" }] },
        { trigger: "click", actions: [{ type: "navigate", target: "start", transition: { type: "dissolve", duration: 0.3, easing: [0, 0, 0.58, 1] } }] },
      ],
    });
  });

  it("Pfeile auf der Fläche: gestrichelt, abgewählte blass; Gruppen nach Bildschirm", () => {
    expect(suggestionLinks(links.slice(0, 2), new Set(["btn"]))).toEqual([
      { from: "btn", to: "start", kind: "navigate", suggested: true, off: false },
      { from: "tab", to: "profil", kind: "navigate", suggested: true, off: true },
    ]);
    expect(groupByScreen(links, (id) => id.toUpperCase()).map((g) => [g.name, g.links.length])).toEqual([["LOGIN", 2], ["START", 1], ["PROFIL", 1]]);
  });
});
