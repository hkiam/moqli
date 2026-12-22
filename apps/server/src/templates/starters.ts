/**
 * App-Starter: komplette Dateien mit Thema (Hell/Dunkel), UI-Kit auf der Seite „Komponenten“, verbundenen
 * Bildschirmen (Tab-/Navigationsleiste, Detail mit Zurück, Ablauf-Startpunkt) und App-Icon.
 */
import { Build, type Platform, type Ref } from "./build.ts";
import { kit, tokenOp } from "./kits.ts";
import { pattern } from "./patterns.ts";
import { ANDROID_TABS, DESKTOP_NAV, IOS_TABS, SCREEN_SIZE, Ui, type Tab } from "./ui.ts";

export type StarterKind = "iphone" | "ipad" | "android" | "desktop" | "web";

export const STARTERS: { id: StarterKind; name: string; description: string; platform: Platform; device: string }[] = [
  { id: "iphone", name: "iPhone-App", description: "Tab-Leiste mit vier Bereichen, Listen, Detail mit Zurück, Einstellungen mit Hell/Dunkel – iOS-Kit", platform: "ios", device: "iPhone 16" },
  { id: "ipad", name: "iPad-App", description: "Seitenleiste und Inhalt im Querformat, Detail, Formular – iOS-Kit", platform: "ios", device: "iPad Air 11″" },
  { id: "android", name: "Android-App", description: "Material 3 mit Navigationsleiste, FAB, Listen, Karten und Einstellungen", platform: "android", device: "Pixel 9" },
  { id: "desktop", name: "Desktop-App", description: "Dashboard mit Seitenleiste, Kennzahlen, Diagramm, Tabelle und Einstellungen", platform: "desktop", device: "Desktop 1440" },
  { id: "web", name: "Responsive Website", description: "Startseite für Desktop und Mobil mit Breakpoints (Mobil, Tablet, Desktop)", platform: "desktop", device: "Desktop + iPhone" },
];

const GAP = 80;

