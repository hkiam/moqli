/**
 * Android-App mit Jetpack Compose aus dem nativen Kern: je Bildschirm eine @Composable-Funktion aus
 * Column/Row/Box mit Modifier-Ketten, Navigation über NavHost, Theme-Farben als AppPalette mit Hell/Dunkel
 * (isSystemInDarkTheme, CompositionLocal), gerenderte Formen als Drawables in allen Dichten (mdpi–xxxhdpi),
 * App-Icon als Launcher-Icon in allen Dichten plus Adaptive Icon. Gradle-Projekt mit Kotlin DSL.
 */
import { buildNativeApp, findNative, hex, pageOf, type NativeFill, type NativeNode, type NativeOptions, type NativeProject, type NativeScreen, type Rgba } from "./native.ts";

/** Versionen (mindestens zwei Wochen alt) */
const V = { agp: "9.4.1", kotlin: "2.4.10", bom: "2026.08.00", navigation: "2.10.1", activity: "1.12.4", gradle: "9.8.1", sdk: 36, minSdk: 26 };

/** Dichten der Android-Ressourcen: Ordner → Faktor zu dp */
const DENSITIES = [["mdpi", 1], ["hdpi", 1.5], ["xhdpi", 2], ["xxhdpi", 3], ["xxxhdpi", 4]] as const;

const KOTLIN_KEYWORDS = new Set(["as", "break", "class", "continue", "do", "else", "false", "for", "fun", "if", "in", "interface", "is", "null", "object", "package", "return", "super", "this", "throw", "true", "try", "typealias", "typeof", "val", "var", "when", "while"]);
const JAVA_KEYWORDS = new Set(["abstract", "assert", "boolean", "break", "byte", "case", "catch", "char", "class", "const", "continue", "default", "do", "double", "else", "enum", "extends", "final", "finally", "float", "for", "goto", "if", "implements", "import", "instanceof", "int", "interface", "long", "native", "new", "package", "private", "protected", "public", "return", "short", "static", "strictfp", "super", "switch", "synchronized", "this", "throw", "throws", "transient", "try", "void", "volatile", "while", "true", "false", "null"]);
const kIdent = (s: string) => (KOTLIN_KEYWORDS.has(s) ? `\`${s}\`` : s);
/** Ressourcenname (klein, Unterstrich, kein Java-Schlüsselwort) */
const resName = (f: string) => { const r = f.toLowerCase().replace(/[^a-z0-9_]/g, "_"); return JAVA_KEYWORDS.has(r) ? `${r}_res` : /^[a-z]/.test(r) ? r : `res_${r}`; };

const n2 = (v: number) => String(Math.round(v * 100) / 100);
const dp = (v: number) => `${n2(v)}.dp`;
const str = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\$/g, "\\$").replace(/\n/g, "\\n")}"`;

interface Ctx { routeOf: Map<string, string>; start: string; usesUri: boolean; imports: Set<string> }

function color(_ctx: Ctx, c: Rgba): string {
  if (c.token) return `palette.${kIdent(c.token)}`;
  const a = Math.round(c.a * 255).toString(16).padStart(2, "0").toUpperCase();
  return `Color(0x${a}${hex({ ...c, a: 1 }).slice(1).toUpperCase()})`;
}

function shapeOf(n: NativeNode): string | undefined {
  if (typeof n.radius === "number") return n.radius ? `RoundedCornerShape(${dp(n.radius)})` : undefined;
  if (n.radius) { const [a, b, c, d] = n.radius; return `RoundedCornerShape(topStart = ${dp(a)}, topEnd = ${dp(b)}, bottomEnd = ${dp(c)}, bottomStart = ${dp(d)})`; }
  return undefined;
}

