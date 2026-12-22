/**
 * Bildschirm-Bausteine je Plattform auf Basis der UI-Kits: Gerüst (Gerät, Kopfleiste, Inhalt, Tab-/Navigationsleiste
 * bzw. Seitenleiste), Tasten, Felder, Listenzeilen und Gruppen. Muster und App-Starter nutzen nur diese Schicht und
 * passen sich so an iOS, Android oder Desktop an.
 */
import type { OpInteraction } from "@moqli/model";
import type { Build, Platform, Ref } from "./build.ts";
import type { IconName } from "./icons.ts";

export interface Tab { label: string; symbol: string; target?: Ref }

export interface ScreenOpts {
  title: string;
  /** Zurück-Pfeil (Zurück im Prototyp) */
  back?: boolean;
  /** iOS: große Navigationsleiste; Android: große App-Leiste */
  large?: boolean;
  action?: string;
  /** Tab-/Navigationsleiste bzw. Seitenleiste mit aktivem Eintrag */
  tabs?: { items: Tab[]; active: number };
  /** Gerät: Standard je Plattform; tablet = iPad (iOS-Kit) */
  tablet?: boolean;
  /** Startpunkt eines Ablaufs */
  flow?: string;
  /** Inhalt mittig (Leerzustände, Anmelden) */
  center?: boolean;
}

export interface Screen { screen: Ref; content: Ref; header?: Ref }

export const SCREEN_SIZE: Record<Platform | "tablet", { w: number; h: number; device: string; landscape?: boolean }> = {
  ios: { w: 393, h: 852, device: "iphone-16" },
  android: { w: 412, h: 923, device: "pixel-9" },
  desktop: { w: 1440, h: 1024, device: "desktop" },
  tablet: { w: 1180, h: 820, device: "ipad-air-11", landscape: true },
};

export const IOS_TABS: Tab[] = [{ label: "Start", symbol: "Start" }, { label: "Suche", symbol: "Suche" }, { label: "Mitteilungen", symbol: "Mitteilungen" }, { label: "Profil", symbol: "Profil" }];
export const ANDROID_TABS: Tab[] = [{ label: "Start", symbol: "Start" }, { label: "Suche", symbol: "Suche" }, { label: "Favoriten", symbol: "Favoriten" }, { label: "Profil", symbol: "Profil" }];
export const DESKTOP_NAV: Tab[] = [{ label: "Übersicht", symbol: "Übersicht" }, { label: "Kunden", symbol: "Kunden" }, { label: "Berichte", symbol: "Berichte" }, { label: "Einstellungen", symbol: "Einstellungen" }];

const nav = (target: Ref | undefined, transition: OpInteraction["transition"] = "instant"): OpInteraction[] => (target ? [{ navigate: target, transition, ...(transition === "push" ? { direction: "left" as const } : {}) }] : []);

export class Ui {
  constructor(readonly b: Build, readonly platform: Platform) {}

  get tabletOk() { return this.platform === "ios"; }

  /** Bildschirm mit Gerät, Kopf, Inhalt und Leisten */
  screen(page: Ref, x: number, y: number, name: string, o: ScreenOpts): Screen {
    const b = this.b, p = this.platform;
    const size = SCREEN_SIZE[o.tablet && p === "ios" ? "tablet" : p];
    if (p === "desktop" || (o.tablet && p === "ios")) return this.wide(page, x, y, name, o, size);
    const screen = b.box(page, {
      name, x, y, width: size.w, height: size.h, dir: "vertical", bg: "Hintergrund", clipsContent: true,
      device: { profile: size.device, safePadding: { top: true, ...(o.tabs ? {} : { bottom: true }) } }, ...(o.flow ? { flowStart: o.flow } : {}),
    });
    let header: Ref;
    if (p === "ios") {
      header = o.large && !o.back
        ? b.instance(screen, "iOS/Navigationsleiste groß", { properties: { Titel: o.title, Aktion: o.action ?? "", Zurück: false }, layoutChild: { alignSelf: "stretch" } })
        : b.instance(screen, "iOS/Navigationsleiste", { properties: { Titel: o.title, Aktion: o.action ?? "", Zurück: !!o.back }, layoutChild: { alignSelf: "stretch" } });
    } else {
      header = o.large
        ? b.instance(screen, "Material/App-Leiste groß", { properties: { Titel: o.title, Zurück: !!o.back }, layoutChild: { alignSelf: "stretch" } })
        : b.instance(screen, "Material/App-Leiste", { variant: { Navigation: o.back ? "Zurück" : "Menü" }, properties: { Titel: o.title }, layoutChild: { alignSelf: "stretch" } });
    }
    if (o.back) b.link(header, { back: true });
    const content = b.box(screen, {
      name: "Inhalt", dir: "vertical", gap: p === "ios" ? 20 : 12, pad: p === "ios" ? [8, 16, 24, 16] : [8, 16, 24, 16], grow: true, stretch: true,
      scroll: "vertical", clipsContent: true, ...(o.center ? { align: "center", justify: "center" } : {}),
    });
    if (o.tabs) this.tabBar(screen, o.tabs.items, o.tabs.active);
    return { screen, content, header };
  }

