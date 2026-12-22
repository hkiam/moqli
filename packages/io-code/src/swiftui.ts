/**
 * SwiftUI-App (iOS/iPadOS 17+) aus dem nativen Kern: je Bildschirm eine View aus VStack/HStack/ZStack mit
 * Abständen, Rahmen, Hintergründen, Konturen und Schatten; Navigation über NavigationStack mit einem Router;
 * Theme-Farben als Farbsätze im Asset-Katalog (Hell/Dunkel), Bilder und gerenderte Formen als Bildsätze in
 * 1x/2x/3x, App-Icon. Projekt über XcodeGen (`project.yml`).
 */
import { buildNativeApp, findNative, hex, pageOf, pascalIdent, type NativeFill, type NativeNode, type NativeOptions, type NativeProject, type NativeScreen, type Rgba } from "./native.ts";

const SYSTEM_FONT = /^(sf pro|sf compact|new york|-apple-system|system-ui|inter|helvetica)/i;
const SWIFT_KEYWORDS = new Set(["default", "case", "class", "struct", "enum", "func", "let", "var", "if", "else", "for", "in", "return", "self", "Self", "protocol", "extension", "import", "init", "operator", "switch", "where", "while", "true", "false", "nil", "repeat", "static", "public", "private", "internal", "is", "as", "do", "try", "catch", "throw", "throws", "super", "subscript", "guard", "defer", "break", "continue", "fallthrough", "associatedtype", "typealias", "inout", "deinit", "some", "any"]);
const swiftIdent = (s: string) => (SWIFT_KEYWORDS.has(s) ? `\`${s}\`` : s);

const n2 = (v: number) => { const r = Math.round(v * 100) / 100; return Number.isInteger(r) ? String(r) : String(r); };
const str = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;

interface Ctx { routeOf: Map<string, string>; startCase: string; usesURL: boolean }

function color(c: Rgba): string {
  if (c.token) return `Theme.${swiftIdent(c.token)}`;
  return `Color(hex: 0x${hex({ ...c, a: 1 }).slice(1).toUpperCase()}${c.a < 1 ? `, opacity: ${n2(c.a)}` : ""})`;
}

function shapeOf(n: NativeNode): string {
  if (typeof n.radius === "number") return `RoundedRectangle(cornerRadius: ${n2(n.radius)}, style: .continuous)`;
  if (n.radius) { const [a, b, c, d] = n.radius; return `UnevenRoundedRectangle(topLeadingRadius: ${n2(a)}, bottomLeadingRadius: ${n2(d)}, bottomTrailingRadius: ${n2(c)}, topTrailingRadius: ${n2(b)}, style: .continuous)`; }
  return "Rectangle()";
}

function fillExpr(f: NativeFill): string {
  if (f.type === "color") return color(f.color);
  if (f.type === "linear") return `LinearGradient(stops: [${f.stops.map((s) => `.init(color: ${color(s.color)}, location: ${n2(s.at)})`).join(", ")}], startPoint: UnitPoint(x: ${n2(f.from.x)}, y: ${n2(f.from.y)}), endPoint: UnitPoint(x: ${n2(f.to.x)}, y: ${n2(f.to.y)}))`;
  return "Color.clear";
}

const H_ALIGN = { start: ".leading", center: ".center", end: ".trailing", stretch: ".leading" } as const;
const V_ALIGN = { start: ".top", center: ".center", end: ".bottom", stretch: ".top" } as const;

/** Ausrichtung des Inhalts im eigenen Rahmen (für .frame(alignment:)) */
function contentAlignment(n: NativeNode): string {
  if (n.text) return n.text.align === "center" ? ".center" : n.text.align === "right" ? ".trailing" : ".leading";
  const s = n.stack;
  if (!s) return ".topLeading";
  const along = s.justify === "center" ? "center" : s.justify === "end" ? "end" : "start";
  const h = s.dir === "row" ? along : s.align === "stretch" ? "start" : s.align;
  const v = s.dir === "column" ? along : s.align === "stretch" ? "start" : s.align;
  const name = `${{ start: "top", center: "", end: "bottom" }[v]}${{ start: "Leading", center: "", end: "Trailing" }[h]}`;
  if (!name) return ".center";
  return `.${name[0]!.toLowerCase()}${name.slice(1)}`;
}

/** Rahmen-Modifikator aus Breite/Höhe im Elternstapel */
function frameMod(n: NativeNode, isRoot: boolean): string | undefined {
  const args: string[] = [];
  const axis = (k: "width" | "height", v: NativeNode["width"]) => {
    if (typeof v === "number") { args.push(`${k}: ${n2(v)}`); return; }
    if (v === "fill" || isRoot) args.push(`max${k === "width" ? "Width" : "Height"}: .infinity`);
  };
  axis("width", n.width); axis("height", n.height);
  if (!args.length) return undefined;
  return `.frame(${args.join(", ")}, alignment: ${contentAlignment(n)})`;
}