function brush(ctx: Ctx, f: Extract<NativeFill, { type: "linear" }>): string {
  const stops = f.stops.map((s) => `${n2(s.at)}f to ${color(ctx, s.color)}`).join(", ");
  const dx = f.to.x - f.from.x, dy = f.to.y - f.from.y;
  if (Math.abs(dx) < 0.01) return dy >= 0 ? `Brush.verticalGradient(${stops})` : `Brush.verticalGradient(${stops}, startY = Float.POSITIVE_INFINITY, endY = 0f)`;
  if (Math.abs(dy) < 0.01) return dx >= 0 ? `Brush.horizontalGradient(${stops})` : `Brush.horizontalGradient(${stops}, startX = Float.POSITIVE_INFINITY, endX = 0f)`;
  return `Brush.linearGradient(${stops})`;
}

const ALIGN_H = { start: "Alignment.Start", center: "Alignment.CenterHorizontally", end: "Alignment.End", stretch: "Alignment.Start" } as const;
const ALIGN_V = { start: "Alignment.Top", center: "Alignment.CenterVertically", end: "Alignment.Bottom", stretch: "Alignment.Top" } as const;

function arrangement(s: NonNullable<NativeNode["stack"]>): string {
  if (s.justify === "between") return "Arrangement.SpaceBetween";
  const a = s.dir === "column" ? { start: "Alignment.Top", center: "Alignment.CenterVertically", end: "Alignment.Bottom" }[s.justify] : { start: "Alignment.Start", center: "Alignment.CenterHorizontally", end: "Alignment.End" }[s.justify];
  return s.gap ? `Arrangement.spacedBy(${dp(s.gap)}, ${a})` : s.justify === "start" ? (s.dir === "column" ? "Arrangement.Top" : "Arrangement.Start") : s.justify === "center" ? "Arrangement.Center" : s.dir === "column" ? "Arrangement.Bottom" : "Arrangement.End";
}

/** Modifier-Kette: Lage → Größe → Schatten → Hintergrund → Kontur → Zuschnitt → Klick → Scrollen → Innenabstand */
function modifier(ctx: Ctx, n: NativeNode, parent: NativeNode | undefined, isRoot: boolean): string[] {
  const m: string[] = [];
  const ps = parent?.stack;
  if (!ps && parent && n.abs) {
    const a = n.abs;
    const v = a.top === undefined && a.bottom !== undefined ? "Bottom" : "Top";
    const h = a.left === undefined && a.right !== undefined ? "End" : "Start";
    m.push(`.align(Alignment.${v}${h})`);
    m.push(`.padding(start = ${dp(a.left ?? 0)}, top = ${dp(a.top ?? 0)}, end = ${dp(a.right ?? 0)}, bottom = ${dp(a.bottom ?? 0)})`);
  }
  const axis = (k: "width" | "height", v: NativeNode["width"]) => {
    if (typeof v === "number") { m.push(`.${k}(${dp(v)})`); return; }
    if (v !== "fill" && !isRoot) return;
    if (isRoot) { m.push(k === "width" ? ".fillMaxWidth()" : ".fillMaxHeight()"); return; }
    const primary = ps && ((ps.dir === "row") === (k === "width"));
    if (primary) m.push(`.weight(${n2(n.grow ?? 1)}f)`);
    else m.push(k === "width" ? ".fillMaxWidth()" : ".fillMaxHeight()");
  };
  axis("width", n.width); axis("height", n.height);
  const shape = shapeOf(n);
  if (n.shadow) m.push(`.shadow(${dp(Math.max(1, n.shadow.blur / 2))}, ${shape ?? "RectangleShape"}, ambientColor = ${color(ctx, n.shadow.color)}, spotColor = ${color(ctx, n.shadow.color)})`);
  if (n.opacity !== undefined) m.push(`.alpha(${n2(n.opacity)}f)`);
  if (n.fill && n.kind !== "text") {
    if (n.fill.type === "color") m.push(`.background(${color(ctx, n.fill.color)}${shape ? `, ${shape}` : ""})`);
    else if (n.fill.type === "linear") m.push(`.background(${brush(ctx, n.fill)}${shape ? `, ${shape}` : ""})`);
    else {
      ctx.imports.add("androidx.compose.ui.draw.paint");
      if (shape) m.push(`.clip(${shape})`);
      m.push(`.paint(painterResource(R.drawable.${resName(n.fill.file)}), contentScale = ContentScale.${n.fill.mode === "contain" ? "Fit" : n.fill.mode === "cover" ? "Crop" : "FillBounds"})`);
    }
  }
  if (n.border) m.push(`.border(${dp(n.border.width)}, ${color(ctx, n.border.color)}${shape ? `, ${shape}` : ""})`);
  if (n.clip && n.fill?.type !== "image") m.push(`.clip(${shape ?? "RectangleShape"})`);
  if (n.onPress) {
    const p = n.onPress;
    const action = "navigate" in p && p.navigate ? `nav.go(${str(ctx.routeOf.get(p.navigate) ?? ctx.start)})` : "back" in p ? "nav.back()" : "url" in p ? `uri.openUri(${str(p.url)})` : "";
    if ("url" in p) ctx.usesUri = true;
    const hasText = (x: NativeNode): boolean => x.kind === "text" || x.children.some(hasText);
    m.push(`.clickable(role = Role.Button${hasText(n) ? "" : `, onClickLabel = ${str(n.label ?? n.name)}`}) { ${action} }`);
  }
  if (n.scroll) m.push(n.scroll === "horizontal" ? ".horizontalScroll(rememberScrollState())" : ".verticalScroll(rememberScrollState())");
  if (n.pad) {
    const { top, right, bottom, left } = n.pad;
    if (top === bottom && left === right && top === left) { if (top) m.push(`.padding(${dp(top)})`); }
    else if (top === bottom && left === right) m.push(`.padding(horizontal = ${dp(left)}, vertical = ${dp(top)})`);
    else m.push(`.padding(start = ${dp(left)}, top = ${dp(top)}, end = ${dp(right)}, bottom = ${dp(bottom)})`);
  }
  return m;
}