  private wide(page: Ref, x: number, y: number, name: string, o: ScreenOpts, size: { w: number; h: number; device: string; landscape?: boolean }): Screen {
    const b = this.b, desk = this.platform === "desktop";
    const screen = b.box(page, {
      name, x, y, width: size.w, height: size.h, dir: "horizontal", bg: "Hintergrund", clipsContent: true,
      device: { profile: size.device, ...(size.landscape ? { landscape: true } : {}), ...(desk ? {} : { safePadding: { top: true, bottom: true } }) }, ...(o.flow ? { flowStart: o.flow } : {}),
    });
    if (o.tabs) {
      const side = b.box(screen, { name: "Seitenleiste", dir: "vertical", gap: 4, pad: desk ? [20, 16] : [8, 16], width: desk ? 264 : 320, stretch: true, bg: desk ? "Leiste" : "Fläche 2", ...(desk ? { border: "Trennlinie" } : {}) });
      const brand = b.box(side, { name: "Marke", dir: "horizontal", gap: 10, align: "center", height: desk ? 40 : 52, stretch: true, pad: [0, 8] });
      b.icon(brand, "sparkle", { size: 22, color: "Primär" });
      b.text(brand, desk ? "Moqli App" : "Bibliothek", { size: desk ? 16 : 28, weight: 700 });
      b.box(side, { name: "Abstand", height: 12, width: 10 });
      o.tabs.items.forEach((t, i) => {
        const inst = desk
          ? b.instance(side, "Desktop/Seitenleisteneintrag", { variant: { Symbol: t.symbol, Aktiv: i === o.tabs!.active ? "Ja" : "Nein" }, properties: { Beschriftung: t.label }, layoutChild: { alignSelf: "stretch" } })
          : b.instance(side, "iOS/Zelle", { variant: { Art: "Pfeil" }, properties: { Titel: t.label, Symbol: true }, layoutChild: { alignSelf: "stretch" }, cornerRadius: 10 });
        b.link(inst, ...nav(t.target));
      });
    }
    const main = b.box(screen, { name: "Hauptbereich", dir: "vertical", grow: true, stretch: true });
    let header: Ref;
    if (desk) {
      header = b.box(main, { name: "Kopfzeile", dir: "horizontal", gap: 12, align: "center", pad: [0, 32], height: 64, stretch: true, bg: "Fläche", border: "Trennlinie" });
      if (o.back) { const bk = b.icon(header, "back", { size: 20, color: "Text sekundär" }); b.link(bk, { back: true }); }
      b.text(header, o.title, { name: "Titel", size: 20, weight: 600, layoutChild: { grow: 1 } });
      const search = b.box(header, { name: "Suche", dir: "horizontal", gap: 8, align: "center", pad: [0, 12], width: 260, height: 36, radius: 8, bg: "Fläche 2" });
      b.icon(search, "search", { size: 16, color: "Text sekundär" });
      b.text(search, "Suchen …", { size: 14, color: "Text sekundär" });
      if (o.action) b.instance(header, "Desktop/Taste", { variant: { Stil: "Primär" }, properties: { Beschriftung: o.action } });
    } else {
      header = b.instance(main, "iOS/Navigationsleiste", { properties: { Titel: o.title, Aktion: o.action ?? "", Zurück: !!o.back }, layoutChild: { alignSelf: "stretch" } });
      if (o.back) b.link(header, { back: true });
    }
    const content = b.box(main, { name: "Inhalt", dir: "vertical", gap: desk ? 24 : 20, pad: desk ? 32 : [16, 24], grow: true, stretch: true, scroll: "vertical", clipsContent: true, ...(o.center ? { align: "center", justify: "center" } : {}) });
    return { screen, content, header };
  }