function emit(ctx: Ctx, n: NativeNode, _parent: NativeNode["stack"] | undefined, depth: number, isRoot = false, decor = false): string {
  const pad = "    ".repeat(depth);
  const lines: string[] = [];
  const mods: string[] = [];
  const hasText = (x: NativeNode): boolean => x.kind === "text" || x.children.some(hasText);

  if (n.kind === "text") {
    const t = n.text!;
    lines.push(`Text(${str(t.value)})`);
    const weight = { 100: ".ultraLight", 200: ".thin", 300: ".light", 400: ".regular", 500: ".medium", 600: ".semibold", 700: ".bold", 800: ".heavy", 900: ".black" }[Math.round(t.weight / 100) * 100 as 400] ?? ".regular";
    mods.push(SYSTEM_FONT.test(t.family) ? `.font(.system(size: ${n2(t.size)}, weight: ${weight}))` : `.font(.custom(${str(t.family)}, size: ${n2(t.size)}).weight(${weight}))`);
    if (t.italic) mods.push(".italic()");
    mods.push(`.foregroundStyle(${color(t.color)})`);
    if (t.align !== "left") mods.push(`.multilineTextAlignment(${t.align === "center" ? ".center" : ".trailing"})`);
    if (t.lineHeight && t.lineHeight > t.size * 1.2) mods.push(`.lineSpacing(${n2(t.lineHeight - t.size * 1.2)})`);
    if (t.letterSpacing) mods.push(`.kerning(${n2(t.letterSpacing)})`);
    if (t.upper) mods.push(".textCase(.uppercase)");
    if (t.underline) mods.push(".underline()");
    if (t.strike) mods.push(".strikethrough()");
    if (t.maxLines) mods.push(`.lineLimit(${t.maxLines})`);
  } else if (n.kind === "raster") {
    lines.push(`Image(${str(n.raster!)})`, `    .resizable()`, `    .scaledToFit()`);
    mods.push(n.label && !decor ? `.accessibilityLabel(${str(n.label)})` : ".accessibilityHidden(true)");
  } else {
    // Container: Stapel oder freie Lage
    const s = n.stack;
    const kids = n.children;
    const inner = decor || (!!n.onPress && hasText(n));
    const body: string[] = [];
    const primaryHug = s ? (s.dir === "row" ? n.width === "hug" : n.height === "hug") : true;
    const spacer = `${pad}    Spacer(minLength: 0)`;
    if (s && !primaryHug && (s.justify === "center" || s.justify === "end")) body.push(spacer);
    kids.forEach((c, i) => {
      if (s && !primaryHug && s.justify === "between" && i > 0) body.push(spacer);
      if (!s && c.abs) {
        // freie Lage: an den verankerten Kanten ausrichten
        const a = c.abs;
        const v = a.top === undefined && a.bottom !== undefined ? "bottom" : "top";
        const h = a.left === undefined && a.right !== undefined ? "Trailing" : "Leading";
        body.push(emit(ctx, c, undefined, depth + 1, false, inner));
        body.push(`${pad}        .padding(EdgeInsets(top: ${n2(a.top ?? 0)}, leading: ${n2(a.left ?? 0)}, bottom: ${n2(a.bottom ?? 0)}, trailing: ${n2(a.right ?? 0)}))`);
        body.push(`${pad}        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .${v}${h})`);
      } else body.push(emit(ctx, c, s, depth + 1, false, inner));
    });
    if (s && !primaryHug && s.justify === "center") body.push(spacer);
    const head = !s
      ? "ZStack(alignment: .topLeading)"
      : s.dir === "column" ? `VStack(alignment: ${H_ALIGN[s.align]}, spacing: ${n2(s.justify === "between" ? 0 : s.gap)})` : `HStack(alignment: ${V_ALIGN[s.align]}, spacing: ${n2(s.justify === "between" ? 0 : s.gap)})`;
    if (s?.wrap) lines.push("// Umbruch im Auto Layout: in SwiftUI mit einem eigenen Layout (z. B. FlowLayout) nachbauen");
    if (!kids.length) lines.push(n.fill ? "Color.clear" : "Spacer(minLength: 0)");
    else if (n.scroll) {
      lines.push(`ScrollView(${n.scroll === "horizontal" ? ".horizontal" : ""}) {`, `${pad}    ${head} {`, ...body.map((l) => l.replace(/^/gm, "    ")), `${pad}    }`);
      if (n.pad) lines.push(`${pad}    .padding(EdgeInsets(top: ${n2(n.pad.top)}, leading: ${n2(n.pad.left)}, bottom: ${n2(n.pad.bottom)}, trailing: ${n2(n.pad.right)}))`);
      lines.push(`${pad}    .frame(maxWidth: .infinity, alignment: ${contentAlignment(n)})`, `${pad}}`);
    } else {
      lines.push(`${head} {`, ...body, `${pad}}`);
      if (n.pad) mods.push(`.padding(EdgeInsets(top: ${n2(n.pad.top)}, leading: ${n2(n.pad.left)}, bottom: ${n2(n.pad.bottom)}, trailing: ${n2(n.pad.right)}))`);
    }
  }

  const fr = frameMod(n, isRoot);
  if (fr) mods.push(fr);
  if (n.fill && n.kind !== "text") {
    if (n.fill.type === "image") {
      mods.push(`.background { Image(${str(n.fill.file)}).resizable().${n.fill.mode === "contain" ? "scaledToFit" : "scaledToFill"}() }`);
      mods.push(`.clipShape(${shapeOf(n)})`);
    } else mods.push(`.background(${fillExpr(n.fill)}, in: ${shapeOf(n)})`);
  }
  if (n.clip && !(n.fill?.type === "image")) mods.push(`.clipShape(${shapeOf(n)})`);
  if (n.border) mods.push(`.overlay(${shapeOf(n)}.strokeBorder(${color(n.border.color)}, lineWidth: ${n2(n.border.width)}))`);
  if (n.shadow) mods.push(`.shadow(color: ${color(n.shadow.color)}, radius: ${n2(n.shadow.blur / 2)}, x: ${n2(n.shadow.x)}, y: ${n2(n.shadow.y)})`);
  if (n.opacity !== undefined) mods.push(`.opacity(${n2(n.opacity)})`);

  let out = `${pad}${lines[0]}${lines.length > 1 ? `\n${lines.slice(1).map((l) => (l.startsWith(pad) ? l : `${pad}${l}`)).join("\n")}` : ""}`;
  if (mods.length) out += `\n${mods.map((m) => `${pad}    ${m}`).join("\n")}`;
  if (n.component) out = `${pad}// ${n.component.replace(/\n/g, " ")}\n${out}`;

  if (n.onPress) {
    const p = n.onPress;
    const action = "navigate" in p && p.navigate ? `router.go(.${ctx.routeOf.get(p.navigate) ?? ctx.startCase})` : "back" in p ? "router.back()" : "url" in p ? `if let url = URL(string: ${str(p.url)}) { openURL(url) }` : "";
    if ("url" in p) ctx.usesURL = true;
    const label = hasText(n) ? "" : `\n${pad}.accessibilityLabel(${str(n.label ?? n.name)})`;
    out = `${pad}Button {\n${pad}    ${action}\n${pad}} label: {\n${out.split("\n").map((l) => `    ${l}`).join("\n")}\n${pad}}\n${pad}.buttonStyle(.plain)${label}`;
  }
  return out;
}

