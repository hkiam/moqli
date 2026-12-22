/**
 * Geräteprofile für Bildschirme: Größe, Safe Areas (Statusleiste, Dynamic Island/Notch/Kameraloch, Home-Indikator,
 * Android-Navigationsleiste), Bildschirmradius und Plattform. Ein oberster Rahmen mit `device` ist ein Bildschirm
 * dieses Geräts: Editor und Player zeigen Systemleisten und Safe Areas, Auto Layout kann die Safe Area als
 * Innenabstand nehmen (`safePadding`), der React-Export setzt dafür `env(safe-area-inset-*)`.
 *
 * Maße in Punkten (iOS) bzw. dp (Android) – so, wie Designs für diese Geräte üblicherweise angelegt werden.
 */
import type { AutoLayout, Node } from "./index.ts";

export type DevicePlatform = "ios" | "android" | "web" | "macos" | "windows";
export type DeviceGroup = "phone" | "tablet" | "desktop";

export interface Insets { top: number; right: number; bottom: number; left: number }

export interface DeviceProfile {
  id: string;
  name: string;
  group: DeviceGroup;
  platform: DevicePlatform;
  /** Hochformat (Desktop: Querformat) */
  width: number;
  height: number;
  /** Safe Area im Hochformat */
  safe: Insets;
  /** Safe Area im Querformat (fehlt = kein Querformat üblich) */
  landscape?: Insets;
  /** Aussparung im Bildschirm oben */
  cutout: "island" | "notch" | "punch" | "none";
  /** Eckenradius des Bildschirms */
  screenRadius: number;
  /** Höhe der Statusleiste (ohne Statusleiste: 0) */
  statusBar: number;
  /** unten: Home-Indikator (iOS, Android mit Gesten) oder Navigationsleiste mit Tasten (Android) */
  bottomBar?: "indicator" | "buttons";
}

const ins = (top: number, bottom: number, left = 0, right = left): Insets => ({ top, right, bottom, left });