/** Befehle für einen Starter; `screensPage` ist die erste (leere) Seite der neuen Datei */
export function starterOps(kind: StarterKind, screensPage: string): { ops: import("@moqli/model").Op[]; platform: Platform } {
  const def = STARTERS.find((s) => s.id === kind)!;
  const b = new Build("s");
  b.push(tokenOp(def.platform));
  if (kind === "web") b.push({ op: "variables", collection: "Breite", modes: ["Mobil", "Tablet", "Desktop"], breakpoints: { Mobil: 0, Tablet: 768, Desktop: 1280 }, variables: { "Rand": { type: "number", values: { Mobil: 16, Tablet: 32, Desktop: 80 } }, "Überschrift": { type: "number", values: { Mobil: 34, Tablet: 44, Desktop: 56 } } } });
  const comps = b.page("Komponenten");
  kit(b, def.platform, comps);
  if (kind === "web") kit(b, "ios", comps); // für die Mobilfassung
  appIcon(b, comps, def.platform);
  const page = screensPage;
  const ui = new Ui(b, def.platform);
  const size = SCREEN_SIZE[kind === "ipad" ? "tablet" : def.platform];
  const at = (i: number) => i * (size.w + GAP);

  if (kind === "web") { website(b, page); return { ops: b.ops, platform: def.platform }; }

  // Ziele erst als Platzhalter-Refs anlegen: Bildschirme verweisen aufeinander (Tabs, Detail, Zurück)
  const tabs: Tab[] = (kind === "android" ? ANDROID_TABS : kind === "desktop" ? DESKTOP_NAV : kind === "ipad" ? [{ label: "Übersicht", symbol: "" }, { label: "Neu", symbol: "" }, { label: "Einstellungen", symbol: "" }] : IOS_TABS).map((t) => ({ ...t }));
  const refs = tabs.map((_, i) => `$s_tab${i}`);
  const detailRef = "$s_detail";
  tabs.forEach((t, i) => { t.target = refs[i]; });
  const tablet = kind === "ipad";
  const screens: Ref[] = [];
  const rename = (from: Ref, to: Ref) => b.alias(from, to);

  const make = (i: number, fn: () => Ref) => { const r = fn(); rename(r, refs[i]!); screens.push(refs[i]!); };
  if (kind === "iphone") {
    make(0, () => home(ui, page, at(0), tabs, 0, detailRef).screen);
    make(1, () => { const s = ui.screen(page, at(1), 0, "Suche", { title: "Suche", large: true, tabs: { items: tabs, active: 1 } }); ui.search(s.content, "Einträge, Orte, Personen"); const g = ui.group(s.content, "Vorschläge"); for (const t of ["Einkaufen", "Arzttermin", "Projekt planen", "Sport"]) ui.row(g, t, { target: detailRef }); return s.screen; });
    make(2, () => { const s = ui.screen(page, at(2), 0, "Mitteilungen", { title: "Mitteilungen", large: true, tabs: { items: tabs, active: 2 } }); const g = ui.group(s.content, "Heute"); for (const [t, v] of [["Erinnerung: Sport", "18:00"], ["Neuer Kommentar", "9:41"], ["Einkaufsliste geteilt", "8:15"]]) ui.row(g, t!, { value: v }); return s.screen; });
    make(3, () => profile(ui, page, at(3), tabs, 3).screen);
  } else if (kind === "android") {
    make(0, () => home(ui, page, at(0), tabs, 0, detailRef).screen);
    make(1, () => { const s = ui.screen(page, at(1), 0, "Suche", { title: "Suche", tabs: { items: tabs, active: 1 } }); ui.search(s.content, "Einträge durchsuchen"); ui.choice(s.content, "Alle", "Neu"); const g = ui.group(s.content, "Zuletzt gesucht"); for (const t of ["Einkaufen", "Arzttermin", "Projekt planen"]) ui.row(g, t, { target: detailRef }); return s.screen; });
    make(2, () => { const s = ui.screen(page, at(2), 0, "Favoriten", { title: "Favoriten", tabs: { items: tabs, active: 2 } }); for (const [t, x] of [["Wochenmarkt", "Samstags ab 8 Uhr frisches Obst und Gemüse."], ["Lauftreff", "Dienstag und Donnerstag, 18 Uhr im Park."], ["Buchclub", "Nächstes Treffen am 3. Dezember."]]) ui.card(s.content, t!, x!); return s.screen; });
    make(3, () => profile(ui, page, at(3), tabs, 3).screen);
  } else if (kind === "desktop") {
    make(0, () => { const s = ui.screen(page, at(0), 0, "Übersicht", { title: "Übersicht", action: "Bericht", tabs: { items: tabs, active: 0 }, flow: "App" }); dashboardBody(ui, s.content); return s.screen; });
    make(1, () => { const s = ui.screen(page, at(1), 0, "Kunden", { title: "Kunden", action: "Neuer Kunde", tabs: { items: tabs, active: 1 } }); ui.choice(s.content, "Alle", "Aktiv"); ui.table(s.content, [["Erika Mustermann", "erika@example.com", "Aktiv", "1.240 €"], ["Max Muster", "max@example.com", "Neu", "980 €"], ["Lea Beispiel", "lea@example.com", "Aktiv", "2.310 €"], ["Tom Probe", "tom@example.com", "Pausiert", "120 €"], ["Ina Test", "ina@example.com", "Aktiv", "760 €"]]); return s.screen; });
    make(2, () => { const s = ui.screen(page, at(2), 0, "Berichte", { title: "Berichte", tabs: { items: tabs, active: 2 } }); ui.chart(s.content, [30, 42, 51, 47, 63, 72, 69, 80, 88, 94, 90, 101], 240); const r = ui.hrow(s.content); ui.card(r, "Quartal", "Umsatz +18 % gegenüber dem Vorquartal.", { grow: true }); ui.card(r, "Neukunden", "212 neue Kunden, davon 64 % über Empfehlungen.", { grow: true }); return s.screen; });
    make(3, () => { const s = ui.screen(page, at(3), 0, "Einstellungen", { title: "Einstellungen", tabs: { items: tabs, active: 3 } }); const f = b.box(s.content, { name: "Formular", dir: "vertical", gap: 16, width: 560, hugCross: false }); b.update(f, { autoLayout: { primarySizing: "hug" } }); ui.field(f, "Firmenname", "Muster GmbH"); ui.field(f, "E-Mail", "info@example.com"); const g = ui.group(f, "Darstellung"); ui.row(g, "Hell", { value: "Erscheinungsbild", interactions: [{ setMode: { collection: "Thema", mode: "Hell" } }] }); ui.row(g, "Dunkel", { value: "Erscheinungsbild", interactions: [{ setMode: { collection: "Thema", mode: "Dunkel" } }] }); ui.button(f, "Speichern"); return s.screen; });
  } else {
    // iPad: Seitenleiste mit Übersicht, Neu, Einstellungen
    make(0, () => { const s = ui.screen(page, at(0), 0, "Übersicht", { title: "Übersicht", action: "Bearbeiten", tabs: { items: tabs, active: 0 }, tablet, flow: "App" }); dashboardBody(ui, s.content, true, detailRef); return s.screen; });
    make(1, () => pattern(ui, "form", page, at(1), 0, { tablet, name: "Neu" }).screen);
    make(2, () => pattern(ui, "settings", page, at(2), 0, { tablet }).screen);
  }
  // Detail (über Listen erreichbar, mit Zurück)
  const d = pattern(ui, "detail", page, at(screens.length), 0, { tablet });
  rename(d.screen, detailRef);
  // weitere Muster darunter: Onboarding → Start, Anmelden → Start, Leerzustand
  const y2 = size.h + 200;
  const ob = pattern(ui, "onboarding", page, 0, y2, { tablet, targets: { next: "$s_login" } });
  b.update(ob.screen, { flowStart: "Erster Start" });
  const lg = pattern(ui, "login", page, at(1), y2, { tablet, targets: { next: refs[0]! } });
  rename(lg.screen, "$s_login");
  pattern(ui, "empty", page, at(2), y2, { tablet });
  return { ops: b.ops, platform: def.platform };
}

