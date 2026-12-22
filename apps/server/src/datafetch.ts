/**
 * Daten von außen holen: REST-Adressen (JSON, CSV, Excel) und Microsoft Graph (Dateien aus SharePoint/OneDrive über
 * Freigabelinks, SharePoint-Listen) mit App-Zugangsdaten (Client Credentials). Bilder aus Datenquellen werden
 * heruntergeladen und als Assets der Datei abgelegt.
 *
 * Schutz vor SSRF wie bei Webhooks: nur http(s), keine Adressen in internen Netzen (außer freigegebenen), keine
 * Weiterleitungen in interne Netze, Größen- und Zeitgrenzen.
 */
import { createHash } from "node:crypto";
import { checkWebhookTarget } from "./webhooks.ts";

export interface GraphConfig { tenantId: string; clientId: string; clientSecret: string }

export interface DataFetchOptions {
  allowPrivate?: string[];
  graph?: GraphConfig | undefined;
  fetchFn?: typeof fetch;
  /** für Tests: andere Endpunkte */
  graphBase?: string;
  loginBase?: string;
  maxBytes?: number;
}

export interface Fetched { bytes: Uint8Array; contentType: string; name: string }

const MAX = 20 * 1024 * 1024;
const MAX_IMAGE = 10 * 1024 * 1024;

const fail = (msg: string, statusCode = 400) => Object.assign(new Error(msg), { statusCode });

/** Bildtyp aus den ersten Bytes */
export function sniffImage(b: Uint8Array): string {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return "image/webp";
  const head = new TextDecoder().decode(b.subarray(0, 256)).trimStart();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "image/svg+xml";
  return "application/octet-stream";
}

/** Freigabelink → Graph-Share-ID („u!“ + base64url) */
export const shareId = (url: string) => `u!${Buffer.from(url, "utf8").toString("base64url")}`;

export class DataFetcher {
  private token: { value: string; until: number } | undefined;
  private readonly fetchFn: typeof fetch;
  private readonly graphBase: string;
  private readonly loginBase: string;
  constructor(private readonly o: DataFetchOptions = {}) {
    this.fetchFn = o.fetchFn ?? fetch;
    this.graphBase = o.graphBase ?? "https://graph.microsoft.com/v1.0";
    this.loginBase = o.loginBase ?? "https://login.microsoftonline.com";
  }

  get graphConfigured() { return !!this.o.graph; }