  private tabBar(screen: Ref, items: Tab[], active: number) {
    const b = this.b;
    if (this.platform === "ios") {
      const bar = b.box(screen, { name: "Tab-Leiste", dir: "vertical", stretch: true, height: 83, bg: "Leiste", backgroundBlur: 20 });
      b.rect(bar, { name: "Linie", height: 0.5, stretch: true, color: "Trennlinie" });
      const row = b.box(bar, { name: "Tabs", dir: "horizontal", justify: "space-between", stretch: true, height: 49, pad: [0, 0] });
      items.forEach((t, i) => b.link(b.instance(row, "iOS/Tab", { variant: { Symbol: t.symbol, Aktiv: i === active ? "Ja" : "Nein" }, properties: { Beschriftung: t.label } }), ...nav(t.target)));
    } else {
      const bar = b.box(screen, { name: "Navigationsleiste", dir: "horizontal", justify: "space-between", stretch: true, height: 104, pad: [0, 0, 24, 0], bg: "Leiste" });
      items.forEach((t, i) => b.link(b.instance(bar, "Material/Navigationsziel", { variant: { Symbol: t.symbol, Aktiv: i === active ? "Ja" : "Nein" }, properties: { Beschriftung: t.label } }), ...nav(t.target)));
    }
  }

  /** schwebende Aktion (Android: FAB unten rechts, sonst nichts) */
  fab(s: Screen, target?: Ref) {
    if (this.platform !== "android") return;
    const size = SCREEN_SIZE.android;
    const f = this.b.instance(s.screen, "Material/FAB", { layoutChild: { absolute: true }, x: size.w - 16 - 56, y: size.h - 104 - 16 - 56, constraints: { horizontal: "end", vertical: "end" } });
    this.b.link(f, ...nav(target, "slide-in"));
  }

  title(parent: Ref, text: string, sub?: string) {
    const b = this.b;
    b.text(parent, text, { name: "Überschrift", size: this.platform === "desktop" ? 24 : 28, weight: 700, wide: true });
    if (sub) b.text(parent, sub, { name: "Beschreibung", size: this.platform === "desktop" ? 14 : 15, color: "Text sekundär", wide: true, lh: this.platform === "desktop" ? 20 : 21 });
  }

  button(parent: Ref, label: string, style: "primary" | "secondary" | "plain" = "primary", o: { wide?: boolean; target?: Ref; interactions?: OpInteraction[] } = {}): Ref {
    const b = this.b;
    const variant = this.platform === "ios" ? { Stil: style === "primary" ? "Gefüllt" : style === "secondary" ? "Getönt" : "Einfach" }
      : this.platform === "android" ? { Stil: style === "primary" ? "Gefüllt" : style === "secondary" ? "Tonal" : "Text" }
        : { Stil: style === "primary" ? "Primär" : style === "secondary" ? "Sekundär" : "Geist" };
    const kit = this.platform === "ios" ? "iOS/Taste" : this.platform === "android" ? "Material/Taste" : "Desktop/Taste";
    const r = b.instance(parent, kit, { variant, properties: { Beschriftung: label }, ...(o.wide ? { layoutChild: { alignSelf: "stretch" } } : {}) });
    const list = [...nav(o.target, "push"), ...(o.interactions ?? [])];
    if (list.length) b.link(r, ...list);
    return r;
  }

  /** Eingabefeld mit Beschriftung (Wert leer = Platzhalter) */
  field(parent: Ref, label: string, value = "") {
    const b = this.b;
    if (this.platform === "android") return b.instance(parent, "Material/Textfeld", { properties: { Beschriftung: label, Wert: value || " " }, layoutChild: { alignSelf: "stretch" } });
    if (this.platform === "desktop") return b.instance(parent, "Desktop/Eingabefeld", { properties: { Beschriftung: label, Wert: value || " " }, layoutChild: { alignSelf: "stretch" } });
    const row = b.box(parent, { name: label, dir: "horizontal", align: "center", gap: 12, pad: [0, 16], height: 44, stretch: true, bg: "Fläche" });
    b.text(row, label, { name: "Beschriftung", size: 17, width: 110, autoResize: "height" });
    b.text(row, value || label, { name: "Wert", size: 17, color: value ? "Text" : "Text sekundär", layoutChild: { grow: 1 } });
    return row;
  }

  /** Gruppe von Zeilen (iOS: eingerückt mit Überschrift, sonst Abschnitt) */
  group(parent: Ref, header?: string): Ref {
    const b = this.b;
    const wrap = b.box(parent, { name: header ?? "Gruppe", dir: "vertical", gap: 6, stretch: true, hugCross: false });
    b.update(wrap, { autoLayout: { primarySizing: "hug" } });
    if (header) b.text(wrap, this.platform === "ios" ? header.toUpperCase() : header, { name: "Überschrift", size: this.platform === "ios" ? 13 : 14, weight: this.platform === "ios" ? 400 : 500, color: this.platform === "android" ? "Primär" : "Text sekundär", x: 16, ...(this.platform === "ios" ? { layoutChild: { alignSelf: "auto" } } : {}) });
    const list = b.box(wrap, { name: "Zeilen", dir: "vertical", gap: this.platform === "ios" ? 0 : 0, stretch: true, radius: this.platform === "ios" ? 10 : this.platform === "desktop" ? 12 : 0, clipsContent: true, bg: this.platform === "android" ? null : "Fläche", ...(this.platform === "desktop" ? { border: "Trennlinie" } : {}) });
    b.update(list, { autoLayout: { primarySizing: "hug" } });
    return list;
  }