function home(ui: Ui, page: string, x: number, tabs: Tab[], active: number, detail: Ref) {
  const s = ui.screen(page, x, 0, "Start", { title: "Übersicht", large: true, action: ui.platform === "ios" ? "Bearbeiten" : undefined, tabs: { items: tabs, active }, flow: "App" });
  ui.choice(s.content, "Heute", "Woche");
  const g = ui.group(s.content, "Heute");
  for (const [t, sub] of [["Einkaufen", "Milch, Brot, Äpfel"], ["Arzttermin", "10:30 Uhr"], ["Projekt planen", "Meilensteine festlegen"]] as const) ui.row(g, t, { sub, icon: true, target: detail });
  const g2 = ui.group(s.content, "Zuletzt");
  ui.row(g2, "Lauftreff", { value: "Gestern" });
  ui.row(g2, "Buchclub", { value: "Mo." });
  if (ui.platform === "ios") ui.button(s.content, "Neuer Eintrag", "primary", { wide: true, target: detail });
  ui.fab(s, detail);
  return s;
}

function profile(ui: Ui, page: string, x: number, tabs: Tab[], active: number) {
  const b = ui.b;
  const s = ui.screen(page, x, 0, "Profil", { title: "Profil", large: true, tabs: { items: tabs, active } });
  const head = b.box(s.content, { name: "Person", dir: "horizontal", gap: 14, align: "center", pad: 16, radius: 12, bg: "Fläche", stretch: true, hugCross: true });
  const av = b.box(head, { name: "Avatar", width: 60, height: 60, radius: 30, bg: "Primär", dir: "horizontal", justify: "center", align: "center" });
  b.text(av, "EM", { size: 22, weight: 600, color: "Auf Primär" });
  const col = b.box(head, { name: "Name", dir: "vertical", gap: 2, hug: true });
  b.text(col, "Erika Mustermann", { size: 18, weight: 600 });
  b.text(col, "erika@example.com", { size: 14, color: "Text sekundär" });
  const g = ui.group(s.content, "Einstellungen");
  ui.row(g, "Mitteilungen", { toggle: true, icon: true });
  ui.row(g, "Hell", { value: "Erscheinungsbild", interactions: [{ setMode: { collection: "Thema", mode: "Hell" } }] });
  ui.row(g, "Dunkel", { value: "Erscheinungsbild", interactions: [{ setMode: { collection: "Thema", mode: "Dunkel" } }] });
  const g2 = ui.group(s.content, "Konto");
  ui.row(g2, "Abmelden", { target: "$s_login" });
  return s;
}

