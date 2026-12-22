/**
 * Server-Messung an einer synthetischen großen Datei (≈100 000 Knoten, in-memory-Datenbank):
 *   npx tsx apps/server/test/perf/bench.ts [knoten] [clients]
 * Misst: Dokument laden, Live-Sync für neue Clients (Bearbeiten beginnen), Live-Dokument für lesende Anfragen.
 */
import { performance } from "node:perf_hooks";
import { encodeUpdate, setNodeFields, Y } from "@moqli/model";
import { bigDocument } from "../../../../packages/model/test/perf/bigdoc.ts";
import { loadLiveDocument } from "../../src/livedocument.ts";
import { setup, testApp } from "../helpers.ts";

const n = Number(process.argv[2] ?? 100_000), clients = Number(process.argv[3] ?? 10);
const t = await testApp();
const ctx = await setup(t.app);
const meta = await t.services.docs.createBlank(ctx.projectId, ctx.ownerId, "Groß");
const { doc, ids } = bigDocument({ target: n });
await t.services.docs.saveDocumentVersion(meta.id, ctx.ownerId, doc, "Seed");
const time = async (label: string, fn: () => Promise<unknown>) => {
  const t0 = performance.now(); await fn();
  console.log(`${label.padEnd(60)} ${(performance.now() - t0).toFixed(0).padStart(7)} ms`);
};
const get = (url: string) => t.app.inject({ method: "GET", url, headers: { cookie: ctx.owner.cookie } });
const empty = encodeURIComponent(encodeUpdate(Y.encodeStateVector(new Y.Doc())));

await time("GET /document (erster Aufruf)", () => get(`/api/files/${meta.id}/document`));
await time("GET /document (zweiter Aufruf)", () => get(`/api/files/${meta.id}/document`));
await time("Live-Dokument öffnen (toYDoc, einmalig)", () => t.services.live.snapshot(meta.id));
await time(`GET /sync leer × ${clients} nacheinander (Bearbeiten beginnen)`, async () => { for (let i = 0; i < clients; i++) await get(`/api/files/${meta.id}/sync?sv=${empty}`); });
await time(`GET /sync leer × ${clients} gleichzeitig`, () => Promise.all(Array.from({ length: clients }, () => get(`/api/files/${meta.id}/sync?sv=${empty}`))));
// eine Änderung: Live-Stand geändert
const { ydoc } = await t.services.live.snapshot(meta.id);
await t.services.live.change({ user: null, via: "test" } as never, meta.id, (y) => setNodeFields(y, ids.screens[0]!, { name: "geändert" }));
void ydoc;
await time("GET /sync leer nach Änderung (neu kodieren)", () => get(`/api/files/${meta.id}/sync?sv=${empty}`));
await time(`loadLiveDocument × ${clients} (lesende Anfragen)`, async () => { for (let i = 0; i < clients; i++) await loadLiveDocument(t.services.docs, t.services.live, meta.id); });
for (let i = 0; i < 3; i++) await time(`loadLiveDocument einzeln ${i}`, () => loadLiveDocument(t.services.docs, t.services.live, meta.id));
for (let i = 0; i < 3; i++) await time(`GET /sync leer einzeln ${i}`, () => get(`/api/files/${meta.id}/sync?sv=${empty}`));
await time(`loadCurrent × ${clients}`, async () => { for (let i = 0; i < clients; i++) await t.services.docs.loadCurrent(meta.id, t.services.live); });
await time(`GET render.png Bildschirm × ${clients}`, async () => { for (let i = 0; i < clients; i++) await get(`/api/files/${meta.id}/render.png?node=${ids.screens[i % ids.screens.length]}&scale=0.25`); });
await t.close();
