/**
 * Einfache, eigene Icons im 24er-Raster als gefüllte SVG-Pfade (gerade/ungerade Füllregel: innere Teilpfade sind
 * Löcher). Für Vorlagen und UI-Kits; lassen sich wie jede Vektorebene bearbeiten oder durch eigene ersetzen.
 */
const star = (() => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 4.2 : 10;
    pts.push(`${(12 + r * Math.cos(a)).toFixed(2)} ${(12.6 + r * Math.sin(a)).toFixed(2)}`);
  }
  return `M${pts.join("L")}Z`;
})();

export const ICONS = {
  home: "M12 3 2 11.5h3V21h5.5v-6h3v6H19v-9.5h3Z",
  search: "M10 3a7 7 0 1 0 4.2 12.6l5.1 5.1 1.4-1.4-5.1-5.1A7 7 0 0 0 10 3Zm0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z",
  person: "M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.2-8 5v2h16v-2c0-2.8-3.6-5-8-5Z",
  settings: "M3 6h8v2H3Zm12 0h6v2h-6ZM11 4h4v6h-4ZM3 16h4v2H3Zm8 0h10v2H11ZM7 14h4v6H7Z",
  plus: "M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7Z",
  back: "M15.4 4.6 8 12l7.4 7.4-1.4 1.4L5.2 12 14 3.2Z",
  chevron: "M8.6 4.6 16 12l-7.4 7.4 1.4 1.4 8.8-8.8L10 3.2Z",
  arrowBack: "M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20Z",
  close: "M5.6 4.2 12 10.6l6.4-6.4 1.4 1.4-6.4 6.4 6.4 6.4-1.4 1.4-6.4-6.4-6.4 6.4-1.4-1.4 6.4-6.4-6.4-6.4Z",
  check: "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4Z",
  menu: "M3 6h18v2H3Zm0 5h18v2H3Zm0 5h18v2H3Z",
  heart: "M12 21s-7.5-4.6-9.5-9.2C1.2 8.6 3.2 5 6.6 5c2 0 3.8 1.1 5.4 3 1.6-1.9 3.4-3 5.4-3 3.4 0 5.4 3.6 4.1 6.8C19.5 16.4 12 21 12 21Z",
  bell: "M12 22a2.5 2.5 0 0 0 2.5-2.5h-5A2.5 2.5 0 0 0 12 22Zm7-6v-5a7 7 0 0 0-5.5-6.8v-.7a1.5 1.5 0 0 0-3 0v.7A7 7 0 0 0 5 11v5l-2 2v.5h18V18Z",
  star,
  grid: "M3 3h8v8H3Zm10 0h8v8h-8ZM3 13h8v8H3Zm10 0h8v8h-8Z",
  list: "M3 5h2v2H3Zm4 0h14v2H7ZM3 11h2v2H3Zm4 0h14v2H7ZM3 17h2v2H3Zm4 0h14v2H7Z",
  calendar: "M7 2h2v2h6V2h2v2h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2Zm-2 8v10h14V10Z",
  chat: "M7 3h11a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H9l-5 4V6a3 3 0 0 1 3-3Z",
  more: "M5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
  chart: "M4 20V10h3v10Zm6 0V4h3v16Zm6 0v-7h3v7Z",
  folder: "M3 5a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z",
  mail: "M3 5h18v14H3Zm2 2.5V17h14V7.5l-7 5Z",
  moon: "M14 3a9 9 0 1 0 7 13.5A7.5 7.5 0 0 1 14 3Z",
  lock: "M7 10V7a5 5 0 0 1 10 0v3h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Zm2 0h6V7a3 3 0 0 0-6 0Z",
  edit: "M4 17.2V20h2.8L17.6 9.2l-2.8-2.8ZM19.7 7.1a1 1 0 0 0 0-1.4l-1.4-1.4a1 1 0 0 0-1.4 0l-1.1 1.1 2.8 2.8Z",
  trash: "M9 3h6l1 2h4v2H4V5h4Zm-3 6h12l-1 12H7Z",
  filter: "M3 5h18l-7 8v6l-4 2v-8Z",
  sparkle: "M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2Z",
  inbox: "M4 4h16l2 9v7H2v-7Zm1.6 2-1.4 7H9a3 3 0 0 0 6 0h4.8l-1.4-7Z",
  flag: "M5 3h2v18H5Zm3 1h11l-2.5 4L19 12H8Z",
  /** Pfeil eines Popovers (füllt die Box; in halber Höhe verwenden) */
  caret: "M0 24 12 0 24 24Z",
} as const;

export type IconName = keyof typeof ICONS;
