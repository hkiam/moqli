/**
 * Design-Tokens (Thema: Hell/Dunkel) und UI-Kits je Plattform: iOS, Material 3 (Android) und Desktop.
 * Komponenten heißen „iOS/…“, „Material/…“, „Desktop/…“; Varianten mit gleichem Aufbau, damit Eigenschaften in
 * allen Varianten greifen; Schalter, Segmente und Chips wechseln im Prototyp per Klick die Variante.
 */
import type { Op } from "@moqli/model";
import type { Build, Platform, Ref } from "./build.ts";
import type { IconName } from "./icons.ts";

type Pair = [string, string];
const TOKENS: Record<Platform, Record<string, Pair>> = {
  ios: {
    "Hintergrund": ["#F2F2F7", "#000000"], "Fläche": ["#FFFFFF", "#1C1C1E"], "Fläche 2": ["#E9E9EE", "#2C2C2E"],
    "Text": ["#000000", "#FFFFFF"], "Text sekundär": ["#6C6C70", "#98989F"], "Trennlinie": ["#C6C6C8", "#38383A"],
    "Primär": ["#007AFF", "#0A84FF"], "Auf Primär": ["#FFFFFF", "#FFFFFF"], "Primär hell": ["#E5F0FF", "#0A2A4D"],
    "Erfolg": ["#34C759", "#30D158"], "Warnung": ["#FF9500", "#FF9F0A"], "Fehler": ["#FF3B30", "#FF453A"],
    "Leiste": ["#F9F9F9F2", "#1C1C1EF2"], "Schalter aus": ["#E9E9EA", "#39393D"], "Weiß": ["#FFFFFF", "#FFFFFF"],
  },
  android: {
    "Hintergrund": ["#FEF7FF", "#141218"], "Fläche": ["#F3EDF7", "#211F26"], "Fläche 2": ["#ECE6F0", "#2B2930"],
    "Text": ["#1D1B20", "#E6E0E9"], "Text sekundär": ["#49454F", "#CAC4D0"], "Trennlinie": ["#CAC4D0", "#49454F"],
    "Primär": ["#6750A4", "#D0BCFF"], "Auf Primär": ["#FFFFFF", "#381E72"], "Primär hell": ["#EADDFF", "#4F378B"],
    "Erfolg": ["#386A20", "#9CD67D"], "Warnung": ["#7D5700", "#F8BD2A"], "Fehler": ["#B3261E", "#F2B8B5"],
    "Leiste": ["#F3EDF7", "#211F26"], "Schalter aus": ["#E6E0E9", "#36343B"], "Weiß": ["#FFFFFF", "#FFFFFF"],
  },
  desktop: {
    "Hintergrund": ["#F5F6F8", "#111318"], "Fläche": ["#FFFFFF", "#1B1E24"], "Fläche 2": ["#EEF0F3", "#232730"],
    "Text": ["#1B1F24", "#E8EAED"], "Text sekundär": ["#5F6670", "#9AA1AB"], "Trennlinie": ["#DDE1E6", "#2C3038"],
    "Primär": ["#2563EB", "#60A5FA"], "Auf Primär": ["#FFFFFF", "#0B1220"], "Primär hell": ["#E8EFFD", "#172554"],
    "Erfolg": ["#16A34A", "#4ADE80"], "Warnung": ["#D97706", "#FBBF24"], "Fehler": ["#DC2626", "#F87171"],
    "Leiste": ["#FFFFFF", "#16191E"], "Schalter aus": ["#D1D5DB", "#374151"], "Weiß": ["#FFFFFF", "#FFFFFF"],
  },
};

/** Thema-Collection mit Hell/Dunkel (vorhandene Variablen gleichen Namens werden aktualisiert) */
export function tokenOp(platform: Platform, collection = "Thema"): Op {
  return {
    op: "variables", collection, modes: ["Hell", "Dunkel"],
    variables: Object.fromEntries(Object.entries(TOKENS[platform]).map(([k, [hell, dunkel]]) => [k, { type: "color" as const, values: { Hell: hell, Dunkel: dunkel } }])),
  };
}

/** Komponenten, die ein Kit anlegt (zum Prüfen, ob es schon da ist) */
export const KIT_MARKER: Record<Platform, string> = { ios: "iOS/Taste", android: "Material/Taste", desktop: "Desktop/Taste" };

/** Ablage der Komponenten auf der Seite: Zeilen untereinander */
class Shelf {
  y = 0;
  constructor(readonly x = 0) {}
  next(h: number) { const y = this.y; this.y += h + 80; return y; }
}

const yesNo = (b: boolean) => (b ? "Ja" : "Nein");

// ---------------------------------------------------------------- iOS

