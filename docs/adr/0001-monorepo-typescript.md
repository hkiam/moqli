# ADR 0001 – TypeScript-Monorepo mit npm-Workspaces

**Status:** angenommen (2026-11-16)

**Kontext:** Modell, Import, Renderer, Server und Werkzeuge teilen Typen. Auf dem Entwicklungsrechner ist kein pnpm/corepack vorhanden.

**Entscheidung:** Ein Repo, npm-Workspaces (`packages/*`, `apps/*`, `tools/*`), TypeScript strikt, Ausführung über `tsx` ohne Build-Schritt, Tests mit Vitest. Pakete exportieren direkt `src/index.ts`.

**Folgen:** Kein Build für Bibliotheken nötig. Ein Wechsel zu pnpm + Turborepo ist ohne Code-Änderung möglich, sobald Build-Caching relevant wird (spätestens mit Web-App und Server in Phase 1).
