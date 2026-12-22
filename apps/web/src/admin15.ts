/**
 * Verwaltung (Welle 15.3/15.4), reine Logik ohne React: Mitgliedersuche, Geräte aus dem User-Agent, Texte für Bestätigungen
 * und Zustellungen von Webhooks.
 */
import { ORG_ROLE_LABEL, type Member, type OrgRole, type WebhookDelivery } from "./api.ts";

/** Kleinschreibung ohne Akzente, damit „Müller“ auch mit „muller“ gefunden wird */
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/**
 * Mitgliederliste filtern: jedes Wort der Suche muss in Name, E-Mail oder Rolle (Schlüssel oder Bezeichnung) vorkommen.
 * „deaktiviert“ bzw. „befristet“ finden deaktivierte bzw. befristete Zugänge.
 */
export function filterMembers<M extends Pick<Member, "name" | "email" | "role" | "disabled" | "expiresAt">>(members: M[], query: string): M[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return members;
  return members.filter((m) => {
    const hay = fold([m.name, m.email, m.role, ORG_ROLE_LABEL[m.role], m.disabled ? "deaktiviert" : "", m.expiresAt ? "befristet" : ""].join(" "));
    return words.every((w) => hay.includes(w));
  });
}

/** Bestätigung beim Rollenwechsel: Titel und Text (Eigentümer und Gäste mit Hinweis auf die Folgen) */
export function roleChangeText(name: string, from: OrgRole, to: OrgRole): { title: string; body: string; confirm: string } {
  const notes: string[] = [];
  if (to === "owner") notes.push("Eigentümer können alles verwalten, auch andere Eigentümer.");
  if (from === "owner") notes.push("Die Person verliert die Rechte als Eigentümer.");
  if (to === "guest") notes.push("Gäste sehen nur, was ihnen ausdrücklich freigegeben ist; der Zugang kann befristet werden.");
  if (from === "guest") notes.push("Als Mitglied sieht die Person alle Projekte mit Standardrolle und belegt einen Platz.");
  if (to === "admin") notes.push("Administratoren verwalten Mitglieder, Teams, Richtlinien und Integrationen.");
  return {
    title: `Rolle von ${name} ändern?`,
    body: [`${ORG_ROLE_LABEL[from]} → ${ORG_ROLE_LABEL[to]}.`, ...notes].join(" "),
    confirm: "Rolle ändern",
  };
}

/** Bestätigung beim Deaktivieren */
export const disableText = (name: string) => ({
  title: `${name} deaktivieren?`,
  body: "Die Person wird auf allen Geräten abgemeldet und kann sich nicht mehr anmelden. Freigaben und Inhalte bleiben erhalten; das Konto lässt sich jederzeit wieder aktivieren.",
  confirm: "Deaktivieren",
});

/** Gerät und Browser aus dem User-Agent, z. B. „Chrome auf Windows“ (Mobilgeräte mit kind „mobile“) */
export function describeUserAgent(ua: string | null | undefined): { browser: string; os: string; kind: "desktop" | "mobile" | "tablet" | "other"; label: string } {
  if (!ua) return { browser: "Unbekannter Browser", os: "", kind: "other", label: "Unbekanntes Gerät" };
  const browser = /Edg(e|A|iOS)?\//.test(ua) ? "Edge"
    : /OPR\/|Opera/.test(ua) ? "Opera"
    : /Firefox\/|FxiOS\//.test(ua) ? "Firefox"
    : /CriOS\/|Chrome\/|Chromium\//.test(ua) ? (/Electron\//.test(ua) ? "Desktop-App" : "Chrome")
    : /Safari\//.test(ua) && /Version\//.test(ua) ? "Safari"
    : /curl\//i.test(ua) ? "curl"
    : /node|undici|python|okhttp|Go-http/i.test(ua) ? "Skript"
    : "Unbekannter Browser";
  const os = /iPad/.test(ua) ? "iPad"
    : /iPhone|iPod/.test(ua) ? "iPhone"
    : /Android/.test(ua) ? "Android"
    : /Windows/.test(ua) ? "Windows"
    : /Mac OS X|Macintosh/.test(ua) ? "macOS"
    : /CrOS/.test(ua) ? "ChromeOS"
    : /Linux|X11/.test(ua) ? "Linux"
    : "";
  const kind = os === "iPad" || (/Android/.test(ua) && !/Mobile/.test(ua)) ? "tablet" : os === "iPhone" || os === "Android" ? "mobile" : os ? "desktop" : "other";
  return { browser, os, kind, label: os ? `${browser} auf ${os}` : browser };
}

/** Status-Anzeige: Code oder Fehler, Farbe für das Abzeichen */
export function deliveryStatus(d: Pick<WebhookDelivery, "status" | "error">): { text: string; color: "success" | "danger" | "warning" } {
  if (!d.error) return { text: String(d.status ?? "OK"), color: "success" };
  if (d.status) return { text: String(d.status), color: d.status >= 300 && d.status < 400 ? "warning" : "danger" };
  return { text: "Fehler", color: "danger" };
}

/** Dauer kurz: „85 ms“, „1,2 s“ */
export const fmtDuration = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toLocaleString("de-DE", { maximumFractionDigits: 1 })} s`);
