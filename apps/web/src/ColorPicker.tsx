/**
 * Eigener Farbwähler (statt des Browser-Dialogs): Fläche für Sättigung und Helligkeit, Farbton- und Deckkraftregler,
 * Eingabe als Hex, RGB, HSB oder HSL und Pipette (wo der Browser sie kann). Der Farbton bleibt beim Ziehen über
 * Grau, Weiß und Schwarz erhalten.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button, Popover, PopoverSurface, PopoverTrigger } from "@fluentui/react-components";
import { EyedropperRegular } from "@fluentui/react-icons";
import type { Color } from "@moqli/model";
import { colorToHex, hexToColor } from "./editing.ts";
import { commitNumInput } from "./numexpr.ts";
import { hslToRgb, hsvToRgb, rgbToHsl, rgbToHsv, sameRgb, type Hsv } from "./colorpick.ts";

type Format = "hex" | "rgb" | "hsb" | "hsl";
const FORMAT_KEY = "moqli.colorFormat";
const css = (c: { r: number; g: number; b: number }, a = 1) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${a})`;

export function ColorPicker({ value, onChange, label, alpha = false, disabled = false, open, onOpenChange }: {
  value: Color;
  onChange(c: Color): void;
  label: string;
  /** Deckkraftregler zeigen (sonst bleibt `value.a` unverändert) */
  alpha?: boolean;
  disabled?: boolean;
  /** Von außen gesteuert öffnen (z. B. Doppelklick auf einen Farbstopp der Verlaufsleiste) */
  open?: boolean;
  onOpenChange?(open: boolean): void;
}) {
  return (
    <Popover positioning="below-start" withArrow={false} trapFocus {...(open !== undefined ? { open } : {})} onOpenChange={(_, d) => onOpenChange?.(d.open)}>
      <PopoverTrigger disableButtonEnhancement>
        <button type="button" className="color-swatch" aria-label={label} title={`${label}: ${colorToHex(value)}`} disabled={disabled}>
          <span style={{ background: css(value, value.a) }} />
        </button>
      </PopoverTrigger>
      <PopoverSurface className="color-picker" aria-label={label}>
        <ColorPanel value={value} onChange={onChange} alpha={alpha} />
      </PopoverSurface>
    </Popover>
  );
}

export function ColorPanel({ value, onChange, alpha }: { value: Color; onChange(c: Color): void; alpha: boolean }) {
  const [hsv, setHsv] = useState<Hsv>(() => rgbToHsv(value));
  // Von außen geänderte Farbe übernehmen, eigene Änderungen nicht zurückrechnen (Farbton bliebe sonst nicht stehen)
  useEffect(() => { setHsv((cur) => (sameRgb(hsvToRgb(cur), value) ? cur : rgbToHsv(value))); }, [value]);
  const [format, setFormat] = useState<Format>(() => { try { return (localStorage.getItem(FORMAT_KEY) as Format) || "hex"; } catch { return "hex"; } });
  const chooseFormat = (f: Format) => { setFormat(f); try { localStorage.setItem(FORMAT_KEY, f); } catch { /* ohne Speicher */ } };

  const emit = (next: Hsv, a = value.a) => { setHsv(next); onChange({ ...hsvToRgb(next), a }); };
  const area = useRef<HTMLDivElement>(null);
  const pick = (e: ReactPointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    const s = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const v = 1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    emit({ h: hsv.h, s, v });
  };
  const hueColor = hsvToRgb({ h: hsv.h, s: 1, v: 1 });
  const rgb = hsvToRgb(hsv);

  const eyedropper = "EyeDropper" in window ? async () => {
    try {
      const r = await new (window as unknown as { EyeDropper: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper().open();
      const c = hexToColor(r.sRGBHex, value.a);
      if (c) { setHsv(rgbToHsv(c)); onChange(c); }
    } catch { /* abgebrochen */ }
  } : undefined;

  return (
    <div className="color-panel">
      <div ref={area} className="sv" style={{ backgroundColor: css(hueColor) }} role="slider" aria-label="Sättigung und Helligkeit"
        aria-valuetext={`Sättigung ${Math.round(hsv.s * 100)} %, Helligkeit ${Math.round(hsv.v * 100)} %`} tabIndex={0}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); pick(e); }}
        onPointerMove={(e) => { if (e.buttons & 1) pick(e); }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.01;
          const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
          if (!d) return;
          e.preventDefault();
          emit({ h: hsv.h, s: Math.min(1, Math.max(0, hsv.s + d[0]!)), v: Math.min(1, Math.max(0, hsv.v + d[1]!)) });
        }}>
        <span className="knob" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: css(rgb) }} />
      </div>
      <div className="sliders">
        <div className="slider-stack">
          <input type="range" className="hue" min={0} max={360} step={1} value={Math.round(hsv.h)} aria-label="Farbton"
            onChange={(e) => emit({ ...hsv, h: Number(e.target.value) })} />
          {alpha && (
            <input type="range" className="alpha" min={0} max={100} step={1} value={Math.round(value.a * 100)} aria-label="Deckkraft"
              style={{ ["--alpha-color" as string]: css(rgb) }}
              onChange={(e) => onChange({ ...rgb, a: Number(e.target.value) / 100 })} />
          )}
        </div>
        {eyedropper && <Button size="small" appearance="subtle" icon={<EyedropperRegular />} aria-label="Pipette" title="Farbe vom Bildschirm" onClick={() => void eyedropper()} />}
      </div>
      <div className="fields">
        <select aria-label="Format" value={format} onChange={(e) => chooseFormat(e.target.value as Format)}>
          <option value="hex">Hex</option><option value="rgb">RGB</option><option value="hsb">HSB</option><option value="hsl">HSL</option>
        </select>
        <FormatFields format={format} hsv={hsv} a={value.a} onHsv={(h) => emit(h)} />
        {alpha && <NumField label="Deckkraft in %" value={Math.round(value.a * 100)} max={100} onCommit={(n) => onChange({ ...rgb, a: n / 100 })} />}
      </div>
    </div>
  );
}

