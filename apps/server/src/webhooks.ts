/**
 * Webhooks: Ereignisse eines Projekts an CI-Systeme oder Agenten-Dienste.
 *
 * POST <url> mit JSON { id, event, at, project, file?, data } und den Kopfzeilen
 *   X-Moqli-Event: <ereignis>
 *   X-Moqli-Delivery: <id>
 *   X-Moqli-Signature: sha256=<HMAC-SHA256(geheimnis, rohtext)>
 * Fehlschläge werden zweimal wiederholt (nach 5 s und 30 s); der letzte Stand steht am Webhook, die letzten 20 Versuche
 * stehen im Zustellungsprotokoll (webhook_deliveries) und lassen sich erneut senden. „Test senden“ schickt das Ereignis „ping“.
 *
 * Schutz vor Anfragen ins interne Netz (SSRF): Ziele, die auf Loopback-, private, Link-local- (Cloud-Metadaten)
 * oder andere nicht öffentliche Adressen auflösen, werden beim Anlegen und vor jeder Zustellung abgelehnt –
 * außer sie stehen in MOQLI_WEBHOOK_ALLOW_PRIVATE. Weiterleitungen werden nicht verfolgt.
 *
 * Andere Formate sind Integrations-Plugins (docs/15, integrations/): Chat-Dienste und Automationen liefern eine Nachricht
 * (notify), Ticketsysteme legen je Freigabe ein Ticket an (reviews). Verbindungen von Plugins, die in der
 * Organisation nicht aktiviert sind, werden nicht beliefert.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import type { Sql } from "./db.ts";
import type { IntegrationRegistry } from "./integrations/registry.ts";
import { deliverReview } from "./integrations/service.ts";
import type { Connection, EventPayload } from "./integrations/types.ts";

export const WEBHOOK_EVENTS = ["version.created", "dev_status.changed", "code.linked", "comment.created", "review.requested", "review.decided", "review.cancelled"] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export interface WebhookPayload {
  /** „ping“ nur bei „Test senden“ (nicht abonnierbar) */
  id: string; event: WebhookEvent | "ping"; at: string;
  project: { id: string; name: string };
  file?: { id: string; name: string; version: number; url: string };
  data: unknown;
}

interface Row { id: string; url: string; secret: string; events: string[]; format: string; config: Record<string, string> | null; integrations: { enabled?: string[] } | null }

/** Ereignisse, die ein Ticketsystem verarbeitet */
export const TRACKER_EVENTS: WebhookEvent[] = ["review.requested", "review.decided", "review.cancelled"];

export const newWebhookSecret = () => `mqw_${randomBytes(24).toString("base64url")}`;
export const sign = (secret: string, body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

/** Nicht öffentliche Adressbereiche (IPv4 und IPv6). */
const PRIVATE = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) PRIVATE.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96]] as const) PRIVATE.addSubnet(net, bits, "ipv6");

function isPrivate(ip: string): boolean {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
  if (mapped) return PRIVATE.check(mapped, "ipv4");
  return PRIVATE.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");
}

function allowedByList(host: string, ips: string[], allow: string[]): boolean {
  if (allow.includes("*") || allow.includes(host)) return true;
  const list = new BlockList();
  for (const a of allow) {
    const [net, bits] = a.split("/");
    const fam = isIP(net ?? "");
    if (!fam) continue;
    if (bits) list.addSubnet(net!, Number(bits), fam === 6 ? "ipv6" : "ipv4"); else list.addAddress(net!, fam === 6 ? "ipv6" : "ipv4");
  }
  return ips.every((ip) => list.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4"));
}

/** Wirft, wenn das Ziel in ein internes Netz zeigt und nicht ausdrücklich erlaubt ist. */
export async function checkWebhookTarget(url: string, allow: string[] = []): Promise<void> {
  const u = new URL(url);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Nur http(s)-Adressen");
  if (u.username || u.password) throw new Error("Zugangsdaten gehören nicht in die Adresse");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true, verbatim: true }).catch(() => { throw new Error(`${host} ist nicht auflösbar`); })).map((a) => a.address);
  if (ips.some(isPrivate) && !allowedByList(host, ips, allow)) {
    throw new Error(`${host} liegt in einem internen Netz. Interne Ziele müssen in MOQLI_WEBHOOK_ALLOW_PRIVATE freigegeben werden.`);
  }
}

