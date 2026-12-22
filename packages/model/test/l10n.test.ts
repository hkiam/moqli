import { describe, expect, it } from "vitest";
import {
  assignTextKey, checkMessage, checkTranslations, findByAddress, formatMessage, fromYDoc, isRtlLanguage, languageDocument, messageArguments,
  parseMessage, pluralCategories, sourceTexts, toYDoc, translationEntries, type MoqliDocument, type Node,
} from "../src/index.ts";

const base = (id: string, type: Node["type"], parentId: string | null, position = "a", extra: Partial<Node> = {}): Node => ({
  id, type, name: id, parentId, position, visible: true, locked: false, opacity: 1, blendMode: "normal",
  transform: [1, 0, 0, 1, 0, 0], size: { x: 100, y: 100 }, fills: [], effects: [], clipsContent: false, isMask: false, ...extra,
});
const at = (x: number, y: number): Node["transform"] => [1, 0, 0, 1, x, y];
const style = { fontFamily: "Inter", fontStyle: "Regular", fontWeight: 400, fontSize: 10, textAlign: "left" as const, verticalAlign: "top" as const, lineHeight: { value: 0, unit: "auto" as const }, letterSpacing: { value: 0, unit: "percent" as const } };

/** 6 px je Zeichen, 12 px je Zeile; Zeichen außerhalb von Latein/Arabisch fehlen in der „Schrift“ */
const fakeText = (n: Node) => {
  const chars = n.text!.characters;
  const missing = [...chars].filter((c) => /[Ѐ-ӿ]/.test(c)).length;
  if (n.text!.autoResize === "width-and-height") return { size: { x: chars.length * 6, y: 12 }, derived: { glyphs: [], layoutSize: { x: chars.length * 6, y: 12 } }, paths: {}, contentHeight: 12, missing };
  const per = Math.max(1, Math.floor(n.size.x / 6));
  const h = Math.ceil(chars.length / per) * 12;
  return { size: n.text!.autoResize === "none" ? n.size : { x: n.size.x, y: h }, derived: { glyphs: [], layoutSize: { x: n.size.x, y: h } }, paths: {}, contentHeight: h, missing };
};

/** Kopf 400 breit: Knopf-Leiste (Auto Layout, fest 200) mit Symbol und Beschriftung; Hinweis mit fester Größe frei rechts */
const doc = (): MoqliDocument => ({
  modelVersion: 2, name: "", rootId: "0:0", paths: {}, assets: {}, variables: {}, variableCollections: {},
  languages: { de: { code: "de", name: "Deutsch", source: true }, fr: { code: "fr", name: "Französisch" }, ar: { code: "ar", name: "Arabisch" }, ru: { code: "ru", name: "Russisch" } },
  translations: {
    "btn.save": { fr: "Enregistrer les modifications maintenant", ar: "حفظ", ru: "Сохранить" },
    "note": { ar: "ملاحظة" },
  },
  nodes: {
    "0:0": base("0:0", "document", null),
    "0:1": base("0:1", "page", "0:0"),
    "r": base("r", "frame", "0:1", "a", { size: { x: 400, y: 100 }, clipsContent: true }),
    "f": base("f", "frame", "r", "a", {
      size: { x: 200, y: 40 }, clipsContent: true,
      autoLayout: { direction: "horizontal", spacing: 10, padding: { top: 10, right: 20, bottom: 10, left: 10 }, primaryAlign: "start", counterAlign: "start", primarySizing: "fixed", counterSizing: "fixed", wrap: false },
    }),
    "i": base("i", "rectangle", "f", "a", { size: { x: 20, y: 20 }, transform: at(10, 10), layoutChild: { grow: 0, alignSelf: "auto", absolute: false } }),
    "t": base("t", "text", "f", "b", { size: { x: 24, y: 12 }, transform: at(40, 10), text: { characters: "Save", key: "btn.save", autoResize: "width-and-height", style } }),
    "n": base("n", "text", "r", "b", { size: { x: 60, y: 12 }, transform: at(300, 50), text: { characters: "Hinweis", key: "note", autoResize: "none", style } }),
  },
});

