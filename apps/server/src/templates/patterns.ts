/**
 * Muster-Bildschirme (Onboarding, Anmelden, Liste, Detail, Einstellungen, Leerzustand, Formular, Dashboard) für
 * iOS, Android und Desktop – gebaut aus den UI-Kits über die Bildschirm-Schicht.
 */
import type { Ref } from "./build.ts";
import type { Screen, Ui } from "./ui.ts";

export type PatternKind = "onboarding" | "login" | "list" | "detail" | "settings" | "empty" | "form" | "dashboard";

export const PATTERNS: { id: PatternKind; name: string; description: string }[] = [
  { id: "onboarding", name: "Onboarding", description: "Begrüßung mit Bild, Text, Seitenpunkten und Start-Taste" },
  { id: "login", name: "Anmelden", description: "E-Mail, Passwort, Anmelden, Passwort vergessen" },
  { id: "list", name: "Liste", description: "Suche, Filter und Einträge, die zum Detail führen" },
  { id: "detail", name: "Detail", description: "Bild, Titel, Text, Eigenschaften und Aktion" },
  { id: "settings", name: "Einstellungen", description: "Gruppierte Einstellungen mit Schaltern und Hell/Dunkel" },
  { id: "empty", name: "Leerzustand", description: "Noch keine Inhalte – Erklärung und erste Aktion" },
  { id: "form", name: "Formular", description: "Eingabefelder, Auswahl und Speichern" },
  { id: "dashboard", name: "Dashboard", description: "Kennzahlen, Diagramm und letzte Einträge" },
];

export interface PatternTargets { next?: Ref; detail?: Ref }

