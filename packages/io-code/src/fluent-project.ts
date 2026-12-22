/**
 * Seite als lauffähiges Fluent-UI-2-Projekt (Vite, React, @fluentui/react-components): jeder oberste Frame wird ein
 * Bildschirm (generateFluent, fließende Breite), Klick-Interaktionen werden zu Navigation (Hash-Router mit Verlauf),
 * Texte mit Schlüssel kommen über react-i18next aus src/locales/<sprache>.json (Quelltexte und Übersetzungen der
 * Datei), Variablen ohne Fluent-Token als src/tokens.css. Mit Manifest und Service Worker als installierbare PWA.
 */
import { buildChildIndex, childrenOf, pageLayers, resolveTree, type MoqliDocument, type Node, type NodeId, type PrototypeAction } from "@moqli/model";
import { generateFluent, type FluentOptions } from "./fluent.ts";
import { componentIdent } from "./index.ts";
import { findAppIcon } from "./react-project.ts";
import { exportTokens } from "./tokens.ts";

export interface FluentProjectOptions {
  pageId: NodeId;
  /** Projektname (package.json, Titel) */
  name?: string;
  /** Bildschirm zum Start; sonst der erste Startpunkt eines Ablaufs, sonst der erste Frame */
  start?: NodeId;
  codeLinks?: FluentOptions["codeLinks"];
  /** Texte über i18n-Schlüssel (Standard) oder als Literale */
  i18n?: "keys" | "off";
}

export interface FluentProject {
  files: Record<string, string>;
  screens: { id: NodeId; name: string; component: string; path: string }[];
  start: NodeId;
  /** verknüpfte eigene Komponenten (Name → Modulpfad) – Pakete im Projekt ergänzen */
  linked: Record<string, string | null>;
  warnings: string[];
}

/** Versionen mindestens zwei Wochen alt */
const VERSIONS = {
  fluent: "^9.75.0", icons: "^2.0.345", i18next: "^26.6.0", reactI18next: "^17.1.10",
  react: "^19.3.1", reactDom: "^19.3.1", types: "^19.3.0", vite: "^8.3.5", pluginReact: "^6.2.1", typescript: "^5.9.3",
};

