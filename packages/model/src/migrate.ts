/**
 * Dokumente älterer Modellversionen anheben. Wird beim Laden aufgerufen (Server und Browser);
 * gespeicherte Dateien bleiben unverändert, bis sie neu gespeichert werden.
 *
 * 0 → 1: Zeilenhöhe. Bis Version 0 übernahm der Import Figmas interne Einheiten unverändert:
 *   „percent“ war Prozent der natürlichen Zeilenhöhe (Figma-„Auto“ = 100), „auto“ mit Wert ≤ 10 ein Faktor
 *   auf die Schriftgröße (Figma „RAW“). Ab Version 1 gilt: „auto“ = natürliche Zeilenhöhe × Faktor
 *   (`value`, 0 = 1), „percent“ = Prozent der Schriftgröße, „px“ = Pixel.
 *
 * 1 → 2: Override-Pfade. Figma-Pfade nennen nur die Kette der Instanzen; ab Version 2 stehen alle Pfade
 *   vollständig (jede Ebene ab der Komponente), wie Moqli Ebenen in Instanzen adressiert.
 *
 * 2 → 3: Veraltete Textfelder aus Figma. Texte mit verknüpftem Textstil trugen am Knoten oft alte Werte
 *   (z. B. Fira Sans 36 statt 48), während Figma mit dem Stil gezeichnet hat. Passt der Stil zur Größe der
 *   gespeicherten Glyphen, gelten seine Werte; ohne passenden Stil gilt die Größe der Glyphen (Zeilenhöhe in px
 *   mitskaliert). Texte mit eigenen Größen in Abschnitten bleiben unverändert.
 *
 * 3 → 4: Vektoren ohne Geometrie. Für Komponenten aus Bibliotheken (interne Seite einer .fig) speichert Figma oft
 *   keine vorberechnete Geometrie, nur das Vektornetz; der Import legte dessen Pfade bloß für den Rückexport ab
 *   (ext.figma.vectorData.paths), gezeichnet wurde nichts – leere Symbole, z. B. die Fluent-Icons im Designsystem. Gefüllte
 *   Vektoren ohne Geometrie bekommen ihre Füllgeometrie aus diesen Pfaden.
 *
 * 4 → 5: dasselbe für Live- und Browser-Dokumente. Sie tragen keine Figma-Rohdaten (auch kein Vektornetz), 3 → 4
 *   griff dort ins Leere. Der Server übernimmt beim Laden die Geometrie aus dem vollständigen Dokument
 *   (`geometryFromFull`); im Modell selbst ist der Schritt leer.
 */
import type { GeometryPath, MoqliDocument, Node, TextStyle } from "./index.ts";
import { normalizeOverridePaths } from "./overridepaths.ts";
import { unpackGlyphs } from "./glyphpack.ts";

export const MODEL_VERSION = 5;

export function lineHeightV1(lh: TextStyle["lineHeight"]): TextStyle["lineHeight"] {
  if (lh.unit === "percent") return { unit: "auto", value: lh.value === 100 ? 0 : lh.value / 100 };
  if (lh.unit === "auto") return lh.value > 0 && lh.value <= 10 ? { unit: "percent", value: Math.round(lh.value * 10000) / 100 } : { unit: "auto", value: 0 };
  return lh;
}

function migrateText<T extends { style: TextStyle }>(t: T): T {
  return { ...t, style: { ...t.style, lineHeight: lineHeightV1(t.style.lineHeight) } };
}

function migrateNode(n: Node): Node {
  let out = n;
  if (n.text) out = { ...out, text: migrateText(n.text) };
  const fixOverrides = (list: NonNullable<Node["derived"]>["instance"]) =>
    list?.map((o) => (o.props.text?.style ? { ...o, props: { ...o.props, text: migrateText(o.props.text) } } : o));
  if (n.component?.overrides.some((o) => o.props.text?.style)) out = { ...out, component: { ...n.component, overrides: fixOverrides(n.component.overrides)! } };
  if (n.derived?.instance?.some((o) => o.props.text?.style)) out = { ...out, derived: { ...n.derived, instance: fixOverrides(n.derived.instance) } };
  return out;
}

