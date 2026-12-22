/**
 * Hilfen (devexport) für Editor-Schritte der Bereiche Dev Mode, Export, Import und Prüfmodus: Arbeitsmodus wechseln,
 * Ebenen über die Ebenenliste wählen, Inspektor-Abschnitte finden. Lokatoren über Rollen und zugängliche Namen.
 */
import { expect, type Locator, type Page } from "@playwright/test";
import type { MoqliApi, Welt } from "../steps/fixtures.ts";

export const MODUS_TASTE: Record<string, string> = { Entwerfen: "1", Prototyp: "2", Prüfen: "3", Entwickeln: "4" };

/** Arbeitsmodus per Tastenkürzel ⌥1 … ⌥4 */
export async function modusPerTaste(page: Page, modus: string) {
  const taste = MODUS_TASTE[modus];
  if (!taste) throw new Error(`Unbekannter Arbeitsmodus ${modus}`);
  // Fokus auf die Fläche (nicht in ein Eingabefeld), dann ⌥ + Ziffer (die App wertet e.code aus)
  await page.getByRole("tree", { name: "Ebenen" }).waitFor();
  await page.keyboard.press(`Alt+Digit${taste}`);
  await expect(modusReiter(page, modus)).toHaveAttribute("aria-selected", "true");
}

export const modusReiter = (page: Page, modus: string) => page.getByRole("tablist", { name: "Arbeitsmodus" }).getByRole("tab", { name: modus });

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Eintrag der Ebenenliste (beim Bearbeiten hängen „Sperren“/„Ausblenden“ am zugänglichen Namen) */
export const ebenenEintrag = (page: Page, name: string) => page.getByRole("tree", { name: "Ebenen" })
  .getByRole("treeitem", { name: new RegExp(`^${esc(name)}( (Sperren|Entsperren|Ausblenden|Einblenden)\\b.*)?$`) }).first();

/** Ebene in der Ebenenliste anklicken (wählt sie auf der Fläche aus) */
export async function ebeneWaehlen(page: Page, name: string) {
  const baum = page.getByRole("tree", { name: "Ebenen" });
  let item = ebenenEintrag(page, name);
  // eingeklappte Eltern: über „Ebenen suchen“ finden, danach die Suche wieder leeren
  const suche = page.getByRole("textbox", { name: "Ebenen suchen" });
  const gesucht = !(await item.isVisible());
  // Treffer heißen „<Name> <Elternpfad>“
  if (gesucht) { await suche.fill(name); item = baum.getByRole("treeitem", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`) }).first(); }
  await item.click();
  await expect(inspektorTitel(page, name)).toBeVisible();
  if (gesucht) { await suche.fill(""); await suche.blur(); }
}

export const inspektor = (page: Page) => page.getByRole("complementary").filter({ has: page.getByRole("button", { name: "Alle zuklappen" }) });
export const inspektorTitel = (page: Page, name: string) => inspektor(page).getByRole("heading", { level: 2, name, exact: true });

/** Rechte Leiste (Inspektor und darunter die Entwickeln-Übersicht) */
export const rechteLeiste = (page: Page) => page.getByRole("complementary").last();

/** Klappabschnitt (Fold) im Inspektor öffnen, falls zugeklappt; liefert die Kopf-Schaltfläche */
export async function abschnittOeffnen(page: Page, titel: string | RegExp): Promise<Locator> {
  const kopf = inspektor(page).getByRole("button", { name: typeof titel === "string" ? new RegExp(`^${titel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`) : titel }).first();
  await expect(kopf).toBeVisible();
  if ((await kopf.getAttribute("aria-expanded")) === "false") await kopf.click();
  return kopf;
}

/** Datei im Editor öffnen und warten, bis die Ebenenliste steht */
export async function dateiOeffnen(page: Page, dateiId: string, extra = "") {
  await page.goto(`/file/${dateiId}${extra}`);
  await expect(page.getByRole("tree", { name: "Ebenen" })).toBeVisible({ timeout: 20_000 });
}

/** Rohdaten eines Knotens aus dem Live-Stand (get_dump; Felder wie im Moqli-Modell) */
export async function knotenRoh(moqli: MoqliApi, dateiId: string, id: string): Promise<Record<string, any>> {
  const r = await moqli.ok(moqli.q("get_dump", { fileId: dateiId, nodeId: id, limit: 1 }));
  return r.nodes[0];
}

/** Neue Datei im Szenario-Projekt (legt das Projekt bei Bedarf an) */
export async function neueDateiImProjekt(moqli: MoqliApi, welt: Welt, name: string) {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  const f = await moqli.neueDatei(welt.projektId, `${name} ${welt.lauf}`);
  welt.dateiId = f.id; welt.seiteId = f.seite;
  welt.ids[`datei:${name}`] = f.id;
  return f;
}
