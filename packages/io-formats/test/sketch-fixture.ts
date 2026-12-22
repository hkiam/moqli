/** Kleine, von Hand gebaute Sketch-Datei für Tests (Format wie Sketch 2025, Dateiformat 150) */
import { strToU8, zipSync } from "fflate";

export const PNG_1PX = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"));

const c = (red: number, green: number, blue: number, alpha = 1, swatchID?: string) => ({ _class: "color", red, green, blue, alpha, ...(swatchID ? { swatchID } : {}) });
const frame = (x: number, y: number, width: number, height: number) => ({ _class: "rect", x, y, width, height });
const fill = (color: ReturnType<typeof c>) => ({ _class: "fill", isEnabled: true, fillType: 0, color, contextSettings: { _class: "graphicsContextSettings", blendMode: 0, opacity: 1 } });
const style = (extra: Record<string, unknown> = {}) => ({ _class: "style", fills: [], borders: [], shadows: [], innerShadows: [], contextSettings: { _class: "graphicsContextSettings", blendMode: 0, opacity: 1 }, ...extra });
const pt = (x: number, y: number, extra: Record<string, unknown> = {}) => ({ _class: "curvePoint", cornerRadius: 0, curveFrom: `{${x}, ${y}}`, curveTo: `{${x}, ${y}}`, point: `{${x}, ${y}}`, hasCurveFrom: false, hasCurveTo: false, ...extra });
const rectPoints = (r = 0) => [pt(0, 0, { cornerRadius: r }), pt(1, 0, { cornerRadius: r }), pt(1, 1, { cornerRadius: r }), pt(0, 1, { cornerRadius: r })];
const font = (name: string, size: number) => ({ _class: "fontDescriptor", attributes: { name, size } });
const textAttrs = (name: string, size: number, color: ReturnType<typeof c>, align = 0, lineHeight?: number) => ({
  MSAttributedStringFontAttribute: font(name, size), MSAttributedStringColorAttribute: color, kerning: 0,
  paragraphStyle: { _class: "paragraphStyle", alignment: align, ...(lineHeight ? { maximumLineHeight: lineHeight, minimumLineHeight: lineHeight } : {}) },
});