/** Häufigste Schriftgröße der gespeicherten Glyphen */
export function glyphFontSize(n: Node): number | undefined {
  const count = new Map<number, number>();
  for (const g of n.derived?.text?.glyphs ?? []) if (g.fontSize > 0) count.set(g.fontSize, (count.get(g.fontSize) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** Textstil eines Knotens an Figmas tatsächlichen Satz angleichen (siehe 2 → 3); undefined = nichts zu tun */
export function fixStaleTextStyle(doc: Pick<MoqliDocument, "styles">, n: Node): Node | undefined {
  const t = n.text;
  const glyph = t ? glyphFontSize(n) : undefined;
  if (!t || glyph === undefined || Math.abs(t.style.fontSize - glyph) < 0.01) return undefined;
  if (t.runs?.some((r) => r.style?.fontSize !== undefined)) return undefined;
  const ref = n.styleRefs?.text ? doc.styles?.[n.styleRefs.text]?.text : undefined;
  if (ref && Math.abs(ref.fontSize - glyph) < 0.01) {
    const { textAlign: _a, verticalAlign: _v, ...fromStyle } = ref;
    return { ...n, text: { ...t, style: { ...t.style, ...fromStyle } } };
  }
  const lh = t.style.lineHeight.unit === "px" && t.style.fontSize > 0 ? { ...t.style.lineHeight, value: Math.round(t.style.lineHeight.value * glyph / t.style.fontSize * 100) / 100 } : t.style.lineHeight;
  return { ...n, text: { ...t, style: { ...t.style, fontSize: glyph, lineHeight: lh } } };
}

/**
 * Füllgeometrie aus dem Vektornetz (siehe 3 → 4): nur für gefüllte Vektoren ohne vorberechnete Geometrie und nur
 * geschlossene Bereiche (offene Linien bräuchten eine Kontur-Geometrie). Pfad-IDs hängen an der Knoten-ID.
 */
export function networkFillGeometry(n: Node): { fillGeometry: GeometryPath[]; paths: Record<string, string> } | undefined {
  if (n.derived?.fillGeometry?.length || n.derived?.strokeGeometry?.length) return undefined;
  if (n.type !== "vector" || !n.fills?.some((f) => f.visible)) return undefined;
  const vd = (n.ext?.figma as Record<string, unknown> | undefined)?.["vectorData"] as { paths?: { windingRule?: string; d?: string }[] } | undefined;
  const closed = (vd?.paths ?? []).filter((x) => typeof x.d === "string" && x.d && (x.windingRule === "NONZERO" || x.windingRule === "EVENODD"));
  if (!closed.length) return undefined;
  const paths: Record<string, string> = {};
  const fillGeometry = closed.map((x, i): GeometryPath => {
    const pathId = `vn:${n.id}:${i}`;
    paths[pathId] = x.d!;
    return { pathId, windingRule: x.windingRule === "EVENODD" ? "evenodd" : "nonzero" };
  });
  return { fillGeometry, paths };
}

/**
 * Geometrie aus dem vollständigen Dokument (siehe 4 → 5) für ein Dokument ohne Figma-Rohdaten: je Vektor ohne
 * Geometrie, den das vollständige Dokument mit gleicher ID und Größe gezeichnet hat. Liefert nur die Änderungen.
 */
export function geometryFromFull(full: MoqliDocument, target: MoqliDocument): { derived: Record<string, NonNullable<Node["derived"]>>; paths: Record<string, string> } | undefined {
  const done = migrateDocument(full);
  const derived: Record<string, NonNullable<Node["derived"]>> = {};
  const paths: Record<string, string> = {};
  for (const [id, n] of Object.entries(target.nodes)) {
    if (n.type !== "vector" || n.derived?.fillGeometry?.length || n.derived?.strokeGeometry?.length) continue;
    const f = done.nodes[id];
    const geo = f?.type === "vector" ? f.derived?.fillGeometry : undefined;
    if (!geo?.length || Math.abs(f!.size.x - n.size.x) > 0.01 || Math.abs(f!.size.y - n.size.y) > 0.01) continue;
    if (geo.some((g) => done.paths[g.pathId] === undefined)) continue;
    derived[id] = { ...n.derived, fillGeometry: geo };
    for (const g of geo) if (target.paths[g.pathId] === undefined) paths[g.pathId] = done.paths[g.pathId]!;
  }
  return Object.keys(derived).length ? { derived, paths } : undefined;
}

/** Dokument auf die aktuelle Modellversion bringen (unverändert, wenn schon aktuell). */
export function migrateDocument(packed: MoqliDocument): MoqliDocument {
  // gepackt übertragene Glyphen (siehe glyphpack.ts) zuerst entpacken
  const doc = unpackGlyphs(packed);
  if (doc.modelVersion >= MODEL_VERSION) return doc;
  let out = doc;
  if (doc.modelVersion < 1) {
    const nodes: MoqliDocument["nodes"] = {};
    for (const [id, n] of Object.entries(doc.nodes)) nodes[id] = migrateNode(n);
    out = { ...out, nodes };
  }
  if (doc.modelVersion < 2) out = normalizeOverridePaths(out).doc;
  if (doc.modelVersion < 3) {
    let nodes: MoqliDocument["nodes"] | undefined;
    for (const [id, n] of Object.entries(out.nodes)) {
      const f = fixStaleTextStyle(out, n);
      if (f) (nodes ??= { ...out.nodes })[id] = f;
    }
    if (nodes) out = { ...out, nodes };
  }
  if (doc.modelVersion < 4) {
    let nodes: MoqliDocument["nodes"] | undefined;
    let paths: MoqliDocument["paths"] | undefined;
    for (const [id, n] of Object.entries(out.nodes)) {
      const g = networkFillGeometry(n);
      if (!g) continue;
      (nodes ??= { ...out.nodes })[id] = { ...n, derived: { ...n.derived, fillGeometry: g.fillGeometry } };
      Object.assign((paths ??= { ...out.paths }), g.paths);
    }
    if (nodes) out = { ...out, nodes, paths: paths! };
  }
  return { ...out, modelVersion: MODEL_VERSION };
}
