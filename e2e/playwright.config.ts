/**
 * E2E-Tests für Moqli: Gherkin-Features (deutsch) in features/, Schritte in steps/.
 * playwright-bdd erzeugt daraus Playwright-Tests (.features-gen). Berichte:
 *   reports/cucumber.json  → Testmanagement (Zuordnung über Tags @MOQLI-T…)
 *   reports/junit.xml      → CI
 *   reports/html           → npx playwright show-report reports/html
 */
import { defineConfig, devices } from "@playwright/test";
import { cucumberReporter, defineBddConfig } from "playwright-bdd";
import { BASE_URL, AUTH_FILE, PORT } from "./support/konto.ts";

/*
 * Teilläufe (z. B. parallel arbeitende Sitzungen mit eigenem E2E_PORT):
 *   E2E_FEATURES  Glob der Feature-Dateien (Standard: alle)
 *   E2E_STEPS     zusätzliche Schrittdateien, Komma-getrennt (Standard: alle in steps/)
 * Erzeugte Tests und Berichte liegen je Port getrennt, damit Läufe sich nicht gegenseitig überschreiben.
 */
const standardPort = PORT === "4810";
const reports = standardPort ? "reports" : `reports/${PORT}`;
const steps = process.env["E2E_STEPS"]
  ? ["steps/fixtures.ts", "steps/allgemein.steps.ts", ...process.env["E2E_STEPS"].split(",").map((s) => s.trim())]
  : ["steps/**/*.ts"];

const testDir = defineBddConfig({
  features: process.env["E2E_FEATURES"] ?? "features/**/*.feature",
  steps,
  language: "de",
  featuresRoot: "features",
  outputDir: `.features-gen/${PORT}`,
});

export default defineConfig({
  testDir,
  outputDir: `${reports}/artefakte`,
  fullyParallel: true,
  workers: process.env["CI"] ? 2 : 4,
  retries: process.env["CI"] ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  globalSetup: "./support/global-setup.ts",
  reporter: [
    ["list"],
    cucumberReporter("json", { outputFile: `${reports}/cucumber.json` }),
    ["junit", { outputFile: `${reports}/junit.xml` }],
    ["html", { outputFolder: `${reports}/html`, open: "never" }],
  ],
  use: {
    baseURL: BASE_URL,
    storageState: AUTH_FILE,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    viewport: { width: 1600, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [{
    name: "chromium",
    use: {
      ...devices["Desktop Chrome"], viewport: { width: 1600, height: 900 },
      // E2E_GPU=1: neuer Headless-Modus mit Grafikkarte statt Software-WebGL (SwiftShader). Für Leistungsmessungen der
      // Zeichenfläche – mit SwiftShader blockiert jedes Zeichnen großer Seiten den Hauptthread beim „Commit“ (docs/19, 1.2/1.5).
      ...(process.env["E2E_GPU"] === "1" ? { channel: "chromium", launchOptions: { args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=metal"] } } : {}),
    },
  }],
  webServer: {
    command: "node e2e/support/server.mjs",
    cwd: "..",
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: !process.env["CI"],
    timeout: 300_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