function modExpr(m: string[], pad: string, base = "Modifier"): string {
  if (!m.length) return base;
  if (m.length <= 2) return `${base}${m.join("")}`;
  return `${base}\n${m.map((x) => `${pad}        ${x}`).join("\n")}`;
}

function emit(ctx: Ctx, n: NativeNode, parent: NativeNode | undefined, depth: number, isRoot = false, decor = false): string {
  const pad = "    ".repeat(depth);
  const m = modifier(ctx, n, parent, isRoot);
  const head = n.component ? `${pad}// ${n.component.replace(/\n/g, " ")}\n` : "";
  if (n.kind === "text") {
    const t = n.text!;
    const args = [str(t.value), `modifier = ${modExpr(m, pad)}`, `color = ${color(ctx, t.color)}`, `fontSize = ${n2(t.size)}.sp`, `fontWeight = FontWeight(${Math.round(t.weight)})`];
    if (t.italic) args.push("fontStyle = FontStyle.Italic");
    if (t.align !== "left") args.push(`textAlign = TextAlign.${t.align === "center" ? "Center" : "End"}`);
    if (t.lineHeight) args.push(`lineHeight = ${n2(t.lineHeight)}.sp`);
    if (t.letterSpacing) args.push(`letterSpacing = ${n2(t.letterSpacing)}.sp`);
    const deco = [t.underline && "TextDecoration.Underline", t.strike && "TextDecoration.LineThrough"].filter(Boolean) as string[];
    if (deco.length) args.push(`textDecoration = ${deco.length > 1 ? `TextDecoration.combine(listOf(${deco.join(", ")}))` : deco[0]}`);
    if (t.maxLines) args.push(`maxLines = ${t.maxLines}`, "overflow = TextOverflow.Ellipsis");
    const value = t.upper ? `${str(t.value)}.uppercase()` : str(t.value);
    args[0] = value;
    return `${head}${pad}Text(\n${args.map((a) => `${pad}    ${a},`).join("\n")}\n${pad})`;
  }
  if (n.kind === "raster") {
    return `${head}${pad}Image(\n${pad}    painter = painterResource(R.drawable.${resName(n.raster!)}),\n${pad}    contentDescription = ${n.label && !decor ? str(n.label) : "null"},\n${pad}    modifier = ${modExpr(m, pad)},\n${pad}    contentScale = ContentScale.Fit,\n${pad})`;
  }
  const s = n.stack;
  const hasText = (x: NativeNode): boolean => x.kind === "text" || x.children.some(hasText);
  const inner = decor || (!!n.onPress && hasText(n));
  const kids = n.children.map((c) => emit(ctx, c, n, depth + 1, false, inner)).join("\n");
  let call: string;
  if (!s) call = `Box(modifier = ${modExpr(m, pad)})`;
  else if (s.dir === "column") call = `Column(\n${pad}    modifier = ${modExpr(m, pad)},\n${pad}    verticalArrangement = ${arrangement(s)},\n${pad}    horizontalAlignment = ${ALIGN_H[s.align]},\n${pad})`;
  else call = `${s.wrap ? "FlowRow" : "Row"}(\n${pad}    modifier = ${modExpr(m, pad)},\n${pad}    horizontalArrangement = ${arrangement(s)},\n${pad}    ${s.wrap ? `verticalArrangement = Arrangement.spacedBy(${dp(s.gap)})` : `verticalAlignment = ${ALIGN_V[s.align]}`},\n${pad})`;
  if (s?.wrap) ctx.imports.add("androidx.compose.foundation.layout.FlowRow");
  return kids ? `${head}${pad}${call} {\n${kids}\n${pad}}` : `${head}${pad}${call} {}`;
}