function FormatFields({ format, hsv, a, onHsv }: { format: Format; hsv: Hsv; a: number; onHsv(h: Hsv): void }) {
  const rgb = hsvToRgb(hsv);
  if (format === "hex") return <HexField value={colorToHex(rgb)} onCommit={(hex) => { const c = hexToColor(hex, a); if (c) onHsv(rgbToHsv(c)); }} />;
  if (format === "rgb") {
    const q = (x: number) => Math.round(x * 255);
    const set = (k: "r" | "g" | "b") => (n: number) => onHsv(rgbToHsv({ ...rgb, [k]: n / 255 }));
    return <>{(["r", "g", "b"] as const).map((k) => <NumField key={k} label={k.toUpperCase()} value={q(rgb[k])} max={255} onCommit={set(k)} />)}</>;
  }
  if (format === "hsb") {
    return <>
      <NumField label="Farbton" value={Math.round(hsv.h)} max={360} onCommit={(n) => onHsv({ ...hsv, h: n })} />
      <NumField label="Sättigung" value={Math.round(hsv.s * 100)} max={100} onCommit={(n) => onHsv({ ...hsv, s: n / 100 })} />
      <NumField label="Helligkeit" value={Math.round(hsv.v * 100)} max={100} onCommit={(n) => onHsv({ ...hsv, v: n / 100 })} />
    </>;
  }
  const hsl = rgbToHsl(rgb);
  const setHsl = (next: typeof hsl) => { const h = rgbToHsv(hslToRgb(next)); onHsv({ ...h, h: next.h }); };
  return <>
    <NumField label="Farbton" value={Math.round(hsv.h)} max={360} onCommit={(n) => setHsl({ ...hsl, h: n })} />
    <NumField label="Sättigung (HSL)" value={Math.round(hsl.s * 100)} max={100} onCommit={(n) => setHsl({ ...hsl, h: hsv.h, s: n / 100 })} />
    <NumField label="Helligkeit (HSL)" value={Math.round(hsl.l * 100)} max={100} onCommit={(n) => setHsl({ ...hsl, h: hsv.h, l: n / 100 })} />
  </>;
}

function HexField({ value, onCommit }: { value: string; onCommit(hex: string): void }) {
  const [text, setText] = useState(value.replace("#", ""));
  useEffect(() => setText(value.replace("#", "")), [value]);
  // Esc: Eingabe verwerfen – auch das Verlassen beim Schließen übernimmt sie dann nicht
  const dropped = useRef(false);
  const commit = () => { if (dropped.current) { dropped.current = false; return; } if (hexToColor(text)) onCommit(text); else setText(value.replace("#", "")); };
  return <input className="hex" aria-label="Hex" value={text} onChange={(e) => { dropped.current = false; setText(e.target.value); }} onBlur={commit}
    onKeyDown={(e) => {
      // Esc verwirft die Eingabe und schließt den Farbwähler (nicht anhalten, sonst sieht das Popover die Taste nie)
      if (e.key === "Escape") { dropped.current = true; setText(value.replace("#", "")); return; }
      if (e.key === "Enter") commit();
      e.stopPropagation();
    }} />;
}

function NumField({ label, value, max, onCommit }: { label: string; value: number; max: number; onCommit(n: number): void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  // Rechenausdrücke wie im Inspektor (`+10`, `*2`, `128+16`)
  const dropped = useRef(false);
  const commit = () => {
    if (dropped.current) { dropped.current = false; return; }
    const r = commitNumInput(text, { value, min: 0, max });
    if (r.kind === "set") onCommit(r.value); else setText(String(value));
  };
  return <input className="num" aria-label={label} title={label} value={text} inputMode="numeric" onChange={(e) => { dropped.current = false; setText(e.target.value); }} onBlur={commit}
    onKeyDown={(e) => {
      if (e.key === "Escape") { dropped.current = true; setText(String(value)); return; }
      if (e.key === "Enter") commit();
      if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); onCommit(Math.min(max, Math.max(0, value + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1)))); }
      e.stopPropagation();
    }} />;
}
