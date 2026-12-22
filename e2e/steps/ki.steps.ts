/**
 * Schritte für „18 KI & Agenten“: KI-Befehle der Befehlspalette, KI-Chat, Agenten, Agenten-Schnittstelle (MCP über
 * /api/q) und sichtbare Agenten. Ein echtes Modell gibt es in der isolierten Instanz nicht – die KI-Fälle laufen
 * gegen die Test-KI aus support/ki.ts, die die Organisation als eigenen Anbieter einträgt.
 *
 * Enthält auch die Editor-Hilfsschritte, die plugins.steps.ts und leistung.steps.ts mitbenutzen
 * („ich die Datei im gemeinsamen Bearbeiten öffne“, Auswahl im Ebenenpanel, Rückgängig).
 */
import type { Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { expect, Given, test, Then, When, type MoqliApi, type Welt } from "./fixtures.ts";
import { testKiStarten, WOERTERBUCH } from "../support/ki.ts";

const { Before, After } = createBdd(test);

const MOD = process.platform === "darwin" ? "Meta" : "Control";

// ---------- Hilfen ----------

/** Knoten (live) über das MCP-Werkzeug get_node lesen */
export async function knoten(moqli: MoqliApi, dateiId: string, id: string, depth = 1) {
  return moqli.ok(moqli.q("get_node", { fileId: dateiId, nodeId: id, depth }));
}

/** Namen der direkten Kinder einer Seite (live) */
export async function seitenKinder(moqli: MoqliApi, dateiId: string): Promise<{ id: string; name: string; type: string }[]> {
  const o = await moqli.ok(moqli.q("get_file_outline", { fileId: dateiId, depth: 1 }));
  return o.pages[0].children.map((c: any) => ({ id: c.id, name: c.name, type: c.type }));
}

export function ebenenBaum(page: Page) {
  return page.getByRole("tree", { name: "Ebenen" });
}

/** Ebene im Ebenenpanel anklicken (mit Zusatztaste für Mehrfachauswahl) */
export async function ebeneAnklicken(page: Page, name: string, zusatz = false) {
  const zeile = ebenenBaum(page).getByText(name, { exact: true }).first();
  await zeile.click(zusatz ? { modifiers: [MOD] } : {});
}

export async function auswaehlen(page: Page, namen: string[]) {
  await ebeneAnklicken(page, namen[0]!);
  for (const n of namen.slice(1)) await ebeneAnklicken(page, n, true);
  for (const n of namen) await expect(ebenenBaum(page).getByRole("treeitem", { selected: true }).filter({ hasText: n }).first()).toBeVisible();
}

/** Datei im gemeinsamen Bearbeiten öffnen (wie „Bearbeiten (gemeinsam, live)“) */
export async function bearbeitenOeffnen(page: Page, welt: Welt) {
  await page.goto(`/file/${welt.dateiId}?edit=1`);
  await expect(page.getByRole("button", { name: "Bearbeiten beenden" })).toBeVisible({ timeout: 30_000 });
  await expect(ebenenBaum(page)).toBeVisible();
}

/** Menüpfad „A › B › C“ in einem (Kontext-)Menü wählen; Untermenüs öffnen per Hover, notfalls per Klick */
export async function menuPfad(page: Page, pfad: string) {
  const teile = pfad.split("›").map((s) => s.trim());
  for (const [i, t] of teile.entries()) {
    const eintrag = page.getByRole("menuitem", { name: t, exact: true }).last();
    if (i === teile.length - 1) { await eintrag.click(); break; }
    const naechster = page.getByRole("menuitem", { name: teile[i + 1]!, exact: true }).last();
    await expect(async () => {
      if (!(await naechster.isVisible())) { await eintrag.hover(); if (!(await naechster.waitFor({ state: "visible", timeout: 700 }).then(() => true, () => false))) await eintrag.click(); }
      await expect(naechster).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10_000 });
  }
}

export const liste = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

// ---------- Editor (gemeinsam genutzt) ----------

When("ich die Datei im gemeinsamen Bearbeiten öffne", async ({ page, welt }) => {
  await bearbeitenOeffnen(page, welt);
});

When("ich im Ebenenpanel die Ebenen {string} markiere", async ({ page }, namen: string) => {
  await auswaehlen(page, liste(namen));
});

When("ich im Ebenenpanel {string} aufklappe", async ({ page }, name: string) => {
  const zeile = ebenenBaum(page).getByRole("treeitem").filter({ has: page.getByText(name, { exact: true }) }).first();
  await zeile.click();
  await zeile.focus();
  await page.keyboard.press("ArrowRight");
  await expect(zeile).toHaveAttribute("aria-expanded", "true");
});

When("ich die Änderung mit Rückgängig zurücknehme", async ({ page }) => {
  // Fokus aus Plugin-Rahmen oder Eingabefeldern zurück in den Editor holen
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(`${MOD}+z`);
});

Then("heißen die Ebenen auf der Seite {string}", async ({ moqli, welt }, namen: string) => {
  await expect.poll(async () => (await seitenKinder(moqli, welt.dateiId!)).map((k) => k.name).sort().join(", "), { timeout: 15_000 })
    .toBe(liste(namen).sort().join(", "));
});

// ---------- KI-Anbieter der Organisation ----------

/*
 * Szenarien mit @aendert-org-ki (ki-befehle.feature) stellen die KI-Einstellung der Organisation um. Im Gesamtlauf
 * teilen sich alle Features eine Instanz: vorher den Zustand merken und danach – auch bei Fehlschlag – zurücksetzen.
 * Ein Anbieter, der noch auf eine Test-KI zeigt (Rest eines abgebrochenen Laufs), gilt als „kein Anbieter“.
 */
interface KiZustand { disabled: boolean; provider: { baseUrl: string; model: string } | null }
const istTestKi = (p: KiZustand["provider"]) => !!p && p.model === "test-ki" && /^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(p.baseUrl);

Before({ tags: "@aendert-org-ki" }, async ({ moqli, welt }) => {
  const orgId = await moqli.orgId();
  const z: KiZustand = await moqli.ok(moqli.get(`/api/orgs/${orgId}/ai`));
  (welt as Welt & { kiAusgang?: KiZustand }).kiAusgang = { disabled: !!z.disabled, provider: istTestKi(z.provider) ? null : z.provider };
});

After({ tags: "@aendert-org-ki" }, async ({ moqli, welt }) => {
  const ausgang = (welt as Welt & { kiAusgang?: KiZustand }).kiAusgang ?? { disabled: false, provider: null };
  const orgId = await moqli.orgId();
  // ohne apiKey: ein vorhandener Schlüssel bleibt erhalten
  const provider = ausgang.provider ? { baseUrl: ausgang.provider.baseUrl, model: ausgang.provider.model } : null;
  await moqli.ok(moqli.put(`/api/orgs/${orgId}/ai`, { disabled: ausgang.disabled, provider }));
});

Given("in der Verwaltung ist unter „KI“ ein Test-Modell eingerichtet", async ({ moqli }) => {
  const url = await testKiStarten();
  const orgId = await moqli.orgId();
  await moqli.ok(moqli.put(`/api/orgs/${orgId}/ai`, { disabled: false, provider: { baseUrl: url, model: "test-ki" } }));
});

Given("auf dem Server ist kein KI-Modell eingerichtet", async ({ moqli }) => {
  const orgId = await moqli.orgId();
  await moqli.ok(moqli.put(`/api/orgs/${orgId}/ai`, { disabled: false, provider: null }));
});

Given("eine Datei mit den Texten {string} im Frame {string}", async ({ moqli, welt }, texte: string, frame: string) => {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Texte ${welt.lauf}`);
  welt.dateiId = f.id; welt.seiteId = f.seite;
  const ops: unknown[] = [{ op: "create", ref: "fr", type: "frame", parent: f.seite, props: { name: frame, x: 0, y: 0, width: 400, height: 400 } }];
  liste(texte).forEach((t, i) => ops.push({ op: "create", ref: `t${i}`, type: "text", parent: "$fr", props: { name: t, text: t, x: 20, y: 20 + i * 40, fontSize: 16 } }));
  const refs = await moqli.aendern(f.id, ops);
  welt.ids[`frame:${frame}`] = refs["fr"]!;
  liste(texte).forEach((t, i) => { welt.ids[`text:${t}`] = refs[`t${i}`]!; });
});

Given("ein Frame {string} mit den unbenannten Ebenen {string}", async ({ moqli, welt }, frame: string, namen: string) => {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Benennen ${welt.lauf}`);
  welt.dateiId = f.id; welt.seiteId = f.seite;
  const ops: unknown[] = [{ op: "create", ref: "fr", type: "frame", parent: f.seite, props: { name: frame, x: 0, y: 0, width: 400, height: 400 } }];
  liste(namen).forEach((n, i) => ops.push({ op: "create", ref: `k${i}`, type: n.startsWith("Frame") ? "frame" : "rectangle", parent: "$fr", props: { name: n, x: 20, y: 20 + i * 60, width: 100, height: 40 } }));
  const refs = await moqli.aendern(f.id, ops);
  welt.ids[`frame:${frame}`] = refs["fr"]!;
  liste(namen).forEach((n, i) => { welt.ids[`ebene:${n}`] = refs[`k${i}`]!; });
});