const IMPORTS = [
  "androidx.compose.foundation.Image", "androidx.compose.foundation.background", "androidx.compose.foundation.border", "androidx.compose.foundation.clickable",
  "androidx.compose.foundation.horizontalScroll", "androidx.compose.foundation.rememberScrollState", "androidx.compose.foundation.verticalScroll",
  "androidx.compose.foundation.layout.*", "androidx.compose.foundation.shape.RoundedCornerShape", "androidx.compose.material3.Text",
  "androidx.compose.runtime.Composable", "androidx.compose.ui.Alignment", "androidx.compose.ui.Modifier", "androidx.compose.ui.draw.alpha",
  "androidx.compose.ui.draw.clip", "androidx.compose.ui.draw.shadow", "androidx.compose.ui.graphics.Brush", "androidx.compose.ui.graphics.Color",
  "androidx.compose.ui.graphics.RectangleShape", "androidx.compose.ui.layout.ContentScale", "androidx.compose.ui.res.painterResource",
  "androidx.compose.ui.semantics.Role", "androidx.compose.ui.text.font.FontStyle", "androidx.compose.ui.text.font.FontWeight",
  "androidx.compose.ui.text.style.TextAlign", "androidx.compose.ui.text.style.TextDecoration", "androidx.compose.ui.text.style.TextOverflow",
  "androidx.compose.ui.tooling.preview.Preview", "androidx.compose.ui.unit.dp", "androidx.compose.ui.unit.sp",
];

