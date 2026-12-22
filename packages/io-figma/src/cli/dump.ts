/**
 * moqli fig:dump <datei.fig> [ausgabeordner]
 * Schreibt: schema.kiwi, message.json (roh, gekürzt), document.json (Moqli), import-report.json
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { decodeFig, schemaToText } from "../decode.ts";
import { importDecoded } from "../import.ts";

const [input, outArg] = process.argv.slice(2);
if (!input) { console.error("Aufruf: fig:dump <datei.fig> [ausgabeordner]"); process.exit(1); }
const out = outArg ?? join("out", basename(input, ".fig"));
mkdirSync(out, { recursive: true });

const t0 = performance.now();
const decoded = decodeFig(readFileSync(input));
const tDecode = performance.now() - t0;
const { document, report } = importDecoded(decoded, t0);

const bytesReplacer = (_k: string, v: unknown) => (v instanceof Uint8Array ? `<${v.length} bytes>` : typeof v === "bigint" ? v.toString() : v);
writeFileSync(join(out, "schema.kiwi"), schemaToText(decoded.schema));
writeFileSync(join(out, "message.json"), JSON.stringify({ ...decoded.message, blobs: `<${decoded.message.blobs?.length ?? 0} blobs>` }, bytesReplacer));
writeFileSync(join(out, "document.json"), JSON.stringify(document));
writeFileSync(join(out, "import-report.json"), JSON.stringify(report, null, 2));

console.log(`Dekodiert in ${Math.round(tDecode)} ms, Import gesamt ${report.durationMs} ms`);
console.log(`${report.nodeCount} Knoten, ${report.pages.length} Seiten, ${report.variables} Variablen, ${Object.keys(document.paths).length} Pfade`);
console.log(`Typen: ${Object.entries(report.nodesByType).map(([k, v]) => `${k}=${v}`).join(" ")}`);
console.log(`Schriften: ${report.fonts.map((f) => `${f.family} ${f.style} (${f.uses})`).join(", ")}`);
console.log(`Bilder: ${report.images.referenced} Verweise, ${report.images.missing.length} fehlen; externe Komponenten: ${report.externalComponents.length}`);
console.log(`Warnungen: ${report.warnings.length}${report.warnings.length ? " – " + report.warnings.slice(0, 5).join("; ") : ""}`);
console.log(`Ausgabe: ${out}`);