// ---------- Befehlspalette ----------

function palette(page: Page) {
  return page.getByRole("dialog", { name: "Aktionen" });
}

When("ich die Befehlspalette mit dem Tastenkürzel öffne", async ({ page }) => {
  await page.keyboard.press(`${MOD}+k`);
  await expect(palette(page)).toBeVisible();
});

Then("zeigt die Befehlspalette den Platzhalter {string}", async ({ page }, text: string) => {
  await expect(palette(page).getByRole("combobox")).toHaveAttribute("placeholder", text);
});

Then("ist der KI-Befehl {string} in der Befehlspalette gesperrt", async ({ page }, befehl: string) => {
  await expect(palette(page).getByRole("option", { name: befehl, exact: false }).first()).toHaveAttribute("aria-disabled", "true");
});

When("ich in der Befehlspalette {string} suche und mit Enter ausführe", async ({ page }, text: string) => {
  const feld = palette(page).getByRole("combobox");
  await feld.fill(text);
  await expect(palette(page).getByRole("option", { selected: true })).toBeVisible();
  await feld.press("Enter");
});

When("ich in der Befehlspalette die Anweisung {string} eingebe", async ({ page }, text: string) => {
  await palette(page).getByRole("combobox").fill(text);
});

Then("bietet die Befehlspalette den Eintrag {string} an", async ({ page }, eintrag: string) => {
  await expect(palette(page).getByRole("option", { name: eintrag })).toBeVisible();
});