function screenFile(ctx: Ctx, pkg: string, s: NativeScreen): string {
  ctx.usesUri = false;
  ctx.imports = new Set();
  const body = emit(ctx, s.root, undefined, 2, true);
  const bg = s.background ? color(ctx, s.background) : "Color.White";
  const imports = [...IMPORTS, ...ctx.imports, `${pkg}.R`, `${pkg}.theme.AppTheme`, `${pkg}.theme.LocalPalette`, `${pkg}.LocalNav`, ...(ctx.usesUri ? ["androidx.compose.ui.platform.LocalUriHandler"] : [])];
  return [
    `// Erzeugt von Moqli aus „${s.name.replace(/\n/g, " ")}“ – wird beim nächsten Export überschrieben.`,
    "@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)",
    "",
    `package ${pkg}.screens`,
    "",
    ...[...new Set(imports)].sort().map((i) => `import ${i}`),
    "",
    "@Composable",
    `fun ${s.ident}() {`,
    "    val palette = LocalPalette.current",
    "    val nav = LocalNav.current",
    ...(ctx.usesUri ? ["    val uri = LocalUriHandler.current"] : []),
    `    Box(Modifier.fillMaxSize().background(${bg})) {`,
    `        Box(Modifier.fillMaxSize().safeDrawingPadding()) {`,
    body.replace(/^/gm, "    "),
    "        }",
    "    }",
    "}",
    "",
    `@Preview(widthDp = ${Math.round(s.width)}, heightDp = ${Math.round(s.height)})`,
    "@Composable",
    `private fun ${s.ident}Preview() {`,
    `    AppTheme { ${s.ident}() }`,
    "}",
    "",
  ].join("\n").replace(/^(\s*)val nav = LocalNav.current\n/m, (all) => (body.includes("nav.") ? all : ""));
}

/** Compose-Ausschnitt für eine Ebene (Entwicklermodus); Navigation verweist auf die Routen des Projektexports */
export function composeSnippet(doc: Parameters<typeof buildNativeApp>[0], address: string): string {
  const pageId = pageOf(doc, address.split(";")[0]!);
  if (!pageId) return "// Ebene nicht gefunden";
  const app = buildNativeApp(doc, { pageId, components: true });
  const n = findNative(app, address);
  if (!n) return "// Diese Ebene liegt in keinem Bildschirm und keiner Komponente der Seite.";
  const routeOf = new Map(app.screens.map((s) => [s.id, s.route || "screen"]));
  const ctx: Ctx = { routeOf, start: routeOf.get(app.start) ?? "start", usesUri: false, imports: new Set() };
  const body = emit(ctx, { ...n, abs: undefined }, undefined, 0, false);
  const notes = [
    ...(body.includes("palette.") ? ["// braucht: val palette = LocalPalette.current"] : []),
    ...(body.includes("nav.") ? ["// braucht: val nav = LocalNav.current"] : []),
    ...(ctx.usesUri ? ["// braucht: val uri = LocalUriHandler.current"] : []),
  ];
  return [...notes, body].join("\n") + "\n";
}