export class Webhooks {
  private pending = new Set<Promise<void>>();
  constructor(
    private readonly sql: Sql,
    private readonly log: (msg: string, err?: unknown) => void = () => {},
    private readonly retryDelays = [5_000, 30_000],
    private readonly fetchFn: typeof fetch = fetch,
    private readonly allowPrivate: string[] = [],
  ) {}

  /** Integrations-Plugins (wird beim Aufbau der Anwendung gesetzt) */
  registry: IntegrationRegistry | undefined;

  /** Prüft ein Ziel beim Anlegen (wirft mit verständlicher Meldung). */
  check(url: string) { return checkWebhookTarget(url, this.allowPrivate); }

  /** fetch für Ticketsysteme: Ziel vor jedem Aufruf prüfen, keine Weiterleitungen, Zeitlimit */
  readonly safeFetch = async (url: string, init: RequestInit): Promise<Response> => {
    await checkWebhookTarget(url, this.allowPrivate);
    const res = await this.fetchFn(url, { ...init, signal: AbortSignal.timeout(15_000), redirect: "manual" });
    if (res.status >= 300 && res.status < 400) throw new Error(`Weiterleitung (HTTP ${res.status}) wird nicht verfolgt`);
    return res;
  };

  private listeners: ((event: WebhookEvent, body: Omit<WebhookPayload, "id" | "event" | "at" | "project">) => void)[] = [];
  /** Ereignisse auch im Server verarbeiten (z. B. automatisch ausgelöste KI-Agenten); läuft vor der Zustellung */
  listen(fn: (event: WebhookEvent, body: Omit<WebhookPayload, "id" | "event" | "at" | "project">) => void) { this.listeners.push(fn); }

  /** Löst ein Ereignis aus; die Zustellung läuft im Hintergrund. */
  async emit(projectId: string, event: WebhookEvent, body: Omit<WebhookPayload, "id" | "event" | "at" | "project">) {
    for (const fn of this.listeners) { try { fn(event, body); } catch (e) { this.log(`Ereignis ${event} intern nicht verarbeitet`, e); } }
    const hooks = await this.sql.query<Row>(
      `select w.id, w.url, w.secret, w.events, w.format, w.config, o.integrations from webhooks w
       join projects p on p.id = w.project_id join orgs o on o.id = p.org_id
       where w.project_id = $1 and w.active and $2 = any(w.events)`, [projectId, event]);
    if (!hooks.length) return;
    const project = await this.sql.one<{ id: string; name: string }>("select id, name from projects where id = $1", [projectId]);
    for (const h of hooks) {
      const payload: WebhookPayload = { id: randomUUID(), event, at: new Date().toISOString(), project: project!, ...body };
      const p = this.deliver(h, payload).finally(() => this.pending.delete(p));
      this.pending.add(p);
    }
  }

  /** Wartet auf laufende Zustellungen (Tests, Herunterfahren). */
  async idle() { while (this.pending.size) await Promise.all([...this.pending]); }

  /**
   * „Test senden“: ein Ping an das Ziel, sofort und ohne Wiederholung; liefert die protokollierte Zustellung.
   * Moqli-Format: Ereignis „ping“. Chat-Plugins: eine Testnachricht als Kommentar-Meldung. Ticketsysteme: nicht möglich
   * (ein Test würde ein Ticket anlegen) – wirft dann.
   */
  async test(webhookId: string, by: { name: string }): Promise<Delivery> {
    const h = await this.row(webhookId);
    if (!h) throw new Error("Webhook nicht gefunden");
    const project = (await this.sql.one<{ id: string; name: string }>("select p.id, p.name from webhooks w join projects p on p.id = w.project_id where w.id = $1", [webhookId]))!;
    const base = { id: randomUUID(), at: new Date().toISOString(), project };
    let payload: WebhookPayload;
    if (h.format === "moqli") payload = { ...base, event: "ping", data: { hook: { id: h.id, events: h.events }, by, message: "Testzustellung von Moqli" } };
    else {
      const plugin = this.registry?.get(h.format);
      if (plugin && !plugin.notify) throw new Error(`${plugin.name} legt Tickets an; ein Test würde ein Ticket erzeugen. Die Verbindung wurde beim Anlegen geprüft.`);
      payload = { ...base, event: "comment.created", data: { by, comment: { body: "Testnachricht von Moqli: Die Verbindung funktioniert." }, test: true } };
    }
    return this.deliverOnce(h, payload, { attempt: 1, redelivery: false });
  }