describe("ICU-Nachrichten", () => {
  it("Plural nach Sprache, genaue Werte, Zahlenformat, Auswahl und Maskierung", () => {
    const de = "{n, plural, =0 {Keine Dateien} one {# Datei} other {# Dateien}}";
    expect([0, 1, 1234].map((n) => formatMessage(de, "de", { n }))).toEqual(["Keine Dateien", "1 Datei", "1.234 Dateien"]);
    const ru = "{n, plural, one {# файл} few {# файла} many {# файлов} other {# файла}}";
    expect([1, 3, 5, 21].map((n) => formatMessage(ru, "ru", { n }))).toEqual(["1 файл", "3 файла", "5 файлов", "21 файл"]);
    expect(formatMessage("{g, select, female {Sie hat} other {Er hat}} {n, plural, one {eine Nachricht} other {# Nachrichten}}", "de", { g: "female", n: 3 })).toBe("Sie hat 3 Nachrichten");
    expect(formatMessage("{n, plural, other {{who} und # weitere}}", "de", { n: 2, who: "Mia" })).toBe("Mia und 2 weitere");
    expect(formatMessage("It''s '{name}' – {name}", "en", { name: "Moqli" })).toBe("It's {name} – Moqli");
    expect(formatMessage("Hallo {name}", "de")).toBe("Hallo {name}");
    expect(formatMessage("{pos, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}", "en", { pos: 22 })).toBe("22nd");
    expect(messageArguments("{n, plural, other {{who}: #}} {d, date}")).toEqual([{ name: "n", type: "plural" }, { name: "who", type: "text" }, { name: "d", type: "date" }]);
  });

  it("meldet Syntaxfehler, fehlende Pluralformen und Platzhalter", () => {
    expect(() => parseMessage("{n, plural, one {x}}")).toThrow(/other/);
    expect(() => parseMessage("Hallo {name")).toThrow();
    expect(pluralCategories("ar")).toEqual(["zero", "one", "two", "few", "many", "other"]);
    expect(checkMessage("{n, plural, one {#} other {#}}", "pl")[0]!.message).toMatch(/few, many/);
    expect(checkMessage("{n, plural, one {#} other {#}}", "de")).toEqual([]);
    const r = checkMessage("Hallo {x}", "en", "Hallo {name}");
    expect(r.map((i) => i.severity).sort()).toEqual(["error", "warning"]);
  });
});