When("ich den Eintrag {string} der Befehlspalette wähle", async ({ page }, eintrag: string) => {
  await palette(page).getByRole("option", { name: eintrag }).click();
});

When("ich in der Befehlspalette als Vorgabe {string} wähle", async ({ page }, vorgabe: string) => {
  await palette(page).getByRole("option", { name: vorgabe, exact: true }).click();
});

Then("hat {string} Auto Layout", async ({ moqli, welt }, name: string) => {
  const id = welt.ids[`frame:${name}`]!;
  await expect.poll(async () => (await knoten(moqli, welt.dateiId!, id, 0)).layout?.mode, { timeout: 15_000 }).toMatch(/horizontal|vertical/);
});

// ---------- KI-Vorschlag (Vorschau über der Zeichenfläche) ----------

function vorschlag(page: Page) {
  return page.getByRole("region", { name: "KI-Vorschlag" });
}

Then("erscheint der KI-Vorschlag {string} mit {string}", async ({ page }, titel: string, umfang: string) => {
  await expect(vorschlag(page)).toBeVisible({ timeout: 30_000 });
  await expect(vorschlag(page).getByText(titel, { exact: true })).toBeVisible();
  await expect(vorschlag(page)).toContainText(umfang);
  await expect(vorschlag(page).getByRole("button", { name: "Anwenden" })).toBeVisible();
  await expect(vorschlag(page).getByRole("button", { name: "Verwerfen" })).toBeVisible();
});

When("ich den KI-Vorschlag anwende", async ({ page }) => {
  await vorschlag(page).getByRole("button", { name: "Anwenden" }).click();
  await expect(vorschlag(page)).toHaveCount(0);
});

When("ich den KI-Vorschlag verwerfe", async ({ page }) => {
  await vorschlag(page).getByRole("button", { name: "Verwerfen" }).click();
  await expect(vorschlag(page)).toHaveCount(0);
});

