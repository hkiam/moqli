/**
 * Schritte für Formen, Vektoren und Bilder (04): Zeichnen auf der Fläche, Formenmenü, Punktbearbeitung, boolesche
 * Operationen, Masken, Eckenradien, Bilder, Skalieren. Ergebnis über den Live-Stand (get_dump) geprüft.
 */
import { deflateSync } from "node:zlib";
import { expect, Then, When } from "./fixtures.ts";
import { aufBildschirm, aufEbeneZoomen, erwarteKnoten, gemerkteLage, flaechenMitte, knoten, ziehen, zoomStufe } from "../support/inspektor.ts";

const nahe = (a: number, b: number, tol = 1.5) => Math.abs(a - b) <= tol;

When("ich auf der Fläche eine Form von {int} × {int} px aufziehe", async ({ page }, b: number, h: number) => {
  const z = await zoomStufe(page);
  const m = await flaechenMitte(page);
  await ziehen(page, { x: m.x - 150, y: m.y - 150 }, { x: m.x - 150 + b * z, y: m.y - 150 + h * z });
});

When("ich auf der Fläche waagerecht eine Strecke von {int} px ziehe", async ({ page }, l: number) => {
  const z = await zoomStufe(page);
  const m = await flaechenMitte(page);
  await ziehen(page, { x: m.x - 150, y: m.y }, { x: m.x - 150 + l * z, y: m.y });
});

When("ich mit dem Stift auf der Fläche drei Punkte eines Dreiecks setze und am ersten Punkt schließe", async ({ page }) => {
  const z = await zoomStufe(page);
  const m = await flaechenMitte(page);
  const pkt = [{ x: m.x - 100 * z, y: m.y + 80 * z }, { x: m.x, y: m.y - 80 * z }, { x: m.x + 100 * z, y: m.y + 80 * z }];
  for (const p of [...pkt, pkt[0]!]) { await page.mouse.click(p.x, p.y); }
});

When("ich in der schwebenden Werkzeugleiste im Menü {string} {string} wähle", async ({ page }, menue: string, eintrag: string) => {
  await page.getByRole("toolbar", { name: "Zeichenwerkzeuge" }).getByRole("button", { name: menue, exact: true }).click();
  await page.getByRole("menuitemradio", { name: new RegExp(`^${eintrag}`) }).or(page.getByRole("menuitem", { name: eintrag })).first().click();
});

Then("ist in der schwebenden Werkzeugleiste das Werkzeug {string} gewählt", async ({ page }, name: string) => {
  await expect(page.getByRole("toolbar", { name: "Zeichenwerkzeuge" }).getByRole("button", { name: new RegExp(`^${name} \\(`) })).toHaveAttribute("aria-pressed", "true");
});

When("ich mit ⇧2 auf die Ebene {string} zoome", async ({ page, moqli, welt }, name: string) => {
  await aufEbeneZoomen(page, moqli, welt, name, false);
});

When("ich in der Punktbearbeitung von {string} den Ankerpunkt oben rechts lösche", async ({ page, moqli, welt }, name: string) => {
  const n = (await knoten(moqli, welt, name))!;
  const r = await moqli.ok(moqli.q("get_node", { fileId: welt.dateiId, nodeId: n.id }));
  const p = aufBildschirm(gemerkteLage(welt), r.bounds.pageX + r.bounds.width, r.bounds.pageY);
  await expect(page.getByRole("toolbar", { name: "Punktbearbeitung" })).toBeVisible();
  await page.mouse.click(p.x, p.y);
  await page.keyboard.press("Delete");
});

When("ich ein Testbild {string} über das Formenmenü einfüge", async ({ page }, datei: string) => {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("toolbar", { name: "Zeichenwerkzeuge" }).getByRole("button", { name: "Formen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Bild einfügen …" }).click();
  await (await chooser).setFiles({ name: datei, mimeType: "image/png", buffer: testPng(40, 30) });
});

