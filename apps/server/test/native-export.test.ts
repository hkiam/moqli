/**
 * Native Exporte: App-Starter als Expo-, SwiftUI- und Compose-Projekt – Bildschirme, Navigation, Theme mit
 * Hell/Dunkel, gerenderte Formen in den Maßstäben der Plattform.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, testApp, type TestApp } from "./helpers.ts";

const DUMP = process.env.MOQLI_NATIVE_DUMP;

describe("Native Exporte", () => {
  let t: TestApp;
  let ctx: Awaited<ReturnType<typeof setup>>;
  let fileId = "", pageId = "";
  beforeAll(async () => {
    t = await testApp(); ctx = await setup(t.app);
    const r = await ctx.owner.post(`/api/projects/${ctx.projectId}/files/template`, { template: "iphone" });
    const f = r.json() as { id: string; pages: { id: string }[] };
    fileId = f.id; pageId = f.pages[0]!.id;
  });
  afterAll(() => t.close());

  const get = async (platform: string) => {
    const r = await ctx.owner.get(`/api/files/${fileId}/export/native?platform=${platform}&page=${pageId}&format=json`);
    expect(r.statusCode, r.body).toBe(200);
    const j = r.json() as { base: string; files: Record<string, string>; binary: string[]; screens: { route: string }[]; warnings: string[] };
    if (DUMP) for (const [p, text] of Object.entries(j.files)) { const full = `${DUMP}/${platform}/${p}`; mkdirSync(full.replace(/\/[^/]+$/, ""), { recursive: true }); writeFileSync(full, text); }
    return j;
  };

  it("Expo (React Native)", async () => {
    const j = await get("expo");
    expect(j.files["app/index.tsx"]).toContain("export { default }");
    expect(j.files["app/_layout.tsx"]).toContain("Stack");
    expect(j.files["src/theme.ts"]).toMatch(/export const dark/);
    const screens = Object.keys(j.files).filter((p) => p.startsWith("src/screens/"));
    expect(screens.length).toBeGreaterThanOrEqual(3);
    const all = screens.map((p) => j.files[p]).join("\n");
    expect(all).toContain("router.navigate(");
    expect(all).toContain("theme.");
    expect(j.binary.some((p) => /@3x\.png$/.test(p))).toBe(true);
    expect(JSON.parse(j.files["package.json"]!).dependencies.expo).toMatch(/^~58/);
  });

  it("SwiftUI (iOS)", async () => {
    const j = await get("swiftui");
    const app = Object.entries(j.files).find(([p]) => p.endsWith("/App.swift"))![1];
    expect(app).toContain("NavigationStack(path: $router.path)");
    expect(app).toMatch(/enum Route: Hashable/);
    expect(j.files["project.yml"]).toContain("deploymentTarget");
    const colorset = Object.entries(j.files).find(([p]) => p.endsWith(".colorset/Contents.json") && !p.includes("AccentColor"));
    expect(colorset?.[1]).toContain('"luminosity"');
    const views = Object.entries(j.files).filter(([p]) => p.includes("/Screens/")).map(([, t]) => t).join("\n");
    expect(views).toContain("router.go(.");
    expect(views).toContain("Theme.");
    expect(j.binary.some((p) => /\.imageset\/.+@3x\.png$/.test(p))).toBe(true);
  });

  it("Jetpack Compose (Android)", async () => {
    const j = await get("compose");
    expect(j.files["app/build.gradle.kts"]).toContain("compose-bom:");
    expect(j.files["gradle/wrapper/gradle-wrapper.properties"]).toContain("gradle-9.8.1-bin.zip");
    const main = Object.entries(j.files).find(([p]) => p.endsWith("/MainActivity.kt"))![1];
    expect(main).toContain("NavHost(");
    const theme = Object.entries(j.files).find(([p]) => p.endsWith("/theme/Theme.kt"))![1];
    expect(theme).toContain("DarkPalette");
    const screens = Object.entries(j.files).filter(([p]) => p.includes("/screens/")).map(([, t]) => t).join("\n");
    expect(screens).toContain("nav.go(");
    expect(screens).toContain("palette.");
    for (const d of ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"]) expect(j.binary.some((p) => p.includes(`/drawable-${d}/`)), d).toBe(true);
  });

  it("Agentenwerkzeug export_native_project", async () => {
    const r = await ctx.owner.post("/api/q/export_native_project", { fileId, pageId, platform: "compose", withFiles: false });
    expect(r.statusCode, r.body).toBe(200);
    const j = r.json() as { downloadUrl: string; files: string[]; binary: string[] };
    expect(j.downloadUrl).toContain("platform=compose");
    expect(j.files).toContain("app/build.gradle.kts");
    expect(j.binary.some((p) => p.includes("drawable-xxxhdpi"))).toBe(true);
  });
});