export function buildSketchFixture(): Uint8Array {
  const swatch = { _class: "swatch", do_objectID: "SW-1", name: "Marke/Primär", value: c(0.2, 0.4, 0.9) };
  const master = {
    _class: "symbolMaster", do_objectID: "MASTER-1", symbolID: "SYM-1", name: "Button", isVisible: true, frame: frame(0, 0, 120, 40),
    resizingConstraint: 63, hasBackgroundColor: false, style: style(), layers: [
      { _class: "rectangle", do_objectID: "BTN-BG", name: "Hintergrund", isVisible: true, frame: frame(0, 0, 120, 40), resizingConstraint: 18 ^ 18 /* links+rechts+oben+unten fixiert */, points: rectPoints(8), style: style({ fills: [fill(c(0.2, 0.4, 0.9, 1, "SW-1"))] }) },
      { _class: "text", do_objectID: "BTN-LABEL", name: "Beschriftung", isVisible: true, frame: frame(20, 10, 80, 20), resizingConstraint: 18, textBehaviour: 1,
        attributedString: { _class: "attributedString", string: "Senden", attributes: [{ _class: "stringAttribute", location: 0, length: 6, attributes: textAttrs("Inter-SemiBold", 14, c(1, 1, 1), 2, 20) }] },
        style: style({ textStyle: { _class: "textStyle", verticalAlignment: 1, encodedAttributes: textAttrs("Inter-SemiBold", 14, c(1, 1, 1), 2, 20) } }) },
    ],
  };
  const page1 = {
    _class: "page", do_objectID: "PAGE-1", name: "Start", layers: [
      {
        _class: "artboard", do_objectID: "AB-1", name: "Anmeldung", isVisible: true, isFlowHome: true, frame: frame(0, 0, 375, 667), hasBackgroundColor: true, backgroundColor: c(1, 1, 1), style: style(),
        layers: [
          { _class: "rectangle", do_objectID: "R-1", name: "Karte", isVisible: true, frame: frame(16, 80, 343, 200), rotation: 0, points: rectPoints(12), resizingConstraint: 63 ^ 4 ^ 1 /* links+rechts */,
            style: style({ fills: [fill(c(0.95, 0.95, 0.97))], borders: [{ _class: "border", isEnabled: true, fillType: 0, color: c(0.8, 0.8, 0.85), position: 1, thickness: 1 }],
              shadows: [{ _class: "shadow", isEnabled: true, color: c(0, 0, 0, 0.2), offsetX: 0, offsetY: 4, blurRadius: 12, spread: 0 }] }) },
          { _class: "oval", do_objectID: "O-1", name: "Avatar", isVisible: true, frame: frame(32, 96, 48, 48), points: [],
            style: style({ fills: [{ _class: "fill", isEnabled: true, fillType: 1, gradient: { _class: "gradient", gradientType: 0, from: "{0.5, 0}", to: "{0.5, 1}", stops: [{ _class: "gradientStop", position: 0, color: c(1, 0, 0) }, { _class: "gradientStop", position: 1, color: c(0, 0, 1) }] }, contextSettings: { opacity: 1, blendMode: 0 } }] }) },
          { _class: "shapePath", do_objectID: "V-1", name: "Dreieck", isVisible: true, isClosed: true, frame: frame(100, 100, 40, 30), rotation: 90, points: [pt(0.5, 0), pt(1, 1, { hasCurveTo: true, curveTo: "{1, 0.5}" }), pt(0, 1)], style: style({ fills: [fill(c(0, 0.6, 0.3))] }) },
          { _class: "text", do_objectID: "T-1", name: "Titel", isVisible: true, frame: frame(16, 24, 200, 30), textBehaviour: 0,
            attributedString: { _class: "attributedString", string: "Hallo Welt", attributes: [
              { _class: "stringAttribute", location: 0, length: 6, attributes: textAttrs("Inter-Bold", 24, c(0.1, 0.1, 0.1)) },
              { _class: "stringAttribute", location: 6, length: 4, attributes: textAttrs("Inter-Regular", 24, c(0.9, 0.1, 0.1)) },
            ] }, style: style({ textStyle: { _class: "textStyle", verticalAlignment: 0, encodedAttributes: textAttrs("Inter-Bold", 24, c(0.1, 0.1, 0.1)) } }) },
          { _class: "bitmap", do_objectID: "B-1", name: "Foto", isVisible: true, frame: frame(200, 96, 64, 64), image: { _class: "MSJSONFileReference", _ref_class: "MSImageData", _ref: "images/abc123.png" }, style: style() },
          { _class: "symbolInstance", do_objectID: "I-1", name: "Button breit", isVisible: true, symbolID: "SYM-1", frame: frame(16, 600, 240, 40), style: style(),
            overrideValues: [{ _class: "overrideValue", overrideName: "BTN-LABEL_stringValue", value: "Jetzt anmelden" }], flow: { _class: "MSImmutableFlowConnection", destinationArtboardID: "AB-2", animationType: 0 } },
          { _class: "shapeGroup", do_objectID: "SG-1", name: "Ring", isVisible: true, frame: frame(300, 20, 40, 40), style: style({ fills: [fill(c(0.5, 0.5, 0.5))] }), layers: [
            { _class: "oval", do_objectID: "SG-A", name: "außen", isVisible: true, frame: frame(0, 0, 40, 40), booleanOperation: -1, points: [], style: style() },
            { _class: "oval", do_objectID: "SG-B", name: "innen", isVisible: true, frame: frame(10, 10, 20, 20), booleanOperation: 1, points: [], style: style() },
          ] },
          { _class: "group", do_objectID: "G-1", name: "Maskiert", isVisible: true, frame: frame(16, 300, 100, 100), style: style(), layers: [
            { _class: "oval", do_objectID: "M-1", name: "Maske", isVisible: true, hasClippingMask: true, clippingMaskMode: 0, frame: frame(0, 0, 100, 100), points: [], style: style({ fills: [fill(c(0, 0, 0))] }) },
            { _class: "rectangle", do_objectID: "M-2", name: "Inhalt", isVisible: true, frame: frame(0, 0, 100, 100), points: rectPoints(), style: style({ fills: [fill(c(1, 0.8, 0))] }) },
          ] },
          { _class: "slice", do_objectID: "S-1", name: "Export", isVisible: true, frame: frame(0, 0, 10, 10) },
        ],
      },
      {
        _class: "artboard", do_objectID: "AB-2", name: "Willkommen", isVisible: true, frame: frame(475, 0, 375, 667), hasBackgroundColor: true, backgroundColor: c(0.98, 0.98, 1), style: style(),
        layers: [
          { _class: "MSImmutableHotspotLayer", do_objectID: "H-1", name: "Zurück", isVisible: true, frame: frame(0, 0, 80, 44), flow: { _class: "MSImmutableFlowConnection", destinationArtboardID: "back", animationType: -1 } },
        ],
      },
    ],
  };
  const page2 = { _class: "page", do_objectID: "PAGE-2", name: "Symbole", layers: [master] };
  const document = {
    _class: "document", do_objectID: "DOC-1", assets: { _class: "assetCollection" }, sharedSwatches: { _class: "swatchContainer", objects: [swatch] },
    layerStyles: { _class: "sharedStyleContainer", objects: [{ _class: "sharedStyle", do_objectID: "LS-1", name: "Karte/Standard", value: style({ fills: [fill(c(0.95, 0.95, 0.97))] }) }] },
    layerTextStyles: { _class: "sharedTextStyleContainer", objects: [{ _class: "sharedStyle", do_objectID: "TS-1", name: "Überschrift", value: style({ textStyle: { _class: "textStyle", encodedAttributes: textAttrs("Inter-Bold", 24, c(0, 0, 0)) } }) }] },
    foreignSymbols: [], pages: [{ _class: "MSJSONFileReference", _ref_class: "MSImmutablePage", _ref: "pages/PAGE-1" }, { _class: "MSJSONFileReference", _ref_class: "MSImmutablePage", _ref: "pages/PAGE-2" }],
  };
  const meta = { commit: "test", appVersion: "2025.1", version: 150, compatibilityVersion: 99, app: "com.bohemiancoding.sketch3", pagesAndArtboards: {} };
  return zipSync({
    "document.json": strToU8(JSON.stringify(document)),
    "meta.json": strToU8(JSON.stringify(meta)),
    "user.json": strToU8("{}"),
    "pages/PAGE-1.json": strToU8(JSON.stringify(page1)),
    "pages/PAGE-2.json": strToU8(JSON.stringify(page2)),
    "images/abc123.png": PNG_1PX,
    "previews/preview.png": PNG_1PX,
  });
}