  /** Zeile in einer Gruppe: mit Pfeil (Ziel), Wert oder Schalter */
  row(list: Ref, title: string, o: { value?: string; toggle?: boolean; sub?: string; target?: Ref; icon?: boolean; interactions?: OpInteraction[] } = {}): Ref {
    const b = this.b;
    const acts = [...nav(o.target, "push"), ...(o.interactions ?? [])];
    let r: Ref;
    if (this.platform === "ios") {
      r = b.instance(list, "iOS/Zelle", { variant: { Art: o.toggle ? "Schalter" : o.value ? "Wert" : "Pfeil" }, properties: { Titel: title, Wert: o.value ?? "", Symbol: !!o.icon }, layoutChild: { alignSelf: "stretch" } });
    } else if (this.platform === "android") {
      if (o.toggle) {
        r = b.box(list, { name: title, dir: "horizontal", align: "center", justify: "space-between", pad: [0, 24, 0, 16], height: 56, stretch: true });
        b.text(r, title, { size: 16 });
        b.instance(r, "Material/Schalter", { variant: { Ein: "Ja" } });
      } else r = b.instance(list, "Material/Listeneintrag", { properties: { Titel: title, Untertitel: o.sub ?? o.value ?? "", Initiale: title.slice(0, 1).toUpperCase() }, layoutChild: { alignSelf: "stretch" } });
    } else {
      r = b.box(list, { name: title, dir: "horizontal", align: "center", justify: "space-between", pad: [0, 16], height: 52, stretch: true, border: "Trennlinie" });
      b.text(r, title, { size: 14, weight: 500 });
      if (o.value) b.text(r, o.value, { size: 14, color: "Text sekundär" });
      else if (o.toggle) {
        const sw = b.box(r, { name: "Schalter", width: 40, height: 22, radius: 11, bg: "Primär", dir: "horizontal", justify: "end", align: "center", pad: [0, 3] });
        b.ellipse(sw, { width: 16, height: 16, color: "Weiß" });
      } else b.icon(r, "chevron", { size: 16, color: "Text sekundär" });
    }
    if (acts.length) b.link(r, ...acts);
    return r;
  }

  search(parent: Ref, placeholder = "Suchen") {
    const b = this.b;
    if (this.platform === "ios") return b.instance(parent, "iOS/Suchfeld", { properties: { Platzhalter: placeholder }, layoutChild: { alignSelf: "stretch" } });
    const box = b.box(parent, { name: "Suche", dir: "horizontal", gap: 12, align: "center", pad: [0, 16], height: this.platform === "android" ? 56 : 40, radius: this.platform === "android" ? 28 : 8, stretch: true, bg: this.platform === "android" ? "Fläche 2" : "Fläche", ...(this.platform === "desktop" ? { border: "Trennlinie" } : {}) });
    b.icon(box, "search", { size: 20, color: "Text sekundär" });
    b.text(box, placeholder, { size: this.platform === "android" ? 16 : 14, color: "Text sekundär" });
    return box;
  }

  /** Auswahl zwischen zwei Ansichten (Segmente bzw. Chips) */
  choice(parent: Ref, a: string, c: string) {
    const b = this.b;
    if (this.platform === "ios") return b.instance(parent, "iOS/Segmente", { variant: { Auswahl: "1" }, properties: { "Segment 1": a, "Segment 2": c }, layoutChild: { alignSelf: "stretch" } });
    const row = b.box(parent, { name: "Filter", dir: "horizontal", gap: 8, stretch: true, height: this.platform === "android" ? 32 : 40 });
    if (this.platform === "android") { b.instance(row, "Material/Chip", { variant: { Ausgewählt: "Ja" }, properties: { Beschriftung: a } }); b.instance(row, "Material/Chip", { variant: { Ausgewählt: "Nein" }, properties: { Beschriftung: c } }); }
    else { b.instance(row, "Desktop/Reiter", { variant: { Aktiv: "Ja" }, properties: { Beschriftung: a } }); b.instance(row, "Desktop/Reiter", { variant: { Aktiv: "Nein" }, properties: { Beschriftung: c } }); }
    return row;
  }

