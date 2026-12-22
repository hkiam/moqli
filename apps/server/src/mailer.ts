/**
 * E-Mail-Benachrichtigungen (Erwähnungen, Antworten, Freigaben).
 *
 *   MOQLI_SMTP_URL   smtp://benutzer:passwort@host:587 bzw. smtps://…:465; "json:" schreibt nur ins Protokoll (Tests, Entwicklung)
 *   MOQLI_MAIL_FROM  Absender, Standard "Moqli <moqli@localhost>"
 *
 * Ohne MOQLI_SMTP_URL ist der Versand aus. Personen können Benachrichtigungen im Konto abschalten.
 * Versand läuft im Hintergrund und blockiert keine Anfrage; Fehler landen im Protokoll.
 */
import nodemailer, { type Transporter } from "nodemailer";
import type { Sql } from "./db.ts";

export interface Mail { to: string; subject: string; text: string; html: string; ics?: string }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export class Mailer {
  private readonly transport: Transporter | undefined;
  private readonly pending = new Set<Promise<void>>();
  /** Bei "json:" alle erzeugten Nachrichten (für Tests) */
  readonly sent: Mail[] = [];

  constructor(private readonly sql: Sql, private readonly opts: { url?: string | undefined; from: string; baseUrl(): string; log(msg: string, err?: unknown): void }) {
    if (!opts.url) return;
    this.transport = opts.url === "json:" ? nodemailer.createTransport({ jsonTransport: true }) : nodemailer.createTransport(opts.url, { disableFileAccess: true, disableUrlAccess: true });
  }

  get enabled() { return !!this.transport; }

  /**
   * Schickt eine Benachrichtigung an Personen (IDs), die sie nicht abgeschaltet haben – außer an `except`.
   * `path` ist ein Pfad in Moqli (z. B. /file/…?comment=…), der als Link angehängt wird.
   */
  /** Basisadresse von Moqli (für Links) */
  get baseUrl() { return this.opts.baseUrl(); }

  notify(userIds: string[], except: string | undefined, subject: string, lines: string[], path: string, action = "In Moqli öffnen", extra?: { ics?: string }) {
    if (!this.transport) return;
    const ids = [...new Set(userIds)].filter((id) => id !== except);
    if (!ids.length) return;
    const p = (async () => {
      const users = await this.sql.query<{ email: string; name: string }>(
        "select email, name from users where id = any($1::uuid[]) and not disabled and notify_email", [ids]);
      const url = `${this.opts.baseUrl()}${path}`;
      for (const u of users) {
        const mail: Mail = {
          to: u.email, subject, ...(extra?.ics ? { ics: extra.ics } : {}),
          text: `Hallo ${u.name},\n\n${lines.join("\n\n")}\n\n${action}: ${url}\n\n– Moqli. Benachrichtigungen lassen sich im Konto abschalten.`,
          html: `<p>Hallo ${esc(u.name)},</p>${lines.map((l) => `<p>${esc(l).replace(/\n/g, "<br>")}</p>`).join("")}<p><a href="${esc(url)}">${esc(action)}</a></p><p style="color:#888;font-size:12px">Moqli – Benachrichtigungen lassen sich im Konto abschalten.</p>`,
        };
        try {
          const { ics, ...rest } = mail;
          await this.transport!.sendMail({ from: this.opts.from, ...rest, ...(ics ? { icalEvent: { filename: "frist.ics", method: "PUBLISH", content: ics } } : {}) });
          if (this.opts.url === "json:") this.sent.push(mail);
        } catch (e) { this.opts.log(`E-Mail an ${u.email} fehlgeschlagen`, e); }
      }
    })().catch((e) => this.opts.log("E-Mail-Benachrichtigung fehlgeschlagen", e)).finally(() => this.pending.delete(p));
    this.pending.add(p);
  }

  async idle() { while (this.pending.size) await Promise.all([...this.pending]); }
}

/** iCalendar-Zeile falten (75 Oktette) und Sonderzeichen maskieren */
const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > 74) { out.push(cur); cur = " " + ch; } else cur += ch;
  }
  out.push(cur);
  return out.join("\r\n");
}

/** Ganztägiger Kalendereintrag für eine Frist (Outlook, Google, Apple) */
export function dueDateEvent(e: { uid: string; title: string; due: string; description?: string; url?: string }, now = new Date()): string {
  const day = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");
  const due = new Date(e.due);
  const next = new Date(due.getTime() + 86_400_000);
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Moqli//Freigaben//DE", "METHOD:PUBLISH", "BEGIN:VEVENT",
    `UID:${e.uid}@moqli`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${day(due)}`, `DTEND;VALUE=DATE:${day(next)}`,
    `SUMMARY:${icsText(e.title)}`,
    ...(e.description || e.url ? [`DESCRIPTION:${icsText([e.description, e.url].filter(Boolean).join("\n"))}`] : []),
    ...(e.url ? [`URL:${e.url}`] : []),
    "TRANSP:TRANSPARENT", "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Freigabe fällig", "TRIGGER:-PT9H", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ].map(fold).join("\r\n") + "\r\n";
}
