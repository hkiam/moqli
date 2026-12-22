/**
 * Messung (Strang AF): Formatwechsel eines seitenweisen Live-Stands im Hintergrund statt beim ersten Bearbeiten.
 * Legt den Live-Stand im bisherigen Knotenformat an (wie vor dem Deploy), entlädt ihn und misst dann
 *   a) ohne Vorbereitung: erstes `live/info` (stellt beim Öffnen um),
 *   b) mit Prüfung nach dem Start (`sweepFormats`): Dauer im Hintergrund, Blockaden, danach erstes `live/info`.
 *
 *   node --max-old-space-size=8192 --import tsx tools/bigfile/formatwechsel-messung.ts [knoten]
 */
import { multipartBody, setup, testApp } from "../../apps/server/test/helpers.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { livePrepare } from "../../apps/server/src/livedoc.ts";
import { generateBigfile, moqliFile } from "./generate.ts";

const N = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 100_000);
const t = await testApp({ memory: { ...loadConfig({}).memory, pageDocs: "auto" } }, { isolateImports: true });
const ctx = await setup(t.app);
const c = ctx.owner;
const body = multipartBody("f.moqli", moqliFile(generateBigfile({ nodes: N, seed: 1, name: "F" })));
const up = await t.app.inject({ method: "POST", url: `/api/projects/${ctx.projectId}/files`, payload: body.payload, headers: { ...body.headers, cookie: c.cookie } });
const fileId = (JSON.parse(up.body) as { id: string }[])[0]!.id;
await c.get(`/api/files/${fileId}/live/info`);
const old = async () => { await t.services.live.convertFormat(fileId, false); await t.services.live.unload(fileId); };
const info = async () => { const t0 = performance.now(); const r = await c.get(`/api/files/${fileId}/live/info`); return `${r.statusCode} in ${Math.round(performance.now() - t0)} ms`; };

await old();
console.log("a) ohne Vorbereitung: erstes live/info", await info());

await old();
let last = performance.now(); const blocks: number[] = [];
const iv = setInterval(() => { const n = performance.now(); if (n - last > 150) blocks.push(Math.round(n - last)); last = n; }, 20);
Object.assign(livePrepare, { on: true, delayMs: 0, checkPauseMs: 0 });
const s0 = performance.now();
const n = await t.services.live.sweepFormats();
clearInterval(iv);
console.log(`b) Prüfung nach dem Start: ${n} umgestellt in ${Math.round(performance.now() - s0)} ms, Blockaden ${JSON.stringify(blocks)}`);
console.log("   danach erstes live/info", await info());
await t.app.close(); process.exit(0);