export function iosKit(b: Build, page: Ref): number {
  const s = new Shelf();
  // Navigationsleisten (groß und klein): eigene Komponenten, da der Aufbau verschieden ist
  {
    const y = s.next(100);
    const big = b.component(page, { name: "iOS/Navigationsleiste groß", x: 0, y, width: 393, dir: "vertical", gap: 0, pad: [0, 16, 8, 16], hugCross: false });
    b.update(big, { autoLayout: { primarySizing: "hug" } });
    const tools = b.box(big, { name: "Werkzeuge", dir: "horizontal", justify: "space-between", align: "center", height: 44, stretch: true });
    const back = b.box(tools, { name: "Zurück", dir: "horizontal", gap: 2, align: "center", hug: true });
    b.icon(back, "back", { size: 22, color: "Primär" });
    b.text(back, "Zurück", { name: "Zurück-Text", size: 17, color: "Primär" });
    const action = b.text(tools, "Bearbeiten", { name: "Aktion", size: 17, color: "Primär" });
    const title = b.text(big, "Titel", { name: "Titel", size: 34, weight: 700, wide: true });
    b.prop(big, "Titel", "text", title);
    b.prop(big, "Aktion", "text", action);
    b.prop(big, "Zurück", "boolean", back);

    const small = b.component(page, { name: "iOS/Navigationsleiste", x: 480, y, width: 393, height: 44, dir: "horizontal", justify: "space-between", align: "center", pad: [0, 16] });
    const back2 = b.box(small, { name: "Zurück", dir: "horizontal", gap: 2, align: "center", hug: true, width: 90 });
    b.update(back2, { autoLayout: { primarySizing: "fixed" } });
    b.icon(back2, "back", { size: 22, color: "Primär" });
    b.text(back2, "Zurück", { name: "Zurück-Text", size: 17, color: "Primär" });
    const t2 = b.text(small, "Titel", { name: "Titel", size: 17, weight: 600 });
    const a2 = b.text(small, "Fertig", { name: "Aktion", size: 17, weight: 600, color: "Primär", width: 90, textAlign: "right", autoResize: "height" });
    b.prop(small, "Titel", "text", t2);
    b.prop(small, "Aktion", "text", a2);
    b.prop(small, "Zurück", "boolean", back2);
  }
  // Tabs: Symbol × Aktiv
  {
    const y = s.next(60);
    const tabs: [string, IconName][] = [["Start", "home"], ["Suche", "search"], ["Mitteilungen", "bell"], ["Profil", "person"]];
    const ids: Ref[] = [];
    let label = "";
    tabs.forEach(([name, icon], i) => [true, false].forEach((on, k) => {
      const c = b.component(page, { name: `Symbol=${name}, Aktiv=${yesNo(on)}`, x: (i * 2 + k) * 120, y, width: 98, height: 49, dir: "vertical", gap: 2, align: "center", pad: [6, 0, 0, 0] });
      b.icon(c, icon, { name: "Symbol", size: 26, color: on ? "Primär" : "Text sekundär" });
      const t = b.text(c, name, { name: "Beschriftung", size: 10, weight: 500, color: on ? "Primär" : "Text sekundär" });
      if (!label) label = t;
      ids.push(c);
    }));
    b.variants(ids, "iOS/Tab");
    b.prop(ids[0]!, "Beschriftung", "text", label);
  }
  // Zellen: Pfeil, Wert, Schalter (gleicher Aufbau, Teile je Variante sichtbar)
  {
    const y = s.next(44);
    const ids: Ref[] = [];
    let titleRef = "", valueRef = "", symRef = "";
    (["Pfeil", "Wert", "Schalter"] as const).forEach((art, i) => {
      const c = b.component(page, { name: `Art=${art}`, x: i * 420, y, width: 361, height: 44, dir: "horizontal", gap: 12, align: "center", pad: [0, 16], bg: "Fläche" });
      const sym = b.box(c, { name: "Symbol", width: 29, height: 29, radius: 7, bg: "Primär", dir: "horizontal", justify: "center", align: "center" });
      b.icon(sym, "star", { size: 18, color: "Weiß" });
      const t = b.text(c, "Titel", { name: "Titel", size: 17, layoutChild: { grow: 1 } });
      const v = b.text(c, "Wert", { name: "Wert", size: 17, color: "Text sekundär", visible: art === "Wert" });
      b.icon(c, "chevron", { name: "Pfeil", size: 14, color: "Text sekundär", visible: art === "Pfeil" || art === "Wert" });
      const sw = b.box(c, { name: "Schalter", width: 51, height: 31, radius: 16, bg: "Erfolg", dir: "horizontal", justify: "end", align: "center", pad: [0, 2], visible: art === "Schalter" });
      b.ellipse(sw, { name: "Knopf", width: 27, height: 27, color: "Weiß", shadow: { y: 2, blur: 6, color: "#00000026" } });
      if (i === 0) { titleRef = t; valueRef = v; symRef = sym; }
      ids.push(c);
    });
    b.variants(ids, "iOS/Zelle");
    b.prop(ids[0]!, "Titel", "text", titleRef);
    b.prop(ids[0]!, "Wert", "text", valueRef);
    b.prop(ids[0]!, "Symbol", "boolean", symRef);
  }
  // Schalter
  {
    const y = s.next(31);
    const on = b.component(page, { name: "Ein=Ja", x: 0, y, width: 51, height: 31, radius: 16, bg: "Erfolg", dir: "horizontal", justify: "end", align: "center", pad: [0, 2] });
    b.ellipse(on, { name: "Knopf", width: 27, height: 27, color: "Weiß", shadow: { y: 2, blur: 6, color: "#00000026" } });
    const off = b.component(page, { name: "Ein=Nein", x: 100, y, width: 51, height: 31, radius: 16, bg: "Schalter aus", dir: "horizontal", justify: "start", align: "center", pad: [0, 2] });
    b.ellipse(off, { name: "Knopf", width: 27, height: 27, color: "Weiß", shadow: { y: 2, blur: 6, color: "#00000026" } });
    b.variants([on, off], "iOS/Schalter");
    b.link(on, { changeTo: { Ein: "Nein" }, transition: "smart-animate", duration: 0.2 });
    b.link(off, { changeTo: { Ein: "Ja" }, transition: "smart-animate", duration: 0.2 });
  }
  // Tasten
  {
    const y = s.next(50);
    const ids: Ref[] = [];
    let label = "";
    (["Gefüllt", "Getönt", "Einfach"] as const).forEach((st, i) => {
      const c = b.component(page, { name: `Stil=${st}`, x: i * 200, y, dir: "horizontal", hug: true, pad: [14, 20], radius: 12, justify: "center", align: "center", bg: st === "Gefüllt" ? "Primär" : st === "Getönt" ? "Primär hell" : null });
      const t = b.text(c, "Weiter", { name: "Beschriftung", size: 17, weight: 600, color: st === "Gefüllt" ? "Auf Primär" : "Primär" });
      if (i === 0) label = t;
      ids.push(c);
    });
    b.variants(ids, "iOS/Taste");
    b.prop(ids[0]!, "Beschriftung", "text", label);
  }
  // Suchfeld
  {
    const y = s.next(36);
    const c = b.component(page, { name: "iOS/Suchfeld", x: 0, y, width: 361, height: 36, dir: "horizontal", gap: 6, align: "center", pad: [0, 8], radius: 10, bg: "Fläche 2" });
    b.icon(c, "search", { size: 17, color: "Text sekundär" });
    const t = b.text(c, "Suchen", { name: "Platzhalter", size: 17, color: "Text sekundär" });
    b.prop(c, "Platzhalter", "text", t);
  }
  // Segmente
  {
    const y = s.next(32);
    const ids: Ref[] = [];
    const labels: Ref[] = [];
    [1, 2].forEach((sel, i) => {
      const c = b.component(page, { name: `Auswahl=${sel}`, x: i * 420, y, width: 361, height: 32, dir: "horizontal", gap: 0, align: "center", pad: 2, radius: 9, bg: "Fläche 2" });
      [1, 2].forEach((k) => {
        const seg = b.box(c, { name: `Segment ${k}`, dir: "horizontal", justify: "center", align: "center", grow: true, height: 28, radius: 7, bg: k === sel ? "Fläche" : null, ...(k === sel ? { shadow: { y: 1, blur: 3, color: "#0000001F" } } : {}) });
        const t = b.text(seg, k === 1 ? "Tag" : "Woche", { name: "Text", size: 13, weight: k === sel ? 600 : 400 });
        if (i === 0) labels.push(t);
      });
      ids.push(c);
    });
    b.variants(ids, "iOS/Segmente");
    b.prop(ids[0]!, "Segment 1", "text", labels[0]!);
    b.prop(ids[0]!, "Segment 2", "text", labels[1]!);
    b.link(ids[0]!, { changeTo: { Auswahl: "2" }, transition: "smart-animate", duration: 0.2 });
    b.link(ids[1]!, { changeTo: { Auswahl: "1" }, transition: "smart-animate", duration: 0.2 });
  }
  // Hinweis (Alert)
  {
    const y = s.next(160);
    const c = b.component(page, { name: "iOS/Hinweis", x: 0, y, width: 270, dir: "vertical", radius: 14, bg: "Fläche", hugCross: false });
    b.update(c, { autoLayout: { primarySizing: "hug" } });
    const body = b.box(c, { name: "Inhalt", dir: "vertical", gap: 4, align: "center", pad: [19, 16, 16, 16], stretch: true });
    b.update(body, { autoLayout: { primarySizing: "hug" } });
    const t = b.text(body, "Titel", { name: "Titel", size: 17, weight: 600, textAlign: "center" });
    const m = b.text(body, "Kurze Nachricht mit einer Erklärung.", { name: "Nachricht", size: 13, textAlign: "center", wide: true });
    b.rect(c, { name: "Trennlinie", height: 1, stretch: true, color: "Trennlinie" });
    const row = b.box(c, { name: "Aktionen", dir: "horizontal", stretch: true, height: 44 });
    const a1 = b.box(row, { name: "Aktion 1", dir: "horizontal", justify: "center", align: "center", grow: true, height: 44 });
    const t1 = b.text(a1, "Abbrechen", { name: "Text", size: 17, color: "Primär" });
    b.rect(row, { name: "Trenner", width: 1, height: 44, color: "Trennlinie" });
    const a2 = b.box(row, { name: "Aktion 2", dir: "horizontal", justify: "center", align: "center", grow: true, height: 44 });
    const t2 = b.text(a2, "OK", { name: "Text", size: 17, weight: 600, color: "Primär" });
    b.prop(c, "Titel", "text", t);
    b.prop(c, "Nachricht", "text", m);
    b.prop(c, "Aktion 1", "text", t1);
    b.prop(c, "Aktion 2", "text", t2);
    b.link(a1, { close: true });
    b.link(a2, { close: true });
  }
  return s.y;
}