Then("zeigt das Ebenenpanel {string}", async ({ page }, namen: string) => {
  for (const n of liste(namen)) await expect(ebenenBaum(page).getByText(n, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
});

Then("heißen die Ebenen im Frame {string} {string}", async ({ moqli, welt }, frame: string, namen: string) => {
  const id = welt.ids[`frame:${frame}`]!;
  await expect.poll(async () => ((await knoten(moqli, welt.dateiId!, id, 1)).children ?? []).map((c: any) => c.name).join(", "), { timeout: 15_000 })
    .toBe(liste(namen).join(", "));
});

Then("lauten die Texte im Frame {string} {string}", async ({ moqli, welt }, frame: string, texte: string) => {
  const id = welt.ids[`frame:${frame}`]!;
  await expect.poll(async () => ((await knoten(moqli, welt.dateiId!, id, 1)).children ?? []).map((c: any) => c.text ?? "").join(", "), { timeout: 15_000 })
    .toBe(liste(texte).join(", "));
});

Then("haben die Texte im Frame {string} die englische Übersetzung", async ({ moqli, welt }, frame: string) => {
  const id = welt.ids[`frame:${frame}`]!;
  const kinder = (await knoten(moqli, welt.dateiId!, id, 1)).children ?? [];
  const erwartet = kinder.map((c: any) => WOERTERBUCH[c.name] ?? `EN: ${c.name}`).join(", ");
  await expect.poll(async () => ((await knoten(moqli, welt.dateiId!, id, 1)).children ?? []).map((c: any) => c.text ?? "").join(", "), { timeout: 15_000 })
    .toBe(erwartet);
});

Then("ist die Ebene {string} rot gefüllt", async ({ moqli, welt }, name: string) => {
  const id = welt.ids[`frame:${name}`] ?? welt.ids[`ebene:${name}`]!;
  await expect.poll(async () => JSON.stringify((await knoten(moqli, welt.dateiId!, id, 0)).css ?? {}), { timeout: 15_000 }).toMatch(/#e00000|224, 0, 0|rgb\(224/i);
});

// ---------- KI-Chat ----------

function kiChat(page: Page) {
  return page.getByRole("complementary", { name: "KI-Assistent" });
}

When("ich den KI-Chat mit dem Tastenkürzel öffne", async ({ page }) => {
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Alt+k");
  await expect(kiChat(page)).toBeVisible();
});

Then("ist das Eingabefeld des KI-Assistenten gesperrt mit dem Hinweis {string}", async ({ page }, hinweis: string) => {
  const feld = kiChat(page).getByRole("textbox");
  await expect(feld).toBeDisabled();
  await expect(feld).toHaveAttribute("placeholder", hinweis);
});

When("ich im KI-Chat {string} sende", async ({ page }, text: string) => {
  const feld = kiChat(page).getByRole("textbox");
  await feld.fill(text);
  await feld.press("Enter");
});

Then("antwortet der KI-Chat mit {string}", async ({ page }, text: string) => {
  await expect(kiChat(page).getByRole("log").getByText(text)).toBeVisible({ timeout: 30_000 });
});

When("ich im KI-Chat beim Vorschlag {string} klicke", async ({ page }, knopf: string) => {
  await kiChat(page).getByRole("log").getByRole("button", { name: knopf }).last().click();
});

Then("zeigt der KI-Chat beim Vorschlag {string}", async ({ page }, text: string) => {
  await expect(kiChat(page).getByRole("log").getByText(text).last()).toBeVisible();
});

Then("liegt auf der Seite ein Frame {string}", async ({ moqli, welt }, name: string) => {
  await expect.poll(async () => (await seitenKinder(moqli, welt.dateiId!)).filter((k) => k.name === name).length, { timeout: 15_000 }).toBe(1);
});

Then("liegt auf der Seite kein Frame {string}", async ({ moqli, welt }, name: string) => {
  // kurz warten lassen, ob doch etwas ankommt: die Datei bleibt über mehrere Abfragen ohne den Frame
  for (let i = 0; i < 3; i++) {
    expect((await seitenKinder(moqli, welt.dateiId!)).filter((k) => k.name === name)).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 300));
  }
});

// ---------- Agenten ----------

When("ich im KI-Chat über die Agentenauswahl {string} wähle", async ({ page }, eintrag: string) => {
  await kiChat(page).getByRole("button", { name: "Allgemeiner Assistent" }).click();
  await page.getByRole("menuitem", { name: eintrag }).click();
});

When("ich im Dialog {string} den Agenten {string} mit den Anweisungen {string} und der Startaufgabe {string} für {string} anlege",
  async ({ page, welt }, dialog: string, name: string, anweisungen: string, start: string, fuer: string) => {
    // der Dialog kann neben der Zeichenfläche angedockt sein (dann ein Bereich statt eines Dialogs)
    const d = page.getByRole("dialog", { name: dialog }).or(page.getByRole("region", { name: dialog })).first();
    await expect(d).toBeVisible();
    await d.getByRole("textbox", { name: "Name", exact: true }).fill(name);
    await d.getByRole("textbox", { name: "Anweisungen" }).fill(anweisungen);
    await d.getByRole("textbox", { name: "Startaufgaben" }).fill(start);
    await d.getByRole("radio", { name: fuer }).check();
    await d.getByRole("button", { name: "Anlegen" }).click();
    welt.ids["agent"] = name;
  });

Then("zeigt die Agentenauswahl im KI-Chat {string}", async ({ page }, name: string) => {
  await expect(kiChat(page).getByRole("button", { name, exact: true })).toBeVisible();
});

Then("steht im leeren KI-Chat die Startaufgabe {string} als Schaltfläche", async ({ page }, text: string) => {
  await expect(kiChat(page).getByRole("log").getByRole("button", { name: text })).toBeVisible();
});

When("ich im KI-Chat die Startaufgabe {string} wähle", async ({ page }, text: string) => {
  await kiChat(page).getByRole("log").getByRole("button", { name: text }).click();
});

Given("ein Agent {string}, der bei „@Name“ in einem Kommentar automatisch startet", async ({ moqli, welt }, name: string) => {
  const a = await moqli.ok(moqli.post("/api/agents", { fileId: welt.dateiId, scope: "private", name, instructions: "Prüfe Kontraste, antworte knapp.", canEdit: true, triggers: ["comment.mention"] }));
  welt.ids["agent"] = a.id;
});

When("ich am Frame {string} den Kommentar {string} schreibe", async ({ moqli, welt }, frame: string, text: string) => {
  const c = await moqli.ok(moqli.post(`/api/files/${welt.dateiId}/comments`, { body: text, pageId: welt.seiteId, nodeAddress: welt.ids[`frame:${frame}`], x: 10, y: 10 }));
  welt.ids["kommentar"] = c.id;
});

Then("antwortet der Agent {string} im selben Kommentarfaden", async ({ moqli, welt }, name: string) => {
  await expect.poll(async () => {
    const alle = await moqli.ok(moqli.get(`/api/files/${welt.dateiId}/comments`));
    const antwort = alle.find((c: any) => c.threadId === welt.ids["kommentar"] && (c.agent?.name ?? c.agentName) === name);
    return antwort?.body ?? "";
  }, { timeout: 30_000 }).toContain(`Test-KI (${name})`);
});

Then("liegt der Änderungsvorschlag des Agenten offen zur Prüfung vor und die Datei ist unverändert", async ({ moqli, welt }) => {
  await expect.poll(async () => (await moqli.ok(moqli.get(`/api/files/${welt.dateiId}/changesets?status=open`))).length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect((await seitenKinder(moqli, welt.dateiId!)).map((k) => k.name)).not.toContain("KI-Entwurf");
});

// ---------- Kontextmenü „KI“, Lauf abbrechen, KI aus ----------

When("ich im Kontextmenü der Ebene {string} {string} wähle", async ({ page }, ebene: string, pfad: string) => {
  await ebenenBaum(page).getByText(ebene, { exact: true }).first().click({ button: "right" });
  await menuPfad(page, pfad);
});

Then("läuft eine Laufanzeige {string} mit „Abbrechen“", async ({ page }, text: string) => {
  const lauf = page.getByRole("status").filter({ hasText: text });
  await expect(lauf).toBeVisible();
  await expect(lauf.getByRole("button", { name: "Abbrechen" })).toBeVisible();
});

When("ich den laufenden KI-Auftrag abbreche", async ({ page }) => {
  await page.getByRole("status").getByRole("button", { name: "Abbrechen" }).click();
});

Given("die KI ist in der Verwaltung für die Organisation abgeschaltet", async ({ moqli }) => {
  const orgId = await moqli.orgId();
  await moqli.ok(moqli.put(`/api/orgs/${orgId}/ai`, { disabled: true }));
});

When("ich in der Verwaltung unter „KI“ den Schalter {string} ausschalte", async ({ page }, schalter: string) => {
  await page.goto("/admin/ai");
  const s = page.getByRole("switch", { name: schalter });
  await expect(s).toBeChecked();
  await s.click();
  await expect(page.getByText("KI ist abgeschaltet – Editor und Agenten verwenden keine KI mehr.")).toBeVisible();
});

Then("fehlt im Kontextmenü der Ebene {string} das Untermenü „KI“", async ({ page }, ebene: string) => {
  await ebenenBaum(page).getByText(ebene, { exact: true }).first().click({ button: "right" });
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "KI", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
});

Then("lehnt der Server einen KI-Auftrag für die Datei mit {string} ab", async ({ moqli, welt }, meldung: string) => {
  const frame = Object.keys(welt.ids).find((k) => k.startsWith("frame:"))!;
  const r = await moqli.post(`/api/files/${welt.dateiId}/ai`, { task: "rename", targets: [welt.ids[frame]] });
  expect(r.status, r.text).toBe(403);
  expect(r.text).toContain(meldung);
});

// ---------- Oberfläche aus Komponenten ----------

Given("eine Datei, deren Design-System die Komponenten {string} enthält", async ({ moqli, welt }, namen: string) => {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `Komponenten ${welt.lauf}`);
  welt.dateiId = f.id; welt.seiteId = f.seite;
  const ops = liste(namen).map((n, i) => ({ op: "create", ref: `c${i}`, type: "component", parent: f.seite, props: { name: n, x: i * 200, y: 0, width: 160, height: 40, fill: "#0f6cbd" } }));
  const refs = await moqli.aendern(f.id, ops);
  liste(namen).forEach((n, i) => { welt.ids[`komponente:${n}`] = refs[`c${i}`]!; });
});

Then("enthält der neue Frame {string} Instanzen von {string}", async ({ moqli, welt }, frame: string, komponenten: string) => {
  await expect.poll(async () => {
    const f = (await seitenKinder(moqli, welt.dateiId!)).find((k) => k.name === frame);
    if (!f) return "";
    const n = await knoten(moqli, welt.dateiId!, f.id, 1);
    return (n.children ?? []).filter((c: any) => c.type === "instance").map((c: any) => c.component?.main?.name ?? c.name).sort().join(", ");
  }, { timeout: 15_000 }).toBe(liste(komponenten).sort().join(", "));
});

Then("nimmt der Server nach dem Wiedereinschalten in der Verwaltung KI-Aufträge wieder an", async ({ moqli, welt }) => {
  const orgId = await moqli.orgId();
  await moqli.ok(moqli.put(`/api/orgs/${orgId}/ai`, { disabled: false }));
  const r = await moqli.post(`/api/files/${welt.dateiId}/ai`, { task: "rename", targets: [welt.ids["frame:Hinweis"]] });
  expect(r.status, r.text).toBe(200);
});

// ---------- Agenten-Schnittstelle (MCP-Werkzeuge über /api/q) ----------

async function aendernMitAntwort(moqli: MoqliApi, welt: Welt, ops: unknown[], apply = true, title = "Agent-Änderung") {
  const r = await moqli.q("propose_changes", { fileId: welt.dateiId, title, apply, screenshot: false, ops });
  welt.antwort = r;
  expect(r.status, r.text).toBeLessThan(300);
  return r.json;
}

const frameId = (welt: Welt, name: string) => {
  const id = welt.ids[`frame:${name}`];
  if (!id) throw new Error(`Frame „${name}“ unbekannt`);
  return id;
};

When("ein Agent den Vorschlag {string} einreicht, der {string} in {string} umbenennt", async ({ moqli, welt }, titel: string, alt: string, neu: string) => {
  const r = await aendernMitAntwort(moqli, welt, [{ op: "update", id: frameId(welt, alt), props: { name: neu } }], false, titel);
  welt.ids["vorschlag"] = r.id;
});

When("ein Agent über die Schnittstelle den Frame {string} an Position {int}, {int} mit {int} × {int} anlegt", async ({ moqli, welt }, name: string, x: number, y: number, w: number, h: number) => {
  const r = await aendernMitAntwort(moqli, welt, [{ op: "create", ref: "n", type: "frame", parent: welt.seiteId, props: { name, x, y, width: w, height: h } }]);
  welt.ids[`frame:${name}`] = r.refs.n;
});

When("ein Agent über die Schnittstelle den Frame {string} ohne Position mit {int} × {int} anlegt", async ({ moqli, welt }, name: string, w: number, h: number) => {
  const r = await aendernMitAntwort(moqli, welt, [{ op: "create", ref: "n", type: "frame", parent: welt.seiteId, props: { name, width: w, height: h } }]);
  welt.ids[`frame:${name}`] = r.refs.n;
});

Then("warnt die Antwort vor einer Überlappung von {string} mit {string}", async ({ welt }, neu: string, alt: string) => {
  const w: string[] = welt.antwort?.json?.warnings ?? [];
  expect(w.join("\n")).toContain(`„${neu}“ (neu) überdeckt jetzt „${alt}“`);
});

Then("enthält die Antwort keine Warnungen", async ({ welt }) => {
  expect(welt.antwort?.json?.warnings ?? []).toHaveLength(0);
});

Then("liegt {string} auf freiem Platz ohne Überlappung mit {string}", async ({ moqli, welt }, a: string, liste2: string) => {
  const box = async (name: string) => (await knoten(moqli, welt.dateiId!, frameId(welt, name), 0)).bounds as { pageX: number; pageY: number; width: number; height: number };
  const ba = await box(a);
  for (const b of liste(liste2)) {
    const bb = await box(b);
    const ueberlappt = ba.pageX < bb.pageX + bb.width && bb.pageX < ba.pageX + ba.width && ba.pageY < bb.pageY + bb.height && bb.pageY < ba.pageY + ba.height;
    expect(ueberlappt, `${a} ${JSON.stringify(ba)} überlappt ${b} ${JSON.stringify(bb)}`).toBe(false);
  }
});

Then("meldet die Regelprüfung der Datei {string} für {string} mit Korrekturvorschlag", async ({ moqli, welt }, regel: string, name: string) => {
  const l = await moqli.ok(moqli.q("lint_file", { fileId: welt.dateiId }));
  const befund = l.issues.find((i: any) => i.rule === regel && i.name === name);
  expect(befund, JSON.stringify(l.issues)).toBeTruthy();
  expect(befund.fixes?.length ?? 0).toBeGreaterThan(0);
});

Then("meldet die Regelprüfung der Datei keinen Befund {string}", async ({ moqli, welt }, regel: string) => {
  const l = await moqli.ok(moqli.q("lint_file", { fileId: welt.dateiId }));
  expect(l.issues.filter((i: any) => i.rule === regel)).toHaveLength(0);
});

When("ein Agent {string} nach dem ersten Korrekturvorschlag der Regelprüfung verschiebt", async ({ moqli, welt }, name: string) => {
  const l = await moqli.ok(moqli.q("lint_file", { fileId: welt.dateiId }));
  const fix = l.issues.find((i: any) => i.name === name)?.fixes?.[0];
  expect(fix, JSON.stringify(l.issues)).toBeTruthy();
  await aendernMitAntwort(moqli, welt, [{ op: "update", id: frameId(welt, name), props: { x: fix.x, y: fix.y } }]);
});

When("ein Agent die Ebenen der Seite nach Position sortiert", async ({ moqli, welt }) => {
  await aendernMitAntwort(moqli, welt, [{ op: "sort", parent: welt.seiteId, by: "position" }]);
});

Then("zeigt das Ebenenpanel die Frames von oben nach unten in der Reihenfolge {string}", async ({ moqli, welt }, reihenfolge: string) => {
  // Ebenenpanel: oberste Ebene zuerst = letztes Kind der Seite
  await expect.poll(async () => (await seitenKinder(moqli, welt.dateiId!)).reverse().map((k) => k.name).join(", ")).toBe(liste(reihenfolge).join(", "));
});

When("ein Agent eine Section {string} anlegt und {string} hineinlegt", async ({ moqli, welt }, section: string, frame: string) => {
  const r = await aendernMitAntwort(moqli, welt, [
    { op: "create", ref: "s", type: "section", parent: welt.seiteId, props: { name: section, x: 0, y: 2000, width: 1200, height: 800 } },
    { op: "move", id: frameId(welt, frame), parent: "$s" },
  ]);
  welt.ids[`section:${section}`] = r.refs.s;
});

Then("liegt {string} in der Section {string}", async ({ moqli, welt }, frame: string, section: string) => {
  const s = await knoten(moqli, welt.dateiId!, welt.ids[`section:${section}`]!, 1);
  expect(s.type).toBe("section");
  expect((s.children ?? []).map((c: any) => c.name)).toContain(frame);
});

// ---------- Vorschläge im Arbeitsmodus „Entwickeln“ ----------

When("ich oben auf den Arbeitsmodus {string} umschalte", async ({ page }, modus: string) => {
  await page.getByRole("tablist", { name: "Arbeitsmodus" }).getByRole("tab", { name: new RegExp(`^${modus}`) }).click();
});

function vorschlaege(page: Page) {
  return page.locator("section.proposals");
}

Then("steht im Abschnitt „Vorschläge“ der Vorschlag {string} mit {string}", async ({ page }, titel: string, umfang: string) => {
  const eintrag = vorschlaege(page).getByRole("listitem").filter({ hasText: titel });
  await expect(eintrag).toBeVisible({ timeout: 15_000 });
  await expect(eintrag).toContainText(umfang);
});

When("ich beim Vorschlag {string} auf {string} klicke", async ({ page }, titel: string, knopf: string) => {
  await vorschlaege(page).getByRole("listitem").filter({ hasText: titel }).getByRole("button", { name: knopf, exact: true }).click();
});

Then("steht unter dem Vorschlag {string}", async ({ page }, text: string) => {
  await expect(vorschlaege(page).getByText(text)).toBeVisible();
});

When("ich im Abschnitt „Vorschläge“ die erledigten Vorschläge zeige", async ({ page }) => {
  await vorschlaege(page).getByRole("button", { name: /^Erledigte zeigen/ }).click();
});

Then("hat der Vorschlag {string} den Status {string}", async ({ page }, titel: string, status: string) => {
  await expect(vorschlaege(page).getByRole("listitem").filter({ hasText: titel }).getByText(status, { exact: true })).toBeVisible();
});

Then("heißt der Frame {string} jetzt {string}", async ({ moqli, welt }, alt: string, neu: string) => {
  await expect.poll(async () => (await knoten(moqli, welt.dateiId!, frameId(welt, alt), 0)).name, { timeout: 15_000 }).toBe(neu);
});

// ---------- Sichtbare Agenten (set_status) ----------

When("ein Agent als {string} den Status {string} am Frame {string} meldet", async ({ moqli, welt }, name: string, status: string, frame: string) => {
  await moqli.ok(moqli.q("set_status", { fileId: welt.dateiId, name, status, nodeId: frameId(welt, frame) }));
});

When("der Agent {string} seine Arbeit als erledigt meldet", async ({ moqli, welt }, name: string) => {
  await moqli.ok(moqli.q("set_status", { fileId: welt.dateiId, name, done: true }));
});

Then("steht auf der Fläche die Statuszeile {string}", async ({ page }, text: string) => {
  await expect(page.getByRole("status").filter({ hasText: text }).getByRole("button")).toBeVisible({ timeout: 15_000 });
});

Then("erscheint im Kopf der Avatar {string}", async ({ page }, name: string) => {
  await expect(page.getByRole("button", { name })).toBeVisible();
});

Then("verschwinden Statuszeile und Avatar {string}", async ({ page }, text: string) => {
  await expect(page.getByRole("status").filter({ hasText: text })).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByRole("button", { name: `Agent ${text}` })).toHaveCount(0);
});

