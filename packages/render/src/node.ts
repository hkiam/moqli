/** CanvasKit-Initialisierung für Node (CPU-Raster). */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { CanvasKit } from "canvaskit-wasm";

const require = createRequire(import.meta.url);

let instance: Promise<CanvasKit> | undefined;
export function loadCanvasKit(): Promise<CanvasKit> {
  if (!instance) {
    const init = require("canvaskit-wasm") as (opts: { locateFile: (f: string) => string }) => Promise<CanvasKit>;
    const bin = dirname(require.resolve("canvaskit-wasm/bin/canvaskit.wasm"));
    instance = init({ locateFile: (f) => join(bin, f) });
  }
  return instance;
}