function screenFile(ctx: Ctx, s: NativeScreen): string {
  ctx.usesURL = false;
  const body = emit(ctx, s.root, undefined, 2, true);
  const bg = s.background ? color(s.background) : "Color(.systemBackground)";
  return [
    `// Erzeugt von Moqli aus „${s.name.replace(/\n/g, " ")}“ – wird beim nächsten Export überschrieben.`,
    "import SwiftUI",
    "",
    `struct ${s.ident}: View {`,
    "    @Environment(Router.self) private var router",
    ...(ctx.usesURL ? ["    @Environment(\\.openURL) private var openURL"] : []),
    "",
    "    var body: some View {",
    body,
    `        .background(${bg}.ignoresSafeArea())`,
    "        .toolbar(.hidden, for: .navigationBar)",
    "    }",
    "}",
    "",
    "#Preview {",
    `    ${s.ident}().environment(Router())`,
    "}",
    "",
  ].join("\n");
}

const json = (o: unknown) => JSON.stringify(o, null, 2) + "\n";
const INFO = { author: "xcode", version: 1 };
const comp = (c: Rgba) => ({ "color-space": "srgb", components: { red: n2(c.r), green: n2(c.g), blue: n2(c.b), alpha: n2(c.a) } });

/** SwiftUI-Ausschnitt für eine Ebene (Entwicklermodus); Navigation verweist auf die Routen des Projektexports */
export function swiftUISnippet(doc: Parameters<typeof buildNativeApp>[0], address: string): string {
  const pageId = pageOf(doc, address.split(";")[0]!);
  if (!pageId) return "// Ebene nicht gefunden";
  const app = buildNativeApp(doc, { pageId, components: true });
  const n = findNative(app, address);
  if (!n) return "// Diese Ebene liegt in keinem Bildschirm und keiner Komponente der Seite.";
  const caseOf = new Map(app.screens.map((s) => { const c = pascalIdent(s.name, "Screen"); return [s.id, swiftIdent(c[0]!.toLowerCase() + c.slice(1))]; }));
  const ctx: Ctx = { routeOf: caseOf, startCase: caseOf.get(app.start) ?? "start", usesURL: false };
  const body = emit(ctx, { ...n, abs: undefined }, undefined, 0, false);
  const notes = [
    ...(ctx.usesURL ? ["// braucht: @Environment(\\.openURL) private var openURL"] : []),
    ...(body.includes("router.") ? ["// braucht: @Environment(Router.self) private var router"] : []),
    ...(body.includes("Image(\"") ? ["// Bilder und Formen liegen im Projektexport als Bildsätze im Asset-Katalog."] : []),
  ];
  return [...notes, body].join("\n") + "\n";
}

