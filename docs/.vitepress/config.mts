import { defineConfig } from "vitepress";

const adr = [
  ["0001", "Monorepo und TypeScript", "0001-monorepo-typescript"],
  ["0002", "Renderer auf CanvasKit", "0002-renderer-canvaskit"],
  ["0003", "Viewer nutzt Figma-Geometrie", "0003-viewer-nutzt-figma-geometrie"],
  ["0004", "CRDT für gemeinsames Bearbeiten", "0004-crdt-offen"],
  ["0005", "Datenhaltung", "0005-datenhaltung"],
  ["0006", "Seitenweise Dokumente", "0006-seitenweise-dokumente"],
  ["0007", "Kompaktes Knotenformat", "0007-kompaktes-knotenformat"],
];

export default defineConfig({
  lang: "de-DE",
  title: "Moqli",
  description: "Selbst gehostetes Werkzeug für App-Design mit Figma-Import, gemeinsamem Bearbeiten, Code-Erzeugung und MCP-Schnittstelle",
  base: "/moqli/",
  cleanUrls: true,
  lastUpdated: false,
  srcExclude: ["README.md"],
  head: [["link", { rel: "icon", type: "image/png", href: "/moqli/logo.png" }]],
  themeConfig: {
    logo: "/logo.png",
    nav: [
      { text: "Einführung", link: "/einfuehrung" },
      { text: "Erste Schritte", link: "/erste-schritte" },
      { text: "KI und MCP", link: "/ki/mcp" },
      { text: "Betrieb", link: "/betrieb/" },
    ],
    sidebar: [
      { text: "Start", items: [
        { text: "Einführung", link: "/einfuehrung" },
        { text: "Erste Schritte", link: "/erste-schritte" },
      ] },
      { text: "Bedienung", items: [
        { text: "Editor", link: "/bedienung/editor" },
        { text: "Komponenten, Variablen, Bibliotheken", link: "/bedienung/komponenten" },
        { text: "Prototyp", link: "/bedienung/prototyp" },
        { text: "Prüfen", link: "/bedienung/pruefen" },
        { text: "Entwickeln und Code", link: "/bedienung/entwickeln" },
        { text: "Zusammenarbeit und Versionen", link: "/bedienung/zusammenarbeit" },
        { text: "Import und Export", link: "/bedienung/import-export" },
      ] },
      { text: "KI", items: [
        { text: "MCP-Server für Agenten", link: "/ki/mcp" },
        { text: "Assistent im Editor", link: "/ki/assistent" },
      ] },
      { text: "Erweitern", items: [
        { text: "Editor-Plugins", link: "/erweitern/editor-plugins" },
        { text: "Integrationen", link: "/erweitern/integrationen" },
      ] },
      { text: "Betrieb", items: [
        { text: "Installation und Sicherung", link: "/betrieb/" },
        { text: "Konfiguration", link: "/betrieb/konfiguration" },
        { text: "Anmeldung und SSO", link: "/betrieb/anmeldung" },
      ] },
      { text: "Technik", items: [
        { text: "Architektur", link: "/architektur/" },
        { text: "Mitentwickeln", link: "/entwicklung/" },
        { text: "Architekturentscheidungen", collapsed: true, items: adr.map(([n, t, f]) => ({ text: `${n} ${t}`, link: `/adr/${f}` })) },
      ] },
    ],
    socialLinks: [{ icon: "github", link: "https://github.com/hkiam/moqli" }],
    search: {
      provider: "local",
      options: {
        translations: {
          button: { buttonText: "Suchen", buttonAriaLabel: "Suchen" },
          modal: { noResultsText: "Keine Treffer für", resetButtonTitle: "Suche zurücksetzen", footer: { selectText: "auswählen", navigateText: "wechseln", closeText: "schließen" } },
        },
      },
    },
    outline: { label: "Auf dieser Seite", level: [2, 3] },
    docFooter: { prev: "Zurück", next: "Weiter" },
    darkModeSwitchLabel: "Darstellung",
    lightModeSwitchTitle: "Hell",
    darkModeSwitchTitle: "Dunkel",
    sidebarMenuLabel: "Menü",
    returnToTopLabel: "Nach oben",
    notFound: { title: "Seite nicht gefunden", quote: "Diese Seite gibt es nicht (mehr).", linkText: "Zur Startseite" },
    footer: { message: "Moqli – ein privates Projekt, selbst gehostet." },
  },
});