/** kleines Schachbrett-PNG (RGB) */
function testPng(w: number, h: number): Buffer {
  const crcTab = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTab[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (typ: string, data: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(typ), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; const on = ((x >> 3) + (y >> 3)) % 2 === 0; raw[o] = on ? 220 : 30; raw[o + 1] = on ? 60 : 120; raw[o + 2] = on ? 60 : 200; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// ---------- Prüfungen am Live-Stand ----------

Then("hat die Ebene {string} die Größe {int} × {int} px", async ({ moqli, welt }, name: string, b: number, h: number) => {
  await erwarteKnoten(moqli, welt, name, (n) => { if (!nahe(n.size.x, b, 0.01) || !nahe(n.size.y, h, 0.01)) throw new Error(`Größe ${n.size.x} × ${n.size.y}`); });
});

Then("hat die Ebene {string} etwa die Größe {int} × {int} px", async ({ moqli, welt }, name: string, b: number, h: number) => {
  await erwarteKnoten(moqli, welt, name, (n) => { if (!nahe(n.size.x, b, 2) || !nahe(n.size.y, h, 2)) throw new Error(`Größe ${n.size.x} × ${n.size.y}`); });
});

Then("ist die Ebene {string} vom Typ {string}", async ({ moqli, welt }, name: string, typ: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => { if (n.type !== typ) throw new Error(`Typ ${n.type}`); });
});

Then("ist die Ellipse {string} ein Bogen über die Hälfte mit einem Loch von halbem Radius", async ({ moqli, welt }, name: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => {
    const a = n["arc"]; if (!a) throw new Error("kein Bogen");
    if (!nahe(a.end - a.start, Math.PI, 0.01) || !nahe(a.inner, 0.5, 0.01)) throw new Error(JSON.stringify(a));
  });
});

Then("endet die Kontur der Ebene {string} mit {string}", async ({ moqli, welt }, name: string, ende: string) => {
  const soll = ende === "Ohne" ? ["none", undefined] : ende === "Pfeil" ? ["arrow-lines", "arrow-equilateral"] : [ende];
  await erwarteKnoten(moqli, welt, name, (n) => { const e = n["stroke"]?.ends?.end ?? n["stroke"]?.cap; if (!soll.includes(e)) throw new Error(`Ende ${e}`); });
});

Then("hat die Form {string} {int} Ecken", async ({ moqli, welt }, name: string, ecken: number) => {
  await erwarteKnoten(moqli, welt, name, (n) => { if (n["polygon"]?.points !== ecken) throw new Error(JSON.stringify(n["polygon"])); });
});

Then("ist {string} ein geschlossener Pfad mit {int} Ankerpunkten", async ({ moqli, welt }, name: string, anzahl: number) => {
  await erwarteKnoten(moqli, welt, name, (n) => {
    const v = n["vector"]; if (!v) throw new Error("kein Vektorpfad");
    const pts = (v.anchors ?? []).length;
    const zu = v.closed === true;
    if (pts !== anzahl || !zu) throw new Error(`Punkte ${pts}, geschlossen ${zu}: ${JSON.stringify(v).slice(0, 200)}`);
  });
});

Then("ist {string} eine boolesche Verknüpfung {string} aus {string} und {string}", async ({ moqli, welt }, name: string, op: string, a: string, b: string) => {
  const OPS: Record<string, string> = { Vereinigen: "union", Subtrahieren: "subtract", Schnittmenge: "intersect", Ausschließen: "exclude" };
  await erwarteKnoten(moqli, welt, name, (n) => { if (n.type !== "boolean" || (n["booleanOp"] ?? "union") !== OPS[op]) throw new Error(`${n.type} ${n["booleanOp"]}`); });
  for (const k of [a, b]) await erwarteKnoten(moqli, welt, k, async (c) => c.parentId === (await knoten(moqli, welt, name))!.id || false);
});

Then("liegen {string} und {string} wieder direkt auf der Seite", async ({ moqli, welt }, a: string, b: string) => {
  for (const k of [a, b]) await erwarteKnoten(moqli, welt, k, (n) => n.parentId === welt.seiteId || false, `${k} direkt auf der Seite`);
});

Then("ist {string} die Maske einer Gruppe {string} mit {string}", async ({ moqli, welt }, maske: string, gruppe: string, andere: string) => {
  await expect.poll(async () => !!(await knoten(moqli, welt, gruppe)), { message: `Gruppe ${gruppe}`, timeout: 10_000 }).toBe(true);
  const g = await knoten(moqli, welt, gruppe);
  await erwarteKnoten(moqli, welt, maske, (n) => (n.isMask === true && n.parentId === g!.id) || false, `${maske} ist Maske in ${gruppe}`);
  await erwarteKnoten(moqli, welt, andere, (n) => n.parentId === g!.id || false);
});

Then("hat {string} die Eckenradien {string} und die Glättung {int} %", async ({ moqli, welt }, name: string, radien: string, glaettung: number) => {
  const soll = radien.split(",").map((s) => Number(s.trim()));
  await erwarteKnoten(moqli, welt, name, (n) => {
    const r = n["cornerRadius"];
    if (!Array.isArray(r) || r.some((v: number, i: number) => v !== soll[i])) throw new Error(`Radien ${JSON.stringify(r)}`);
    if (!nahe((n["cornerSmoothing"] ?? 0) * 100, glaettung, 0.5)) throw new Error(`Glättung ${n["cornerSmoothing"]}`);
  });
});

Then("hat {string} eine Bildfüllung im Modus {string}", async ({ moqli, welt }, name: string, modus: string) => {
  const M: Record<string, string> = { Füllen: "fill", Kacheln: "tile", Einpassen: "fit", Zuschneiden: "crop" };
  await erwarteKnoten(moqli, welt, name, (n) => { const f = (n.fills ?? []).find((p: any) => p.type === "image"); if (!f || f.scaleMode !== M[modus]) throw new Error(JSON.stringify(f)); });
});

Then("hat die Kontur der Ebene {string} die Stärke {int}", async ({ moqli, welt }, name: string, s: number) => {
  await erwarteKnoten(moqli, welt, name, (n) => { if (n["stroke"]?.weight !== s) throw new Error(`Stärke ${n["stroke"]?.weight}`); });
});

Then("hat {string} keine Kontur", async ({ moqli, welt }, name: string) => {
  await erwarteKnoten(moqli, welt, name, (n) => { const s = n["stroke"]; if (s && s.weight > 0 && (s.paints ?? []).some((p: any) => p.visible !== false)) throw new Error(JSON.stringify(s)); });
});