// ---------------------------------------------------------------- Material 3

export function materialKit(b: Build, page: Ref) {
  const s = new Shelf();
  {
    const y = s.next(64);
    const ids: Ref[] = [];
    let title = "";
    (["Zurück", "Menü"] as const).forEach((nav, i) => {
      const c = b.component(page, { name: `Navigation=${nav}`, x: i * 480, y, width: 412, height: 64, dir: "horizontal", gap: 4, align: "center", pad: [0, 4], bg: "Hintergrund" });
      const btn = b.box(c, { name: "Navigation", width: 48, height: 48, dir: "horizontal", justify: "center", align: "center" });
      b.icon(btn, nav === "Zurück" ? "arrowBack" : "menu", { name: "Symbol" });
      const t = b.text(c, "Titel", { name: "Titel", size: 22, layoutChild: { grow: 1 } });
      const more = b.box(c, { name: "Mehr", width: 48, height: 48, dir: "horizontal", justify: "center", align: "center" });
      b.icon(more, "more", { name: "Symbol", color: "Text sekundär" });
      if (i === 0) title = t;
      ids.push(c);
    });
    b.variants(ids, "Material/App-Leiste");
    b.prop(ids[0]!, "Titel", "text", title);
  }
  {
    const y = s.next(152);
    const c = b.component(page, { name: "Material/App-Leiste groß", x: 0, y, width: 412, height: 152, dir: "vertical", justify: "space-between", pad: [8, 4, 24, 4], bg: "Hintergrund" });
    const row = b.box(c, { name: "Leiste", dir: "horizontal", justify: "space-between", align: "center", height: 48, stretch: true });
    const nav = b.box(row, { name: "Navigation", width: 48, height: 48, dir: "horizontal", justify: "center", align: "center" });
    const backIcon = b.icon(nav, "arrowBack", { name: "Symbol" });
    const more = b.box(row, { name: "Mehr", width: 48, height: 48, dir: "horizontal", justify: "center", align: "center" });
    b.icon(more, "more", { name: "Symbol", color: "Text sekundär" });
    const t = b.text(c, "Titel", { name: "Titel", size: 28, x: 12, wide: true });
    b.update(c, { autoLayout: { padding: { left: 16, right: 16 } } });
    b.prop(c, "Titel", "text", t);
    b.prop(c, "Zurück", "boolean", backIcon);
  }
  // Navigationsleiste: Ziele (Symbol × Aktiv)
  {
    const y = s.next(80);
    const tabs: [string, IconName][] = [["Start", "home"], ["Suche", "search"], ["Favoriten", "heart"], ["Profil", "person"]];
    const ids: Ref[] = [];
    let label = "";
    tabs.forEach(([name, icon], i) => [true, false].forEach((on, k) => {
      const c = b.component(page, { name: `Symbol=${name}, Aktiv=${yesNo(on)}`, x: (i * 2 + k) * 130, y, width: 103, height: 80, dir: "vertical", gap: 4, align: "center", pad: [12, 0, 16, 0] });
      const ind = b.box(c, { name: "Anzeiger", width: 64, height: 32, radius: 16, bg: on ? "Primär hell" : null, dir: "horizontal", justify: "center", align: "center" });
      b.icon(ind, icon, { name: "Symbol", color: on ? "Text" : "Text sekundär" });
      const t = b.text(c, name, { name: "Beschriftung", size: 12, weight: on ? 600 : 500, color: on ? "Text" : "Text sekundär" });
      if (!label) label = t;
      ids.push(c);
    }));
    b.variants(ids, "Material/Navigationsziel");
    b.prop(ids[0]!, "Beschriftung", "text", label);
  }
  {
    const y = s.next(40);
    const ids: Ref[] = [];
    let label = "";
    (["Gefüllt", "Tonal", "Umriss", "Text"] as const).forEach((st, i) => {
      const c = b.component(page, { name: `Stil=${st}`, x: i * 180, y, height: 40, dir: "horizontal", hug: true, pad: [10, 24], radius: 20, justify: "center", align: "center", bg: st === "Gefüllt" ? "Primär" : st === "Tonal" ? "Primär hell" : null, ...(st === "Umriss" ? { border: "Trennlinie" } : {}) });
      const t = b.text(c, "Weiter", { name: "Beschriftung", size: 14, weight: 500, color: st === "Gefüllt" ? "Auf Primär" : st === "Tonal" ? "Text" : "Primär" });
      if (i === 0) label = t;
      ids.push(c);
    });
    b.variants(ids, "Material/Taste");
    b.prop(ids[0]!, "Beschriftung", "text", label);
  }
  {
    const y = s.next(56);
    const fab = b.component(page, { name: "Material/FAB", x: 0, y, width: 56, height: 56, radius: 16, bg: "Primär hell", dir: "horizontal", justify: "center", align: "center", shadow: { y: 3, blur: 8, color: "#0000002E" } });
    b.icon(fab, "plus");
    const snack = b.component(page, { name: "Material/Snackbar", x: 120, y, width: 380, height: 48, radius: 4, bg: "Text", dir: "horizontal", justify: "space-between", align: "center", pad: [0, 8, 0, 16] });
    const st = b.text(snack, "Gespeichert", { name: "Text", size: 14, color: "Hintergrund" });
    const sa = b.text(snack, "Rückgängig", { name: "Aktion", size: 14, weight: 500, color: "Primär hell" });
    b.prop(snack, "Text", "text", st);
    b.prop(snack, "Aktion", "text", sa);
  }
  {
    const y = s.next(72);
    const c = b.component(page, { name: "Material/Listeneintrag", x: 0, y, width: 412, height: 72, dir: "horizontal", gap: 16, align: "center", pad: [8, 24, 8, 16] });
    const av = b.box(c, { name: "Avatar", width: 40, height: 40, radius: 20, bg: "Primär hell", dir: "horizontal", justify: "center", align: "center" });
    const ini = b.text(av, "A", { name: "Initiale", size: 16, weight: 500, color: "Primär" });
    const col = b.box(c, { name: "Text", dir: "vertical", gap: 2, grow: true, hugCross: false });
    b.update(col, { autoLayout: { primarySizing: "hug" } });
    const t = b.text(col, "Titel", { name: "Titel", size: 16, wide: true });
    const u = b.text(col, "Untertitel", { name: "Untertitel", size: 14, color: "Text sekundär", wide: true });
    b.icon(c, "chevron", { name: "Pfeil", size: 20, color: "Text sekundär" });
    b.prop(c, "Titel", "text", t);
    b.prop(c, "Untertitel", "text", u);
    b.prop(c, "Initiale", "text", ini);
  }
  {
    const y = s.next(32);
    const on = b.component(page, { name: "Ein=Ja", x: 0, y, width: 52, height: 32, radius: 16, bg: "Primär", dir: "horizontal", justify: "end", align: "center", pad: [0, 4] });
    b.ellipse(on, { name: "Knopf", width: 24, height: 24, color: "Auf Primär" });
    const off = b.component(page, { name: "Ein=Nein", x: 100, y, width: 52, height: 32, radius: 16, bg: "Schalter aus", border: "Text sekundär", dir: "horizontal", justify: "start", align: "center", pad: [0, 8] });
    b.ellipse(off, { name: "Knopf", width: 16, height: 16, color: "Text sekundär" });
    b.variants([on, off], "Material/Schalter");
    b.link(on, { changeTo: { Ein: "Nein" }, transition: "smart-animate", duration: 0.2 });
    b.link(off, { changeTo: { Ein: "Ja" }, transition: "smart-animate", duration: 0.2 });
    const ids: Ref[] = [];
    let label = "";
    [true, false].forEach((sel, i) => {
      const c = b.component(page, { name: `Ausgewählt=${yesNo(sel)}`, x: 220 + i * 160, y, height: 32, dir: "horizontal", hug: true, gap: 8, pad: [6, 16, 6, sel ? 8 : 16], radius: 8, align: "center", bg: sel ? "Primär hell" : null, ...(sel ? {} : { border: "Trennlinie" }) });
      b.icon(c, "check", { name: "Haken", size: 18, visible: sel });
      const t = b.text(c, "Filter", { name: "Beschriftung", size: 14, weight: 500 });
      if (i === 0) label = t;
      ids.push(c);
    });
    b.variants(ids, "Material/Chip");
    b.prop(ids[0]!, "Beschriftung", "text", label);
    b.link(ids[0]!, { changeTo: { Ausgewählt: "Nein" } });
    b.link(ids[1]!, { changeTo: { Ausgewählt: "Ja" } });
  }
  {
    const y = s.next(140);
    const tf = b.component(page, { name: "Material/Textfeld", x: 0, y, width: 364, height: 56, radius: 4, border: "Text sekundär", dir: "vertical", gap: 2, justify: "center", pad: [6, 16] });
    const l = b.text(tf, "Beschriftung", { name: "Beschriftung", size: 12, color: "Primär" });
    const v = b.text(tf, "Eingabe", { name: "Wert", size: 16 });
    b.prop(tf, "Beschriftung", "text", l);
    b.prop(tf, "Wert", "text", v);
    const card = b.component(page, { name: "Material/Karte", x: 420, y, width: 364, radius: 12, bg: "Fläche", dir: "vertical", gap: 8, pad: 16, hugCross: false });
    b.update(card, { autoLayout: { primarySizing: "hug" } });
    const ct = b.text(card, "Titel", { name: "Titel", size: 16, weight: 500, wide: true });
    const cx = b.text(card, "Ein kurzer Text, der den Inhalt der Karte beschreibt.", { name: "Text", size: 14, color: "Text sekundär", wide: true });
    b.prop(card, "Titel", "text", ct);
    b.prop(card, "Text", "text", cx);
  }
}