  /** Eine protokollierte Zustellung mit gleichem Rumpf erneut senden (sofort, ohne Wiederholung). */
  async redeliver(webhookId: string, deliveryId: string): Promise<Delivery> {
    const h = await this.row(webhookId);
    const d = await this.sql.one<{ payload: WebhookPayload }>("select payload from webhook_deliveries where id = $1 and webhook_id = $2", [deliveryId, webhookId]);
    if (!h || !d) throw new Error("Zustellung nicht gefunden");
    return this.deliverOnce(h, typeof d.payload === "string" ? JSON.parse(d.payload) as WebhookPayload : d.payload, { attempt: 1, redelivery: true });
  }

  /** Die letzten Zustellungen eines Webhooks, neueste zuerst */
  async deliveries(webhookId: string): Promise<Delivery[]> {
    const rows = await this.sql.query<DeliveryRow>(
      `select id, event, created_at, status, duration_ms, error, response, attempt, redelivery from webhook_deliveries
       where webhook_id = $1 order by created_at desc, id limit ${DELIVERY_LIMIT}`, [webhookId]);
    return rows.map(toDelivery);
  }

  private async row(id: string) {
    return this.sql.one<Row>(`select w.id, w.url, w.secret, w.events, w.format, w.config, o.integrations from webhooks w
      join projects p on p.id = w.project_id join orgs o on o.id = p.org_id where w.id = $1`, [id]);
  }

  /** Zustellung im Hintergrund mit Wiederholungen nach retryDelays */
  private async deliver(h: Row, payload: WebhookPayload) {
    for (let attempt = 1; ; attempt++) {
      const d = await this.deliverOnce(h, payload, { attempt, redelivery: false });
      if (!d.error || d.final) return;
      const delay = this.retryDelays[attempt - 1];
      if (delay === undefined) { this.log(`Webhook ${h.url}: ${d.error}`); return; }
      await new Promise((r) => setTimeout(r, delay).unref());
    }
  }

  /** Ein Versuch: senden, Ergebnis am Webhook vermerken und im Zustellungsprotokoll festhalten (höchstens 20 je Webhook). */
  private async deliverOnce(h: Row, payload: WebhookPayload, meta: { attempt: number; redelivery: boolean }): Promise<Delivery & { final?: boolean }> {
    const started = Date.now();
    let status: number | null = null, error: string | null = null, response: string | null = null, final = false;
    if (h.format === "moqli") {
      const body = JSON.stringify(payload);
      const headers = { "content-type": "application/json", "user-agent": "Moqli-Webhook/1", "x-moqli-event": payload.event, "x-moqli-delivery": payload.id, "x-moqli-signature": sign(h.secret, body) };
      ({ status, error, response } = await this.post(h.url, body, headers));
    } else {
      const plugin = this.registry?.get(h.format);
      if (!plugin || !(h.integrations?.enabled ?? []).includes(h.format)) {
        error = plugin ? `${plugin.name} ist in der Organisation deaktiviert` : `Integration „${h.format}“ ist nicht installiert`;
        final = true;
      } else {
        const conn: Connection = { id: h.id, plugin: h.format, url: h.url, secret: h.secret, config: h.config ?? {} };
        if (plugin.reviews && payload.event.startsWith("review.")) {
          try { await deliverReview(this.sql, this.registry!, this.safeFetch, conn, payload as EventPayload); status = 200; }
          catch (e) { error = (e as Error).message; }
        } else if (!plugin.notify) return { ...toDelivery({ id: payload.id, event: payload.event, created_at: new Date(), status: null, duration_ms: 0, error: null, response: null, attempt: meta.attempt, redelivery: meta.redelivery }), final: true };
        else {
          let msg: { body: unknown; headers?: Record<string, string> } | undefined;
          try { msg = plugin.notify.message(conn, payload as EventPayload); }
          catch (e) { error = `${plugin.name}: ${(e as Error).message}`; final = true; }
          if (msg) ({ status, error, response } = await this.post(h.url, JSON.stringify(msg.body), { "content-type": "application/json", "user-agent": "Moqli-Webhook/1", ...msg.headers }));
        }
      }
    }
    const row: DeliveryRow = { id: randomUUID(), event: payload.event, created_at: new Date(), status, duration_ms: Date.now() - started, error, response, attempt: meta.attempt, redelivery: meta.redelivery };
    await this.record(h.id, payload, row).catch((e) => this.log("Webhook-Zustellung nicht protokolliert", e));
    return { ...toDelivery(row), final };
  }

