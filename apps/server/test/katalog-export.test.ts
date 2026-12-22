/**
 * export_catalog_structure und `moqli katalog-export`: kleine Fixture-Bibliothek (Set mit zwei Achsen, Doku-Rahmen,
 * Trennerseite) und – falls KATALOG_STRUKTUR_DIR gesetzt ist – Schema-Gleichheit mit den Originaldateien des Generators.
 */
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { katalogExport } from "../src/katalogcli.ts";
import { renderAchsenMd, separatorName, seitenSchluessel, verwaisteBeschreibungen } from "../src/katalog.ts";
import { setup, testApp, type TestApp } from "./helpers.ts";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ORIGINAL = process.env["KATALOG_STRUKTUR_DIR"];
const original = ORIGINAL && existsSync(join(ORIGINAL, "figma-achsen.json")) ? ORIGINAL : undefined;

describe("Katalog-Export", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId = "";
  let refs: Record<string, string> = {};
  let vorlage: Json = {};

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const file = (await ctx.owner.post(`/api/projects/${ctx.projectId}/files/new`, { name: "Basis Bibliothek" })).json() as { id: string };
    fileId = file.id;
    const r = await ctx.owner.post("/api/q/propose_changes", { fileId, title: "Bibliothek", apply: true, screenshot: false, ops: [
      { op: "page", ref: "sep", name: "--- Bedienelemente ---" },
      { op: "page", ref: "pg", name: "Buttons" },
      { op: "create", ref: "c1", type: "component", parent: "$pg", props: { name: "Typ=Primär, Größe=S", width: 80, height: 32 } },
      { op: "create", ref: "c2", type: "component", parent: "$pg", props: { name: "Typ=Sekundär, Größe=S", x: 100, width: 80, height: 32 } },
      { op: "create", ref: "c3", type: "component", parent: "$pg", props: { name: "Typ=Primär, Größe=L", x: 200, width: 120, height: 48 } },
      { op: "variants", ref: "set", ids: ["$c1", "$c2", "$c3"], name: "Button" },
      { op: "create", ref: "icon", type: "component", parent: "$pg", props: { name: "Icon", y: 200, width: 24, height: 24 } },
      { op: "create", ref: "doc", type: "frame", parent: "$pg", props: { name: "Button Dokumentation", y: 400, width: 600, height: 400, autoLayout: { direction: "vertical", spacing: 16 } } },
      { op: "create", type: "text", parent: "$doc", props: { name: "Titel", text: "Button", fontSize: 36 } },
      { op: "create", type: "text", parent: "$doc", props: { name: "Intro", text: "Ein Button löst eine Aktion aus.", fontSize: 16 } },
      { op: "create", type: "text", parent: "$doc", props: { name: "H", text: "Verwendung", fontSize: 20 } },
      { op: "create", type: "text", parent: "$doc", props: { name: "P", text: "Pro Bereich höchstens ein primärer Button.", fontSize: 14 } },
    ] });
    expect(r.statusCode, r.body).toBe(200);
    refs = r.json().refs;
    vorlage = {
      achsen: { erzeugt: "alt", hinweis: "Achsen je Set", datei: "basis", pages: [{ page: "Buttons", pageId: refs.pg, sets: [{ id: refs.set, name: "Button", katalog: "P-001" }] }], nachgezogen: { "P-009": "von Hand" } },
      seiten: { erzeugt: "alt", hinweis: "Seiten", seiten: [{ name: "Buttons", id: refs.pg, knoten: [], doku: [] }], zuordnung: { hinweis: "bleibt", seite: { "P-001": "buttons" }, ausgenommen: ["P-002"], aufgeloest: {} }, gliederung: [{ name: "Alt", seiten: [{ name: "Buttons", id: refs.pg }] }], gliederungHinweis: "Blöcke" },
    };
  });
  afterAll(() => t.close());

  it("Hilfsfunktionen wie der Generator", () => {
    expect(seitenSchluessel("Top Bar / Header")).toBe("top-bar-header");
    expect(separatorName("--- Rahmen & Overlays ---")).toBe("Rahmen & Overlays");
    expect(separatorName("---")).toBe("");
    expect(separatorName("Buttons")).toBeUndefined();
  });

  it("Achsen, Seiten, Beschreibungen und Deep-Links", async () => {
    const r = await ctx.owner.post("/api/q/export_catalog_structure", { fileId, vorlage, links: true, datum: "2026-11-24" });
    expect(r.statusCode, r.body).toBe(200);
    const j = r.json();
    const achsen = JSON.parse(j.files["figma-achsen.json"]);
    expect(Object.keys(achsen)).toEqual(["erzeugt", "hinweis", "datei", "pages", "nachgezogen"]);
    expect(achsen.datei).toBe("basis");
    expect(achsen.nachgezogen).toEqual({ "P-009": "von Hand" });
    expect(achsen.erzeugt).toContain("2026-11-24");
    const p = achsen.pages.find((x: Json) => x.pageId === refs.pg);
    const set = p.sets.find((s: Json) => s.id === refs.set);
    expect(set).toMatchObject({ name: "Button", katalog: "P-001", typ: "COMPONENT_SET", varianten: 3, moeglich: 4, vollstaendig: false, achsen: { Typ: ["Primär", "Sekundär"], "Größe": ["S", "L"] }, breiten: [80, 120], hoehen: [32, 48] });
    expect(set.variantenNamen.map((v: Json) => v.name)).toEqual(["Typ=Primär, Größe=S", "Typ=Sekundär, Größe=S", "Typ=Primär, Größe=L"]);
    const icon = p.sets.find((s: Json) => s.id === refs.icon);
    expect(icon).toMatchObject({ typ: "COMPONENT", katalog: null, varianten: 1, moeglich: 0, vollstaendig: null, achsen: {} });

    const seiten = JSON.parse(j.files["figma-seiten.json"]);
    expect(Object.keys(seiten)).toEqual(["erzeugt", "hinweis", "seiten", "zuordnung", "gliederung", "gliederungHinweis"]);
    expect(seiten.zuordnung).toEqual(vorlage.seiten.zuordnung);
    expect(seiten.gliederung).toEqual([{ name: "Bedienelemente", seiten: [{ name: "Buttons", id: refs.pg }] }]);
    const seite = seiten.seiten.find((s: Json) => s.id === refs.pg);
    expect(seite.knoten.map((k: Json) => k.typ).sort()).toEqual(["COMPONENT", "COMPONENT_SET"]);
    expect(seite.doku).toEqual([{ id: refs.doc, name: "Button Dokumentation", textknoten: 4 }]);

    const b = JSON.parse(j.files["beschreibungen/buttons.json"]);
    expect(b).toMatchObject({ name: "Buttons", id: refs.pg });
    expect(b.einleitung).toContain("Ein Button löst eine Aktion aus.");
    expect(b.abschnitte).toEqual([{ titel: "Verwendung", bloecke: [{ typ: "absatz", text: "Pro Bereich höchstens ein primärer Button." }] }]);
    expect(j.files["beschreibungen/buttons.md"]).toContain("### Verwendung");

    const links = JSON.parse(j.files["moqli-links.json"]);
    expect(links.find((l: Json) => l.id === refs.set).url).toMatch(new RegExp(`/file/${fileId}\\?page=.+&node=`));
    expect(j.befunde.join("\n")).toContain("ohne Katalogeintrag");

    const only = (await ctx.owner.post("/api/q/export_catalog_structure", { fileId, only: ["achsen"] })).json();
    expect(Object.keys(only.files)).toEqual(["figma-achsen.json"]);
    expect(JSON.parse(only.files["figma-achsen.json"]).datei).toBe("basis-bibliothek");
  });

  it("moqli katalog-export schreibt nur Geändertes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "katalog-"));
    const vdir = await mkdtemp(join(tmpdir(), "vorlage-"));
    try {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(join(vdir, "figma-achsen.json"), JSON.stringify(vorlage.achsen));
      await writeFile(join(vdir, "figma-seiten.json"), JSON.stringify(vorlage.seiten));
      const logs: string[] = [];
      const io = {
        log: (s: string) => logs.push(s), error: (s: string) => logs.push(`FEHLER ${s}`), env: { MOQLI_TOKEN: "x" },
        fetch: (async (url: string, init: RequestInit) => {
          const res = await ctx.owner.req("POST", new URL(url).pathname, JSON.parse(String(init.body)));
          return new Response(res.body, { status: res.statusCode, headers: { "content-type": "application/json" } });
        }) as typeof fetch,
      };
      const opts: Record<string, string> = { "--file": fileId, "--out": dir, "--vorlage": vdir };
      expect(await katalogExport((n) => opts[n], new Set(), io), logs.join("\n")).toBe(0);
      expect((await readdir(dir)).sort()).toEqual(["beschreibungen", "figma-achsen.json", "figma-seiten.json"]);
      expect(JSON.parse(await readFile(join(dir, "figma-seiten.json"), "utf8")).zuordnung.hinweis).toBe("bleibt");
      logs.length = 0;
      expect(await katalogExport((n) => opts[n], new Set(), io)).toBe(0);
      // gleiches Datum: nichts geändert
      expect(logs.filter((l) => l.startsWith("geändert:"))).toEqual([]);
      expect(await katalogExport(() => undefined, new Set(), io)).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
      await rm(vdir, { recursive: true, force: true });
    }
  });

  it("verwaiste Beschreibungen: Befund im Werkzeug, mit aufraeumen in entfernen", async () => {
    const vorhanden = ["buttons.json", "buttons.md", "alte-seite.json", "alte-seite.md", "liesmich.txt"];
    const r = await ctx.owner.post("/api/q/export_catalog_structure", { fileId, vorlage, vorhandeneBeschreibungen: vorhanden, datum: "2026-11-24" });
    expect(r.statusCode, r.body).toBe(200);
    const j = r.json();
    expect(j.verwaist).toEqual([{ pfad: "beschreibungen/alte-seite.json", grund: "keine Seite mit diesem Namen" }, { pfad: "beschreibungen/alte-seite.md", grund: "keine Seite mit diesem Namen" }]);
    expect(j.befunde.join("\n")).toContain("2 verwaiste Beschreibungsdateien");
    expect(j.entfernen).toBeUndefined();
    const weg = (await ctx.owner.post("/api/q/export_catalog_structure", { fileId, vorlage, vorhandeneBeschreibungen: vorhanden, aufraeumen: true })).json();
    expect(weg.entfernen).toEqual(["beschreibungen/alte-seite.json", "beschreibungen/alte-seite.md"]);
    // auch bei eingegrenzten Seiten bleibt eine Beschreibung einer anderen Seite mit Doku-Rahmen gültig
    expect(verwaisteBeschreibungen({ beschreibungSchluessel: ["buttons"], seitenSchluesselAlle: ["buttons", "icons"], beschreibungen: {} }, ["buttons.json", "icons.json"]))
      .toEqual([{ pfad: "beschreibungen/icons.json", grund: "Seite ohne Doku-Rahmen" }]);
  });

  it("figma-achsen.md wird aus den Daten neu erzeugt, wenn die Vorlage eine hat", async () => {
    const md = "# Achsen und Varianten aus Figma\n\n**Gemessen am 2026-09-01** durch `alt.mjs`. Maschinenlesbar liegt\ndasselbe in [`figma-achsen.json`](figma-achsen.json).\n\n**Hier wird nichts von Hand gepflegt.**\n\n## Alt  `1:1`\n\n### Weg · `1:2` · **P-999**\n";
    const ohne = (await ctx.owner.post("/api/q/export_catalog_structure", { fileId, vorlage })).json();
    expect(ohne.files["figma-achsen.md"]).toBeUndefined();
    const j = (await ctx.owner.post("/api/q/export_catalog_structure", { fileId, vorlage: { ...vorlage, achsenMd: md }, datum: "2026-11-24" })).json();
    const neu = j.files["figma-achsen.md"] as string;
    expect(neu).toContain("**Gemessen am 2026-11-24** aus Moqli-Datei");
    expect(neu).toContain("**Hier wird nichts von Hand gepflegt.**");
    expect(neu).not.toContain("P-999");
    expect(neu).toContain(`## Buttons  \`${refs.pg}\``);
    expect(neu).toContain(`### Button · \`${refs.set}\` · **P-001**\n\n3 von 4 moeglichen Kombinationen — **nicht vollstaendig**. 80/120 × 32/48 px\n\n| Achse | Werte |\n|---|---|\n| \`Typ\` | Primär · Sekundär |\n| \`Größe\` | S · L |`);
    expect(neu).toContain(`### Icon · \`${refs.icon}\` · _ohne Katalogeintrag_\n\nEinzelnes Component, keine Achsen. 24 × 24 px`);
  });

  it("moqli katalog-export meldet verwaiste Beschreibungen und löscht sie mit --aufraeumen", async () => {
    const dir = await mkdtemp(join(tmpdir(), "katalog-"));
    const vdir = await mkdtemp(join(tmpdir(), "vorlage-"));
    try {
      const { writeFile, mkdir } = await import("node:fs/promises");
      await writeFile(join(vdir, "figma-achsen.json"), JSON.stringify(vorlage.achsen));
      await writeFile(join(vdir, "figma-achsen.md"), "# Achsen und Varianten aus Figma\n\n**Gemessen am 2026-09-01** durch alt.\n");
      await mkdir(join(dir, "beschreibungen"));
      await writeFile(join(dir, "beschreibungen", "alte-seite.json"), "{}");
      await writeFile(join(dir, "beschreibungen", "alte-seite.md"), "# alt");
      const logs: string[] = [];
      const io = {
        log: (s: string) => logs.push(s), error: (s: string) => logs.push(`FEHLER ${s}`), env: { MOQLI_TOKEN: "x" },
        fetch: (async (url: string, init: RequestInit) => {
          const res = await ctx.owner.req("POST", new URL(url).pathname, JSON.parse(String(init.body)));
          return new Response(res.body, { status: res.statusCode, headers: { "content-type": "application/json" } });
        }) as typeof fetch,
      };
      const opts: Record<string, string> = { "--file": fileId, "--out": dir, "--vorlage": vdir };
      expect(await katalogExport((n) => opts[n], new Set(), io), logs.join("\n")).toBe(0);
      expect(logs.join("\n")).toContain("2 verwaiste Beschreibungsdateien im Zielordner");
      expect((await readdir(join(dir, "beschreibungen"))).sort()).toEqual(["alte-seite.json", "alte-seite.md", "buttons.json", "buttons.md"]);
      expect(await readFile(join(dir, "figma-achsen.md"), "utf8")).toContain("### Button");
      logs.length = 0;
      expect(await katalogExport((n) => opts[n], new Set(["--aufraeumen"]), io), logs.join("\n")).toBe(0);
      expect(logs).toContain("entfernt: beschreibungen/alte-seite.json");
      expect(logs.join("\n")).toContain("2 verwaiste Beschreibungsdateien entfernt");
      expect((await readdir(join(dir, "beschreibungen"))).sort()).toEqual(["buttons.json", "buttons.md"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
      await rm(vdir, { recursive: true, force: true });
    }
  });

  it.skipIf(!original)("figma-achsen.md: gleiche Lesefassung wie die bisherige Messung", () => {
    const md = readFileSync(join(original!, "figma-achsen.md"), "utf8");
    const achsen = JSON.parse(readFileSync(join(original!, "figma-achsen.json"), "utf8"));
    const neu = renderAchsenMd(achsen, md, "2026-09-01", "Figma");
    // bis auf den Stand-Absatz und Abweichungen zwischen .md und .json (die .md läuft von Hand nach) gleich
    const alt = md.split("\n"), jetzt = neu.split("\n");
    expect(jetzt.length).toBe(alt.length);
    const diff = alt.map((l, i) => [l, jetzt[i]]).filter(([a, b]) => a !== b);
    expect(diff.length).toBeLessThanOrEqual(5);
    expect(diff[0]![1]).toContain("**Gemessen am 2026-09-01** aus Figma durch Moqli");
  });

  it.skipIf(!original)("gleiche Struktur wie die Originaldateien des Generators", async () => {
    const r = (await ctx.owner.post("/api/q/export_catalog_structure", { fileId, vorlage })).json();
    const mine = { achsen: JSON.parse(r.files["figma-achsen.json"]), seiten: JSON.parse(r.files["figma-seiten.json"]), b: JSON.parse(r.files["beschreibungen/buttons.json"]) };
    const orig = {
      achsen: JSON.parse(readFileSync(join(original!, "figma-achsen.json"), "utf8")),
      seiten: JSON.parse(readFileSync(join(original!, "figma-seiten.json"), "utf8")),
    };
    expect(Object.keys(mine.achsen)).toEqual(Object.keys(orig.achsen));
    expect(Object.keys(mine.achsen.pages[0])).toEqual(Object.keys(orig.achsen.pages[0]));
    const origSet = orig.achsen.pages.flatMap((p: Json) => p.sets).find((s: Json) => s.typ === "COMPONENT_SET");
    expect(Object.keys(mine.achsen.pages[0].sets[0])).toEqual(Object.keys(origSet));
    expect(Object.keys(mine.achsen.pages[0].sets[0].variantenNamen[0])).toEqual(Object.keys(origSet.variantenNamen[0]));
    expect(Object.keys(mine.seiten)).toEqual(Object.keys(orig.seiten));
    expect(Object.keys(mine.seiten.seiten[0])).toEqual(Object.keys(orig.seiten.seiten[0]));
    expect(Object.keys(mine.seiten.zuordnung)).toEqual(Object.keys(orig.seiten.zuordnung));
    expect(Object.keys(mine.seiten.gliederung[0])).toEqual(Object.keys(orig.seiten.gliederung[0]));
    const origDoku = orig.seiten.seiten.flatMap((s: Json) => s.doku)[0];
    expect(Object.keys(mine.seiten.seiten.find((s: Json) => s.doku.length).doku[0])).toEqual(Object.keys(origDoku));
    // Beschreibungen: gleiche Schlüssel und nur Blocktypen, die der Generator kennt
    const files = (await readdir(join(original!, "beschreibungen"))).filter((f) => f.endsWith(".json"));
    const ob = JSON.parse(readFileSync(join(original!, "beschreibungen", files[0]!), "utf8"));
    expect(Object.keys(mine.b)).toEqual(Object.keys(ob));
    const typen = new Set(files.flatMap((f) => (JSON.parse(readFileSync(join(original!, "beschreibungen", f), "utf8")) as Json).abschnitte.flatMap((a: Json) => a.bloecke.map((x: Json) => x.typ))));
    for (const a of mine.b.abschnitte) for (const x of a.bloecke) expect(typen.has(x.typ)).toBe(true);
    expect(Object.keys(mine.b.abschnitte[0])).toEqual(Object.keys(ob.abschnitte[0]));
  });
});
