/**
 * Gemeinsame Hilfen für Projekte und Dateien in den Schritten von Startseite/Dateibrowser und Versionen:
 * Projekte bekommen wie in allgemein.steps.ts den Laufzusatz (welt.lauf), Dateien liegen in diesen eindeutigen
 * Projekten und behalten ihren Namen aus dem Gherkin.
 */
import type { MoqliApi, Welt } from "../steps/fixtures.ts";

/** voller Projektname (mit Laufzusatz) */
export const projektName = (welt: Welt, name: string) => `${name} ${welt.lauf}`;

/** Projekt-ID zu einem fachlichen Namen; legt das Projekt bei Bedarf an */
export async function projektId(moqli: MoqliApi, welt: Welt, name: string): Promise<string> {
  const key = `projekt:${name}`;
  if (!welt.ids[key]) {
    welt.ids[key] = await moqli.neuesProjekt(projektName(welt, name));
    welt.projektId ??= welt.ids[key];
  }
  return welt.ids[key]!;
}

/** Datei in einem (bei Bedarf neuen) Projekt anlegen und als aktuelle Datei merken */
export async function dateiAnlegen(moqli: MoqliApi, welt: Welt, projekt: string, datei: string) {
  const pid = await projektId(moqli, welt, projekt);
  const f = await moqli.neueDatei(pid, datei);
  welt.ids[`datei:${datei}`] = f.id;
  welt.dateiId ??= f.id;
  welt.seiteId ??= f.seite;
  return f;
}