function dashboardBody(ui: Ui, content: Ref, tablet = false, detail?: Ref) {
  const k = ui.hrow(content, "Kennzahlen");
  ui.metric(k, "Umsatz", "48.290 €", "+12,4 % zum Vormonat");
  ui.metric(k, "Kunden", "1.204", "+3,1 %");
  ui.metric(k, "Bestellungen", "312", "+8,0 %");
  ui.chart(content, [42, 55, 38, 61, 70, 66, 84, 90, 76, 95, 88, 104], tablet ? 160 : 220);
  if (ui.platform === "desktop") ui.table(content, [["Erika Mustermann", "erika@example.com", "Aktiv", "1.240 €"], ["Max Muster", "max@example.com", "Neu", "980 €"], ["Lea Beispiel", "lea@example.com", "Aktiv", "2.310 €"]]);
  else { const g = ui.group(content, "Zuletzt"); for (const t of ["Einkaufen", "Arzttermin", "Projekt planen"]) ui.row(g, t, detail ? { target: detail } : {}); }
}

/** App-Icon (1024 × 1024) auf der Komponentenseite – der React-Export macht daraus die Icons der Web-App */
function appIcon(b: Build, page: Ref, platform: Platform) {
  const f = b.box(page, { name: "App-Icon", x: -1200, y: 0, width: 1024, height: 1024, bg: "Primär", dir: "horizontal", justify: "center", align: "center", radius: platform === "ios" ? 0 : 224 });
  b.icon(f, "sparkle", { size: 560, color: "Auf Primär" });
}

