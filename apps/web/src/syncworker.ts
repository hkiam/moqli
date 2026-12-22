/**
 * Worker zum Anhängen großer Seiten-Docs (docs/19 „Stand Strang AA“): holt den vollen Stand eines Docs
 * (`GET /sync/:docId`) und zerlegt das Update in Abschnitte von ≈ 1 MB (`sliceUpdate`), die der Hauptthread nacheinander
 * mit Pausen anwendet. Das Zerlegen selbst (≈ 0,2–0,4 s bei 20k Ebenen) läuft hier, abseits der Oberfläche.
 * Gegenstück: syncloader.ts.
 */
/// <reference lib="webworker" />
import { sliceUpdate } from "@moqli/model";
import type { SyncWorkerHeaders, SyncWorkerIn, SyncWorkerOut } from "./syncloader.ts";

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = (e: MessageEvent<SyncWorkerIn>) => {
  const m = e.data;
  void (async () => {
    const res = await fetch(m.url, { credentials: "same-origin", headers: m.headers });
    // Antwort-Header da: Wartezeitmessung im Hauptthread (loadwatch.ts, Strang AH)
    scope.postMessage({ id: m.id, headers: true } satisfies SyncWorkerHeaders);
    const meta = { baseVersion: Number(res.headers.get("x-moqli-base-version") ?? 0), changed: res.headers.get("x-moqli-changed") === "1" };
    if (!res.ok) { scope.postMessage({ id: m.id, status: res.status, ...meta, chunks: [] } satisfies SyncWorkerOut); return; }
    const u = new Uint8Array(await res.arrayBuffer());
    const chunks = (u.length > m.maxBytes ? sliceUpdate(u, m.maxBytes) : undefined) ?? [u];
    scope.postMessage({ id: m.id, status: res.status, ...meta, chunks } satisfies SyncWorkerOut, chunks.map((c) => c.buffer as ArrayBuffer).filter((b, i, l) => l.indexOf(b) === i));
  })().catch((err: unknown) => scope.postMessage({ id: m.id, status: 0, baseVersion: 0, changed: false, chunks: [], error: (err as Error)?.message ?? String(err) } satisfies SyncWorkerOut));
};