Then("liegt der Vorschlag offen zur Prüfung vor und {string} heißt unverändert {string}", async ({ moqli, welt }, frame: string, name: string) => {
  const offen = await moqli.ok(moqli.get(`/api/files/${welt.dateiId}/changesets?status=open`));
  expect(offen.map((c: any) => c.id)).toContain(welt.ids["vorschlag"]);
  expect((await knoten(moqli, welt.dateiId!, frameId(welt, frame), 0)).name).toBe(name);
});

// ---------- Spec über MCP ----------

When("ein Agent eine Spec {string} mit einem Verweis auf den Frame {string} anlegt", async ({ moqli, welt }, titel: string, frame: string) => {
  const md = `# ${titel}\n\n## Screens\n\n- [${frame}](moqli://node/${frameId(welt, frame)})\n\n## Aufgaben\n\n- [ ] Fehlermeldung bei falschem Passwort\n`;
  const r = await moqli.ok(moqli.q("update_spec", { fileId: welt.dateiId, markdown: md, apply: true }));
  welt.antwort = { status: 200, json: r, text: "" };
});

Then("listet die Schnittstelle die Spec {string} mit {int} Verweis und {int} offenen Aufgabe", async ({ moqli, welt }, titel: string, verweise: number, aufgaben: number) => {
  const r = await moqli.ok(moqli.q("list_specs", { fileId: welt.dateiId }));
  const s = r.specs.find((x: any) => x.name === titel || x.title === titel);
  expect(s, JSON.stringify(r)).toBeTruthy();
  welt.ids["spec"] = s.id;
  expect(s.refs).toBe(verweise);
  expect(s.tasks.total - s.tasks.done).toBe(aufgaben);
});

