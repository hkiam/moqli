/**
 * Messung: Welche Anfragen beim reinen Ansehen einer großen Datei öffnen den Live-Stand (und lösen beim ersten Mal das
 * Aufteilen in Seiten-Docs aus)? Je Anfrage: Dauer und ob danach ein Live-Stand geladen ist.
 *
 *   node --max-old-space-size=8192 --import tsx tools/bigfile/ansehen-messung.ts [knoten]
 */
import { multipartBody, setup, testApp } from "../../apps/server/test/helpers.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { generateBigfile, moqliFile } from "./generate.ts";

const N = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 100_000);
const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } });
const ctx = await setup(t.app);
const c = ctx.owner;
const body = multipartBody("ansehen.moqli", moqliFile(generateBigfile({ nodes: N, seed: 1, name: `Ansehen ${N}` })));
const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } });
const fileId = (JSON.parse(up.body) as { id: string }[])[0]!.id;
const loaded = () => t.services.live.stats().files.some((f) => f.fileId === fileId);
const routes = ["", "/derived", "/comments", "/comment-reads", "/design-rules", "/changesets", "/annotations", "/a11y", "/package?pages=0%3A1&packed=1",
  "/code-targets", "/people", "/index/components", "/index/libraries", "/dev", "/fonts", "/report"];
for (const r of routes) {
  await t.services.live.unload(fileId);
  const t0 = performance.now();
  const res = await c.get(`/api/files/${fileId}${r}`);
  console.log(`${(r || "/").padEnd(32)} ${String(res.statusCode).padStart(4)} ${String(Math.round(performance.now() - t0)).padStart(7)} ms  Live-Stand: ${loaded() ? "GELADEN" : "-"}`);
}
await t.app.close();
process.exit(0);
