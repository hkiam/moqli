/**
 * React-Native-Projekt (Expo, Expo Router, TypeScript) aus dem nativen Kern: je Bildschirm eine Route unter app/,
 * die Oberfläche in src/screens als View/Text/Image/Pressable mit StyleSheet, Theme-Farben mit Hell/Dunkel
 * (useColorScheme), Safe Area über react-native-safe-area-context, Verläufe mit expo-linear-gradient. Bilder und
 * gerenderte Formen liegen in assets/ in @2x/@3x (vom Server gerendert).
 */
import { buildNativeApp, hex, type NativeApp, type NativeFill, type NativeNode, type NativeOptions, type NativeProject, type NativeScreen, type Rgba } from "./native.ts";

/** Paketversionen (mindestens zwei Wochen alt, passend zu Expo SDK 58) */
const V = {
  expo: "~58.0.23", router: "~58.0.30", reactNative: "0.88.1", react: "19.3.1", gradient: "~58.0.3", statusBar: "~58.0.4",
  safeArea: "~5.11.1", screens: "~4.30.1", linking: "~58.0.16", constants: "~58.0.15", typescript: "~5.9.3", types: "~19.3.0",
};

/** Systemschriften: keine eigene Schriftdatei nötig */
const SYSTEM_FONT = /^(sf pro|sf compact|new york|-apple-system|system-ui|roboto|inter|segoe ui|helvetica|arial)/i;

const q = (s: string) => JSON.stringify(s);
const num = (n: number) => String(Math.round(n * 100) / 100);

interface Ctx { ext: (file: string) => string; app: NativeApp; styleByBody: Map<string, string>; styles: Map<string, string>; styleNames: Set<string>; imports: Set<string>; routes: Map<string, string>; startId: string }

function colorExpr(c: Rgba): { value: string; themed: boolean } {
  if (c.token) return { value: `theme.${c.token}`, themed: true };
  return { value: q(c.a < 1 ? `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${num(c.a)})` : hex(c)), themed: false };
}

