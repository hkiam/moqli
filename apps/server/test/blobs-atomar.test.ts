import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { FsBlobStore } from "../src/blobs.ts";

const dirs: string[] = [];
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }); });

describe("FsBlobStore schreibt atomar", () => {
  it("gleichzeitige Leser sehen nie ein halb geschriebenes Objekt", async () => {
    const root = await mkdtemp(join(tmpdir(), "moqli-blobs-")); dirs.push(root);
    const store = new FsBlobStore(root);
    const big = (n: number) => gzipSync(Buffer.from(JSON.stringify({ n, data: "x".repeat(4_000_000) })));
    await store.put("files/a/manifest.json.gz", big(0));
    let fehler = 0, gelesen = 0, schreiben = true;
    const writer = (async () => { for (let i = 1; i <= 15; i++) await store.put("files/a/manifest.json.gz", big(i)); schreiben = false; })();
    const reader = (async () => {
      while (schreiben) {
        const b = await store.get("files/a/manifest.json.gz");
        try { JSON.parse(gunzipSync(b!).toString()); gelesen++; } catch { fehler++; }
      }
    })();
    await Promise.all([writer, reader]);
    expect(fehler).toBe(0);
    expect(gelesen).toBeGreaterThan(0);
    const keys: string[] = []; for await (const k of store.list("files")) keys.push(k);
    expect(keys).toEqual(["files/a/manifest.json.gz"]);
    expect((await readdir(join(root, "files/a"))).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });
});
