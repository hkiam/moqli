/**
 * Hilfsfunktionen für die Bereiche Komponenten, Variablen und Bibliotheken: Testdateien über propose_changes aufbauen,
 * Ebenen gezielt auswählen (über ?node=), Zustand über get_node/get_variables/list_styles prüfen.
 */
import type { Page } from "@playwright/test";
import { expect, type MoqliApi, type Welt } from "../steps/fixtures.ts";

/** Projekt der Szenarios (einmal je Szenario) */
export async function projekt(moqli: MoqliApi, welt: Welt): Promise<string> {
  if (!welt.projektId) welt.projektId = await moqli.neuesProjekt(`E2E ${welt.lauf}`);
  return welt.projektId;
}

/** neue Datei mit Aufbau-Befehlen; merkt Datei, Seite und Referenzen (Schlüssel = ref) */
export async function dateiMit(moqli: MoqliApi, welt: Welt, name: string, ops: (seite: string) => unknown[]) {
  const pid = await projekt(moqli, welt);
  const f = await moqli.neueDatei(pid, `${name} ${welt.lauf}`);
  welt.dateiId = f.id; welt.seiteId = f.seite;
  welt.ids[`datei:${name}`] = f.id;
  const liste = ops(f.seite);
  if (liste.length) Object.assign(welt.ids, await moqli.aendern(f.id, liste));
  return f;
}

/** ID einer gemerkten Ebene (ref) – Fehler, wenn unbekannt */
export function id(welt: Welt, ref: string): string {
  const v = welt.ids[ref];
  expect(v, `unbekannte Ebene ${ref}`).toBeTruthy();
  return v!;
}

/** Datei öffnen und eine Ebene auswählen (Editor wählt über ?node= aus) */
export async function auswaehlen(page: Page, dateiId: string, nodeId: string) {
  await gespeichert(page);
  await page.goto(`/file/${dateiId}?node=${encodeURIComponent(nodeId)}`);
  await expect(page.getByRole("region", { name: "Design" })).toBeVisible();
}

/** Inspektor (rechte Spalte, Bereich „Design“) */
export const inspektor = (page: Page) => page.getByRole("region", { name: "Design" });

/** Knoten lesen (get_node) */
export async function knoten(moqli: MoqliApi, dateiId: string, nodeId: string): Promise<any> {
  return moqli.ok(moqli.q("get_node", { fileId: dateiId, nodeId }));
}

/** Text des ersten Textkinds (rekursiv) eines get_node-Ergebnisses */
export function textIn(n: any, name?: string): string | undefined {
  if (n.type === "text" && (!name || n.name === name)) return n.text;
  for (const c of n.children ?? []) { const t = textIn(c, name); if (t !== undefined) return t; }
  return undefined;
}

/** Kind nach Name (rekursiv) */
export function kind(n: any, name: string): any {
  if (n.name === name) return n;
  for (const c of n.children ?? []) { const t = kind(c, name); if (t) return t; }
  return undefined;
}

/** Füllfarbe aus get_node (css background) in Kleinbuchstaben */
export function fuellung(n: any): string | undefined {
  return (n.css?.background ?? n.css?.["background-color"])?.toLowerCase();
}

/** Tastenkürzel mit ⌘ (auf Linux/Windows Strg) */
export const kuerzel = (k: string) => k.replace("⌘", "ControlOrMeta+").replace("⌥", "Alt+").replace("⇧", "Shift+")
  .replace(/\+([A-Za-z])$/, (_, c: string) => `+Key${c.toUpperCase()}`);

/** Ebenen suchen (search_nodes); leere Suche findet über den Typ */
export async function suche(moqli: MoqliApi, dateiId: string, text: string, typ?: string): Promise<any[]> {
  const r = await moqli.ok(moqli.q("search_nodes", { fileId: dateiId, query: text || " ", ...(typ ? { type: typ } : {}) }));
  return Array.isArray(r) ? r : (r.nodes ?? r.results ?? []);
}

/** offene Datei hat alle Änderungen gespeichert (vor Neuladen/Navigation) */
export async function gespeichert(page: Page) {
  if (!/\/file\//.test(page.url())) return;
  await expect(page.getByRole("status", { name: "Alle Änderungen gespeichert" })).toBeVisible();
}
