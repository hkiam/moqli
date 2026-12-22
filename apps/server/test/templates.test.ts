/**
 * Vorlagen: neue Datei aus jedem App-Starter, Muster für jede Plattform – Befehle laufen ohne Fehler durch,
 * Bildschirme haben Geräte, Thema und Kit sind da, Interaktionen zeigen auf vorhandene Ziele.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromYDoc } from "@moqli/model";
import { setup, testApp, type TestApp } from "./helpers.ts";

type Doc = { nodes: Record<string, { id: string; type: string; name: string; parentId: string | null; device?: { profile: string }; prototype?: { interactions?: { actions: { type: string; target?: string }[] }[] } }>; variableCollections: Record<string, { name: string; modes: { name: string }[] }> };

describe("Vorlagen", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { t = await testApp(); ctx = await setup(t.app); });
  afterAll(() => t.close());

  const docOf = async (id: string) => fromYDoc((await t.services.live.snapshot(id)).ydoc) as unknown as Doc;

  it("Katalog", async () => {
    const r = await ctx.owner.get("/api/templates");
    expect(r.statusCode).toBe(200);
    const c = r.json() as { starters: { id: string }[]; patterns: { id: string }[]; devices: { id: string }[] };
    expect(c.starters.map((x) => x.id)).toEqual(["iphone", "ipad", "android", "desktop", "web"]);
    expect(c.patterns.length).toBe(8);
    expect(c.devices.some((d) => d.id === "iphone-16")).toBe(true);
  });

  for (const template of ["iphone", "ipad", "android", "desktop", "web"]) {
    it(`App-Starter ${template}`, async () => {
      const r = await ctx.owner.post(`/api/projects/${ctx.projectId}/files/template`, { template });
      expect(r.statusCode, r.body).toBe(201);
      const f = r.json() as { id: string; pages: { id: string; name: string }[] };
      const d = await docOf(f.id);
      const pages = Object.values(d.nodes).filter((n) => n.type === "page").map((n) => n.name);
      expect(pages).toEqual(expect.arrayContaining(["Bildschirme", "Komponenten"]));
      const screens = Object.values(d.nodes).filter((n) => n.parentId === f.pages[0]!.id);
      expect(screens.length).toBeGreaterThanOrEqual(2);
      expect(screens.every((n) => n.device)).toBe(true);
      expect(Object.values(d.variableCollections).some((c) => c.name === "Thema" && c.modes.map((m) => m.name).join() === "Hell,Dunkel")).toBe(true);
      // alle Navigationsziele existieren
      for (const n of Object.values(d.nodes)) for (const i of n.prototype?.interactions ?? []) for (const a of i.actions) if (a.target) expect(d.nodes[a.target], `${n.name} → ${a.target}`).toBeTruthy();
      if (template !== "web") expect(Object.values(d.nodes).some((n) => n.name === "App-Icon")).toBe(true);
    }, 60_000);
  }

  it("Muster für jede Plattform in eine leere Datei", async () => {
    const f = (await ctx.owner.post("/api/q/create_file", { name: "Muster", projectId: ctx.projectId })).json() as { id: string; pages: { id: string }[] };
    const page = f.pages[0]!.id;
    for (const platform of ["ios", "android", "desktop", "tablet"]) for (const pattern of ["onboarding", "login", "list", "detail", "settings", "empty", "form", "dashboard"]) {
      const r = await ctx.owner.post(`/api/files/${f.id}/patterns`, { pattern, platform, pageId: page });
      expect(r.statusCode, `${platform}/${pattern}: ${r.body}`).toBe(200);
      expect(r.json().screen).toBeTruthy();
    }
    const d = await docOf(f.id);
    const pages = Object.values(d.nodes).filter((n) => n.type === "page").map((n) => n.name);
    expect(pages).toEqual(expect.arrayContaining(["Komponenten", "Komponenten Material", "Komponenten Desktop"]));
    expect(Object.values(d.nodes).filter((n) => n.parentId === page).length).toBe(32);
  }, 120_000);

  it("UI-Kit-Ergänzungen: neue Starter haben sie, ältere Kits bekommen sie mit add_ui_kit nachträglich", async () => {
    const extras = ["iOS/Seitenleiste", "iOS/Werkzeugleiste", "iOS/Menü", "iOS/Zelle wischen", "iOS/Segmente 3", "iOS/Popover"];
    const f = (await ctx.owner.post("/api/q/create_file", { name: "iPad-Kit", projectId: ctx.projectId, template: "ipad" })).json() as { id: string };
    const top = (d: Doc) => Object.values(d.nodes).filter((n) => (n.type === "component-set" || n.type === "component") && d.nodes[n.parentId ?? ""]?.type === "page");
    let d = await docOf(f.id);
    expect(top(d).map((n) => n.name)).toEqual(expect.arrayContaining([...extras, "iOS/Zelle", "iOS/Tab"]));
    // Wischen: Ziehen öffnet, Tippen schließt (Variante wechseln)
    const swipe = top(d).find((n) => n.name === "iOS/Zelle wischen")!;
    expect(Object.values(d.nodes).filter((n) => n.parentId === swipe.id).map((n) => n.name).sort()).toEqual(["Gewischt=Ja", "Gewischt=Nein"]);

    const seg3 = top(d).find((n) => n.name === "iOS/Segmente 3")!;
    expect(Object.values(d.nodes).filter((n) => n.parentId === seg3.id).map((n) => n.name).sort()).toEqual(["Auswahl=1", "Auswahl=2", "Auswahl=3"]);
    const pop = top(d).find((n) => n.name === "iOS/Popover")!;
    expect(Object.values(d.nodes).filter((n) => n.parentId === pop.id).map((n) => n.name)).toEqual(["Pfeil", "Inhalt"]);

    // älteres Kit nachstellen: Ergänzungen entfernen (eine bleibt, sie darf nicht doppelt entstehen)
    const ids = top(d).filter((n) => extras.includes(n.name) && n.name !== "iOS/Menü").map((n) => n.id);
    const del = await ctx.owner.post("/api/q/propose_changes", { fileId: f.id, title: "altes Kit", ops: ids.map((id) => ({ op: "delete", id })), apply: true });
    expect(del.statusCode, del.body).toBe(200);
    const kitPage = top(d).find((n) => n.name === "iOS/Taste")!.parentId;

    const r = await ctx.owner.post("/api/q/add_ui_kit", { fileId: f.id, platform: "tablet" });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ added: "extras" });
    d = await docOf(f.id);
    const back = top(d).filter((n) => extras.includes(n.name));
    expect(back.map((n) => n.name).sort()).toEqual([...extras].sort()); // Menü genau einmal
    expect(back.every((n) => n.parentId === kitPage)).toBe(true);
    expect(top(d).filter((n) => n.name === "iOS/Taste")).toHaveLength(1);
    // nochmal: nichts mehr zu tun
    expect((await ctx.owner.post("/api/q/add_ui_kit", { fileId: f.id, platform: "ios" })).json()).toMatchObject({ added: null });
    // Desktop-Kit in dieselbe Datei: ganzes Kit samt Menü und Zähler
    expect((await ctx.owner.post("/api/q/add_ui_kit", { fileId: f.id, platform: "desktop" })).json()).toMatchObject({ added: "kit" });
    expect(top(await docOf(f.id)).map((n) => n.name)).toEqual(expect.arrayContaining(["Desktop/Menü", "Desktop/Zähler", "Desktop/Taste"]));
  }, 60_000);

  it("Werkzeuge für Agenten und Befehle für den Editor", async () => {
    const cat = (await ctx.owner.post("/api/q/list_templates", {})).json() as { starters: unknown[] };
    expect(cat.starters.length).toBe(5);
    const r = await ctx.owner.post("/api/q/create_file", { name: "Android-Test", projectId: ctx.projectId, template: "android" });
    expect(r.statusCode, r.body).toBe(200);
    const f = r.json() as { id: string; pages: { id: string; name: string }[] };
    expect(f.pages.map((p) => p.name)).toContain("Komponenten");
    const page = f.pages[0]!.id;
    const ins = await ctx.owner.post("/api/q/insert_pattern", { fileId: f.id, pageId: page, pattern: "settings", platform: "android" });
    expect(ins.statusCode, ins.body).toBe(200);
    const screen = (ins.json() as { screen: string }).screen;
    expect((await docOf(f.id)).nodes[screen]?.device?.profile).toBe("pixel-9");
    // nur Befehle (Editor): Kit ist schon da, also keine neue Komponentenseite, nichts angewendet
    const before = Object.keys((await docOf(f.id)).nodes).length;
    const o = await ctx.owner.post(`/api/files/${f.id}/patterns`, { pattern: "login", platform: "android", pageId: page, opsOnly: true });
    const ops = (o.json() as { ops: { op: string; name?: string }[] }).ops;
    expect(ops.some((x) => x.op === "page" || x.op === "variables")).toBe(false);
    expect(Object.keys((await docOf(f.id)).nodes).length).toBe(before);
  }, 60_000);
});
