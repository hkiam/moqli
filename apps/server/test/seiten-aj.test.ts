/**
 * Strang AJ (docs/19): Server-Restliste großer Dateien – weitere Werkzeuge ohne das ganze Dokument.
 *   - `propose_changes` ohne apply (Vorschlag), die Vorschau (`get_change_set`, Route `…/changesets/:cs/preview`) und
 *     Bilder zu Änderungssätzen (`get_screenshot` mit changeSetId, `propose_changes` mit screenshot) planen auf dem
 *     Seitenpaket;
 *   - `get_dump` erster Abschnitt der ganzen Datei über Kopf, Knotenzahlen je Seite und Seitenpakete;
 *   - `get_link`, `get_file_outline` mit Seite und `set_status` lesen nur das Seitenpaket.
 * Geprüft wird wie in seiten-x.test.ts: gleiches Ergebnis wie über das ganze Dokument (`viaFull` bzw. `scopedReadOff`),
 * Paket tatsächlich benutzt, kein Zusammensetzen des ganzen Dokuments.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { clearPackageCaches } from "../src/pagepackage.ts";
import { clearDumpEntries, dumpFirstStats } from "../src/dumpqueries.ts";
import { scopedPlanStats } from "../src/scopedplan.ts";
import { abbildConfig } from "../src/livesnapshot.ts";
import { scopedReadOff, scopedReadOn, scopedReadStats } from "../src/scopedread.ts";
import { generateBigfile, moqliFile } from "../../../tools/bigfile/generate.ts";
import { multipartBody, setup, testApp, type Client, type TestApp } from "./helpers.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Internals = any;

const sorted = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)));

describe("Server-Restliste ohne das ganze Dokument (Strang AJ)", () => {
  let t: TestApp;
  let c: Client;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId = "";
  /** zweite Datei aus derselben Quelle: über das ganze Dokument (`viaFull`) als Bezug */
  let refId = "";
  let start = "";
  let lib = "";
  /** weitere sichtbare Seite mit Inhalt */
  let second = "";
  /** Zusammensetzen des ganzen Dokuments (`documentPaged`) bzw. Gesamtsicht für `fileId` */
  let wholes = 0, fulls = 0;
  const live = () => t.services.live as Internals;

  const q = async (name: string, input: Record<string, unknown>, id = fileId) => {
    const r = await c.post(`/api/q/${name}`, { fileId: id, ...input });
    const type = r.headers["content-type"]?.toString() ?? "";
    return { status: r.statusCode, type, body: r.statusCode >= 300 ? r.body : type.startsWith("application/json") ? r.json() as unknown : type.startsWith("text/") ? r.body : r.rawPayload.toString("base64") };
  };
  const strip = (b: unknown, keys: string[]) => (b && typeof b === "object" ? Object.fromEntries(Object.entries(b).filter(([k]) => !keys.includes(k))) : b);
  /** lesendes Werkzeug zweimal: über das Seitenpaket und über das ganze Dokument (`scopedReadOff`); Antworten gleich */
  const same = async (name: string, input: Record<string, unknown>, opts: { strip?: string[]; packages?: boolean } = {}) => {
    const p0 = scopedReadStats.packages, w0 = wholes;
    const a = await q(name, input);
    const used = scopedReadStats.packages - p0;
    const whole = wholes - w0;
    scopedReadOff.add(fileId);
    try {
      const b = await q(name, input);
      expect(a.status, `${name} ${JSON.stringify(input)}: ${JSON.stringify(a.body).slice(0, 300)}`).toBe(b.status);
      expect(sorted(strip(a.body, opts.strip ?? [])), `${name} ${JSON.stringify(input)}`).toEqual(sorted(strip(b.body, opts.strip ?? [])));
    } finally {
      scopedReadOff.delete(fileId);
      t.services.docs.evict(fileId);
    }
    if (opts.packages !== false) expect(used, `${name}: über das Seitenpaket gelesen`).toBeGreaterThan(0);
    expect(whole, `${name}: ganzes Dokument nicht zusammengesetzt`).toBe(0);
    return a.body;
  };
  /** mit `viaFull` für `fileId` (Bezug über das ganze Dokument) */
  const viaFull = async <T>(fn: () => Promise<T>): Promise<T> => {
    const before = t.services.live.viaFull;
    t.services.live.viaFull = new Set([...(before ?? []), fileId]);
    try { return await fn(); } finally { t.services.live.viaFull = before; t.services.docs.evict(fileId); }
  };
  const reset = async () => {
    t.services.docs.evict(fileId);
    await t.services.live.unload(fileId);
    await live().snapshotsSettled?.();
    clearPackageCaches();
    clearDumpEntries();
  };

  beforeAll(async () => {
    t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
    ctx = await setup(t.app);
    c = ctx.owner;
    const ensureFull = live().ensureFull.bind(live());
    live().ensureFull = (l: { full?: unknown; fileId: string }) => { if (!l.full && l.fileId === fileId) fulls++; return ensureFull(l); };
    const documentPaged = live().documentPaged.bind(live());
    live().documentPaged = (l: { fileId: string }) => { if (l.fileId === fileId && !t.services.live.viaFull?.has(fileId) && !scopedReadOff.has(fileId)) wholes++; return documentPaged(l); };
    const kit = (await c.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Kit AJ" })).json() as { id: string; pages: { id: string }[] };
    const made = await c.post("/api/q/propose_changes", { fileId: kit.id, title: "Kit", apply: true, screenshot: false, ops: [
      { op: "create", ref: "k", type: "component", parent: kit.pages[0]!.id, props: { name: "Knopf AJ", width: 120, height: 40, fill: "#0055aa" } },
      { op: "create", type: "text", parent: "$k", props: { name: "Beschriftung", text: "OK", x: 10, y: 10 } },
    ] });
    expect(made.statusCode, made.body).toBe(200);
    expect((await c.post(`/api/files/${kit.id}/library`, {})).statusCode).toBe(200);
    const bytes = moqliFile(generateBigfile({ nodes: 4000, seed: 13, name: "Strang AJ" }));
    for (const k of ["file", "ref"] as const) {
      const body = multipartBody("aj.moqli", bytes);
      const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } });
      expect(up.statusCode, up.body).toBe(201);
      const id = (up.json() as { id: string }[])[0]!.id;
      if (k === "file") fileId = id; else refId = id;
      expect((await c.put(`/api/files/${id}/live/format`, { pageDocs: true })).statusCode).toBe(200);
      expect((await c.put(`/api/files/${id}/libraries/${kit.id}`, {})).statusCode).toBe(204);
      expect((await c.post(`/api/files/${id}/versions/live`, { label: "V" })).statusCode).toBe(201);
    }
    scopedReadOn.add(fileId);
    t.services.live.viaFull = new Set([refId]);
    const pages = ((await c.get(`/api/files/${fileId}`)).json() as { pages: { id: string; internal: boolean; nodeCount: number }[] }).pages;
    start = pages.find((p) => !p.internal && p.nodeCount > 0)!.id;
    lib = [...pages].sort((a, b) => b.nodeCount - a.nodeCount)[0]!.id;
    second = pages.find((p) => !p.internal && p.nodeCount > 0 && p.id !== start)!.id;
  }, 180_000);
  afterAll(async () => { scopedReadOn.clear(); await t?.close(); });

  it("get_link, get_file_outline mit Seite und set_status über das Seitenpaket == ganzes Dokument", async () => {
    await reset();
    const outline = await same("get_file_outline", { pageId: start, depth: 2 }) as { pages: { children: { id: string; children?: { id: string }[] }[] }[] };
    const frame = outline.pages[0]!.children[0]!.id;
    const inner = outline.pages[0]!.children.find((k) => k.children?.length)?.children![0]!.id ?? frame;
    await same("get_file_outline", { pageId: lib, depth: 1 });
    await same("get_file_outline", { pageId: "gibt-es-nicht" }, { packages: false });
    for (const input of [{ nodeId: frame }, { nodeId: inner }, { pageId: start }, { nodeId: inner, pageId: lib }, { nodeId: "gibt-es-nicht" }]) await same("get_link", input);
    await same("get_link", {}, { packages: false });
    for (const input of [{ status: "baut", nodeId: inner }, { status: "sieht", pageId: lib }, { status: "x", nodeId: "gibt-es-nicht" }]) await same("set_status", input, { strip: ["expiresAt"] });
    expect(t.services.docs.peekSettled(fileId), "gespeichertes Dokument nicht geladen").toBeUndefined();
    expect(fulls, "keine Gesamtsicht").toBe(0);
  }, 300_000);

  it("get_dump: erster Abschnitt der ganzen Datei über die Seiten == ganzes Dokument, auch alle Folgeabschnitte", async () => {
    const dumpAll = async (limit: number, max = 100) => {
      const out: { first: Record<string, unknown>; nodes: unknown[] } = { first: {}, nodes: [] };
      let cursor: string | null | undefined;
      for (let i = 0; i < max; i++) {
        const r = await q("get_dump", { limit, ...(cursor ? { cursor } : {}) });
        expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(200);
        const b = r.body as Record<string, unknown> & { nodes: unknown[]; nextCursor: string | null };
        if (!i) out.first = b;
        out.nodes.push(...b.nodes);
        cursor = b.nextCursor;
        if (!cursor) break;
        clearDumpEntries();
      }
      if (max === 100) expect(cursor, "bis zum Ende gelesen").toBeNull();
      return out;
    };
    const check = async (label: string, limit: number, max = 100) => {
      const s0 = dumpFirstStats.pages, w0 = wholes;
      const a = await dumpAll(limit, max);
      expect(dumpFirstStats.pages - s0, `${label}: erster Abschnitt über die Seiten`).toBe(1);
      expect(wholes - w0, `${label}: ganzes Dokument nicht zusammengesetzt`).toBe(0);
      const b = await viaFull(() => dumpAll(limit, max));
      const head = (x: Record<string, unknown>) => strip(x, ["createdAt", "nodes"]);
      expect(sorted(head(a.first)), `${label}: Kopf des ersten Abschnitts`).toEqual(sorted(head(b.first)));
      if (max === 100) expect(a.nodes.length, label).toBe((a.first as { nodeCount: number }).nodeCount);
      expect(sorted(a.nodes), `${label}: alle Einträge`).toEqual(sorted(b.nodes));
      // Bezug: die ganze Liste in einem Stück (gemerkte Liste des bisherigen Wegs)
      const one = await viaFull(async () => { clearDumpEntries(); return q("get_dump", { limit: 5000 }); });
      expect((one.body as { nodeCount: number }).nodeCount, `${label}: Gesamtzahl`).toBe((a.first as { nodeCount: number }).nodeCount);
    };
    await reset();
    await check("gespeicherter Stand, Abschnitte zu 1", 1, 3);
    await check("gespeicherter Stand, 700", 700);
    // geändert: Startseite und große Seite (geladen), Knoten verschoben bzw. neu
    const made = await q("propose_changes", { title: "AJ", apply: true, screenshot: false, ops: [
      { op: "create", ref: "f", type: "frame", parent: start, props: { name: "AJ-Rahmen", width: 200, height: 100, x: 90000, y: 0 } },
      { op: "create", type: "text", parent: "$f", props: { name: "AJ-Text", text: "Dump", x: 8, y: 8 } },
      { op: "create", type: "rectangle", parent: lib, props: { name: "AJ-Fläche", width: 20, height: 20, x: 90000, y: 0 } },
    ] });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    await check("geändert, Seiten geladen", 900);
    // geändert, nicht geladen: Abbilder bzw. einmal ganz gelesen
    const min = abbildConfig.minBytes;
    abbildConfig.minBytes = 0;
    try {
      await reset();
      await check("geändert, Abbilder", 900);
    } finally { abbildConfig.minBytes = min; }
    abbildConfig.minBytes = Number.MAX_SAFE_INTEGER;
    try {
      await reset();
      await check("geändert, ohne Abbild", 900);
    } finally { abbildConfig.minBytes = min; }
    // mit Optionen, die die ganze Datei brauchen: wie bisher
    const f0 = dumpFirstStats.pages;
    expect((await q("get_dump", { limit: 10, raw: true })).status).toBe(200);
    expect((await q("get_dump", { limit: 10, pageId: start })).status).toBe(200);
    expect(dumpFirstStats.pages - f0, "raw bzw. Seite: bisheriger Weg").toBe(0);
    expect(fulls, "keine Gesamtsicht").toBe(0);
  }, 600_000);

  it("Vorschlag, Vorschau und Bilder zu Änderungssätzen planen auf dem Seitenpaket – gleicher Plan, gleiches Bild", async () => {
    await reset();
    const s0 = { ...scopedPlanStats }, w0 = wholes;
    const ops = (parent: string) => [
      { op: "create", ref: "s", type: "frame", parent, props: { name: "AJ-Vorschlag", width: 375, height: 300, x: 95000, y: 0, fill: "#ffffff" } },
      { op: "create", type: "text", parent: "$s", props: { name: "Titel", text: "Vorschau", x: 16, y: 16 } },
      { op: "instance", component: "Knopf AJ", parent: "$s", props: { x: 16, y: 80 } },
    ];
    const r = await q("propose_changes", { title: "Vorschlag AJ", screenshot: false, ops: ops(start) });
    expect(r.status, JSON.stringify(r.body).slice(0, 400)).toBe(200);
    const cs = r.body as { id: string; refs: Record<string, string>; created: number };
    expect(cs.created).toBeGreaterThan(0);
    expect(scopedPlanStats.scoped - s0.scoped, `auf dem Paket geplant: ${scopedPlanStats.reasons.join("; ")}`).toBeGreaterThanOrEqual(2);
    expect(scopedPlanStats.whole - s0.whole, `kein Rückfall: ${scopedPlanStats.reasons.join("; ")}`).toBe(0);
    expect(wholes - w0, "ganzes Dokument nicht zusammengesetzt").toBe(0);
    expect(t.services.docs.peekSettled(fileId), "gespeichertes Dokument nicht geladen").toBeUndefined();

    // Vorschau (Route und get_change_set) und Bild: Paket == ganzes Dokument (gleicher Satz, also gleiche IDs)
    const preview = async () => (await c.get(`/api/files/${fileId}/changesets/${cs.id}/preview`)).json() as Record<string, unknown>;
    const shot = () => q("get_screenshot", { nodeId: cs.refs.s, changeSetId: cs.id });
    const a = { preview: await preview(), check: (await q("get_change_set", { id: cs.id })).body, shot: await shot() };
    expect(wholes - w0, "Vorschau ohne ganzes Dokument").toBe(0);
    expect(a.shot.type).toBe("image/png");
    const b = await viaFull(async () => ({ preview: await preview(), check: (await q("get_change_set", { id: cs.id })).body, shot: await shot() }));
    expect((a.preview as { error: unknown }).error).toBeNull();
    expect(sorted(a.preview)).toEqual(sorted(b.preview));
    expect(sorted(a.check)).toEqual(sorted(b.check));
    expect(a.shot.body, "Bild gleich").toBe(b.shot.body);
    // Bild eines Knotens auf einer anderen Seite mit Vorschau: Seite kommt ins Paket
    const libTop = ((await q("get_file_outline", { pageId: second, depth: 0 })).body as { pages: { children: { id: string }[] }[] }).pages[0]!.children[0]!.id;
    const other = await q("get_screenshot", { nodeId: libTop, changeSetId: cs.id, scale: 0.1 });
    const otherFull = await viaFull(() => q("get_screenshot", { nodeId: libTop, changeSetId: cs.id, scale: 0.1 }));
    expect(other.status).toBe(200);
    expect(other.body).toBe(otherFull.body);

    // propose_changes mit Bild: Datei (Paket) und Bezug (ganzes Dokument) liefern dasselbe Bild
    const w1 = wholes;
    const img = await q("propose_changes", { title: "Bild AJ", screenshot: true, ops: ops(start) });
    expect(wholes - w1, "Bild ohne ganzes Dokument").toBe(0);
    const imgRef = await q("propose_changes", { title: "Bild AJ", screenshot: true, ops: ops(start) }, refId);
    expect(img.type).toBe("image/png");
    expect(img.body).toBe(imgRef.body);

    // Fehler in den Befehlen: gleiche Meldung wie bisher (Rückfall über das ganze Dokument)
    const bad = await q("propose_changes", { title: "Fehler", screenshot: false, ops: [{ op: "update", id: "gibt-es-nicht", props: { name: "x" } }] });
    const badRef = await q("propose_changes", { title: "Fehler", screenshot: false, ops: [{ op: "update", id: "gibt-es-nicht", props: { name: "x" } }] }, refId);
    expect(bad.status).toBe(badRef.status);
    expect(bad.body).toEqual(badRef.body);
    expect(fulls, "keine Gesamtsicht").toBe(0);
  }, 300_000);
});