export function buildSwiftUIProject(doc: Parameters<typeof buildNativeApp>[0], opts: NativeOptions & { icon?: boolean }): NativeProject {
  const app = buildNativeApp(doc, opts);
  const target = app.ident;
  const caseOf = new Map(app.screens.map((s) => { const c = pascalIdent(s.name, "Screen"); return [s.id, swiftIdent(c[0]!.toLowerCase() + c.slice(1))]; }));
  // eindeutige Fälle
  const seen = new Set<string>();
  for (const [id, c] of caseOf) { let x = c; for (let i = 2; seen.has(x); i++) x = `${c}${i}`; seen.add(x); caseOf.set(id, x); }
  const ctx: Ctx = { routeOf: caseOf, startCase: caseOf.get(app.start)!, usesURL: false };
  const files: Record<string, string> = {};
  const src = target;
  for (const s of app.screens) files[`${src}/Screens/${s.ident}.swift`] = screenFile(ctx, s);
  files[`${src}/App.swift`] = [
    "// Erzeugt von Moqli. Einstieg, Navigation und Router.",
    "import SwiftUI",
    "",
    "enum Route: Hashable {",
    ...app.screens.map((s) => `    case ${caseOf.get(s.id)}`),
    "}",
    "",
    "@Observable",
    "final class Router {",
    "    var path: [Route] = []",
    "",
    "    /** zum Bildschirm; der Startbildschirm leert den Stapel, ein schon offener wird wieder obenauf */",
    "    func go(_ route: Route) {",
    `        if route == .${ctx.startCase} { path.removeAll(); return }`,
    "        if let i = path.firstIndex(of: route) { path.removeSubrange((i + 1)...) } else { path.append(route) }",
    "    }",
    "",
    "    func back() { if !path.isEmpty { path.removeLast() } }",
    "}",
    "",
    "@main",
    `struct ${target}App: App {`,
    "    @State private var router = Router()",
    "",
    "    var body: some Scene {",
    "        WindowGroup {",
    "            NavigationStack(path: $router.path) {",
    `                ${app.screens.find((s) => s.id === app.start)!.ident}()`,
    "                    .navigationDestination(for: Route.self) { route in",
    "                        switch route {",
    ...app.screens.map((s) => `                        case .${caseOf.get(s.id)}: ${s.ident}()`),
    "                        }",
    "                    }",
    "            }",
    "            .environment(router)",
    "        }",
    "    }",
    "}",
    "",
  ].join("\n");
  files[`${src}/Theme.swift`] = [
    "// Erzeugt von Moqli. Farben aus den Variablen (Hell/Dunkel im Asset-Katalog).",
    "import SwiftUI",
    "",
    "enum Theme {",
    ...app.tokens.map((t) => `    /// ${t.name}\n    static let ${swiftIdent(t.ident)} = Color(${str(t.ident)})`),
    "}",
    "",
    "extension Color {",
    "    init(hex: UInt32, opacity: Double = 1) {",
    "        self.init(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255, opacity: opacity)",
    "    }",
    "}",
    "",
  ].join("\n");
  const cat = `${src}/Assets.xcassets`;
  files[`${cat}/Contents.json`] = json({ info: INFO });
  for (const t of app.tokens) {
    files[`${cat}/${t.ident}.colorset/Contents.json`] = json({
      colors: [
        { idiom: "universal", color: comp(t.light) },
        { idiom: "universal", appearances: [{ appearance: "luminosity", value: "dark" }], color: comp(t.dark ?? t.light) },
      ],
      info: INFO,
    });
  }
  const hashOf = new Map(Object.entries(app.images).map(([h, f]) => [f, h]));
  const ext = (f: string) => opts.imageExt?.(hashOf.get(f) ?? "") ?? "png";
  for (const [, f] of Object.entries(app.images)) files[`${cat}/${f}.imageset/Contents.json`] = json({ images: [{ idiom: "universal", filename: `${f}.${ext(f)}` }], info: INFO });
  for (const r of app.rasters) {
    files[`${cat}/${r.file}.imageset/Contents.json`] = json({ images: [1, 2, 3].map((s) => ({ idiom: "universal", scale: `${s}x`, filename: `${r.file}@${s}x.png` })), info: INFO });
  }
  files[`${cat}/AppIcon.appiconset/Contents.json`] = json({ images: [{ idiom: "universal", platform: "ios", size: "1024x1024", ...(opts.icon ? { filename: "icon-1024.png" } : {}) }], info: INFO });
  files[`${cat}/AccentColor.colorset/Contents.json`] = json({ colors: [{ idiom: "universal" }], info: INFO });
  const bundle = `de.moqli.${target.toLowerCase()}`;
  files["project.yml"] = [
    `name: ${target}`,
    "options:",
    `  bundleIdPrefix: de.moqli`,
    "  deploymentTarget:",
    '    iOS: "17.0"',
    "targets:",
    `  ${target}:`,
    "    type: application",
    "    platform: iOS",
    `    sources: [${src}]`,
    "    settings:",
    "      base:",
    `        PRODUCT_BUNDLE_IDENTIFIER: ${bundle}`,
    "        GENERATE_INFOPLIST_FILE: YES",
    `        INFOPLIST_KEY_CFBundleDisplayName: ${JSON.stringify(app.name)}`,
    "        INFOPLIST_KEY_UILaunchScreen_Generation: YES",
    "        INFOPLIST_KEY_UISupportedInterfaceOrientations: UIInterfaceOrientationPortrait UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight",
    "        INFOPLIST_KEY_UISupportedInterfaceOrientations_iPad: UIInterfaceOrientationPortrait UIInterfaceOrientationPortraitUpsideDown UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight",
    '        TARGETED_DEVICE_FAMILY: "1,2"',
    "        ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon",
    '        MARKETING_VERSION: "1.0"',
    '        CURRENT_PROJECT_VERSION: "1"',
    '        SWIFT_VERSION: "5.0"',
    "",
  ].join("\n");
  const custom = app.fonts.filter((f) => !SYSTEM_FONT.test(f));
  files["README.md"] = [
    `# ${app.name}`,
    "",
    "Erzeugt von Moqli als SwiftUI-App für iPhone und iPad (iOS 17+).",
    "",
    "```bash", "brew install xcodegen", "xcodegen", `open ${target}.xcodeproj`, "```",
    "",
    "## Aufbau", "",
    `- \`${src}/App.swift\` – Einstieg, Routen und Router (NavigationStack)`,
    `- \`${src}/Screens/\` – Bildschirme aus dem Entwurf (werden beim nächsten Export überschrieben)`,
    `- \`${src}/Theme.swift\` und \`Assets.xcassets\` – Farben mit Hell/Dunkel, Bilder und Formen in 1x/2x/3x, App-Icon`,
    "",
    ...(custom.length ? ["## Schriften", "", `Benutzt: ${custom.join(", ")}. Schriftdateien ins Projekt legen und unter „Fonts provided by application“ (UIAppFonts) eintragen.`, ""] : []),
    ...(app.warnings.length ? ["## Hinweise", "", ...app.warnings.map((w) => `- ${w}`), ""] : []),
  ].join("\n");
  files[".gitignore"] = "*.xcodeproj/\nDerivedData/\n.build/\n";
  return {
    base: `${target}-ios`, files,
    images: Object.entries(app.images).map(([hash, f]) => ({ hash, path: `${cat}/${f}.imageset/${f}.${ext(f)}` })),
    renders: app.rasters.map((r) => ({ nodeId: r.nodeId, width: r.width, height: r.height, outputs: [1, 2, 3].map((scale) => ({ scale, path: `${cat}/${r.file}.imageset/${r.file}@${scale}x.png` })) })),
    icon: opts.icon ? [{ path: `${cat}/AppIcon.appiconset/icon-1024.png`, size: 1024 }] : [],
    screens: app.screens.map((s) => ({ id: s.id, name: s.name, route: `.${caseOf.get(s.id)}` })),
    warnings: app.warnings,
  };
}
