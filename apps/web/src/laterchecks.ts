/**
 * Prüfungen sehr großer Frames ohne lange Aufgaben (Strang AL, docs/19): Die Barrierefreiheitsprüfung eines Frames mit
 * 8.000 Ebenen braucht ≈ 100 ms. Inspektor und Prüfansicht der Fläche rechnen sie deshalb ab `LATER_LAYERS` Ebenen nach
 * der letzten Änderung in Scheiben von höchstens `SLICE_MS`; bis dahin stehen die vorigen Befunde.
 */
import { useEffect, useMemo, useRef, useState, type DependencyList } from "react";
import { runSteps } from "@moqli/io-code";
import type { ResolvedNode } from "@moqli/model";

/** ab so vielen Ebenen im obersten Frame rechnen die Prüfungen später und in Scheiben (Strang AI/AL) */
export const LATER_LAYERS = 2000;
/** Wartezeit nach der letzten Änderung (beim Ziehen rechnet die Prüfung so erst am Ende statt bei jedem Schritt) */
export const LATER_MS = 150;
/** längste Scheibe einer schrittweisen Prüfung */
export const SLICE_MS = 8;

/** Teilbaum mit mindestens `limit` Ebenen? (bricht beim Erreichen ab) */
export function largeTree(r: ResolvedNode, limit = LATER_LAYERS): boolean {
  let n = 0;
  const walk = (x: ResolvedNode): boolean => { if (++n >= limit) return true; for (const c of x.children) if (walk(c)) return true; return false; };
  return walk(r);
}

/** längste Wartezeit seit dem letzten Ergebnis: bei dauernden Änderungen (gemeinsames Bearbeiten) wird trotzdem gerechnet */
export const MAX_WAIT_MS = 1000;

export interface SliceRun {
  (): void;
  /** hat das Rechnen begonnen (nicht mehr nur gewartet)? */
  started(): boolean;
}

/**
 * Rechnet eine Schrittfolge nach `delay` in Scheiben von höchstens `SLICE_MS` (je Scheibe eine eigene Aufgabe) und
 * meldet das Ergebnis. Ein Fehler beendet sie (Konsole, `fail`). Gibt eine Abbruchfunktion zurück.
 */
export function sliceSteps<T>(start: () => Generator<void, T>, done: (v: T) => void, delay = LATER_MS, fail?: (e: unknown) => void): SliceRun {
  let gen: Generator<void, T> | undefined;
  let off = false;
  let t: ReturnType<typeof setTimeout>;
  const slice = () => {
    if (off) return;
    // Budget ab Beginn der Scheibe, auch für den Aufbau der Schrittfolge selbst
    const end = performance.now() + SLICE_MS;
    try {
      gen ??= start();
      for (;;) {
        const r = gen.next();
        if (r.done) { off = true; done(r.value); return; }
        if (performance.now() >= end) break;
      }
    } catch (e) {
      off = true;
      console.error("Prüfung fehlgeschlagen", e);
      fail?.(e);
      return;
    }
    t = setTimeout(slice, 0);
  };
  t = setTimeout(slice, delay);
  const stop = () => { off = true; clearTimeout(t); try { gen?.return(undefined as T); } catch { /* schon beendet */ } };
  return Object.assign(stop, { started: () => !!gen && !off });
}

/**
 * Eine Rechnung zur Zeit (Review Strang AL): Eine schon begonnene Rechnung läuft zu Ende, die neueste Anfrage folgt
 * direkt danach; eine nur wartende wird ersetzt. Gewartet wird höchstens `MAX_WAIT_MS` seit dem letzten Ergebnis –
 * sonst würde bei Änderungen in kürzeren Abständen als Wartezeit plus Rechenzeit nie ein Ergebnis fertig.
 */
export class StepRunner {
  private cur?: SliceRun;
  private next?: { start: () => Generator<void, unknown>; done: (v: unknown) => void; fail?: (e: unknown) => void };
  private last = performance.now();
  constructor(private readonly onBusy?: (busy: boolean) => void) {}
  run<T>(start: () => Generator<void, T>, done: (v: T) => void, delay: number, fail?: (e: unknown) => void): void {
    if (this.cur?.started()) { this.next = { start, done: done as (v: unknown) => void, ...(fail ? { fail } : {}) }; return; }
    this.cur?.();
    const wait = Math.min(delay, Math.max(0, this.last + MAX_WAIT_MS - performance.now()));
    const finish = () => {
      this.cur = undefined;
      this.last = performance.now();
      const n = this.next;
      this.next = undefined;
      if (n) this.run(n.start, n.done, 0, n.fail); else this.onBusy?.(false);
    };
    this.onBusy?.(true);
    this.cur = sliceSteps(start, (v) => { done(v); finish(); }, wait, (e) => { fail?.(e); finish(); });
  }
  stop(): void { this.cur?.(); this.cur = undefined; this.next = undefined; this.onBusy?.(false); }
}

export interface StepsResult<T> { value: T | undefined; running: boolean }

/**
 * Ergebnis einer Schrittfolge (Strang AL): mit `sync` am Stück wie `useMemo` (kleine Seiten), sonst in Scheiben über
 * einen `StepRunner` – beim ersten Mal und bei `immediate` (neuer Schlüssel, z. B. andere Prüfbereiche) sofort, sonst
 * nach `delay`; bis dahin bleibt das vorige Ergebnis stehen. Ohne `start` `undefined`.
 */
export function useSteps<T>(start: (() => Generator<void, T>) | undefined, deps: DependencyList, opts: { delay?: number; sync?: boolean; immediate?: string } = {}): StepsResult<T> {
  const sync = !!opts.sync;
  // `immediate` gehört zum Schlüssel: ohne ihn bliebe beim Einschalten (gleiche deps, vorher kein `start`) das leere Ergebnis
  const now = useMemo(() => (sync && start ? { v: runSteps(start()) } : undefined), [sync, !!start, opts.immediate, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  const [value, setValue] = useState<{ v: T }>();
  const [running, setRunning] = useState(false);
  const runner = useRef<StepRunner>(undefined);
  runner.current ??= new StepRunner(setRunning);
  const key = useRef<string | undefined>(undefined);
  const has = useRef(false);
  has.current = !!value;
  useEffect(() => () => runner.current?.stop(), []);
  useEffect(() => {
    const r = runner.current!;
    if (!start || sync) { r.stop(); setValue(undefined); key.current = undefined; return; }
    const fresh = !has.current || key.current !== opts.immediate;
    key.current = opts.immediate;
    r.run(start, (v) => setValue({ v }), fresh ? 0 : opts.delay ?? LATER_MS);
  }, [sync, !!start, opts.immediate, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!start) return { value: undefined, running: false };
  return sync ? { value: now?.v, running: false } : { value: value?.v, running };
}
