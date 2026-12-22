/**
 * Animierte Vorschau eines Übergangs im Prototyp-Reiter (Welle 12.4, wie Figma im Interaktionsfenster):
 * zwei schematische Bildschirme „Start“ und „Ziel“ zeigen Art, Richtung, Dauer und Verlauf in einer Schleife.
 * Klick hält an bzw. spielt wieder ab; bei „Bewegung reduzieren“ steht sie, bis man sie startet.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { PrototypeTransition } from "@moqli/model";
import { loopProgress, previewFrame, previewTiming, type PreviewKind, type PreviewPose } from "./transitionpreview.ts";
import "./prototype12.css";

const W = 168, H = 96;
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function TransitionPreview({ transition, kind, targetName }: { transition: PrototypeTransition; kind: PreviewKind; targetName?: string | undefined }) {
  const from = useRef<HTMLDivElement>(null), to = useRef<HTMLDivElement>(null), card = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(() => !reducedMotion());
  const timing = useMemo(() => previewTiming(transition), [transition]);
  const key = JSON.stringify(transition);

  useEffect(() => {
    const apply = (raw: number) => {
      const f = previewFrame(transition, kind, timing.ease(raw));
      const place = (el: HTMLDivElement | null, p: PreviewPose, top: boolean, w: number, h: number) => {
        if (!el) return;
        el.style.transform = `translate(${p.x * w}px, ${p.y * h}px)`;
        el.style.opacity = String(Math.max(0, Math.min(1, p.alpha)));
        el.style.setProperty("--dim", String(Math.max(0, Math.min(1, p.dim))));
        el.style.zIndex = top ? "2" : "1";
      };
      place(from.current, f.from, !f.toOnTop, W, H);
      place(to.current, f.to, f.toOnTop, W, H);
      const c = card.current;
      if (c) {
        c.hidden = !f.morph;
        if (f.morph) {
          const m = f.morph;
          Object.assign(c.style, { left: `${m.x * W}px`, top: `${m.y * H}px`, width: `${Math.max(0, m.w * W)}px`, height: `${Math.max(0, m.h * H)}px`, borderRadius: `${Math.max(0, m.radius * W)}px` });
          c.style.setProperty("--mix", `${Math.round(Math.max(0, Math.min(1, m.mix)) * 100)}%`);
        }
      }
    };
    if (!playing) { apply(1); return; }
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => { apply(loopProgress(now - t0, timing.duration)); raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [key, kind, playing, timing]); // eslint-disable-line react-hooks/exhaustive-deps

  const label = `Vorschau des Übergangs${targetName ? ` zu „${targetName}“` : ""} – ${playing ? "anhalten" : "abspielen"}`;
  return (
    <button type="button" className={`proto-tpreview ${kind}${transition.type === "smart-animate" && kind === "screen" ? " smart" : ""}`} style={{ width: W, height: H }}
      aria-label={label} title={playing ? "Klicken zum Anhalten" : "Klicken zum Abspielen"} onClick={() => setPlaying((p) => !p)}>
      <div ref={from} className="tp-screen tp-from"><span>Start</span><i /><i /></div>
      <div ref={to} className="tp-screen tp-to"><span>{targetName || "Ziel"}</span><i /><i /></div>
      <div ref={card} className="tp-card" hidden />
      {!playing && <span className="tp-play" aria-hidden>▶</span>}
    </button>
  );
}
