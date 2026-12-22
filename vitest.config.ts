import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["packages/*/test/**/*.test.ts", "tools/*/test/**/*.test.ts", "apps/server/test/**/*.test.ts", "apps/web/test/**/*.test.ts", "apps/vscode/test/**/*.test.ts", "apps/figma-plugin/test/**/*.test.ts"], testTimeout: 60_000 } });
