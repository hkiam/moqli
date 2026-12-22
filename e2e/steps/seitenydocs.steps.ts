/**
 * Schritte für „Große Dateien seitenweise gemeinsam bearbeiten“ (docs/19a Phase 3, Seiten-Y.Docs): Format je Datei
 * umschalten, Instanzen auf anderen Seiten, Lage von Ebenen auf Seiten, Live-Stand wie nach einem Neustart verwerfen.
 * Die Dateien sind klein; seitenweise werden sie über den Schalter je Datei (sonst ab 20.000 Ebenen automatisch).
 */
import { expect, Given, Then, When } from "./fixtures.ts";
import { ebenenZeile, imDokument } from "../support/editor.ts";
import { id } from "../support/komponenten.ts";

Given("die Datei wird seitenweise bearbeitet", async ({ moqli, welt }) => {
  const info = await moqli.ok(moqli.put(`/api/files/${welt.dateiId}/live/format`, { pageDocs: true }));
  expect(info.paged).toBe(1);
});

Given("die Seite {string} enthält eine Instanz von {string}", async ({ moqli, welt }, seite: string, komp: string) => {
  const refs = await moqli.aendern(welt.dateiId!, [
    { op: "page", ref: "p", name: seite },
    { op: "instance", ref: "i", component: id(welt, `komp:${komp}`), parent: "$p", props: { x: 0, y: 0 } },
  ]);
  welt.ids[`seite:${seite}`] = refs["p"]!;
  welt.ids[`inst:${komp}@${seite}`] = refs["i"]!;
});

Then("liegt im Frame {string} im Dokument ein Rechteck", async ({ moqli, welt }, frame: string) => {
  const fid = id(welt, `frame:${frame}`);
  await imDokument(moqli, welt.dateiId!, (d) => { expect(d.kinder(fid).some((n) => n.type === "rectangle")).toBe(true); }, 15_000);
});

Then("liegt die Ebene {string} im Dokument auf der Seite {string}", async ({ moqli, welt }, ebene: string, seite: string) => {
  await imDokument(moqli, welt.dateiId!, (d) => { expect(d.seiteVon(d.ebene(ebene).id)?.name).toBe(seite); }, 15_000);
});

Then("hat die Instanz von {string} auf der Seite {string} im Dokument die Deckkraft {int} %", async ({ moqli, welt }, komp: string, seite: string, prozent: number) => {
  const iid = id(welt, `inst:${komp}@${seite}`);
  await imDokument(moqli, welt.dateiId!, (d) => { expect(Math.round((d.byId(iid)?.opacity ?? 1) * 100)).toBe(prozent); }, 15_000);
});

When("der Server den Live-Stand der Datei aus dem Speicher verwirft wie bei einem Neustart", async ({ moqli, welt }) => {
  await moqli.ok(moqli.post(`/api/admin/live/${welt.dateiId}/unload`));
});

Then("zeigt die Ebenenliste die Ebene {string}", async ({ page }, name: string) => {
  await expect(ebenenZeile(page, name)).toBeVisible();
});

/**
 * Beide Browser arbeiten seitenweise: Der Server hat keine Gesamtsicht aufgebaut (die bräuchte nur ein Client mit dem
 * alten Abgleich der ganzen Datei). Wie viele Seiten geladen sind, hängt von lesenden Abfragen ab (Kommentare usw.);
 * Seiten ohne Bedarf an einem Y.Doc können auch ruhend (kodiert, Strang G) gehalten sein – oder gar nicht: nur
 * angesehene Seiten liest der Server ohne Seiten-Y.Doc (`/live/view`, Review-Korrekturen Server-Kern).
 */
Then("hält der Server die Datei seitenweise und ohne Gesamtsicht", async ({ moqli, welt }) => {
  const m = await moqli.ok(moqli.get("/api/admin/memory"));
  const f = (m.live.files as { fileId: string; paged?: { pages: number; full: boolean; dormant?: number } }[]).find((x) => x.fileId === welt.dateiId);
  expect(f?.paged?.full).toBe(false);
  expect(f?.paged, "seitenweise gehalten").toBeDefined();
});