export function buildComposeProject(doc: Parameters<typeof buildNativeApp>[0], opts: NativeOptions & { icon?: boolean }): NativeProject {
  const app = buildNativeApp(doc, opts);
  const pkg = `de.moqli.${app.ident.toLowerCase()}`;
  const dir = `app/src/main/java/${pkg.replace(/\./g, "/")}`;
  const res = "app/src/main/res";
  const routeOf = new Map<string, string>();
  const seen = new Set<string>();
  for (const s of app.screens) { let r = s.route || "screen"; const b = r; for (let i = 2; seen.has(r); i++) r = `${b}-${i}`; seen.add(r); routeOf.set(s.id, r); }
  const ctx: Ctx = { routeOf, start: routeOf.get(app.start)!, usesUri: false, imports: new Set() };
  const files: Record<string, string> = {};
  for (const s of app.screens) files[`${dir}/screens/${s.ident}.kt`] = screenFile(ctx, pkg, s);
  const startScreen = app.screens.find((s) => s.id === app.start)!;

  files[`${dir}/MainActivity.kt`] = [
    "// Erzeugt von Moqli. Einstieg, Navigation (NavHost) und Theme.",
    `package ${pkg}`,
    "",
    "import android.os.Bundle",
    "import androidx.activity.ComponentActivity",
    "import androidx.activity.compose.setContent",
    "import androidx.activity.enableEdgeToEdge",
    "import androidx.compose.animation.slideInHorizontally",
    "import androidx.compose.animation.slideOutHorizontally",
    "import androidx.compose.runtime.Composable",
    "import androidx.compose.runtime.CompositionLocalProvider",
    "import androidx.compose.runtime.remember",
    "import androidx.compose.runtime.staticCompositionLocalOf",
    "import androidx.navigation.NavHostController",
    "import androidx.navigation.compose.NavHost",
    "import androidx.navigation.compose.composable",
    "import androidx.navigation.compose.rememberNavController",
    `import ${pkg}.theme.AppTheme`,
    ...app.screens.map((s) => `import ${pkg}.screens.${s.ident}`),
    "",
    "/** Navigation für die Bildschirme: Start leert den Stapel, ein schon offener Bildschirm wird wieder obenauf gelegt */",
    "class AppNav(private val controller: NavHostController?) {",
    "    fun go(route: String) {",
    "        val c = controller ?: return",
    `        if (route == ${str(ctx.start)}) { c.popBackStack(${str(ctx.start)}, inclusive = false); return }`,
    "        if (!c.popBackStack(route, inclusive = false)) c.navigate(route) { launchSingleTop = true }",
    "    }",
    "",
    "    fun back() { controller?.popBackStack() }",
    "}",
    "",
    "val LocalNav = staticCompositionLocalOf { AppNav(null) }",
    "",
    "class MainActivity : ComponentActivity() {",
    "    override fun onCreate(savedInstanceState: Bundle?) {",
    "        super.onCreate(savedInstanceState)",
    "        enableEdgeToEdge()",
    "        setContent { AppTheme { App() } }",
    "    }",
    "}",
    "",
    "@Composable",
    "fun App() {",
    "    val controller = rememberNavController()",
    "    val nav = remember(controller) { AppNav(controller) }",
    "    CompositionLocalProvider(LocalNav provides nav) {",
    "        NavHost(",
    "            navController = controller,",
    `            startDestination = ${str(ctx.start)},`,
    "            enterTransition = { slideInHorizontally { it } },",
    "            exitTransition = { slideOutHorizontally { -it / 3 } },",
    "            popEnterTransition = { slideInHorizontally { -it / 3 } },",
    "            popExitTransition = { slideOutHorizontally { it } },",
    "        ) {",
    ...app.screens.map((s) => `            composable(${str(routeOf.get(s.id)!)}) { ${s.ident}() }`),
    "        }",
    "    }",
    "}",
    "",
  ].join("\n");

  const col = (c: Rgba) => `Color(0x${Math.round(c.a * 255).toString(16).padStart(2, "0").toUpperCase()}${hex({ ...c, a: 1 }).slice(1).toUpperCase()})`;
  files[`${dir}/theme/Theme.kt`] = [
    "// Erzeugt von Moqli. Farben aus den Variablen der Datei (Hell/Dunkel).",
    `package ${pkg}.theme`,
    "",
    "import androidx.compose.foundation.isSystemInDarkTheme",
    "import androidx.compose.material3.MaterialTheme",
    "import androidx.compose.material3.darkColorScheme",
    "import androidx.compose.material3.lightColorScheme",
    "import androidx.compose.runtime.Composable",
    "import androidx.compose.runtime.CompositionLocalProvider",
    "import androidx.compose.runtime.Immutable",
    "import androidx.compose.runtime.staticCompositionLocalOf",
    "import androidx.compose.ui.graphics.Color",
    "",
    "@Immutable",
    "data class AppPalette(",
    ...app.tokens.map((t) => `    /** ${t.name} */\n    val ${kIdent(t.ident)}: Color,`),
    ...(app.tokens.length ? [] : ["    val placeholder: Color = Color.Unspecified,"]),
    ")",
    "",
    `val LightPalette = AppPalette(${app.tokens.map((t) => `\n    ${kIdent(t.ident)} = ${col(t.light)},`).join("")}\n)`,
    "",
    `val DarkPalette = AppPalette(${app.tokens.map((t) => `\n    ${kIdent(t.ident)} = ${col(t.dark ?? t.light)},`).join("")}\n)`,
    "",
    "val LocalPalette = staticCompositionLocalOf { LightPalette }",
    "",
    "@Composable",
    "fun AppTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {",
    "    CompositionLocalProvider(LocalPalette provides if (dark) DarkPalette else LightPalette) {",
    "        MaterialTheme(colorScheme = if (dark) darkColorScheme() else lightColorScheme(), content = content)",
    "    }",
    "}",
    "",
  ].join("\n");

  files["settings.gradle.kts"] = [
    "pluginManagement {",
    "    repositories { google(); mavenCentral(); gradlePluginPortal() }",
    "}",
    "dependencyResolutionManagement {",
    "    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)",
    "    repositories { google(); mavenCentral() }",
    "}",
    `rootProject.name = ${JSON.stringify(app.name)}`,
    'include(":app")',
    "",
  ].join("\n");
  files["build.gradle.kts"] = [
    "plugins {",
    `    id("com.android.application") version "${V.agp}" apply false`,
    `    id("org.jetbrains.kotlin.plugin.compose") version "${V.kotlin}" apply false`,
    "}",
    "",
  ].join("\n");
  files["app/build.gradle.kts"] = [
    "plugins {",
    '    id("com.android.application")',
    '    id("org.jetbrains.kotlin.plugin.compose")',
    "}",
    "",
    "android {",
    `    namespace = "${pkg}"`,
    `    compileSdk = ${V.sdk}`,
    "    defaultConfig {",
    `        applicationId = "${pkg}"`,
    `        minSdk = ${V.minSdk}`,
    `        targetSdk = ${V.sdk}`,
    "        versionCode = 1",
    '        versionName = "1.0"',
    "    }",
    "    buildFeatures { compose = true }",
    "    compileOptions {",
    "        sourceCompatibility = JavaVersion.VERSION_17",
    "        targetCompatibility = JavaVersion.VERSION_17",
    "    }",
    "}",
    "",
    "dependencies {",
    `    val bom = platform("androidx.compose:compose-bom:${V.bom}")`,
    "    implementation(bom)",
    '    implementation("androidx.compose.ui:ui")',
    '    implementation("androidx.compose.foundation:foundation")',
    '    implementation("androidx.compose.material3:material3")',
    '    implementation("androidx.compose.ui:ui-tooling-preview")',
    '    debugImplementation("androidx.compose.ui:ui-tooling")',
    `    implementation("androidx.activity:activity-compose:${V.activity}")`,
    `    implementation("androidx.navigation:navigation-compose:${V.navigation}")`,
    "}",
    "",
  ].join("\n");
  files["gradle.properties"] = "org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8\nandroid.useAndroidX=true\n";
  files["gradle/wrapper/gradle-wrapper.properties"] = [
    "distributionBase=GRADLE_USER_HOME",
    "distributionPath=wrapper/dists",
    `distributionUrl=https\\://services.gradle.org/distributions/gradle-${V.gradle}-bin.zip`,
    "zipStoreBase=GRADLE_USER_HOME",
    "zipStorePath=wrapper/dists",
    "",
  ].join("\n");
  const iconAttrs = opts.icon ? '\n        android:icon="@mipmap/ic_launcher"\n        android:roundIcon="@mipmap/ic_launcher"' : "";
  files["app/src/main/AndroidManifest.xml"] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    "    <application",
    `        android:label="@string/app_name"${iconAttrs}`,
    '        android:supportsRtl="true"',
    '        android:theme="@style/Theme.App">',
    "        <activity",
    '            android:name=".MainActivity"',
    '            android:exported="true"',
    '            android:windowSoftInputMode="adjustResize">',
    "            <intent-filter>",
    '                <action android:name="android.intent.action.MAIN" />',
    '                <category android:name="android.intent.category.LAUNCHER" />',
    "            </intent-filter>",
    "        </activity>",
    "    </application>",
    "</manifest>",
    "",
  ].join("\n");
  const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/'/g, "\\'").replace(/"/g, '\\"');
  files[`${res}/values/strings.xml`] = `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <string name="app_name">${xmlEsc(app.name)}</string>\n</resources>\n`;
  files[`${res}/values/themes.xml`] = '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <style name="Theme.App" parent="android:Theme.Material.Light.NoActionBar" />\n</resources>\n';
  const bgHex = startScreen.background ? hex({ ...startScreen.background, a: 1 }) : "#FFFFFF";
  if (opts.icon) {
    files[`${res}/values/ic_launcher_background.xml`] = `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${bgHex.toUpperCase()}</color>\n</resources>\n`;
    files[`${res}/mipmap-anydpi-v26/ic_launcher.xml`] = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">',
      '    <background android:drawable="@color/ic_launcher_background" />',
      "    <!-- Icon im sicheren Bereich (66 %), damit Maskenformen nichts abschneiden -->",
      '    <foreground><inset android:drawable="@mipmap/ic_launcher_foreground" android:inset="16.7%" /></foreground>',
      '    <monochrome><inset android:drawable="@mipmap/ic_launcher_foreground" android:inset="16.7%" /></monochrome>',
      "</adaptive-icon>",
      "",
    ].join("\n");
  }

  const hashOf = new Map(Object.entries(app.images).map(([h, f]) => [f, h]));
  const ext = (f: string) => opts.imageExt?.(hashOf.get(f) ?? "") ?? "png";
  const custom = app.fonts.filter((f) => !/^(roboto|inter|sf pro|-apple-system|system-ui|helvetica|arial)/i.test(f));
  files["README.md"] = [
    `# ${app.name}`,
    "",
    "Erzeugt von Moqli als Android-App mit Jetpack Compose (Android 8+).",
    "",
    "In Android Studio öffnen (Ordner wählen) – oder auf der Kommandozeile mit installiertem Gradle:",
    "",
    "```bash", "gradle wrapper", "./gradlew installDebug", "```",
    "",
    "## Aufbau", "",
    "- `MainActivity.kt` – Einstieg, NavHost mit allen Bildschirmen, `LocalNav` für Navigation aus den Bildschirmen",
    "- `screens/` – Bildschirme aus dem Entwurf (werden beim nächsten Export überschrieben)",
    "- `theme/Theme.kt` – Farben aus den Variablen mit Hell/Dunkel (`LocalPalette`)",
    "- `res/drawable-*dpi/` – gerenderte Formen je Dichte, `res/drawable-nodpi/` – Bilder, `res/mipmap-*` – App-Icon (auch adaptiv)",
    "",
    ...(custom.length ? ["## Schriften", "", `Benutzt: ${custom.join(", ")}. Schriftdateien nach \`res/font/\` legen und als \`FontFamily(Font(R.font.…))\` einsetzen – bis dahin gilt die Systemschrift.`, ""] : []),
    ...(app.warnings.length ? ["## Hinweise", "", ...app.warnings.map((w) => `- ${w}`), ""] : []),
  ].join("\n");
  files[".gitignore"] = ".gradle/\nbuild/\nlocal.properties\n.idea/\n*.iml\n";

  return {
    base: `${app.ident}-android`, files,
    images: Object.entries(app.images).map(([hash, f]) => ({ hash, path: `${res}/drawable-nodpi/${resName(f)}.${ext(f)}` })),
    renders: app.rasters.map((r) => ({ nodeId: r.nodeId, width: r.width, height: r.height, outputs: DENSITIES.map(([d, scale]) => ({ scale, path: `${res}/drawable-${d}/${resName(r.file)}.png` })) })),
    icon: opts.icon ? [
      ...DENSITIES.map(([d, s]) => ({ path: `${res}/mipmap-${d}/ic_launcher.png`, size: 48 * s })),
      ...DENSITIES.map(([d, s]) => ({ path: `${res}/mipmap-${d}/ic_launcher_foreground.png`, size: 108 * s })),
      { path: "app/src/main/ic_launcher-playstore.png", size: 512 },
    ] : [],
    screens: app.screens.map((s) => ({ id: s.id, name: s.name, route: routeOf.get(s.id)! })),
    warnings: app.warnings,
  };
}