const fold = (s: string) => s.replace(/[ÄÖÜäöüß]/g, (c) => ({ Ä: "Ae", Ö: "Oe", Ü: "Ue", ä: "ae", ö: "oe", ü: "ue", ß: "ss" })[c]!).normalize("NFKD").replace(/[̀-ͯ]/g, "");
const slug = (s: string) => fold(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "app";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const TRIGGERS = new Set(["click", "press"]);
/** mehr Frames sind Arbeitsflächen, keine Anwendung */
const MAX_SCREENS = 200;

export function buildFluentProject(doc: MoqliDocument, opts: FluentProjectOptions): FluentProject {
  const page = doc.nodes[opts.pageId];
  if (!page || page.type !== "page") throw new Error("Seite nicht gefunden");
  const index = buildChildIndex(doc);
  const iconId = findAppIcon(doc)?.id;
  // Bildschirme: oberste Frames und Frames in Sections (Sections gliedern nur, auch verschachtelt)
  const container = (n: Node | undefined) => n?.type === "page" || n?.type === "section";
  const isScreen = (n: Node | undefined): n is Node => !!n && n.visible && n.id !== iconId && (n.type === "frame" || n.type === "instance") && container(doc.nodes[n.parentId ?? ""]);
  const frames = pageLayers(doc, page.id, index).filter(isScreen);
  if (!frames.length) throw new Error("Die Seite hat keine Frames");
  if (frames.length > MAX_SCREENS) throw new Error(`Die Seite hat ${frames.length} Frames – ein Projekt fasst höchstens ${MAX_SCREENS} Bildschirme. Die Bildschirme der Anwendung auf eine eigene Seite legen.`);
  const warnings: string[] = [];
  const files: Record<string, string> = {};
  // Abläufe über Seiten hinweg: Ziele von Navigation und Overlays auf anderen Seiten kommen als Bildschirme mit
  const pageOf = (id: NodeId) => { let n = doc.nodes[id]; while (n && n.type !== "page") n = n.parentId ? doc.nodes[n.parentId] : undefined; return n; };
  const have = new Set(frames.map((f) => f.id));
  const extra: string[] = [];
  const walk = (id: NodeId) => {
    for (const c of childrenOf(doc, id, index)) {
      for (const i of c.prototype?.interactions ?? []) for (const a of i.actions) {
        const t = a.target ? doc.nodes[a.target] : undefined;
        if ((a.type === "navigate" || a.type === "overlay" || a.type === "swap-overlay") && isScreen(t) && !have.has(t.id) && have.size < MAX_SCREENS) {
          have.add(t.id); frames.push(t); extra.push(`${t.name} (${pageOf(t.id)?.name ?? "?"})`); walk(t.id);
        }
      }
      walk(c.id);
    }
  };
  for (const f of [...frames]) walk(f.id);
  if (extra.length) warnings.push(`Aus anderen Seiten übernommen (Ziel einer Navigation): ${extra.slice(0, 6).join(", ")}${extra.length > 6 ? " …" : ""}`);

  // Bildschirme mit eindeutigen Namen und Pfaden
  const used = new Set<string>(), paths = new Set<string>();
  const uniq = (set: Set<string>, base: string) => { let v = base; for (let i = 2; set.has(v); i++) v = `${base}${i}`; set.add(v); return v; };
  const screens = frames.map((f) => {
    const base = componentIdent(f.name) || "Screen";
    return { id: f.id, name: f.name, component: uniq(used, /^[A-Z]/.test(base) ? base : `Screen${base}`), path: uniq(paths, slug(f.name)) };
  });
  const pathOf = new Map(screens.map((s) => [s.id, s.path]));
  const flows = frames.filter((f) => f.prototype?.start).map((f) => f.id);
  const start = opts.start && pathOf.has(opts.start) ? opts.start : flows[0] ?? screens[0]!.id;

  // Klick-Interaktionen → Navigation
  const skipped = new Set<string>();
  const actionOf = (a: PrototypeAction): string | undefined => {
    if ((a.type === "navigate" || a.type === "overlay" || a.type === "swap-overlay") && a.target) {
      const p = pathOf.get(a.target);
      if (!p) { skipped.add(`Ziel „${doc.nodes[a.target]?.name ?? a.target}“ liegt nicht auf der Seite`); return undefined; }
      if (a.type !== "navigate") skipped.add("Overlays öffnen als eigener Bildschirm");
      return `nav.go(${JSON.stringify(p)})`;
    }
    if (a.type === "back" || a.type === "close") return "nav.back()";
    if (a.type === "url" && a.url) return `window.open(${JSON.stringify(a.url)}, "_blank", "noopener")`;
    if (a.type !== "conditional") skipped.add(`Aktion „${a.type}“ ist im Fluent-Projekt nicht umgesetzt`);
    return undefined;
  };
  const actions: FluentOptions["actions"] = {
    onClick(n: Node) {
      const calls = (n.prototype?.interactions ?? []).filter((i) => TRIGGERS.has(i.trigger)).flatMap((i) => i.actions.map(actionOf)).filter((x): x is string => !!x);
      return calls.length ? calls.join("; ") : undefined;
    },
    imports: [`import { useNav } from "../nav";`],
    hooks: ["const nav = useNav();"],
  };

  const i18n = opts.i18n ?? "keys";
  const linked: Record<string, string | null> = {};
  const custom = new Set<string>();
  let usesT = false;
  for (const s of screens) {
    const tree = resolveTree(doc, s.id, { includeBoundHidden: true });
    if (!tree) continue;
    const r = generateFluent(doc, tree, { componentName: s.component, root: "fluid", actions, i18n, ...(opts.codeLinks ? { codeLinks: opts.codeLinks } : {}) });
    files[`src/screens/${s.component}.tsx`] = r.tsx;
    Object.assign(linked, r.linked);
    for (const c of r.customTokens) custom.add(c);
    if (r.tsx.includes("useTranslation")) usesT = true;
    warnings.push(...r.warnings.filter((w) => !w.includes("Variablen ohne Fluent-Token")).map((w) => `${s.name}: ${w}`));
  }
  warnings.push(...skipped);
  if (custom.size) warnings.push(`${custom.size} Variablen ohne Fluent-Token stehen in src/tokens.css`);
  const missing = Object.entries(linked).filter(([, p]) => !p).map(([c]) => c);
  if (missing.length) warnings.push(`Code-Link ohne Pfad: ${missing.join(", ")} (Import unter ./components/ angenommen)`);

  const title = opts.name ?? `${doc.name} – ${page.name}`;
  const pkg = slug(title);
  const startNode = doc.nodes[start];
  const bg = startNode?.fills.find((f) => f.type === "solid" && f.visible !== false);
  const theme = bg && bg.type === "solid" ? `#${[bg.color.r, bg.color.g, bg.color.b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("")}` : "#ffffff";

  // Sprachen: Quelltexte der Schlüssel aus dem Entwurf, Übersetzungen der Datei
  const langs = Object.values(doc.languages ?? {});
  const source = langs.find((l) => l.source)?.code ?? "de";
  const locales: Record<string, Record<string, string>> = { [source]: {} };
  if (usesT) {
    for (const n of Object.values(doc.nodes)) if (n.text?.key) locales[source]![n.text.key] ??= n.text.characters;
    for (const [key, byLang] of Object.entries(doc.translations ?? {})) {
      for (const [lang, msg] of Object.entries(byLang)) if (lang !== source || !(key in locales[source]!)) (locales[lang] ??= {})[key] = msg;
    }
    for (const [lang, msgs] of Object.entries(locales)) files[`src/locales/${lang}.json`] = `${JSON.stringify(Object.fromEntries(Object.entries(msgs).sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`;
    const codes = Object.keys(locales).sort();
    files["src/i18n.ts"] = [
      `import i18n from "i18next";`,
      `import { initReactI18next } from "react-i18next";`,
      ...codes.map((c) => `import ${componentIdent(`lang ${c}`)} from "./locales/${c}.json";`),
      "",
      `const resources = { ${codes.map((c) => `${JSON.stringify(c)}: { translation: ${componentIdent(`lang ${c}`)} }`).join(", ")} };`,
      `const wanted = navigator.language.split("-")[0] ?? ${JSON.stringify(source)};`,
      "",
      `// Schlüssel enthalten Punkte (login.title) – keine Verschachtelung`,
      `void i18n.use(initReactI18next).init({ resources, lng: wanted in resources ? wanted : ${JSON.stringify(source)}, fallbackLng: ${JSON.stringify(source)}, keySeparator: false, interpolation: { escapeValue: false } });`,
      "",
      `export default i18n;`,
      "",
    ].join("\n");
  }
  if (custom.size) files["src/tokens.css"] = exportTokens(doc, "css").text;

  files["src/nav.tsx"] = `import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

/** Navigation zwischen den Bildschirmen über den Hash (#/pfad), Zurück über den Browser-Verlauf */
interface Nav { path: string; go(path: string): void; back(): void }
const Ctx = createContext<Nav>({ path: "", go: () => {}, back: () => {} });
const current = (start: string) => window.location.hash.replace(/^#\\/?/, "") || start;

export function NavProvider({ start, children }: { start: string; children: ReactNode }) {
  const [path, setPath] = useState(() => current(start));
  useEffect(() => {
    const on = () => setPath(current(start));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, [start]);
  const go = useCallback((p: string) => { window.location.hash = \`/\${p}\`; window.scrollTo(0, 0); }, []);
  const back = useCallback(() => { if (window.history.length > 1) window.history.back(); else go(start); }, [go, start]);
  return <Ctx.Provider value={{ path, go, back }}>{children}</Ctx.Provider>;
}

export const useNav = () => useContext(Ctx);
`;
  files["src/App.tsx"] = [
    `import { FluentProvider, webDarkTheme, webLightTheme } from "@fluentui/react-components";`,
    `import { useEffect, useState, type ComponentType } from "react";`,
    `import { NavProvider, useNav } from "./nav";`,
    ...screens.map((s) => `import { ${s.component} } from "./screens/${s.component}";`),
    "",
    `const SCREENS: Record<string, ComponentType> = {`,
    ...screens.map((s) => `  ${JSON.stringify(s.path)}: ${s.component},`),
    `};`,
    `const START = ${JSON.stringify(pathOf.get(start))};`,
    "",
    `function Screen() {`,
    `  const { path } = useNav();`,
    `  const View = SCREENS[path] ?? SCREENS[START]!;`,
    `  return <View />;`,
    `}`,
    "",
    `/** Hell/Dunkel folgt dem System */`,
    `function useDark() {`,
    `  const q = "(prefers-color-scheme: dark)";`,
    `  const [dark, setDark] = useState(() => window.matchMedia(q).matches);`,
    `  useEffect(() => { const m = window.matchMedia(q); const on = () => setDark(m.matches); m.addEventListener("change", on); return () => m.removeEventListener("change", on); }, []);`,
    `  return dark;`,
    `}`,
    "",
    `export function App() {`,
    `  return (`,
    `    <FluentProvider theme={useDark() ? webDarkTheme : webLightTheme}>`,
    `      <NavProvider start={START}><Screen /></NavProvider>`,
    `    </FluentProvider>`,
    `  );`,
    `}`,
    "",
  ].join("\n");
  files["src/main.tsx"] = [
    `import { StrictMode } from "react";`,
    `import { createRoot } from "react-dom/client";`,
    `import { App } from "./App";`,
    ...(usesT ? [`import "./i18n";`] : []),
    ...(custom.size ? [`import "./tokens.css";`] : []),
    `import "./main.css";`,
    "",
    `createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);`,
    "",
    `// installierbar und offline nutzbar (nur im gebauten Stand)`,
    `if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("./sw.js");`,
    "",
  ].join("\n");
  files["src/main.css"] = "html, body, #root { margin: 0; min-height: 100%; }\n";
  files["index.html"] = `<!doctype html>
<html lang="${esc(source)}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="theme-color" content="${theme}" />
    <link rel="manifest" href="./manifest.webmanifest" />
    <title>${esc(title)}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`;
  files["public/manifest.webmanifest"] = `${JSON.stringify({ name: title, short_name: page.name.slice(0, 12) || "App", start_url: ".", scope: ".", display: "standalone", background_color: theme, theme_color: theme, lang: source }, null, 2)}\n`;
  files["public/sw.js"] = `// App-Shell zwischenspeichern: erst Netz, ohne Netz aus dem Speicher
const CACHE = "${pkg}-v1";
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["./", "./index.html"]))); });
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))));
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); void caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request).then((r) => r ?? caches.match("./index.html"))));
});
`;
  files["package.json"] = `${JSON.stringify({
    name: pkg, private: true, version: "0.1.0", type: "module",
    scripts: { dev: "vite", build: "tsc --noEmit && vite build", preview: "vite preview" },
    dependencies: {
      "@fluentui/react-components": VERSIONS.fluent, "@fluentui/react-icons": VERSIONS.icons, react: VERSIONS.react, "react-dom": VERSIONS.reactDom,
      ...(usesT ? { i18next: VERSIONS.i18next, "react-i18next": VERSIONS.reactI18next } : {}),
    },
    devDependencies: { "@types/react": VERSIONS.types, "@types/react-dom": VERSIONS.types, "@vitejs/plugin-react": VERSIONS.pluginReact, typescript: VERSIONS.typescript, vite: VERSIONS.vite },
  }, null, 2)}\n`;
  files["vite.config.ts"] = `import { defineConfig } from "vite";\nimport react from "@vitejs/plugin-react";\n\nexport default defineConfig({ base: "./", plugins: [react()] });\n`;
  files["tsconfig.json"] = `${JSON.stringify({
    compilerOptions: {
      target: "ES2022", lib: ["ES2022", "DOM", "DOM.Iterable"], module: "ESNext", moduleResolution: "bundler", jsx: "react-jsx",
      strict: true, resolveJsonModule: true, isolatedModules: true, noEmit: true, skipLibCheck: true, types: ["vite/client"],
    },
    include: ["src"],
  }, null, 2)}\n`;
  files[".gitignore"] = "node_modules/\ndist/\n";
  const linkedList = Object.entries(linked);
  files["README.md"] = [
    `# ${title}`,
    "",
    `Fluent-UI-2-Anwendung aus Moqli: Seite „${page.name}“ mit ${screens.length} Bildschirm${screens.length === 1 ? "" : "en"}, Start „${doc.nodes[start]?.name ?? ""}“.`,
    "",
    "```bash",
    "npm install",
    "npm run dev",
    "```",
    "",
    "## Aufbau",
    "",
    "- `src/screens/` – je Frame ein Bildschirm (Fluent-Komponenten aus dem Kit, Layout mit `makeStyles` und Fluent-Tokens)",
    "- `src/nav.tsx` – Navigation über den Hash (`#/pfad`), aus den Klick-Interaktionen des Prototyps",
    ...(usesT ? [`- \`src/locales/\` – Texte je Sprache (${Object.keys(locales).sort().join(", ")}), Schlüssel aus Moqli`] : []),
    ...(custom.size ? ["- `src/tokens.css` – Variablen ohne Fluent-Entsprechung als CSS-Variablen"] : []),
    "- `public/manifest.webmanifest`, `public/sw.js` – installierbar als PWA (Service Worker nur im gebauten Stand)",
    "",
    "## Bildschirme",
    "",
    ...screens.map((s) => `- \`#/${s.path}\` – ${s.name}`),
    ...(linkedList.length ? ["", "## Eigene Komponenten", "", "Diese Komponenten sind in Moqli mit Code verknüpft und werden importiert – Paket bzw. Pfad im Projekt bereitstellen:", "", ...linkedList.map(([c, p]) => `- \`${c}\` aus \`${p ?? `./components/${c}`}\``)] : []),
    ...(warnings.length ? ["", "## Hinweise", "", ...[...new Set(warnings)].map((w) => `- ${w}`)] : []),
    "",
  ].join("\n");
  return { files, screens, start, linked, warnings: [...new Set(warnings)] };
}