  /** Platzhalter für ein Bild (Fläche mit Symbol) */
  image(parent: Ref, h: number, icon: IconName = "sparkle", radius = 12) {
    const b = this.b;
    const r = b.box(parent, { name: "Bild", dir: "horizontal", justify: "center", align: "center", height: h, stretch: true, radius, bg: "Primär hell" });
    b.icon(r, icon, { size: Math.min(64, h / 3), color: "Primär" });
    return r;
  }

  /** Karte mit Titel und Text (Android: Material-Karte, sonst Rahmen) */
  card(parent: Ref, title: string, text: string, o: { grow?: boolean } = {}) {
    const b = this.b;
    if (this.platform === "android") return b.instance(parent, "Material/Karte", { properties: { Titel: title, Text: text }, layoutChild: o.grow ? { grow: 1 } : { alignSelf: "stretch" } });
    const c = b.box(parent, { name: title, dir: "vertical", gap: 6, pad: 16, radius: 12, bg: "Fläche", ...(o.grow ? { grow: true } : { stretch: true }), ...(this.platform === "desktop" ? { border: "Trennlinie" } : {}), hugCross: false });
    b.update(c, { autoLayout: { primarySizing: "hug" } });
    b.text(c, title, { name: "Titel", size: 16, weight: 600, wide: true });
    b.text(c, text, { name: "Text", size: 14, color: "Text sekundär", wide: true, lh: 20 });
    return c;
  }

  /** Kennzahlen (Desktop: Kennzahl-Komponente, sonst Karten) */
  metric(parent: Ref, title: string, value: string, trend: string) {
    const b = this.b;
    if (this.platform === "desktop") return b.instance(parent, "Desktop/Kennzahl", { properties: { Titel: title, Wert: value, Trend: trend }, layoutChild: { grow: 1 } });
    const c = b.box(parent, { name: title, dir: "vertical", gap: 4, pad: 14, radius: 12, bg: "Fläche", grow: true, hugCross: false });
    b.update(c, { autoLayout: { primarySizing: "hug" } });
    b.text(c, title, { size: 13, color: "Text sekundär" });
    b.text(c, value, { size: 22, weight: 700 });
    b.text(c, trend, { size: 12, weight: 500, color: "Erfolg" });
    return c;
  }

  /** Balkendiagramm aus Rechtecken */
  chart(parent: Ref, values: number[], height = 160) {
    const b = this.b;
    const c = b.box(parent, { name: "Diagramm", dir: "horizontal", gap: this.platform === "desktop" ? 16 : 8, align: "end", pad: 16, height: height + 32, stretch: true, radius: 12, bg: "Fläche", ...(this.platform === "desktop" ? { border: "Trennlinie" } : {}) });
    const max = Math.max(...values, 1);
    values.forEach((v, i) => b.rect(c, { name: `Balken ${i + 1}`, height: Math.max(4, Math.round((v / max) * height)), radius: 4, color: i === values.length - 1 ? "Primär" : "Primär hell", layoutChild: { grow: 1 } }));
    return c;
  }

  /** Tabelle (Desktop-Komponente; sonst Zeilen) */
  table(parent: Ref, rows: [string, string, string, string][]) {
    const b = this.b;
    if (this.platform !== "desktop") { const g = this.group(parent); for (const r of rows) this.row(g, r[0], { value: r[3] }); return g; }
    const t = b.box(parent, { name: "Tabelle", dir: "vertical", stretch: true, radius: 12, clipsContent: true, border: "Trennlinie", hugCross: false });
    b.update(t, { autoLayout: { primarySizing: "hug" } });
    b.instance(t, "Desktop/Tabellenzeile", { variant: { Art: "Kopf" }, properties: { "Spalte 1": "Name", "Spalte 2": "E-Mail", "Spalte 3": "Status", "Spalte 4": "Umsatz" }, layoutChild: { alignSelf: "stretch" } });
    for (const r of rows) b.instance(t, "Desktop/Tabellenzeile", { variant: { Art: "Zeile" }, properties: { "Spalte 1": r[0], "Spalte 2": r[1], "Spalte 3": r[2], "Spalte 4": r[3] }, layoutChild: { alignSelf: "stretch" } });
    return t;
  }

  /** Zeile mit mehreren Elementen nebeneinander (Kennzahlen, Karten) */
  hrow(parent: Ref, name = "Reihe", gap?: number) {
    const r = this.b.box(parent, { name, dir: "horizontal", gap: gap ?? (this.platform === "desktop" ? 24 : 12), stretch: true, hugCross: true });
    return r;
  }
}
