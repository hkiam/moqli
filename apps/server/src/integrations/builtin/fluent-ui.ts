/**
 * Fluent UI 2 als Code-Ziel: React mit @fluentui/react-components (v9). Instanzen aus dem Fluent-2-Kit werden zu
 * Fluent-Komponenten, Variablen mit passendem Namen zu tokens.*, Texte mit Schlüssel laufen über t().
 * Komponenten mit Code-Link (eigene Bausteine, auch aus Bibliotheken) werden importiert statt ausgeschrieben.
 */
import type { IntegrationPlugin } from "../types.ts";

export const fluentUi: IntegrationPlugin = {
  api: 1, id: "fluent-ui", name: "Fluent UI 2", category: "export",
  description: "Code für Microsoft Fluent UI 2 (React, @fluentui/react-components): Komponenten aus dem Fluent-2-Kit mit Props aus den Varianten, Layout mit makeStyles und Fluent-Tokens, Texte über i18n-Schlüssel; verknüpfte eigene Komponenten werden importiert.",
  codeExport: {
    label: "Fluent UI", language: "tsx",
    options: [{ key: "i18n", label: "Texte", default: "keys", values: [{ value: "keys", label: "i18n-Schlüssel" }, { value: "off", label: "Literale" }] }],
    snippet(input, io) {
      const r = io.generateFluent(input.document, input.tree, { notes: input.notes, codeLinks: input.codeLinks, i18n: input.options["i18n"] === "off" ? "off" : "keys", ...(input.componentName ? { componentName: input.componentName } : {}) });
      return { code: r.tsx, warnings: r.warnings };
    },
    project(input, io) {
      const p = io.buildFluentProject(input.document, { pageId: input.pageId, name: input.name, codeLinks: input.codeLinks, i18n: input.options["i18n"] === "off" ? "off" : "keys", ...(input.start ? { start: input.start } : {}) });
      return { files: p.files, warnings: p.warnings };
    },
  },
};
