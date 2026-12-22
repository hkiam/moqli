/**
 * Verbindungen bei vielen Tabs (docs/19, Phase 6, Strang AB): eine Glocken-Verbindung für alle Tabs, Glocke im
 * Editor-Tab über den Live-Strom, Hinweis, wenn das Laden auf eine freie Verbindung wartet.
 */
import { createBdd } from "playwright-bdd";
import type { BrowserContext, Page, Request, Route } from "@playwright/test";
import zlib from "node:zlib";
import { expect, Given, Then, When, test } from "./fixtures.ts";
import type { Welt } from "./fixtures.ts";

const { Before } = createBdd(test);

/** offene SSE-Anfragen an `/api/me/events` je Kontext */
const glockenAnfragen = new WeakMap<BrowserContext, Set<Request>>();
/** offene Tabs des Szenarios */
const tabs = new WeakMap<Welt, Page[]>();
/** zurückgehaltene Anfragen (keine freie Verbindung) */
const gehalten = new WeakMap<Welt, { routes: Route[]; muster: string[] }>();

Before({ tags: "@MOQLI-T388 or @MOQLI-T389 or @MOQLI-T396 or @MOQLI-T397" }, async ({ context }) => {
  const offen = new Set<Request>();
  glockenAnfragen.set(context, offen);
  context.on("request", (r) => { if (new URL(r.url()).pathname === "/api/me/events") offen.add(r); });
  context.on("requestfinished", (r) => offen.delete(r));
  context.on("requestfailed", (r) => offen.delete(r));
});

/** Glocken-Verbindungen offener Tabs */
function glockenVerbindungen(context: BrowserContext): number {
  let n = 0;
  for (const r of glockenAnfragen.get(context) ?? []) {
    try { if (!r.frame().page().isClosed()) n++; } catch { /* Anfrage ohne Seite */ }
  }
  return n;
}

const glocke = (page: Page) => page.getByRole("button", { name: /^Benachrichtigungen/ }).first();
const rolle = (page: Page) => page.evaluate(() => (window as { __moqliBell?: { role: string } }).__moqliBell?.role);

Given("ich habe die Startseite in {int} Tabs geöffnet", async ({ page, context, welt }, n: number) => {
  const liste = [page];
  for (let i = 1; i < n; i++) liste.push(await context.newPage());
  for (const p of liste) {
    await p.goto("/");
    await expect(glocke(p)).toBeVisible();
  }
  tabs.set(welt, liste);
});

Given("ich öffne zusätzlich die Startseite in einem zweiten Tab", async ({ page, context, welt }) => {
  const zweiter = await context.newPage();
  await zweiter.goto("/");
  await expect(glocke(zweiter)).toBeVisible();
  await expect(glocke(page)).toBeVisible();
  tabs.set(welt, [page, zweiter]);
});

Then("hält genau ein Tab eine Verbindung für die Glocke", async ({ context, welt }) => {
  // ein Tab führt, die anderen hören nur zu
  await expect.poll(async () => (await Promise.all((tabs.get(welt) ?? []).map(rolle))).filter((r) => r === "leader").length).toBe(1);
  await expect.poll(() => glockenVerbindungen(context)).toBe(1);
  // und es bleibt dabei
  await new Promise((r) => setTimeout(r, 1000));
  expect(glockenVerbindungen(context)).toBe(1);
});

Then("hält kein Tab eine eigene Verbindung für die Glocke", async ({ context, welt }) => {
  // der Editor-Tab führt die Glocke über den Live-Strom der Datei, der Start-Tab hört zu
  await expect.poll(async () => (await Promise.all((tabs.get(welt) ?? []).map(rolle))).sort()).toEqual(["follower", "leader"]);
  await new Promise((r) => setTimeout(r, 1000));
  expect(glockenVerbindungen(context)).toBe(0);
});

Then("zählt die Glocke in allen offenen Tabs ohne Neuladen {int} ungelesene Benachrichtigung", async ({ welt }, n: number) => {
  for (const p of tabs.get(welt) ?? []) await expect(p.getByRole("button", { name: `Benachrichtigungen (${n} ungelesen)` })).toBeVisible();
});

