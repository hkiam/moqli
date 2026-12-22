import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** Echte .fig-Dateien aus corpus/ und testdata/ (nicht eingecheckt). Tests dafür werden sonst übersprungen. */
export const realFigFiles = (): string[] =>
  ["corpus", "testdata"].flatMap((d) => (existsSync(d) ? readdirSync(d).filter((f) => f.endsWith(".fig")).map((f) => join(d, f)) : []));