// ---------------------------------------------------------------- Desktop

export function desktopKit(b: Build, page: Ref): number {
  const s = new Shelf();
  {
    const y = s.next(36);
    const items: [string, IconName][] = [["Übersicht", "grid"], ["Kunden", "person"], ["Berichte", "chart"], ["Einstellungen", "settings"]];
    const ids: Ref[] = [];
    let label = "";
    items.forEach(([name, icon], i) => [true, false].forEach((on, k) => {
      const c = b.component(page, { name: `Symbol=${name}, Aktiv=${yesNo(on)}`, x: (i * 2 + k) * 260, y, width: 232, height: 36, dir: "horizontal", gap: 10, align: "center", pad: [0, 12], radius: 8, bg: on ? "Primär hell" : null });
      b.icon(c, icon, { name: "Symbol", size: 18, color: on ? "Primär" : "Text sekundär" });
      const t = b.text(c, name, { name: "Beschriftung", size: 14, weight: on ? 600 : 400, color: on ? "Primär" : "Text" });
      if (!label) label = t;
      ids.push(c);
    }));
    b.variants(ids, "Desktop/Seitenleisteneintrag");
    b.prop(ids[0]!, "Beschriftung", "text", label);
  }
  {
    const y = s.next(36);
    const ids: Ref[] = [];
    let label = "";
    (["Primär", "Sekundär", "Geist"] as const).forEach((st, i) => {
      const c = b.component(page, { name: `Stil=${st}`, x: i * 160, y, height: 36, dir: "horizontal", hug: true, gap: 6, pad: [8, 14], radius: 8, justify: "center", align: "center", bg: st === "Primär" ? "Primär" : st === "Sekundär" ? "Fläche" : null, ...(st === "Sekundär" ? { border: "Trennlinie" } : {}) });
      const t = b.text(c, "Speichern", { name: "Beschriftung", size: 14, weight: 500, color: st === "Primär" ? "Auf Primär" : "Text" });
      if (i === 0) label = t;
      ids.push(c);
    });
    b.variants(ids, "Desktop/Taste");
    b.prop(ids[0]!, "Beschriftung", "text", label);
  }
  {
    const y = s.next(64);
    const f = b.component(page, { name: "Desktop/Eingabefeld", x: 0, y, width: 320, dir: "vertical", gap: 6, hugCross: false });
    b.update(f, { autoLayout: { primarySizing: "hug" } });
    const l = b.text(f, "Beschriftung", { name: "Beschriftung", size: 13, weight: 500, color: "Text sekundär" });
    const box = b.box(f, { name: "Feld", height: 36, radius: 8, border: "Trennlinie", bg: "Fläche", dir: "horizontal", align: "center", pad: [0, 12], stretch: true });
    const v = b.text(box, "Wert", { name: "Wert", size: 14 });
    b.prop(f, "Beschriftung", "text", l);
    b.prop(f, "Wert", "text", v);
    const k = b.component(page, { name: "Desktop/Kennzahl", x: 400, y, width: 260, dir: "vertical", gap: 6, pad: 20, radius: 12, bg: "Fläche", border: "Trennlinie", hugCross: false });
    b.update(k, { autoLayout: { primarySizing: "hug" } });
    const kt = b.text(k, "Umsatz", { name: "Titel", size: 13, color: "Text sekundär" });
    const kv = b.text(k, "48.290 €", { name: "Wert", size: 28, weight: 700 });
    const kd = b.text(k, "+12,4 % zum Vormonat", { name: "Trend", size: 13, weight: 500, color: "Erfolg" });
    b.prop(k, "Titel", "text", kt);
    b.prop(k, "Wert", "text", kv);
    b.prop(k, "Trend", "text", kd);
  }
  {
    const y = s.next(44);
    const ids: Ref[] = [];
    const cells: Ref[] = [];
    (["Kopf", "Zeile"] as const).forEach((art, i) => {
      const head = art === "Kopf";
      const c = b.component(page, { name: `Art=${art}`, x: 0, y: y + i * 70, width: 960, height: 44, dir: "horizontal", gap: 16, align: "center", pad: [0, 16], bg: head ? "Fläche 2" : "Fläche" });
      const texts = head ? ["Name", "E-Mail", "Status", "Umsatz"] : ["Erika Mustermann", "erika@example.com", "Aktiv", "1.240 €"];
      texts.forEach((tx, k) => {
        const t = b.text(c, tx, { name: `Spalte ${k + 1}`, size: head ? 12 : 14, weight: head ? 600 : 400, color: head ? "Text sekundär" : "Text", ...(k === 0 ? { layoutChild: { grow: 1 } } : { width: [260, 140, 120][k - 1], autoResize: "height" as const }), ...(k === 3 ? { textAlign: "right" as const } : {}) });
        if (i === 0) cells.push(t);
      });
      ids.push(c);
    });
    b.variants(ids, "Desktop/Tabellenzeile");
    cells.forEach((c, k) => b.prop(ids[0]!, `Spalte ${k + 1}`, "text", c));
  }
  {
    const y = s.next(200);
    const ids: Ref[] = [];
    let label = "";
    [true, false].forEach((on, i) => {
      const c = b.component(page, { name: `Aktiv=${yesNo(on)}`, x: i * 140, y, dir: "vertical", gap: 8, align: "center", pad: [8, 4, 0, 4], hug: true });
      const t = b.text(c, "Reiter", { name: "Beschriftung", size: 14, weight: on ? 600 : 400, color: on ? "Primär" : "Text sekundär" });
      b.rect(c, { name: "Linie", height: 2, stretch: true, color: "Primär", visible: on });
      if (i === 0) label = t;
      ids.push(c);
    });
    b.variants(ids, "Desktop/Reiter");
    b.prop(ids[0]!, "Beschriftung", "text", label);
    const d = b.component(page, { name: "Desktop/Dialog", x: 400, y, width: 440, dir: "vertical", gap: 12, pad: 24, radius: 12, bg: "Fläche", hugCross: false, shadow: { y: 12, blur: 32, color: "#00000033" } });
    b.update(d, { autoLayout: { primarySizing: "hug" } });
    const dt = b.text(d, "Änderungen speichern?", { name: "Titel", size: 18, weight: 600, wide: true });
    const dx = b.text(d, "Nicht gespeicherte Änderungen gehen sonst verloren.", { name: "Text", size: 14, color: "Text sekundär", wide: true });
    const row = b.box(d, { name: "Aktionen", dir: "horizontal", gap: 8, justify: "end", stretch: true, height: 36 });
    const c1 = b.instance(row, "Desktop/Taste", { variant: { Stil: "Sekundär" }, properties: { Beschriftung: "Abbrechen" } });
    const c2 = b.instance(row, "Desktop/Taste", { variant: { Stil: "Primär" }, properties: { Beschriftung: "Speichern" } });
    b.link(c1, { close: true });
    b.link(c2, { close: true });
    b.prop(d, "Titel", "text", dt);
    b.prop(d, "Text", "text", dx);
  }
  return s.y;
}