export const DEVICE_PROFILES: DeviceProfile[] = [
  { id: "iphone-17", name: "iPhone 17", group: "phone", platform: "ios", width: 402, height: 874, safe: ins(62, 34), landscape: ins(0, 21, 62), cutout: "island", screenRadius: 62, statusBar: 54, bottomBar: "indicator" },
  { id: "iphone-17-pro", name: "iPhone 17 Pro", group: "phone", platform: "ios", width: 402, height: 874, safe: ins(62, 34), landscape: ins(0, 21, 62), cutout: "island", screenRadius: 62, statusBar: 54, bottomBar: "indicator" },
  { id: "iphone-17-pro-max", name: "iPhone 17 Pro Max", group: "phone", platform: "ios", width: 440, height: 956, safe: ins(62, 34), landscape: ins(0, 21, 62), cutout: "island", screenRadius: 62, statusBar: 54, bottomBar: "indicator" },
  { id: "iphone-air", name: "iPhone Air", group: "phone", platform: "ios", width: 420, height: 912, safe: ins(68, 34), landscape: ins(0, 21, 68), cutout: "island", screenRadius: 62, statusBar: 54, bottomBar: "indicator" },
  { id: "iphone-16", name: "iPhone 16", group: "phone", platform: "ios", width: 393, height: 852, safe: ins(59, 34), landscape: ins(0, 21, 59), cutout: "island", screenRadius: 55, statusBar: 54, bottomBar: "indicator" },
  { id: "iphone-16-pro", name: "iPhone 16 Pro", group: "phone", platform: "ios", width: 402, height: 874, safe: ins(62, 34), landscape: ins(0, 21, 62), cutout: "island", screenRadius: 62, statusBar: 54, bottomBar: "indicator" },
  { id: "iphone-16-pro-max", name: "iPhone 16 Pro Max", group: "phone", platform: "ios", width: 440, height: 956, safe: ins(62, 34), landscape: ins(0, 21, 62), cutout: "island", screenRadius: 62, statusBar: 54, bottomBar: "indicator" },
  { id: "iphone-13-mini", name: "iPhone 13 mini", group: "phone", platform: "ios", width: 375, height: 812, safe: ins(50, 34), landscape: ins(0, 21, 50), cutout: "notch", screenRadius: 44, statusBar: 50, bottomBar: "indicator" },
  { id: "iphone-se", name: "iPhone SE", group: "phone", platform: "ios", width: 375, height: 667, safe: ins(20, 0), landscape: ins(0, 0), cutout: "none", screenRadius: 0, statusBar: 20 },
  { id: "pixel-9", name: "Pixel 9", group: "phone", platform: "android", width: 412, height: 923, safe: ins(48, 24), landscape: ins(0, 24, 48, 0), cutout: "punch", screenRadius: 44, statusBar: 48, bottomBar: "indicator" },
  { id: "galaxy-s24", name: "Galaxy S24", group: "phone", platform: "android", width: 360, height: 780, safe: ins(40, 24), landscape: ins(0, 24, 40, 0), cutout: "punch", screenRadius: 36, statusBar: 40, bottomBar: "indicator" },
  { id: "android-compact", name: "Android kompakt", group: "phone", platform: "android", width: 360, height: 640, safe: ins(24, 48), landscape: ins(0, 0, 0, 48), cutout: "none", screenRadius: 0, statusBar: 24, bottomBar: "buttons" },
  { id: "ipad-mini", name: "iPad mini", group: "tablet", platform: "ios", width: 744, height: 1133, safe: ins(24, 20), landscape: ins(24, 20), cutout: "none", screenRadius: 21, statusBar: 24, bottomBar: "indicator" },
  { id: "ipad-air-11", name: "iPad Air 11″", group: "tablet", platform: "ios", width: 820, height: 1180, safe: ins(24, 20), landscape: ins(24, 20), cutout: "none", screenRadius: 18, statusBar: 24, bottomBar: "indicator" },
  { id: "ipad-pro-13", name: "iPad Pro 13″", group: "tablet", platform: "ios", width: 1032, height: 1376, safe: ins(24, 20), landscape: ins(24, 20), cutout: "none", screenRadius: 18, statusBar: 24, bottomBar: "indicator" },
  { id: "android-tablet", name: "Android-Tablet", group: "tablet", platform: "android", width: 800, height: 1280, safe: ins(24, 48), landscape: ins(24, 48), cutout: "none", screenRadius: 16, statusBar: 24, bottomBar: "buttons" },
  { id: "macbook-air", name: "MacBook Air 13″", group: "desktop", platform: "macos", width: 1280, height: 832, safe: ins(0, 0), cutout: "none", screenRadius: 0, statusBar: 0 },
  { id: "macbook-pro-16", name: "MacBook Pro 16″", group: "desktop", platform: "macos", width: 1728, height: 1117, safe: ins(0, 0), cutout: "none", screenRadius: 0, statusBar: 0 },
  { id: "laptop", name: "Laptop (Windows)", group: "desktop", platform: "windows", width: 1366, height: 768, safe: ins(0, 0), cutout: "none", screenRadius: 0, statusBar: 0 },
  { id: "desktop", name: "Desktop", group: "desktop", platform: "web", width: 1440, height: 1024, safe: ins(0, 0), cutout: "none", screenRadius: 0, statusBar: 0 },
  { id: "web-1920", name: "Full HD", group: "desktop", platform: "web", width: 1920, height: 1080, safe: ins(0, 0), cutout: "none", screenRadius: 0, statusBar: 0 },
];

export const DEVICE_GROUP_LABEL: Record<DeviceGroup, string> = { phone: "Telefon", tablet: "Tablet", desktop: "Laptop & Desktop" };
export const PLATFORM_LABEL: Record<DevicePlatform, string> = { ios: "iOS", android: "Android", web: "Web", macos: "macOS", windows: "Windows" };

/** Einstellung am Bildschirm-Rahmen */
export interface DeviceSetting {
  /** ID aus DEVICE_PROFILES */
  profile: string;
  landscape?: boolean;
  /** Farbe der Statusleiste: dunkle Schrift (auf hellem Grund), helle Schrift oder ausgeblendet */
  statusBar?: "dark" | "light" | "hidden";
  /** Auto Layout nimmt mindestens die Safe Area als Innenabstand (alle Seiten oder einzelne, z. B. oben bei einer Tab-Leiste unten) */
  safePadding?: boolean | SafeSides;
}

export interface SafeSides { top?: boolean; right?: boolean; bottom?: boolean; left?: boolean }

/** Nimmt diese Seite die Safe Area als Innenabstand? */
export function safeSide(s: DeviceSetting | undefined, side: keyof Insets): boolean {
  const p = s?.safePadding;
  return p === true || (!!p && typeof p === "object" && !!p[side]);
}

export function deviceProfile(id: string | undefined): DeviceProfile | undefined {
  return id ? DEVICE_PROFILES.find((p) => p.id === id) : undefined;
}

/** Bildschirmgröße eines Geräts (im Querformat vertauscht) */
export function deviceSize(s: DeviceSetting): { x: number; y: number } | undefined {
  const p = deviceProfile(s.profile);
  if (!p) return undefined;
  return s.landscape && p.group !== "desktop" ? { x: p.height, y: p.width } : { x: p.width, y: p.height };
}

