/**
 * Text auf Pfad im Code-Export (Welle 17.4): CSS kann Text nicht an einem Pfad entlang setzen, darum steht er als
 * eingebettetes SVG mit `<textPath>` im JSX – mit einem Kommentar als Hinweis. Schrift, Größe und Farbe wie beim
 * übrigen Text; Ausrichtung, Startpunkt und Seite über die SVG-Attribute.
 */
import { textPathSvgParts, vectorToSvg, type Node } from "@moqli/model";

const round = (v: number) => Math.round(v * 100) / 100;
const q = (s: string) => JSON.stringify(s);

/** SVG-JSX für einen Text auf Pfad; `color` ist die CSS-Farbe der Füllung */
export function textPathJsx(n: Node, color: string | undefined, className: string | undefined, pad: string, uid: string): string | undefined {
  const t = n.text;
  if (!t?.path) return undefined;
  const parts = textPathSvgParts(t.path, t.style.textAlign, vectorToSvg);
  if (!parts) return undefined;
  const st = t.style;
  const w = Math.max(round(n.size.x), 0.01), h = Math.max(round(n.size.y), 0.01);
  const ls = st.letterSpacing.unit === "percent" ? (st.letterSpacing.value / 100) * st.fontSize : st.letterSpacing.value;
  const font = [
    `fontFamily=${q(`${st.fontFamily}, sans-serif`)}`, `fontSize={${round(st.fontSize)}}`,
    ...(st.fontWeight && st.fontWeight !== 400 ? [`fontWeight={${st.fontWeight}}`] : []),
    ...(/italic/i.test(st.fontStyle) ? [`fontStyle="italic"`] : []),
    ...(ls ? [`letterSpacing={${round(ls)}}`] : []),
    `fill=${q(color ?? "currentColor")}`,
  ].join(" ");
  const chars = t.characters.replace(/\r\n|[\n\r\u2028\u2029]/g, " ");
  const cls = className ? ` className=${q(className)}` : "";
  return `${pad}{/* Text auf Pfad: CSS kann Text nicht entlang eines Pfads setzen – darum als eingebettetes SVG (<textPath>) */}\n`
    + `${pad}<svg${cls} width={${w}} height={${h}} viewBox="0 0 ${w} ${h}" overflow="visible" role="img" aria-label={${q(chars)}}>`
    + `<defs><path id=${q(uid)} d=${q(parts.d)} /></defs>`
    + `<text ${font}><textPath href=${q(`#${uid}`)} startOffset={${parts.startOffset}} textAnchor=${q(parts.anchor)}${parts.baseline ? ` dominantBaseline=${q(parts.baseline)}` : ""}>{${q(chars)}}</textPath></text></svg>`;
}