  /** Antwort mit Größengrenze lesen */
  private async body(res: Response, max: number): Promise<Uint8Array> {
    const len = Number(res.headers.get("content-length") ?? 0);
    if (len > max) throw fail(`Antwort zu groß (${Math.round(len / 1024 / 1024)} MB, höchstens ${Math.round(max / 1024 / 1024)} MB)`, 413);
    if (!res.body) return new Uint8Array(await res.arrayBuffer());
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > max) { await reader.cancel(); throw fail(`Antwort zu groß (höchstens ${Math.round(max / 1024 / 1024)} MB)`, 413); }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out;
  }

  /** Adresse abrufen; Weiterleitungen werden einzeln geprüft (höchstens 3) */
  async get(url: string, headers: Record<string, string> = {}, max = this.o.maxBytes ?? MAX, checked = false): Promise<Fetched> {
    let u = url;
    for (let hop = 0; hop < 4; hop++) {
      if (!checked) {
        try { await checkWebhookTarget(u, this.o.allowPrivate ?? []); } catch (e) { throw fail(`Adresse nicht erlaubt: ${(e as Error).message}`); }
      }
      let res: Response;
      try { res = await this.fetchFn(u, { headers: { accept: "application/json, text/csv, */*", ...headers }, redirect: "manual", signal: AbortSignal.timeout(20_000) }); }
      catch (e) { throw fail(`Abruf fehlgeschlagen: ${(e as Error).message}`, 502); }
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        u = new URL(res.headers.get("location")!, u).toString();
        checked = false;
        // Zugangsdaten nicht an fremde Hosts weitergeben
        if (new URL(u).host !== new URL(url).host) headers = {};
        continue;
      }
      if (!res.ok) throw fail(`Abruf fehlgeschlagen: HTTP ${res.status}${res.status === 401 || res.status === 403 ? " (Zugang verweigert)" : ""}`, 502);
      const bytes = await this.body(res, max);
      const disp = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(res.headers.get("content-disposition") ?? "")?.[1];
      const name = disp ? decodeURIComponent(disp) : decodeURIComponent(new URL(u).pathname.split("/").pop() || "daten");
      return { bytes, contentType: res.headers.get("content-type") ?? "", name };
    }
    throw fail("Zu viele Weiterleitungen", 502);
  }

  private async graphToken(): Promise<string> {
    const g = this.o.graph;
    if (!g) throw fail("Microsoft Graph ist nicht eingerichtet (MOQLI_GRAPH_TENANT_ID, MOQLI_GRAPH_CLIENT_ID, MOQLI_GRAPH_CLIENT_SECRET)", 501);
    if (this.token && this.token.until > Date.now() + 60_000) return this.token.value;
    const res = await this.fetchFn(`${this.loginBase}/${encodeURIComponent(g.tenantId)}/oauth2/v2.0/token`, {
      method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: g.clientId, client_secret: g.clientSecret, scope: "https://graph.microsoft.com/.default" }).toString(),
    });
    const j = await res.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error_description?: string };
    if (!res.ok || !j.access_token) throw fail(`Anmeldung bei Microsoft Graph fehlgeschlagen${j.error_description ? `: ${j.error_description.split("\n")[0]}` : ""}`, 502);
    this.token = { value: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000 };
    return j.access_token;
  }

  private async graph(path: string, max = MAX): Promise<Fetched> {
    const token = await this.graphToken();
    // feste Graph-Adresse: keine SSRF-Prüfung nötig (und in Tests ein lokaler Server)
    return this.get(`${this.graphBase}${path}`, { authorization: `Bearer ${token}` }, max, true);
  }

  /** Datei aus SharePoint/OneDrive über einen Freigabelink (oder die Adresse der Datei) */
  async graphFile(url: string): Promise<Fetched> {
    if (!/^https:\/\//i.test(url)) throw fail("Freigabelink muss mit https:// beginnen");
    const meta = await this.graph(`/shares/${shareId(url)}/driveItem?$select=name,size,file`);
    const item = JSON.parse(new TextDecoder().decode(meta.bytes)) as { name?: string; size?: number };
    const content = await this.graph(`/shares/${shareId(url)}/driveItem/content`);
    return { ...content, name: item.name ?? content.name };
  }

  /** Einträge einer SharePoint-Liste (Felder je Eintrag, ohne Systemfelder) */
  async graphList(site: string, list: string): Promise<Record<string, unknown>[]> {
    const s = site.replace(/^https:\/\//i, "").replace(/\/$/, "");
    // „contoso.sharepoint.com/sites/Team“ → „contoso.sharepoint.com:/sites/Team:“
    const siteRef = s.includes("/") && !s.includes(":") ? `${s.slice(0, s.indexOf("/"))}:${s.slice(s.indexOf("/"))}:` : s;
    const out: Record<string, unknown>[] = [];
    let path: string | undefined = `/sites/${siteRef}/lists/${encodeURIComponent(list)}/items?expand=fields&$top=500`;
    for (let page = 0; path && page < 10; page++) {
      const r = await this.graph(path);
      const j = JSON.parse(new TextDecoder().decode(r.bytes)) as { value?: { fields?: Record<string, unknown> }[]; "@odata.nextLink"?: string };
      for (const it of j.value ?? []) {
        const f = it.fields ?? {};
        out.push(Object.fromEntries(Object.entries(f).filter(([k]) => !k.startsWith("@") && !k.startsWith("_") && !["ContentType", "Edit", "LinkTitleNoMenu", "LinkTitle", "ItemChildCount", "FolderChildCount", "AppAuthorLookupId", "AppEditorLookupId", "AuthorLookupId", "EditorLookupId", "Attachments"].includes(k))));
      }
      const next = j["@odata.nextLink"];
      path = next ? next.slice(next.indexOf("/v1.0") + 5) : undefined;
    }
    return out;
  }

  /** Bild herunterladen (Adresse oder data:-URL); Hash wie bei importierten Bildern (SHA-1) */
  async image(url: string): Promise<{ hash: string; bytes: Uint8Array; mime: string }> {
    let bytes: Uint8Array;
    const data = /^data:(image\/[a-z+.-]+);base64,(.+)$/i.exec(url);
    if (data) bytes = new Uint8Array(Buffer.from(data[2]!, "base64"));
    else bytes = (await this.get(url, { accept: "image/*" }, MAX_IMAGE)).bytes;
    if (bytes.length > MAX_IMAGE) throw fail("Bild zu groß", 413);
    const mime = sniffImage(bytes);
    if (mime === "application/octet-stream" || mime === "image/svg+xml") throw fail("Kein unterstütztes Bild (PNG, JPEG, GIF, WebP)");
    return { hash: createHash("sha1").update(bytes).digest("hex"), bytes, mime };
  }
}
