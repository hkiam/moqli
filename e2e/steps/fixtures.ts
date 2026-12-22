/**
 * Gemeinsame Fixtures für alle Schritte:
 * - `moqli`: REST-Client der angemeldeten Admin-Sitzung (Testdaten anlegen, Zustand prüfen, MCP-Werkzeuge über /api/q)
 * - `welt`: Merkzettel je Szenario (Namen → IDs), damit Schritte sich auf „die Datei“, „das Projekt“ beziehen können
 * Jedes Szenario legt eigene Daten mit eindeutigem Namen an; Szenarien laufen parallel und unabhängig.
 */
import { expect, type APIRequestContext, type APIResponse } from "@playwright/test";
import { test as base } from "playwright-bdd";
import { createBdd } from "playwright-bdd";
import { ADMIN, AUTH_FILE, BASE_URL } from "../support/konto.ts";

export interface Welt {
  /** eindeutiger Zusatz für Namen dieses Szenarios */
  lauf: string;
  orgId?: string;
  projektId?: string;
  dateiId?: string;
  seiteId?: string;
  /** Referenzen aus propose_changes ($ref → ID) und frei gemerkte Werte */
  ids: Record<string, string>;
  /** letzte Antwort eines API-Aufrufs */
  antwort?: { status: number; json: any; text: string };
  /** weitere angemeldete Personen (E-Mail → Kontext) */
  personen: Record<string, APIRequestContext>;
}

export class MoqliApi {
  constructor(readonly ctx: APIRequestContext) {}
  private async read(r: APIResponse) {
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* kein JSON */ }
    return { status: r.status(), json, text };
  }
  async get(path: string) { return this.read(await this.ctx.get(path)); }
  async post(path: string, data?: unknown) { return this.read(await this.ctx.post(path, { data: data ?? {} })); }
  async put(path: string, data?: unknown) { return this.read(await this.ctx.put(path, { data: data ?? {} })); }
  async patch(path: string, data?: unknown) { return this.read(await this.ctx.patch(path, { data: data ?? {} })); }
  async del(path: string, data?: unknown) { return this.read(await this.ctx.delete(path, data === undefined ? {} : { data })); }
  /** MCP-Werkzeug über REST (/api/q/<name>) */
  async q(name: string, input: Record<string, unknown>) { return this.post(`/api/q/${name}`, input); }
  async ok(p: Promise<{ status: number; json: any; text: string }>) {
    const r = await p;
    expect(r.status, r.text).toBeLessThan(300);
    return r.json;
  }
  async me() { return this.ok(this.get("/api/me")); }
  async orgId(): Promise<string> { return (await this.me()).orgs[0].id; }
  async neuesProjekt(name: string): Promise<string> {
    const orgId = await this.orgId();
    const p = await this.ok(this.post(`/api/orgs/${orgId}/projects`, { name }));
    return p.id;
  }
  async neueDatei(projektId: string, name: string): Promise<{ id: string; seite: string }> {
    const f = await this.ok(this.post(`/api/projects/${projektId}/files/new`, { name }));
    return { id: f.id, seite: f.pages[0].id };
  }
  /** Änderungssatz direkt anwenden; liefert die Referenzen ($ref → ID) */
  async aendern(dateiId: string, ops: unknown[], title = "E2E-Aufbau"): Promise<Record<string, string>> {
    const r = await this.ok(this.q("propose_changes", { fileId: dateiId, title, apply: true, screenshot: false, ops }));
    return r.refs ?? {};
  }
  /** neue angemeldete Sitzung für eine Person */
  static async anmelden(playwright: { request: { newContext(o: object): Promise<APIRequestContext> } }, email: string, password: string) {
    const ctx = await playwright.request.newContext({ baseURL: BASE_URL });
    const r = await ctx.post("/api/auth/login", { data: { email, password } });
    expect(r.status(), await r.text()).toBe(200);
    return ctx;
  }
}

export const test = base.extend<{ moqli: MoqliApi; welt: Welt }>({
  moqli: async ({ playwright }, use) => {
    const ctx = await playwright.request.newContext({ baseURL: BASE_URL, storageState: AUTH_FILE });
    await use(new MoqliApi(ctx));
    await ctx.dispose();
  },
  // E2E_PARTIAL=1: alle Dateien seitenweise öffnen (docs/19 – alle Szenarien auch mit erzwungenem seitenweisem Laden)
  page: async ({ page }, use) => {
    if (process.env["E2E_PARTIAL"] === "1") await page.addInitScript(() => { try { localStorage.setItem("moqli.partial", "1"); } catch { /* ohne Speicher */ } });
    // E2E_RASTER=0|1: Übersichtsraster der Zeichenfläche aus bzw. unter 100 % immer an (docs/19, Stand Zeichnen)
    const raster = process.env["E2E_RASTER"];
    if (raster === "0" || raster === "1") await page.addInitScript((r) => { try { localStorage.setItem("moqli.raster", r); } catch { /* ohne Speicher */ } }, raster);
    // E2E_DETAIL=0: Übersichtsraster ohne Detailstufen (Vergleich, docs/19 „Stand Strang AA“); E2E_DETAIL=ganz: Detailstufen
    // am Stück statt schrittweise aufzeichnen (Vergleich, Strang AG)
    const detail = process.env["E2E_DETAIL"];
    if (detail === "0" || detail === "ganz") await page.addInitScript((v) => { try { localStorage.setItem("moqli.detail", v); } catch { /* ohne Speicher */ } }, detail);
    // E2E_PORTIONEN=0: angesehene Seite am Stück statt in Portionen anhängen (Vergleich, docs/19 „Stand Strang AD“)
    if (process.env["E2E_PORTIONEN"] === "0") await page.addInitScript(() => { try { localStorage.setItem("moqli.portionen", "0"); } catch { /* ohne Speicher */ } });
    // E2E_SZENE_NEU=1: Szene bei neuer Grundlage immer ganz neu aufbauen (Vergleich, Strang AA)
    if (process.env["E2E_SZENE_NEU"] === "1") await page.addInitScript(() => { try { localStorage.setItem("moqli.szene", "neu"); } catch { /* ohne Speicher */ } });
    // E2E_ZUSCHAUER=0: fremde Änderungen an angesehenen Seiten wie bisher über das Seiten-Doc (Vergleich, Strang AH)
    if (process.env["E2E_ZUSCHAUER"] === "0") await page.addInitScript(() => { try { localStorage.setItem("moqli.zuschauer", "0"); } catch { /* ohne Speicher */ } });
    // E2E_TEILBILDER=0: große Frames ohne Teilbilder am Stück aufzeichnen, Einzeländerungen zeichnen den Frame ganz neu (Vergleich, Strang AI)
    if (process.env["E2E_TEILBILDER"] === "0") await page.addInitScript(() => { try { localStorage.setItem("moqli.teilbilder", "0"); } catch { /* ohne Speicher */ } });
    // E2E_RTREE=0: Frame-Bilder ohne räumlichen Index aufzeichnen (Abspielen spielt alles ab; Vergleich, Strang AI)
    if (process.env["E2E_RTREE"] === "0") await page.addInitScript(() => { try { localStorage.setItem("moqli.rtree", "0"); } catch { /* ohne Speicher */ } });
    await use(page);
  },
  welt: async ({}, use, info) => {
    const welt: Welt = { lauf: `${info.workerIndex}-${Date.now().toString(36)}`, ids: {}, personen: {} };
    await use(welt);
    for (const c of Object.values(welt.personen)) await c.dispose();
  },
});

export { expect, ADMIN };
export const { Given, When, Then, Step } = createBdd(test);