/** Querformat möglich? */
export const canRotate = (p: DeviceProfile) => p.group !== "desktop" && !!p.landscape;

/** Safe Area eines Bildschirms (Insets von den Rändern) */
export function safeInsets(s: DeviceSetting | undefined): Insets {
  const p = deviceProfile(s?.profile);
  if (!p) return ins(0, 0);
  if (s?.landscape && p.landscape) return { ...p.landscape };
  const top = s?.statusBar === "hidden" && p.cutout === "none" ? 0 : p.safe.top;
  return { ...p.safe, top };
}

/** Profil zu einer Rahmengröße (Hoch- oder Querformat), z. B. für ältere Rahmen ohne Geräteangabe */
export function matchDeviceProfile(w: number, h: number): { profile: DeviceProfile; landscape: boolean } | undefined {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
  for (const p of DEVICE_PROFILES) {
    if (near(p.width, w) && near(p.height, h)) return { profile: p, landscape: false };
    if (canRotate(p) && near(p.height, w) && near(p.width, h)) return { profile: p, landscape: true };
  }
  return undefined;
}

/** Innenabstand des Auto Layouts – mit `safePadding` mindestens die Safe Area */
export function effectivePadding(n: Pick<Node, "device" | "autoLayout">): AutoLayout["padding"] {
  const pad = n.autoLayout?.padding ?? ins(0, 0);
  if (!n.device?.safePadding) return pad;
  const s = safeInsets(n.device), d = n.device;
  const side = (k: keyof Insets) => (safeSide(d, k) ? Math.max(pad[k], s[k]) : pad[k]);
  return { top: side("top"), right: side("right"), bottom: side("bottom"), left: side("left") };
}

/** Lage der Systemelemente auf dem Bildschirm (Bildschirmkoordinaten), für Editor und Player */
export interface DeviceChrome {
  profile: DeviceProfile;
  landscape: boolean;
  safe: Insets;
  /** Statusleiste (fehlt, wenn ausgeblendet oder Querformat beim iPhone) */
  statusBar?: { x: number; y: number; w: number; h: number; tone: "dark" | "light"; platform: DevicePlatform };
  cutout?: { kind: "island" | "notch" | "punch"; x: number; y: number; w: number; h: number };
  homeIndicator?: { x: number; y: number; w: number; h: number };
  navButtons?: { x: number; y: number; w: number; h: number };
  screenRadius: number;
}

export function deviceChrome(s: DeviceSetting | undefined, w: number, h: number): DeviceChrome | undefined {
  const p = deviceProfile(s?.profile);
  if (!p || !s) return undefined;
  const landscape = !!s.landscape && canRotate(p);
  const safe = safeInsets(s);
  const out: DeviceChrome = { profile: p, landscape, safe, screenRadius: p.screenRadius };
  const tone = s.statusBar === "light" ? "light" : "dark";
  const hidden = s.statusBar === "hidden";
  if (p.statusBar && !hidden && !(landscape && p.platform === "ios" && p.group === "phone")) out.statusBar = { x: 0, y: 0, w, h: landscape ? Math.min(p.statusBar, 24) : p.statusBar, tone, platform: p.platform };
  if (p.cutout !== "none") {
    if (landscape) {
      // Aussparung an der linken Kante (Gerät nach links gedreht)
      const cw = p.cutout === "punch" ? 12 : p.cutout === "island" ? 37 : 30, ch = p.cutout === "punch" ? 12 : p.cutout === "island" ? 125 : 209;
      out.cutout = { kind: p.cutout, x: p.cutout === "notch" ? 0 : 11, y: h / 2 - ch / 2, w: cw, h: ch };
    } else if (p.cutout === "island") out.cutout = { kind: "island", x: w / 2 - 62.5, y: 11, w: 125, h: 37 };
    else if (p.cutout === "notch") out.cutout = { kind: "notch", x: w / 2 - 104.5, y: 0, w: 209, h: 30 };
    else out.cutout = { kind: "punch", x: w / 2 - 6, y: Math.max(8, p.statusBar / 2 - 6), w: 12, h: 12 };
  }
  if (p.bottomBar === "indicator") {
    const iw = p.group === "tablet" ? 315 : landscape ? 220 : Math.round(w * 0.36);
    out.homeIndicator = { x: w / 2 - iw / 2, y: h - 8 - 5, w: iw, h: 5 };
  } else if (p.bottomBar === "buttons") {
    out.navButtons = landscape && p.group === "phone" ? { x: w - 48, y: 0, w: 48, h } : { x: 0, y: h - 48, w, h: 48 };
  }
  return out;
}