export function kit(b: Build, platform: Platform, page: Ref) {
  if (platform === "ios") kitExtras(b, platform, page, iosKit(b, page));
  else if (platform === "android") materialKit(b, page);
  else kitExtras(b, platform, page, desktopKit(b, page));
}

/**
 * Ergänzungen der Kits (später hinzugekommen): Seitenleiste mit Zähler, Werkzeugleiste mit Menü, Zelle mit
 * Wischaktionen (iOS); Kontextmenü und Zähler (Desktop). Dateien mit älterem Kit bekommen sie nachträglich
 * (siehe patternOps und `add_ui_kit`); `KIT_EXTRAS` nennt sie, damit nur fehlende entstehen.
 */
export const KIT_EXTRAS: Record<Platform, string[]> = {
  ios: ["iOS/Seitenleiste", "iOS/Werkzeugleiste", "iOS/Menü", "iOS/Zelle wischen", "iOS/Segmente 3", "iOS/Popover"],
  desktop: ["Desktop/Menü", "Desktop/Zähler"],
  android: [],
};

/** Ergänzungen anlegen; `has` meldet vorhandene Bausteine (die nicht noch einmal entstehen) */
export function kitExtras(b: Build, platform: Platform, page: Ref, y = 0, has: (name: string) => boolean = () => false) {
  const s = new Shelf();
  s.y = y;
  const want = (name: string) => !has(name);
  if (platform === "ios") iosExtras(b, page, s, want);
  else if (platform === "desktop") desktopExtras(b, page, s, want);
}

