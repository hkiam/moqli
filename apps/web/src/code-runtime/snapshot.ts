/**
 * Misst das gerenderte DOM einer Code-Ebene aus (läuft im abgeschotteten iframe) und liefert eine reine
 * Objektbeschreibung für „Designs extrahieren“ (siehe ../codeextract.ts). Lage relativ zur Wurzel in CSS-Pixeln.
 */
import type { DomBox, DomStyle } from "../codeextract.ts";

const MAX_BOXES = 600;
const px = (v: string) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const SKIP = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "HEAD", "META", "LINK"]);

function styleOf(cs: CSSStyleDeclaration, textOnly = false): DomStyle {
  const s: DomStyle = {
    color: cs.color,
    fontFamily: cs.fontFamily,
    fontSize: px(cs.fontSize),
    fontWeight: Number(cs.fontWeight) || 400,
    fontStyle: cs.fontStyle,
    ...(cs.lineHeight !== "normal" ? { lineHeight: px(cs.lineHeight) } : {}),
    ...(cs.letterSpacing !== "normal" && px(cs.letterSpacing) ? { letterSpacing: px(cs.letterSpacing) } : {}),
    textAlign: cs.textAlign,
  };
  if (textOnly) return s;
  return {
    ...s,
    background: cs.backgroundColor,
    borderWidth: [px(cs.borderTopWidth), px(cs.borderRightWidth), px(cs.borderBottomWidth), px(cs.borderLeftWidth)],
    borderColor: cs.borderTopStyle !== "none" ? cs.borderTopColor : cs.borderLeftStyle !== "none" ? cs.borderLeftColor : undefined,
    radius: [px(cs.borderTopLeftRadius), px(cs.borderTopRightRadius), px(cs.borderBottomRightRadius), px(cs.borderBottomLeftRadius)],
    opacity: Number(cs.opacity),
    boxShadow: cs.boxShadow,
    display: cs.display,
    position: cs.position,
    flexDirection: cs.flexDirection,
    flexWrap: cs.flexWrap,
    flexGrow: Number(cs.flexGrow) || 0,
    alignSelf: cs.alignSelf,
    justifyContent: cs.justifyContent,
    alignItems: cs.alignItems,
    rowGap: px(cs.rowGap),
    columnGap: px(cs.columnGap),
    padding: [px(cs.paddingTop), px(cs.paddingRight), px(cs.paddingBottom), px(cs.paddingLeft)],
    overflowHidden: cs.overflow === "hidden" || cs.overflowX === "hidden",
  };
}

/** Element ohne eigenes Aussehen, das nur Inline-Text enthält (z. B. <b>, <span>) */
function plainInline(el: Element, win: Window): boolean {
  const cs = win.getComputedStyle(el);
  if (!cs.display.startsWith("inline") || cs.display === "inline-block" || cs.display === "inline-flex") return false;
  const bg = cs.backgroundColor;
  if (bg && bg !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(bg)) return false;
  if (px(cs.borderTopWidth) || px(cs.borderLeftWidth)) return false;
  return [...el.children].every((c) => plainInline(c, win));
}

export function snapshotDom(root: HTMLElement): DomBox | undefined {
  const doc = root.ownerDocument, win = doc.defaultView!;
  const base = root.getBoundingClientRect();
  let count = 0;
  const rel = (r: DOMRect) => ({ x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height });
  const textRect = (nodes: Node[]) => {
    const range = doc.createRange();
    range.setStartBefore(nodes[0]!);
    range.setEndAfter(nodes[nodes.length - 1]!);
    return rel(range.getBoundingClientRect());
  };
  const label = (el: Element) => el.getAttribute("aria-label") ?? (el.id || undefined) ?? (typeof el.className === "string" && el.className.trim() ? el.className.trim().split(/\s+/)[0] : undefined);

  const walk = (el: Element): DomBox | undefined => {
    if (SKIP.has(el.tagName) || ++count > MAX_BOXES) return undefined;
    const cs = win.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return undefined;
    const r = el.getBoundingClientRect();
    const box: DomBox = { tag: el.tagName.toLowerCase(), ...rel(r), style: styleOf(cs), children: [] };
    const l = label(el);
    if (l) box.label = l.slice(0, 60);
    const nodes = [...el.childNodes];
    // nur Text (auch mit Inline-Auszeichnung ohne eigenes Aussehen): als ein Text
    if (el.textContent!.trim() && [...el.children].every((c) => plainInline(c, win))) {
      const value = (el as HTMLElement).innerText ?? el.textContent ?? "";
      if (value.trim() && nodes.length) box.text = { value, ...textRect(nodes) };
      return box;
    }
    // gemischt: Textstücke als eigene Kinder (#text), Elemente rekursiv
    for (const n of nodes) {
      if (n.nodeType === 3) {
        if (!n.textContent!.trim()) continue;
        const t = textRect([n]);
        box.children.push({ tag: "#text", ...t, style: styleOf(cs, true), text: { value: n.textContent!, ...t }, children: [] });
      } else if (n.nodeType === 1) {
        const c = walk(n as Element);
        if (c) box.children.push(c);
      }
    }
    return box;
  };

  // Wurzel: das erste Element der Komponente in voller Ebenengröße, sonst der Host selbst
  const first = root.children.length === 1 ? root.children[0]! : undefined;
  const top = walk(root);
  if (!top) return undefined;
  if (first && top.children.length === 1) {
    const only = top.children[0]!;
    // füllt die Komponente die Ebene aus, ist sie die Wurzel (mit ihrem Aussehen)
    if (Math.abs(only.w - top.w) < 1 && Math.abs(only.h - top.h) < 1) return only;
  }
  return top;
}