When("ich den Tab schließe, der die Verbindung für die Glocke hält", async ({ welt }) => {
  const liste = tabs.get(welt) ?? [];
  const rollen = await Promise.all(liste.map(rolle));
  const i = rollen.indexOf("leader");
  expect(i, `Rollen: ${rollen.join(", ")}`).toBeGreaterThanOrEqual(0);
  await liste[i]!.close();
  tabs.set(welt, liste.filter((_, k) => k !== i));
});

When("ich den Tab mit der Datei schließe", async ({ page, welt }) => {
  await page.close();
  tabs.set(welt, (tabs.get(welt) ?? []).filter((p) => p !== page));
});

// ---------- Hinweis bei hängendem Laden ----------

/** Laden der Datei: Metadaten, Dokument, Seitenpakete, Live-Start; dazu die Probe-Anfrage des Hinweises */
const LADEN = ["**/api/files/*/document*", "**/api/files/*/package*", "**/api/health*"];

Given("Anfragen an den Server bekommen keine freie Verbindung", async ({ context, welt }) => {
  const h = { routes: [] as Route[], muster: LADEN };
  gehalten.set(welt, h);
  // zurückhalten, bis „wieder Verbindungen frei sind“ – wie eine Anfrage, die in der Warteschlange des Browsers steht
  for (const m of LADEN) await context.route(m, (route) => { h.routes.push(route); });
});

When("ich die Datei aufrufe", async ({ page, welt }) => {
  await page.goto(`/file/${welt.dateiId}`);
});

Then("zeigt der Editor nach einigen Sekunden den Hinweis „Das Laden wartet auf eine freie Verbindung“", async ({ page }) => {
  // 8 s Wartezeit plus bis zu 4 s Probe
  await expect(page.getByRole("alert").filter({ hasText: "Das Laden wartet auf eine freie Verbindung" })).toBeVisible({ timeout: 20_000 });
  // vorsichtig formuliert (Review 28.11.): ausgelasteter Server oder viele Tabs, mit nächstem Schritt
  await expect(page.getByRole("alert")).toContainText("Der Server ist ausgelastet, oder es sind viele Moqli-Tabs mit geöffneten Dateien offen");
  await expect(page.getByRole("alert")).toContainText("Andere Moqli-Tabs schließen oder kurz warten");
  // E2E_BILDER=<ordner>: Hinweis als Bild ablegen (UX-Prüfung, auch bei schmalem Fenster)
  const ordner = process.env["E2E_BILDER"];
  if (ordner) await page.screenshot({ path: `${ordner}/hinweis-${page.viewportSize()?.width ?? 0}.png` });
});

Then("der Hinweis bietet „Erneut versuchen“ an", async ({ page }) => {
  await expect(page.getByRole("alert").getByRole("button", { name: "Erneut versuchen" })).toBeVisible();
});

When("wieder Verbindungen frei sind", async ({ context, welt }) => {
  const h = gehalten.get(welt)!;
  for (const m of h.muster) await context.unroute(m);
  for (const r of h.routes.splice(0)) await r.continue().catch(() => { /* vom Browser abgebrochen (Probe) */ });
});

Then("verschwindet der Hinweis", async ({ page }) => {
  await expect(page.getByRole("alert").filter({ hasText: "Das Laden wartet auf eine freie Verbindung" })).toHaveCount(0, { timeout: 15_000 });
});

Then("die Datei ist geöffnet", async ({ page }) => {
  await expect(page.getByRole("tree", { name: "Ebenen" })).toBeVisible({ timeout: 20_000 });
});

Given("der Server braucht {int} Sekunden, bis er das Dokument schickt, antwortet aber sonst sofort", async ({ context }, s: number) => {
  for (const m of ["**/api/files/*/document*", "**/api/files/*/package*"]) {
    await context.route(m, async (route) => {
      await new Promise((r) => setTimeout(r, s * 1000));
      await route.continue().catch(() => {});
    });
  }
});

