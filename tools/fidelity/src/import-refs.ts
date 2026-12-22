/**
 * fidelity:refs <export.moqli-refs.json> [--name <ordnername>]
 * Entpackt einen Export des Moqli-Figma-Plugins nach tools/fidelity/refs/<name>/<knoten-id>.png.
 * <name> muss dem Dateinamen der zugehörigen .fig (ohne Endung) entsprechen.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { name: { type: "string" }, out: { type: "string", default: "tools/fidelity/refs" } } });
const input = positionals[0];
if (!input) { console.error("Aufruf: fidelity:refs <export.json> [--name <fig-dateiname>]"); process.exit(1); }

const data = JSON.parse(readFileSync(input, "utf8")) as { format: string; fileName: string; nodes: { id: string; name: string; png: string }[] };
if (data.format !== "moqli-figma-refs") throw new Error("Keine Moqli-Referenzdatei");
// "Save local copy" ersetzt ":" im Dateinamen durch "_"
const name = values.name ?? data.fileName.replace(/[:/\\]/g, "_");
const dir = join(values.out!, name);
mkdirSync(dir, { recursive: true });
for (const n of data.nodes) writeFileSync(join(dir, `${n.id.replace(":", "-")}.png`), Buffer.from(n.png, "base64"));
console.log(`${data.nodes.length} Referenzen nach ${dir} geschrieben`);