/** Stil eines Knotens: statischer Teil (StyleSheet) und Theme-abhängiger Teil (inline) */
function styleOf(n: NativeNode, parentStack: NativeNode["stack"] | undefined, isRoot: boolean): { fixed: string[]; themed: string[] } {
  const fixed: string[] = [], themed: string[] = [];
  const put = (k: string, v: string, t = false) => (t ? themed : fixed).push(`${k}: ${v}`);
  const dim = (k: "width" | "height", v: NativeNode["width"]) => {
    if (typeof v === "number") { put(k, num(v)); return; }
    if (v !== "fill") return;
    if (isRoot) { put("flex", "1"); return; }
    const primary = parentStack && ((parentStack.dir === "row") === (k === "width"));
    if (primary) { put("flexGrow", String(n.grow ?? 1)); put("flexShrink", "1"); put("flexBasis", "0"); }
    else if (parentStack) put("alignSelf", q("stretch"));
    else put(k, q("100%"));
  };
  if (!isRoot) { dim("width", n.width); dim("height", n.height); } else put("flex", "1");
  if (n.abs) {
    put("position", q("absolute"));
    for (const k of ["left", "top", "right", "bottom"] as const) if (n.abs[k] !== undefined) put(k, num(n.abs[k]!));
  }
  if (n.stack) {
    put("flexDirection", q(n.stack.dir));
    if (n.stack.gap) put("gap", num(n.stack.gap));
    if (n.stack.wrap) put("flexWrap", q("wrap"));
    put("justifyContent", q({ start: "flex-start", center: "center", end: "flex-end", between: "space-between" }[n.stack.justify]));
    put("alignItems", q({ start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" }[n.stack.align]));
  }
  if (n.pad) {
    const { top, right, bottom, left } = n.pad;
    if (top === bottom && left === right && top === left) put("padding", num(top));
    else if (top === bottom && left === right) { if (top) put("paddingVertical", num(top)); if (left) put("paddingHorizontal", num(left)); }
    else for (const [k, v] of [["paddingTop", top], ["paddingRight", right], ["paddingBottom", bottom], ["paddingLeft", left]] as const) if (v) put(k, num(v));
  }
  if (n.fill?.type === "color") { const c = colorExpr(n.fill.color); put("backgroundColor", c.value, c.themed); }
  if (typeof n.radius === "number") put("borderRadius", num(n.radius));
  else if (n.radius) { const [a, b, c, d] = n.radius; put("borderTopLeftRadius", num(a)); put("borderTopRightRadius", num(b)); put("borderBottomRightRadius", num(c)); put("borderBottomLeftRadius", num(d)); }
  if (n.border) { put("borderWidth", num(n.border.width)); const c = colorExpr(n.border.color); put("borderColor", c.value, c.themed); }
  if (n.shadow) { const s = n.shadow; put("boxShadow", q(`${num(s.x)}px ${num(s.y)}px ${num(s.blur)}px ${num(s.spread)}px ${hex(s.color, true)}`)); }
  if (n.opacity !== undefined) put("opacity", num(n.opacity));
  if (n.clip) put("overflow", q("hidden"));
  if (n.text) {
    const t = n.text;
    if (!SYSTEM_FONT.test(t.family)) put("fontFamily", q(t.family));
    put("fontSize", num(t.size));
    if (t.weight !== 400) put("fontWeight", q(String(t.weight)));
    if (t.italic) put("fontStyle", q("italic"));
    const c = colorExpr(t.color); put("color", c.value, c.themed);
    if (t.align !== "left") put("textAlign", q(t.align));
    if (t.lineHeight) put("lineHeight", num(t.lineHeight));
    if (t.letterSpacing) put("letterSpacing", num(t.letterSpacing));
    if (t.upper) put("textTransform", q("uppercase"));
    if (t.underline) put("textDecorationLine", q("underline"));
    if (t.strike) put("textDecorationLine", q("line-through"));
  }
  return { fixed, themed };
}

function styleName(ctx: Ctx, n: NativeNode): string {
  const base = (n.name.replace(/[^A-Za-z0-9ÄÖÜäöüß]+/g, " ").trim().split(" ").map((w, i) => (i ? w[0]!.toUpperCase() + w.slice(1) : w.toLowerCase())).join("") || "view")
    .replace(/[ÄÖÜäöüß]/g, (c) => ({ Ä: "Ae", Ö: "Oe", Ü: "Ue", ä: "ae", ö: "oe", ü: "ue", ß: "ss" })[c]!);
  let name = /^[a-z]/.test(base) ? base : `v${base}`;
  const b = name; for (let i = 2; ctx.styleNames.has(name); i++) name = `${b}${i}`;
  ctx.styleNames.add(name);
  return name;
}

function gradientProps(f: Extract<NativeFill, { type: "linear" }>): string {
  const colors = f.stops.map((s) => colorExpr(s.color).value).join(", ");
  return `colors={[${colors}] as const} locations={[${f.stops.map((s) => num(s.at)).join(", ")}] as const} start={{ x: ${num(f.from.x)}, y: ${num(f.from.y)} }} end={{ x: ${num(f.to.x)}, y: ${num(f.to.y)} }}`;
}

const hasText = (n: NativeNode): boolean => n.kind === "text" || n.children.some(hasText);

/** `decor`: liegt in einer Schaltfläche mit Text – Bilder sind dann Schmuck für Screenreader */
function jsx(ctx: Ctx, n: NativeNode, parentStack: NativeNode["stack"] | undefined, depth: number, isRoot = false, decor = false): string {
  const pad = "  ".repeat(depth);
  const { fixed, themed } = styleOf(n, parentStack, isRoot);
  let styleAttr = "";
  if (fixed.length || themed.length) {
    let ref = "";
    if (fixed.length) {
      const body = fixed.join(", ");
      // gleiche Stile (z. B. mehrere Instanzen derselben Zelle) teilen sich einen Eintrag
      let name = ctx.styleByBody.get(body);
      if (!name) { name = styleName(ctx, n); ctx.styles.set(name, body); ctx.styleByBody.set(body, name); }
      ref = `styles.${name}`;
    }
    styleAttr = themed.length ? ` style={${ref ? `[${ref}, { ${themed.join(", ")} }]` : `{ ${themed.join(", ")} }`}}` : ` style={${ref}}`;
  }
  const comment = n.component ? `${pad}{/* ${n.component.replace(/\*\//g, "")} */}\n` : "";
  const label = n.label && !decor ? ` accessibilityLabel=${q(n.label)}` : "";

  if (n.kind === "text") {
    const t = n.text!;
    const lines = t.maxLines ? ` numberOfLines={${t.maxLines}}` : "";
    return `${comment}${pad}<Text${styleAttr}${lines}>{${q(t.value)}}</Text>`;
  }
  if (n.kind === "raster") {
    ctx.imports.add("Image");
    return `${comment}${pad}<Image source={require(${q(`../../assets/shapes/${n.raster}.png`)})}${styleAttr}${label || ` accessible={false}`} />`;
  }

  // Container
  let tag = "View", extra = "";
  if (n.fill?.type === "linear") { tag = "LinearGradient"; extra = ` ${gradientProps(n.fill)}`; ctx.imports.add("gradient"); }
  else if (n.fill?.type === "image") {
    const src = `require(${q(`../../assets/images/${n.fill.file}.${ctx.ext(n.fill.file)}`)})`;
    tag = n.children.length ? "ImageBackground" : "Image";
    extra = ` source={${src}} resizeMode=${q(n.fill.mode)}`;
    ctx.imports.add(tag);
  }
  if (n.onPress && tag === "View") {
    tag = "Pressable";
    const p = n.onPress;
    const action = "navigate" in p && p.navigate ? `router.navigate(${q(ctx.routes.get(p.navigate) ?? "/")})` : "back" in p ? "router.canGoBack() && router.back()" : "url" in p ? `void Linking.openURL(${q(p.url)})` : "";
    if ("navigate" in p || "back" in p) ctx.imports.add("router");
    if ("url" in p) ctx.imports.add("Linking");
    // Beschriftung kommt aus dem enthaltenen Text; nur reine Bild-Schaltflächen brauchen eine eigene
    const own = hasText(n) ? "" : ` accessibilityLabel=${q(n.label ?? n.name)}`;
    extra += ` onPress={() => ${action}} accessibilityRole="button"${own}`;
    ctx.imports.add("Pressable");
  }
  if (n.scroll) {
    // Stapel-Stile gehören in den Inhalt der Scroll-Ansicht
    ctx.imports.add("ScrollView");
    const kids = n.children.map((c) => jsx(ctx, c, n.stack, depth + 1, false, decor)).join("\n");
    const horizontal = n.scroll === "horizontal" ? " horizontal" : "";
    return `${comment}${pad}<ScrollView${horizontal}${styleAttr.replace("style=", "contentContainerStyle=")} style={{ flexGrow: 1 }} showsVerticalScrollIndicator={false}>\n${kids}\n${pad}</ScrollView>`;
  }
  if (tag === "Image") return `${comment}${pad}<Image${extra}${styleAttr}${label} />`;
  if (!n.children.length) return `${comment}${pad}<${tag}${extra}${styleAttr} />`;
  const inner = decor || (!!n.onPress && hasText(n));
  const kids = n.children.map((c) => jsx(ctx, c, n.stack, depth + 1, false, inner)).join("\n");
  return `${comment}${pad}<${tag}${extra}${styleAttr}>\n${kids}\n${pad}</${tag}>`;
}

function screenFile(ctx: Ctx, s: NativeScreen): string {
  ctx.styles = new Map(); ctx.styleNames = new Set(); ctx.imports = new Set(); ctx.styleByBody = new Map();
  const body = jsx(ctx, s.root, undefined, 3, true);
  const rn = ["StyleSheet", "Text", "View", ...["Image", "ImageBackground", "Pressable", "ScrollView", "Linking"].filter((x) => ctx.imports.has(x))];
  const bg = s.background ? colorExpr(s.background).value : q("#ffffff");
  const lines = [
    `// Erzeugt von Moqli aus „${s.name.replace(/\n/g, " ")}“ – wird beim nächsten Export überschrieben. Eigenes in src/ außerhalb von screens/.`,
    `import { ${[...new Set(rn)].sort().join(", ")} } from "react-native";`,
    ...(ctx.imports.has("gradient") ? [`import { LinearGradient } from "expo-linear-gradient";`] : []),
    ...(ctx.imports.has("router") ? [`import { router } from "expo-router";`] : []),
    `import { SafeAreaView } from "react-native-safe-area-context";`,
    `import { useTheme } from "../theme";`,
    "",
    `export default function ${s.ident}() {`,
    `  const theme = useTheme();`,
    `  return (`,
    `    <SafeAreaView style={{ flex: 1, backgroundColor: ${bg} }} edges={["top", "bottom"]}>`,
    body,
    `    </SafeAreaView>`,
    `  );`,
    `}`,
    "",
    `const styles = StyleSheet.create({`,
    ...[...ctx.styles].map(([k, v]) => `  ${k}: { ${v} },`),
    `});`,
    "",
  ];
  // Theme wird nur gebraucht, wenn Farben daraus kommen
  const text = lines.join("\n");
  return text.includes("theme.") ? text : text.replace("  const theme = useTheme();\n", "").replace(`import { useTheme } from "../theme";\n`, "");
}

export function buildReactNativeProject(doc: Parameters<typeof buildNativeApp>[0], opts: NativeOptions & { icon?: boolean }): NativeProject {
  const app = buildNativeApp(doc, opts);
  const hashOf = new Map(Object.entries(app.images).map(([h, f]) => [f, h]));
  const ext = (file: string) => opts.imageExt?.(hashOf.get(file) ?? "") ?? "png";
  const slug = app.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "moqli-app";
  const routes = new Map(app.screens.map((s) => [s.id, s.id === app.start ? "/" : `/${s.route}`]));
  const ctx: Ctx = { ext, app, styleByBody: new Map(), styles: new Map(), styleNames: new Set(), imports: new Set(), routes, startId: app.start };
  const files: Record<string, string> = {};
  for (const s of app.screens) {
    files[`src/screens/${s.ident}.tsx`] = screenFile(ctx, s);
    const route = s.id === app.start ? "app/index.tsx" : `app/${s.route}.tsx`;
    files[route] = `export { default } from "../src/screens/${s.ident}";\n`;
  }
  const tok = (c: Rgba) => q(hex(c));
  files["src/theme.ts"] = [
    `// Theme-Farben aus den Variablen der Datei (Hell/Dunkel). Erzeugt von Moqli.`,
    `import { useColorScheme } from "react-native";`,
    "",
    `export const light = {`, ...app.tokens.map((t) => `  /** ${t.name} */\n  ${t.ident}: ${tok(t.light)},`), `} as const;`,
    "",
    `export const dark: Record<keyof typeof light, string> = {`, ...app.tokens.map((t) => `  ${t.ident}: ${tok(t.dark ?? t.light)},`), `};`,
    "",
    `export function useTheme(): Record<keyof typeof light, string> {`,
    `  return useColorScheme() === "dark" ? dark : light;`,
    `}`,
    "",
  ].join("\n");
  files["app/_layout.tsx"] = [
    `import { Stack } from "expo-router";`,
    `import { StatusBar } from "expo-status-bar";`,
    `import { SafeAreaProvider } from "react-native-safe-area-context";`,
    "",
    `export default function Layout() {`,
    `  return (`,
    `    <SafeAreaProvider>`,
    `      <StatusBar style="auto" />`,
    `      <Stack screenOptions={{ headerShown: false, animation: "slide_from_right" }} />`,
    `    </SafeAreaProvider>`,
    `  );`,
    `}`,
    "",
  ].join("\n");
  files["package.json"] = JSON.stringify({
    name: slug, version: "1.0.0", private: true, main: "expo-router/entry",
    scripts: { start: "expo start", android: "expo start --android", ios: "expo start --ios", web: "expo start --web", typecheck: "tsc --noEmit" },
    dependencies: {
      expo: V.expo, "expo-router": V.router, "expo-linear-gradient": V.gradient, "expo-status-bar": V.statusBar, "expo-linking": V.linking, "expo-constants": V.constants,
      react: V.react, "react-native": V.reactNative, "react-native-safe-area-context": V.safeArea, "react-native-screens": V.screens,
    },
    devDependencies: { typescript: V.typescript, "@types/react": V.types },
  }, null, 2) + "\n";
  files["app.json"] = JSON.stringify({
    expo: {
      name: app.name, slug, scheme: slug.replace(/-/g, ""), version: "1.0.0", orientation: "default", userInterfaceStyle: "automatic",
      ...(opts.icon ? { icon: "./assets/icon.png", android: { adaptiveIcon: { foregroundImage: "./assets/icon.png", backgroundColor: "#ffffff" } } } : {}),
      ios: { supportsTablet: true }, plugins: ["expo-router"], experiments: { typedRoutes: true },
    },
  }, null, 2) + "\n";
  files["tsconfig.json"] = JSON.stringify({ extends: "expo/tsconfig.base", compilerOptions: { strict: true } }, null, 2) + "\n";
  const custom = app.fonts.filter((f) => !SYSTEM_FONT.test(f));
  files["README.md"] = [
    `# ${app.name}`,
    "",
    "Erzeugt von Moqli als Expo-App (React Native, Expo Router, TypeScript).",
    "",
    "```bash", "npm install", "npx expo install --fix", "npx expo start", "```",
    "",
    "Dann mit Expo Go auf dem Telefon den QR-Code scannen oder `i` (iOS-Simulator) bzw. `a` (Android) drücken.",
    "",
    "## Aufbau", "",
    "- `app/` – Routen (Expo Router); `index.tsx` ist der Startbildschirm",
    "- `src/screens/` – Bildschirme aus dem Entwurf (werden beim nächsten Export überschrieben)",
    "- `src/theme.ts` – Farben aus den Variablen, Hell/Dunkel folgt dem System",
    "- `assets/images`, `assets/shapes` – Bilder und gerenderte Formen in @2x/@3x",
    "",
    ...(custom.length ? ["## Schriften", "", `Benutzt: ${custom.join(", ")}. Dateien nach \`assets/fonts\` legen und mit \`expo-font\` (useFonts) laden.`, ""] : []),
    ...(app.warnings.length ? ["## Hinweise", "", ...app.warnings.map((w) => `- ${w}`), ""] : []),
  ].join("\n");
  files[".gitignore"] = "node_modules/\n.expo/\ndist/\nios/\nandroid/\n";
  return {
    base: slug, files,
    images: Object.entries(app.images).map(([hash, f]) => ({ hash, path: `assets/images/${f}.${ext(f)}` })),
    renders: app.rasters.map((r) => ({ nodeId: r.nodeId, width: r.width, height: r.height, outputs: [1, 2, 3].map((scale) => ({ scale, path: `assets/shapes/${r.file}${scale > 1 ? `@${scale}x` : ""}.png` })) })),
    icon: opts.icon ? [{ path: "assets/icon.png", size: 1024 }] : [],
    screens: app.screens.map((s) => ({ id: s.id, name: s.name, route: routes.get(s.id)! })),
    warnings: app.warnings,
  };
}