Then("ist die Datei nach spätestens {int} Sekunden geöffnet, ohne dass ein Hinweis auf eine freie Verbindung erschien", async ({ page }, s: number) => {
  const hinweis = page.getByRole("alert").filter({ hasText: "Das Laden wartet auf eine freie Verbindung" });
  const ende = Date.now() + s * 1000;
  let gesehen = false;
  const baum = page.getByRole("tree", { name: "Ebenen" });
  while (Date.now() < ende) {
    if (await hinweis.count()) gesehen = true;
    if (await baum.isVisible()) break;
    await page.waitForTimeout(500);
  }
  expect(gesehen, "Hinweis auf eine freie Verbindung erschien").toBe(false);
  await expect(baum).toBeVisible();
});

// ---------- Strang AH: Glocke in Hintergrund- und eingefrorenen Tabs, Bilder beim Hinweis ----------

/** eingefrorene Tabs des Szenarios (Ereignis `freeze`) */
const eingefroren = new WeakMap<Welt, { tab: Page }>();

/** Tab, der die Glocke führt (nur wache Tabs befragen) */
async function fuehrenderTab(welt: Welt): Promise<Page> {
  const liste = (tabs.get(welt) ?? []).filter((p) => p !== eingefroren.get(welt)?.tab);
  let tab: Page | undefined;
  await expect.poll(async () => {
    const rollen = await Promise.all(liste.map(rolle));
    tab = liste[rollen.indexOf("leader")];
    return rollen.filter((r) => r === "leader").length;
  }).toBe(1);
  return tab!;
}

When("ich einen anderen Tab in den Vordergrund hole, sodass der führende Tab im Hintergrund liegt", async ({ welt, $testInfo }) => {
  const fuehrend = await fuehrenderTab(welt);
  const anderer = (tabs.get(welt) ?? []).find((p) => p !== fuehrend)!;
  await anderer.bringToFront();
  // Messwert: sieht der führende Tab sich als verborgen? (Headless-Chrome meldet Hintergrund-Tabs teils weiter als sichtbar)
  const sicht = await fuehrend.evaluate(() => document.visibilityState);
  (welt as any).hintergrund = { tab: fuehrend, sicht, seit: Date.now() };
  $testInfo.annotations.push({ type: "messung", description: `führender Tab im Hintergrund: visibilityState=${sicht}` });
});

Then("bekommen alle offenen Tabs die Benachrichtigung über den Tab im Hintergrund, der weiter führt", async ({ welt, $testInfo }) => {
  for (const p of tabs.get(welt) ?? []) await expect(p.getByRole("button", { name: "Benachrichtigungen (1 ungelesen)" })).toBeVisible();
  const h = (welt as any).hintergrund as { tab: Page; sicht: string; seit: number };
  // führt weiter derselbe Tab? (Chrome friert Tabs mit gehaltenem Web Lock nicht ein und drosselt Netzereignisse nicht)
  const fuehrend = await fuehrenderTab(welt);
  const text = `Glocke über Hintergrund-Tab (visibilityState=${h.sicht}): alle Tabs ${Date.now() - h.seit} ms nach dem Wechsel aktuell, Führung ${fuehrend === h.tab ? "unverändert" : "gewechselt"}`;
  console.log(`[messung] ${text}`);
  $testInfo.annotations.push({ type: "messung", description: text });
  expect(fuehrend, "Hintergrund-Tab führt weiter").toBe(h.tab);
});

When("der führende Tab vom Browser eingefroren wird", async ({ welt }) => {
  const fuehrend = await fuehrenderTab(welt);
  // Einfrieren nachgestellt: CDP `Page.setWebLifecycleState` friert in Playwright nur verborgene Tabs ein, und Playwright
  // öffnet jeden Tab als eigenes, sichtbares Fenster (gemessen: weder „freeze“ noch Wirkung). Darum das Ereignis selbst
  // auslösen, das Chrome vor dem Einfrieren schickt – die App reagiert genau darauf.
  await fuehrend.evaluate(() => document.dispatchEvent(new Event("freeze")));
  eingefroren.set(welt, { tab: fuehrend });
});

