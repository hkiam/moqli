import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildChildIndex, fromYDoc, setTableEntries, type MoqliDocument } from "@moqli/model";
import { realFigFiles } from "../../../packages/io-figma/test/helpers.ts";
import { multipartBody, setup, testApp, type TestApp } from "./helpers.ts";

const figs = realFigFiles();
const pick = figs.find((f) => f.includes("HR Dashboard")) ?? figs[0];

describe.skipIf(!pick)("Prototyp über REST und MCP", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let file: string;
  const liveDoc = async (): Promise<MoqliDocument> => fromYDoc((await t.services.live.snapshot(file)).ydoc);

  beforeAll(async () => {
    t = await testApp();
    ctx = await setup(t.app);
    const body = multipartBody("App.fig", readFileSync(pick!));
    const r = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, headers: { cookie: ctx.owner.cookie, ...body.headers }, payload: body.payload });
    file = r.json()[0].id;
    await t.services.live.change({ via: "test" } as never, file, (ydoc) => ydoc.transact(() => {
      setTableEntries(ydoc, "variableCollections", {
        pz: { id: "pz", name: "Zustand", modes: [{ id: "pm", name: "Standard" }], defaultModeId: "pm" },
        pt: { id: "pt", name: "Thema", modes: [{ id: "ph", name: "Hell" }, { id: "pd", name: "Dunkel" }], defaultModeId: "ph" },
      });
      setTableEntries(ydoc, "variables", {
        pn: { id: "pn", name: "Zähler", collectionId: "pz", type: "number", valuesByMode: { pm: 0 } },
      });
    }));
  }, 120_000);
  afterAll(async () => { await t.close(); });

  it("setzt Variablen, Bedingungen und Federn und liest sie als Text zurück", async () => {
    const q = (name: string, input: Record<string, unknown>) => ctx.owner.post(`/api/q/${name}`, { fileId: file, ...input });
    const d0 = await liveDoc();
    const kids = buildChildIndex(d0);
    const page = Object.values(d0.nodes).find((n) => n.type === "page" && (kids.get(n.id) ?? []).filter((c) => c.type === "frame").length >= 2)!;
    const [a, b] = (kids.get(page.id) ?? []).filter((c) => c.type === "frame");
    const text = Object.values(d0.nodes).find((n) => n.type === "text" && n.parentId === a!.id) ?? Object.values(d0.nodes).find((n) => n.type === "text")!;

    const r = await q("set_interactions", {
      nodeId: a!.id, flow: "Zählen",
      interactions: [{ trigger: "click", actions: [
        { type: "set-variable", variable: "Zähler", value: "{Zähler} + 1" },
        { type: "conditional", branches: [
          { if: "{Zähler} >= 3", actions: [{ type: "navigate", target: b!.id, transition: { type: "smart-animate", duration: 0.5, spring: "bouncy" } }] },
          { actions: [{ type: "set-mode", collection: "Thema", mode: "dunkel" }] },
        ] },
      ] }],
    });
    expect(r.statusCode).toBe(200);
    const saved = (await liveDoc()).nodes[a!.id]!.prototype!;
    expect(saved.start).toEqual({ name: "Zählen" });
    const [setVar, cond] = saved.interactions![0]!.actions;
    expect(setVar).toMatchObject({ type: "set-variable", variableId: "pn", value: { op: "+", args: [{ var: "pn" }, { lit: 1 }] } });
    expect(cond!.branches![0]!.actions[0]!.transition).toMatchObject({ type: "smart-animate", spring: { mass: 1, stiffness: 600, damping: 15 } });
    expect(cond!.branches![1]!.actions[0]).toEqual({ type: "set-mode", collectionId: "pt", modeId: "pd" });

    expect((await q("set_interactions", { nodeId: text.id, textVariable: "Zähler", scrollBehavior: "fixed" })).statusCode).toBe(200);
    expect((await liveDoc()).nodes[text.id]).toMatchObject({ textVariable: "pn", prototype: { scrollBehavior: "fixed" } });

    // Lesen: Ausdrücke als Text
    const got = (await q("get_prototype", { pageId: page.id })).json();
    const node = got.nodes.find((n: { id: string }) => n.id === a!.id);
    expect(node.interactions[0].actions[0]).toMatchObject({ type: "set-variable", variable: { name: "Zähler" }, value: "{Zähler} + 1" });
    expect(node.interactions[0].actions[1].branches[0]).toMatchObject({ if: "{Zähler} >= 3", actions: [{ type: "navigate", target: { id: b!.id } }] });
    expect(got.screens.find((s: { id: string }) => s.id === a!.id).flow).toEqual({ name: "Zählen" });
    expect(got.variables).toContainEqual({ id: "pn", name: "Zähler", collection: "Zustand", type: "number" });
    expect(got.collections).toContainEqual({ id: "pt", name: "Thema", modes: ["Hell", "Dunkel"] });

    // Fehler: unbekannte Variable, kaputter Ausdruck, Ziel kein oberster Frame
    const e1 = await q("set_interactions", { nodeId: a!.id, interactions: [{ trigger: "click", actions: [{ type: "set-variable", variable: "Gibtsnicht", value: "1" }] }] });
    expect(e1.statusCode).toBe(400);
    expect(e1.json().error ?? e1.json().message).toMatch(/Gibtsnicht/);
    expect((await q("set_interactions", { nodeId: a!.id, interactions: [{ trigger: "click", actions: [{ type: "set-variable", variable: "Zähler", value: "{Zähler} +" }] }] })).statusCode).toBe(400);
    expect((await q("set_interactions", { nodeId: a!.id, interactions: [{ trigger: "click", actions: [{ type: "navigate", target: text.id }] }] })).statusCode).toBe(400);
    expect((await liveDoc()).nodes[a!.id]!.prototype!.interactions).toHaveLength(1);

    // Gesten, Sheet mit Rastpunkten, Tastatur, Plattform-Federn
    expect((await q("set_interactions", { nodeId: a!.id, interactions: [
      { trigger: "swipe-left", actions: [{ type: "overlay", target: b!.id, sheet: { detents: [0.92, 0.5] } }] },
      { trigger: "long-press", actions: [{ type: "keyboard", keyboard: "show" }] },
      { trigger: "pull-to-refresh", actions: [{ type: "navigate", target: b!.id, transition: { type: "push", spring: "material-standard" } }] },
    ] })).statusCode).toBe(200);
    const g = (await liveDoc()).nodes[a!.id]!.prototype!.interactions!;
    expect(g.map((i) => i.trigger)).toEqual(["swipe-left", "long-press", "pull-to-refresh"]);
    expect(g[0]!.actions[0]).toMatchObject({ type: "overlay", sheet: { detents: [0.5, 0.92], grabber: true, dismissible: true }, transition: { type: "move-in", direction: "bottom" } });
    expect(g[1]!.actions[0]).toEqual({ type: "keyboard", keyboard: "show" });
    expect(g[2]!.actions[0]!.transition!.spring).toEqual({ mass: 1, stiffness: 700, damping: 47.62 });

    // Tastenauslöser und Overlay-Einstellungen am Ziel
    const rk = await q("set_interactions", { nodeId: a!.id, interactions: [{ trigger: "key", key: "Shift+ArrowRight", actions: [{ type: "overlay", target: b!.id }] }] });
    expect(rk.statusCode).toBe(200);
    expect(rk.json().interactions[0]).toMatchObject({ trigger: "key", key: "Shift+ArrowRight" });
    expect((await liveDoc()).nodes[a!.id]!.prototype!.interactions![0]).toMatchObject({ trigger: "key", key: "Shift+ArrowRight" });
    expect((await q("set_interactions", { nodeId: b!.id, overlay: { position: "bottom-center", offsetY: -16, background: "none", closeOnOutside: false } })).statusCode).toBe(200);
    expect((await liveDoc()).nodes[b!.id]!.prototype!.overlay).toEqual({ position: "bottom-center", offset: { x: 0, y: -16 }, background: null, closeOnOutside: false });
    expect((await q("set_interactions", { nodeId: b!.id, overlay: null })).statusCode).toBe(200);
    expect((await liveDoc()).nodes[b!.id]!.prototype?.overlay).toBeUndefined();

    // Entfernen
    expect((await q("set_interactions", { nodeId: a!.id, interactions: [], flow: null })).statusCode).toBe(200);
    expect((await liveDoc()).nodes[a!.id]!.prototype?.interactions).toBeUndefined();
  }, 60_000);

  it("exportiert die Seite als lauffähiges React-Projekt", async () => {
    const d0 = await liveDoc();
    const kids = buildChildIndex(d0);
    const page = Object.values(d0.nodes).find((n) => n.type === "page" && (kids.get(n.id) ?? []).filter((c) => c.type === "frame").length >= 2)!;
    const [a, b] = (kids.get(page.id) ?? []).filter((c) => c.type === "frame");
    expect((await ctx.owner.post("/api/q/set_interactions", { fileId: file, nodeId: a!.id, flow: "Zählen", interactions: [{ trigger: "click", actions: [
      { type: "set-variable", variable: "Zähler", value: "{Zähler} + 1" },
      { type: "conditional", branches: [{ if: "{Zähler} >= 3", actions: [{ type: "navigate", target: b!.id }] }, { actions: [{ type: "set-mode", collection: "Thema", mode: "Dunkel" }] }] },
    ] }] })).statusCode).toBe(200);
    const r = await t.app.inject({ method: "GET", url: `/api/files/${file}/export/react?page=${encodeURIComponent(page.id)}`, headers: { cookie: ctx.owner.cookie } });
    expect(r.statusCode, r.body.slice(0, 200)).toBe(200);
    expect(r.headers["content-type"]).toBe("application/zip");
    const zip = unzipSync(new Uint8Array(r.rawPayload));
    const names = Object.keys(zip);
    const base = names[0]!.split("/")[0]!;
    for (const f of ["package.json", "index.html", "vite.config.ts", "tsconfig.json", "src/main.tsx", "src/App.tsx", "src/prototype.json", "src/moqli/runtime.tsx", "src/moqli/runtime.css"]) expect(names).toContain(`${base}/${f}`);
    const data = JSON.parse(strFromU8(zip[`${base}/src/prototype.json`]!));
    const screens = (kids.get(page.id) ?? []).filter((c) => c.visible && ["frame", "component", "component-set", "instance", "section"].includes(c.type));
    expect(Object.keys(data.screens).sort()).toEqual(screens.map((c) => c.id).sort());
    // Startpunkt des Ablaufs, Interaktion mit Bedingung, Variable mit Startwert, Mode-Werte für „Mode wechseln“
    expect(data.flows).toContainEqual({ name: "Zählen", screen: a!.id });
    expect(data.start).toBe(data.flows[0].screen);
    const own = data.interactions[a!.id].list[0].actions;
    expect(own.map((a: { type: string }) => a.type)).toEqual(["set-variable", "conditional"]);
    expect(data.variables.pn).toEqual({ name: "Zähler", type: "number", value: 0 });
    expect(Object.keys(data.modes.pt)).toEqual(["ph", "pd"]);
    const app = strFromU8(zip[`${base}/src/App.tsx`]!);
    expect(app).toContain("<Prototype data={data as unknown as PrototypeData} screens={screens} />");
    const screen = names.find((n) => n.includes("/src/screens/") && n.endsWith(".tsx"))!;
    expect(strFromU8(zip[screen]!)).toMatch(/import styles from "\.\/\w+\.module\.css";/);
    expect(Object.values(zip).map((b) => strFromU8(b)).join("\n")).toContain(`data-moqli="${a!.id}"`);
    expect(JSON.parse(strFromU8(zip[`${base}/package.json`]!)).scripts.dev).toBe("vite");
    // Bilder der Seite liegen bei, CSS zeigt auf die Dateien mit Endung
    const css = names.filter((n) => n.endsWith(".module.css")).map((n) => strFromU8(zip[n]!)).join("\n");
    for (const m of css.matchAll(/url\(\/assets\/([^)]+)\)/g)) expect(names).toContain(`${base}/public/assets/${m[1]}`);

    // MCP/REST: dieselben Dateien als Text, Bilder als Adressen
    const q = await ctx.owner.post("/api/q/export_react_project", { fileId: file, pageId: page.id });
    expect(q.statusCode).toBe(200);
    expect(q.json()).toMatchObject({ start: data.start, downloadUrl: `/api/files/${file}/export/react?page=${encodeURIComponent(page.id)}` });
    expect(q.json().files["src/moqli/runtime.tsx"]).toContain("export function Prototype");
    expect((await ctx.owner.post("/api/q/export_react_project", { fileId: file, pageId: "gibt-es-nicht" })).statusCode).toBe(404);
    expect((await t.app.inject({ method: "GET", url: `/api/files/${file}/export/react?page=x`, headers: { cookie: ctx.owner.cookie } })).statusCode).toBe(400);
  }, 120_000);
});