function iosExtras(b: Build, page: Ref, s: Shelf, want: (name: string) => boolean) {
  // Seitenleiste (iPad, Mac): Symbol × Aktiv, Zähler ein- und ausblendbar
  if (want("iOS/Seitenleiste")) {
    const y = s.next(44);
    const items: [string, IconName][] = [["Eingang", "inbox"], ["Ordner", "folder"], ["Markiert", "flag"], ["Papierkorb", "trash"]];
    const ids: Ref[] = [];
    let label = "", count = "", badge = "";
    items.forEach(([name, icon], i) => [true, false].forEach((on, k) => {
      const c = b.component(page, { name: `Symbol=${name}, Aktiv=${yesNo(on)}`, x: (i * 2 + k) * 340, y, width: 320, height: 44, dir: "horizontal", gap: 12, align: "center", pad: [0, 12], radius: 10, bg: on ? "Primär" : null });
      b.icon(c, icon, { name: "Symbol", size: 22, color: on ? "Auf Primär" : "Primär" });
      const t = b.text(c, name, { name: "Beschriftung", size: 17, color: on ? "Auf Primär" : "Text", layoutChild: { grow: 1 } });
      const bd = b.box(c, { name: "Zähler", dir: "horizontal", justify: "center", align: "center", hug: true, pad: [2, 8], radius: 10, bg: on ? "Auf Primär" : "Fläche 2" });
      const n = b.text(bd, "12", { name: "Anzahl", size: 15, weight: 600, color: on ? "Primär" : "Text sekundär" });
      if (!label) { label = t; count = n; badge = bd; }
      ids.push(c);
    }));
    b.variants(ids, "iOS/Seitenleiste");
    b.prop(ids[0]!, "Beschriftung", "text", label);
    b.prop(ids[0]!, "Anzahl", "text", count);
    b.prop(ids[0]!, "Zähler", "boolean", badge);
  }
  // Werkzeugleiste unten mit „Mehr“ für das Menü
  if (want("iOS/Werkzeugleiste")) {
    const y = s.next(49);
    const c = b.component(page, { name: "iOS/Werkzeugleiste", x: 0, y, width: 393, height: 49, dir: "horizontal", justify: "space-between", align: "center", pad: [0, 24], bg: "Leiste" });
    b.icon(c, "edit", { name: "Aktion 1", size: 24, color: "Primär" });
    b.icon(c, "folder", { name: "Aktion 2", size: 24, color: "Primär" });
    b.icon(c, "trash", { name: "Aktion 3", size: 24, color: "Primär" });
    const more = b.box(c, { name: "Mehr", width: 28, height: 28, radius: 14, border: "Primär", dir: "horizontal", justify: "center", align: "center" });
    b.icon(more, "more", { size: 18, color: "Primär" });
  }
  // Menü (Pull-down aus Werkzeug- oder Navigationsleiste): drei Einträge, abgesetzt eine destruktive Aktion
  if (want("iOS/Menü")) {
    const y = s.next(200);
    const m = b.component(page, { name: "iOS/Menü", x: 0, y, width: 250, dir: "vertical", radius: 13, bg: "Fläche", hugCross: false, shadow: { y: 8, blur: 32, color: "#0000002E" } });
    b.update(m, { autoLayout: { primarySizing: "hug" } });
    const entries: [string, IconName][] = [["Teilen", "mail"], ["Verschieben", "folder"], ["Markieren", "flag"]];
    entries.forEach(([name, icon], i) => {
      if (i) b.rect(m, { name: "Trennlinie", height: 1, stretch: true, color: "Trennlinie" });
      const row = b.box(m, { name: `Eintrag ${i + 1}`, dir: "horizontal", justify: "space-between", align: "center", height: 44, pad: [0, 16], stretch: true });
      const t = b.text(row, name, { name: "Text", size: 17 });
      b.icon(row, icon, { name: "Symbol", size: 20, color: "Text" });
      b.prop(m, `Eintrag ${i + 1}`, "text", t);
      b.link(row, { close: true });
    });
    b.rect(m, { name: "Abstand", height: 8, stretch: true, color: "Fläche 2" });
    const del = b.box(m, { name: "Löschen", dir: "horizontal", justify: "space-between", align: "center", height: 44, pad: [0, 16], stretch: true });
    const dt = b.text(del, "Löschen", { name: "Text", size: 17, color: "Fehler" });
    b.icon(del, "trash", { name: "Symbol", size: 20, color: "Fehler" });
    b.prop(m, "Löschen", "text", dt);
    b.link(del, { close: true });
  }
  // Zelle mit Wischaktionen: Wischen zeigt „Markieren“ und „Löschen“, Tippen schließt wieder
  if (want("iOS/Zelle wischen")) {
    const y = s.next(64);
    const ids: Ref[] = [];
    let title = "", sub = "";
    [false, true].forEach((open, i) => {
      const c = b.component(page, { name: `Gewischt=${yesNo(open)}`, x: i * 420, y, width: 361, height: 64, dir: "horizontal", gap: 0, align: "center", bg: "Fläche", clipsContent: true });
      const body = b.box(c, { name: "Inhalt", dir: "vertical", gap: 2, justify: "center", pad: [0, 16], grow: true, height: 64, bg: "Fläche" });
      const t = b.text(body, "Titel", { name: "Titel", size: 17, weight: 600, wide: true });
      const u = b.text(body, "Vorschau der Nachricht", { name: "Untertitel", size: 15, color: "Text sekundär", wide: true });
      const acts = b.box(c, { name: "Aktionen", dir: "horizontal", gap: 0, width: 148, height: 64, visible: open });
      ([["Markieren", "flag", "Warnung"], ["Löschen", "trash", "Fehler"]] as const).forEach(([name, icon, bg]) => {
        const a = b.box(acts, { name, dir: "vertical", gap: 2, justify: "center", align: "center", width: 74, height: 64, bg });
        b.icon(a, icon, { size: 20, color: "Weiß" });
        b.text(a, name, { name: "Text", size: 12, weight: 500, color: "Weiß" });
      });
      if (!title) { title = t; sub = u; }
      ids.push(c);
    });
    b.variants(ids, "iOS/Zelle wischen");
    b.prop(ids[0]!, "Titel", "text", title);
    b.prop(ids[0]!, "Untertitel", "text", sub);
    b.link(ids[0]!, { trigger: "drag", changeTo: { Gewischt: "Ja" }, transition: "smart-animate", duration: 0.25 });
    b.link(ids[1]!, { changeTo: { Gewischt: "Nein" }, transition: "smart-animate", duration: 0.25 });
  }
  // Segmente mit drei Feldern: Klick wechselt zum nächsten
  if (want("iOS/Segmente 3")) {
    const y = s.next(32);
    const ids: Ref[] = [];
    const labels: Ref[] = [];
    [1, 2, 3].forEach((sel, i) => {
      const c = b.component(page, { name: `Auswahl=${sel}`, x: i * 420, y, width: 361, height: 32, dir: "horizontal", gap: 0, align: "center", pad: 2, radius: 9, bg: "Fläche 2" });
      ["Tag", "Woche", "Monat"].forEach((name, k) => {
        const seg = b.box(c, { name: `Segment ${k + 1}`, dir: "horizontal", justify: "center", align: "center", grow: true, height: 28, radius: 7, bg: k + 1 === sel ? "Fläche" : null, ...(k + 1 === sel ? { shadow: { y: 1, blur: 3, color: "#0000001F" } } : {}) });
        const t = b.text(seg, name, { name: "Text", size: 13, weight: k + 1 === sel ? 600 : 400 });
        if (i === 0) labels.push(t);
      });
      ids.push(c);
    });
    b.variants(ids, "iOS/Segmente 3");
    labels.forEach((l, k) => b.prop(ids[0]!, `Segment ${k + 1}`, "text", l));
    ids.forEach((id, i) => b.link(id, { changeTo: { Auswahl: String((i + 1) % 3 + 1) }, transition: "smart-animate", duration: 0.2 }));
  }
  // Popover mit Pfeil (iPad, Mac): Pfeil oben, Inhalt frei
  if (want("iOS/Popover")) {
    const y = s.next(190);
    const c = b.component(page, { name: "iOS/Popover", x: 0, y, width: 320, dir: "vertical", gap: 0, align: "center", hugCross: false });
    b.update(c, { autoLayout: { primarySizing: "hug" } });
    const arrow = b.icon(c, "caret", { name: "Pfeil", size: 24, height: 12, color: "Fläche", shadow: { y: -2, blur: 6, color: "#00000014" } });
    const body = b.box(c, { name: "Inhalt", dir: "vertical", gap: 8, pad: [16, 16], radius: 13, bg: "Fläche", stretch: true, shadow: { y: 8, blur: 32, color: "#0000002E" } });
    b.update(body, { autoLayout: { primarySizing: "hug" } });
    const t = b.text(body, "Titel", { name: "Titel", size: 17, weight: 600, wide: true });
    const m = b.text(body, "Inhalt des Popovers, z. B. Filter oder Details.", { name: "Text", size: 15, color: "Text sekundär", wide: true });
    b.prop(c, "Titel", "text", t);
    b.prop(c, "Text", "text", m);
    b.prop(c, "Pfeil", "boolean", arrow);
  }
}

