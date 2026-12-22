/**
 * Einrichtung der frischen Instanz: erste Person (Instanz-Admin, Owner der Organisation) anlegen und die
 * Sitzung als storageState für alle Tests speichern.
 */
import { request, type FullConfig } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { ADMIN, AUTH_FILE, BASE_URL } from "./konto.ts";

export default async function globalSetup(_config: FullConfig) {
  const ctx = await request.newContext({ baseURL: BASE_URL });
  const cfg = await (await ctx.get("/api/auth/config")).json() as { setupRequired: boolean };
  if (cfg.setupRequired) {
    const r = await ctx.post("/api/auth/setup", { data: { orgName: ADMIN.org, name: ADMIN.name, email: ADMIN.email, password: ADMIN.password } });
    if (!r.ok()) throw new Error(`Einrichtung fehlgeschlagen: ${r.status()} ${await r.text()}`);
  } else {
    const r = await ctx.post("/api/auth/login", { data: { email: ADMIN.email, password: ADMIN.password } });
    if (!r.ok()) throw new Error(`Anmeldung fehlgeschlagen: ${r.status()} ${await r.text()}`);
  }
  mkdirSync(dirname(AUTH_FILE), { recursive: true });
  await ctx.storageState({ path: AUTH_FILE });
  await ctx.dispose();
}