/** Muster als Bildschirm an (x, y) auf der Seite; liefert den Bildschirm */
export function pattern(ui: Ui, kind: PatternKind, page: Ref, x: number, y: number, o: { tablet?: boolean; targets?: PatternTargets; name?: string } = {}): Screen {
  const b = ui.b, p = ui.platform, t = o.targets ?? {};
  const name = o.name ?? PATTERNS.find((q) => q.id === kind)!.name;
  const tablet = !!o.tablet;
  switch (kind) {
    case "onboarding": {
      const s = ui.screen(page, x, y, name, { title: "", center: true, tablet });
      b.update(s.header!, { visible: false });
      ui.image(s.content, p === "desktop" ? 320 : 280, "sparkle", 24);
      const txt = b.box(s.content, { name: "Text", dir: "vertical", gap: 10, align: "center", stretch: true, hugCross: false });
      b.update(txt, { autoLayout: { primarySizing: "hug" } });
      b.text(txt, "Willkommen", { size: p === "desktop" ? 32 : 30, weight: 700, textAlign: "center" });
      b.text(txt, "Alles Wichtige an einem Ort – schnell erfasst, übersichtlich sortiert und auf allen Geräten dabei.", { size: 16, color: "Text sekundär", textAlign: "center", wide: true, lh: 22 });
      const dots = b.box(s.content, { name: "Seitenpunkte", dir: "horizontal", gap: 8, hug: true });
      [0, 1, 2].forEach((i) => b.ellipse(dots, { width: 8, height: 8, color: i === 0 ? "Primär" : "Trennlinie" }));
      ui.button(s.content, "Los geht's", "primary", { wide: p !== "desktop", ...(t.next ? { target: t.next } : {}) });
      ui.button(s.content, "Überspringen", "plain", t.next ? { target: t.next } : {});
      return s;
    }
    case "login": {
      const s = ui.screen(page, x, y, name, { title: p === "android" ? "Anmelden" : "", center: p === "desktop", tablet });
      if (p === "ios") b.update(s.header!, { visible: false });
      const box = p === "desktop" ? b.box(s.content, { name: "Anmeldekarte", dir: "vertical", gap: 16, pad: 32, width: 400, radius: 16, bg: "Fläche", border: "Trennlinie", hugCross: false }) : s.content;
      if (p === "desktop") b.update(box, { autoLayout: { primarySizing: "hug" } });
      if (p !== "desktop") b.box(box, { name: "Abstand", height: p === "ios" ? 40 : 8, width: 10 });
      b.icon(box, "lock", { size: 40, color: "Primär" });
      ui.title(box, "Anmelden", "Mit deinem Konto weitermachen.");
      const fields = p === "ios" ? ui.group(box) : box;
      ui.field(fields, "E-Mail", "");
      ui.field(fields, "Passwort", "");
      ui.button(box, "Anmelden", "primary", { wide: true, ...(t.next ? { target: t.next } : {}) });
      ui.button(box, "Passwort vergessen?", "plain");
      return s;
    }
    case "list": {
      const s = ui.screen(page, x, y, name, { title: "Einträge", large: true, action: p === "desktop" ? "Neu" : "Bearbeiten", tablet });
      ui.search(s.content);
      ui.choice(s.content, "Alle", "Favoriten");
      if (p === "desktop") ui.table(s.content, [["Erika Mustermann", "erika@example.com", "Aktiv", "1.240 €"], ["Max Muster", "max@example.com", "Neu", "980 €"], ["Lea Beispiel", "lea@example.com", "Aktiv", "2.310 €"], ["Tom Probe", "tom@example.com", "Pausiert", "120 €"]]);
      else {
        const g = ui.group(s.content, "Heute");
        for (const [title, sub] of [["Einkaufen", "Milch, Brot, Äpfel"], ["Arzttermin", "10:30 Uhr"], ["Projekt planen", "Meilensteine festlegen"], ["Sport", "18:00 Uhr"]] as const) ui.row(g, title, { sub, ...(t.detail ? { target: t.detail } : {}) });
      }
      ui.fab(s, t.detail);
      return s;
    }
    case "detail": {
      const s = ui.screen(page, x, y, name, { title: "Einkaufen", back: true, action: p === "ios" ? "Bearbeiten" : undefined, tablet });
      ui.image(s.content, p === "desktop" ? 280 : 200, "sparkle");
      ui.title(s.content, "Einkaufen", "Wochenmarkt am Samstag – frisches Obst, Gemüse und Brot für die ganze Woche.");
      const g = ui.group(s.content, "Details");
      ui.row(g, "Datum", { value: "Sa., 21. Nov." });
      ui.row(g, "Ort", { value: "Marktplatz" });
      ui.row(g, "Erinnerung", { toggle: true });
      ui.button(s.content, "Als erledigt markieren", "primary", { wide: p !== "desktop", interactions: [{ back: true }] });
      return s;
    }
    case "settings": {
      const s = ui.screen(page, x, y, name, { title: "Einstellungen", large: true, tablet });
      const acc = ui.group(s.content, "Konto");
      ui.row(acc, "Profil", { value: "Erika", icon: true });
      ui.row(acc, "Passwort ändern", { icon: true });
      const g = ui.group(s.content, "Allgemein");
      ui.row(g, "Mitteilungen", { toggle: true, icon: true });
      ui.row(g, "Hell", { value: "Erscheinungsbild", interactions: [{ setMode: { collection: "Thema", mode: "Hell" } }] });
      ui.row(g, "Dunkel", { value: "Erscheinungsbild", interactions: [{ setMode: { collection: "Thema", mode: "Dunkel" } }] });
      const h = ui.group(s.content, "Hilfe");
      ui.row(h, "Datenschutz");
      ui.row(h, "Version", { value: "1.0.0" });
      return s;
    }
    case "empty": {
      const s = ui.screen(page, x, y, name, { title: "Einträge", large: true, center: true, tablet });
      const ic = b.box(s.content, { name: "Symbol", width: 96, height: 96, radius: 48, bg: "Primär hell", dir: "horizontal", justify: "center", align: "center" });
      b.icon(ic, "inbox", { size: 44, color: "Primär" });
      const txt = b.box(s.content, { name: "Text", dir: "vertical", gap: 8, align: "center", width: p === "desktop" ? 420 : 300, hugCross: false });
      b.update(txt, { autoLayout: { primarySizing: "hug" } });
      b.text(txt, "Noch nichts hier", { size: 22, weight: 700, textAlign: "center" });
      b.text(txt, "Lege deinen ersten Eintrag an – er erscheint dann hier in der Übersicht.", { size: 15, color: "Text sekundär", textAlign: "center", wide: true, lh: 21 });
      ui.button(s.content, "Ersten Eintrag anlegen", "primary", t.next ? { target: t.next } : {});
      return s;
    }
    case "form": {
      const s = ui.screen(page, x, y, name, { title: "Neuer Eintrag", back: true, action: p === "ios" ? "Sichern" : undefined, tablet });
      const box = p === "desktop" ? b.box(s.content, { name: "Formular", dir: "vertical", gap: 16, width: 560, hugCross: false }) : s.content;
      if (p === "desktop") b.update(box, { autoLayout: { primarySizing: "hug" } });
      ui.title(box, "Neuer Eintrag");
      const g = p === "ios" ? ui.group(box, "Angaben") : box;
      ui.field(g, "Titel", "");
      ui.field(g, "Datum", "21.11.2026");
      ui.field(g, "Notiz", "");
      ui.choice(box, "Privat", "Arbeit");
      const r = p === "ios" ? ui.group(box) : box;
      ui.row(r, "Erinnerung", { toggle: true });
      ui.button(box, "Speichern", "primary", { wide: p !== "desktop", interactions: [{ back: true }] });
      return s;
    }
    case "dashboard": {
      const s = ui.screen(page, x, y, name, { title: "Übersicht", large: true, action: p === "desktop" ? "Bericht" : undefined, tablet });
      const k = ui.hrow(s.content, "Kennzahlen");
      ui.metric(k, "Umsatz", "48.290 €", "+12,4 %");
      ui.metric(k, "Kunden", "1.204", "+3,1 %");
      if (p === "desktop" || tablet) ui.metric(k, "Bestellungen", "312", "+8,0 %");
      ui.chart(s.content, [42, 55, 38, 61, 70, 66, 84, 90]);
      if (p === "desktop") ui.table(s.content, [["Erika Mustermann", "erika@example.com", "Aktiv", "1.240 €"], ["Max Muster", "max@example.com", "Neu", "980 €"], ["Lea Beispiel", "lea@example.com", "Aktiv", "2.310 €"]]);
      else { const g = ui.group(s.content, "Zuletzt"); ui.row(g, "Bestellung 1042", { value: "84 €" }); ui.row(g, "Bestellung 1041", { value: "129 €" }); ui.row(g, "Bestellung 1040", { value: "32 €" }); }
      return s;
    }
  }
}