function desktopExtras(b: Build, page: Ref, s: Shelf, want: (name: string) => boolean) {
  // Kontext- bzw. Werkzeugleistenmenü mit Tastenkürzeln
  if (want("Desktop/Menü")) {
    const y = s.next(180);
    const m = b.component(page, { name: "Desktop/Menü", x: 0, y, width: 220, dir: "vertical", pad: [4, 4], radius: 8, bg: "Fläche", border: "Trennlinie", hugCross: false, shadow: { y: 6, blur: 20, color: "#00000026" } });
    b.update(m, { autoLayout: { primarySizing: "hug" } });
    ([["Kopieren", "⌘C"], ["Duplizieren", "⌘D"], ["Umbenennen", "F2"]] as const).forEach(([name, key], i) => {
      const row = b.box(m, { name: `Eintrag ${i + 1}`, dir: "horizontal", justify: "space-between", align: "center", height: 32, pad: [0, 10], radius: 6, stretch: true });
      const t = b.text(row, name, { name: "Text", size: 14 });
      b.text(row, key, { name: "Kürzel", size: 13, color: "Text sekundär" });
      b.prop(m, `Eintrag ${i + 1}`, "text", t);
      b.link(row, { close: true });
    });
    b.rect(m, { name: "Trennlinie", height: 1, stretch: true, color: "Trennlinie" });
    const del = b.box(m, { name: "Löschen", dir: "horizontal", justify: "space-between", align: "center", height: 32, pad: [0, 10], radius: 6, stretch: true });
    const dt = b.text(del, "Löschen", { name: "Text", size: 14, color: "Fehler" });
    b.text(del, "⌫", { name: "Kürzel", size: 13, color: "Text sekundär" });
    b.prop(m, "Löschen", "text", dt);
    b.link(del, { close: true });
  }
  // Zähler (Badge) für Seitenleiste, Reiter und Symbole
  if (want("Desktop/Zähler")) {
    const y = s.next(20);
    const ids: Ref[] = [];
    let n = "";
    (["Neutral", "Primär", "Fehler"] as const).forEach((st, i) => {
      const c = b.component(page, { name: `Stil=${st}`, x: i * 80, y, height: 20, dir: "horizontal", hug: true, pad: [0, 7], radius: 10, justify: "center", align: "center", bg: st === "Neutral" ? "Fläche 2" : st === "Primär" ? "Primär" : "Fehler" });
      const t = b.text(c, "3", { name: "Anzahl", size: 12, weight: 600, color: st === "Neutral" ? "Text sekundär" : "Auf Primär" });
      if (!n) n = t;
      ids.push(c);
    });
    b.variants(ids, "Desktop/Zähler");
    b.prop(ids[0]!, "Anzahl", "text", n);
  }
}
