/**
 * Winzige, selbst erzeugte Figma-Dateien (.fig) für die Import-Tests – ohne eingecheckte Testdateien.
 * Aufbau wie eine echte Datei: Prelude „fig-kiwi“, Version, zwei Deflate-Chunks (binäres Kiwi-Schema und Message).
 * Das Schema enthält nur die Felder, die der Moqli-Import für einfache Ebenen braucht (Typ, Name, Eltern, Größe, Lage,
 * Füllung); das genügt für Seiten, Frames, Rechtecke und übersprungene Typen (Notizzettel, Widget) im Importbericht.
 */
import { deflateSync, zipSync } from "fflate";
import { randomBytes } from "node:crypto";
import { compileSchema, encodeBinarySchema, parseSchema } from "kiwi-schema";

const SCHEMA = `
enum NodeType { NONE = 0; DOCUMENT = 1; CANVAS = 2; FRAME = 3; RECTANGLE = 4; STICKY = 5; WIDGET = 6; ELLIPSE = 7; }
enum NodePhase { CREATED = 0; REMOVED = 1; }
enum PaintType { SOLID = 0; }
enum MessageType { NODE_CHANGES = 0; }
enum EffectType { DROP_SHADOW = 0; REPEAT = 1; }
struct GUID { uint sessionID; uint localID; }
struct Color { float r; float g; float b; float a; }
struct Vector { float x; float y; }
struct Matrix { float m00; float m01; float m02; float m10; float m11; float m12; }
message ParentIndex { GUID guid = 1; string position = 2; }
message Paint { PaintType type = 1; Color color = 2; float opacity = 3; bool visible = 4; }
message Effect { EffectType type = 1; bool visible = 2; }
enum AnnotationPropertyType { FILL = 0; WIDTH = 1; HEIGHT = 2; }
message AnnotationProperty { AnnotationPropertyType type = 1; }
message Annotation { string label = 1; AnnotationProperty[] properties = 2; }
message NodeChange {
  GUID guid = 1; NodePhase phase = 2; ParentIndex parentIndex = 3; NodeType type = 4; string name = 5;
  bool visible = 6; float opacity = 7; Vector size = 8; Matrix transform = 9; Paint[] fillPaints = 10; Effect[] effects = 11;
  Annotation[] annotations = 12;
}
message Message { MessageType type = 1; NodeChange[] nodeChanges = 2; }
`;

export type FigTyp = "FRAME" | "RECTANGLE" | "ELLIPSE" | "STICKY" | "WIDGET";
export interface FigEbene {
  typ: FigTyp; name: string; x?: number; y?: number; breite?: number; hoehe?: number; farbe?: [number, number, number]; kinder?: FigEbene[];
  /** Effekt, den Moqli nicht kennt (erscheint im Importbericht mit Verweis auf diese Ebene) */
  unbekannterEffekt?: boolean;
  /** Dev-Mode-Annotation aus Figma (Text, angeheftete Eigenschaften) */
  annotation?: { text: string; eigenschaften?: ("FILL" | "WIDTH" | "HEIGHT")[] };
}
export interface FigSeite { name: string; ebenen: FigEbene[] }

function u32(n: number) { return new Uint8Array(new Uint32Array([n]).buffer); }

