/**
 * Minimap unten links auf der Fläche: Vorschaubild der ganzen Seite (aus den Bildern der Szene, auf der CPU
 * gerendert) und der sichtbare Ausschnitt als Rahmen. Klicken oder Ziehen verschiebt die Ansicht dorthin.
 */
import { useEffect, useRef, useState } from "react";
import type { CanvasKit } from "canvaskit-wasm";
import type { Color } from "@moqli/model";
import type { PageScene } from "./scene.ts";
import type { ViewStore } from "./CanvasView.tsx";
import { fromMinimap, minimapLayout, toMinimap, type Rect } from "./minimap.ts";

/** Vorschaubild: höchstens so viele Pixel an der längeren Seite (scharf genug für 2× Bildschirme) */
const THUMB = 420;

export function Minimap({ ck, scene, background, store, onCenter }: {
  ck: CanvasKit; scene: PageScene; background: Color; store: ViewStore; onCenter(x: number, y: number): void;
}) {
  const el = useRef<HTMLCanvasElement>(null);
  const thumb = useRef<{ img: HTMLCanvasElement; bounds: Rect } | undefined>(undefined);
  const [rev, setRev] = useState(0);
  const drag = useRef(false);

  // Vorschaubild neu, wenn sich die Szene ändert (gebündelt: beim Bearbeiten ändert sie sich oft);
  // die Hintergrundfarbe als Wert, das Objekt ist bei jedem Rendern neu
  const bg = `${background.r},${background.g},${background.b}`;
  useEffect(() => {
    const b = scene.bounds;
    if (!(b.w > 0 && b.h > 0)) { thumb.current = undefined; setRev((x) => x + 1); return; }
    const t = setTimeout(() => {
      const s = Math.min(THUMB / b.w, THUMB / b.h);
      const w = Math.max(1, Math.round(b.w * s)), h = Math.max(1, Math.round(b.h * s));
      const surf = ck.MakeSurface(w, h);
      if (!surf) return;
      try {
        const c = surf.getCanvas();
        const [r, g, bl] = bg.split(",").map(Number) as [number, number, number];
        c.clear(ck.Color4f(r, g, bl, 1));
        c.scale(s, s);
        c.translate(-b.x, -b.y);
        for (const p of scene.pictures) {
          if (p.clip) { c.save(); c.clipRect(ck.XYWHRect(p.clip.x, p.clip.y, p.clip.w, p.clip.h), ck.ClipOp.Intersect, true); c.drawPicture(p.picture); c.restore(); }
          else c.drawPicture(p.picture);
        }
        const img = surf.makeImageSnapshot();
        const px = img.readPixels(0, 0, { width: w, height: h, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB });
        img.delete();
        if (!px) return;
        const out = document.createElement("canvas");
        out.width = w; out.height = h;
        out.getContext("2d")!.putImageData(new ImageData(Uint8ClampedArray.from(px as Uint8Array), w, h), 0, 0);
        thumb.current = { img: out, bounds: { ...b } };
        setRev((x) => x + 1);
      } finally { surf.delete(); }
    }, 250);
    return () => clearTimeout(t);
  }, [ck, scene, bg]);

  // Zeichnen bei jeder Änderung der Ansicht (ohne React)
  const layoutRef = useRef<ReturnType<typeof minimapLayout> | undefined>(undefined);
  useEffect(() => {
    const draw = () => {
      const c = el.current, wrap = c?.parentElement;
      if (!c || !wrap) return;
      const v = store.get();
      const visible = { x: v.x, y: v.y, w: wrap.clientWidth / v.zoom, h: wrap.clientHeight / v.zoom };
      // beim Ziehen bleibt die Abbildung stehen, sonst wandert die Minimap unter dem Zeiger mit
      const l = drag.current && layoutRef.current ? layoutRef.current : minimapLayout(thumb.current?.bounds ?? (scene.bounds.w > 0 ? scene.bounds : undefined), visible);
      layoutRef.current = l;
      const dpr = window.devicePixelRatio || 1;
      if (c.width !== Math.round(l.width * dpr) || c.height !== Math.round(l.height * dpr)) {
        c.width = Math.round(l.width * dpr); c.height = Math.round(l.height * dpr);
        c.style.width = `${l.width}px`; c.style.height = `${l.height}px`;
      }
      const g = c.getContext("2d")!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, l.width, l.height);
      const t = thumb.current;
      if (t) { const r = toMinimap(l, t.bounds); g.imageSmoothingQuality = "high"; g.drawImage(t.img, r.x, r.y, r.w, r.h); }
      const r = toMinimap(l, visible);
      const style = getComputedStyle(c);
      g.fillStyle = style.getPropertyValue("--minimap-view-fill") || "rgba(13,153,255,.12)";
      g.strokeStyle = style.getPropertyValue("--minimap-view") || "#0d99ff";
      g.lineWidth = 1.5;
      // Rahmen mindestens 4 px, damit er bei kleinem Zoom sichtbar bleibt
      const rw = Math.max(4, r.w), rh = Math.max(4, r.h);
      const rx = r.x + (r.w - rw) / 2, ry = r.y + (r.h - rh) / 2;
      g.fillRect(rx, ry, rw, rh);
      g.strokeRect(rx + 0.75, ry + 0.75, rw - 1.5, rh - 1.5);
    };
    draw();
    const off = store.subscribe(draw);
    const ro = new ResizeObserver(draw);
    if (el.current?.parentElement) ro.observe(el.current.parentElement);
    return () => { off(); ro.disconnect(); };
  }, [store, scene, rev]);

  const go = (e: React.PointerEvent) => {
    const l = layoutRef.current, c = el.current;
    if (!l || !c) return;
    const b = c.getBoundingClientRect();
    const p = fromMinimap(l, e.clientX - b.left, e.clientY - b.top);
    onCenter(p.x, p.y);
  };
  return (
    <canvas ref={el} className="minimap" role="img" aria-label="Minimap: Klicken oder Ziehen verschiebt die Ansicht"
      onPointerDown={(e) => { e.stopPropagation(); if (e.button !== 0) return; drag.current = true; e.currentTarget.setPointerCapture(e.pointerId); go(e); }}
      onPointerMove={(e) => { e.stopPropagation(); if (drag.current) go(e); }}
      onPointerUp={(e) => { e.stopPropagation(); drag.current = false; store.set(store.get()); }}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => { e.stopPropagation(); e.preventDefault(); }} />
  );
}