  /** POST mit Prüfung des Ziels, Zeitlimit, ohne Weiterleitungen; Antwortauszug höchstens 500 Zeichen */
  private async post(url: string, body: string, headers: Record<string, string>): Promise<{ status: number | null; error: string | null; response: string | null }> {
    let status: number | null = null, error: string | null = null, response: string | null = null;
    try {
      // Vor jeder Zustellung neu prüfen (DNS kann sich ändern); Weiterleitungen nicht folgen
      await checkWebhookTarget(url, this.allowPrivate);
      const res = await this.fetchFn(url, { method: "POST", body, signal: AbortSignal.timeout(10_000), headers, redirect: "manual" });
      status = res.status;
      response = await readExcerpt(res);
      if (res.status >= 300 && res.status < 400) error = `Weiterleitung (HTTP ${res.status}) wird nicht verfolgt`;
      else if (!res.ok) error = `HTTP ${res.status}`;
    } catch (e) { error = (e as Error).message; }
    return { status, error, response };
  }

  private async record(webhookId: string, payload: WebhookPayload, r: DeliveryRow) {
    await this.sql.query("update webhooks set last_at = now(), last_status = $2, last_error = $3 where id = $1", [webhookId, r.status, r.error]);
    await this.sql.query(`insert into webhook_deliveries (id, webhook_id, event, payload, created_at, status, duration_ms, error, response, attempt, redelivery)
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [r.id, webhookId, r.event, JSON.stringify(payload), r.created_at, r.status, r.duration_ms, r.error, r.response, r.attempt, r.redelivery]);
    // nur die letzten 20 je Webhook behalten
    await this.sql.query(`delete from webhook_deliveries where webhook_id = $1 and id not in
      (select id from webhook_deliveries where webhook_id = $1 order by created_at desc, id limit ${DELIVERY_LIMIT})`, [webhookId]);
  }
}

/** Zustellungen je Webhook im Protokoll */
export const DELIVERY_LIMIT = 20;

export interface Delivery {
  id: string; event: string; at: string; status: number | null; durationMs: number; error: string | null;
  /** Anfang der Antwort (höchstens 500 Zeichen) */
  response: string | null;
  attempt: number; redelivery: boolean;
}
interface DeliveryRow { id: string; event: string; created_at: Date; status: number | null; duration_ms: number; error: string | null; response: string | null; attempt: number; redelivery: boolean }
const toDelivery = (r: DeliveryRow): Delivery => ({
  id: r.id, event: r.event, at: new Date(r.created_at).toISOString(), status: r.status, durationMs: r.duration_ms, error: r.error, response: r.response, attempt: r.attempt, redelivery: r.redelivery,
});

/** Antwortauszug: höchstens 500 Zeichen, nicht mehr als 64 KB lesen */
export async function readExcerpt(res: Response, max = 500): Promise<string | null> {
  try {
    const reader = res.body?.getReader();
    if (!reader) return null;
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (size < 65_536) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); size += value.length;
    }
    await reader.cancel().catch(() => {});
    const text = new TextDecoder().decode(Buffer.concat(chunks)).trim();
    return text ? (text.length > max ? `${text.slice(0, max)}…` : text) : null;
  } catch { return null; }
}