Then("führt ein wacher Tab die Glocke, und es bleibt eine Verbindung", async ({ context, welt }) => {
  const frozen = eingefroren.get(welt)!.tab;
  const neu = await fuehrenderTab(welt);
  expect(neu).not.toBe(frozen);
  // der eingefrorene Tab hat seine Verbindung abgegeben
  await expect.poll(() => glockenVerbindungen(context)).toBe(1);
});

Then("zählt die Glocke in allen wachen Tabs ohne Neuladen {int} ungelesene Benachrichtigung", async ({ welt }, n: number) => {
  for (const p of tabs.get(welt) ?? []) {
    if (p === eingefroren.get(welt)?.tab) continue;
    await expect(p.getByRole("button", { name: `Benachrichtigungen (${n} ungelesen)` })).toBeVisible();
  }
});

When("der eingefrorene Tab fortgesetzt wird", async ({ welt }) => {
  const e = eingefroren.get(welt)!;
  await e.tab.evaluate(() => document.dispatchEvent(new Event("resume")));
  eingefroren.delete(welt);
});

// Bilder beim Hinweis auf eine freie Verbindung

/** kleines PNG (eine Farbe), damit jedes Bild einen eigenen Hash hat */
function png(r: number, g: number, b: number): Buffer {
  const chunk = (typ: string, daten: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(daten.length);
    const td = Buffer.concat([Buffer.from(typ, "ascii"), daten]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8; ihdr[9] = 2;
  const zeile = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: 8 }, () => [r, g, b]).flat())]);
  const roh = Buffer.concat(Array.from({ length: 8 }, () => zeile));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(roh)), chunk("IEND", Buffer.alloc(0))]);
}

Given("eine Datei mit dem Frame {string} und {int} Bildern", async ({ moqli, welt }, frame: string, n: number) => {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Bilder ${welt.lauf}`);
  welt.dateiId = f.id; welt.seiteId = f.seite;
  const hashes: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = await moqli.ctx.post(`/api/files/${f.id}/assets`, { data: png(40 * i, 120, 255 - 40 * i), headers: { "content-type": "image/png" } });
    expect(r.status(), await r.text()).toBe(200);
    hashes.push(((await r.json()) as { hash: string }).hash);
  }
  const refs = await moqli.aendern(f.id, [
    { op: "create", ref: "f", type: "frame", parent: f.seite, props: { name: frame, x: 0, y: 0, width: 400, height: 300 } },
    ...hashes.map((h, i) => ({ op: "create", ref: `b${i}`, type: "rectangle", parent: "$f", props: { name: `Bild ${i + 1}`, x: 10 + i * 60, y: 10, width: 50, height: 50, imageHash: h } })),
  ]);
  welt.ids[`frame:${frame}`] = refs["f"]!;
});

Given("Bilder und die Erreichbarkeitsprobe bekommen keine freie Verbindung", async ({ context, welt }) => {
  const muster = ["**/api/files/*/assets/*", "**/api/health*"];
  const h = { routes: [] as Route[], muster };
  gehalten.set(welt, h);
  for (const m of muster) await context.route(m, (route) => { if (route.request().method() === "GET") h.routes.push(route); else void route.continue(); });
});

Given("Bilder kommen erst nach {int} Sekunden, der Server antwortet aber sonst sofort", async ({ context }, s: number) => {
  await context.route("**/api/files/*/assets/*", async (route) => {
    if (route.request().method() === "GET") await new Promise((r) => setTimeout(r, s * 1000));
    await route.continue().catch(() => {});
  });
});

Then("erscheint in den ersten {int} Sekunden kein Hinweis auf eine freie Verbindung", async ({ page }, s: number) => {
  const hinweis = page.getByRole("alert").filter({ hasText: "Das Laden wartet auf eine freie Verbindung" });
  await expect(page.getByRole("tree", { name: "Ebenen" })).toBeVisible({ timeout: 20_000 });
  const ende = Date.now() + s * 1000;
  while (Date.now() < ende) {
    expect(await hinweis.count(), "Hinweis auf eine freie Verbindung erschien").toBe(0);
    await page.waitForTimeout(500);
  }
});