Then("liefert die Schnittstelle den Markdown-Text der Spec mit dem aufgelösten Verweis {string}", async ({ moqli, welt }, frame: string) => {
  const r = await moqli.ok(moqli.q("get_spec", { fileId: welt.dateiId, nodeId: welt.ids["spec"] }));
  expect(r.markdown).toContain("## Screens");
  expect(JSON.stringify(r.refs)).toContain(`"${frame}"`);
});

When("ein Agent den Text der Spec mit der Zeile {string} ändert", async ({ moqli, welt }, zeile: string) => {
  const alt = await moqli.ok(moqli.q("get_spec", { fileId: welt.dateiId, nodeId: welt.ids["spec"] }));
  const r = await moqli.ok(moqli.q("update_spec", { fileId: welt.dateiId, nodeId: welt.ids["spec"], markdown: `${alt.markdown}\n${zeile}\n`, title: "Spec ergänzt" }));
  welt.ids["vorschlag"] = r.changeSet;
});

Then("liegt die Änderung als offener Vorschlag vor und die Spec enthält {string} noch nicht", async ({ moqli, welt }, zeile: string) => {
  const offen = await moqli.ok(moqli.get(`/api/files/${welt.dateiId}/changesets?status=open`));
  expect(offen.map((c: any) => c.id)).toContain(welt.ids["vorschlag"]);
  const r = await moqli.ok(moqli.q("get_spec", { fileId: welt.dateiId, nodeId: welt.ids["spec"] }));
  expect(r.markdown).not.toContain(zeile);
});