/** Responsive Startseite: Desktop und Mobil */
function website(b: Build, page: string) {
  const make = (x: number, mobile: boolean) => {
    const w = mobile ? 393 : 1440;
    const s = b.box(page, { name: mobile ? "Startseite Mobil" : "Startseite Desktop", x, y: 0, width: w, height: mobile ? 1900 : 1500, dir: "vertical", bg: "Hintergrund", clipsContent: true, device: { profile: mobile ? "iphone-16" : "desktop", ...(mobile ? { safePadding: { top: true } } : {}) }, ...(mobile ? {} : { flowStart: "Website" }) });
    const pad = mobile ? 16 : 80;
    const head = b.box(s, { name: "Kopf", dir: "horizontal", justify: "space-between", align: "center", pad: [0, pad], height: mobile ? 56 : 72, stretch: true, bg: "Fläche", border: "Trennlinie" });
    const brand = b.box(head, { name: "Marke", dir: "horizontal", gap: 8, align: "center", hug: true });
    b.icon(brand, "sparkle", { size: 24, color: "Primär" });
    b.text(brand, "Moqli", { size: 18, weight: 700 });
    if (mobile) b.icon(head, "menu");
    else {
      const navRow = b.box(head, { name: "Navigation", dir: "horizontal", gap: 28, align: "center", hug: true });
      for (const t of ["Funktionen", "Preise", "Kontakt"]) b.text(navRow, t, { size: 15, weight: 500, color: "Text sekundär" });
      b.instance(navRow, "Desktop/Taste", { variant: { Stil: "Primär" }, properties: { Beschriftung: "Kostenlos starten" } });
    }
    const hero = b.box(s, { name: "Hero", dir: mobile ? "vertical" : "horizontal", gap: mobile ? 24 : 64, align: "center", pad: [mobile ? 40 : 96, pad], stretch: true, hugCross: true });
    const txt = b.box(hero, { name: "Text", dir: "vertical", gap: 20, ...(mobile ? { stretch: true } : { grow: true }), hugCross: false });
    b.update(txt, { autoLayout: { primarySizing: "hug" } });
    b.text(txt, "Oberflächen gestalten, die überall passen", { name: "Überschrift", size: mobile ? 34 : 56, weight: 700, wide: true, lh: mobile ? 40 : 64 });
    b.text(txt, "Vom Entwurf bis zur App: Geräte, Komponenten und Code an einem Ort – für Telefon, Tablet und Desktop.", { size: mobile ? 17 : 20, color: "Text sekundär", wide: true, lh: mobile ? 24 : 30 });
    const cta = b.box(txt, { name: "Aktionen", dir: "horizontal", gap: 12, hug: true });
    b.instance(cta, "Desktop/Taste", { variant: { Stil: "Primär" }, properties: { Beschriftung: "Jetzt ausprobieren" } });
    b.instance(cta, "Desktop/Taste", { variant: { Stil: "Sekundär" }, properties: { Beschriftung: "Mehr erfahren" } });
    // senkrechte Abschnitte (Mobil) wachsen in der Höhe mit, waagerechte (Desktop) über die Gegenachse
    if (mobile) b.update(hero, { autoLayout: { primarySizing: "hug", counterSizing: "fixed" } });
    const img = b.box(hero, { name: "Bild", width: mobile ? 361 : 560, height: mobile ? 240 : 400, radius: 24, bg: "Primär hell", dir: "horizontal", justify: "center", align: "center", ...(mobile ? { stretch: true } : {}) });
    b.icon(img, "sparkle", { size: 120, color: "Primär" });
    const feat = b.box(s, { name: "Funktionen", dir: mobile ? "vertical" : "horizontal", gap: 24, pad: [mobile ? 24 : 48, pad], stretch: true, hugCross: true });
    if (mobile) b.update(feat, { autoLayout: { primarySizing: "hug", counterSizing: "fixed" } });
    for (const [t, x, ic] of [["Für jedes Gerät", "Safe Areas, Systemleisten und Gerätehüllen für iPhone, iPad, Android und Desktop.", "grid"], ["Komponenten", "UI-Kits für iOS, Material und Desktop mit Varianten und Eigenschaften.", "star"], ["Echter Code", "React-Export als installierbare Web-App mit Navigation und Zuständen.", "chart"]] as const) {
      const c = b.box(feat, { name: t, dir: "vertical", gap: 10, pad: 24, radius: 16, bg: "Fläche", border: "Trennlinie", ...(mobile ? { stretch: true } : { grow: true }), hugCross: false });
      b.update(c, { autoLayout: { primarySizing: "hug" } });
      b.icon(c, ic, { size: 28, color: "Primär" });
      b.text(c, t, { size: 18, weight: 600, wide: true });
      b.text(c, x, { size: 15, color: "Text sekundär", wide: true, lh: 22 });
    }
    const foot = b.box(s, { name: "Fuß", dir: "horizontal", justify: "space-between", align: "center", pad: [24, pad], stretch: true, hugCross: true });
    b.text(foot, "© 2026 Moqli", { size: 13, color: "Text sekundär" });
    b.text(foot, "Impressum · Datenschutz", { size: 13, color: "Text sekundär" });
    // Seite so hoch wie ihr Inhalt (scrollt im Prototyp)
    b.update(s, { autoLayout: { primarySizing: "hug" } });
  };
  make(0, false);
  make(1440 + GAP * 2, true);
}
