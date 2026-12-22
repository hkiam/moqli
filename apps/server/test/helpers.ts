import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { buildApp, type AppOptions } from "../src/app.ts";
import type { Config } from "../src/config.ts";
import type { Services } from "../src/services.ts";

export interface TestApp { app: FastifyInstance; services: Services; dir: string; close(): Promise<void> }

export async function testApp(config: Partial<Config> = {}, opts: Omit<AppOptions, "config" | "env"> = {}): Promise<TestApp> {
  const dir = mkdtempSync(join(tmpdir(), "moqli-"));
  const { app, services } = await buildApp({ ...opts, env: {}, config: { dataDir: dir, database: "memory", webDist: undefined, ...config } });
  return { app, services, dir, async close() { await app.close(); rmSync(dir, { recursive: true, force: true }); } };
}

/** Cookie-Kopfzeile aus einer Antwort übernehmen (wie ein Browser). */
export function cookieFrom(res: LightMyRequestResponse, name = "moqli_sid"): string {
  const c = res.cookies.find((x) => x.name === name);
  if (!c) throw new Error(`Cookie ${name} fehlt (Status ${res.statusCode}: ${res.body})`);
  return `${name}=${c.value}`;
}

export class Client {
  constructor(private readonly app: FastifyInstance, public cookie = "") {}
  async req(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown, headers: Record<string, string> = {}) {
    // wie der aktuelle Browser: kennt das kompakte Knotenformat (livesync.ts CLIENT_FORMATS); ältere Clients mit `{ "x-moqli-formats": "" }` nachbilden
    const res = await this.app.inject({ method, url, ...(payload !== undefined ? { payload: payload as object } : {}), headers: { ...(this.cookie ? { cookie: this.cookie } : {}), "x-moqli-formats": "compact1", ...headers } });
    const set = res.cookies.filter((c) => c.name === "moqli_sid" || c.name === "moqli_share");
    for (const c of set) {
      const rest = this.cookie.split("; ").filter((x) => x && !x.startsWith(`${c.name}=`));
      this.cookie = [...rest, ...(c.value ? [`${c.name}=${c.value}`] : [])].join("; ");
    }
    return res;
  }
  get = (url: string) => this.req("GET", url);
  post = (url: string, body?: unknown) => this.req("POST", url, body ?? {});
  patch = (url: string, body: unknown) => this.req("PATCH", url, body);
  put = (url: string, body: unknown) => this.req("PUT", url, body);
  del = (url: string) => this.req("DELETE", url);
}

export const PW = "geheim-genug-123";

/** Richtet Moqli ein und gibt den Owner-Client, Org- und Projekt-ID zurück. */
export async function setup(app: FastifyInstance) {
  const owner = new Client(app);
  const res = await owner.post("/api/auth/setup", { orgName: "Testorg", name: "Olga Owner", email: "owner@example.org", password: PW });
  if (res.statusCode !== 200) throw new Error(res.body);
  const me = (await owner.get("/api/me")).json();
  const orgId = me.orgs[0].id as string;
  const projects = (await owner.get(`/api/orgs/${orgId}/projects`)).json();
  return { owner, orgId, projectId: projects[0].id as string, ownerId: me.user.id as string };
}

/** Legt ein Mitglied an und meldet es an. */
export async function member(app: FastifyInstance, owner: Client, orgId: string, email: string, role = "member") {
  const r = await owner.post(`/api/orgs/${orgId}/members`, { email, name: email.split("@")[0], role, password: PW });
  if (r.statusCode !== 201) throw new Error(r.body);
  const c = new Client(app);
  const login = await c.post("/api/auth/login", { email, password: PW });
  if (login.statusCode !== 200) throw new Error(login.body);
  return { client: c, id: r.json().id as string };
}

export function multipartBody(name: string, bytes: Uint8Array) {
  const boundary = "----moqli" + Math.random().toString(16).slice(2);
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { payload: Buffer.concat([head, Buffer.from(bytes), tail]), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

export async function mcp(app: FastifyInstance, token: string | undefined, method: string, params: unknown) {
  return app.inject({
    method: "POST", url: "/mcp",
    headers: { accept: "application/json, text/event-stream", "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    payload: { jsonrpc: "2.0", id: 1, method, params },
  });
}