describe("Sprachen und Übersetzungen", () => {
  it("bleiben im Live-Dokument erhalten; Einträge setzen und löschen", () => {
    const d = doc();
    const back = fromYDoc(toYDoc(d));
    expect(back.languages).toEqual(d.languages);
    expect(back.translations).toEqual(d.translations);
    expect(fromYDoc(toYDoc({ ...d, languages: undefined, translations: undefined })).languages).toBeUndefined();
    expect(translationEntries(d, { "btn.save": { fr: "Enregistrer", ar: "" }, note: { ar: undefined } })).toEqual({ "btn.save": { fr: "Enregistrer", ru: "Сохранить" }, note: undefined });
    expect(isRtlLanguage("ar")).toBe(true);
    expect(isRtlLanguage("he-IL")).toBe(true);
    expect(isRtlLanguage("de")).toBe(false);
  });

  it("Instanzen behalten den Schlüssel nur für unveränderten Text; eigener Text braucht eigenen Schlüssel", () => {
    const d = doc();
    d.nodes["c"] = base("c", "component", "0:1", "c");
    d.nodes["ct"] = base("ct", "text", "c", "a", { text: { characters: "Save", key: "btn.save", autoResize: "width-and-height", style } });
    d.nodes["i1"] = base("i1", "instance", "0:1", "d", { component: { componentId: "c", overrides: [] } });
    d.nodes["i2"] = base("i2", "instance", "0:1", "e", { component: { componentId: "c", overrides: [{ path: ["ct"], props: { text: { characters: "Löschen", autoResize: "none", style } } }] } });
    d.nodes["i3"] = base("i3", "instance", "0:1", "f", { component: { componentId: "c", overrides: [{ path: ["ct"], props: { text: { characters: "Löschen", key: "btn.delete", autoResize: "none", style } } }] } });
    expect(findByAddress(d, "i1;ct")!.node.text!.key).toBe("btn.save");
    expect(findByAddress(d, "i2;ct")!.node.text!.key).toBeUndefined();
    expect(findByAddress(d, "i3;ct")!.node.text!.key).toBe("btn.delete");
    const src = sourceTexts(d);
    expect(src.get("btn.delete")!.nodes).toEqual(["i3#ct"]);
    expect(src.get("btn.save")!.nodes.sort()).toEqual(["ct", "t"]);
    // Schlüssel vergeben: unveränderter Instanztext → an der Komponente; eigener Text → Override der Instanz
    expect(assignTextKey(d, "i1;ct", "btn.ok")).toEqual({ ct: { text: { ...d.nodes["ct"]!.text!, key: "btn.ok" } } });
    const ov = assignTextKey(d, "i2;ct", "btn.remove")["i2"]!.component!.overrides;
    expect(ov).toEqual([{ path: ["ct"], props: { text: { characters: "Löschen", key: "btn.remove", autoResize: "none", style } } }]);
    expect(assignTextKey(d, "t", undefined)).toEqual({ t: { text: { characters: "Save", autoResize: "width-and-height", style } } });
    const problems = checkTranslations(d);
    expect(problems.filter((p) => p.key === "btn.delete").map((p) => p.lang).sort()).toEqual(["ar", "fr", "ru"]);
    expect(problems.find((p) => p.key === "note" && p.lang === "fr")!.message).toBe("Übersetzung fehlt");
  });
});

describe("Sprachvorschau", () => {
  it("setzt Texte je Sprache, meldet Überlauf, fehlende Übersetzungen und Glyphen, spiegelt RTL", () => {
    const ld = languageDocument(doc(), "r", ["de", "fr", "ar", "ru"], fakeText)!;
    const [de, fr, ar, ru] = ld.frames;
    const n = (i: number, id: string) => ld.doc.nodes[`lg${i}:${id}`]!;
    // Quellsprache: unverändert, keine Meldungen
    expect(de!.issues).toEqual([]);
    expect(de!.missing).toEqual([]);
    expect(n(1, "t").text!.characters).toBe("Save");
    // Französisch: 40 Zeichen = 240 px in einer 200 breiten Leiste
    expect(n(2, "t").text!.characters).toBe("Enregistrer les modifications maintenant");
    expect(fr!.issues).toEqual([expect.objectContaining({ kind: "overflow-x", address: "t", key: "btn.save" })]);
    expect(fr!.missing).toEqual([{ address: "n", key: "note", name: "n" }]);
    // Arabisch: rechts nach links, Reihenfolge und Innenabstand gespiegelt, rechtsbündig
    expect(ar!.rtl).toBe(true);
    expect(n(3, "t").text).toMatchObject({ characters: "حفظ", direction: "rtl" });
    expect(n(3, "r").transform[4]).toBe(ar!.x);
    expect(n(3, "f").transform[4]).toBe(200);
    expect(n(3, "f").autoLayout!.padding).toMatchObject({ left: 20, right: 10 });
    expect(n(3, "i").transform[4]).toBe(170);
    expect(n(3, "t").transform[4]).toBe(142);
    expect(n(3, "n").transform[4]).toBe(40);
    expect(n(3, "n").text!.style.textAlign).toBe("right");
    expect(ar!.issues).toEqual([]);
    // Russisch: Schrift ohne Kyrillisch
    expect(ru!.issues.map((i) => [i.kind, i.address])).toEqual([["missing-glyphs", "t"]]);
    expect(ld.original("lg3:t")).toBe("t");
  });
});