/** Erzeugt eine gültige .fig mit den angegebenen Seiten und Ebenen */
export function figDatei(seiten: FigSeite[]): Uint8Array {
  const schema = parseSchema(SCHEMA);
  const compiled = compileSchema(schema) as { encodeMessage(m: unknown): Uint8Array };
  let id = 0;
  const g = (l: number) => ({ sessionID: 1, localID: l });
  const pos = (i: number) => String.fromCharCode(33 + i);
  const nodes: unknown[] = [];
  const basis = (l: number) => ({ guid: g(l), phase: "CREATED", visible: true, opacity: 1 });
  const doc = id++;
  nodes.push({ ...basis(doc), type: "DOCUMENT", name: "Document", size: { x: 0, y: 0 }, transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 } });
  const ebene = (e: FigEbene, eltern: number, i: number) => {
    const l = id++;
    const [r, gr, b] = e.farbe ?? [0.2, 0.4, 1];
    nodes.push({
      ...basis(l), type: e.typ, name: e.name, parentIndex: { guid: g(eltern), position: pos(i) },
      size: { x: e.breite ?? 100, y: e.hoehe ?? 100 }, transform: { m00: 1, m01: 0, m02: e.x ?? 0, m10: 0, m11: 1, m12: e.y ?? 0 },
      fillPaints: e.typ === "STICKY" || e.typ === "WIDGET" ? [] : [{ type: "SOLID", color: { r, g: gr, b, a: 1 }, opacity: 1, visible: true }],
      ...(e.unbekannterEffekt ? { effects: [{ type: "REPEAT", visible: true }] } : {}),
      ...(e.annotation ? { annotations: [{ label: `<p><span style="white-space: pre-wrap;">${e.annotation.text}</span></p>`, properties: (e.annotation.eigenschaften ?? []).map((type) => ({ type })) }] } : {}),
    });
    (e.kinder ?? []).forEach((k, j) => ebene(k, l, j));
  };
  seiten.forEach((s, i) => {
    const l = id++;
    nodes.push({ ...basis(l), type: "CANVAS", name: s.name, parentIndex: { guid: g(doc), position: pos(i) }, size: { x: 0, y: 0 }, transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 } });
    s.ebenen.forEach((e, j) => ebene(e, l, j));
  });
  const message = compiled.encodeMessage({ type: "NODE_CHANGES", nodeChanges: nodes });
  const chunks = [encodeBinarySchema(schema), message].map((c) => deflateSync(c));
  const teile = [new TextEncoder().encode("fig-kiwi"), u32(48), ...chunks.flatMap((c) => [u32(c.length), c])];
  const out = new Uint8Array(teile.reduce((s, t) => s + t.length, 0));
  let o = 0;
  for (const t of teile) { out.set(t, o); o += t.length; }
  return out;
}

/**
 * Dieselbe Datei im ZIP-Format (wie Figmas „Lokale Kopie“ mit Bildern), aufgefüllt mit einem nicht
 * komprimierbaren Bild der angegebenen Größe – für Fortschrittsanzeige und Hinweise zu großen Dateien.
 */
export function figZip(canvas: Uint8Array, fuellBytes: number): Uint8Array {
  return zipSync({
    "canvas.fig": [canvas, { level: 0 }],
    "meta.json": new TextEncoder().encode(JSON.stringify({ file_name: "E2E" })),
    "images/e2e0000000000000000000000000000000000000": [new Uint8Array(randomBytes(fuellBytes)), { level: 0 }],
  });
}

/** Standard-Testdatei: zwei Seiten, ein Frame mit Rechteck, dazu ein Notizzettel und ein Widget (Importbericht) */
export function testFig(): Uint8Array {
  return figDatei([
    { name: "Start", ebenen: [
      { typ: "FRAME", name: "Startseite", breite: 375, hoehe: 812, farbe: [1, 1, 1], annotation: { text: "Kopf bleibt beim Scrollen stehen", eigenschaften: ["WIDTH"] }, kinder: [{ typ: "RECTANGLE", name: "Kachel", x: 16, y: 24, breite: 120, hoehe: 80, unbekannterEffekt: true }] },
      { typ: "STICKY", name: "Idee", x: 500, breite: 200, hoehe: 200 },
      { typ: "WIDGET", name: "Abstimmung", x: 800, breite: 200, hoehe: 200 },
    ] },
    { name: "Details", ebenen: [{ typ: "FRAME", name: "Detail", breite: 375, hoehe: 812, farbe: [0.95, 0.95, 0.95] }] },
  ]);
}
