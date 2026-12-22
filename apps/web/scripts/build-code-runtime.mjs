// Baut die Laufzeit der Code-Ebenen (React + sucrase) als einzelnes Skript nach public/code-runtime.js
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("..", import.meta.url));
await build({
  entryPoints: [`${dir}src/code-runtime/main.tsx`], bundle: true, format: "iife", minify: true, target: "es2020",
  outfile: `${dir}public/code-runtime.js`, define: { "process.env.NODE_ENV": '"production"' }, jsx: "automatic", logLevel: "warning",
});
